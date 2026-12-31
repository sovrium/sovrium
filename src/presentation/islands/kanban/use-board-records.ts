/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState } from 'react'
import { useBoardWindow, type BoardPagination } from './use-board-window'
import { useKanbanRecords } from './use-kanban-records'
import type { RecordsDataSource } from '../hooks/use-records-query'
import type { TableRecord } from '../runtime/types'

/**
 * The records the board draws: its own copy, so a drop appears before the
 * PATCH lands, re-synced whenever the query returns fresh data. With `counts`
 * (`board-layout.ts` `countsQueryOf`), the read also asks the server to count
 * the board's columns, and their counts come back as `groups`, with
 * `groupTotal` when the server answered only the first columns.
 */
export function useBoardRecords(
  dataSource: (RecordsDataSource & { readonly pagination?: BoardPagination }) | undefined,
  counts?: Readonly<Record<string, string>>
) {
  const { data, isLoading, isError, error, isPlaceholderData } = useKanbanRecords(
    dataSource,
    counts
  )
  const [localRecords, setLocalRecords] = useState<readonly TableRecord[]>([])
  // Re-synced DURING render rather than in an effect, so the board never draws
  // one frame of empty columns between the read landing and its copy.
  const [syncedFrom, setSyncedFrom] = useState<readonly TableRecord[] | undefined>(undefined)
  if (data?.records !== undefined && data.records !== syncedFrom) {
    setSyncedFrom(data.records)
    setLocalRecords(data.records)
  }
  return {
    localRecords,
    setLocalRecords,
    // The cards drawn: all of them, or the pages an `infinite` board has revealed.
    ...useBoardWindow(localRecords, dataSource?.pagination),
    // The groups the server counted, read only when the board asked for them.
    groups: counts === undefined ? undefined : data?.countedGroups,
    // How many columns there are, when the server answered only the first ones: only
    // a read that asked `groupLimit` (`counts`) carries it.
    groupTotal: data?.groupTotal,
    // The board holds every card its source answers: what it holds is then the true count.
    whole: data !== undefined && data.records.length >= data.total,
    isLoading,
    // A read a filter started, the previous cards still drawn meanwhile.
    reading: isPlaceholderData,
    isError,
    error,
  }
}
