"""An ``unknown`` turn a dead gateway life left behind settles interrupted at the unclean start.

A host-level cut (SIGKILL, OOM, VM death) runs no exit path, so the running turn's admission keeps
its claimed generation under the dead life's authority epoch and its settlement never commits. The
next life's boot recovery fences it ``unknown`` (``admissions.recover``) and the session's FIFO is
paused: ``claim`` refuses ``unknown_execution``, so a prompt the person submits is admitted and then
never answered. That is the 2026-11-25 tenant power-cut finding (`t_0c7c18eb`,
``docs/evidence/a2-unexpected-restart.md`` §7, card ``t_2f179540``): ``session.resume`` answered
``running: false`` with the admission still ``unknown``, and the Webapp conversation had no way out
except a new session.

The choice is **settle interrupted, never replay**. The lost turn's tool calls may already have had
side effects — the drill's was ``terminal: sleep 240`` — so re-running it after a boot can execute
them twice. The row settles through the same fenced resolution a person's Discard uses
(``admissions.resolve_unknown``): terminal ``interrupted``, a failed-turn boundary committed in the
same transaction, its media released, and the input never requeued.

**One decision, all three lanes** (card ``t_36928a0a`` extends ``t_2f179540``'s local-only pass).
The unclean boot is the one moment nobody can be asked: a local viewer's route is gone, a messaging
chat is not connected, and the API client that would call
``POST /v1/runs/{id}/resolve-unknown`` may never poll again. So every row ``admissions.recover``
leaves ``unknown`` from the dead life settles here — local conversation, messaging chat and API run
alike — before any FIFO runs. The lane decides only the transcript copy, never the outcome: a
messaging chat is told its message was interrupted and was not run again (the conversation is NOT
paused, so it has nothing to ``/discard``); an API run's boundary says the run ended and that a
resend needs a new ``Idempotency-Key`` (``GET /v1/runs/{id}`` reports it ``cancelled``); a local
conversation keeps the hedged failed-turn copy it has had since ``t_2f179540``. An unattended turn
is settled first by ``session_unattended_unknown.settle_recovered_unattended``; this pass only
takes what is left.

The person-driven verbs stay, for the rows a boot can never see: ``/discard`` (messaging) and
``POST /v1/runs/{id}/resolve-unknown`` (API) resolve a turn fenced ``unknown`` *inside the live
owner* — a lost managed worker commits that verdict without a restart. After a boot sweep they have
nothing left to do: ``/discard`` answers "nothing to discard", and the resolve endpoint replays the
settled receipt (its own fenced ``resolve_unknown`` treats a terminal row at that generation as
done). Neither path replays the input.

A session with a STORED viewer close is skipped on every lane: the viewer left before the cut, and
the close path already owns its resolution (#134889 LC-6b — the owner settles the turn interrupted
and completes the close; a viewer that comes back first keeps the turn for its own Discard).
"""
from __future__ import annotations

import logging

logger = logging.getLogger(__name__)


def _lane(admitted, session):
    """Which lane's reader this row belongs to: ``'api'``, ``'messaging'``, ``'local'`` or ``'other'``.

    The session row's ``source`` decides (a chat app's own label is a person's chat); the API
    principal is checked as well because its label is also what a bot room and a webhook carry."""
    from persistence.authority.vocabulary import LEGACY_LOCAL_SOURCES, NOT_CLIENT_LABELS

    source = getattr(session, 'source', None)
    if admitted.get('principal_id') == 'api' or source == 'api_server':
        return 'api'
    if source in LEGACY_LOCAL_SOURCES or source == 'local':
        return 'local'
    if source and source not in NOT_CLIENT_LABELS:
        return 'messaging'
    return 'other'


def _lane_notice(admitted, session):
    """The transcript copy this lane's reader gets, or ``None`` for the hedged default."""
    from agent.turn_failure_copy import API_INTERRUPTED_NOTICE, MESSAGING_INTERRUPTED_NOTICE

    lane = _lane(admitted, session)
    if lane == 'api':
        return API_INTERRUPTED_NOTICE
    if lane == 'messaging':
        return MESSAGING_INTERRUPTED_NOTICE
    return None


def _stranded(store, records):
    """The ``unknown`` rows with a stored session, minus a stored viewer close, in ``seq`` order.

    A session with a STORED viewer close is left alone: the viewer left before the cut, and the
    close path already owns its resolution (#134889 LC-6b — the owner settles the turn interrupted
    and completes the close; a viewer that comes back first keeps the turn for its own Discard).
    """
    from gateway.session_authority import admission_row

    rows = []
    for admitted in map(admission_row, records):
        if admitted is None or admitted['status'] != 'unknown':
            continue
        session = store.sessions.get(admitted['target_session_id'])
        if session is None:
            continue
        if store.runtime.viewer_close(admitted['target_session_id']) is not None:
            continue
        rows.append((admitted, session))
    return rows


def settle_stranded_turns(store, epoch) -> int:
    """Boot recovery, right after ``admissions.recover`` fenced lost turns ``unknown`` and before
    any FIFO is scheduled: settle every stranded turn interrupted, on every lane. Synchronous,
    off-loop; idempotent (a row the client already resolved is terminal and is not listed again)."""
    from gateway.session_ingress_media import release_admission_media
    from persistence.core.errors import AuthorityRefusal

    settled = 0
    for row, session in _stranded(store, store.admissions.list_unknown()):
        try:
            store.admissions.resolve_unknown(epoch=epoch, admission_id=row['admission_id'],
                                             generation=row['generation'],
                                             notice=_lane_notice(row, session))
        except AuthorityRefusal as exc:
            # A concurrent resolution is the same outcome; anything else stays for the client's own
            # prompt.resolve_unknown, exactly as before this pass.
            logger.warning('Stranded turn %s on %s session %s left unknown: %s',
                           row['admission_id'], _lane(row, session), row['target_session_id'],
                           exc.reason)
            continue
        release_admission_media(store, row['admission_id'])
        settled += 1
        logger.warning('Stranded turn %s on %s session %s settled interrupted (not replayed); '
                       'it was unknown at authority epoch %s, this life runs epoch %s',
                       row['admission_id'], _lane(row, session), row['target_session_id'],
                       row['owner_epoch'], epoch)
    return settled
