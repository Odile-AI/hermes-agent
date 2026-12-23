// A minimal external store for the chat entry: one session, its rows, the
// connection state. React subscribes with useSyncExternalStore.
import { useSyncExternalStore } from 'react'

export type ChatRowRole = 'assistant' | 'system' | 'user'

export interface ChatRow {
  error?: string
  id: string
  role: ChatRowRole
  sealed?: boolean
  streaming?: boolean
  text: string
}

export interface ChatState {
  busy: boolean
  connection: 'connecting' | 'error' | 'open' | 'idle'
  error: null | string
  rows: ChatRow[]
  sessionId: null | string
  storedId: null | string
}

const initial: ChatState = {
  busy: false,
  connection: 'idle',
  error: null,
  rows: [],
  sessionId: null,
  storedId: null
}

let state: ChatState = initial
const listeners = new Set<() => void>()

export function getChatState(): ChatState {
  return state
}

export function setChatState(patch: Partial<ChatState> | ((current: ChatState) => ChatState)): void {
  const next = typeof patch === 'function' ? patch(state) : { ...state, ...patch }
  if (next === state) return
  state = next
  for (const listener of listeners) listener()
}

export function replaceChatState(next: ChatState): void {
  state = next
  for (const listener of listeners) listener()
}

export function subscribeChat(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useChatState(): ChatState {
  return useSyncExternalStore(subscribeChat, getChatState, getChatState)
}
