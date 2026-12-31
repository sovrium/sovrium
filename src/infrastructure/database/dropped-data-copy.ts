/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The copy of the values a change is about to take, and putting them back.
 *
 * A write the person agreed would lose data (a detail removed, a choice that
 * goes, a kind some values do not fit) is paired with a copy of those values,
 * taken before the app applies the change, with their exact number; going back
 * on that change in History puts them back. Each value is kept by its record's
 * id and put back only where the record still exists and the detail holds
 * nothing, or still holds what the change left there, so a value entered since
 * is never overwritten. A detail that was gone holds only what its column was
 * filled with as it came back, and takes the kept value whatever that is; one
 * that came back before its values did takes them where it still holds that.
 *
 * Read on the engine's read-only adapter; put back one detail at a time, each
 * in one transaction, so one that cannot be written keeps no other from coming
 * back. Every value is bound, every name a validated, quoted identifier. A
 * database that cannot be read answers no copy and no number, and one that
 * cannot be written restores nothing: both are logged by their kind alone,
 * never the driver's words. The copy always asks the database, whatever an
 * earlier reading of the same change got: it alone keeps the values.
 */

import { SQL } from 'bun'
import { Cause, Data, Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { takenValueOf, type FieldShape } from '@/domain/models/app/tables/value-change-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { hasNoFileYet, kindOfFailure } from './live-database-read'
import { withReadOnlyTx } from './schema/schema-dry-run'
import { columnFillOf } from './sql/column-fill'
import { openSqliteDdlDatabase, runSqliteSchemaTransaction } from './sql/dialect-ddl'
import { heldTextExpression, writtenCondition } from './sql/held-value-text'
import { postgresClientOptions } from './sql/postgres-client-options'
import {
  getExistingColumns,
  postgresTransactionLike,
  type TransactionLike,
} from './sql/sql-execution'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/** One detail whose values a change takes, by its names in the app. */
export interface LeavingColumn {
  readonly table: string
  readonly column: string
  readonly before: FieldShape
  /** The detail as the change writes it; absent when it goes whole. */
  readonly after: FieldShape | undefined
}

/** A value kept, by its record's id. */
export interface KeptValue {
  readonly id: string | number
  readonly value: unknown
  /** For a detail that changed: what stands in the value's place once put back, `null` for nothing. */
  readonly left?: string | null | undefined
}

/** The values one change took from one detail, by its names in the app, as far as they could be kept. */
export interface ValuesCopy {
  readonly table: string
  readonly column: string
  /** Set when the values are kept as text, as the ones of a detail that changed are. */
  readonly asText?: true | undefined
  readonly rows: readonly KeptValue[]
}

/** What a change takes from one detail: how many values, blank text left out, and their copy. */
export interface TakenValues {
  /** `null` when they could not be counted. */
  readonly count: number | null
  readonly copy: ValuesCopy
}

/** The most values a copy keeps of one detail. */
export const COPY_CEILING = 100_000

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/

/** A value as JSON keeps it: a date as its ISO text, bytes as nothing. */
const keepable = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString()
  if (value instanceof Uint8Array) return null
  return typeof value === 'bigint' ? value.toString() : value
}

/** The columns of `table` the database lists, or none when it does not exist. */
const columnsOf = async (tx: TransactionLike, table: string): Promise<readonly string[]> => {
  const rows =
    tx.dialect === 'postgres'
      ? await tx.unsafe(
          'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1',
          [table]
        )
      : await tx.unsafe('SELECT name FROM pragma_table_info(?)', [table])
  return rows.map((row) => String((row as Readonly<Record<string, unknown>>)['name']))
}

/** The type `column` has now, as the catalog names it. */
const liveTypeOf = async (tx: TransactionLike, table: string, column: string): Promise<string> =>
  (await Effect.runPromise(getExistingColumns(tx, table))).get(column)?.dataType ?? ''

/** Whether `value` is more than blank text. */
export const isWritten = (value: unknown): boolean =>
  typeof value === 'string' ? value.trim() !== '' : value !== null && value !== undefined

/** The values of a detail that goes whole. */
const takenWhole = async (
  tx: TransactionLike,
  { table: said, column, before }: LeavingColumn,
  table: string
): Promise<TakenValues> => {
  const from = `FROM ${quoteSqlIdentifier(table)} WHERE ${writtenCondition(tx.dialect, column)}`
  const [counted] = await tx.unsafe(`SELECT count(*) AS n ${from}`)
  const count = Number((counted as { readonly n: unknown }).n)
  // Numbers the app gives are given again with the detail, never written over them.
  const rows =
    before['type'] === 'autonumber'
      ? []
      : await tx.unsafe(
          `SELECT id, ${quoteSqlIdentifier(column)} AS value ${from} LIMIT ${COPY_CEILING}`
        )
  const kept = rows.flatMap((row): readonly KeptValue[] => {
    const read = row as { readonly id: unknown; readonly value: unknown }
    const value = keepable(read.value)
    return value === null ? [] : [{ id: keepable(read.id) as string | number, value }]
  })
  return { count, copy: { table: said, column, rows: kept } }
}

/** How many records are read at a time to find the values a changed detail loses. */
const PAGE = 10_000

/** What was found so far: the values, those of blank text apart, and how many were written. */
interface FoundValues {
  readonly count: number
  readonly written: readonly KeptValue[]
  readonly blank: readonly KeptValue[]
}

/** The values a change of choices or of kind takes, each with what will stand in its place. */
const takenByChange = async (
  tx: TransactionLike,
  { table: said, column, before }: LeavingColumn,
  after: FieldShape,
  table: string
): Promise<TakenValues> => {
  const text = heldTextExpression(tx.dialect, column, await liveTypeOf(tx, table, column))
  const select = `SELECT id, ${text} AS held FROM ${quoteSqlIdentifier(table)} WHERE ${quoteSqlIdentifier(column)} IS NOT NULL`
  const readFrom = async (found: FoundValues, last: unknown): Promise<FoundValues> => {
    const page = (await tx.unsafe(
      `${select}${last === undefined ? '' : ' AND id > $1'} ORDER BY id LIMIT ${PAGE}`,
      last === undefined ? [] : [last]
    )) as ReadonlyArray<{ readonly id: unknown; readonly held: unknown }>
    const taken = page.flatMap(({ id, held }): readonly KeptValue[] => {
      const value = takenValueOf(before, after, String(held))
      return value === undefined
        ? []
        : [
            {
              id: keepable(id) as string | number,
              value: String(held),
              left: value.left ?? null,
            },
          ]
    })
    const written = taken.filter(({ value }) => isWritten(value))
    const blank = taken.filter(({ value }) => !isWritten(value))
    const all: FoundValues = {
      count: found.count + written.length,
      written: [...found.written, ...written].slice(0, COPY_CEILING),
      blank: [...found.blank, ...blank].slice(0, COPY_CEILING),
    }
    return page.length < PAGE ? all : readFrom(all, page.at(-1)?.id)
  }
  const { count, written, blank } = await readFrom({ count: 0, written: [], blank: [] }, undefined)
  const rows = [...written, ...blank].slice(0, COPY_CEILING)
  return { count, copy: { table: said, column, asText: true, rows } }
}

/** The values of a detail that could not be read: an unknown number, none of them kept. */
const unread = ({ table, column }: LeavingColumn): TakenValues => ({
  count: null,
  copy: { table, column, rows: [] },
})

/** What the change takes from one detail; unknown when the database has it under another name yet. */
const takenFrom = async (tx: TransactionLike, leaving: LeavingColumn): Promise<TakenValues> => {
  const { column, after } = leaving
  const table = sanitizeTableName(leaving.table)
  if (![table, column].every((name) => IDENTIFIER.test(name))) return unread(leaving)
  const present = await columnsOf(tx, table)
  if (!present.includes(column) || !present.includes('id')) return unread(leaving)
  return after === undefined
    ? takenWhole(tx, leaving, table)
    : takenByChange(tx, leaving, after, table)
}

/** One detail after the other, on the one connection. */
const takeAll = async (tx: TransactionLike, leaving: readonly LeavingColumn[]) =>
  leaving.reduce<Promise<readonly TakenValues[]>>(
    async (taken, each) => [...(await taken), await takenFrom(tx, each)],
    Promise.resolve([])
  )

/** The database could not be read for the copy, or written for the restore. */
class DroppedDataUnreachable extends Data.TaggedError('DroppedDataUnreachable')<{
  readonly cause: unknown
}> {}

/** One connection to the PostgreSQL database at `url`, closed with its scope. */
export const onePostgresConnection = (url: string) =>
  Effect.acquireRelease(
    Effect.sync(() => new SQL({ ...postgresClientOptions(url, { max: 1 }), connectionTimeout: 5 })),
    // effect-promise: total -- `SQL.close()` resolves once the pool is drained and has no rejection path.
    (client) => Effect.promise(() => client.close())
  )

const onPostgres = <A>(
  url: string,
  mode: 'read only' | 'read write',
  work: (tx: TransactionLike) => Promise<A>
) =>
  Effect.scoped(
    Effect.flatMap(onePostgresConnection(url), (client) =>
      Effect.tryPromise({
        try: () => client.begin(mode, async (session) => work(postgresTransactionLike(session))),
        catch: (cause) => new DroppedDataUnreachable({ cause }),
      })
    )
  )

const logUnread = (failure: unknown): void => {
  logWarning('The values a change takes could not be copied; going back on it brings none back', {
    error: kindOfFailure(failure),
  })
}

/**
 * The values a change takes from each of `leaving`, in order, read from the
 * database `config` names before the change.
 */
export const copyTakenValues = (
  config: DatabaseDialectConfig,
  leaving: readonly LeavingColumn[]
): Effect.Effect<readonly TakenValues[]> => {
  if (leaving.length === 0) return Effect.succeed([])
  // The reader opens a file that is there: a project with no database yet holds nothing to copy.
  if (hasNoFileYet(config))
    return Effect.succeed(leaving.map((each) => ({ ...unread(each), count: 0 })))
  const read: Effect.Effect<readonly TakenValues[], unknown> =
    config.dialect === 'postgres'
      ? onPostgres(config.databaseUrl, 'read only', (tx) => takeAll(tx, leaving))
      : withReadOnlyTx(config, (tx) =>
          // effect-promise: total -- values that cannot be read are logged and answered as unread.
          Effect.promise(() =>
            takeAll(tx, leaving).catch((error: unknown) => {
              logUnread(error)
              return leaving.map(unread)
            })
          )
        )
  return read.pipe(
    Effect.tapCause((cause) => Effect.sync(() => logUnread(Cause.squash(cause)))),
    // effect-swallow: logged above; the going back says that these values cannot come back.
    Effect.catchCause(() => Effect.succeed(leaving.map(unread)))
  )
}

/** The value kept as text, as the column stores it now. */
const storedFromText = (tx: TransactionLike, text: string, liveType: string): string => {
  if (tx.dialect === 'sqlite') return text
  return liveType.toLowerCase() === 'array'
    ? `ARRAY(SELECT json_array_elements_text(CAST(${text} AS JSON)))`
    : `CAST(${text} AS ${liveType})`
}

/** The values of one detail to put back. */
export interface ValuesToPutBack extends ValuesCopy {
  /** Set when the detail was gone: what its column holds, it was filled with as it came back. */
  readonly wasGone: boolean
}

/** How many records one statement puts back. */
const BATCH = 10_000

/**
 * The kept values of one batch as rows: the record's id, the value as the
 * column holds it and as text, and what stands in its place. PostgreSQL reads
 * the first two with the table's own types. No table or detail can carry these
 * names, which hold a space.
 */
const KEPT = '"kept values"'
const [ID, WHOLE, TEXT, LEFT] = ['"kept id"', '"kept whole"', '"kept text"', '"kept left"']

const keptRows = (tx: TransactionLike, { table, column }: ValuesToPutBack): string =>
  tx.dialect === 'sqlite'
    ? `(SELECT json_extract(value, '$.id') AS ${ID}, json_extract(value, '$.value') AS ${WHOLE},
         json_extract(value, '$.value') AS ${TEXT}, json_extract(value, '$.left') AS ${LEFT}
         FROM json_each($1)) AS ${KEPT}`
    : `(SELECT r.id AS ${ID}, r.${quoteSqlIdentifier(column)} AS ${WHOLE},
         e->>'value' AS ${TEXT}, e->>'left' AS ${LEFT}
         FROM jsonb_array_elements(CAST(CAST($1 AS TEXT) AS JSONB)) AS e
         CROSS JOIN LATERAL jsonb_populate_record(NULL::${quoteSqlIdentifier(table)}, e->'row') AS r) AS ${KEPT}`

/** One value as {@link keptRows} reads it. */
const batchRowOf = (
  tx: TransactionLike,
  { column, asText }: ValuesToPutBack,
  { id, value, left }: KeptValue
) =>
  tx.dialect === 'sqlite'
    ? { id, value, left }
    : { row: asText === true ? { id } : { id, [column]: value }, value, left }

/**
 * One detail's values put back, a batch of records in each statement, but where
 * the detail holds a value entered since. A detail that was gone takes them all:
 * only a value a change left something in the place of still looks at what is there.
 * `false` when the database does not have the detail.
 */
const putBackAll = async (tx: TransactionLike, copy: ValuesToPutBack): Promise<boolean> => {
  if (!(await columnsOf(tx, copy.table)).includes(copy.column)) return false
  const liveType = copy.asText === true ? await liveTypeOf(tx, copy.table, copy.column) : ''
  const table = quoteSqlIdentifier(copy.table)
  const column = `${table}.${quoteSqlIdentifier(copy.column)}`
  const stored = copy.asText === true ? storedFromText(tx, TEXT, liveType) : WHOLE
  const put = async (rows: readonly KeptValue[], only: string, bound: readonly unknown[] = []) => {
    const starts = Array.from({ length: Math.ceil(rows.length / BATCH) }, (_, at) => at * BATCH)
    await starts.reduce<Promise<void>>(async (done, start) => {
      await done
      const batch = rows.slice(start, start + BATCH).map((row) => batchRowOf(tx, copy, row))
      await tx.unsafe(
        `UPDATE ${table} SET ${quoteSqlIdentifier(copy.column)} = ${stored}
           FROM ${keptRows(tx, copy)} WHERE ${table}.id = ${ID}${only}`,
        [JSON.stringify(batch), ...bound]
      )
    }, Promise.resolve())
  }
  const changed = copy.rows.filter(({ left }) => left !== undefined)
  const whole = copy.rows.filter(({ left }) => left === undefined)
  const fill = copy.wasGone ? undefined : await columnFillOf(tx, copy.table, copy.column)
  const untouched = [`${column} IS NULL`, ...(fill === undefined ? [] : [fill.condition])]
  const only = copy.wasGone ? '' : ` AND (${untouched.join(' OR ')})`
  await put(whole, only, fill === undefined ? [] : [fill.value])
  const held = heldTextExpression(tx.dialect, copy.column, liveType)
  await put(changed, ` AND (${column} IS NULL OR ${held} = ${LEFT})`)
  return true
}

/** The values on SQLite, in one transaction on the app's own file. */
const putBackOnSqlite = (path: string, copy: ValuesToPutBack) =>
  Effect.acquireUseRelease(
    Effect.sync(() => openSqliteDdlDatabase(path)),
    (client) =>
      Effect.tryPromise({
        try: async () => {
          const done = { written: false }
          await runSqliteSchemaTransaction(client, async (tx) => {
            done.written = await putBackAll(tx, copy)
          })
          return done.written
        },
        catch: (cause) => new DroppedDataUnreachable({ cause }),
      }),
    (client) => Effect.sync(() => client.close())
  )

/** Put back `values` in the database `config` names: whether they were written, all or none. */
export const putValuesBack = (
  config: DatabaseDialectConfig,
  values: ValuesToPutBack
): Effect.Effect<boolean> => {
  const copy = { ...values, table: sanitizeTableName(values.table) }
  if (![copy.table, copy.column].every((name) => IDENTIFIER.test(name)))
    return Effect.succeed(false)
  const written: Effect.Effect<boolean, DroppedDataUnreachable> =
    config.dialect === 'postgres'
      ? onPostgres(config.databaseUrl, 'read write', (tx) => putBackAll(tx, copy))
      : putBackOnSqlite(config.path, copy)
  return written.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logWarning('The values that come back with a detail could not be written', {
          error: kindOfFailure(Cause.squash(cause)),
        })
      )
    ),
    // effect-swallow: logged above; the app is put back, the values stay in the copy.
    Effect.catchCause(() => Effect.succeed(false))
  )
}
