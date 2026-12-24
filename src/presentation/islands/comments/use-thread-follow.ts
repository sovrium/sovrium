/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'

/**
 * The mutation ids this page sent, held under one global key
 * (`runtime/page-write-state.ts`) and read here without loading that module: a
 * frame echoing one is the page's own comment, read again on its answer.
 */
const ownWrites: Map<unknown, unknown> = ((
  globalThis as typeof globalThis & Record<symbol, Map<unknown, unknown> | undefined>
)[Symbol.for('sovrium-own-writes')] ??= new Map())

/**
 * Follow a thread on the page's own app connection, which a signed-in
 * reader's page holds and which follows every thread drawn on it
 * (`render/scripts/app-connection-script.ts`): a comment change naming THIS
 * thread's record, and the connection's reopening after a drop, read it again;
 * a change to another thread on the page reads only that one. Answers how to
 * stop.
 */
function followOnPageConnection(reread: () => void, table: string, record: string): () => void {
  const onFrame = (event: Event): void => {
    const frame = (event as CustomEvent<Readonly<Record<string, unknown>> | undefined>).detail
    if (
      frame?.type === 'reconnect' ||
      (frame?.type === 'comment' &&
        frame.table === table &&
        String(frame.recordId) === record &&
        !ownWrites.has(frame.mutationId))
    )
      reread()
  }
  document.addEventListener('sovrium:row-event', onFrame)
  return () => document.removeEventListener('sovrium:row-event', onFrame)
}

/**
 * Read the thread again: every page it holds when `everyPage` (an upward
 * thread, `use-upward-window.ts`, where a deleted comment may sit on any of
 * them), else the page in view. Shared by its writes and its live follow.
 */
export function useThreadReread(
  tableName: string,
  recordId: string,
  everyPage: boolean
): () => void {
  const queryClient = useQueryClient()
  return useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ['comments', tableName, recordId],
      refetchType: everyPage ? 'all' : 'active',
    })
  }, [queryClient, tableName, recordId, everyPage])
}

/**
 * Keep an open thread following its record, on the page's app connection (a
 * signed-in reader's change reaches it there). The thread RE-READS its list, so
 * it draws only what the list answers this reader.
 */
export function useThreadFollow(input: {
  readonly tableName: string
  readonly recordId: string
  readonly reread: () => void
}): void {
  const { tableName, recordId, reread } = input
  useEffect(
    () => followOnPageConnection(reread, tableName, recordId),
    [reread, tableName, recordId]
  )
}
