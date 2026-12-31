/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which lookups a list query must evaluate as EMPTY for its reader.
 *
 * The value of a lookup is left out of what a reader receives when the linked
 * record is one they may not read. A filter, a sort or an aggregate naming the
 * lookup runs in the database, on the value itself — so it would still steer
 * on it: a `contains` guess confirmed one letter at a time, a hidden row
 * sorted among the named ones, a `max` counting a hidden number. Each lookup
 * the query names, through a related table with a row-level read rule this
 * reader is subject to, is handed to the repository with that rule projected
 * for the reader; the repository evaluates it as empty where the rule fails.
 * A lookup into a related table or field the reader may not read at all is
 * handed over with no rule (`readable: undefined`), which the repository
 * evaluates as empty on every row. A lookup of a lookup a row rule can hide
 * further along is handed over with every record it reads through, each hop
 * with its table's rule projected for the reader: the value is kept on a row
 * whose every hop she may read, and empty on the others. One that copies a
 * list (a many-to-many or reverse link after its key columns) is recomputed
 * through every hop from the listed records she may read, so it keeps her
 * readable names and never a hidden one. Any other chain (a copied formula, a
 * second list, a chain past the depth cap) is empty on every row, and so is a
 * formula over any chained lookup.
 */

import { Effect } from 'effect'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  chainedLookupLinksOf,
  lookupChainOf,
  lookupLinksOf,
  lookupListChainOf,
  relatedValuesRefusedTo,
  withFormulasOver,
  type LookupLink,
} from '@/domain/models/app/tables/lookup-link-service'
import {
  ruledRelatedTablesIn,
  withRelatedTextRules,
} from '@/domain/models/app/tables/related-text-filter-service'
import { projectWhenToFilter } from '@/domain/models/app/tables/row-level-evaluator-service'
import {
  countsNarrowedFor,
  narrowsReader,
} from '@/domain/models/app/tables/row-read-admission-service'
import { deriveFieldLinkTableName } from '@/domain/models/app/tables/table-derived-name-validation'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { withDefaultLanguageConditions } from '@/domain/models/app/tables/translatable-query-service'
import { narrowLinkedRecordIds, relatedReaderOf, type LinkReader } from './linked-row-visibility'
import { loadCurrentUserContext, rowRuleScopeOf } from './permissions/row-level-enforcement'
import { linkFiltersAsOfRead as filtersNow } from './relational-filter-clock'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  LookupReadList,
  LookupReadMask,
  QueryFilter,
  QueryFilterNode,
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'

/** What a list query names: its filter, its sort, its aggregates and its groups. */
export interface NamedByQuery {
  readonly filter?: unknown
  readonly sort?: string
  readonly aggregate?: Readonly<Record<string, unknown>>
  /**
   * The `groupBy` levels: a group's NAME is the lookup's value, so a level
   * naming a lookup reads it as masked, like a filter or a sort does.
   */
  readonly groupBy?: string
}

/** Every `field` a filter tree names. */
const filterFields = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap(filterFields)
  if (node === null || typeof node !== 'object') return []
  const { field } = node as { readonly field?: unknown }
  const own = typeof field === 'string' ? [field] : []
  return [...own, ...Object.values(node).flatMap(filterFields)]
}

/** Every field name the query steers on. */
const namedFields = (query: NamedByQuery): ReadonlySet<string> =>
  new Set([
    ...filterFields(query.filter),
    ...(query.sort ?? '').split(',').map((part) => part.split(':')[0]?.trim() ?? ''),
    ...(query.groupBy ?? '').split(',').map((level) => level.trim()),
    ...Object.values(query.aggregate ?? {}).flatMap((value) =>
      Array.isArray(value) ? value.map(String) : []
    ),
  ])

/** The link table `link`, a many-to-many field of `sourceTable`, stores its links in. */
const linkTableOf = (app: App, sourceTable: string, link: LookupLink): string =>
  deriveFieldLinkTableName(
    { name: sourceTable, fields: findTableByName(app.tables, sourceTable)?.fields ?? [] },
    { name: link.relationship, relatedTable: link.relatedTable.name }
  )

/** Where a mask finds a row's linked records: its key column, a junction, or a back link. */
const maskLinkOf = (app: App, tableName: string, link: LookupLink): LookupReadMask['link'] => {
  const filters = link.filters === undefined ? {} : { filters: link.filters as QueryFilterNode }
  if (link.manyToMany)
    return { kind: 'junction', linkTable: linkTableOf(app, tableName, link), ...filters }
  if (link.road === 'reverse') return { kind: 'reverse', column: link.relationship, ...filters }
  return { kind: 'column', column: link.relationship }
}

/**
 * The always-empty mask of a field reading a related table or field the reader
 * may not read — a lookup, a rollup, a count, or a formula over one. With no
 * rule (`readable: undefined`) the repository reads it as empty on every row
 * and never reads its link, so the column names itself throughout.
 */
/** The field a mask reads as empty. */
const maskField = (mask: LookupReadMask): string => mask.lookup

const refusedMask = (field: string): LookupReadMask => ({
  lookup: field,
  relatedTable: field,
  relatedField: field,
  readable: undefined,
  link: { kind: 'column', column: field },
})

/**
 * The lookups of a lookup a row rule or the reader's list admission (a grant)
 * can hide further along, less the refused ones: a rule projected on their own link would not reach the record two
 * tables away, so each is judged hop by hop ({@link chainMaskOf}).
 */
const chainedLookupsOf = (
  app: App,
  tableName: string,
  refused: ReadonlySet<string>,
  reader: LinkReader
): ReadonlySet<string> =>
  new Set(
    chainedLookupLinksOf(app, tableName, narrowsReader(app, relatedReaderOf(reader)))
      .map((link) => link.lookup)
      .filter((field) => !refused.has(field))
  )

/** What judging a reader's lookups needs. */
type MaskRequirements = DataSourceRepository | AuthRepository | OrganizationBoundary

/**
 * `table`'s row-level read rule projected for `reader`; `undefined` when it
 * carries none. A rule no value can answer is one no record passes, never none.
 */
export const projectedRuleOf = (
  app: App,
  table: Table,
  reader: LinkReader
): Effect.Effect<QueryFilterNode | undefined, never, MaskRequirements> =>
  Effect.gen(function* () {
    const rlp = table.rowLevelPermissions
    const when = rlp?.read?.when
    if (when === undefined) return undefined
    const ctx = yield* loadCurrentUserContext(
      {
        userId: reader.session.userId,
        role: reader.role,
        isUnrestricted: isAdminEquivalent(reader.role, app),
      },
      rlp,
      rowRuleScopeOf(table, app)
    )
    return projectWhenToFilter(when, ctx) ?? { or: [] }
  }).pipe(Effect.withSpan('tables.projected-lookup-rule'))

/** A lookup's mask with its related table's read rule projected for `reader`. */
const ruledMaskOf = (
  app: App,
  tableName: string,
  link: LookupLink,
  reader: LinkReader
): Effect.Effect<LookupReadMask, never, MaskRequirements> =>
  Effect.all([projectedRuleOf(app, link.relatedTable, reader), filtersNow(link, app.tables)]).pipe(
    Effect.map(([readable, filters]): LookupReadMask => ({
      lookup: link.lookup,
      relatedTable: link.relatedTable.name,
      relatedField: link.relatedField,
      readable,
      link: maskLinkOf(app, tableName, { ...link, filters }),
    })),
    Effect.withSpan('tables.ruled-lookup-mask')
  )

/**
 * The list a chain copies at its end, with the listed table's rule projected
 * for `reader`; `sourceTable` is the table holding the link — the last hop's.
 */
const listOf = (
  app: App,
  list: LookupLink,
  sourceTable: string,
  reader: LinkReader
): Effect.Effect<LookupReadList, never, MaskRequirements> =>
  Effect.all([projectedRuleOf(app, list.relatedTable, reader), filtersNow(list, app.tables)]).pipe(
    Effect.map(([readable, filters]): LookupReadList => ({
      sourceTable,
      relatedTable: list.relatedTable.name,
      relatedField: list.relatedField,
      readable,
      ...(list.road === 'reverse'
        ? { kind: 'reverse', column: list.relationship }
        : { kind: 'junction', linkTable: linkTableOf(app, sourceTable, list) }),
      ...(filters === undefined ? {} : { filters }),
    }))
  )

/** A chain a list query judges: its key-column hops, and the list it copies at the end. */
interface JudgedChain {
  readonly hops: readonly LookupLink[]
  readonly list?: LookupLink
}

/**
 * The chain `field` of `tableName` is judged by: one record per hop, else a
 * list after its key columns; `undefined` when neither shape fits.
 */
const judgedChainOf = (app: App, tableName: string, field: string): JudgedChain | undefined => {
  const hops = lookupChainOf(app, tableName, field)
  return hops === undefined ? lookupListChainOf(app, tableName, field) : { hops }
}

/**
 * The mask of a lookup of a lookup: every record it reads through, each with
 * its table's rule projected for `reader`, so the value is kept on the rows
 * whose every hop she may read and evaluated as empty on the others — or,
 * when it copies a list, recomputed from the listed records she may read.
 */
const chainMaskOf = (
  app: App,
  { hops, list }: JudgedChain,
  reader: LinkReader
): Effect.Effect<LookupReadMask, never, MaskRequirements> =>
  Effect.gen(function* () {
    const last = hops.at(-1)
    return list === undefined || last === undefined
      ? undefined
      : yield* listOf(app, list, last.relatedTable.name, reader)
  }).pipe(
    Effect.flatMap((terminal) => chainHopsMaskOf(app, hops, reader, terminal)),
    Effect.withSpan('tables.chained-lookup-mask')
  )

/** The `chain` mask over `hops`, each with its table's rule projected for `reader`. */
const chainHopsMaskOf = (
  app: App,
  hops: readonly LookupLink[],
  reader: LinkReader,
  list: LookupReadList | undefined
): Effect.Effect<LookupReadMask, never, MaskRequirements> =>
  Effect.forEach(hops, (hop) =>
    projectedRuleOf(app, hop.relatedTable, reader).pipe(
      Effect.map((readable) => ({
        column: hop.relationship,
        relatedTable: hop.relatedTable.name,
        readable,
      }))
    )
  ).pipe(
    Effect.map((chain): LookupReadMask => {
      const [first] = hops as readonly [LookupLink, ...LookupLink[]]
      return {
        lookup: first.lookup,
        relatedTable: first.relatedTable.name,
        relatedField: first.relatedField,
        readable: undefined,
        link: { kind: 'chain', hops: chain, ...(list === undefined ? {} : { list }) },
      }
    }),
    Effect.withSpan('tables.chained-lookup-hops-mask')
  )

/**
 * The fields of `tableName` the query names that `reader` may not always
 * read: those reading a related table or field refused to them (lookups,
 * rollups, counts and formulas over them) and every formula over a lookup a
 * row-level rule may hide from them, masked as empty on every row, and
 * the lookups whose linked record they may not always read, each
 * with the related table's read rule projected for this reader. Empty for a
 * reader-less call or a query that names no such lookup.
 */
export const lookupReadMasks = (
  app: App,
  tableName: string,
  reader: LinkReader | undefined,
  query: NamedByQuery
): Effect.Effect<readonly LookupReadMask[], never, MaskRequirements> =>
  Effect.gen(function* () {
    if (reader === undefined) return []
    const named = namedFields(query)
    const refused = relatedValuesRefusedTo(app, tableName, relatedReaderOf(reader))
    const refusedMasks = [...refused].filter((field) => named.has(field)).map(refusedMask)
    if (isAdminEquivalent(reader.role, app)) return refusedMasks
    const chained = chainedLookupsOf(app, tableName, refused, reader)
    const ruledLinks = lookupLinksOf(app, tableName).filter(
      (link) =>
        !refused.has(link.lookup) &&
        !chained.has(link.lookup) &&
        (link.manyToMany || link.road === 'column' || link.road === 'reverse') &&
        link.relatedTable.rowLevelPermissions?.read?.when !== undefined
    )
    // A formula over a lookup a row rule may hide is masked as empty on every
    // row: the rule's projection reads the lookup's link, not the formula's.
    const ruledLookups = new Set(ruledLinks.map((link) => link.lookup))
    // A lookup of a lookup judged hop by hop is narrowed per row, and one
    // copying a list is recomputed from the listed records she may read; any
    // other chain stays empty on every row.
    const chains = [...chained]
      .filter((field) => named.has(field))
      .flatMap((field) => {
        const chain = judgedChainOf(app, tableName, field)
        return chain === undefined ? [] : [[field, chain] as const]
      })
    const judged = new Set(chains.map(([field]) => field))
    const isMaskedElsewhere = (field: string) =>
      ruledLookups.has(field) || judged.has(field) || refused.has(field)
    const formulas = withFormulasOver(app, tableName, new Set([...ruledLookups, ...chained]))
    const formulaMasks = [...formulas]
      .filter((field) => named.has(field) && !isMaskedElsewhere(field))
      .map(refusedMask)
    const links = ruledLinks.filter((link) => named.has(link.lookup))
    const ruledMasks = yield* Effect.forEach(links, (link) =>
      ruledMaskOf(app, tableName, link, reader)
    )
    const chainedMasks = yield* Effect.forEach(chains, ([, chain]) =>
      chainMaskOf(app, chain, reader)
    )
    // A count narrowed to the rows her list admits is read as empty wherever
    // the query names it, and so is every formula over one.
    const masked = new Set([...refused, ...ruledLookups, ...judged, ...formulaMasks.map(maskField)])
    const countMasks = [...countsNarrowedFor(app, tableName, relatedReaderOf(reader))]
      .filter((field) => named.has(field) && !masked.has(field))
      .map(refusedMask)
    return [...refusedMasks, ...formulaMasks, ...ruledMasks, ...chainedMasks, ...countMasks]
  }).pipe(Effect.withSpan('tables.lookup-read-masks', { attributes: { 'table.name': tableName } }))

/**
 * `filter` with each link-name condition under its related table's row rule
 * carrying that rule, projected for `reader` ({@link projectedRuleOf}) — one
 * projection per related table — so a name matches only the linked rows the
 * reader may read (`related-text-filter-service.ts`).
 */
const withRuledRelatedText = (
  query: { readonly app: App; readonly filter?: QueryFilter | undefined },
  reader: LinkReader
): Effect.Effect<QueryFilter | undefined, never, MaskRequirements> =>
  Effect.gen(function* () {
    const { app, filter } = query
    const names = ruledRelatedTablesIn(filter)
    if (filter === undefined || names.length === 0) return filter
    const tables = (app.tables ?? []).filter((table) => names.includes(table.name))
    const rules = yield* Effect.forEach(tables, (table) =>
      projectedRuleOf(app, table, reader).pipe(Effect.map((rule) => [table.name, rule] as const))
    )
    return withRelatedTextRules(filter, new Map(rules))
  }).pipe(Effect.withSpan('tables.ruled-related-text'))

/**
 * `filter` with every condition read through a link judged for `reader` as her
 * read of those links is: a link-name condition matches only the linked rows
 * she may read ({@link withRuledRelatedText}), and a linked-record id
 * condition compares only the ids of those rows ({@link narrowLinkedRecordIds}).
 */
export const withReaderLinkConditions = (
  query: { readonly app: App; readonly filter?: QueryFilter | undefined },
  reader: LinkReader
): Effect.Effect<QueryFilter | undefined, TableReadError, TableRepository | MaskRequirements> =>
  withRuledRelatedText(query, reader).pipe(
    Effect.flatMap((filter) => narrowLinkedRecordIds(query.app, filter, reader)),
    Effect.withSpan('tables.reader-link-conditions')
  )

/**
 * `query` with each condition on a translatable field compared against the
 * field's default-language value — the caller's, a saved view's and every
 * other condition merged into the list (`translatable-query-service.ts`).
 */
export const translatedFilter = <
  Q extends { readonly app: App; readonly tableName: string; readonly filter?: QueryFilter },
>(
  query: Q
): Q =>
  query.filter === undefined
    ? query
    : { ...query, filter: withDefaultLanguageConditions(query.filter, query) }
