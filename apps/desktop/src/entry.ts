// Renderer entry. The whole app (every store that reads localStorage when its
// module evaluates) enters through the dynamic import below, so nothing can
// read a shared preference before this machine's store hydrated it (#145213),
// in the production chunk graph and in dev's unbundled ESM alike. Keep this
// file's static imports free of app modules.
import { isChatEntryRoute, isWebappSurface } from './lib/first-route'

const fail = (error: unknown) => {
  void import('./lib/boot-failure')
    .then(m => m.showBootFailure(error))
    .catch(() => undefined)
}

// ODL-1076: the Webapp's first route (the chat route) boots the chat-only
// entry — the chat and its composer without the workspace shell. Every other
// route, and the native Desktop renderer (which never sets the Webapp
// surface), boots the workspace app behind the shared UI-preferences boot.
if (isWebappSurface() && isChatEntryRoute(window.location.hash)) {
  void import('./chat-entry').catch(fail)
} else {
  void import('./lib/ui-preferences/boot')
    .then(({ bootRenderer }) => bootRenderer(() => import('./main')))
    .catch(fail)
}
