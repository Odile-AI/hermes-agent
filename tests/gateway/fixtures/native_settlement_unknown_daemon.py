"""Test-only settlement barrier: a LIVE owner fences its own turn ``unknown``.

While ``SETTLE_UNAVAILABLE`` exists in the profile home, committing a turn whose payload text is
``BLOCK_STARTED`` fails the way a settlement write fails (``OSError`` is one of
``persistence.core.errors.STORE_FAILURES``). The owner stays up: after its bounded retries
``gateway.session_settlement_recovery.recover_failed_settlement`` fences that claim ``unknown`` at
the owner's own authority epoch and pauses the chat's FIFO. That is the live-owner unknown
``/discard`` serves (card ``t_36928a0a``'s person-driven half), unlike the unclean boot's sweep,
which settles the dead life's rows ``terminal``.

Every other turn — and ``BLOCK_STARTED`` once the test removes the file — settles normally.

A killed managed worker is the other producer of a live-owner unknown (``lose_admission_worker``),
but the messaging lane cannot run one: ``session_managed_worker.policy_if_managed`` refuses a
non-CLI session policy (``unsupported_managed_policy``), so a Telegram chat has no worker child to
kill. A settlement write that stays unavailable reaches the same state in the running owner.
"""
import os
from pathlib import Path
import runpy

from gateway import session_results

finish = session_results.finish_result


def fail_settlement(db, *, row, **kwargs):
    flag = Path(os.environ.get('HERMES_HOME', '')) / 'SETTLE_UNAVAILABLE'
    if flag.exists() and row['payload'].get('text') == 'BLOCK_STARTED':
        raise OSError('settlement storage unavailable')
    return finish(db, row=row, **kwargs)


session_results.finish_result = fail_settlement
runpy.run_module('gateway.run', run_name='__main__')
