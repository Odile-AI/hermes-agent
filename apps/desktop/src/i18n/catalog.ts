import type { RedesignOverlay } from './redesign/types'
import { en } from './en'
import { enRedesign } from './redesign/en'
import type { BundledLocale, Translations } from './types'

/** The locale ids the app bundles. A static list, never derived from the
 *  loaded catalogs: at boot only the active locale and English are in memory,
 *  so "is this a bundled locale?" must not depend on which chunks have loaded. */
export const BUNDLED_LOCALES = [
  'en',
  'zh',
  'zh-hant',
  'ja',
  'ar',
  'ru',
  'fr',
  'de',
  'es'
] as const satisfies readonly BundledLocale[]

/** The catalogs currently in memory. English is always present (it is the
 *  fallback for every untranslated key); another bundled locale is populated
 *  by `loadBundledLocale()` when it becomes active or is switched to — never
 *  by a static import, so its `defineLocale` merge does not run at boot.
 *  Index through `resolveTranslations()` unless the caller has awaited
 *  `preloadAppLocale()` for that id. */
const loadedTranslations: Partial<Record<BundledLocale, Translations>> = { en }
export const TRANSLATIONS = loadedTranslations as Record<BundledLocale, Translations>

/** The redesigned-shell wording overlays in memory; same lazy rule as
 *  `TRANSLATIONS` (English is present, the rest arrive with their locale). */
const loadedRedesign: Partial<Record<BundledLocale, RedesignOverlay>> = { en: enRedesign }
export const REDESIGN_OVERLAYS = loadedRedesign as Record<BundledLocale, RedesignOverlay>

type BundledLoader = () => Promise<readonly [Translations, RedesignOverlay]>

/** One dynamic-import pair per non-English locale: Vite emits a separate
 *  chunk per entry, so the first route downloads only the active locale's
 *  strings and overlay (plus the English chunks already in the graph). Every
 *  loader is a literal `import()` so Rollup can split it; a computed path
 *  would pull the whole directory into one module. */
const BUNDLED_LOADERS: Record<Exclude<BundledLocale, 'en'>, BundledLoader> = {
  zh: async () => [(await import('./zh')).zh, (await import('./redesign/zh')).zhRedesign],
  'zh-hant': async () => [
    (await import('./zh-hant')).zhHant,
    (await import('./redesign/zh-hant')).zhHantRedesign
  ],
  ja: async () => [(await import('./ja')).ja, (await import('./redesign/ja')).jaRedesign],
  ar: async () => [(await import('./ar')).ar, (await import('./redesign/ar')).arRedesign],
  ru: async () => [(await import('./ru')).ru, (await import('./redesign/ru')).ruRedesign],
  fr: async () => [(await import('./fr')).fr, (await import('./redesign/fr')).frRedesign],
  de: async () => [(await import('./de')).de, (await import('./redesign/de')).deRedesign],
  es: async () => [(await import('./es')).es, (await import('./redesign/es')).esRedesign]
}

const pending = new Map<BundledLocale, Promise<void>>()

/** Whether the locale's catalog is already in memory. */
export function hasBundledLocale(locale: BundledLocale): boolean {
  return loadedTranslations[locale] !== undefined
}

/** Fetch and compile one bundled locale's catalog and shell overlay. Idempotent
 *  and concurrent-safe: a second caller awaits the same promise, and an already
 *  loaded locale returns at once. English needs no fetch. */
export function loadBundledLocale(locale: BundledLocale): Promise<void> {
  if (locale === 'en' || loadedTranslations[locale]) {
    return Promise.resolve()
  }

  let loading = pending.get(locale)

  if (!loading) {
    loading = BUNDLED_LOADERS[locale]()
      .then(([translations, overlay]) => {
        loadedTranslations[locale] = translations
        loadedRedesign[locale] = overlay
        pending.delete(locale)
      })
      .catch(error => {
        pending.delete(locale)
        throw error
      })
    pending.set(locale, loading)
  }

  return loading
}

/** Test/measurement seam: put every bundled locale in memory at once. Not
 *  imported by the app — the boot graph must carry only the active locale. */
export async function loadAllBundledLocales(): Promise<void> {
  // Sequential so `Object.keys(TRANSLATIONS)` keeps the canonical picker order
  // the tests compare against, regardless of which chunk resolves first.
  for (const locale of BUNDLED_LOCALES) {
    await loadBundledLocale(locale)
  }
}

export function isBundledLocale(value: unknown): value is BundledLocale {
  return typeof value === 'string' && (BUNDLED_LOCALES as readonly string[]).includes(value)
}
