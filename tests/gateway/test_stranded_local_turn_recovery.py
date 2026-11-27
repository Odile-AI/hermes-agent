"""A local turn a dead gateway life left ``unknown`` settles at the unclean start, never replayed.

The 2026-11-25 tenant power-cut drill (`t_0c7c18eb`, `docs/evidence/a2-unexpected-restart.md` §7):
one local turn was mid-``terminal`` when the host lost power. The new life ran a new authority
epoch, the dead life's admission stayed ``unknown``, and the conversation was wedged — a resumed
client's prompt was admitted and never answered, and a client that submitted before resuming got the
drill's own reply, ``4001 permission_denied`` (the connection was not subscribed to the session).

Decision (card ``t_2f179540``): settle the stranded local turn **interrupted**, never replay it —
its tool calls may already have run (the drill's was ``terminal: sleep 240``). Real
``SessionStore`` SQLite, two real owner epochs; no store monkeypatching.
"""
import queue
from types import SimpleNamespace

import pytest

from gateway.config import GatewayConfig, Platform
from gateway.session import SessionSource, SessionStore
from gateway.session_authority import LiveSession, initialize_session_authority
from gateway.session_contract import SessionRef, Submission
from gateway.session_controls import AuthorityConnection
from tests.fixtures.storage_read import transcript_rows
from tests.fixtures.storage_seed import seed_messages, seed_session
from tests.waiting import async_wait_until


class Peer:
    def __init__(self):
        self.frames = queue.Queue()

    def write(self, frame):
        self.frames.put(frame)
        return True


def _statuses(db):
    return {r.admission_id: (r.status, r.outcome) for r in db.admissions.list(session_id='s', pending_only=False)}


async def _lost_local_head_then_restart(tmp_path, monkeypatch, executed):
    """Owner 1 admits a person's head on a LOCAL session, claims it, dies. Owner 2 boots."""
    monkeypatch.setenv('HERMES_HOME', str(tmp_path))
    store = SessionStore(tmp_path / 'sessions', GatewayConfig())
    db = store.persistence

    async def answer(event):
        from gateway.session_results import execution_result
        executed.append(event.text)
        execution_result.get()['result'] = {'final_response': 'ACK_' + event.text, 'completed': True, 'messages': []}
        return 'ACK_' + event.text

    runner = SimpleNamespace(_session_db=db, session_store=store, _draining=False,
                             _handle_message=answer, _adapter_for_source=lambda source: None)
    seed_session(db, 's', 'local')
    first = await initialize_session_authority(runner, profile_id='p', instance_id='owner-1')
    source = SessionSource(platform=Platform.LOCAL, chat_id='local-wedged',
                           user_id=AuthorityConnection(first, Peer(), {'user_id': 'human'}).actor.subject)
    first.sessions['s'] = LiveSession(source, 's')
    ref = SessionRef('p', 's')
    actor = AuthorityConnection(first, Peer(), {'user_id': 'human'}).actor
    first._schedule = lambda ref: None  # no drain: the owner is about to die mid-turn
    head = await first.submit(actor, Submission('head', ref, {'text': 'HEAD'}, 'queue'))
    follower = await first.submit(actor, Submission('follower', ref, {'text': 'FOLLOWER'}, 'queue'))
    assert db.admissions.claim(epoch=first.epoch, session_id='s').admission_id == head.admission_id
    seed_messages(db, 's', {'role': 'user', 'content': 'HEAD'})  # the lost turn reached its user row
    second = await initialize_session_authority(runner, profile_id='p', instance_id='owner-2')
    second.sessions['s'] = LiveSession(source, 's')
    assert second.epoch != first.epoch, 'the new life must run a new authority epoch'
    return store, second, ref, head.admission_id, follower.admission_id


@pytest.mark.asyncio
async def test_a_submit_before_resume_answers_the_drills_permission_denied(tmp_path, monkeypatch):
    """The drill's own reply, still true: a connection that never resumed the session is not
    subscribed to it, so prompt.submit answers 4001 permission_denied, not an admission."""
    executed = []
    store, authority, _ref, _head_id, _follower = await _lost_local_head_then_restart(tmp_path, monkeypatch, executed)
    try:
        unsubscribed = AuthorityConnection(authority, Peer(), {'user_id': 'human'})
        try:
            reply = await unsubscribed.dispatch({'id': 1, 'method': 'prompt.submit', 'params': {
                'session_id': 's', 'submission_id': 'drill-1', 'text': 'Reply with the single word here.'}})
            assert reply['error']['code'] == 4001, reply
            assert reply['error']['data']['reason'] == 'permission_denied', reply
        finally:
            await unsubscribed.close()
    finally:
        store.close_all_db_handles()


@pytest.mark.asyncio
async def test_the_settlement_is_idempotent_and_a_resolved_turn_keeps_one_boundary(tmp_path, monkeypatch):
    """A second pass settles nothing and never writes a second failed-turn boundary."""
    executed = []
    store, authority, _ref, head_id, _follower = await _lost_local_head_then_restart(tmp_path, monkeypatch, executed)
    try:
        from gateway.session_stranded_unknown import settle_stranded_local
        from agent.turn_failure_copy import FAILED_TURN_DISPLAY_KIND
        assert settle_stranded_local(authority.persistence, authority.epoch) == 0
        assert _statuses(authority.persistence)[head_id] == ('terminal', 'interrupted')
        assert len([r for r in transcript_rows(authority.persistence, 's')
                    if r.get('display_kind') == FAILED_TURN_DISPLAY_KIND]) == 1
        assert executed == []
    finally:
        store.close_all_db_handles()


@pytest.mark.asyncio
async def test_the_unclean_start_settles_the_stranded_local_turn_and_the_next_prompt_runs(tmp_path, monkeypatch):
    executed = []
    store, authority, _ref, head_id, follower_id = await _lost_local_head_then_restart(tmp_path, monkeypatch, executed)
    try:
        # The restart settled the lost local turn: terminal/interrupted, never `unknown`.
        assert _statuses(authority.persistence)[head_id] == ('terminal', 'interrupted')
        assert executed == [], 'recovery settles the lost turn, it never replays it'
        # The paused FIFO is claimable again: the conversation accepts its next prompt. (The drain
        # itself restores a local session from its creation receipt, which this store-level fixture
        # does not mint; the claim is the fence the wedge was.)
        claimed = authority.persistence.admissions.claim(epoch=authority.epoch, session_id='s')
        assert claimed.admission_id == follower_id
        # A session whose viewer had already closed it keeps the close path's own resolution.
        # (test_viewer_close_lifecycle LC-6b pins that path; this pass skips it.)
        # The transcript says the lost turn was interrupted, in the standard failed-turn copy.
        from agent.turn_failure_copy import FAILED_TURN_DISPLAY_KIND, PARTIAL_FAILED_TURN_NOTICE
        rows = transcript_rows(authority.persistence, 's')
        boundary = [r for r in rows if r.get('display_kind') == FAILED_TURN_DISPLAY_KIND]
        assert [r['content'] for r in boundary] == [PARTIAL_FAILED_TURN_NOTICE], rows
    finally:
        store.close_all_db_handles()
