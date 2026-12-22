"""A local turn a dead gateway life left ``unknown`` settles at the unclean start, never replayed.

The 2026-11-25 tenant power-cut drill (`t_0c7c18eb`, `docs/evidence/a2-unexpected-restart.md` §7):
one local turn was mid-``terminal`` (``terminal: sleep 240``) when the host lost power. The new life
ran a new authority epoch, the dead life's admission stayed ``unknown``, and the conversation was
wedged — a resumed client's prompt was admitted and never answered, and a client that submitted
before resuming got the drill's own reply, ``4001 permission_denied`` (the connection was not
subscribed to the session).

Decision (card ``t_2f179540``): settle the stranded local turn **interrupted**, never replay it —
its tool calls may already have run (the drill's ``sleep 240``). Card ``t_36928a0a`` then made the
sweep uniform: the same boot settles a messaging chat's or an API run's stranded turn, so this file
covers the local lane of one rule (``settle_stranded_turns``) rather than a local-only pass.
Real ``SessionStore`` SQLite, two real owner epochs and a cold second store, no store monkeypatching.
"""
import json
import queue
from types import SimpleNamespace

import pytest

from gateway.config import GatewayConfig
from gateway.session import SessionStore
from gateway.session_authority import initialize_session_authority
from gateway.session_controls import AuthorityConnection
from gateway.session_local import create_local_session
from tests.fixtures.storage_read import transcript_rows
from tests.fixtures.storage_seed import seed_messages
from tests.waiting import async_wait_until

#: The drill's own lost turn: an assistant ``tool_calls`` row with no ``tool`` result behind it.
SLEEP_TOOL_CALL = {'id': 'call_sleep', 'type': 'function',
                   'function': {'name': 'terminal', 'arguments': json.dumps({'command': 'sleep 240'})}}


class Peer:
    def __init__(self):
        self.frames = queue.Queue()

    def write(self, frame):
        self.frames.put(frame)
        return True


def _runner(store, executed):
    async def answer(event):
        from gateway.session_results import execution_result
        executed.append(event.text)
        execution_result.get()['result'] = {'final_response': 'ACK_' + event.text,
                                            'completed': True, 'messages': []}
        return 'ACK_' + event.text
    return SimpleNamespace(session_store=store, _session_db=store.persistence, adapters={},
                           _draining=False, _handle_message=answer,
                           _adapter_for_source=lambda source: None,
                           _cached_agent_for=lambda route: None,
                           config=SimpleNamespace(multiplex_profiles=False))


def _statuses(db, sid):
    return {r.admission_id: (r.status, r.outcome)
            for r in db.admissions.list(session_id=sid, pending_only=False)}


async def _stranded(tmp_path, monkeypatch, executed, *, stored_close=None):
    """Owner 1 admits a person's head and a follower on a LOCAL session, claims the head and dies
    mid-turn (the transcript already holds the user row and an assistant ``tool_calls`` with no
    result). Owner 2 boots a cold store over the same home, exactly as the next life does."""
    monkeypatch.setenv('HERMES_HOME', str(tmp_path))
    first_store = SessionStore(tmp_path / 'sessions', GatewayConfig())
    first = await initialize_session_authority(_runner(first_store, executed), profile_id='p',
                                              instance_id='owner-1')
    first._schedule = lambda ref: None  # no drain: this owner dies mid-turn
    peer = AuthorityConnection(first, Peer(), {'user_id': 'human'})
    ref = create_local_session(first, peer.actor, {'request_id': 'wedge', 'source': 'gui',
                                                   'cwd': str(tmp_path), 'model': 'm', 'toolsets': []})
    sid = ref.session_id
    assert 'result' in await peer.dispatch({'id': 1, 'method': 'session.resume',
                                            'params': {'session_id': sid}})
    head = await peer.dispatch({'id': 2, 'method': 'prompt.submit', 'params': {
        'session_id': sid, 'submission_id': 'head', 'text': 'HEAD'}})
    follower = await peer.dispatch({'id': 3, 'method': 'prompt.submit', 'params': {
        'session_id': sid, 'submission_id': 'follower', 'text': 'FOLLOWER'}})
    claimed = first.persistence.admissions.claim(epoch=first.epoch, session_id=sid)
    assert claimed.admission_id == head['result']['admission_id']
    seed_messages(first.persistence, sid, {'role': 'user', 'content': 'HEAD'},
                  {'role': 'assistant', 'content': None, 'tool_calls': [SLEEP_TOOL_CALL]})
    if stored_close is not None:
        first.persistence.runtime.store_viewer_close(first.epoch, session_id=sid, record=stored_close)
    await peer.close()
    first_store.close_all_db_handles()  # the life died; the next one opens the store cold
    store = SessionStore(tmp_path / 'sessions', GatewayConfig())
    second = await initialize_session_authority(_runner(store, executed), profile_id='p',
                                               instance_id='owner-2')
    assert second.epoch != first.epoch, 'the new life must run a new authority epoch'
    return store, second, sid, head['result']['admission_id'], follower['result']['admission_id']


@pytest.mark.asyncio
async def test_a_submit_before_resume_answers_the_drills_permission_denied(tmp_path, monkeypatch):
    """The drill's own reply, still true: a connection that never resumed the session is not
    subscribed to it, so prompt.submit answers 4001 permission_denied, not an admission. The wedge
    the card fixes is the one behind it — a resumed submit admitted and never run."""
    executed = []
    store, authority, sid, _head_id, _follower = await _stranded(tmp_path, monkeypatch, executed)
    unsubscribed = AuthorityConnection(authority, Peer(), {'user_id': 'human'})
    try:
        reply = await unsubscribed.dispatch({'id': 1, 'method': 'prompt.submit', 'params': {
            'session_id': sid, 'submission_id': 'drill-1', 'text': 'Reply with the single word here.'}})
        assert reply['error']['code'] == 4001, reply
        assert reply['error']['data']['reason'] == 'permission_denied', reply
        assert len(authority.persistence.admissions.list(session_id=sid, pending_only=False)) == 2
    finally:
        await unsubscribed.close()
        store.close_all_db_handles()


@pytest.mark.asyncio
async def test_the_unclean_start_settles_the_drills_turn_and_a_resumed_prompt_runs(tmp_path, monkeypatch):
    """The DoD, end to end: the restart settles the lost local turn interrupted (never replayed, one
    failed-turn boundary on the drill's own tool_calls transcript), and a client that resumes and
    submits gets its prompt admitted and answered."""
    from agent.turn_failure_copy import FAILED_TURN_DISPLAY_KIND
    executed = []
    store, authority, sid, head_id, follower_id = await _stranded(tmp_path, monkeypatch, executed)
    client = AuthorityConnection(authority, Peer(), {'user_id': 'human'})
    try:
        snapshot = await client.dispatch({'id': 1, 'method': 'session.resume',
                                          'params': {'session_id': sid}})
        assert 'result' in snapshot, snapshot
        assert head_id not in {row['admission_id'] for row in snapshot['result']['pending']}, snapshot['result']
        lost = authority.persistence.admissions.get(admission_id=head_id)
        assert (lost.status, lost.outcome) == ('terminal', 'interrupted')
        # The settled row is the dead life's: an older authority epoch, settled by this one.
        assert lost.owner_epoch < authority.epoch, (lost.owner_epoch, authority.epoch)
        assert snapshot['result']['authority_epoch'] == authority.epoch
        assert executed == [], 'recovery settles the lost turn, it never replays it'

        # The drill's transcript shape survives intact: the user row, the tool_calls row with no
        # result behind it, and exactly one failed-turn boundary appended by the settlement.
        rows = transcript_rows(authority.persistence, sid)
        assert [row['role'] for row in rows] == ['user', 'assistant', 'assistant'], rows
        assert rows[1]['tool_calls'][0]['function']['name'] == 'terminal', rows[1]
        assert [row.get('display_kind') for row in rows] == [None, None, FAILED_TURN_DISPLAY_KIND], rows
        assert not any(row['role'] == 'tool' for row in rows), 'the lost tool call never returned'

        # The resumed client submits: the prompt is admitted (no 4001) and it runs, after the
        # follower already queued ahead of it — FIFO order, the lost head never replayed.
        reply = await client.dispatch({'id': 2, 'method': 'prompt.submit', 'params': {
            'session_id': sid, 'submission_id': 'after-restart', 'text': 'AFTER_RESTART'}})
        assert 'result' in reply, reply
        after_id = reply['result']['admission_id']
        expected = {head_id: ('terminal', 'interrupted'),
                    follower_id: ('terminal', 'completed'),
                    after_id: ('terminal', 'completed')}
        await async_wait_until(lambda: _statuses(authority.persistence, sid) == expected, timeout=20,
                               interval=.02, what='the resumed prompt to run and settle')
        # v1.0.8 combines a session's waiting followers with a later prompt into ONE ordered
        # follow-up turn; both rows still settle on their own receipts.
        assert executed == ['FOLLOWER\n\nAFTER_RESTART'], executed
    finally:
        await client.close()
        store.close_all_db_handles()


@pytest.mark.asyncio
async def test_the_settlement_is_idempotent_and_a_resolved_turn_keeps_one_boundary(tmp_path, monkeypatch):
    """A second pass and a later boot settle nothing and never write a second failed-turn boundary."""
    from agent.turn_failure_copy import FAILED_TURN_DISPLAY_KIND
    from gateway.session_stranded_unknown import settle_stranded_turns
    executed = []
    store, authority, sid, head_id, _follower = await _stranded(tmp_path, monkeypatch, executed)
    assert settle_stranded_turns(authority.persistence, authority.epoch) == 0
    assert _statuses(authority.persistence, sid)[head_id] == ('terminal', 'interrupted')
    assert len([row for row in transcript_rows(authority.persistence, sid)
                if row.get('display_kind') == FAILED_TURN_DISPLAY_KIND]) == 1
    store.close_all_db_handles()
    # The life after that one boots over the same home: still nothing to settle, still one boundary.
    later_store = SessionStore(tmp_path / 'sessions', GatewayConfig())
    try:
        later = await initialize_session_authority(_runner(later_store, executed), profile_id='p',
                                                 instance_id='owner-3')
        assert settle_stranded_turns(later.persistence, later.epoch) == 0
        assert len([row for row in transcript_rows(later.persistence, sid)
                    if row.get('display_kind') == FAILED_TURN_DISPLAY_KIND]) == 1
        assert executed == []
    finally:
        later_store.close_all_db_handles()


@pytest.mark.asyncio
async def test_a_stored_viewer_close_keeps_the_turn_for_the_close_path(tmp_path, monkeypatch):
    """A session whose viewer had already closed before the cut is LC-6b's: the boot sweep skips it,
    the row stays unknown for that close path's own resolution."""
    from gateway.session_stranded_unknown import settle_stranded_turns
    executed = []
    stored = json.dumps({'reason': 'ws_orphan_reap', 'armed_epoch': 1})
    store, authority, sid, head_id, _follower = await _stranded(tmp_path, monkeypatch, executed,
                                                               stored_close=stored)
    try:
        assert _statuses(authority.persistence, sid)[head_id] == ('unknown', None)
        assert settle_stranded_turns(authority.persistence, authority.epoch) == 0
        assert _statuses(authority.persistence, sid)[head_id] == ('unknown', None)
        assert authority.persistence.runtime.viewer_close(sid) == stored
    finally:
        store.close_all_db_handles()
