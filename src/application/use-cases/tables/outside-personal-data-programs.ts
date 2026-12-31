/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A person's data in the tables whose rows live in an outside database: what
 * her export says of them, and what erasing her account does to them.
 *
 * The engine erases and exports what it stores. An outside table is named in
 * her export as held elsewhere, with its connection; when its source declares
 * how her rows are found (`personalData.userField`, an email field, matched
 * without regard to capitals), her export carries those rows and her erasure
 * deletes them, or sets every mapped column but the primary key to `NULL`.
 *
 * Her rows follow her address only once her account has verified it
 * (`emailVerified`, read from the account when the export or the erasure runs,
 * never from a session): until then no outside row is read for her.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { TableSource } from '@/application/ports/repositories/tables/table-source'
import {
  isTableSourceError,
  SourceRefusedStatement,
  sourceFailureKindOf,
  type TableSourceError,
} from '@/domain/errors/table-source-error'
import { declaresOutsideTables, outsideTablesOf } from '@/domain/models/app/tables/source-service'
import {
  authorisePersonalErasure,
  authorisePersonalRows,
  PERSONAL_ROWS_PAGE,
} from './outside-personal-authorisation'
import type { OutsideTable } from './outside-query-authorisation'
import type { OutsideRow } from '@/application/ports/repositories/tables/table-source'
import type { HeldElsewhereErasure } from '@/application/ports/services/retention-sweeps'
import type { App } from '@/domain/models/app'

/** One outside table as a person's export names it. */
export interface HeldElsewhereEntry {
  readonly tableSlug: string
  readonly connection: string
  readonly recordsWithheld?: 'address-not-verified'
  readonly records?: readonly {
    readonly recordId: string
    readonly fields: Readonly<Record<string, unknown>>
  }[]
}

/** Every page of a person's rows in one table, read 1,000 at a time until a page comes back short. */
const personalRowsOf = (
  table: OutsideTable,
  email: string,
  withheld: readonly string[],
  offset = 0
): Effect.Effect<readonly OutsideRow[], TableSourceError, TableSource> =>
  Effect.gen(function* () {
    const query = authorisePersonalRows(table, email, withheld, offset)
    if (query === undefined) return []
    const source = yield* TableSource
    const page = yield* source.list(query)
    if (page.rows.length < PERSONAL_ROWS_PAGE) return page.rows
    const rest = yield* personalRowsOf(table, email, withheld, offset + PERSONAL_ROWS_PAGE)
    return [...page.rows, ...rest]
  })

/** Her address, when her account has verified it: the one that may find her outside rows. */
export interface PersonAddress {
  readonly email: string
  readonly verified: boolean
}

/**
 * Every outside table of the app that holds her rows or that her role may read
 * (`readable`), in config order. With a verified address, a table whose source
 * declares how to find her rows (`personalData`) is always named, with all of
 * them, whether or not her role may read it, as the rows she wrote in a table
 * the app stores are; a row rule does not narrow them. Any other table is
 * named only when she may read it, since naming it says nothing about her.
 * With an address her account has not verified, only the tables she may read
 * are named, and one declaring `personalData` carries no row but says why
 * (`recordsWithheld`). `withheldOf` names the fields her export leaves out.
 */
export const heldElsewhereOf = (
  app: App,
  address: PersonAddress,
  withheldOf: (tableName: string) => readonly string[],
  readable: (tableName: string) => boolean = () => true
): Effect.Effect<readonly HeldElsewhereEntry[], TableSourceError, TableSource> =>
  Effect.forEach(
    outsideTablesOf(app.tables).filter(
      (table) =>
        (address.verified && table.source.personalData !== undefined) || readable(table.name)
    ),
    (table) =>
      Effect.gen(function* () {
        const entry = { tableSlug: table.name, connection: table.source.connection }
        if (table.source.personalData === undefined) return entry
        if (!address.verified) {
          return { ...entry, recordsWithheld: 'address-not-verified' } as const
        }
        const rows = yield* personalRowsOf(table, address.email, withheldOf(table.name))
        return {
          ...entry,
          records: rows.map((row) => ({ recordId: row.id, fields: row.fields })),
        }
      })
  ).pipe(Effect.withSpan('tables.outside.held-elsewhere'))

/** How many of her rows are erased at once: the default pool of a source. */
const ERASURE_CONCURRENCY = 5

/** Rows of hers found twice and erased neither time: the loop would not end. */
const stalled = (table: OutsideTable) =>
  new SourceRefusedStatement({ connection: table.source.connection, kind: 'refused statement' })

/** One page of her rows an erasure went through: the ids it found, and whether it erased any. */
interface ErasedPage {
  readonly ids: readonly string[]
  readonly erased: boolean
}

/** Erase one page of the person's rows, the first 1,000 that still hold her address. */
const erasePage = (
  table: OutsideTable,
  email: string
): Effect.Effect<ErasedPage, TableSourceError, TableSource> =>
  Effect.gen(function* () {
    const rows = authorisePersonalRows(
      table,
      email,
      table.fields.map((field) => field.name)
    )
    if (rows === undefined) return { ids: [], erased: false }
    const source = yield* TableSource
    const page = yield* source.list(rows)
    // As many statements at once as the source's pool runs; the rest wait their turn there.
    const erased = yield* Effect.forEach(
      page.rows,
      (row) => {
        const erasure = authorisePersonalErasure(table, email, row.id)
        if (erasure === undefined) return Effect.succeed(false)
        return erasure.operation === 'delete'
          ? source.delete(erasure)
          : Effect.map(source.update(erasure), (written) => written !== undefined)
      },
      { concurrency: ERASURE_CONCURRENCY }
    )
    return { ids: page.rows.map((row) => row.id), erased: erased.some(Boolean) }
  })

/**
 * Every page of her rows in one table, erased until none is left; answers whether any was
 * found. `stuck` is the page before, when none of it could be erased. Its rows were erased at
 * the same moment by another erasure of the same account, so they are gone and that is no
 * failure, unless one of them is found again: that one cannot be erased.
 */
const eraseTable = (
  table: OutsideTable,
  email: string,
  before: { readonly found: boolean; readonly stuck: readonly string[] } = {
    found: false,
    stuck: [],
  }
): Effect.Effect<boolean, TableSourceError, TableSource> =>
  Effect.gen(function* () {
    const page = yield* erasePage(table, email)
    if (page.ids.length === 0) return before.found
    const stuckBefore = new Set(before.stuck)
    if (!page.erased && page.ids.some((id) => stuckBefore.has(id))) return yield* stalled(table)
    return yield* eraseTable(table, email, { found: true, stuck: page.erased ? [] : page.ids })
  })

/** The outside tables whose source declares how a person's rows are found. */
const personalTablesOf = (app: Pick<App, 'tables'>) =>
  outsideTablesOf(app.tables).filter((table) => table.source.personalData !== undefined)

/** Whether erasing an account reaches rows in an outside database. */
export const erasesRowsElsewhere = (app: Pick<App, 'tables'>): boolean =>
  personalTablesOf(app).length > 0

/**
 * Erase the person's rows from every outside table whose source declares how
 * to find them, as it declares: deleted, or emptied but for the primary key.
 * Each statement reads at most 1,000 of them and the erasure loops until none
 * is left; it succeeds only then, and answers whether there was any. Every other
 * outside row is the database operator's and is left alone.
 */
export const eraseHeldElsewhere = (
  app: Pick<App, 'tables'>,
  email: string
): Effect.Effect<boolean, TableSourceError, TableSource> =>
  Effect.forEach(personalTablesOf(app), (table) => eraseTable(table, email)).pipe(
    Effect.map((found) => found.some(Boolean)),
    Effect.withSpan('tables.outside.erase-held-elsewhere')
  )

/** Nothing of hers is left to erase elsewhere: her account is gone. */
const NOTHING_ELSEWHERE = { status: 'erased', rows: false } as const

/** The source that stopped an outside step, as a deferral names it: never a value, nor its database's words. */
const deferralOf = (failure: Readonly<TableSourceError>) =>
  ({
    status: 'deferred',
    connection: failure.connection,
    kind: sourceFailureKindOf(failure),
  }) as const

/** Whether her account is gone by now; `false` when that cannot be read. */
const goneMeanwhile = (userId: string): Effect.Effect<boolean, never, AuthRepository> =>
  AuthRepository.use((auth) => auth.findUserEmailById(userId)).pipe(
    Effect.map((email) => email === undefined),
    // Not knowing whether she is gone leaves the step's own failure told, which its caller logs.
    // effect-swallow: read only to excuse that failure; unread, it stands and her account stays.
    Effect.orElseSucceed(() => false)
  )

/**
 * The erasure of an account's rows in the app's outside tables, run before the
 * account itself is erased, while her address still names her rows there. An
 * account that has not verified its address reads and touches no outside row:
 * the outcome names the tables left, and her account is erased all the same. A
 * source's failure DEFERS her erasure to a later sweep, naming the connection and
 * the kind of failure (never a value, never the outside database's words): erasing
 * her account first would leave her outside rows with nothing left to find
 * them by. A failure of the app's own database names no source and is raised:
 * her address is read before the first outside row, so none was touched. A
 * failure met as another erasure of the same account ended is none: she is gone,
 * and so are her rows. `undefined` for an app that reads no outside table.
 */
export const heldElsewhereErasure = (
  app: Pick<App, 'tables'>
): Effect.Effect<HeldElsewhereErasure | undefined, never, TableSource | AuthRepository> =>
  Effect.gen(function* () {
    if (!declaresOutsideTables(app)) return undefined
    const context = yield* Effect.context<TableSource | AuthRepository>()
    return (userId: string) =>
      Effect.gen(function* () {
        const auth = yield* AuthRepository
        const email = yield* auth.findUserEmailById(userId)
        if (email === undefined) return NOTHING_ELSEWHERE
        // Read from the account now: her rows follow only an address she verified.
        const verified = yield* auth.findConfirmedEmailById(userId)
        if (verified === undefined) {
          return {
            status: 'skipped',
            reason: 'address-not-verified',
            tables: personalTablesOf(app).map((table) => table.name),
          } as const
        }
        return { status: 'erased', rows: yield* eraseHeldElsewhere(app, verified) } as const
      }).pipe(
        Effect.catch((failure) =>
          Effect.gen(function* () {
            if (yield* goneMeanwhile(userId)) return NOTHING_ELSEWHERE
            return isTableSourceError(failure) ? deferralOf(failure) : yield* failure
          })
        ),
        Effect.provideContext(context)
      )
  }).pipe(Effect.withSpan('tables.outside.held-elsewhere-erasure'))
