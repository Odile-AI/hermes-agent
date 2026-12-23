import { lazy, memo, type KeyboardEvent, Suspense, useEffect, useRef, useState } from 'react'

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

const LazyMarkdown = lazy(() => import('./markdown-lazy').then(module => ({ default: module.MarkdownRow })))

/** The Odile empty-state sentence (templates/webapp-brand.js INTRO_SENTENCE). */
const INTRO_COPY = 'Ask a question. Give me a task. For example, what annoyed you the most yesterday?'

const AssistantRow = memo(function AssistantRow({ row }: { row: ChatRow }) {
  const waiting = !row.text && row.streaming
  return (
    <div className="odl-row odl-row-assistant" data-role="assistant">
      {row.text ? (
        <div className="odl-md">
          <Suspense fallback={<p className="odl-md-plain">{row.text}</p>}>
            <LazyMarkdown streaming={Boolean(row.streaming)} text={row.text} />
          </Suspense>
        </div>
      ) : null}
      {waiting ? (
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

function Composer({ busy }: { busy: boolean }) {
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
    <div className="odl-composer" data-slot="composer-root">
      <div
        ref={editor}
        aria-label="Message Hermes"
        aria-multiline="true"
        className="odl-composer-input"
        contentEditable
        data-placeholder="Message Hermes"
        onInput={event => setDraft((event.currentTarget.innerText || '').replace(/\n$/, ''))}
        onKeyDown={onKeyDown}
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
    // Warm the reply renderer after the composer has painted: the markdown
    // stack's load and evaluation are the reply's cost when they land inside
    // the first reply's render task (a 243-313 ms task at 4× CPU measured);
    // preloading it on idle keeps that work out of the fence reply without
    // putting it on the first-route closure.
    const warm = () => {
      void import('./markdown-lazy').catch(() => undefined)
    }
    let cancelWarm: () => void = () => undefined
    if (typeof window.requestIdleCallback === 'function') {
      const idle = window.requestIdleCallback(warm, { timeout: 1500 })
      cancelWarm = () => window.cancelIdleCallback(idle)
    } else {
      const timer = window.setTimeout(warm, 0)
      cancelWarm = () => window.clearTimeout(timer)
    }
    return () => {
      window.removeEventListener('hashchange', onHash)
      cancelWarm()
    }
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
        {state.error ? (
          <p className="odl-banner-error" onClick={clearError} role="alert">
            {state.error}
          </p>
        ) : null}
      </main>
      <Composer busy={state.busy} />
    </div>
  )
}
