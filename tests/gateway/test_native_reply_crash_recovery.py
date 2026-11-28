"""A settled native reply survives an owner death before it reached the delivery ledger; a reply the
dead life persisted without its terminal commit is handed over once at the next boot and never
re-inferred. Real Telegram polling ingress, SIGKILL, ordinary restart.

The uncommitted row is settled ``terminal`` at that boot — the messaging lane of the uniform sweep
(card ``t_36928a0a``); the boot's crash-left-reply recovery is what delivers the persisted answer.
"""
from contextlib import closing, contextmanager
from http.server import ThreadingHTTPServer
import importlib.machinery
import json
from pathlib import Path
import queue
import sqlite3
import threading
import time
from types import SimpleNamespace

import pytest

from tests.gateway.fixtures.local_recovery_probe import Model, child_env, daemon
from tests.gateway.test_native_telegram_startup_recovery import BotAPI, wait_for

pytestmark = [
    pytest.mark.skipif(importlib.machinery.PathFinder.find_spec("telegram") is None,
                       reason="python-telegram-bot not installed (on-demand extra)"),
    pytest.mark.platforms("linux"),
]


def _decoded(content):
    """A stored ``messages.content`` as the transcript reader decodes it (JSON text, else as stored)."""
    try:
        return json.loads(content)
    except (TypeError, ValueError):
        return content


@contextmanager
def _owner(tmp_path):
    root = Path(__file__).resolve().parents[2]
    home, user = tmp_path / 'state', tmp_path / 'user'
    home.mkdir(mode=0o700)
    user.mkdir()
    model = ThreadingHTTPServer(('127.0.0.1', 0), Model)
    model.requests, model.blocked, model.release = [], threading.Event(), threading.Event()
    bot = ThreadingHTTPServer(('127.0.0.1', 0), BotAPI)
    bot.calls, bot.sent, bot.updates = [], [], queue.Queue()
    for peer in (model, bot):
        threading.Thread(target=peer.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{model.server_port}/v1'
    cfg = {'model': {'provider': 'custom', 'default': 'local-wire-stub', 'base_url': base},
           'gateway': {'multiplex_profiles': False},
           'platforms': {'telegram': {'enabled': True, 'extra': {
               'base_url': f'http://127.0.0.1:{bot.server_port}/bot', 'dm_policy': 'allowlist'}}},
           'auxiliary': {'title_generation': {'enabled': False}},
           'platform_toolsets': {'telegram': []}, 'terminal': {'cwd': str(home)}}
    (home / 'config.yaml').write_text(json.dumps(cfg))
    env = child_env()
    env.update(HOME=str(user), USERPROFILE=str(user), HERMES_HOME=str(home), PYTHONPATH=str(root),
               OPENAI_API_KEY='loopback-only', OPENAI_BASE_URL=base, PYTHONUNBUFFERED='1',
               TELEGRAM_BOT_TOKEN='987654321:owned-loopback-fixture', TELEGRAM_ALLOWED_USERS='202')

    def status():
        with closing(sqlite3.connect(f'file:{home / "state.db"}?mode=ro', uri=True)) as db:
            return {json.loads(payload)['text']: state for state, payload in db.execute(
                'SELECT status,payload_json FROM session_admissions')}

    def replies(marker):
        # MarkdownV2 escapes ``_``: compare the unescaped text.
        return [body for body in bot.sent if marker in str(body.get('text', '')).replace('\\', '')]

    def diagnostic():
        return repr((status(), bot.sent)) + '\n' + '\n'.join(p.read_text() for p in (home / 'logs').glob('*.log'))

    def send(update_id, text):
        bot.updates.put({'update_id': update_id, 'message': {
            'message_id': update_id, 'date': int(time.time()),
            'chat': {'id': 202, 'type': 'private', 'first_name': 'Owned'},
            'from': {'id': 202, 'is_bot': False, 'first_name': 'Owned'}, 'text': text}})

    def prompts():
        return [next(m['content'] for m in reversed(r['messages']) if m['role'] == 'user')
                for r in model.requests]

    def inferences(marker):
        return sum(marker in p for p in prompts())

    def delivered(marker):
        return len(replies('RECOVERY_ACK_' + marker))

    def transcript():
        """The session's stored rows as a transcript reader sees them: ``(role, content,
        display_kind)``, oldest first, the live rows a reader draws from (``session_meta`` and
        ``system`` rows are not part of the conversation). Content is the reader's decode, so a
        JSON-text row compares as the text the chat got."""
        with closing(sqlite3.connect(f'file:{home / "state.db"}?mode=ro', uri=True)) as db:
            stored = db.execute("SELECT role, content, display_kind FROM messages WHERE active=1 "
                                "AND role NOT IN ('session_meta','system') ORDER BY id").fetchall()
        return [(role, _decoded(content), kind) for role, content, kind in stored]

    def crash_then_restart(marker):
        """Warm the route, send *marker*, let the barrier SIGKILL the owner, restart it plainly.
        Returns (status at the crash, deliveries of its answer, model calls for it)."""
        with daemon(root, home, env, barrier=True, fixture='native_reply_crash_daemon.py') as (proc, _):
            send(1, 'WARM_HISTORY')
            wait_for(lambda: replies('RECOVERY_ACK_WARM_HISTORY'), diagnostic)
            send(2, marker)
            assert proc.wait(timeout=60) == -9, diagnostic()
        assert not replies(marker)
        crashed = status()[marker]
        with daemon(root, home, env, barrier=False):
            wait_for(lambda: status().get(marker) != 'started', diagnostic)
            time.sleep(3)  # health: allow HX013 -- proves NO (second) delivery arrives in this window; absence has no event
        return crashed, delivered(marker), inferences(marker)

    def boot_again():
        """One more ordinary boot, same delivery window as the recovery boot: a settled turn is
        neither redelivered nor replayed again."""
        with daemon(root, home, env, barrier=False):
            time.sleep(3)  # health: allow HX013 -- absence has no event: the redelivery window must elapse

    try:
        yield SimpleNamespace(crash_then_restart=crash_then_restart, status=status,
                              diagnostic=diagnostic, boot_again=boot_again, delivered=delivered,
                              inferences=inferences, prompts=prompts, transcript=transcript)
    finally:
        for peer in (model, bot):
            peer.shutdown()
            peer.server_close()


def test_terminal_native_reply_is_delivered_once_after_owner_death_without_new_inference(tmp_path):
    with _owner(tmp_path) as probe:
        crashed, delivered, inferences = probe.crash_then_restart('KILL_BEFORE_LEDGER')
        assert crashed == 'terminal', probe.diagnostic()
        assert (delivered, inferences) == (1, 1), probe.diagnostic()


def test_reply_of_a_turn_lost_before_its_terminal_commit_is_delivered_once_never_replayed(tmp_path):
    """The boot settles the uncommitted row ``terminal`` (messaging lane of the sweep, card
    ``t_36928a0a``). The reply the dead life had already persisted is owed delivery, not a new
    answer: the boot hands it to the chat exactly once and never re-runs the turn. A later boot
    neither re-delivers nor replays it.

    Card ``t_02482c0f`` pins the transcript, not only ``(delivered, inferences)``: the record ends
    at the delivered reply, and the sweep's "send it again" boundary lands nowhere beside it.
    """
    with _owner(tmp_path) as probe:
        crashed, delivered, inferences = probe.crash_then_restart('KILL_BEFORE_COMMIT')
        assert crashed == 'started', probe.diagnostic()
        assert probe.status()['KILL_BEFORE_COMMIT'] == 'terminal', probe.diagnostic()
        assert (delivered, inferences) == (1, 1), probe.diagnostic()
        transcript = probe.transcript()
        assert transcript[-2:] == [('user', 'KILL_BEFORE_COMMIT', None),
                                   ('assistant', 'RECOVERY_ACK_KILL_BEFORE_COMMIT', None)], transcript
        assert [row for row in transcript if row[2] == 'failed_turn'] == [], transcript
        probe.boot_again()
        assert probe.status()['KILL_BEFORE_COMMIT'] == 'terminal', probe.diagnostic()
        assert probe.delivered('KILL_BEFORE_COMMIT') == 1, probe.diagnostic()
        assert probe.inferences('KILL_BEFORE_COMMIT') == 1, probe.diagnostic()
        assert probe.transcript() == transcript, probe.transcript()
        print(json.dumps({'prompts': probe.prompts(), 'delivered': probe.delivered('KILL_BEFORE_COMMIT'),
                          'transcript': transcript}))
