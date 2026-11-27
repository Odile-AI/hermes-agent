"""A local turn a dead gateway life left ``unknown`` settles interrupted at the unclean start.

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
(``admissions.resolve_unknown``, ``notice=None``): terminal ``interrupted``, the standard
failed-turn copy committed in the same transaction, its media released, and the input never
requeued.

Only a LOCAL conversation is swept (the session row's ``source``, the same set
``session.resume`` restores a local route from). Every other lane already has its own resolution:
a messaging chat is told the conversation is paused and sends ``/discard``, and an API run has
``POST /v1/runs/{id}/resolve`` — both person-driven contracts this pass must not silently replace
(``tests/gateway/test_api_crash_recovery.py`` pins the API one). An unattended turn has nobody to
ask at all and is settled by ``session_unattended_unknown.settle_recovered_unattended`` first; this
pass only takes what is left.
"""
from __future__ import annotations

import logging

logger = logging.getLogger(__name__)


def _local_unknown(store, records):
    """The ``unknown`` rows whose target session is a local conversation, in ``seq`` order.

    A session with a STORED viewer close is left alone: the viewer left before the cut, and the
    close path already owns its resolution (#134889 LC-6b — the owner settles the turn interrupted
    and completes the close; a viewer that comes back first keeps the turn for its own Discard).
    Everything else local has nobody to ask, which is the wedge this pass exists for."""
    from gateway.config import Platform
    from gateway.session_authority import admission_row
    from persistence.authority.vocabulary import LEGACY_LOCAL_SOURCES

    sources = LEGACY_LOCAL_SOURCES | {Platform.LOCAL.value}
    rows = []
    for admitted in map(admission_row, records):
        if admitted is None or admitted['status'] != 'unknown':
            continue
        session = store.sessions.get(admitted['target_session_id'])
        if session is None or session.source not in sources:
            continue
        if store.runtime.viewer_close(admitted['target_session_id']) is not None:
            continue
        rows.append(admitted)
    return rows


def settle_stranded_local(store, epoch) -> int:
    """Boot recovery, right after ``admissions.recover`` fenced lost turns ``unknown`` and before
    any FIFO is scheduled: settle every stranded local turn interrupted. Synchronous, off-loop;
    idempotent (a row the client already resolved is terminal and is not listed again)."""
    from gateway.session_ingress_media import release_admission_media
    from persistence.core.errors import AuthorityRefusal

    settled = 0
    for row in _local_unknown(store, store.admissions.list_unknown()):
        try:
            store.admissions.resolve_unknown(epoch=epoch, admission_id=row['admission_id'],
                                            generation=row['generation'])
        except AuthorityRefusal as exc:
            # A concurrent resolution is the same outcome; anything else stays for the client's own
            # prompt.resolve_unknown, exactly as before this pass.
            logger.warning('Stranded turn %s on local session %s left unknown: %s',
                           row['admission_id'], row['target_session_id'], exc.reason)
            continue
        release_admission_media(store, row['admission_id'])
        settled += 1
        logger.warning('Stranded turn %s on local session %s settled interrupted (not replayed); '
                       'it was unknown at authority epoch %s, this life runs epoch %s',
                       row['admission_id'], row['target_session_id'], row['owner_epoch'], epoch)
    return settled
