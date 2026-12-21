import { useEffect, useState } from 'react'
import { useStore } from '@nanostores/react'

import { lazyComponent } from '@/lib/lazy-view'
import { $terminalTakeover } from '@/app/right-sidebar/store'
import { isBrowserWindow, isHudWindow } from '@/store/windows'

// ODL-988: the xterm host (and the terminal store it imports) loads the first
// time a terminal pane opens, not with the chat entry. Once opened it stays
// mounted so the shells survive hiding the pane.
const PersistentTerminal = lazyComponent(
  async () => (await import('@/app/right-sidebar/terminal/persistent')).PersistentTerminal
)

/**
 * The persistent xterm host, delivered as a shell SURFACE (`WiringApi.terminalHost`) rather than
 * rendered by the shell itself: the workspace frame mounts it inside its own stacking context
 * (workspace-frame.tsx), because a root-level `z-index: 4` fixed layer would otherwise paint over
 * the frame's z-40 drop sheets. The HUD (a chat bar and nothing else) and the Browser pop-out have
 * no terminal pane to chase.
 */
export function TerminalHostSurface({ onAddSelectionToChat }: { onAddSelectionToChat: (text: string, label?: string) => void }) {
  const terminalTakeover = useStore($terminalTakeover)
  const [everOpened, setEverOpened] = useState(false)

  useEffect(() => {
    if (terminalTakeover) {
      setEverOpened(true)
    }
  }, [terminalTakeover])

  return isHudWindow() || isBrowserWindow() || !(everOpened || terminalTakeover) ? null : (
    <PersistentTerminal onAddSelectionToChat={onAddSelectionToChat} />
  )
}
