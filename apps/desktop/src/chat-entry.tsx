// The Webapp's chat-only entry (ODL-1076; session-id routes since ODL-1081):
// the chat and its composer, without the workspace shell (ContribController, panes,
// titlebar, sidebar, plugins, settings). The workspace entry stays the boot
// for every other route; see entry.ts and lib/first-route.ts.
import './chat-entry.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { ChatApp } from './chat-entry/chat-app'

const container = document.getElementById('root')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <ChatApp />
    </StrictMode>
  )
}
