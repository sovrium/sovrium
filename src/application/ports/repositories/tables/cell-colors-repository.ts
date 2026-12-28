/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { WithinOrganization } from '@/application/ports/services/organization-boundary'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { ValidationError } from '@/domain/errors'
import type { Table } from '@/domain/models/app/tables'
import type { CellColorsWrite } from '@/domain/models/app/tables/cell-colors-service'

/** Database error for a hand-colour write. */
export class CellColorsDatabaseError extends Data.TaggedError('CellColorsDatabaseError')<{
  readonly cause: unknown
}> {}

/** The colours one write sets (or clears) on one record: its cells' fills and their text colours. */
export interface CellColorsEntry {
  readonly id: string
  readonly colors: CellColorsWrite
  readonly textColors?: CellColorsWrite | undefined
}

/**
 * The hand-colour column of a table that keeps them. A write touches that
 * column alone: no field, no `updated_at`, no history, no trigger of the
 * engine's own; the whole list is stored together or not at all.
 */
export class CellColorsRepository extends Context.Service<
  CellColorsRepository,
  WithinOrganization<{
    /**
     * Apply each entry's colours to its record's stored ones, in one
     * transaction, the fills and the text colours of a field each kept when
     * the other changes. A record whose colours (fills and text colours
     * together) would hold more than 64 KiB once written refuses the whole list (`ValidationError`), and nothing is stored.
     *
     * Resolves to each record it wrote, as an `update` of `table` holding the
     * row before and after (only its colour column differs), for the caller
     * to announce: a record it found no row for is not answered.
     */
    readonly apply: (input: {
      readonly table: Table
      readonly entries: readonly CellColorsEntry[]
    }) => Effect.Effect<readonly CommittedRowChange[], CellColorsDatabaseError | ValidationError>
  }>
>()('CellColorsRepository') {}
