/**
 * @hermes/plugin-sdk — THE plugin language. The vscode-module model: plugin
 * authors import exactly one module and get everything — they never touch
 * `@/…` internals (lint-fenced) and never need codebase access.
 *
 * Two delivery modes, one surface:
 *  - bundled (`src/plugins/<name>/`): the import resolves here via the alias;
 *  - runtime-fetched (plugins): the loader injects the SDK object as
 *    `window.__HERMES_PLUGIN_SDK__` and maps the import to it, so a published
 *    plugin builds against the types with the SDK marked external.
 *
 * The `host` object and its contracts live in `./host` so the chat shell can
 * read `host` without pulling every UI surface this barrel re-exports (ODL-988:
 * the first route evaluates chat and its composer only — heavy components are
 * lazily loaded below).
 */
export * from './host'
import { createElement, Suspense, type ComponentType } from 'react'

import { lazyView } from '@/lib/lazy-view'

/** A heavy surface re-exported by the SDK as a lazily evaluated component:
 *  importing the SDK must not evaluate Capabilities, the markdown renderer,
 *  KaTeX, the model menu or the transcript renderer on the first route. The
 *  wrapper renders inside its own Suspense boundary so a plugin that has none
 *  of its own never suspends the tree. */
function lazySdkComponent<P extends object>(load: () => Promise<ComponentType<P>>) {
  const Lazy = lazyView(load)

  function LazySdkComponent(props: P) {
    return createElement(Suspense, { fallback: null }, createElement(Lazy, props))
  }

  return Object.assign(LazySdkComponent, { preload: Lazy.preload })
}

// -- react bridge -------------------------------------------------------------

export type { DesktopSettingKey, DesktopSettingValues } from './settings'

// -- ui: the design language --------------------------------------------------

export type { ViewportRect } from './viewport'
/** THE whole Capabilities surface (Skills / Tools / MCP tabs, installed
 *  lists, full-skill detail pane, embedded hub picker with one-click
 *  installs). For plugin dialogs pass `embedded` (tab state stays local —
 *  never touches the page router) and `fixedProfile` to pin every tab to one
 *  bot's backend; the internal profile selector hides itself. Add
 *  `fixedConnection` (registry connection id) to pin a bot living on another
 *  registered gateway — probe `CapabilitiesView.supportsFixedConnection` first;
 *  builds without it would route the pin to the ACTIVE gateway. Bot Mode's
 *  Advanced section is the reference consumer. */
export const CapabilitiesView: typeof import('@/app/capabilities').CapabilitiesView = Object.assign(
  lazySdkComponent<Parameters<typeof import('@/app/capabilities').CapabilitiesView>[0]>(
    async () => (await import('@/app/capabilities')).CapabilitiesView
  ),
  { supportsFixedConnection: true as const }
) as unknown as typeof import('@/app/capabilities').CapabilitiesView
/** THE Connectors tab core Capabilities renders — managed apps, the user's
 *  own MCP servers, plugin servers and the catalog, with per-server enable,
 *  sign-in and live probes. Renders anywhere under the app router (a plugin
 *  dialog); pass a live `gateway` (see `host.getGateway()`) and the `profile`
 *  to scope it to one bot. */
export const ConnectorsTab: typeof import('@/app/capabilities/connectors/connectors-tab').ConnectorsTab =
  lazySdkComponent<Parameters<typeof import('@/app/capabilities/connectors/connectors-tab').ConnectorsTab>[0]>(
    async () => (await import('@/app/capabilities/connectors/connectors-tab')).ConnectorsTab
  ) as unknown as typeof import('@/app/capabilities/connectors/connectors-tab').ConnectorsTab
// Every contribution surface, plugin-reachable: register keybinds, palette
// commands, routes, themes, panes, composer extensions, and bar items with
// the same area ids + payload types core uses.
export {
  COMPOSER_AREAS,
  type ComposerAtCompletionItem,
  type ComposerAtCompletionSource,
  type ComposerAttachmentProvider,
  type ComposerContextMenuAction,
  type ComposerContextMenuContext,
  type ComposerContextMenuItem,
  type ComposerContextMenuProvider,
  type ComposerMiddleware,
  type ComposerModelPillContext,
  type ComposerModelPillProvider
} from '@/app/chat/composer/contrib'
/** The main composer's surface pieces, so a plugin composer (Bot Mode rooms) reads as the
 *  same input: the ring, the fill layer behind the editor, and the ghost / primary icon buttons. */
export { GHOST_ICON_BTN, PRIMARY_ICON_BTN } from '@/app/chat/composer/control-classes'
/** The features a claim can cover, and how an insert places its text (`block`, `inline`, `prefix`). */
export type { ComposerFeature, ComposerInsertMode } from '@/app/chat/composer/focus'
/** The app's active-composer routing key, for a plugin surface that is not a
 *  chat but takes typing (a group room). `useActiveComposerClaim(ref, claim)`
 *  holds the key while the user clicks or focuses inside `ref`; requests aimed
 *  at the active composer reach the handlers `claim` passes (focus, insert,
 *  draft, image paste, dictation, Escape), and every feature it does not pass
 *  goes on to the chat beside it. */
export {
  type ActiveComposerClaim,
  useActiveComposerClaim
} from '@/app/chat/composer/hooks/use-active-composer-claim'
/** Dictation for a plugin text field: the composer's recorder and transcription;
 *  render `DictationStrip` with its `activity` while `status` is not `idle`. */
export { type SurfaceDictation, useSurfaceDictation } from '@/app/chat/composer/hooks/use-surface-dictation'
export { PortalDictationStrip as DictationStrip } from '@/app/chat/composer/portal/portal-dictation-strip'
/** THE session status dot — the one primitive the sidebar row, the pane tabs
 *  and the session switcher render, so a session's status can never disagree
 *  between surfaces. Pass the STORED session id and it resolves the rest
 *  itself: the live state (needs-input / working / stalled / background /
 *  unread / draft / idle) and the project color. Never hand-roll a status
 *  circle beside it — a plugin's own dot inverts core's color vocabulary the
 *  moment either side moves. */
export { useChatItemsCopy } from '@/app/chat/items/chat-items-copy'
export { SessionStatusDot, type SessionStatusDotProps } from '@/app/chat/session-status-dot'
/** The sidebar row's leading cell — the fixed box a dot, icon or handle sits in.
 *  Reserve it and your label starts on the same left edge as every session row
 *  above you; spell the classes yourself and the row drifts. The session row is
 *  canonical; `row-geometry.ts` explains what each measurement belongs to. */
export { SidebarRowLead } from '@/app/chat/sidebar/chrome'
/** One glyph per gateway kind — device, cloud, terminal, network. The statusbar
 *  switcher, the fleet profile rail and any plugin rail listing gateways share
 *  it, so a connection looks the same wherever it is named. */
export { ConnectionGlyph } from '@/app/chat/sidebar/connection-glyph'
export { SIDEBAR_ROW_LEAD, SIDEBAR_TRUNCATED_LEADING } from '@/app/chat/sidebar/row-geometry'
export { PALETTE_AREA, type PaletteContribution } from '@/app/command-palette/contrib'
/** Page-owned header control (the kanban board switcher): projected into the
 *  workspace page header when the page renders in the workspace pane, and
 *  rendered inline, in place, anywhere else (a split route tile). Prefer it
 *  over a raw `<Contribute area={WORKSPACE_PAGE_HEADER_AREA}>`, which nothing
 *  paints outside the workspace pane. */
export { WorkspacePageHeaderControl } from '@/app/contrib/workspace-page-header'
/** THE overdue test for a cron job's `next_run_at`: non-null once the stored slot
 *  sits past the scheduler grace and the job is expected to fire. Every surface
 *  that prints a next run switches its label on this (`t.cron.next` →
 *  `t.cron.overdueSince`) so a dead scheduler never reads as "Next: 7 hr ago". */
export { nextRunOverdueMs } from '@/app/cron/job-state'

/** Master-detail components for pane content; the overlay-bound Panel root is deliberately private. */
export {
  PanelAction,
  PanelAddButton,
  PanelBlock,
  PanelBody,
  PanelDetail,
  PanelEmpty,
  PanelHeader,
  PanelList,
  PanelListRow,
  type PanelMenuItem,
  PanelMeta,
  type PanelMetaRow,
  PanelPill,
  type PanelPillTone,
  PanelRowMenu,
  PanelSectionLabel
} from '@/app/overlays/panel'
export { OVERVIEW_STATUS_LABELS, type OverviewStatus } from '@/app/redesign/overview-status'
export {
  type ProfileGroupHeaderContribution,
  type ProfileGroupRoute,
  type RouteContribution,
  ROUTES_AREA,
  SIDEBAR_NAV_AREA,
  SIDEBAR_PROFILE_GROUP_HEADER_AREA,
  type SidebarNavContribution,
  WORKSPACE_PAGE_HEADER_AREA
} from '@/app/routes'
/** Appearance settings' plugin seam: register a render contribution at
 *  `APPEARANCE_AREAS.extra` to add controls at the end of the Appearance page.
 *  `ColorSwatches` is the app's own swatch grid (profile rail / project dialog
 *  look) — use it for colour picking instead of driving app widgets through
 *  React internals; pair it with `host.sessions.setColor` for session colours. */
export { APPEARANCE_AREAS } from '@/app/settings/appearance-contrib'
/** THE settings rows: `ListRow` is label + description with the control beside
 *  it (wide) or under it (narrow); `ToggleRow` is the one on/off row — a Switch,
 *  never an Off/On pill pair. Use them for preference rows in plugin panes and
 *  dialogs so they line up with core Settings. */
export { ListRow, ToggleRow } from '@/app/settings/primitives'
/** THE full per-toolset config panel core Settings renders — provider picker,
 *  env vars / API keys, model catalog picker, and post-setup runners. Route-
 *  decoupled (the "manage keys" deep link is a no-op outside the router); pass
 *  `toolset`, optional `onConfiguredChange`, and an optional `profile`. */
export const ToolsetConfigPanel: typeof import('@/app/settings/toolset-config-panel').ToolsetConfigPanel =
  lazySdkComponent<Parameters<typeof import('@/app/settings/toolset-config-panel').ToolsetConfigPanel>[0]>(
    async () => (await import('@/app/settings/toolset-config-panel')).ToolsetConfigPanel
  ) as unknown as typeof import('@/app/settings/toolset-config-panel').ToolsetConfigPanel
/** THE model catalog menu — the same searchable, provider-grouped, family-
 *  collapsing picker the chat composer uses, including the per-row
 *  thinking/effort/fast submenu. Drive it with a `ModelMenuController`: the
 *  menu renders and navigates, your controller decides what a selection MEANS
 *  (write to a session, hold a per-task override, …). Never fork it — a copy
 *  drifts from the composer the first time either side changes. */
export {
  ModelCatalogMenu,
  type ModelChoice,
  ModelMenuCloseContext,
  type ModelMenuController
} from '@/app/shell/model-catalog-menu'
/** Per-model marks inside that same menu: register a `MODEL_MENU_ROW_AREA`
 *  data contribution whose `decorate({ provider, model, label })` returns
 *  `{ icon?, badge? }` (or `null`). Core paints the leading icon slot and a
 *  trailing badge chip; per slot the first usable answer wins, and a throwing
 *  decorator is skipped. Never patch the menu's rows yourself. */
export {
  MODEL_MENU_ROW_AREA,
  type ModelMenuRowContext,
  type ModelMenuRowContribution,
  type ModelMenuRowDecoration
} from '@/app/shell/model-menu-row-decorations'
export type { StatusbarItem } from '@/app/shell/statusbar-controls'
export type { TitlebarTool } from '@/app/shell/titlebar-controls'
/** Canonical raw message renderer: applies Desktop message transforms (including
 * `MEDIA:` delivery directives) and the same rich Markdown/media components as
 * core chat. Prefer this over raw Streamdown for transcript-style messages. */
export const MessageTextContent: typeof import('@/components/assistant-ui/markdown-text').MessageTextContent =
  lazySdkComponent<Parameters<typeof import('@/components/assistant-ui/markdown-text').MessageTextContent>[0]>(
    async () => (await import('@/components/assistant-ui/markdown-text')).MessageTextContent
  ) as unknown as typeof import('@/components/assistant-ui/markdown-text').MessageTextContent
export type { ToolRecord } from '@/components/assistant-ui/tool/record-rows'
export const ToolRecordRows: typeof import('@/components/assistant-ui/tool/record-rows').ToolRecordRows =
  lazySdkComponent<Parameters<typeof import('@/components/assistant-ui/tool/record-rows').ToolRecordRows>[0]>(
    async () => (await import('@/components/assistant-ui/tool/record-rows')).ToolRecordRows
  ) as unknown as typeof import('@/components/assistant-ui/tool/record-rows').ToolRecordRows
export { composerInputBacking, composerSurfaceRing } from '@/components/chat/composer-dock'
/** The oversized Collapse lettering an empty chat is titled with — core writes
 *  "HERMES AGENT" with it, a `chat.empty` contribution writes its own name. */
export { Wordmark } from '@/components/chat/wordmark'
/** Pane placement roles. `'floating'` is the one NON-tiling value: the pane is
 *  excluded from the layout tree and rendered as a fixed, draggable card above
 *  it — it takes no width from any zone, has no tab, and can't be docked.
 *  Pair it with `anchor` (spawn corner, default `'top-right'`) plus
 *  `width`/`height`. */
export type { FloatingAnchor } from '@/components/pane-shell/tree/renderer/floating-rect'
export { StatusDot, type StatusTone } from '@/components/status-dot'
export { AgentMark } from '@/components/ui/agent-mark'
export { AgentOrb } from '@/components/ui/agent-orb'
export { AgentOrbPicker } from '@/components/ui/agent-orb-picker'
export { Badge } from '@/components/ui/badge'
export { Button } from '@/components/ui/button'
export { Checkbox } from '@/components/ui/checkbox'
export { Codicon } from '@/components/ui/codicon'
/** THE color picker — swatch grid plus a clear row that means "back to the
 *  deterministic color". Feed it `PROFILE_SWATCHES` so a hand-picked color
 *  shares the generated palette's saturation and lightness; a bespoke grid of
 *  literal hex drifts off-theme the moment the palette moves. */
export { ColorSwatches } from '@/components/ui/color-swatches'
export { ConfirmDialog } from '@/components/ui/confirm-dialog'
export {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  // Submenus: Bot Mode files a bot into a user section from its row menu, and
  // a flat list of every folder would swamp the items already there.
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
export { CopyButton } from '@/components/ui/copy-button'
export { DecodeText } from '@/components/ui/decode-text'
export {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
/** The caret every collapsible section in core uses — points right when closed
 *  and rotates down when open, so the motion matches the rest of the app. Swap
 *  a hand-written `chevron-down`/`chevron-right` ternary for this. */
export { DisclosureCaret } from '@/components/ui/disclosure-caret'
export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
export { EmptyState } from '@/components/ui/empty-state'
export { ErrorState } from '@/components/ui/error-state'
export { FadeScroll } from '@/components/ui/fade-scroll'
export { GlyphSpinner } from '@/components/ui/glyph-spinner'
export { Input } from '@/components/ui/input'
export { Kbd, KbdGroup } from '@/components/ui/kbd'
/** The app's canonical loader (animated curves; `lemniscate-bloom` for long
 *  page loads) — the same one every core page uses. */
export { Loader, type LoaderType } from '@/components/ui/loader'
export { LogView } from '@/components/ui/log-view'
export { PixelIcon } from '@/components/ui/pixel-icon'
export { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
/** Full-row / region click target. Imposes NO styling — the caller keeps its own
 *  layout classes — it just bakes in `type="button"` and a stable `data-slot`.
 *  Use it for rows and regions; `Button` is for ordinary compact actions. */
export { RowButton } from '@/components/ui/row-button'
/** The sanctioned embed primitive for external web content: a sandboxed
 *  iframe (opaque origin, `allow-scripts` by default) — never a raw
 *  `<webview>`, which would land on the app's own preview partition. */
export { frameSandboxFor, SandboxedFrame, type SandboxedFrameProps } from '@/components/ui/sandboxed-frame'
export { ScrollArea } from '@/components/ui/scroll-area'
export { SearchField } from '@/components/ui/search-field'
export { SegmentedControl } from '@/components/ui/segmented-control'
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
export { Separator } from '@/components/ui/separator'
export { Skeleton } from '@/components/ui/skeleton'
export { Switch } from '@/components/ui/switch'
export { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
export { Textarea } from '@/components/ui/textarea'
export { Tip, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
export type { GatewayEventListener } from '@/contrib/events'

// -- contracts ----------------------------------------------------------------
/** Mount-scoped contribution: while the rendering component is mounted, its
 *  children render in the target area's slot; unmount disposes it. Use for
 *  page-owned chrome (a page's titlebar control leaves with the page) —
 *  `ctx.register` stays the door for permanent contributions. Namespace the
 *  id with your plugin slug (`kanban:board-switcher`). */
export { Contribute, type ContributeProps } from '@/contrib/react/contribute'
/** Settings ▸ Plugins entries (`ctx.registerSettingsPage`); `pluginSettingsHref` deep-links one. */
export { pluginSettingsHref, SETTINGS_PLUGINS_AREA } from '@/contrib/settings-pages'
export type { Contribution } from '@/contrib/types'
/** The live gateway instance type — for typing the `gateway` prop `ConnectorsTab`
 *  takes; obtain the instance from `host.getGateway()`. */
export type { HermesGateway } from '@/hermes'
/** Grab-to-pan for overflow containers (boards, timelines, wide tables) —
 *  the shared scrub primitive; don't hand-roll drag-to-scroll. */
export { type GrabScroll, useGrabScroll } from '@/hooks/use-grab-scroll'
/** Localized copy. `useI18n` reuses the app's strings; `usePluginI18n(id)` +
 *  `ctx.i18n.register` let a plugin ship its OWN locale bundles, scoped like
 *  `ctx.storage` and resolved against the app's active locale — no core edit.
 *  `translateNow` is the one-shot form for the places a hook can't reach —
 *  notably a `ctx.register` pane `title`, which is read at registration time
 *  and is why plugin pane titles otherwise strand as hardcoded English. It
 *  samples the locale at call time, so React should still use the hooks. A
 *  pane whose label must track the locale pairs that `title` with
 *  `data.tabTitle: () => <LocalizedTabTitle select={t => ...} />`.
 *  `useI18n` also carries `isLoadingConfig` / `configLoadError`;
 *  `useI18nConfigStatus` reads just those, for a component that only needs the
 *  status (the app's own `useI18n` omits them so a profile switch does not
 *  re-render every component that only reads strings). */
export {
  type AppLocaleRegistration,
  type BundledLocale,
  type I18nConfigStatus,
  type I18nContextWithConfigStatus,
  type LanguageOption,
  type Locale,
  LocalizedTabTitle,
  type PluginI18n,
  type PluginLocaleBundles,
  type PluginMessages,
  type PluginMessageValue,
  type PluginShellWording,
  type PluginTranslate,
  translateNow,
  useI18nWithConfigStatus as useI18n,
  useI18nConfigStatus,
  usePluginI18n
} from '@/i18n'
/** Subscribe to live Webapp UI-scale changes across the two-frame Blink settle window. */
export { onBrowserZoomSettled } from '@/lib/browser-zoom'
/** THE way to run a decorative rAF animation (avatars, shimmer, sprites):
 *  fps budget + hidden/minimized/unfocused pause + idle dormancy + teardown.
 *  Plugins must route animation clocks through this instead of raw rAF loops
 *  so a disabled plugin or an empty roster costs zero frames. */
export { type BudgetedLoop, type BudgetedLoopOptions, createBudgetedLoop } from '@/lib/budgeted-loop'
/** The blank transcript as a contribution area: claim the sessions you own and
 *  render what stands in the gap. Core's own splash keeps a fresh draft. */
export { CHAT_EMPTY_AREA, type ChatEmptyContribution, type ChatEmptyProps } from '@/lib/chat-empty'
/** Whose chat is open, as a contribution area: replace the stored session
 *  title with the owner's real name + compact artwork (a bot chat's badge). */
export {
  CHAT_HEADER_IDENTITY_AREA,
  type ChatHeaderIdentity,
  type ChatHeaderIdentityContribution,
  type ChatHeaderIdentityProps
} from '@/lib/chat-header-identity'
/** THE copy-to-clipboard path (CopyButton's): Electron's IPC first, the Clipboard API, and a
 *  selection copy where an insecure origin has no Clipboard API. Never call
 *  `navigator.clipboard.writeText` directly. */
export { writeClipboardText } from '@/lib/clipboard'
/** One short sentence for a request a proxy answered with an HTML error page, else null: show
 *  it instead of the page's markup wherever an error's text is shown inline. */
export { errorPageText } from '@/lib/error-page-text'
export { openExternalLink } from '@/lib/external-open'
/** THE confirm flow for guarded model switches — when a gateway model-switch
 *  RPC answers `confirm_required` (data-policy / expensive-model guard),
 *  route it through this shared applier instead of forking a per-surface
 *  dialog: it asks through the app's ConfirmDialog (Switch anyway / Keep
 *  current model) and only a confirmed answer resends with
 *  `confirm_expensive_model: true` (#95293, #112458). */
export {
  type GuardedModelSwitchResult,
  surfaceModelSwitchConfirm,
  type SurfaceModelSwitchConfirmOptions
} from '@/lib/guarded-model-switch'
export { triggerHaptic as haptic } from '@/lib/haptics'
export type { HermesOpenTarget } from '@/lib/hermes-open-target'
/** The app's lucide icon set (RefreshCw, LayoutDashboard, Activity, …). */
export * as icons from '@/lib/icons'
/** IME-aware Enter: true only for a real submit Enter, never a CJK composition
 *  commit (`isComposing` or the legacy keyCode 229). Use it on every plugin
 *  text field whose bare Enter performs an action. */
export { isImeComposing, isSubmitEnter } from '@/lib/ime'
export { type KeybindContribution, KEYBINDS_AREA, PLUGIN_APP_ACTIONS } from '@/lib/keybinds/actions'
export { formatModifierToken, isEditableTarget } from '@/lib/keybinds/combo'
/** CSS selector matching every open overlay that owns the keyboard (dialogs,
 *  alert dialogs, menus, listboxes, Radix popper layers, overlay shells). A
 *  plugin key handler stands down while `document.querySelector` finds one, so
 *  Escape closes the overlay instead of also acting on the surface behind it. */
export { OVERLAY_SURFACE as OVERLAY_SURFACE_SELECTOR } from '@/lib/keybinds/combo'
/** A `Map` with a ceiling, for the module-level caches a plugin keeps across
 *  a renderer that stays open for days. Only for values that can be
 *  regenerated — eviction costs a recompute or a refetch, never correctness. */
export { LruCache } from '@/lib/lru-cache'
/** Capture a gateway file download alongside a REST read (see the SDK guide). */
export { captureGatewayFileDownload } from '@/lib/media'
/** True when a saved provider id names this `model.options` row: its slug,
 *  display name, or a custom-provider alias (`custom:<key>` vs the bare key). */
export { catalogProviderMatches } from '@/lib/model-options'
export type { PixelIconName } from '@/lib/pixel-icon-registry'
/** The app's deterministic identity color for a name (profiles, assignees,
 *  authors), its translucent tag fill, and the curated picker swatches — so
 *  plugin-rendered identities read the same hue as everywhere else. The
 *  swatches share the deterministic palette's saturation/lightness, so a
 *  hand-picked color still sits with the generated ones; reach for them
 *  instead of literal hex, which can't follow the theme. */
export { PORTAL_AGENT_MASKS, portalAgentSwatch } from '@/lib/portal-profile-color'
export { PROFILE_SWATCHES, profileColor, profileColorSoft } from '@/lib/profile-color'
/** The shared client itself, for invalidation OUTSIDE React (e.g. a
 *  `ctx.socket` frame invalidating a query). Inside components keep using
 *  `useQueryClient`. */
export { queryClient } from '@/lib/query-client'

/** Compact labels for the reasoning levels exported from @hermes/shared, so a
 *  plugin surfacing a thinking depth uses the same spelling as the app. */
export { reasoningEffortLabel } from '@/lib/reasoning-effort'
/** The app's own gateway-readiness evaluation (setup.status +
 *  setup.runtime_check, reconciled) — pass `host.request`. Don't hand-roll
 *  readiness from raw RPC shapes. */
export { evaluateRuntimeReadiness, type RuntimeReadinessResult } from '@/lib/runtime-readiness'
/** Row-decoration slots: register a `data` contribution with a `render` for
 *  `SESSION_ROW_AREAS.leading` / `.trailing` to decorate sidebar session rows
 *  (the props carry the row's stored session id). */
export { SESSION_ROW_AREAS, type SessionRowSlotContribution, type SessionRowSlotProps } from '@/lib/session-row-slots'
/** A sibling WebSocket beside the route's `/api/ws` (voice PCM, Bot Screen RFB):
 *  same origin, same auth resolution as chat. */
export { resolveSiblingWsUrl, type SiblingWsRoute } from '@/lib/sibling-ws-url'
/** Canonical time formatting — every surface pulls from here so timestamps read
 *  the same app-wide. For a row's AGE, bucket with `coarseElapsed` and render
 *  the compact suffixes (`t.sidebar.row.ageMin` → "52m"), which is what the
 *  session rows beside you do; `formatAgo` is the same buckets with an " ago"
 *  suffix. `relativeTime` is the bidirectional Intl form ("in 14 hr") — use it
 *  for a scheduled next-run, not for an age. */
export { type AgoLabels, coarseElapsed, fmtDateTime, fmtDayTime, formatAgo, relativeTime } from '@/lib/time'
/** The transcript as a contribution area: register a named `::directive{...}`
 *  and the model can render your component inline in assistant messages. */
export {
  TRANSCRIPT_DIRECTIVE_AREA,
  type TranscriptDirectiveContribution,
  type TranscriptDirectiveProps
} from '@/lib/transcript-directives'
export { cn } from '@/lib/utils'
export { $artifactRegistry, artifactPreviewTarget, type ArtifactRecord } from '@/store/artifacts'
export { gatewayActivationEpoch, useGatewayActivationEpoch } from '@/store/gateway'
export {
  type OverviewContribution,
  publishOverviewContribution,
  unpublishOverviewContribution
} from '@/store/overview-contributions'
export {
  defaultAvatarIndexFor,
  formatOrbShape,
  parseOrbShape,
  type PortalAgentAvatarConfig,
  setPortalAgentAvatar
} from '@/store/portal-agent-avatar'
export { openPreview } from '@/store/preview'
export { defaultAgentDisplayName, setProfileColor } from '@/store/profile'
/** Bot-mode scope of a chat opened as a bot's canonical forever-chat. A real
 *  canonical Bot Chat is `hidden` and excluded from `$sessions`, so a surface
 *  resolves its owner through this scope (or the roster's `canonical_session`),
 *  never through the stored title alone. */
export { $botChatScopes, $botChatSessionIds, type SessionTileWorkspaceScope } from '@/store/session-states'
/** THE unread store behind `SessionStatusDot`'s emerald dot. A plugin that
 *  learns out-of-band that a session produced something the user hasn't seen
 *  (a roster poll's activity watermark, say) writes HERE rather than keeping
 *  its own unread map — core's dot only paints what this store claims, and a
 *  parallel map means a second badge that drifts. Works for sessions core
 *  cannot see: a hidden session is never in the session list, so the backend
 *  watermark can never claim it, but the transient marker resolves to the id
 *  you pass. Key every call by the SAME stored id you hand the dot.
 *  `markSessionUnreadFinished` lights it, `ackStoredSessionId` clears it when
 *  the user opens the session, `forgetSessionUnread` drops it when the session
 *  is gone. Pass the owning profile — a hidden session has no row to read it
 *  from, and the persisted half is bucketed per profile. */
export { ackStoredSessionId, forgetSessionUnread, markSessionUnreadFinished } from '@/store/session-unread'
export { usePortalShell } from '@/store/shell-variant'
/** `sidebarNav.prefs`: hide / re-order the sidebar's nav rows by CONTRIBUTING a
 *  preference (union of hides, `capabilities` never hidden; the first order
 *  in registry area order — lowest `order`, then registration — wins). A
 *  contribution, not a `host.sidebar` verb, so it is attributed and dropped
 *  on disable. */
export { SIDEBAR_NAV_PREFS_AREA, type SidebarNavPrefsContribution } from '@/store/sidebar-nav'
/** Live accent override — set a hex and the ACTIVE theme repaints with its
 *  accent family re-seeded from it (see `retintTheme`); `null` restores the
 *  authored palette. Deliberately not persisted: it is an authoring knob, not
 *  a setting, so a plugin that sets it must clear it on dispose. */
export { $accentOverride, setAccentOverride } from '@/themes/accent-override'
/** OKLCH colour maths, for anything deriving a palette rather than hardcoding
 *  one: perceptual conversion, the sRGB gamut boundary, and hue-stable
 *  blending. `readableOn` is the SDK's public name for the desktop's ink pick
 *  (`#161616` or `#ffffff`, whichever measures better on the background). */
export {
  hexToOklch,
  hueDelta,
  maxChroma,
  mixOklab,
  normalizeHex,
  type Oklch,
  oklchToHex,
  oklchToSrgb255,
  readableInk as readableOn
} from '@/themes/color'
/** The painted theme, its name, and the appearance it resolved to — plus
 *  `setTheme` / `setMode` to change it from a component. */
export { useTheme } from '@/themes/context'
/** Switch the theme from outside React (a gateway event, a connection coming
 *  up, any callback with no component around it). Returns false and leaves the
 *  appearance alone when the name doesn't resolve, so it doubles as the "is
 *  this theme installed?" check. */
export { requestTheme } from '@/themes/request'
export { retintTheme, themeHue } from '@/themes/retint'
export type { DesktopTheme, DesktopThemeColors } from '@/themes/types'
export { THEMES_AREA } from '@/themes/user-themes'
export type { StatusResponse } from '@/types/hermes'
/** Public SDK name for the shared gateway wire event; kept stable for plugins. */
export type { GatewayEvent as RpcEvent } from '@hermes/shared'
/** Bot Screen wire shapes, generated from `tui_gateway/contracts/display.py`. */
export type { DisplayLease, DisplayObserveResult, DisplayStatus, DisplayThumbnailResult } from '@hermes/shared'
/** Profile creation and session rows, generated from `tui_gateway/contracts`. */
export type { ProfilesCreateResult, ProfileSessionPreview, SessionListRow } from '@hermes/shared'
/** THE compact-number formatter — every user-facing count/token figure goes
 *  through here (1230 → "1.2k", 1_500_000 → "1.5M"). Don't hand-roll `/1000`. */
export { compactNumber } from '@hermes/shared'
/** Client deadline for `approval.respond`: matches the backend's
 *  `approvals.timeout` (300s) so a plugin answering an approval never rejects
 *  its own RPC while the backend still applies the decision (#60654). */
export { APPROVAL_RESPOND_TIMEOUT_MS } from '@hermes/shared'
/** THE id minter: a v4 UUID on every origin. `crypto.randomUUID` exists only in secure contexts,
 *  so a Webapp opened over plain HTTP from another machine has none. */
export { randomUuid } from '@hermes/shared'
/** Hermes' reasoning levels, so a plugin surfacing a thinking depth uses the
 *  same scale as the rest of the app (labels: `reasoningEffortLabel`). */
export {
  DEFAULT_REASONING_EFFORT,
  REASONING_EFFORT_VALUES,
  REASONING_EFFORTS,
  type ReasoningEffort
} from '@hermes/shared'
/** WCAG contrast, from the sRGB primitives shared with the TUI (`null` for
 *  an unparseable colour, never a fake 0). */
export { contrastRatio } from '@hermes/shared/color'
/** THE profile-id grammar (`^[a-z0-9][a-z0-9_-]{0,63}$`, Python's PROFILE_ID_RE), so a plugin
 *  that names a profile validates it exactly as the backend will. */
export { PROFILE_ID_ARG_RE } from '@hermes/shared/profile-id'
/** Subscribe a component to a `host.state` atom. */
export { useStore as useValue } from '@nanostores/react'
/** The app's data-fetching layer. Plugins share the ONE QueryClient mounted at
 *  the app root, so their queries cache, dedupe, poll (`refetchInterval`), and
 *  invalidate exactly like core screens — no hand-rolled atoms or polls. */
export { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
/** Deterministic soft-body avatars from any string (name → face). String
 *  renderer for rasterization; React component for live rendering. */
export { blobatar as blobatarSvg } from 'blobatar/blob'
export { Blobatar } from 'blobatar/react'
/** Plugin-local reactive state (share between a trigger and its panel, poll
 *  loops, cross-component signals) — the same primitive `host.state` uses. */
export { atom, computed } from 'nanostores'
/** Markdown renderer (same pipeline core chat surfaces use) so plugins render
 *  message text as a preview instead of raw Markdown source. */
export const Streamdown: typeof import('streamdown').Streamdown = lazySdkComponent<
  Parameters<typeof import('streamdown').Streamdown>[0]
>(
  async () => (await import('streamdown')).Streamdown as unknown as ComponentType<
    Parameters<typeof import('streamdown').Streamdown>[0]
  >
) as unknown as typeof import('streamdown').Streamdown
