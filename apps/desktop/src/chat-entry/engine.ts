// The chat entry's session/stream engine (ODL-1076): one gateway socket, one
// session, a row list. It owns the wire (session.create, session.resume,
// prompt.submit and the message.* stream events) and publishes plain state
// through the small store; the React layer only renders and submits.
import type { GatewayEvent, SkinPayload, TranscriptMessage } from '@hermes/shared'

import { type ChatGateway, openChatGateway } from './gateway'
import { applySkin } from './skin'
import { type ChatRow, getChatState, setChatState } from './store'

const PROMPT_SUBMIT_TIMEOUT_MS = 1_800_000
const rowId = (): string => `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const submissionId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

let gateway: ChatGateway | null = null
let opening: null | Promise<ChatGateway> = null
let attached: (() => void) | null = null
let openingSession: null | string = null
let pendingDelta = ''
let deltaFrame: null | number = null

function errorText(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message?: unknown }).message)
  return error instanceof Error ? error.message : 'Something went wrong'
}

function writeHash(sessionId: string): void {
  const next = `#/${encodeURIComponent(sessionId)}`
  if (location.hash === next) return
  history.replaceState(null, '', `${location.pathname}${location.search}${next}`)
}

export function sessionIdFromHash(hash: string): null | string {
  const raw = String(hash || '').replace(/^#/, '').split('?')[0].replace(/\/+$/, '')
  // `#/<id>` leaves a leading slash after the trailing one is stripped: read
  // the first path segment without it, or every session id reads as '' and
  // the chat entry starts a blank new chat instead of resuming the session.
  const path = raw.replace(/^\/+/, '')
  if (!path) return null
  const first = path.split('/')[0]
  try {
    return decodeURIComponent(first)
  } catch {
    return first
  }
}

function flushDelta(): void {
  deltaFrame = null
  const text = pendingDelta
  pendingDelta = ''
  if (!text) return
  setChatState(current => {
    const rows = current.rows.slice()
    let index = rows.length - 1
    while (index >= 0 && !(rows[index].role === 'assistant' && !rows[index].sealed)) index -= 1
    if (index < 0) {
      rows.push({ id: rowId(), role: 'assistant', streaming: true, text })
    } else {
      const row = rows[index]
      rows[index] = { ...row, streaming: true, text: row.text + text }
    }
    return { ...current, rows }
  })
}

function scheduleDelta(text: string): void {
  pendingDelta += text
  if (deltaFrame !== null) return
  deltaFrame = requestAnimationFrame(flushDelta)
}

function activeStreamingIndex(rows: ChatRow[]): number {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].role === 'assistant' && !rows[index].sealed) return index
  }
  return -1
}

function eventMatches(event: GatewayEvent): boolean {
  const session = getChatState().sessionId
  const eventSession = (event as { session_id?: string | null }).session_id
  if (!session || !eventSession) return true
  return eventSession === session
}

function handleMessageStart(event: GatewayEvent): void {
  if (!eventMatches(event)) return
  setChatState(current => {
    const rows = current.rows.slice()
    if (activeStreamingIndex(rows) < 0) {
      rows.push({ id: rowId(), role: 'assistant', streaming: true, text: '' })
    }
    return { ...current, busy: true, rows }
  })
}

function handleMessageDelta(event: GatewayEvent): void {
  if (!eventMatches(event)) return
  const text = (event as { payload?: { text?: unknown } }).payload?.text
  if (typeof text === 'string' && text) scheduleDelta(text)
}

function handleMessageInterim(event: GatewayEvent): void {
  if (!eventMatches(event)) return
  if (deltaFrame !== null) {
    cancelAnimationFrame(deltaFrame)
    flushDelta()
  }
  const payload = (event as { payload?: { already_streamed?: boolean; text?: unknown } }).payload
  const text = typeof payload?.text === 'string' ? payload.text : ''
  setChatState(current => {
    const rows = current.rows.slice()
    const index = activeStreamingIndex(rows)
    if (index >= 0) {
      const row = rows[index]
      rows[index] = { ...row, sealed: true, streaming: false, text: text || row.text }
    } else if (text) {
      rows.push({ id: rowId(), role: 'assistant', sealed: true, text })
    }
    return { ...current, rows }
  })
}

function handleMessageComplete(event: GatewayEvent): void {
  if (!eventMatches(event)) return
  if (deltaFrame !== null) {
    cancelAnimationFrame(deltaFrame)
    flushDelta()
  }
  const payload = (event as { payload?: { error?: unknown; status?: unknown; text?: unknown } }).payload
  const finalText = typeof payload?.text === 'string' ? payload.text : ''
  const failed = typeof payload?.status === 'string' && payload.status === 'error'
  const error = failed ? (typeof payload?.error === 'string' && payload.error) || finalText || 'Odile reported an error' : undefined
  setChatState(current => {
    const rows = current.rows.slice()
    const index = activeStreamingIndex(rows)
    if (index >= 0) {
      const row = rows[index]
      rows[index] = {
        ...row,
        error,
        sealed: true,
        streaming: false,
        text: error ? row.text || finalText : finalText || row.text
      }
    } else {
      rows.push({ id: rowId(), role: 'assistant', error, sealed: true, text: error ? finalText : finalText })
    }
    return { ...current, busy: false, rows }
  })
}

function handleFailureEvent(event: GatewayEvent): void {
  if (!eventMatches(event)) return
  const payload = (event as { payload?: { error?: unknown; message?: unknown } }).payload
  const text = typeof payload?.error === 'string' ? payload.error : typeof payload?.message === 'string' ? payload.message : ''
  if (!text) return
  setChatState(current => {
    const rows = current.rows.slice()
    const index = activeStreamingIndex(rows)
    if (index >= 0) {
      rows[index] = { ...rows[index], error: text, sealed: true, streaming: false }
      return { ...current, busy: false, rows }
    }
    return { ...current, busy: false, error: text }
  })
}

function handleReady(event: GatewayEvent): void {
  const payload = (event as { payload?: { skin?: SkinPayload } }).payload
  if (payload?.skin) applySkin(payload.skin)
}

function attach(client: ChatGateway['client']): void {
  attached?.()
  const offs: Array<() => void> = []
  offs.push(client.on('gateway.ready', handleReady))
  offs.push(client.on('message.start', handleMessageStart))
  offs.push(client.on('message.delta', handleMessageDelta))
  offs.push(client.on('message.interim', handleMessageInterim))
  offs.push(client.on('message.complete', handleMessageComplete))
  offs.push(client.on('error', handleFailureEvent))
  offs.push(
    client.onState(state => {
      if (state === 'closed' || state === 'error') {
        setChatState({ connection: 'error' })
      }
    })
  )
  attached = () => {
    for (const off of offs) off()
  }
}

async function ensureGateway(): Promise<ChatGateway> {
  if (gateway && gateway.client.connectionState === 'open') return gateway
  if (!opening) {
    if (gateway) attached?.()
    gateway = null
    setChatState(current => ({ ...current, connection: 'connecting', error: null }))
    const attempt = openChatGateway()
    opening = attempt
    attempt.then(
      opened => {
        if (opening !== attempt) return
        gateway = opened
        attach(opened.client)
        setChatState(current => ({ ...current, connection: 'open' }))
      },
      error => {
        if (opening !== attempt) return
        opening = null
        setChatState(current => ({ ...current, connection: 'error', error: errorText(error) }))
      }
    )
  }
  return opening.then(() => {
    if (!gateway) throw new Error('Not connected to Odile')
    return gateway
  })
}

export function startChatEntry(): void {
  void ensureGateway().catch(() => undefined)
}

function mapTranscriptMessage(message: TranscriptMessage): ChatRow | null {
  const role = String(message.role || '')
  if (role !== 'user' && role !== 'assistant') return null
  if (message.display_kind === 'hidden') return null
  let text = typeof message.text === 'string' ? message.text : ''
  if (!text && typeof message.content === 'string') text = message.content
  if (!text && Array.isArray(message.content)) {
    text = message.content
      .map(part => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
      .join('')
  }
  if (!text.trim()) return null
  return { id: rowId(), role: role as ChatRow['role'], sealed: true, text }
}

export async function openSession(sessionId: string): Promise<void> {
  if (openingSession === sessionId) return
  openingSession = sessionId
  try {
    const opened = await ensureGateway()
    const resumeParams: Record<string, unknown> = { session_id: sessionId }
    if (opened.profile) resumeParams.profile = opened.profile
    const result = await opened.client.request<{
      info?: { running?: boolean }
      messages?: TranscriptMessage[]
      running?: boolean
      session_id?: string
      stored_session_id?: null | string
    }>('session.resume', resumeParams)
    const runtimeId = String(result.session_id || sessionId)
    const storedId = String(result.stored_session_id || sessionId)
    const rows = (result.messages || []).map(mapTranscriptMessage).filter((row): row is ChatRow => row !== null)
    const busy = Boolean(result.running ?? result.info?.running)
    if (activeStreamingIndex(rows) >= 0) {
      const index = activeStreamingIndex(rows)
      rows[index] = { ...rows[index], sealed: false, streaming: busy }
    }
    setChatState(current => ({ ...current, busy, error: null, rows, sessionId: runtimeId, storedId }))
    writeHash(storedId)
  } catch (error) {
    setChatState(current => ({ ...current, error: errorText(error) }))
  } finally {
    if (openingSession === sessionId) openingSession = null
  }
}

export function resetToNewChat(): void {
  pendingDelta = ''
  if (deltaFrame !== null) {
    cancelAnimationFrame(deltaFrame)
    deltaFrame = null
  }
  setChatState(current => ({ ...current, busy: false, error: null, rows: [], sessionId: null, storedId: null }))
}

function permissionDenied(error: unknown): boolean {
  const data = (error as { data?: { code?: unknown; reason?: unknown } } | null)?.data
  const message = errorText(error)
  return data?.reason === 'permission_denied' || /permission|not attached|attach/i.test(message)
}

export async function sendPrompt(rawText: string): Promise<boolean> {
  const text = rawText.replace(/\r\n/g, '\n').trim()
  if (!text) return false
  if (getChatState().busy) return false

  setChatState(current => {
    const rows = current.rows.slice()
    rows.push({ id: rowId(), role: 'user', sealed: true, text })
    rows.push({ id: rowId(), role: 'assistant', streaming: true, text: '' })
    return { ...current, busy: true, error: null, rows }
  })

  try {
    const opened = await ensureGateway()
    let sessionId = getChatState().sessionId
    if (!sessionId) {
      // The gateway socket validates against the canonical create contract
      // (source is cli/tui/gui/acp/tool/oneshot; request_id is the idempotent
      // create key the desktop's own canonical layer sends).
      const params: Record<string, unknown> = { request_id: submissionId(), source: 'gui' }
      if (opened.profile) params.profile = opened.profile
      const created = await opened.client.request<{
        session_id?: string
        stored_session_id?: null | string
        running?: boolean
      }>('session.create', params)
      sessionId = String(created.session_id || '')
      if (!sessionId) throw new Error('Odile did not return a session')
      const storedId = String(created.stored_session_id || sessionId)
      setChatState(current => ({ ...current, sessionId, storedId }))
      writeHash(storedId)
    }
    const submitParams = () => ({ session_id: sessionId, submission_id: submissionId(), text })
    try {
      await opened.client.request('prompt.submit', submitParams(), PROMPT_SUBMIT_TIMEOUT_MS)
    } catch (error) {
      if (!permissionDenied(error)) throw error
      const resumeParams: Record<string, unknown> = { session_id: sessionId }
      if (opened.profile) resumeParams.profile = opened.profile
      await opened.client.request('session.resume', resumeParams)
      await opened.client.request('prompt.submit', submitParams(), PROMPT_SUBMIT_TIMEOUT_MS)
    }
    return true
  } catch (error) {
    const message = errorText(error)
    setChatState(current => {
      const rows = current.rows.slice()
      const index = activeStreamingIndex(rows)
      if (index >= 0 && !rows[index].text) rows.splice(index, 1)
      return { ...current, busy: false, error: message, rows }
    })
    return false
  }
}

export function clearError(): void {
  if (getChatState().error) setChatState({ error: null })
}
