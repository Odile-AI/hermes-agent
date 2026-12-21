import { useStore } from '@nanostores/react'
import { useState } from 'react'

import { useSessionView } from '@/app/chat/session-view'
import { downloadGatewayMediaFile, isRemoteGateway, mediaExternalUrl, mediaName } from '@/lib/media'
import { openExternalLink } from '@/lib/outbound-link'

/** Open a transcript file the way the OS would: locally through the system
 *  handler, on a remote gateway by downloading it over the authenticated API. */
export function useOpenMediaFile(path: string) {
  const view = useSessionView()
  const storedId = useStore(view.$storedId)
  const runtimeId = useStore(view.$runtimeId)
  const sessionId = storedId || runtimeId || ''
  const [openFailed, setOpenFailed] = useState(false)

  const open = () => {
    if (window.hermesDesktop && isRemoteGateway()) {
      setOpenFailed(false)
      void downloadGatewayMediaFile(path, sessionId ? { sessionId } : undefined).catch(() => setOpenFailed(true))
    } else {
      // Bare UNC paths (`\\server\share\...`) must reach Electron's local-path
      // opener verbatim; prepending `file://` produces an invalid empty-host URL.
      openExternalLink(path.startsWith('\\\\') ? path : mediaExternalUrl(path))
    }
  }

  return { open, openFailed }
}

export function OpenMediaFailedNote({ name }: { name: string }) {
  return (
    <span className="mt-1 block text-xs text-muted-foreground">
      Couldn&apos;t fetch {name} from the gateway (missing, unreadable, or too large).
    </span>
  )
}

export function OpenMediaAttachmentLink({ path }: { path: string }) {
  const { open, openFailed } = useOpenMediaFile(path)
  const name = mediaName(path)

  return (
    <span className="wrap-anywhere">
      <a
        className="ref wrap-anywhere"
        href="#"
        onClick={event => {
          event.preventDefault()
          open()
        }}
      >
        Open {name}
      </a>
      {openFailed && <OpenMediaFailedNote name={name} />}
    </span>
  )
}
