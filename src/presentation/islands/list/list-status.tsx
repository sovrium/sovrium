/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { hasDataBinding } from '../runtime/data-binding'
import { ListFailure, ListLoading, ListMissing } from './list-skeleton'
import type { ViewStrings } from '../parts/view-states'
import type { ListRecordsDataSource } from './use-list-records'
import type { ReactElement } from 'react'

/**
 * What the list shows INSTEAD of its rows — a missing binding, the fetch in
 * flight, or its failure — or `undefined` once there are rows to draw. A list
 * that hides when empty shows nothing (`null`) while it has no row to draw,
 * loading included, unless the read failed.
 */
export function renderListStatus(input: {
  readonly dataSource: ListRecordsDataSource | undefined
  readonly isLoading: boolean
  readonly isError: boolean
  readonly error: unknown
  readonly onRetry: () => void
  readonly strings: ViewStrings
  readonly hideWhenEmpty: boolean | undefined
  readonly drawnCount: number
}): ReactElement | null | undefined {
  if (!hasDataBinding(input.dataSource)) return <ListMissing strings={input.strings} />
  const empty = input.isLoading || input.drawnCount === 0
  if (input.hideWhenEmpty === true && empty && !input.isError) return null
  if (input.isLoading) return <ListLoading strings={input.strings} />
  if (!input.isError) return undefined
  return (
    <ListFailure
      error={input.error}
      onRetry={input.onRetry}
      strings={input.strings}
    />
  )
}
