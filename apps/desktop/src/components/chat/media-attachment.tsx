import { TranscriptVideo } from '@/components/chat/transcript-video'
import { useMediaPlaybackSrc } from '@/hooks/use-media-playback-src'
import { mediaName } from '@/lib/media'

import { OpenMediaFailedNote, useOpenMediaFile } from './media-open'

export { OpenMediaAttachmentLink, OpenMediaFailedNote, useOpenMediaFile } from './media-open'

function OpenMediaButton({ kind, path }: { kind: 'audio' | 'video'; path: string }) {
  const { open, openFailed } = useOpenMediaFile(path)

  return (
    <span className="block">
      <button
        className="mt-2 ref text-xs font-medium text-muted-foreground hover:text-foreground"
        onClick={open}
        type="button"
      >
        Open {kind} file
      </button>
      {openFailed && <OpenMediaFailedNote name={mediaName(path)} />}
    </span>
  )
}

/** An audio or video file in the transcript: a player once its source
 *  resolves, an open link while it loads or after it fails. */
export function MediaPlaybackAttachment({ path }: { path: string }) {
  const { failed, kind, onError, onLoadedMetadata, src } = useMediaPlaybackSrc(path)
  const { open, openFailed } = useOpenMediaFile(path)
  const name = mediaName(path)

  if (kind === 'audio' && src) {
    return (
      <span className="my-3 block max-w-md rounded-xl border border-(--ui-stroke-tertiary) bg-muted/35 p-3">
        <span className="mb-2 block truncate text-xs font-medium text-muted-foreground">{name}</span>
        <audio
          className="block w-full"
          controls
          onError={onError}
          onLoadedMetadata={onLoadedMetadata}
          preload="metadata"
          src={src}
        />
        {failed && <OpenMediaButton kind="audio" path={path} />}
      </span>
    )
  }

  if (kind === 'video' && src) {
    return (
      <span className="my-3 block max-w-2xl rounded-xl border border-(--ui-stroke-tertiary) bg-muted/35 p-3">
        <span className="mb-2 block truncate text-xs font-medium text-muted-foreground">{name}</span>
        <TranscriptVideo
          className="block max-h-112 w-full rounded-lg bg-black"
          controls
          onError={onError}
          onLoadedMetadata={onLoadedMetadata}
          src={src}
        />
        {failed && <OpenMediaButton kind="video" path={path} />}
      </span>
    )
  }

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
        {failed ? `Open ${name}` : `Loading ${name}...`}
      </a>
      {openFailed && <OpenMediaFailedNote name={name} />}
    </span>
  )
}
