/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a record sheet over a sharing table knows of a share naming its reader:
 * the level she holds on the open record, read from the live shares naming her
 * (`GET /api/shares`), and the line under the title that says so. The sheet
 * opens at that level: read-only below `edit`, with its Save from `edit` up.
 * Nothing of another recipient is read here: the list names only her own.
 */

import { readAddress } from '../runtime/island-read'
import { usePlannedQuery } from '../runtime/planned-query'

/** The words the host resolved: the line under the title and each level's name. */
export interface ShareWords {
  readonly line: string
  readonly levels: Readonly<Record<string, string>>
  /** What a save answered not found says to a reader a share names. */
  readonly lostAccess?: string
  /** A sheet declaring `share: true`: its Share dialog's words and the groups it offers. */
  readonly dialog?: {
    readonly words: Readonly<Record<string, string>>
    readonly groups: readonly string[]
  }
}

type Received = { readonly table?: unknown; readonly recordId?: unknown; readonly level?: unknown }

async function fetchReceived({
  signal,
}: {
  readonly signal: AbortSignal
}): Promise<readonly Received[]> {
  const res = await readAddress('/api/shares', { signal })
  if (!res.ok) return []
  return ((await res.json()) as { readonly shares?: readonly Received[] }).shares ?? []
}

/** The level of the live share naming the reader on this record, or `undefined`. */
export function useSharedLevel(
  table: string | undefined,
  recordId: string | undefined,
  sharing: boolean
): string | undefined {
  const { data } = usePlannedQuery({
    queryKey: ['sovrium', 'shares-received'],
    // No record write changes which shares name her.
    meta: { reads: [], class: 'derived' },
    queryFn: fetchReceived,
    enabled: sharing && recordId !== undefined,
  })
  const level = data?.find(
    (share) => share.table === table && String(share.recordId) === recordId
  )?.level
  return typeof level === 'string' ? level : undefined
}

/** Whether a share at `level` changes the record. */
export const editsThroughShare = (level: string | undefined): boolean =>
  level === 'edit' || level === 'full'

/** Whether a share at `level` lets its holder read and add comments. */
export const commentsThroughShare = (level: string | undefined): boolean =>
  level === 'comment' || editsThroughShare(level)
