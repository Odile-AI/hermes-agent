import { describe, expect, it } from 'vitest'

import { sessionIdFromHash } from './engine'

describe('sessionIdFromHash: the single-segment session id in the hash', () => {
  it('reads the id from the chat-entry route `#/<id>`', () => {
    expect(sessionIdFromHash('#/local-931d9e32abcd')).toBe('local-931d9e32abcd')
  })

  it('decodes a percent-encoded id and ignores a query string', () => {
    expect(sessionIdFromHash('#/local-abc%20123?y=2')).toBe('local-abc 123')
  })

  it('tolerates a leading slash and trailing slashes', () => {
    expect(sessionIdFromHash('/local-abc')).toBe('local-abc')
    expect(sessionIdFromHash('#/local-abc/')).toBe('local-abc')
  })

  it('answers null for the dashboard route and the empty hash', () => {
    expect(sessionIdFromHash('')).toBeNull()
    expect(sessionIdFromHash('#')).toBeNull()
    expect(sessionIdFromHash('#/')).toBeNull()
    expect(sessionIdFromHash('#//')).toBeNull()
  })
})
