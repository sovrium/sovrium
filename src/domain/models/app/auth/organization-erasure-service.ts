/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { legalKeepPlanOf, type LegalKeepPlan } from '../tables/legal-keep-service'
import { belongsToOrganizations, type OrganizationsAppLike } from './organizations-service'

/**
 * How the records of one customer organisation are deleted for good, read from
 * the app's own tables: in which order, so that no link still points at a
 * record that goes, which links are emptied first, and which tables the law
 * keeps. Pure.
 */

interface FieldLike {
  readonly name: string
  readonly type: string
  readonly required?: unknown
  readonly relatedTable?: unknown
  readonly relatedField?: unknown
  readonly relationType?: unknown
}

interface TableLike {
  readonly id?: number | string
  readonly name: string
  readonly fields: ReadonlyArray<FieldLike>
  readonly source?: unknown
  readonly foreignKeys?: ReadonlyArray<{
    readonly fields: ReadonlyArray<string>
    readonly referencedTable: string
    readonly referencedFields: ReadonlyArray<string>
  }>
  readonly primaryKey?: { readonly fields?: ReadonlyArray<string> }
  readonly legalKeep?: { readonly years: number; readonly field?: string }
}

interface AppLike extends OrganizationsAppLike {
  readonly tables?: ReadonlyArray<TableLike>
}

/** One table whose records go with their organisation. */
export interface ErasedTable {
  readonly name: string
  /** Every name the engine files something of its records under. */
  readonly knownAs: readonly string[]
  /** The links emptied before any record goes: the record they name goes first, or is another of them. */
  readonly emptied: readonly string[]
  /** Set on a table whose records are kept for a while instead. */
  readonly keep?: LegalKeepPlan
}

interface Link {
  readonly from: string
  readonly to: string
  /** The column holding it; absent for a key made of several fields, which nothing empties. */
  readonly column?: string
}

const REVERSE_LINKS: ReadonlySet<unknown> = new Set(['one-to-many', 'many-to-many'])

const linksOf = (table: TableLike): readonly (Link & { readonly optional: boolean })[] => [
  ...table.fields.flatMap((field) =>
    field.type === 'relationship' &&
    typeof field.relatedTable === 'string' &&
    !REVERSE_LINKS.has(field.relationType)
      ? [
          {
            from: table.name,
            to: field.relatedTable,
            column: field.name,
            optional: field.required !== true,
          },
        ]
      : []
  ),
  ...(table.foreignKeys ?? []).map((key) => ({
    from: table.name,
    to: key.referencedTable,
    optional: false,
  })),
]

type KnownLink = ReturnType<typeof linksOf>[number]

/**
 * The tables, each before the ones it links to. When a circle of links leaves
 * none first, the optional links of what remains are given up: they are the
 * ones to empty.
 */
const inDeletionOrder = (
  names: readonly string[],
  links: readonly KnownLink[]
): { readonly order: readonly string[]; readonly given: readonly KnownLink[] } => {
  if (names.length === 0) return { order: [], given: [] }
  const between = links.filter(({ from, to }) => names.includes(from) && names.includes(to))
  const next = names.find((name) => !between.some(({ to }) => to === name))
  if (next !== undefined) {
    const rest = inDeletionOrder(
      names.filter((name) => name !== next),
      between
    )
    return { order: [next, ...rest.order], given: rest.given }
  }
  const given = between.filter(({ optional }) => optional)
  if (given.length === 0) return { order: names, given: [] }
  const rest = inDeletionOrder(
    names,
    between.filter(({ optional }) => !optional)
  )
  return { order: rest.order, given: [...given, ...rest.given] }
}

/** The tables whose records each belong to one organisation, less those living in an outside database. */
const tenantTablesOf = (app: AppLike): readonly TableLike[] =>
  (app.tables ?? []).filter(
    (table) => table.source === undefined && belongsToOrganizations(app, table.name)
  )

/** The table `name` as its records are deleted, less the links of `emptied` it holds. */
const erasedTableOf = (
  tables: readonly TableLike[],
  name: string,
  emptied: readonly Link[]
): ErasedTable => {
  const table = tables.find((candidate) => candidate.name === name)
  const keep = legalKeepPlanOf(table)
  return {
    name,
    knownAs: [
      ...new Set([
        name,
        sanitizeTableName(name),
        ...(table?.id === undefined ? [] : [String(table.id)]),
      ]),
    ],
    emptied: [
      ...new Set(
        emptied.flatMap(({ from, column }) =>
          from === name && column !== undefined ? [column] : []
        )
      ),
    ],
    ...(keep === undefined ? {} : { keep }),
  }
}

/**
 * The tables an organisation's records are deleted from, in order: the kept
 * ones first, whose links to what goes are emptied, then the others, each
 * before the ones it links to.
 */
export const organizationErasurePlan = (app: AppLike): readonly ErasedTable[] => {
  const tables = tenantTablesOf(app)
  const kept = new Set(tables.filter((table) => table.legalKeep !== undefined).map((t) => t.name))
  const names = tables.map(({ name }) => name)
  const links = tables.flatMap(linksOf).filter(({ to }) => names.includes(to))
  const going = names.filter((name) => !kept.has(name))
  const { order, given } = inDeletionOrder(
    going,
    links.filter(({ from, to }) => from !== to)
  )
  const { order: keptOrder } = inDeletionOrder(
    [...kept],
    links.filter(({ from, to }) => from !== to)
  )
  const emptied = [
    ...given,
    ...links.filter(({ from, to, optional }) => from === to && optional && !kept.has(from)),
    ...links.filter(({ from, to }) => kept.has(from) && !kept.has(to)),
  ]
  return [...keptOrder, ...order].map((name) => erasedTableOf(tables, name, emptied))
}

/**
 * The tables among which records are deleted for good, whoever they belong to:
 * each before the ones it links to, with the links to empty first when a
 * circle of them leaves none first. No table is kept for the law: the caller
 * says which records go.
 */
export const recordDeletionPlan = (tables: readonly TableLike[]): readonly ErasedTable[] => {
  const names = tables.map(({ name }) => name)
  const links = tables.flatMap(linksOf).filter(({ to }) => names.includes(to))
  const { order, given } = inDeletionOrder(
    names,
    links.filter(({ from, to }) => from !== to)
  )
  const own = links.filter(({ from, to, optional }) => from === to && optional)
  return order.map((name) => {
    const { keep: _keep, ...table } = erasedTableOf(tables, name, [...given, ...own])
    return table
  })
}

/** One way a record of a table names a record of another, as its columns hold it. */
export interface StoredLink {
  readonly from: string
  readonly to: string
  /** Each column holding a part of it, and the column of the other record it repeats. */
  readonly columns: readonly { readonly held: string; readonly names: string }[]
  /** The columns emptied to let go of it: none when its table requires it. */
  readonly emptied: readonly string[]
}

/** The fields a record of `table` may hold empty. */
const optionalFieldsOf = (table: TableLike): ReadonlySet<string> => {
  const keyed = new Set(table.primaryKey?.fields)
  return new Set(
    table.fields
      .filter(({ name, required }) => required !== true && !keyed.has(name))
      .map(({ name }) => name)
  )
}

/** Every link a record of one of `tables` holds to a record of another of them. */
export const storedLinksAmong = (tables: ReadonlyArray<TableLike>): readonly StoredLink[] => {
  const names = new Set(tables.map(({ name }) => name))
  return tables.flatMap((table) => {
    const optional = optionalFieldsOf(table)
    const linkOf = (to: string, columns: StoredLink['columns']): readonly StoredLink[] =>
      names.has(to)
        ? [
            {
              ...{ from: table.name, to, columns },
              emptied: columns.map(({ held }) => held).filter((held) => optional.has(held)),
            },
          ]
        : []
    return [
      ...linksOf(table).flatMap(({ to, column }) => {
        if (column === undefined) return []
        const by = table.fields.find(({ name }) => name === column)?.relatedField
        return linkOf(to, [{ held: column, names: typeof by === 'string' ? by : 'id' }])
      }),
      ...(table.foreignKeys ?? []).flatMap((key) =>
        linkOf(
          key.referencedTable,
          key.fields.map((held, index) => ({ held, names: key.referencedFields[index] ?? 'id' }))
        )
      ),
    ]
  })
}

/**
 * Every link between two customer tables. A record may still name one of
 * another organisation through them when it was stored before the app told the
 * organisations apart: the erasure of that other one empties the link, or stops
 * at it when its table requires it, and never takes the record along.
 */
export const storedLinksBetween = (app: AppLike): readonly StoredLink[] =>
  storedLinksAmong(tenantTablesOf(app))

/** The records of other organisations a required link holds to those of one to erase. */
export interface RequiredLinkHeld {
  readonly table: string
  /** The fields holding the link. */
  readonly fields: readonly string[]
  readonly records: number
}

/** Each table holding such links, by its fields, and how many of its records do. */
export const heldLinksNamed = (held: readonly RequiredLinkHeld[]): string =>
  held
    .map(
      ({ table, fields, records }) =>
        `${records} ${records === 1 ? 'record' : 'records'} of ${table} (${fields.join(', ')})`
    )
    .join('; ')

/** What an erasure answers when required links stop it: each table, how many records, and what to do. */
export const requiredLinksSentence = (held: readonly RequiredLinkHeld[]): string =>
  `records of other organisations must link to its own: ${heldLinksNamed(held)}. Link them to a record of their own organisation, then erase it again`

/** Why the files of an organisation cannot be read or deleted from here: the stores, and what to do. */
export const storesOutOfReachSentence = (stores: readonly string[]): string =>
  `its files are kept in ${stores.join(', ')}, which these storage settings do not reach. Use the storage settings those files were stored with`

/** What an erasure answers when a store kept some of the files, or a server is still storing or replacing them. */
export const filesLeftSentence = (files: number): string =>
  `${String(files)} ${files === 1 ? 'file' : 'files'} ${files === 1 ? 'is' : 'are'} left: the storage did not delete ${files === 1 ? 'it' : 'them'}, or a server is still storing or replacing ${files === 1 ? 'it' : 'them'}. Its records are gone and the organisation stays closed: erase it again later to finish`

/** The links a kept record is held by: another kept record names it, so it waits for that one. */
export const keptLinksTo = (
  app: AppLike,
  tableName: string
): readonly { readonly table: string; readonly column: string }[] =>
  tenantTablesOf(app)
    .filter((table) => table.legalKeep !== undefined)
    .flatMap(linksOf)
    .flatMap(({ from, to, column }) =>
      to === tableName && column !== undefined ? [{ table: from, column }] : []
    )
