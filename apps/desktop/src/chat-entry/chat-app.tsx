import { memo, type ComponentType, type KeyboardEvent, useEffect, useRef, useState } from 'react'

import { isChatEntryRoute } from '@/lib/first-route'

import {
  clearError,
  openSession,
  resetToNewChat,
  sendPrompt,
  sessionIdFromHash,
  startChatEntry
} from './engine'
import { type ChatRow, getChatState, useChatState } from './store'

type MarkdownRowComponent = ComponentType<{ streaming: boolean; text: string }>

let markdownRow: MarkdownRowComponent | null = null
let markdownLoad: Promise<void> | null = null
let markdownFailed = false
const markdownWaiters = new Set<() => void>()

function ensureMarkdown(): Promise<void> {
  if (!markdownLoad) {
    markdownLoad = import('./markdown-lazy')
      .then(module => {
        markdownRow = module.MarkdownRow
      })
      .catch(() => {
        markdownFailed = true
      })
      .finally(() => {
        for (const notify of markdownWaiters) notify()
        markdownWaiters.clear()
      })
  }
  return markdownLoad
}

/** Warm the reply renderer on the first interaction with the composer.
 *
 * The markdown stack stays off the no-click first route (vendor-md and
 * markdown-text are not in its asset list) but its load and evaluation must
 * not land inside the first reply's render task (measured 202-313 ms at 4×
 * CPU against the 200 ms fence budget). Starting on pointerdown/focus/input
 * gives the click-to-send window the head start. */
function warmMarkdown(): void {
  void ensureMarkdown()
}

function useMarkdownRow(): MarkdownRowComponent | 'failed' | null {
  const [row, setRow] = useState<MarkdownRowComponent | 'failed' | null>(() =>
    markdownRow ? markdownRow : markdownFailed ? 'failed' : null
  )
  useEffect(() => {
    if (row) return
    // Store the loaded component as a value: a bare setRow(Component) would
    // let React call it as a functional updater and pass it the old state.
    const notify = () => setRow(() => markdownRow ?? (markdownFailed ? 'failed' : null))
    markdownWaiters.add(notify)
    void ensureMarkdown()
    return () => {
      markdownWaiters.delete(notify)
    }
  }, [row])
  return row
}

/** The Odile empty-state sentence (templates/webapp-brand.js INTRO_SENTENCE). */
const INTRO_COPY = 'Ask a question. Give me a task. For example, what annoyed you the most yesterday?'

const AssistantRow = memo(function AssistantRow({ row }: { row: ChatRow }) {
  const Markdown = useMarkdownRow()
  const Ready = Markdown && Markdown !== 'failed' ? Markdown : null
  const waiting = !row.text && row.streaming
  // Hold the text until the renderer is loaded: painting plain text first
  // would put the reply's text marker (and so the reply's start) before the
  // markdown render, counting the renderer's load/evaluation inside the
  // reply's long-task budget.
  const loadingRow = Boolean(row.text) && Markdown === null

  return (
    <div className="odl-row odl-row-assistant" data-role="assistant">
      {row.text ? (
        <div className="odl-md">
          {Ready ? (
            <Ready streaming={Boolean(row.streaming)} text={row.text} />
          ) : loadingRow ? null : (
            <p className="odl-md-plain">{row.text}</p>
          )}
        </div>
      ) : null}
      {waiting || loadingRow ? (
        <p className="odl-waiting" aria-live="polite">
          Working…
        </p>
      ) : null}
      {row.error ? (
        <p className="odl-row-error" role="alert">
          {row.error}
        </p>
      ) : null}
    </div>
  )
})

function Composer({ busy, error }: { busy: boolean; error: null | string }) {
  const editor = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState('')

  const read = () => (editor.current?.innerText || '').replace(/\u00a0/g, ' ').replace(/\n$/, '')
  const clear = () => {
    if (editor.current) editor.current.innerText = ''
    setDraft('')
  }
  const submit = () => {
    if (busy) return
    const text = read().trim()
    if (!text) return
    clear()
    void sendPrompt(text)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }

  return (
    <>
      {error ? (
        <div className="odl-banner-error" id="odl-notice" role="alert">
          <span className="odl-banner-error-text">{error}</span>
          <button className="odl-banner-dismiss" onClick={clearError} type="button">
            Dismiss
          </button>
        </div>
      ) : null}
      <div className="odl-composer" data-slot="composer-root">
        <div
          ref={editor}
          aria-describedby={error ? 'odl-notice' : undefined}
          aria-label="Message Odile"
          aria-multiline="true"
          className="odl-composer-input"
          contentEditable
          data-placeholder="Message Odile"
          onFocus={warmMarkdown}
          onInput={event => {
            warmMarkdown()
            setDraft((event.currentTarget.innerText || '').replace(/\n$/, ''))
          }}
          onKeyDown={onKeyDown}
          onPointerDown={warmMarkdown}
          role="textbox"
          suppressContentEditableWarning
        />
        <button
          aria-label="Send"
          className="odl-send"
          disabled={busy || !draft.trim()}
          onClick={submit}
          type="button"
        >
          Send
        </button>
      </div>
    </>
  )
}

export function ChatApp() {
  const state = useChatState()

  useEffect(() => {
    const id = sessionIdFromHash(location.hash)
    if (id) void openSession(id)
    else startChatEntry()

    const onHash = () => {
      if (!isChatEntryRoute(location.hash)) {
        location.reload()
        return
      }
      const next = sessionIdFromHash(location.hash)
      if (next) {
        if (next !== getChatState().storedId) void openSession(next)
      } else if (getChatState().storedId) {
        resetToNewChat()
      } else {
        startChatEntry()
      }
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const empty = state.rows.length === 0

  const firstUser = state.rows.find(row => row.role === 'user')?.text.trim() || ''
  const title = (state.storedId && firstUser ? firstUser.split('\n')[0].slice(0, 80) : '') || 'Untitled chat'

  return (
    <div className="odl-chat">
      <header className="odl-top">
        <button
          aria-label={title}
          className="odl-chat-title"
          onClick={() => document.querySelector<HTMLElement>('.odl-composer-input')?.focus()}
          title={title}
          type="button"
        >
          {title}
        </button>
        <a className="odl-workspace-link" href="#/settings">
          Workspace
        </a>
      </header>
      <main className="odl-thread" data-slot="chat-thread">
        {empty ? (
          <div className="odl-intro" data-slot="aui_intro">
            <div>
              <p className="odl-intro-copy">{INTRO_COPY}</p>
            </div>
          </div>
        ) : (
          state.rows.map(row =>
            row.role === 'assistant' ? (
              <AssistantRow key={row.id} row={row} />
            ) : (
              <div className="odl-row odl-row-user" data-role={row.role} key={row.id}>
                <p className="odl-bubble">{row.text}</p>
              </div>
            )
          )
        )}
      </main>
      <Composer busy={state.busy} error={state.error} />
    </div>
  )
}
