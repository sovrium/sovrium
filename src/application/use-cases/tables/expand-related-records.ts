/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The related records a read embeds under `_expanded` (`?expand=`).
 *
 * Each relationship named in `expand` is resolved to the records it links, read for the SAME caller
 * through the related table's own list read ({@link createListRecordsProgram}), so its table grant,
 * its field grants, its lookup masks and its attachment URLs all apply exactly as on a direct read
 * of that table. Asked locally: whether a named field is a relationship the caller may read,
 * whether its related table admits her at all, and, for EVERY id that will be embedded, to-one and
 * to-many alike, whether that table's row rule lets her read the row, through the verdict every
 * link to it gets (`readableKeys`). Which rows are embedded rests on nothing the caller hands in.
 * Where a list is cut does: the allowance below is spent on the ids handed in, before they are
 * judged, so the to-many link lists of `records` must be the ones the reader sees, narrowed by each
 * related table's row rule, as the list and single-record reads hand them. A caller that hands in
 * wider lists never shows a hidden row; it only cuts lists sooner.
 *
 * The cost does not grow with the page: the related rows are judged and read with one statement
 * each per related table, the union of every record's links to it, never one read per record. That
 * union is bounded: each to-many list embeds at most {@link MAX_EMBEDDED_PER_FIELD} records, and
 * one related table at most {@link MAX_EMBEDDED_PER_TABLE} through links to many, allotted in page
 * order, so a list past the allowance is cut while `fields` keeps every id.
 *
 * The function takes plain records and answers plain data, so any read surface can call it: the
 * records list, the single-record read, and later the GraphQL read.
 */

import { Effect } from 'effect'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import {
  mayReadRelatedTable,
  toManyLinksRefusedTo,
} from '@/domain/models/app/tables/related-field-read-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { readableKeys, relatedReaderOf } from './linked-row-visibility'
import { createListRecordsProgram } from './list-records-program'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { AiComputeProjectionServices } from '@/application/use-cases/ai/status-projection'
import type { App } from '@/domain/models/app'

/** At most this many records are embedded for one to-many field of one record. */
export const MAX_EMBEDDED_PER_FIELD = 100

/**
 * At most this many records of one related table are embedded into one read through links to many.
 * A link to one record is never counted nor cut. With at most one to-one id per record and name,
 * one related read then binds at most this many ids plus 1,000. That rests on a read carrying
 * `expand` holding at most 100 records (the page cap) and 10 names; a caller passing more records
 * must count to-one ids against a ceiling too.
 */
export const MAX_EMBEDDED_PER_TABLE = 1000

/** At most this many distinct names one `expand` may carry; the route refuses more. */
export const MAX_EXPAND_NAMES = 10

/** One embedded record: its id, its fields, its authorship and its timestamps, no `_` block. */
export type EmbeddedRecord = Readonly<Record<string, unknown>>

/** The `_expanded` block of one record, keyed by field name. */
export type ExpandedRecords = Readonly<
  Record<string, EmbeddedRecord | null | readonly EmbeddedRecord[]>
>

/** Who reads, and in which shape the embedded records are served. */
export interface ExpandReader {
  readonly session: Readonly<UserSession>
  readonly userRole: string
  readonly userGroups?: readonly string[] | undefined
  readonly format?: 'display' | undefined
  readonly timezone?: string | undefined
  readonly language?: string | undefined
  readonly origin?: string | undefined
}

/** A record as the parent read answered it: its id and the fields the caller reads. */
export interface ExpandSource {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

export interface ExpandRequest {
  readonly app: App
  readonly tableName: string
  /**
   * The records as the parent read answered this reader. Their to-many link lists must already be
   * narrowed to the rows she may read, as the records program narrows them: the allowance is
   * counted on these ids.
   */
  readonly records: readonly ExpandSource[]
  /** The relationship field names the read asked to embed. */
  readonly expand: readonly string[]
  readonly reader: ExpandReader
  /** The parent read's field selection: a relationship it leaves out is re-read for its keys. */
  readonly fields?: string | undefined
  /**
   * The parent read's trash switch. The keys of a trashed parent are re-read with it; the related
   * records never are, so a trashed one is never embedded.
   */
  readonly includeDeleted?: boolean | undefined
}

type Services =
  TableRepository | AuthRepository | DataSourceRepository | AiComputeProjectionServices

/** A relationship the read can honour: its name, the table it links to, and whether to many. */
interface Expansion {
  readonly name: string
  readonly relatedTable: string
  readonly many: boolean
}

/** The keys of the records embedded per related table. */
type EmbeddedById = ReadonlyMap<string, EmbeddedRecord>

/** The ids each record embeds, by record id, then by field name. */
type AllottedLists = ReadonlyMap<string, Readonly<Record<string, readonly string[]>>>

/**
 * The names of `expand` the caller can have embedded: relationship fields of the table she may
 * read, into a table she may read. Every other name (no such field, not a relationship, a dotted
 * path, a field kept from her, a table she may not read) is dropped without a word, so the answer
 * is the same for each.
 */
const expansionsOf = (request: ExpandRequest): readonly Expansion[] => {
  const { app, tableName, reader } = request
  const fields = findTableByName(app.tables, tableName)?.fields ?? []
  const caller = { role: reader.userRole, groups: reader.userGroups ?? [] }
  const related = relatedReaderOf({ session: reader.session, ...caller })
  const refusedToMany = toManyLinksRefusedTo(app, tableName, related)
  return [...new Set(request.expand)].flatMap((name): readonly Expansion[] => {
    const field = fields.find((candidate) => candidate.name === name)
    if (field === undefined || field.type !== 'relationship') return []
    const { relationType, relatedTable } = field as {
      readonly relationType?: unknown
      readonly relatedTable?: unknown
    }
    const target = String(relatedTable)
    const many = relationType === 'many-to-many' || relationType === 'one-to-many'
    const open = many
      ? !refusedToMany.has(name)
      : mayReadRelatedTable(app, related, target) &&
        isFieldReadableByCaller(app, tableName, caller, name)
    return open ? [{ name, relatedTable: target, many }] : []
  })
}

/** The linked ids a field value carries: one key, a list of keys, or none. */
const linkIdsOf = (value: unknown): readonly string[] => {
  // Under `format=display` a value comes as `{ value, displayValue }`: the key is its `value`.
  const raw =
    typeof value === 'object' && value !== null && !Array.isArray(value) && 'value' in value
      ? (value as { readonly value: unknown }).value
      : value
  if (raw === undefined || raw === null || raw === '') return []
  return Array.isArray(raw) ? raw.map(String) : [String(raw)]
}

/** The ids `ids` filters a list read to, as one `in` condition. */
const idFilter = (ids: readonly string[]) => ({
  and: [{ field: 'id', operator: 'in' as const, value: [...ids] }],
})

/**
 * The list read of `tableName` for the request's caller, narrowed to `ids`. It never answers its
 * total, so it skips the count.
 */
const listForCaller = (
  request: ExpandRequest,
  tableName: string,
  ids: readonly string[],
  options: { readonly fields?: string; readonly includeDeleted?: boolean | undefined } = {}
) =>
  createListRecordsProgram({
    ...{ app: request.app, tableName, session: request.reader.session },
    userRole: request.reader.userRole,
    userGroups: request.reader.userGroups ?? [],
    ...{ format: request.reader.format, timezone: request.reader.timezone },
    ...{ language: request.reader.language, origin: request.reader.origin ?? '' },
    filter: idFilter(ids),
    limit: ids.length,
    withoutTotal: true,
    ...(options.fields === undefined ? {} : { fields: options.fields }),
    ...(options.includeDeleted === true ? { includeDeleted: true } : {}),
  })

/** A list record as it is embedded: its id, fields, authorship and timestamps, nothing else. */
const embeddedOf = (record: Readonly<Record<string, unknown>>): EmbeddedRecord =>
  Object.fromEntries(
    ['id', 'fields', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedBy']
      .filter((key) => record[key] !== undefined)
      .map((key) => [key, record[key]] as const)
  )

/**
 * The parent records' fields, with the keys of every expanded relationship a field selection left
 * out read back in ONE more read of the parent table, for the same caller and with the parent
 * read's trash switch: `fields` trims the record, not the expansion.
 */
const withExpansionKeys = (request: ExpandRequest, expansions: readonly Expansion[]) =>
  Effect.gen(function* () {
    if (request.fields === undefined) return request.records
    const selected = new Set(request.fields.split(',').map((name) => name.trim()))
    const missing = expansions.map(({ name }) => name).filter((name) => !selected.has(name))
    if (missing.length === 0) return request.records
    const ids = request.records.map(({ id }) => String(id))
    const page = yield* listForCaller(request, request.tableName, ids, {
      fields: missing.join(','),
      includeDeleted: request.includeDeleted,
    }).pipe(Effect.catchTag('NotFoundError', () => Effect.succeed({ records: [] })))
    const keys = new Map(page.records.map((record) => [String(record.id), record.fields]))
    return request.records.map((record) => ({
      ...record,
      fields: { ...keys.get(String(record.id)), ...record.fields },
    }))
  })

/** What the allotment has handed out so far: each record's lists, and each table's to-many ids. */
interface Allotment {
  readonly lists: AllottedLists
  readonly toMany: ReadonlyMap<string, ReadonlySet<string>>
}

/**
 * The first ids of a to-many list that fit the room its related table has left: an id already
 * allotted costs nothing, and the list is cut at the first new id past the room, keeping its order.
 */
const fittingPrefix = (listed: readonly string[], used: ReadonlySet<string>): readonly string[] => {
  const room = MAX_EMBEDDED_PER_TABLE - used.size
  const fresh = listed.flatMap((id, index) => (used.has(id) ? [] : [index]))
  return listed.slice(0, fresh[room] ?? listed.length)
}

/**
 * The ids each record embeds per expanded relationship, allotted in page order (the records in
 * order, each one's relationships in `expand` order): a link to one record keeps its key, a list
 * keeps its first {@link MAX_EMBEDDED_PER_FIELD} ids while its related table has room under
 * {@link MAX_EMBEDDED_PER_TABLE}.
 */
const allotEmbeddedIds = (
  records: readonly ExpandSource[],
  expansions: readonly Expansion[]
): AllottedLists => {
  const steps = records.flatMap((record) => expansions.map((expansion) => ({ record, expansion })))
  const done = steps.reduce<Allotment>(
    (allotment, { record, expansion }) => {
      const id = String(record.id)
      const ids = linkIdsOf(record.fields[expansion.name])
      const used = allotment.toMany.get(expansion.relatedTable) ?? new Set<string>()
      const kept = expansion.many
        ? fittingPrefix(ids.slice(0, MAX_EMBEDDED_PER_FIELD), used)
        : ids.slice(0, 1)
      const lists = new Map([
        ...allotment.lists,
        [id, { ...allotment.lists.get(id), [expansion.name]: kept }],
      ])
      if (!expansion.many) return { ...allotment, lists }
      const toMany = new Map([
        ...allotment.toMany,
        [expansion.relatedTable, new Set([...used, ...kept])],
      ])
      return { lists, toMany }
    },
    { lists: new Map(), toMany: new Map() }
  )
  return done.lists
}

/** Every id one related table is read for: the union of what the page allotted to it. */
const idsPerTable = (
  expansions: readonly Expansion[],
  lists: AllottedLists
): ReadonlyMap<string, readonly string[]> =>
  new Map(
    [...new Set(expansions.map(({ relatedTable }) => relatedTable))].map((tableName) => {
      const names = expansions.filter((e) => e.relatedTable === tableName).map((e) => e.name)
      const ids = [...lists.values()].flatMap((byName) => names.flatMap((n) => byName[n] ?? []))
      return [tableName, [...new Set(ids)]] as const
    })
  )

/**
 * The ids among `ids` the reader may read a row of in `tableName`, by that table's row rule and the
 * rows a grant names her, the verdict every link to it gets: one statement, none without a rule.
 * Every id is judged, whichever kind of link named it, so no caller has to narrow its links first.
 */
export const readableEmbeddedIds = (
  app: App,
  tableName: string,
  ids: readonly string[],
  reader: ExpandReader
): Effect.Effect<
  readonly string[],
  TableReadError,
  TableRepository | AuthRepository | DataSourceRepository
> =>
  Effect.gen(function* () {
    const table = findTableByName(app.tables, tableName)
    if (table === undefined || ids.length === 0) return ids
    const readable = yield* readableKeys(app, table, ids, {
      session: reader.session,
      role: reader.userRole,
      groups: reader.userGroups ?? [],
    })
    return readable === undefined ? ids : ids.filter((id) => readable.has(id))
  }).pipe(Effect.withSpan('tables.expand-readable-ids', { attributes: { tableName } }))

/**
 * The embedded records of one related table, by id: ONE list read for the caller. A table whose
 * rows she may read none of embeds nothing.
 */
const readRelatedTable = (request: ExpandRequest, tableName: string, ids: readonly string[]) =>
  Effect.gen(function* () {
    const readable = yield* readableEmbeddedIds(request.app, tableName, ids, request.reader)
    if (readable.length === 0) return new Map<string, EmbeddedRecord>()
    return yield* listForCaller(request, tableName, readable).pipe(
      Effect.map(
        (page): EmbeddedById =>
          new Map(page.records.map((record) => [String(record.id), embeddedOf(record)]))
      ),
      Effect.catchTag('NotFoundError', () => Effect.succeed<EmbeddedById>(new Map()))
    )
  })

/** One record's `_expanded` block from the ids it was allotted and the records read for them. */
const expandedBlockOf = (
  allotted: Readonly<Record<string, readonly string[]>>,
  expansions: readonly Expansion[],
  related: ReadonlyMap<string, EmbeddedById>
): ExpandedRecords =>
  Object.fromEntries(
    expansions.map(({ name, relatedTable, many }) => {
      const byId = related.get(relatedTable) ?? new Map<string, EmbeddedRecord>()
      const ids = allotted[name] ?? []
      if (!many) {
        const [key] = ids
        return [name, (key === undefined ? undefined : byId.get(key)) ?? null] as const
      }
      const embedded = ids.flatMap((id) => {
        const found = byId.get(id)
        return found === undefined ? [] : [found]
      })
      return [name, embedded] as const
    })
  )

/**
 * The `_expanded` block of each record, by record id: every relationship of `expand` the caller can
 * have embedded, read once per related table for the whole set. Empty when no name resolves, so a
 * caller sends no empty block, and without any work at all when `expand` names nothing.
 */
export const expandRelatedRecords = (
  request: ExpandRequest
): Effect.Effect<ReadonlyMap<string, ExpandedRecords>, TableReadError, Services> => {
  if (request.expand.length === 0) return Effect.succeed(new Map())
  return Effect.gen(function* () {
    const expansions = expansionsOf(request)
    if (expansions.length === 0 || request.records.length === 0) return new Map()
    const records = yield* withExpansionKeys(request, expansions)
    const lists = allotEmbeddedIds(records, expansions)
    const read = yield* Effect.forEach([...idsPerTable(expansions, lists)], ([tableName, ids]) =>
      readRelatedTable(request, tableName, ids).pipe(
        Effect.map((byId) => [tableName, byId] as const)
      )
    )
    const related = new Map(read)
    return new Map(
      records.map((record) => {
        const id = String(record.id)
        return [id, expandedBlockOf(lists.get(id) ?? {}, expansions, related)] as const
      })
    )
  }).pipe(
    Effect.withSpan('tables.expand-related-records', {
      attributes: { tableName: request.tableName },
    })
  )
}

/** `records`, each carrying its `_expanded` block when it has one. */
export function withExpandedBlocks<R extends { readonly id: string | number }>(
  records: readonly R[],
  expanded: ReadonlyMap<string, ExpandedRecords>
): readonly R[] {
  if (expanded.size === 0) return records
  return records.map((record) => {
    const block = expanded.get(String(record.id))
    return block === undefined ? record : { ...record, _expanded: block }
  })
}
