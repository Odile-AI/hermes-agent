// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createBrowserUiPreferences } from './browser-ui-preferences'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('browser UI preferences poll (ODL-991)', () => {
  it('polls once per 30 s while visible, not every 10 s, and re-reads at once on focus', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })

    const api = vi.fn(async () => ({ exists: true, revision: 1, values: {} }))
    const bridge = createBrowserUiPreferences(api as never)
    const received = vi.fn()
    const stop = bridge.onChanged?.(received)

    await vi.advanceTimersByTimeAsync(29_000)
    expect(api).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1_000)
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ path: '/api/ui-preferences' }))
    expect(received).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(20_000)
    expect(api).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(api).toHaveBeenCalledTimes(2)

    window.dispatchEvent(new Event('focus'))
    expect(api).toHaveBeenCalledTimes(3)

    stop?.()
  })
})
