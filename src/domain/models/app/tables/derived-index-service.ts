/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { DEFAULT_RETENTION_FIELD } from './retention-validation'
import { tableHasIdColumn } from './searchable-text-columns'

/**
 * The indexes the engine derives for a table from how the app reads it.
 *
 * Two steps, kept apart on purpose: {@link collectTableReads} lists every read
 * the configuration declares (a view, a data source bound to the table without
 * a view, a row rule, the retention sweep), and {@link deriveTableIndexes}
 * turns one table's reads into the indexes it wants and the ones the cap of
 * {@link MAX_DERIVED_INDEXES} leaves over. Another read source (a compiled page
 * data plan) can hand its reads to the second step in place of the first.
 *
 * Pure, and tolerant of the configuration as written: `sovrium advise` reads it
 * before it is decoded, the start after.
 */

/** At most this many derived indexes on one table. */
export const MAX_DERIVED_INDEXES = 8

/** At most this many columns in one derived index. */
const MAX_COLUMNS = 3

/** PostgreSQL's longest identifier, in bytes. */
const MAX_IDENTIFIER_BYTES = 63

/** The prefix every derived index carries, and no other index may. */
export const DERIVED_INDEX_PREFIX = 'sovrium_'

/** One way the app reads a table, as the derivation needs it. */
export interface TableRead {
  /** Who reads: `view "open_orders"`, `a data source of page "north"`, `the read row rule`. */
  readonly label: string
  /** The fields compared for equality, in the order written. */
  readonly equalities: readonly string[]
  /** The field the read groups by. */
  readonly groupBy?: string | undefined
  /** The first field the read sorts by. */
  readonly sortBy?: string | undefined
  /** The first field the read compares by range. */
  readonly range?: string | undefined
}

/** One index the derivation wants, or would want past the cap. */
export interface DerivedIndex {
  /** `sovrium_<table>_<column>[_<column>…]`, cut and hashed past 63 bytes. */
  readonly name: string
  readonly columns: readonly string[]
  /** The labels of the reads it serves. */
  readonly reads: readonly string[]
}

/** The derivation of one table: what it builds, and what the cap leaves over. */
export interface DerivedIndexes {
  readonly wanted: readonly DerivedIndex[]
  readonly overflow: readonly DerivedIndex[]
}

type Entry = Readonly<Record<string, unknown>>

const asEntry = (value: unknown): Entry | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Entry)
    : undefined

const entriesOf = (value: unknown): readonly Entry[] =>
  Array.isArray(value)
    ? value.flatMap((item) => {
        const entry = asEntry(item)
        return entry === undefined ? [] : [entry]
      })
    : []

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** The parts of an app the reads are collected from; a decoded `App` is one. */
export interface ReadsApp {
  readonly tables?: readonly unknown[] | undefined
  readonly pages?: readonly unknown[] | undefined
}

// --- Reads --------------------------------------------------------------------

const VIEW_EQUALITY = new Set(['equals', 'in', 'isTrue', 'isFalse'])
const VIEW_RANGE = new Set([
  'greaterThan',
  'lessThan',
  'greaterThanOrEqual',
  'lessThanOrEqual',
  'between',
])
const SOURCE_EQUALITY = new Set(['eq', 'in'])
const SOURCE_RANGE = new Set(['gt', 'lt', 'gte', 'lte', 'between'])

/** One condition, read as `equality`, `range` or neither. */
interface Comparison {
  readonly field: string
  readonly kind: 'equality' | 'range'
}

const comparisonOf = (
  entry: Entry,
  equality: ReadonlySet<string>,
  range: ReadonlySet<string>
): readonly Comparison[] => {
  const field = stringOf(entry['field'])
  const operator = stringOf(entry['operator'])
  if (field === undefined || operator === undefined) return []
  if (equality.has(operator)) return [{ field, kind: 'equality' }]
  return range.has(operator) ? [{ field, kind: 'range' }] : []
}

/** The conditions of a view's filter tree, `and` groups walked, `or` groups skipped. */
const viewComparisons = (filter: unknown): readonly Comparison[] => {
  if (Array.isArray(filter)) return filter.flatMap(viewComparisons)
  const entry = asEntry(filter)
  if (entry === undefined) return []
  if ('and' in entry) return viewComparisons(entry['and'])
  if ('or' in entry) return []
  return comparisonOf(entry, VIEW_EQUALITY, VIEW_RANGE)
}

/** The equality fields of a row rule, `and` groups walked, `or` groups skipped. */
const rowRuleEqualities = (when: unknown): readonly string[] => {
  const entry = asEntry(when)
  if (entry === undefined) return []
  if (Array.isArray(entry['conditions'])) {
    return entry['logic'] === 'or' ? [] : entry['conditions'].flatMap(rowRuleEqualities)
  }
  return comparisonOf(entry, SOURCE_EQUALITY, new Set()).map((comparison) => comparison.field)
}

const unique = (names: readonly string[]): readonly string[] =>
  names.filter((name, position) => names.indexOf(name) === position)

/** A read from its comparisons, its group and its sort. */
const readOf = ({
  label,
  comparisons,
  groupBy,
  sortBy,
  leading = [],
}: {
  readonly label: string
  readonly comparisons: readonly Comparison[]
  readonly groupBy?: string | undefined
  readonly sortBy?: string | undefined
  readonly leading?: readonly string[]
}): TableRead => ({
  label,
  equalities: unique([
    ...leading,
    ...comparisons
      .filter((comparison) => comparison.kind === 'equality')
      .map((comparison) => comparison.field),
  ]),
  groupBy,
  sortBy,
  range: comparisons.find((comparison) => comparison.kind === 'range')?.field,
})

const firstSortField = (sorts: unknown): string | undefined =>
  entriesOf(sorts)
    .map((sort) => stringOf(sort['field']))
    .find((field) => field !== undefined)

/** The read of one view, or none for a view written as a query. */
const viewRead = (view: Entry): readonly TableRead[] => {
  if (view['query'] !== undefined) return []
  const id = stringOf(view['id']) ?? stringOf(view['name']) ?? String(view['id'] ?? '')
  return [
    readOf({
      label: `view "${id}"`,
      comparisons: viewComparisons(view['filters']),
      groupBy: stringOf(asEntry(view['groupBy'])?.['field']),
      sortBy: firstSortField(view['sorts']),
    }),
  ]
}

/** One read per equality field of each row rule. */
const rowRuleReads = (rules: unknown): readonly TableRead[] => {
  const entry = asEntry(rules)
  if (entry === undefined) return []
  return (['read', 'write', 'delete'] as const).flatMap((operation) => {
    const rule = asEntry(entry[operation])
    if (rule === undefined) return []
    const when = 'when' in rule ? rule['when'] : rule
    return unique(rowRuleEqualities(when)).map((field) => ({
      label: `the ${operation} row rule`,
      equalities: [field],
    }))
  })
}

/** The retention sweep's read: its field, else the creation date, by range. */
const retentionReads = (retention: unknown): readonly TableRead[] => {
  const entry = asEntry(retention)
  if (entry === undefined) return []
  return [
    {
      label: 'retention',
      equalities: [],
      range: stringOf(entry['field']) ?? DEFAULT_RETENTION_FIELD,
    },
  ]
}

/** A data source bound to a table: the table and the read it makes. */
interface SourceRead {
  readonly table: string
  readonly read: TableRead
}

/** The read of one data source bound to a table without a view, or none. */
const dataSourceRead = (source: Entry, label: string): readonly SourceRead[] => {
  const table = stringOf(source['table'])
  if (table === undefined || table.startsWith('$') || source['view'] !== undefined) return []
  const comparisons = entriesOf(source['filter']).flatMap((filter) =>
    comparisonOf(filter, SOURCE_EQUALITY, SOURCE_RANGE)
  )
  const param = stringOf(source['param'])
  return [
    {
      table,
      read: readOf({
        label,
        comparisons,
        sortBy: firstSortField(source['sort']),
        leading: param === undefined ? [] : [param],
      }),
    },
  ]
}

/** Every data source of a page tree, at any depth, in document order. */
const pageSourceReads = (node: unknown, label: string): readonly SourceRead[] => {
  if (Array.isArray(node)) return node.flatMap((child) => pageSourceReads(child, label))
  const entry = asEntry(node)
  if (entry === undefined) return []
  const own = asEntry(entry['dataSource'])
  return [
    ...(own === undefined ? [] : dataSourceRead(own, label)),
    ...Object.entries(entry)
      .filter(([key]) => key !== 'dataSource')
      .flatMap(([, child]) => pageSourceReads(child, label)),
  ]
}

const pageLabel = (page: Entry, position: number): string =>
  `a data source of page "${stringOf(page['name']) ?? stringOf(page['path']) ?? String(position)}"`

/**
 * The reads of every table of `app`, by table name: one per view (not a query
 * view), per data source bound to the table without a view (a page's or a
 * component's, at any depth; a single-record page's `param` is an equality),
 * per equality field of a row rule, and one for retention.
 */
export const collectTableReads = (app: ReadsApp): ReadonlyMap<string, readonly TableRead[]> => {
  const sources = entriesOf(app.pages).flatMap((page, position) =>
    pageSourceReads(page, pageLabel(page, position))
  )
  return new Map(
    entriesOf(app.tables).flatMap((table) => {
      const name = stringOf(table['name'])
      if (name === undefined) return []
      const reads = [
        ...entriesOf(table['views']).flatMap(viewRead),
        ...sources.filter((source) => source.table === name).map((source) => source.read),
        ...rowRuleReads(table['rowLevelPermissions']),
        ...retentionReads(table['retention']),
      ]
      return [[name, reads] as const]
    })
  )
}

// --- Columns ------------------------------------------------------------------

/** The field types a b-tree index serves by value. */
const ELIGIBLE_TYPES = new Set([
  'single-line-text',
  'email',
  'url',
  'phone-number',
  'barcode',
  'color',
  'integer',
  'decimal',
  'number',
  'currency',
  'percentage',
  'progress',
  'rating',
  'duration',
  'date',
  'datetime',
  'time',
  'created-at',
  'updated-at',
  'deleted-at',
  'single-select',
  'status',
  'checkbox',
  'autonumber',
  'user',
  'created-by',
  'updated-by',
  'deleted-by',
  'relationship',
])

/**
 * The columns every table has without declaring them; `id` too, unless a
 * composite key over other columns leaves the table without one
 * ({@link hasIdColumn}).
 */
const INTRINSIC_COLUMNS = new Set(['id', 'created_at', 'updated_at', 'deleted_at'])

/** The composite key's columns, or none: the only key the DDL places on other columns. */
const compositeKeyColumns = (table: DerivedIndexTable): readonly string[] => {
  const key = asEntry(table.primaryKey)
  return key?.['type'] === 'composite' && Array.isArray(key['fields'])
    ? (key['fields'] as readonly unknown[]).map(String)
    : []
}

/** Whether the table holds an `id` column, as the DDL writes it. */
const hasIdColumn = (table: DerivedIndexTable): boolean =>
  tableHasIdColumn({
    fields: entriesOf(table.fields).map((field) => ({
      name: stringOf(field['name']) ?? '',
      type: stringOf(field['type']) ?? '',
    })),
    primaryKey: { type: 'composite', fields: compositeKeyColumns(table) },
  })

/** Whether a declared field carries its value in other languages too. */
const isTranslatable = (field: Entry): boolean =>
  field['translatable'] === true || asEntry(field['translatable']) !== undefined

const isManyToOne = (field: Entry): boolean =>
  field['relationType'] !== 'one-to-many' && field['relationType'] !== 'many-to-many'

/** Whether `field`'s column can sit in a derived b-tree index. */
const isEligibleField = (field: Entry): boolean => {
  const type = stringOf(field['type']) ?? ''
  if (!ELIGIBLE_TYPES.has(type)) return false
  if (field['writeOnly'] === true || isTranslatable(field)) return false
  if (type === 'user') return field['allowMultiple'] !== true
  return type === 'relationship' ? isManyToOne(field) : true
}

/** The table as the derivation reads it; a decoded `Table` is one. */
export interface DerivedIndexTable {
  readonly name: string
  readonly fields: readonly unknown[]
  readonly primaryKey?: unknown
  readonly unique?: readonly unknown[] | undefined
}

/** The columns of one read, in order: equalities, then the group, then the sort or the range. */
const readColumns = (read: TableRead, eligible: (name: string) => boolean): readonly string[] => {
  const ordered = unique([
    ...read.equalities,
    ...(read.groupBy === undefined ? [] : [read.groupBy]),
    ...(read.sortBy === undefined
      ? read.groupBy === undefined && read.range !== undefined
        ? [read.range]
        : []
      : [read.sortBy]),
  ])
  const stop = ordered.findIndex((name) => !eligible(name))
  return (stop === -1 ? ordered : ordered.slice(0, stop)).slice(0, MAX_COLUMNS)
}

/** A field's name, or `''` when it carries none. */
const fieldName = (field: Entry): string => stringOf(field['name']) ?? ''

/** The column lists of the indexes the engine makes on a table whatever it reads. */
export const engineIndexColumns = (table: DerivedIndexTable): readonly (readonly string[])[] => {
  const fields = entriesOf(table.fields)
  // The key as the DDL places it: a composite key's columns, else the
  // automatic `id` (a single-field key's `field` does not move it).
  const keyFields = compositeKeyColumns(table)
  const primary = keyFields.length > 0 ? keyFields : ['id']
  const uniqueFields = fields
    .filter((field) => field['unique'] === true && field['type'] !== 'geolocation')
    .map((field) => [fieldName(field)])
  const uniqueRules = entriesOf(table.unique)
    .filter((rule) => rule['where'] === undefined && Array.isArray(rule['fields']))
    .map((rule) => (rule['fields'] as readonly unknown[]).map(String))
  const foreignKeys = fields
    .filter(
      (field) =>
        (field['type'] === 'relationship' && isManyToOne(field)) ||
        (field['type'] === 'user' && field['allowMultiple'] !== true)
    )
    .map((field) => [fieldName(field)])
  const autonumbers = fields
    .filter((field) => field['type'] === 'autonumber')
    .map((field) => [fieldName(field)])
  return [primary, ...uniqueFields, ...uniqueRules, ...foreignKeys, ...autonumbers, ['deleted_at']]
}

/**
 * The suffix of the `idx_<table>_<field>…` index the engine makes for `field`,
 * as the index generators name it: `_fk` for a many-to-one relationship or a
 * single `user`, `_unique` for an autonumber, `_fulltext` for a rich text
 * searched in full; none for any other field.
 */
const structuralSuffixOf = (field: Entry): string | undefined => {
  const { type } = field
  if (type === 'relationship') return isManyToOne(field) ? '_fk' : undefined
  if (type === 'user') return field['allowMultiple'] === true ? undefined : '_fk'
  if (type === 'autonumber') return '_unique'
  return type === 'rich-text' && field['fullTextSearch'] === true ? '_fulltext' : undefined
}

/**
 * Whether `name` belongs to a family of indexes the engine makes on the
 * relation `relation` whatever the app reads: a live-rows unique index
 * (`<table>_<field>_key`), `idx_<table>_deleted_at`, a unique rule's
 * `uq_<table>_…`, and the `idx_<table>_<field>_fk`, `_unique` or `_fulltext`
 * index one of the table's current `fields` gives exactly. Any other
 * `idx_…` name is not the engine's, an earlier version's index on a field
 * whose name ends that way included. Lowercase on both sides.
 */
export const isStructuralIndexName = (
  name: string,
  relation: string,
  fields: readonly unknown[]
): boolean =>
  (name.startsWith(`${relation}_`) && name.endsWith('_key')) ||
  name === `idx_${relation}_deleted_at` ||
  name.startsWith(`uq_${relation}_`) ||
  entriesOf(fields).some((field) => {
    const suffix = structuralSuffixOf(field)
    return (
      suffix !== undefined &&
      name === `idx_${relation}_${String(field['name']).toLowerCase()}${suffix}`
    )
  })

/** Whether `columns` lead `index`: they are its first columns, in order. */
export const leads = (columns: readonly string[], index: readonly string[]): boolean =>
  columns.length <= index.length && columns.every((column, position) => index[position] === column)

// --- Naming -------------------------------------------------------------------

/** Eight hex characters of a 32-bit FNV-1a hash of `text`. */
const shortHash = (text: string): string =>
  [...text]
    .reduce(
      (hash, character) => Math.imul(hash ^ character.charCodeAt(0), 0x01_00_01_93) >>> 0,
      0x81_1c_9d_c5
    )
    .toString(16)
    .padStart(8, '0')

/**
 * The name of the derived index of `table` over `columns`: `sovrium_<table>_<columns>`,
 * table and columns sanitized as table names are; past 63 bytes, cut and ended
 * with eight hex characters of a hash of the full name.
 */
export const derivedIndexName = (table: string, columns: readonly string[]): string => {
  const full = [
    DERIVED_INDEX_PREFIX + sanitizeTableName(table),
    ...columns.map(sanitizeTableName),
  ].join('_')
  return full.length <= MAX_IDENTIFIER_BYTES ? full : hashedName(full, full)
}

/** `name` cut to leave room for `_` and eight hex characters of a hash of `key`. */
const hashedName = (name: string, key: string): string =>
  `${name.slice(0, MAX_IDENTIFIER_BYTES - 9)}_${shortHash(key)}`

/** What identifies one derived index whatever its name: its table and its columns. */
const indexKey = (table: string, columns: readonly string[]): string =>
  [table, ...columns].join('\u0000')

/** The names already given, each with the {@link indexKey} of the index holding it. */
type ClaimedNames = ReadonlyMap<string, string>

/**
 * `indexes` of `table`, each under a name no other index holds. The name joins
 * the table and its columns with `_`, so it reads a column `a_b` and the
 * columns `a`, `b` alike, and a table `a_b` read on `c` like a table `a` read
 * on `b_c`. An index name is unique across the schema on both engines, and a
 * `CREATE INDEX IF NOT EXISTS` under a name another index holds builds nothing
 * without a word, so a later index whose name is already held for other
 * columns, or another table, is cut and ended with a hash of its table and
 * columns instead.
 */
const claimNames = (
  table: string,
  indexes: readonly DerivedIndex[],
  claimed: ClaimedNames
): { readonly indexes: readonly DerivedIndex[]; readonly claimed: ClaimedNames } =>
  indexes.reduce<{ readonly indexes: readonly DerivedIndex[]; readonly claimed: ClaimedNames }>(
    (state, index) => {
      const key = indexKey(table, index.columns)
      const holder = state.claimed.get(index.name)
      const name = holder === undefined || holder === key ? index.name : hashedName(index.name, key)
      return {
        indexes: [...state.indexes, { ...index, name }],
        claimed: new Map([...state.claimed, [name, key]]),
      }
    },
    { indexes: [], claimed }
  )

// --- Derivation ---------------------------------------------------------------

/** A candidate index: its columns, the reads it serves, the first read's position. */
interface Candidate {
  readonly columns: readonly string[]
  readonly reads: readonly string[]
  readonly first: number
}

const sameColumns = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && leads(left, right)

/** Identical column lists merged, in the order of their first read. */
const mergeIdentical = (
  lists: readonly { readonly columns: readonly string[]; readonly label: string }[]
): readonly Candidate[] =>
  lists.reduce<readonly Candidate[]>((merged, { columns, label }, position) => {
    const found = merged.findIndex((candidate) => sameColumns(candidate.columns, columns))
    if (found === -1) return [...merged, { columns, reads: [label], first: position }]
    return merged.map((candidate, index) =>
      index === found ? { ...candidate, reads: [...candidate.reads, label] } : candidate
    )
  }, [])

/** Each candidate a longer one already serves folded into the first such, its reads added. */
const foldPrefixes = (candidates: readonly Candidate[]): readonly Candidate[] => {
  const isLonger = (candidate: Candidate, other: Candidate): boolean =>
    other.columns.length > candidate.columns.length && leads(candidate.columns, other.columns)
  const kept = candidates.filter(
    (candidate) => !candidates.some((other) => isLonger(candidate, other))
  )
  const serving = (candidate: Candidate): Candidate | undefined =>
    kept.find((other) => isLonger(candidate, other))
  return kept.map((candidate) => ({
    ...candidate,
    reads: [
      ...candidate.reads,
      ...candidates.filter((other) => serving(other) === candidate).flatMap((other) => other.reads),
    ],
  }))
}

/**
 * The indexes `table` wants for `reads`: each read's columns (equalities as
 * written, then the group field, then the first sort, else the first range;
 * an ineligible column ends the list; at most three), reads an engine-made
 * index or another read's columns already lead served without one, identical
 * lists merged, then at most {@link MAX_DERIVED_INDEXES} kept by reads served,
 * ties by first declaration. The rest is `overflow`.
 */
export const deriveTableIndexes = (
  table: DerivedIndexTable,
  reads: readonly TableRead[]
): DerivedIndexes => {
  const { wanted, overflow } = deriveClaiming(table, reads, new Map())
  return { wanted, overflow }
}

/** {@link deriveTableIndexes}, naming each index past the names `claimed` already holds. */
const deriveClaiming = (
  table: DerivedIndexTable,
  reads: readonly TableRead[],
  claimed: ClaimedNames
): DerivedIndexes & { readonly claimed: ClaimedNames } => {
  const fields = new Map(
    entriesOf(table.fields).flatMap((field) => {
      const name = stringOf(field['name'])
      return name === undefined ? [] : [[name, field] as const]
    })
  )
  const eligible = (name: string): boolean => {
    const field = fields.get(name)
    if (field !== undefined) return isEligibleField(field)
    return INTRINSIC_COLUMNS.has(name) && (name !== 'id' || hasIdColumn(table))
  }
  const engineMade = engineIndexColumns(table)
  const lists = reads
    .map((read) => ({ columns: readColumns(read, eligible), label: read.label }))
    .filter(
      ({ columns }) => columns.length > 0 && !engineMade.some((index) => leads(columns, index))
    )
  const ranked = foldPrefixes(mergeIdentical(lists)).toSorted(
    (left, right) => right.reads.length - left.reads.length || left.first - right.first
  )
  const named = claimNames(
    table.name,
    ranked.map((candidate): DerivedIndex => ({
      name: derivedIndexName(table.name, candidate.columns),
      columns: candidate.columns,
      reads: candidate.reads,
    })),
    claimed
  )
  return {
    wanted: named.indexes.slice(0, MAX_DERIVED_INDEXES),
    overflow: named.indexes.slice(MAX_DERIVED_INDEXES),
    claimed: named.claimed,
  }
}

/** What a table's name is claimed for: a value no {@link indexKey} can equal. */
const TABLE_CLAIM = '\u0001table'

/**
 * The relation names the tables of `app` the engine stores take in the
 * database, sanitized as it stores them: each table's own name, and the
 * `<name>_base` that holds its rows when the table is drawn through a view. An
 * index and a table share one namespace on both engines (a SQLite database, a
 * PostgreSQL schema), and an app may name a table `sovrium_…`. A table whose
 * rows live in an outside database (`source`) takes no name here.
 */
export const storedRelationNames = (app: ReadsApp): ReadonlySet<string> =>
  new Set(
    entriesOf(app.tables).flatMap((entry) => {
      const name = stringOf(entry['name'])
      if (name === undefined || entry['source'] !== undefined) return []
      const stored = sanitizeTableName(name)
      return [stored, `${stored}_base`]
    })
  )

/**
 * Of `indexNames`, the derived ones (`sovrium_…`) whose name a table of `app`
 * now takes: an earlier start built them before the table was declared. They
 * are dropped before the tables are migrated, and the derivation builds them
 * again under a name of their own.
 */
export const derivedIndexesHoldingTableNames = (
  indexNames: readonly string[],
  app: ReadsApp
): readonly string[] => {
  const taken = storedRelationNames(app)
  return indexNames.filter((name) => name.startsWith(DERIVED_INDEX_PREFIX) && taken.has(name))
}

/** One table of the app with its derivation. */
type AppTableIndexes = DerivedIndexes & { readonly table: DerivedIndexTable }

/**
 * The derived indexes of every table of `app` the engine stores, by table
 * name: the reads {@link collectTableReads} finds, through
 * {@link deriveTableIndexes}, every name held by one index of the whole app,
 * and none a table of the app takes ({@link storedRelationNames}): such a
 * name is cut and ended with a hash. A table whose rows live in an outside
 * database (`source`) gets none: the engine builds nothing there.
 */
export const deriveAppIndexes = (app: ReadsApp): ReadonlyMap<string, AppTableIndexes> => {
  const reads = collectTableReads(app)
  return new Map(
    entriesOf(app.tables).reduce<{
      readonly tables: readonly (readonly [string, AppTableIndexes])[]
      readonly claimed: ClaimedNames
    }>(
      (state, entry) => {
        const name = stringOf(entry['name'])
        if (name === undefined || entry['source'] !== undefined) return state
        const table: DerivedIndexTable = {
          name,
          fields: Array.isArray(entry['fields']) ? entry['fields'] : [],
          primaryKey: entry['primaryKey'],
          unique: Array.isArray(entry['unique']) ? entry['unique'] : undefined,
        }
        const { wanted, overflow, claimed } = deriveClaiming(
          table,
          reads.get(name) ?? [],
          state.claimed
        )
        return { tables: [...state.tables, [name, { table, wanted, overflow }]], claimed }
      },
      {
        tables: [],
        claimed: new Map([...storedRelationNames(app)].map((name) => [name, TABLE_CLAIM])),
      }
    ).tables
  )
}
