"""The unclean boot settles a stranded turn on EVERY lane, not just a local conversation.

Card ``t_36928a0a`` extends ``t_2f179540``: ``gateway/session_stranded_unknown.py`` used to sweep
local conversations only, so after a host-level cut a messaging chat and an API run kept the same
wedge (admitted-and-never-answered until a person sent ``/discard`` or called
``POST /v1/runs/{id}/resolve-unknown``). The one decision, kept here at the store level, is that
all three lanes settle the dead life's ``unknown`` row ``interrupted`` at the boot, never replayed;
the lane decides only the transcript copy.

Real ``SessionStore`` SQLite, real owner epochs and a cold second store: no store monkeypatching.
"""
import pytest

from gateway.config import GatewayConfig
from gateway.session import SessionStore
from gateway.session_authority import initialize_session_authority
from tests.fixtures.storage_read import transcript_rows
from tests.fixtures.storage_seed import seed_messages, seed_session

#: Card ``t_2f179540``'s drill shape: the lost turn got as far as its user row and then died.
LOST_HEAD = {'role': 'user', 'content': 'HEAD'}

#: Card ``t_02482c0f``'s shape: the dead life persisted the model's own answer; only its terminal
#: commit was lost, so the boot's crash-left-reply recovery delivers that answer once.
LOST_REPLY = {'role': 'assistant', 'content': 'ACK_HEAD'}


def _runner(store, executed):
    from types import SimpleNamespace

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


def _boundaries(db, sid):
    return [row for row in transcript_rows(db, sid) if row.get('display_kind') == 'failed_turn']


async def _stranded(tmp_path, monkeypatch, executed, *, source, principal, sid, tail=(LOST_HEAD,)):
    """Owner 1 admits a head and a follower on *sid*, claims the head and dies mid-turn; owner 2
    boots a cold store over the same home, exactly as the next life does. *tail* is what the dead
    life left written in the transcript (the lost input's user row, or the input and its reply)."""
    monkeypatch.setenv('HERMES_HOME', str(tmp_path))
    first_store = SessionStore(tmp_path / 'sessions', GatewayConfig())
    first = await initialize_session_authority(_runner(first_store, executed), profile_id='p',
                                              instance_id='owner-1')
    first._schedule = lambda ref: None  # no drain: this owner dies mid-turn
    seed_session(first.persistence, sid, source)
    head, _ = first.persistence.admissions.admit(
        epoch=first.epoch, principal_id=principal, session_id=sid, request_id='head',
        payload={'text': 'HEAD'})
    follower, _ = first.persistence.admissions.admit(
        epoch=first.epoch, principal_id=principal, session_id=sid, request_id='follower',
        payload={'text': 'FOLLOWER'})
    claimed = first.persistence.admissions.claim(epoch=first.epoch, session_id=sid)
    assert claimed.admission_id == head.admission_id
    seed_messages(first.persistence, sid, *tail)
    first_store.close_all_db_handles()  # the life died; the next one opens the store cold
    store = SessionStore(tmp_path / 'sessions', GatewayConfig())
    second = await initialize_session_authority(_runner(store, executed), profile_id='p',
                                               instance_id='owner-2')
    assert second.epoch != first.epoch, 'the new life must run a new authority epoch'
    return store, second, head.admission_id, follower.admission_id


@pytest.mark.asyncio
@pytest.mark.parametrize(
    'source,principal,sid,notice_fragment',
    [('telegram', 'messaging:["telegram","lane"]', 'chat', 'previous message'),
     ('api_server', 'api', 'api-session', 'api run')],
    ids=['messaging', 'api'])
async def test_the_boot_settles_a_stranded_turn_on_the_messaging_and_api_lanes(
        tmp_path, monkeypatch, source, principal, sid, notice_fragment):
    """An older-epoch ``unknown`` row + a boot -> terminal/interrupted with the lane's own copy,
    the later input is no longer wedged, and a second pass (or a later boot) settles nothing."""
    from gateway.session_stranded_unknown import settle_stranded_turns
    executed = []
    store, authority, head_id, follower_id = await _stranded(
        tmp_path, monkeypatch, executed, source=source, principal=principal, sid=sid)
    try:
        db = authority.persistence
        # The chosen outcome, and the dead life's epoch is the one that lost it.
        assert _statuses(db, sid)[head_id] == ('terminal', 'interrupted')
        assert db.admissions.get(admission_id=head_id).owner_epoch < authority.epoch
        # The lane's own notice, committed with the settlement; and it is NOT the automation copy.
        notices = _boundaries(db, sid)
        assert len(notices) == 1, notices
        assert notice_fragment in notices[0]['content'].lower(), notices
        # Never replayed: the lost head's input never reached the turn runner.
        assert executed == []
        # The wedge is gone: the head that would have refused ``unknown_execution`` now claims.
        claimed = db.admissions.claim(epoch=authority.epoch, session_id=sid)
        assert claimed.admission_id == follower_id, claimed
        db.admissions.settle(epoch=authority.epoch, admission_id=claimed.admission_id,
                             generation=claimed.generation, outcome='completed')
        # Idempotent: a second pass settles nothing and writes no second boundary.
        assert settle_stranded_turns(db, authority.epoch) == 0
        assert len(_boundaries(db, sid)) == 1
    finally:
        store.close_all_db_handles()
    # ... and a LATER boot over the same home is still a no-op.
    later_store = SessionStore(tmp_path / 'sessions', GatewayConfig())
    try:
        later = await initialize_session_authority(_runner(later_store, executed), profile_id='p',
                                                 instance_id='owner-3')
        assert later.epoch > authority.epoch
        assert settle_stranded_turns(later.persistence, later.epoch) == 0
        assert len(_boundaries(later.persistence, sid)) == 1
        assert executed == []
    finally:
        later_store.close_all_db_handles()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    'source,principal,sid',
    [('telegram', 'messaging:["telegram","lane"]', 'chat'),
     ('api_server', 'api', 'api-session')],
    ids=['messaging', 'api'])
async def test_a_settled_turn_whose_reply_was_persisted_ends_at_the_reply(
        tmp_path, monkeypatch, source, principal, sid):
    """Card ``t_02482c0f``: an older-epoch ``unknown`` row whose answer the dead life had already
    persisted settles with NO failed-turn boundary. The boot's crash-left-reply recovery delivers
    that answer to the chat once, so the lane notice would tell a transcript reader to send the turn
    again right under the delivered reply; the record ends at the reply instead. Never replayed, and
    idempotent on a second pass and on a later boot."""
    from gateway.session_stranded_unknown import settle_stranded_turns
    executed = []
    store, authority, head_id, _follower_id = await _stranded(
        tmp_path, monkeypatch, executed, source=source, principal=principal, sid=sid,
        tail=(LOST_HEAD, LOST_REPLY))
    try:
        db = authority.persistence
        assert _statuses(db, sid)[head_id] == ('terminal', 'interrupted')
        assert db.admissions.get(admission_id=head_id).owner_epoch < authority.epoch
        rows = transcript_rows(db, sid)
        assert [(row['role'], row['content']) for row in rows] == [
            ('user', 'HEAD'), ('assistant', 'ACK_HEAD')], rows
        assert _boundaries(db, sid) == []
        assert executed == []
        # Idempotent: a second pass settles nothing and writes nothing.
        assert settle_stranded_turns(db, authority.epoch) == 0
        assert [(row['role'], row['content']) for row in transcript_rows(db, sid)] == [
            ('user', 'HEAD'), ('assistant', 'ACK_HEAD')]
    finally:
        store.close_all_db_handles()
    # ... and a LATER boot over the same home is still a no-op: the record stays at the reply.
    later_store = SessionStore(tmp_path / 'sessions', GatewayConfig())
    try:
        later = await initialize_session_authority(_runner(later_store, executed), profile_id='p',
                                                 instance_id='owner-3')
        assert later.epoch > authority.epoch
        assert settle_stranded_turns(later.persistence, later.epoch) == 0
        assert [(row['role'], row['content']) for row in transcript_rows(later.persistence, sid)] == [
            ('user', 'HEAD'), ('assistant', 'ACK_HEAD')]
        assert executed == []
    finally:
        later_store.close_all_db_handles()
