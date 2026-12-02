/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DEFAULT_GRID_PAGE_SIZE } from '../island/setup/row-cap'
import type { DataTablePagination } from '@/domain/models/app/pages/components/component-types/data/table/schema'

/** The sizes every numbered grid offers beside its own. */
const OFFERED_SIZES = [25, 50, 100] as const

/**
 * The page sizes a numbered grid offers its reader: the grid's own page size
 * among 25, 50 and 100, each once and in increasing order — every one within the records page of 100, since a page
 * size above it is refused at validation.
 */
export function pageSizeOffer(
  pagination: DataTablePagination | undefined
): readonly number[] | undefined {
  if (pagination === undefined) return undefined
  const own = pagination.pageSize ?? DEFAULT_GRID_PAGE_SIZE
  return [...new Set([own, ...OFFERED_SIZES])].toSorted((a, b) => a - b)
}
