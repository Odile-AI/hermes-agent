"""/new on a chat paused on a live-owner unknown says what it leaves behind, and the way back works (#145177).

The pause this reply describes is a turn fenced ``unknown`` **inside the running owner**: a
settlement write that stays unavailable across every retry, so the owner fences its own claim
``unknown`` at its own authority epoch and parks the chat's FIFO (fixture
``native_settlement_unknown_daemon``). Messages sent while paused stay saved behind it. ``/new``
moves the chat to a fresh conversation and keeps those messages saved on the old one
(``test_native_pause_notice`` pins that), so the reset reply has to say how many were left and how
to run them: ``/resume`` the old conversation, then ``/discard``.

An unclean restart is a different case (card ``t_36928a0a``): the next boot settles the chat's
stranded turn ``terminal``, never replays it, and leaves no pause — nothing to ``/discard``. That
boot lane is pinned by ``test_native_pause_notice``; this file's chat never restarts, and the
unknown row's ``owner_epoch`` is asserted equal to the running gateway's epoch.
"""
from contextlib import closing
from http.server import ThreadingHTTPServer
import importlib.machinery
import json
from pathlib import Path
import queue
import sqlite3
import threading
import time

import pytest

from tests.gateway.fixtures.local_recovery_probe import Model, child_env, daemon
from tests.gateway.test_native_telegram_startup_recovery import BotAPI, wait_for

LEFT_MARKER = 'still saved on the previous conversation'
PAUSE_MARKER = 'This conversation is paused'


@pytest.mark.skipif(importlib.machinery.PathFinder.find_spec("telegram") is None,
                    reason="python-telegram-bot not installed (on-demand extra)")
@pytest.mark.platforms("linux")
def test_new_on_a_live_owner_paused_chat_names_the_saved_messages_and_resume_discard_runs_them(tmp_path):
    root = Path(__file__).resolve().parents[2]
    home, user = tmp_path / 'state', tmp_path / 'user'
    home.mkdir(mode=0o700)
    user.mkdir()
    model = ThreadingHTTPServer(('127.0.0.1', 0), Model)
    model.requests = []
    model.blocked, model.release = threading.Event(), threading.Event()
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
    (home / 'config.yaml').write_text(json.dumps(cfg), encoding='utf-8')
    env = child_env()
    env.update(HOME=str(user), USERPROFILE=str(user), HERMES_HOME=str(home), PYTHONPATH=str(root),
               OPENAI_API_KEY='loopback-only', OPENAI_BASE_URL=base, PYTHONUNBUFFERED='1',
               TELEGRAM_BOT_TOKEN='987654321:owned-loopback-fixture', TELEGRAM_ALLOWED_USERS='202')

    def rows():
        with closing(sqlite3.connect(f'file:{home / "state.db"}?mode=ro', uri=True)) as db:
            return {json.loads(payload)['text']: {'session': sid, 'status': status, 'epoch': epoch}
                    for sid, status, epoch, payload in db.execute(
                        'SELECT target_session_id,status,owner_epoch,payload_json FROM session_admissions')}

    def sent_texts():
        # Telegram MarkdownV2 escapes underscores; compare on the unescaped text.
        return [m.get('text', '').replace('\\', '') for m in bot.sent]

    def diagnostic():
        return repr(rows()) + '\n' + repr(sent_texts()) + '\n' + '\n'.join(
            p.read_text(encoding='utf-8')[-6000:] for p in (home / 'logs').glob('*.log'))

    update_id = 0

    def push(text):
        nonlocal update_id
        update_id += 1
        bot.updates.put({'update_id': update_id, 'message': {
            'message_id': update_id, 'date': int(time.time()),
            'chat': {'id': 202, 'type': 'private', 'first_name': 'Owned'},
            'from': {'id': 202, 'is_bot': False, 'first_name': 'Owned'}, 'text': text}})

    def send(text, status):
        push(text)
        wait_for(lambda: rows().get(text, {}).get('status') == status, diagnostic)

    try:
        with daemon(root, home, env, barrier=True,
                    fixture='native_settlement_unknown_daemon.py') as (_proc, desc):
            send('WARM_HISTORY', 'terminal')
            # The next turn's settlement write will keep failing until the test clears this file.
            (home / 'SETTLE_UNAVAILABLE').write_text('', encoding='utf-8')
            send('BLOCK_STARTED', 'started')
            assert model.blocked.wait(20), diagnostic()
            proc.kill()
            assert proc.wait(timeout=10) == -9
        # Rule 3a: a lost chat message no longer pauses its chat (#164405); a lost Desktop/TUI/API
        # turn on the same conversation still does. Seed that genuine pause: the lost turn becomes
        # a non-native (API) turn before the next owner boots.
        with closing(sqlite3.connect(home / 'state.db')) as db:
            db.execute("UPDATE session_admissions SET payload_json=json_remove(payload_json, '$.native_text_v1') "
                       "WHERE json_extract(payload_json, '$.text')='BLOCK_STARTED'")
            db.commit()
        model.release.set()
        with daemon(root, home, env, barrier=False) as (proc, _desc):
            wait_for(lambda: rows()['BLOCK_STARTED']['status'] == 'unknown', diagnostic)
            paused = rows()['BLOCK_STARTED']['session']
            send('AFTER_CRASH_ONE', 'queued')
            send('AFTER_CRASH_TWO', 'queued')
            # The paused chat told its sender so; this is the live-owner pause, not a boot sweep.
            wait_for(lambda: any(PAUSE_MARKER in t for t in sent_texts()), diagnostic)
            before = len(bot.sent)
            push('/new')
            wait_for(lambda: any('Confirm /new' in t for t in sent_texts()[before:]), diagnostic)
            push('/approve')
            wait_for(lambda: any('Session reset' in t or 'New session' in t for t in sent_texts()[before:]),
                     diagnostic)
            reset_reply = next(t for t in sent_texts()[before:] if 'Session reset' in t or 'New session' in t)
            # The reset reply names what it left behind and the way back.
            assert LEFT_MARKER in reset_reply and '2 message' in reset_reply, reset_reply
            assert f'/resume {paused}' in reset_reply and '/discard' in reset_reply, reset_reply
            assert rows()['AFTER_CRASH_ONE']['status'] == 'queued'
            print(json.dumps({'paused': paused, 'epoch': rows()['BLOCK_STARTED']['epoch'],
                              'reset_reply': reset_reply,
                              'pause_notice': next(t for t in sent_texts() if PAUSE_MARKER in t)}))
            # Control: the fresh conversation answers, and a /new with nothing paused says nothing extra.
            send('AFTER_RESET', 'terminal')
            # The way back the reply names works from the chat: resume, discard, and the saved run.
            push(f'/resume {paused}')
            wait_for(lambda: any('Resumed' in t or 'resumed' in t for t in sent_texts()), diagnostic)
            push('/discard')
            wait_for(lambda: rows()['AFTER_CRASH_TWO']['status'] == 'terminal', diagnostic)
            wait_for(lambda: any('RECOVERY_ACK_AFTER_CRASH_TWO' in t for t in sent_texts()), diagnostic)
            assert rows()['BLOCK_STARTED']['status'] == 'terminal', rows()
            before = len(bot.sent)
            push('/new')
            wait_for(lambda: any('Confirm /new' in t or 'Session reset' in t or 'New session' in t
                                 for t in sent_texts()[before:]), diagnostic)
            if any('Confirm /new' in t for t in sent_texts()[before:]):
                push('/approve')
            wait_for(lambda: any('Session reset' in t or 'New session' in t for t in sent_texts()[before:]),
                     diagnostic)
            assert not any(LEFT_MARKER in t for t in sent_texts()[before:]), sent_texts()[before:]
            print(json.dumps({'final_rows': rows(), 'sent': sent_texts()[-4:]}))
    finally:
        model.release.set()
        for peer in (model, bot):
            peer.shutdown()
            peer.server_close()
