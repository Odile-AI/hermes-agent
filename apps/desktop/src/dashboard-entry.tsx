// The Webapp's slim dashboard first route (ODL-1088): `/` and the empty hash
// boot the dashboard shell — the global nav rail, the Chats panel with its
// pinned sessions, and the composer — without the workspace shell's module
// graph (panes, plugins, stores, settings, terminals). A single-segment
// session id keeps the slim chat entry (ODL-1076); every other route and the
// native Desktop renderer boot the workspace entry (src/main.tsx).
import './dashboard-entry/dashboard-entry.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { DashboardApp } from './dashboard-entry/dashboard-app'

const container = document.getElementById('root')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <DashboardApp />
    </StrictMode>
  )
}
