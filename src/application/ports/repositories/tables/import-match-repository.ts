/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { QueryFilterNode } from './table-repository'
import type { WithinOrganization } from '@/application/ports/services/organization-boundary'
import type { NameFold } from '@/domain/models/app/tables/name-fold-service'

/** Database error while looking up the records an import's rows could be. */
export class ImportMatchDatabaseError extends Data.TaggedError('ImportMatchDatabaseError')<{
  readonly cause: unknown
}> {}

/** One value the records looked for hold, and every spelling of it the file gives. */
export interface ImportMatchKey {
  /** The columns read: the first one holding a text is the value. */
  readonly fields: readonly string[]
  readonly reads: 'text' | 'number' | 'day' | 'key'
  /** The language read of each column stored per language. */
  readonly languages: Readonly<Record<string, string>>
  /** Reads the value as a name: the characters it changes. `values` are folded alike. */
  readonly fold?: NameFold | undefined
  readonly values: readonly string[]
}

/** A record holding the values looked for, and how many hold the same ones. */
export interface ImportMatch {
  /** The values it holds as the lookup read them: the same text for the records counted together. */
  readonly held: string
  readonly total: number
  readonly record: Readonly<Record<string, unknown>>
}

/**
 * The records an import's rows could be, looked up by the SET of values the
 * file gives: one statement whatever their number, never one per row.
 */
export class ImportMatchRepository extends Context.Service<
  ImportMatchRepository,
  WithinOrganization<{
    /**
     * The live records whose value of EVERY key is among those it lists, the
     * caller's own read rules (`rules`) applied: at most `perValue` for each
     * combination of values, the oldest first, each with how many records
     * share it. A folded key counts by the text a record holds: the fold reads
     * some different names as one, and the caller settles which are the same.
     */
    readonly recordsHolding: (input: {
      readonly tableName: string
      readonly keys: readonly ImportMatchKey[]
      readonly rules: readonly QueryFilterNode[]
      readonly perValue: number
    }) => Effect.Effect<readonly ImportMatch[], ImportMatchDatabaseError>
  }>
>()('ImportMatchRepository') {}
