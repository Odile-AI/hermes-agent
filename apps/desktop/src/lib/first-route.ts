// Which renderer entry a browser tab boots.
//
// The Webapp's first route — the empty hash, `/`, the new-chat route — boots
// the slim dashboard entry (src/dashboard-entry.tsx, ODL-1088): the global nav
// rail, the Chats panel with its pinned sessions and the composer, without the
// workspace shell's module graph. A single-segment session id
// (`#/<session-id>`) boots the slim chat entry (src/chat-entry.tsx): the chat
// and its composer only. Every other app path — a full-page route, an overlay,
// an unknown/contributed path — boots the workspace entry (src/main.tsx) as
// before. Native Desktop (window.hermesDesktop) never takes either slim entry:
// its first window is the workspace shell.
//
// Keep CHAT_RESERVED_PATHS in step with APP_ROUTES in app/routes.ts
// (first-route.test.ts pins the two sets).

/** Single-segment hash paths that are NOT chat session ids. */
export const CHAT_RESERVED_PATHS: ReadonlySet<string> = new Set([
  'agents',
  'artifacts',
  'capabilities',
  'command-center',
  'connections',
  'cron',
  'design-system',
  'inbox',
  'messaging',
  'move-to-cloud',
  'profiles',
  'session-import',
  'sessions',
  'settings',
  'starmap',
  'webhooks'
])

/** True for the Webapp's first route: `/`, the empty hash or the new-chat route. */
export function isDashboardFirstRoute(hash: string): boolean {
  const [pathPart] = hash.replace(/^#/, '').split('?')
  const path = pathPart.replace(/\/+$/, '') || '/'
  return path === '/'
}

/** True when the Webapp surface should boot the chat-only entry for this hash. */
export function isChatEntryRoute(hash: string): boolean {
  const [pathPart] = hash.replace(/^#/, '').split('?')
  const path = pathPart.replace(/\/+$/, '') || '/'
  const segment = path.replace(/^\/+/, '')
  if (!segment || segment.includes('/')) return false
  return !CHAT_RESERVED_PATHS.has(segment)
}

/** The Webapp browser surface (the server records it) — native Desktop never sets it. */
export function isWebappSurface(): boolean {
  const win = typeof window === 'undefined' ? undefined : (window as Window & { __HERMES_UI_SURFACE__?: string })
  return !!win && win.__HERMES_UI_SURFACE__ === 'webapp'
}

/** True when this tab boots the chat-only first-route entry. */
export function useChatFirstRoute(hash: string): boolean {
  return isWebappSurface() && isChatEntryRoute(hash)
}
