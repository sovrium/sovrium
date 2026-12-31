/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The read set of an answer: every table whose data a read of some tables can
 * carry, computed from the schema alone.
 *
 * A row of one table carries data of others: a lookup or a rollup column, a
 * count of linked rows, the label of a linked record, a formula over any of
 * them, a row rule read through a relationship. A write to one of those tables
 * changes the answer as surely as a write to the table read. So the read set of
 * an answer is the tables it names plus their SCHEMA CLOSURE, followed
 * transitively.
 *
 * The closure is deliberately wider than what one read uses, and never
 * narrower: a table joins it as soon as the definition of a table already in
 * it NAMES it anywhere (a field, a row rule, a view), or holds a relationship
 * a lookup, rollup or count of that table reads backwards. The invariant an
 * answer kept in memory relies on is: a write that changes any value the
 * answer carries moves the generation of at least one table of its read set.
 *
 * What a generation cannot follow is said apart, so the caller keeps no such
 * answer: rows of an outside database, a view computed by SQL or refreshed on
 * a schedule, a value read from the clock, and a person's name, email or
 * picture (the user directory is written by the sign-in library, not through
 * the tables' write road).
 */

import { readTimeFormulas } from './formula-clock-notice-service'
import { mayReadTheClock, type HoldsNoText } from './formula-clock-reads-service'

/** The part of a field this service reads. */
interface ReadSetField {
  readonly name: string
  readonly type: string
  readonly formula?: unknown
  readonly relationshipField?: unknown
  readonly relatedTable?: unknown
  readonly readState?: unknown
}

/** The part of a table this service reads. */
export interface ReadSetTable {
  readonly name: string
  readonly fields: readonly ReadSetField[]
  readonly source?: unknown
  readonly views?: readonly unknown[] | undefined
  readonly foreignKeys?: unknown
  readonly permissions?: unknown
  readonly rowLevelPermissions?: unknown
  readonly rules?: unknown
}

/** The part of an app this service reads. */
export interface ReadSetApp {
  readonly tables?: readonly ReadSetTable[] | undefined
}

/** The field kinds whose value is read from a linked table when the row is read. */
const LINKED_VALUE_TYPES: ReadonlySet<string> = new Set(['lookup', 'rollup', 'count'])

/** The field kinds that show a person of the user directory. */
const PERSON_TYPES: ReadonlySet<string> = new Set([
  'user',
  'created-by',
  'updated-by',
  'deleted-by',
])

/** A token of the relative-date grammar a page or a rule names (`$today`, `$now`, `$startOf…`). */
const RELATIVE_DATE_TOKEN = /\$(?:today|now|startOf)/i

/** A value that is a day word and nothing else: compared with a date, a database reads the clock. */
const DAY_WORD_VALUE = /^\s*(?:now|today|tomorrow|yesterday)\s*$/i

/** A day word anywhere in a read as asked. */
const DAY_WORD = /\b(?:now|today|tomorrow|yesterday)\b/i

/**
 * Whether `text` holds a relative-date token, is a day word, or reads the
 * clock or could in the formula language (`formula-clock-reads-service.ts`,
 * the definition the database's column generators read too).
 */
export const readsTheClock = (text: string, holdsNoText?: HoldsNoText): boolean =>
  RELATIVE_DATE_TOKEN.test(text) || DAY_WORD_VALUE.test(text) || mayReadTheClock(text, holdsNoText)

/** A calendar day, alone or opening an instant: what every relative date resolves to. */
const DATE_LITERAL = /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/

/**
 * Whether a read as asked compares with the clock, or may: it names a
 * relative date, or it carries a calendar day or an instant. A page resolves
 * `$today` and `$now` to such a literal before it asks, so a read carrying one
 * cannot be told from a read of the clock and is treated as one.
 */
export const readComparesWithTheClock = (read: string): boolean =>
  readsTheClock(read) || DATE_LITERAL.test(read) || DAY_WORD.test(read)

/** Every string held anywhere under `value`, keys excluded. */
const stringsUnder = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsUnder)
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsUnder)
  return []
}

/**
 * The parts of a table's definition that can name another table. Its foreign
 * keys are among them: a row follows the row its key names (a cascade removes
 * it, a key rewritten is rewritten in it).
 */
const definitionOf = (table: ReadSetTable): readonly unknown[] => [
  table.fields,
  table.views,
  table.foreignKeys,
  table.permissions,
  table.rowLevelPermissions,
]

/**
 * The tables `table` reads beside itself: every table its definition names,
 * and every table holding a relationship one of its lookups, rollups or counts
 * reads backwards (a `relationshipField` that is not a relationship of its
 * own).
 */
const neighboursOf = (table: ReadSetTable, tables: readonly ReadSetTable[]): readonly string[] => {
  const names = new Set(tables.map((candidate) => candidate.name))
  const named = stringsUnder(definitionOf(table)).filter((text) => names.has(text))
  const own = new Set(
    table.fields.filter((field) => field.type === 'relationship').map((field) => field.name)
  )
  const backwards = new Set(
    table.fields
      .filter((field) => LINKED_VALUE_TYPES.has(field.type))
      .map((field) => field.relationshipField)
      .filter((link): link is string => typeof link === 'string' && !own.has(link))
  )
  const reversed = tables
    .filter(
      (candidate) =>
        candidate.name !== table.name &&
        candidate.fields.some((field) => field.type === 'relationship' && backwards.has(field.name))
    )
    .map((candidate) => candidate.name)
  return [...new Set([...named, ...reversed])].filter((name) => name !== table.name)
}

/**
 * The tables named and their schema closure, the named ones first, each once.
 * A name the app does not declare is kept as it is and has no neighbour.
 */
export const readSetClosureOf = (app: ReadSetApp, named: readonly string[]): readonly string[] => {
  const tables = app.tables ?? []
  const byName = new Map(tables.map((table) => [table.name, table] as const))
  const expand = (reached: readonly string[], frontier: readonly string[]): readonly string[] => {
    const next = [
      ...new Set(
        frontier.flatMap((name) => {
          const table = byName.get(name)
          return table === undefined ? [] : neighboursOf(table, tables)
        })
      ),
    ].filter((name) => !reached.includes(name))
    return next.length === 0 ? reached : expand([...reached, ...next], next)
  }
  const start = [...new Set(named)]
  return expand(start, start)
}

/** Why an answer over a read set may not be kept. */
export type UnkeepableReason =
  | 'unknown-table'
  | 'outside-source'
  | 'computed-view'
  | 'people'
  | 'clock'
  | 'unfollowed-option'
  | 'unfollowed-field'

const isComputedView = (view: unknown): boolean =>
  typeof view === 'object' &&
  view !== null &&
  ['query', 'materialized', 'refresh'].some((key) => key in view)

/**
 * The table options under which every value a row's answer carries is the
 * table's own data, or a linked table's. Any other option fails closed: an
 * option that adds state of its own to an answer (a reader's unread marks, a
 * comment count, a colour set by hand, an AI reach) is written outside the
 * table's write road, so no generation follows it. A new option is unkeepable
 * until it is reviewed and listed here.
 */
const FOLLOWED_TABLE_OPTIONS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'label',
  'labelPlural',
  'description',
  'fields',
  'primaryKey',
  'indexes',
  'unique',
  'views',
  'foreignKeys',
  'constraints',
  'permissions',
  'rowLevelPermissions',
  'dataProtection',
  'rules',
  'allowDestructive',
  'webhooks',
  'import',
  'retention',
  'templates',
  'dateDependencies',
  'calendarFeed',
])

/**
 * The field kinds whose value in an answer is the row's own column, or is
 * computed from linked rows when the row is read. Left out, and so failing
 * closed: a person (the user directory), a file (its address is signed for a
 * time), an AI column, a button, a sheet, a signature and a custom kind.
 */
const FOLLOWED_FIELD_TYPES: ReadonlySet<string> = new Set([
  'array',
  'autonumber',
  'barcode',
  'checkbox',
  'code',
  'color',
  'count',
  'created-at',
  'currency',
  'date',
  'datetime',
  'decimal',
  'deleted-at',
  'duration',
  'email',
  'formula',
  'geolocation',
  'integer',
  'json',
  'long-text',
  'lookup',
  'multi-select',
  'number',
  'percentage',
  'phone-number',
  'progress',
  'rating',
  'relationship',
  'rich-text',
  'rollup',
  'single-line-text',
  'single-select',
  'status',
  'time',
  'updated-at',
  'url',
])

/** Whether a table lets a record be shared at run time: who reads a row then depends on the shares. */
const sharesRecords = (table: ReadSetTable): boolean =>
  typeof table.permissions === 'object' &&
  table.permissions !== null &&
  'share' in table.permissions

/**
 * What of a field is evaluated when its row is READ: everything but its
 * `default` (applied when the row is created) and, for a formula stored with
 * the row, its text (computed when the row is saved). A formula over a lookup,
 * a rollup or a count is computed at read time and is kept in.
 */
const readTimeTextOf = (field: ReadSetField, readTime: ReadonlySet<string>): readonly string[] => {
  const {
    default: _default,
    formula,
    ...rest
  } = field as ReadSetField & {
    readonly default?: unknown
  }
  const savedFormula = field.type === 'formula' && !readTime.has(field.name.toLowerCase())
  return [...stringsUnder(rest), ...(savedFormula ? [] : stringsUnder(formula))]
}

/**
 * The field kinds whose stored value is never free text: a date, a time, a
 * number or a mark. Converting one to a date or a time answers the same on
 * every day; a column of any other kind may hold the text of a day word.
 */
const NO_TEXT_FIELD_TYPES: ReadonlySet<string> = new Set([
  'autonumber',
  'checkbox',
  'count',
  'created-at',
  'currency',
  'date',
  'datetime',
  'decimal',
  'deleted-at',
  'duration',
  'integer',
  'number',
  'percentage',
  'progress',
  'rating',
  'time',
  'updated-at',
])

/** The columns every table carries, none of which holds text a person wrote. */
const BUILT_IN_COLUMNS: readonly string[] = ['id', 'created_at', 'updated_at', 'deleted_at']

/** Whether a column of `table`, named as a formula names it, is known to hold no text. */
const holdsNoTextIn = (table: ReadSetTable): HoldsNoText => {
  const names = new Set([
    ...BUILT_IN_COLUMNS,
    ...table.fields
      .filter((field) => NO_TEXT_FIELD_TYPES.has(field.type))
      .map((field) => field.name.toLowerCase()),
  ])
  return (column) => names.has(column.toLowerCase())
}

/**
 * Whether a row rule, a view, a business rule or a read-time value of `table`
 * reads the clock. A business rule counts because a row's answer says what its
 * rules lock for the reader, judged when the row is read.
 */
const tableReadsTheClock = (table: ReadSetTable): boolean => {
  const readTime = readTimeFormulas(table.fields)
  const holdsNoText = holdsNoTextIn(table)
  return [
    ...table.fields.flatMap((field) => readTimeTextOf(field, readTime)),
    ...stringsUnder([table.views, table.permissions, table.rowLevelPermissions, table.rules]),
  ].some((text) => readsTheClock(text, holdsNoText))
}

/**
 * The tables whose rows carry, for each reader, a count of the linked records
 * she has not read: those a relationship declaring `readState` points at. The
 * count moves with her own reading, which no table's write generation follows.
 */
const tablesCountingUnread = (tables: readonly ReadSetTable[]): ReadonlySet<string> =>
  new Set(
    tables.flatMap((table) =>
      table.fields
        .filter((field) => field.readState !== undefined && field.readState !== false)
        .map((field) => field.relatedTable)
        .filter((name): name is string => typeof name === 'string')
    )
  )

/** Why rows of `table` cannot be followed by its write generation, if they cannot. */
const tableRefusalOf = (
  table: ReadSetTable,
  countingUnread: ReadonlySet<string>
): UnkeepableReason | undefined => {
  if (table.source !== undefined) return 'outside-source'
  if (countingUnread.has(table.name)) return 'unfollowed-option'
  if ((table.views ?? []).some(isComputedView)) return 'computed-view'
  if (table.fields.some((field) => PERSON_TYPES.has(field.type))) return 'people'
  if (Object.keys(table).some((option) => !FOLLOWED_TABLE_OPTIONS.has(option))) {
    return 'unfollowed-option'
  }
  if (sharesRecords(table)) return 'unfollowed-option'
  if (table.fields.some((field) => !FOLLOWED_FIELD_TYPES.has(field.type))) return 'unfollowed-field'
  return tableReadsTheClock(table) ? 'clock' : undefined
}

/**
 * Why an answer over `readSet` (a closure, {@link readSetClosureOf}) may not be
 * kept, the first reason found, or `undefined` when a write generation follows
 * every value it can carry. A table the app does not declare refuses: nothing
 * is known of what its rows carry.
 */
export const unkeepableReasonOf = (
  app: ReadSetApp,
  readSet: readonly string[]
): UnkeepableReason | undefined => {
  const byName = new Map((app.tables ?? []).map((table) => [table.name, table] as const))
  const countingUnread = tablesCountingUnread(app.tables ?? [])
  return readSet
    .map((name): UnkeepableReason | undefined => {
      const table = byName.get(name)
      return table === undefined ? 'unknown-table' : tableRefusalOf(table, countingUnread)
    })
    .find((reason) => reason !== undefined)
}
