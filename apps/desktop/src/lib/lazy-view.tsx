import { type ComponentType, Component, createElement, lazy, Suspense } from 'react'

export interface LazyView<P extends object> {
  (props: P): React.JSX.Element
  /** Fetch + evaluate the chunk now; a later render then draws synchronously. */
  preload: () => Promise<ComponentType<P>>
}

// Every lazy view registers its warm-up here. Tests call `preloadAllLazyViews()`
// so a render can assert synchronously; production never calls it.
const lazyPreloaders = new Set<() => Promise<unknown>>()

export async function preloadAllLazyViews(): Promise<void> {
  // Loading one lazy view can register nested ones (a lazily loaded message
  // renderer declares its own lazy markdown/link children), so warm in passes
  // until the registry stops growing.
  let warmed = 0
  for (let pass = 0; pass < 6; pass++) {
    const pending = [...lazyPreloaders]
    if (pending.length === warmed) {
      break
    }
    warmed = pending.length
    await Promise.all(
      pending.map(preload =>
        preload().catch(() => {
          // A chunk that fails to load in one environment stays a normal suspension.
        })
      )
    )
  }
}

/**
 * A code-split view that renders synchronously once its chunk is in.
 *
 * `React.lazy` suspends on its first render even when the chunk is already cached, and React
 * holds a Suspense reveal for 300ms after its fallback commits, so every first visit to a lazy
 * page sat on a blank frame for at least that long. Here a preloaded (or once-rendered) view
 * renders its component directly; only a genuinely missing chunk goes through `React.lazy`.
 */
export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>): LazyView<P> {
  let loaded: ComponentType<P> | undefined
  let pending: Promise<ComponentType<P>> | undefined

  const preload = () =>
    (pending ??= load().then(
      component => (loaded = component),
      (error: unknown) => {
        // A failed warm-up (offline Webapp, replaced build) must not poison the next attempt.
        pending = undefined

        throw error
      }
    ))

  // Resolves only after `preload` has set `loaded`, so a retry after the suspension renders the
  // loaded component itself: the lazy wrapper never commits, and the page never changes type
  // (which would remount it) once its chunk lands.
  const Suspending = lazy(async () => ({ default: await preload() }))
  lazyPreloaders.add(preload)

  function LazyViewComponent(props: P) {
    // `loaded` is module state the compiler cannot see change; a memoized element could pin the
    // suspending wrapper past the chunk's arrival.
    'use no memo'

    const View = loaded ?? Suspending

    return <View {...props} />
  }

  return Object.assign(LazyViewComponent, { preload })
}

/**
 * A lazily loaded component that carries its own Suspense boundary (fallback
 * `null` by default), for surfaces a plugin or the transcript may mount inside
 * a plain subtree with no Suspense above them. The chunk still loads on first
 * render, not at module evaluation.
 */
export function lazyComponent<P extends object>(load: () => Promise<ComponentType<P>>): LazyView<P> {
  const Lazy = lazyView(load)

  function LazyBoundaryComponent(props: P) {
    return createElement(Suspense, { fallback: null }, createElement(Lazy as unknown as ComponentType<Record<string, unknown>>, props as Record<string, unknown>))
  }

  return Object.assign(LazyBoundaryComponent, { preload: Lazy.preload }) as LazyView<P>
}
