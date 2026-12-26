import { describe, expect, it } from 'vitest'

import { APP_ROUTES } from '@/app/routes'

import { CHAT_RESERVED_PATHS, isChatEntryRoute, isDashboardFirstRoute, isWebappSurface } from './first-route'

describe('first-route: which renderer entry a Webapp tab boots', () => {
  it('reserves every full-page APP_ROUTES path (the chat route "/" excepted)', () => {
    const fullPages = APP_ROUTES.map(route => route.path)
      .filter(path => path !== '/')
      .map(path => path.replace(/^\/+/, ''))
      .sort()

    // One source: a new APP_ROUTE must be added to the chat entry's reserved
    // set in the same change, or its URL would boot the chat entry instead.
    const reserved = [...CHAT_RESERVED_PATHS].sort()

    expect(fullPages.filter(path => !CHAT_RESERVED_PATHS.has(path))).toEqual([])
    expect(reserved.filter(path => !fullPages.includes(path))).toEqual(['move-to-cloud', 'sessions'])
  })

  it('sends the empty hash and the new-chat route to the workspace dashboard, not the chat entry', () => {
    const dashboardHashes: string[] = []

    dashboardHashes.push('')
    dashboardHashes.push('#')
    dashboardHashes.push('#/')
    dashboardHashes.push('#/?x=1')

    for (const hash of dashboardHashes) {
      expect(isChatEntryRoute(hash)).toBe(false)
    }
  })

  it('sends the empty hash and the new-chat route to the slim dashboard entry', () => {
    for (const hash of ['', '#', '#/', '#/?x=1']) {
      expect(isDashboardFirstRoute(hash)).toBe(true)
    }
    for (const hash of ['#/local-abc123', '#/settings', '#/sessions', '#/settings/advanced']) {
      expect(isDashboardFirstRoute(hash)).toBe(false)
    }
  })

  it('sends single-segment session ids to the chat entry', () => {
    const chatHashes: string[] = []

    chatHashes.push('#/local-abc123')
    chatHashes.push('#/local-abc123?y=2')
    chatHashes.push('#/2026-12-23')

    for (const hash of chatHashes) {
      expect(isChatEntryRoute(hash)).toBe(true)
    }
  })

  it('sends every reserved path, nested path and overlay to the workspace entry', () => {
    for (const path of [...CHAT_RESERVED_PATHS, 'settings/advanced', 'session/local-abc']) {
      expect(isChatEntryRoute(`#/${path}`)).toBe(false)
    }
  })

  it('never treats native Desktop as the Webapp surface', () => {
    expect(isWebappSurface()).toBe(false)
  })
})
