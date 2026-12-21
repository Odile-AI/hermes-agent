import { useEffect } from 'react'

import { useStoreSelector } from '@/lib/use-session-slice'
import { migrateSessionDraft } from '@/store/composer'
import { migrateQueuedPrompts } from '@/store/composer-queue'
import { $sessions, shouldMigrateComposerScope } from '@/store/session'

/**
 * Move a draft and its queued prompts onto the durable lineage key when
 * auto-compression rotates a session's tip id.
 *
 * ONLY same-conversation rekeys (tip → root). The route-driven queue key can
 * flip to Session B a frame before the store selection leaves Session A;
 * migrating on bare inequality would re-home A's queued prompts onto B and
 * auto-drain them into the wrong chat.
 */
export function useComposerScopeMigration(
  selectedSessionId: null | string,
  queueSessionKey: null | string
): void {
  // PERF: select the boolean instead of subscribing to the whole session list —
  // a post-turn row delta re-rendered the chat shell for a migration test that
  // almost never changes.
  const shouldMigrate = useStoreSelector($sessions, sessions =>
    shouldMigrateComposerScope(selectedSessionId, queueSessionKey, sessions)
  )

  useEffect(() => {
    if (!shouldMigrate) {
      return
    }

    migrateSessionDraft(selectedSessionId, queueSessionKey)
    migrateQueuedPrompts(selectedSessionId, queueSessionKey)
  }, [queueSessionKey, selectedSessionId, shouldMigrate])
}
