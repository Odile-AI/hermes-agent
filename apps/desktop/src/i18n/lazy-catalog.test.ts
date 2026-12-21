import { afterEach, describe, expect, it, vi } from 'vitest'

/** Boot holds English only; another bundled locale is fetched (and its
 *  `defineLocale` merge runs) only when it is selected. */
describe('bundled locale catalog is lazy', () => {
  afterEach(() => {
    vi.resetModules()
  })

  it('boots with English only and loads one locale on demand', async () => {
    vi.resetModules()
    const catalog = await import('./catalog')

    expect(Object.keys(catalog.TRANSLATIONS)).toEqual(['en'])
    expect(catalog.isBundledLocale('ja')).toBe(true)
    expect(catalog.isBundledLocale('pl')).toBe(false)
    expect(catalog.hasBundledLocale('ja')).toBe(false)

    const first = catalog.loadBundledLocale('ja')
    const second = catalog.loadBundledLocale('ja')
    expect(second).toBe(first)

    await first

    expect(catalog.hasBundledLocale('ja')).toBe(true)
    expect(catalog.TRANSLATIONS.ja.boot.ready).not.toBe(catalog.TRANSLATIONS.en.boot.ready)
    expect(Object.keys(catalog.TRANSLATIONS).sort()).toEqual(['en', 'ja'])
  })

  it('preloadAppLocale loads the selected catalog and busts the resolution cache', async () => {
    vi.resetModules()
    const catalog = await import('./catalog')
    const registry = await import('./registry')

    expect(registry.resolveTranslations('de').boot.ready).toBe(catalog.TRANSLATIONS.en.boot.ready)
    expect(catalog.hasBundledLocale('de')).toBe(false)

    await registry.preloadAppLocale('de')

    expect(catalog.hasBundledLocale('de')).toBe(true)
    expect(registry.resolveTranslations('de').boot.ready).toBe(catalog.TRANSLATIONS.de.boot.ready)
    expect(registry.resolveTranslations('de').boot.ready).not.toBe(catalog.TRANSLATIONS.en.boot.ready)
  })
})
