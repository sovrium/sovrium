/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which lookups of a lookup a reader's read judges hop by hop, and how one
 * copying many linked rows is judged: each linked record read as she reads
 * it, one hop further, so a value a table further along hides from her drops
 * out of the list and the others stay.
 */

import { Effect } from 'effect'
import {
  chainedLookupLinksOf,
  MAX_LOOKUP_CHAIN_DEPTH,
  type LookupLink,
} from '@/domain/models/app/tables/lookup-link-service'
import { narrowsReader } from '@/domain/models/app/tables/row-read-admission-service'
import { relatedReaderOf, type LinkReader } from './linked-row-visibility'
import type { ChainedListJudge } from './many-to-many-lookup-narrowing'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/**
 * The lookups of a lookup `reader`'s read of `tableName` judges hop by hop
 * ({@link chainedLookupLinksOf}): through any table along the chain that a
 * row-level rule or her list's admission (a grant) narrows for her.
 */
export const readerChainedLinksOf = (
  app: App,
  tableName: string,
  reader: LinkReader
): readonly LookupLink[] =>
  chainedLookupLinksOf(app, tableName, narrowsReader(app, relatedReaderOf(reader)))

/** A read of `rows` of `tableName` by `reader`, `depth` hops into a lookup chain. */
type ChainedRead = (scope: {
  readonly app: App
  readonly tableName: string
  readonly rows: readonly Readonly<Record<string, unknown>>[]
  readonly reader: LinkReader
  readonly depth: number
}) => Effect.Effect<
  readonly Readonly<Record<string, unknown>>[],
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
>

/**
 * How `reader`'s read of `tableName` judges a lookup of a lookup copying many
 * linked rows, at `depth`: each linked record passed through `read` one hop
 * further. Past the depth cap no linked value is kept. `undefined` for a
 * reader-less read, which narrows nothing.
 */
export const chainedListJudgeOf = (
  scope: {
    readonly app: App | undefined
    readonly tableName: string
    readonly reader: LinkReader | undefined
    readonly depth?: number | undefined
  },
  read: ChainedRead
): ChainedListJudge | undefined => {
  const { app, tableName, reader } = scope
  if (app === undefined || reader === undefined) return undefined
  const depth = scope.depth ?? 0
  return {
    chained: new Set(
      readerChainedLinksOf(app, tableName, reader)
        .filter((link) => link.road !== 'column')
        .map((link) => link.lookup)
    ),
    rows: (relatedName, rows) =>
      depth >= MAX_LOOKUP_CHAIN_DEPTH
        ? Effect.succeed([])
        : read({ app, tableName: relatedName, rows, reader, depth: depth + 1 }),
  }
}
