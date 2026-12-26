import { memo, type ComponentType, type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react'

import { isChatEntryRoute, isDashboardFirstRoute } from '@/lib/first-route'

import {
  clearError,
  resetToNewChat,
  sendPrompt,
  sessionIdFromHash,
  startChatEntry
} from '../chat-entry/engine'
import { chatBootstrap } from '../chat-entry/gateway'
import { type ChatRow, getChatState, useChatState } from '../chat-entry/store'

type MarkdownRowComponent = ComponentType<{ streaming: boolean; text: string }>

let markdownRow: MarkdownRowComponent | null = null
let markdownLoad: Promise<void> | null = null
let markdownFailed = false
const markdownWaiters = new Set<() => void>()

function ensureMarkdown(): Promise<void> {
  if (!markdownLoad) {
    markdownLoad = import('../chat-entry/markdown-lazy')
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

/** Warm the reply renderer on the first composer interaction (ODL-1076): the
 * markdown stack stays off the no-click first route, and its load/evaluation
 * must not land inside the first reply's render task. */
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

interface SessionRow {
  id: string
  last_active?: number
  message_count?: number
  pinned?: boolean | null
  preview?: string | null
  profile?: string | null
  source?: string | null
  started_at?: number
  title?: string | null
}

function sessionTitle(row: SessionRow): string {
  const title = typeof row.title === 'string' ? row.title.trim() : ''
  if (title) return title
  const preview = typeof row.preview === 'string' ? row.preview.trim().split('\n')[0] : ''
  return preview.slice(0, 80) || 'Untitled chat'
}

/** A session row's real last-active, relative to now (BRAND.md §Voice: dates
 * and times are the measured value, never a placeholder). */
function relativeTime(stamp: number | undefined): string {
  if (typeof stamp !== 'number' || !Number.isFinite(stamp) || stamp <= 0) return ''
  const ms = stamp < 1e12 ? stamp * 1000 : stamp
  const elapsed = Date.now() - ms
  if (elapsed < 60_000) return 'now'
  const minutes = Math.floor(elapsed / 60_000)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo ago`
  return `${Math.floor(days / 365)}y ago`
}

async function fetchSessions(signal: AbortSignal): Promise<SessionRow[]> {
  const bootstrap = chatBootstrap()
  const headers: Record<string, string> = {}
  if (bootstrap.token) headers['X-Hermes-Session-Token'] = bootstrap.token
  const query = new URLSearchParams({
    archived: 'exclude',
    limit: '40',
    min_messages: '1',
    offset: '0',
    order: 'recent'
  })
  const response = await fetch(`${bootstrap.basePath}/api/sessions?${query.toString()}`, {
    credentials: 'same-origin',
    headers,
    signal
  })
  if (!response.ok) {
    throw new Error(`Odile answered ${response.status} for /api/sessions`)
  }
  const data = (await response.json()) as { sessions?: unknown }
  return Array.isArray(data.sessions) ? (data.sessions as SessionRow[]) : []
}

const AssistantRow = memo(function AssistantRow({ row }: { row: ChatRow }) {
  const Markdown = useMarkdownRow()
  const Ready = Markdown && Markdown !== 'failed' ? Markdown : null
  const waiting = !row.text && row.streaming
  const loadingRow = Boolean(row.text) && Markdown === null

  return (
    <div className="odl-drow odl-drow-assistant" data-role="assistant">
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

  const warm = () => {
    warmMarkdown()
    // The gateway carries the skin and the send path; open it on the first
    // interaction instead of on the no-click first route.
    startChatEntry()
  }
  const read = () => (editor.current?.innerText || '').replace(/\u00a0/g, ' ').replace(/\n$/, '')
  const clear = () => {
    if (editor.current) editor.current.innerText = ''
    setDraft('')
  }
  const dismissError = () => {
    clearError()
    editor.current?.focus()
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
        <div className="odl-notice" id="odl-dnotice">
          <span className="odl-notice-text" role="alert">
            {error}
          </span>
          <button className="odl-notice-dismiss" onClick={dismissError} type="button">
            Dismiss
          </button>
        </div>
      ) : null}
      <div className="odl-dcomposer" data-slot="composer-root">
        <div
          ref={editor}
          aria-describedby={error ? 'odl-dnotice' : undefined}
          aria-label="Ask Odile"
          aria-multiline="true"
          className="odl-dinput"
          contentEditable
          data-placeholder="Ask Odile"
          data-slot="composer-rich-input"
          onFocus={warm}
          onInput={event => {
            warm()
            setDraft((event.currentTarget.innerText || '').replace(/\n$/, ''))
          }}
          onKeyDown={onKeyDown}
          onPointerDown={warm}
          role="textbox"
          suppressContentEditableWarning
        />
        <button
          aria-label="Send"
          className="odl-dsend"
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

/* The global nav rail's rows, each naming a route the workspace entry
   (src/app/routes.ts / APP_ROUTES) already serves. Chats is this page. */
const NAV_ITEMS = [
  { icon: 'chat', id: 'chats', label: 'Chats', path: null },
  { icon: 'agent', id: 'agents', label: 'Agents', path: '/agents' },
  { icon: 'link', id: 'connections', label: 'Connections', path: '/connections' },
  { icon: 'market', id: 'market', label: 'Market', path: '/capabilities' },
  { icon: 'book', id: 'library', label: 'Library', path: '/artifacts' },
  { icon: 'clock', id: 'routines', label: 'Routines', path: '/cron' },
  { icon: 'inbox', id: 'inbox', label: 'Inbox', path: '/inbox' }
] as const

const ICON_PATHS: Record<string, string> = {
  agent: 'M4 7h12v8H4zM7 5v2M13 5v2M7 11h.01M13 11h.01M10 15v2',
  bell: 'M5 14h10l-1.2-1.6V9a3.8 3.8 0 0 0-7.6 0v3.4zM8.5 16.5a1.5 1.5 0 0 0 3 0',
  book: 'M4.5 4.5h4a2 2 0 0 1 2 2v9a2 2 0 0 0-2-1h-4zM15.5 4.5h-4a2 2 0 0 0-2 2v9a2 2 0 0 1 2-1h4z',
  chat: 'M4 5h12v8H8l-4 3z',
  clock: 'M10 5a5 5 0 1 0 0 10A5 5 0 0 0 10 5zM10 7.5V10l2 1.2',
  gear: 'M10 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM10 3.5v1.6M10 14.9v1.6M3.5 10h1.6M14.9 10h1.6M5.4 5.4l1.1 1.1M13.5 13.5l1.1 1.1M14.6 5.4l-1.1 1.1M6.5 13.5l-1.1 1.1',
  inbox: 'M3.5 11.5h13V16h-13zM3.5 11.5l1.5-5h10l1.5 5M8 13.5h4',
  link: 'M8.5 11.5l3-3M7 8.5l-1.5 1.5a2.1 2.1 0 0 0 3 3L10 11.5M13 11.5l1.5-1.5a2.1 2.1 0 0 0-3-3L10 8.5',
  market: 'M4 7.5l1-3h10l1 3M4 7.5h12V16H4zM8 10.5h4'
}

function NavIcon({ name }: { name: string }) {
  return (
    <svg aria-hidden="true" className="odl-dnav-svg" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 20 20">
      <path d={ICON_PATHS[name] || ICON_PATHS.chat} />
    </svg>
  )
}

function SessionRowButton({ onOpen, row }: { onOpen: (row: SessionRow) => void; row: SessionRow }) {
  const title = sessionTitle(row)
  const when = relativeTime(row.last_active)
  return (
    <div className="odl-dsession">
      <button aria-label={title} className="odl-dsession-open" onClick={() => onOpen(row)} type="button">
        <span className="odl-dsession-title">{title}</span>
      </button>
      <span aria-hidden="true" className="odl-dsession-meta">
        {when ? `Hermes · ${when}` : 'Hermes'}
      </span>
    </div>
  )
}

const PHONE_MEDIA = '(max-width: 860px)'

export function DashboardApp() {
  const state = useChatState()
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [navOpen, setNavOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const drawer = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // The gateway carries the gateway.ready skin and the send path.
    startChatEntry()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetchSessions(controller.signal)
      .then(rows => setSessions(rows))
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const onHash = () => {
      const hash = location.hash
      if (isChatEntryRoute(hash)) {
        // The composer wrote the new session id after its first send: keep
        // showing the thread inline. Any other session id is the chat entry's.
        const next = sessionIdFromHash(hash)
        if (next && next === getChatState().storedId) return
        location.reload()
        return
      }
      if (isDashboardFirstRoute(hash)) {
        if (getChatState().storedId) resetToNewChat()
        return
      }
      // Any other route is the workspace app's: let the entry pick it.
      location.reload()
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const closeNav = useCallback((restoreFocus = false) => {
    setNavOpen(false)
    if (restoreFocus) menuButton.current?.focus()
  }, [])

  // The phone drawer (≤860): focus moves into the open drawer, Tab is trapped
  // inside it, Escape closes it and focus returns to the menu button
  // (BRAND.md §Interaction: overlays trap Tab, close on Escape, restore the
  // opener). The drawer is not an overlay on wider screens.
  useEffect(() => {
    if (!navOpen) return
    const media = typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_MEDIA) : null
    if (media && !media.matches) return
    closeButton.current?.focus()
    const focusables = (): HTMLElement[] => {
      const nodes = drawer.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
      return Array.from(nodes || []).filter(node => node.getClientRects().length > 0)
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setNavOpen(false)
        menuButton.current?.focus()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusables()
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement as HTMLElement | null
      const inside = Boolean(active && drawer.current?.contains(active))
      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault()
          last.focus()
        }
      } else if (!inside || active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    const onMediaChange = () => {
      if (media && !media.matches) setNavOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    media?.addEventListener?.('change', onMediaChange)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      media?.removeEventListener?.('change', onMediaChange)
    }
  }, [navOpen])

  const openSessionRow = (row: SessionRow) => {
    setNavOpen(false)
    window.location.hash = `#/${encodeURIComponent(row.id)}`
    window.location.reload()
  }

  const newChat = () => {
    setNavOpen(false)
    resetToNewChat()
    if (location.hash && location.hash !== '#/') {
      history.replaceState(null, '', `${location.pathname}${location.search}#/`)
    }
    const input = document.querySelector<HTMLElement>('.odl-dinput')
    input?.focus()
  }

  // Every nav row goes to the workspace entry's own route (src/app/routes.ts):
  // set the hash and boot the workspace entry on it (src/entry.ts).
  const goTo = (path: string | null) => {
    setNavOpen(false)
    if (!path) {
      menuButton.current?.focus()
      return
    }
    window.location.hash = `#${path}`
    window.location.reload()
  }

  const pinned = sessions.filter(row => row.pinned === true)
  const recents = sessions.filter(row => row.pinned !== true).slice(0, 8)

  return (
    <div className={`odl-dash${navOpen ? ' odl-nav-open' : ''}`}>
      {navOpen ? <div aria-hidden="true" className="odl-dscrim" onClick={() => closeNav(true)} /> : null}
      <div className="odl-dside" ref={drawer}>
        <aside aria-label="Odile" className="odl-dnav">
          <div className="odl-dbrand">
            <span className="odl-dbrand-name">Odile</span>
            <button
              aria-label="Close sidebar"
              className="odl-dnav-close"
              onClick={() => closeNav(true)}
              ref={closeButton}
              type="button"
            >
              <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" viewBox="0 0 20 20">
                <path d="M5 5l10 10M15 5L5 15" />
              </svg>
            </button>
          </div>
          <nav aria-label="Primary" className="odl-dnav-list">
            {NAV_ITEMS.map(item => (
              <button
                aria-current={item.id === 'chats' ? 'page' : undefined}
                aria-label={item.label}
                className={`odl-dnav-item${item.id === 'chats' ? ' odl-dnav-active' : ''}`}
                key={item.id}
                onClick={() => goTo(item.path)}
                type="button"
              >
                <NavIcon name={item.icon} />
                <span className="odl-dnav-label">{item.label}</span>
              </button>
            ))}
          </nav>
          <div className="odl-dnav-foot">
            <button aria-label="Settings" className="odl-dnav-item" onClick={() => goTo('/settings')} type="button">
              <NavIcon name="gear" />
              <span className="odl-dnav-label">Settings</span>
            </button>
          </div>
        </aside>

        <section aria-label="Chats list" className="odl-dchats">
          <header className="odl-dchats-head">
            <p className="odl-dchats-title">Chats</p>
          </header>
          <button className="odl-dnew" onClick={newChat} type="button">
            <span aria-hidden="true" className="odl-dnew-ico">
              +
            </span>
            <span className="portal-new-session-label">New chat</span>
          </button>
          {pinned.length > 0 ? (
            <div className="odl-dsection">
              <p className="odl-dsection-head">Pinned</p>
              {pinned.map(row => (
                <SessionRowButton key={row.id} onOpen={openSessionRow} row={row} />
              ))}
            </div>
          ) : null}
          <div className="odl-dsection">
            <p className="odl-dsection-head">Agents</p>
            <div className="odl-dagent-card">
              <span aria-hidden="true" className="odl-dagent-mark">
                H
              </span>
              <span className="odl-dagent-text">
                <span className="odl-dagent-name">Hermes</span>
                <span className="odl-dagent-count">
                  {sessions.length} {sessions.length === 1 ? 'chat' : 'chats'}
                </span>
              </span>
            </div>
            {recents.map(row => (
              <SessionRowButton key={row.id} onOpen={openSessionRow} row={row} />
            ))}
          </div>
        </section>
      </div>

      <main className="odl-dmain">
        <header className="odl-dtop">
          <button
            aria-label={navOpen ? 'Close sidebar' : 'Open sidebar'}
            aria-expanded={navOpen}
            className="odl-dmenu"
            onClick={() => setNavOpen(open => !open)}
            ref={menuButton}
            type="button"
          >
            <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" viewBox="0 0 20 20">
              <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />
            </svg>
          </button>
        </header>
        <div className="odl-dscroll">
          {state.rows.length === 0 ? (
            <div className="odl-dwelcome">
              <h1 className="odl-dwelcome-title">Welcome to Odile</h1>
              <p className="odl-dwelcome-copy">
                Ask a question. Give me a task. For example, what annoyed you the most yesterday?
              </p>
            </div>
          ) : (
            <div className="odl-dthread">
              {state.rows.map(row =>
                row.role === 'assistant' ? (
                  <AssistantRow key={row.id} row={row} />
                ) : (
                  <div className="odl-drow odl-drow-user" data-role={row.role} key={row.id}>
                    <p className="odl-dbubble">{row.text}</p>
                  </div>
                )
              )}
            </div>
          )}
        </div>
        <Composer busy={state.busy} error={state.error} />
      </main>
    </div>
  )
}
