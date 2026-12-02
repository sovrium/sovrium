/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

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
      (frame?.type === 'comment' && frame.table === table && String(frame.recordId) === record)
    )
      reread()
  }
  document.addEventListener('sovrium:row-event', onFrame)
  return () => document.removeEventListener('sovrium:row-event', onFrame)
}

/**
 * Keep an open thread following its record, on the page's app connection (a
 * signed-in reader's change reaches it there). The thread RE-READS its list, so
 * it draws only what the list answers this reader.
 */
export function useThreadFollow(input: {
  readonly tableName: string
  readonly recordId: string
}): void {
  const { tableName, recordId } = input
  const queryClient = useQueryClient()
  useEffect(() => {
    const reread = (): void => {
      void queryClient.invalidateQueries({ queryKey: ['comments', tableName, recordId] })
    }
    return followOnPageConnection(reread, tableName, recordId)
  }, [queryClient, tableName, recordId])
}
