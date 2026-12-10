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

**The lane notice is written unless the turn's OWN reply is the durable tail** (cards
``t_02482c0f`` and ``t_95bef07b``). ``close_discarded_turn`` writes a ``notice`` even on a closed
tail (the unattended automation lane needs that), so the messaging/API copy used to land *after* an
answer already in the transcript: the boot's crash-left-reply recovery hands a persisted answer to
the chat once, and the transcript then told a reader to send the turn again right under it. So when
the stranded turn delivered its reply, pass ``notice=None`` and let the closer's own closed-tail rule
leave the answer as the record. The alternative — committing that reply as the resolution's captured
result — was refused because ``captured`` only commits for the row's own owner epoch (this row is the
dead life's), and it would report ``completed`` for a turn nothing re-ran.

That test is one of IDENTITY, not shape (``t_95bef07b``). The closer's closed-tail rule asks only
whether the session's durable tail is a finished assistant reply, and that shape-only question cannot
tell "the reply this stranded turn persisted" from "an earlier turn's answer". In the window between
the claim commit and the turn-start user-row stamp the dead life persists no row of its own, so an
answer to a previous question looked identical to a delivered reply and the lane notice vanished from
a turn that had lost its prompt. The rule now matches the input: the newest ``user`` row must decode
to the admission's own ``text`` and a finished assistant reply (no pending ``tool_calls``) must
follow it. A tail parked on a tool, an empty transcript, an earlier turn's answer, a payload with no
``text`` (a native envelope), and an unreadable transcript all keep the shipped copy: the copy is the
safe default, and the local lane keeps its existing one too.
"""
from __future__ import annotations

from collections.abc import Mapping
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
    """The transcript copy this lane's reader gets, or ``None`` for the hedged default.

    The sweep suppresses it when the turn's own reply is the delivered tail
    (``_own_delivered_reply``); the copy itself is the lane's, never the outcome's."""
    from agent.turn_failure_copy import API_INTERRUPTED_NOTICE, MESSAGING_INTERRUPTED_NOTICE

    lane = _lane(admitted, session)
    if lane == 'api':
        return API_INTERRUPTED_NOTICE
    if lane == 'messaging':
        return MESSAGING_INTERRUPTED_NOTICE
    return None


#: How many live rows back one page of the durable-tail read covers: a tail is the last row of the
#: turn (an assistant reply, or the ``tool_calls`` row it parked on), never deep history.
_TAIL_SCAN = 16


def _transcript_page(store, session_id, offset):
    """One page of the session's verified-lineage rows: ``_TAIL_SCAN`` rows paged back from the
    newest end (``offset`` pages further back), returned chronologically."""
    from persistence.conversation.messages import TranscriptRead

    return store.messages.read_transcript(
        session_id,
        TranscriptRead(include_lineage=True, latest=True, limit=_TAIL_SCAN, offset=offset))


def _tail_and_input_row(store, session_id):
    """The row a transcript reader sees last on *session_id* and the newest ``user`` row before it
    (each ``None`` when the conversation has none): the pair the delivered-reply identity test
    reads. Walking past the ``session_meta``/``system`` rows is what the discarded-turn closer does
    too. The input row is paged back to because a turn parked on a long tool loop puts many rows
    between the person's input and the answer."""
    tail = None
    offset = 0
    while True:
        rows = _transcript_page(store, session_id, offset)
        for row in reversed(rows):
            if row.role in ('session_meta', 'system'):
                continue
            if tail is None:
                tail = row
            if row.role == 'user':
                return tail, row
        if len(rows) < _TAIL_SCAN:
            return tail, None
        offset += len(rows)


def _own_delivered_reply(store, admitted, session_id) -> bool:
    """True when *session_id*'s durable tail is the finished assistant reply to THIS turn's own
    persisted input: the dead life persisted the answer and lost only its terminal commit, so the
    boot's crash-left-reply recovery hands that row to the chat once and the lane notice would tell
    a reader to send the turn again under it.

    The identity test is the newest ``user`` row's decoded text being the admission's own
    ``text``, with a finished assistant reply (no pending ``tool_calls``) after it — a shape test
    alone cannot tell this turn's reply from an earlier turn's answer, and a turn that persisted no
    row of its own (the window between the claim commit and the turn-start user-row stamp) leaves
    exactly that earlier answer as the tail.

    Everything the match cannot prove KEEPS the notice: a tail parked on a tool (an assistant
    ``tool_calls`` row, or the ``tool`` row it wrote), an empty transcript, a non-text tail, a
    payload without a ``text``, a read that fails. The shipped copy is the safe default, and a
    transcript read must never abort the boot sweep."""
    try:
        from session_rules.turns import flatten_message_text

        payload = admitted.get('payload') or {}
        text = payload.get('text') if isinstance(payload, Mapping) else None
        if not isinstance(text, str) or not text.strip():
            return False
        tail, user_row = _tail_and_input_row(store, session_id)
        if tail is None or user_row is None or user_row is tail:
            return False
        return (tail.role == 'assistant' and not tail.tool_calls
                and isinstance(tail.content, str) and bool(tail.content.strip())
                and flatten_message_text(user_row.content) == text)
    except Exception:  # health: allow BLE001 -- an unreadable tail must not stop the sweep
        logger.warning('Stranded turn on session %s: could not read its durable tail', session_id,
                       exc_info=True)
        return False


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
        notice = _lane_notice(row, session)
        if notice is not None and _own_delivered_reply(store, row, row['target_session_id']):
            notice = None  # the answer is the record; the closer's closed-tail rule writes nothing
        try:
            store.admissions.resolve_unknown(epoch=epoch, admission_id=row['admission_id'],
                                             generation=row['generation'], notice=notice)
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
