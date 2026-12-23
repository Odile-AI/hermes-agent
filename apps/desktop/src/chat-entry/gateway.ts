// The slim Webapp chat entry's gateway transport (ODL-1076).
//
// One socket to the serving gateway: a one-use ticket minted by the same
// origin (POST /api/webapp/socket-ticket?socket=gateway), the shared JSON-RPC
// WebSocket client over /api/ws, and the few RPCs the chat route needs. The
// desktop's full bridge (connections, profiles, cloud, plugins, terminals)
// is not on this route.
import { JsonRpcGatewayClient } from '@hermes/shared'

export interface ChatBootstrap {
  authRequired: boolean
  basePath: string
  profile: string
  token: string
}

export function chatBootstrap(): ChatBootstrap {
  const win = window as Window & {
    __HERMES_AUTH_REQUIRED__?: boolean
    __HERMES_BASE_PATH__?: string
    __HERMES_DASHBOARD_PROFILE__?: string
    __HERMES_UI_SURFACE__?: string
  }
  const raw = String(win.__HERMES_BASE_PATH__ || '').trim()
  const basePath = raw ? (raw.startsWith('/') ? raw : `/${raw}`).replace(/\/+$/, '') : ''
  const authRequired = win.__HERMES_AUTH_REQUIRED__ === true
  const privateSession = !authRequired && win.__HERMES_UI_SURFACE__ === 'webapp'
  let token = ''

  if (privateSession) {
    try {
      token = sessionStorage.getItem(`hermes.webapp.session.v1:${JSON.stringify([location.origin, basePath])}`) || ''
    } catch {
      token = ''
    }
  }

  return { authRequired, basePath, profile: String(win.__HERMES_DASHBOARD_PROFILE__ || '').trim(), token }
}

async function jsonRequest<T>(bootstrap: ChatBootstrap, path: string, method: string): Promise<T> {
  const headers: Record<string, string> = {}
  if (bootstrap.token) headers['X-Hermes-Session-Token'] = bootstrap.token
  const response = await fetch(`${bootstrap.basePath}${path}`, {
    credentials: 'same-origin',
    headers,
    method
  })
  if (!response.ok) {
    throw new Error(`Hermes answered ${response.status} for ${path}`)
  }
  return (await response.json()) as T
}

/** Mint a one-use gateway socket ticket and build the ws:// URL on this origin. */
export async function gatewaySocketUrl(): Promise<string> {
  const bootstrap = chatBootstrap()
  const query = new URLSearchParams({ socket: 'gateway' })
  if (bootstrap.profile) query.set('profile', bootstrap.profile)
  const minted = await jsonRequest<{ ticket?: string }>(
    bootstrap,
    `/api/webapp/socket-ticket?${query.toString()}`,
    'POST'
  )
  const ticket = String(minted?.ticket || '').trim()
  if (!ticket) throw new Error('Hermes did not return a gateway socket ticket')
  const url = new URL(`${bootstrap.basePath}/api/ws`, location.origin)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const params = new URLSearchParams()
  if (bootstrap.profile) params.set('profile', bootstrap.profile)
  params.set('ticket', ticket)
  url.search = params.toString()
  return url.toString()
}

export interface ChatGateway {
  client: JsonRpcGatewayClient
  profile: string
}

export async function openChatGateway(): Promise<ChatGateway> {
  const bootstrap = chatBootstrap()
  const client = new JsonRpcGatewayClient({
    closedErrorMessage: 'The connection to Odile closed',
    connectErrorMessage: 'Could not reach Odile',
    requestTimeoutMs: 60_000
  })
  await client.connect(await gatewaySocketUrl())
  return { client, profile: bootstrap.profile }
}
