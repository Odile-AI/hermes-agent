// Apply the gateway-resolved skin (palette + customCSS) to the chat entry.
// gateway.ready carries the active skin; the vendor ThemeProvider maps the
// same fields to its --ui-* variables. The chat entry uses its own small
// palette variables, so it only needs the few roles its sheet paints.
import type { SkinPayload } from '@hermes/shared'

let appliedCustomCss = ''

export function applySkin(skin: SkinPayload | undefined): void {
  if (!skin) return
  const root = document.documentElement
  const colors = (skin.colors || {}) as Record<string, unknown>
  const set = (name: string, values: unknown[]) => {
    for (const value of values) {
      if (typeof value === 'string' && value.trim()) {
        root.style.setProperty(name, value.trim())
        return
      }
    }
  }
  const background = colors.background || colors.status_bar_bg
  const ink = colors.ui_text || colors.banner_text || colors.status_bar_text
  set('--odl-bg', [background])
  set('--odl-ink', [ink])
  set('--odl-muted', [colors.banner_dim, colors.ui_label])
  set('--odl-border', [colors.ui_border, colors.banner_border])
  set('--odl-error', [colors.ui_error])
  set('--odl-accent', [colors.ui_accent, colors.banner_accent, ink])
  set('--odl-surface', [colors.completion_menu_bg, colors.status_bar_bg])
  // The Odile brand script holds its early-paint guard until the resolved
  // theme writes --theme-primary; set the same roles the vendor theme writes.
  set('--theme-primary', [colors.ui_accent, colors.banner_accent, ink])
  set('--theme-foreground', [ink])
  set('--theme-midground', [ink])
  set('--theme-background-seed', [background])

  const css = typeof skin.customCSS === 'string' ? skin.customCSS.trim() : ''
  if (css && css !== appliedCustomCss) {
    appliedCustomCss = css
    let style = document.getElementById('odl-skin-css')
    if (!style) {
      style = document.createElement('style')
      style.id = 'odl-skin-css'
      document.head.appendChild(style)
    }
    style.textContent = css
  }
}
