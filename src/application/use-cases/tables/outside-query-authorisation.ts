/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The permission compiler of a table whose rows live in an outside database:
 * the one place an {@link AuthorisedQuery} is made.
 *
 * Every read and write of such a table is judged here BEFORE any statement
 * leaves the engine, by the verdicts every door of the records API asks
 * (`authorize-record-verbs.ts`): the table's role grant (a caller it does not
 * admit is refused as a table that does not exist), the field read and write
 * rules (a field she may not read is never selected), and the row rules, which
 * become the statement's filter. What comes out is branded; the source port
 * accepts nothing else, so an adapter only ever runs what this module admitted.
 */

import { Effect } from 'effect'
import { NotFoundError } from '@/domain/errors'
import { ValidationError } from '@/domain/errors/validation-error'
import { knowsEveryField } from '@/domain/models/app/tables/field-name-write-validation'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import { projectRowRule } from '@/domain/models/app/tables/row-level-rule-projection-service'
import {
  createAllowed,
  existingRowWriteAllowed,
} from '@/domain/models/app/tables/row-level-write-decision-service'
import { sourceDeclaresWrite } from '@/domain/models/app/tables/source-service'
import { authorised, tableRef } from './outside-query-brand'
import { idCanExist, requestRefusal, valuesRefusal } from './outside-request-checks'
import { resolveAuthorizationCaller } from './permissions/authorization-caller'
import { authorizeRead, tableGrantAdmits } from './permissions/authorize-record-verbs'
import { buildReadListFilter } from './permissions/row-level-read-filter'
import type { AuthorizationCaller } from './permissions/authorization-caller'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/query-filter'
import type {
  TableSource,
  AuthorisedQuery,
  AuthorisedSort,
} from '@/application/ports/repositories/tables/table-source'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'
import type { FieldWriter } from '@/domain/models/app/tables/field-write-permission-service'
import type { SourcedTable } from '@/domain/models/app/tables/source-service'

/** Who asks, as the records routes resolved her. */
export interface OutsideCaller {
  readonly session: Pick<UserSession, 'userId'>
  readonly userRole: string
  readonly userGroups: readonly string[]
  /** The table passwords a signed-out visitor unlocked on a page, as on an own table. */
  readonly unlockedReadPasswords?: ReadonlySet<string>
}

/** What the compiler reads the table through. */
export type OutsideTable = SourcedTable<Table>

/** What resolving the caller reads, and the key's column type the start read. */
export type OutsideAuthorisationRequirements =
  DataSourceRepository | AuthRepository | TableSource | OrganizationBoundary

/** A list the caller asked for, before the compiler narrows it. */
export interface OutsideListRequest {
  readonly filter?: QueryFilterNode | undefined
  readonly sort: readonly AuthorisedSort[]
  readonly limit: number
  readonly offset: number
}

/** The engine's anti-enumeration answer: a refused caller reads as a missing table or row. */
const missing = () => new NotFoundError('Record not found')

const judgedCaller = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller
): Effect.Effect<AuthorizationCaller, never, OutsideAuthorisationRequirements> =>
  resolveAuthorizationCaller(caller.session, caller, table, app).pipe(
    Effect.map((resolved) => ({
      ...resolved,
      ...(caller.unlockedReadPasswords === undefined
        ? {}
        : { unlockedReadPasswords: caller.unlockedReadPasswords }),
      fields: { app, role: caller.userRole, groups: caller.userGroups },
    }))
  )

/** The leaf fields of a filter tree. */
const leafFieldsOf = (node: QueryFilterNode): readonly string[] => {
  if ('and' in node) return node.and.flatMap(leafFieldsOf)
  if ('or' in node) return node.or.flatMap(leafFieldsOf)
  return [node.field]
}

/** A caller's filter or sort naming a field she may not read steers on nothing she may see. */
const refuseUnreadable = (
  readable: ReadonlySet<string>,
  filter: QueryFilterNode | undefined,
  sort: readonly AuthorisedSort[]
): Readonly<ValidationError> | undefined => {
  const named = [...(filter === undefined ? [] : leafFieldsOf(filter)), ...sort.map((s) => s.field)]
  const unknown = named.find((field) => !readable.has(field))
  return unknown === undefined ? undefined : new ValidationError(`Unknown field: ${unknown}`)
}

/**
 * A verb's own row rule as a filter: absent when the table declares none or the
 * caller is unrestricted, `'refused'` when it admits no row for her.
 */
const verbRuleFilter = (
  clause: ReturnType<typeof projectRowRule>
): QueryFilterNode | undefined | 'refused' => {
  if (clause === 'bypass' || clause === 'no-rlp') return undefined
  if (clause === 'empty' || clause === undefined) return 'refused'
  return clause
}

/** Both filters, ANDed; either may be absent. */
const andFilters = (
  ...nodes: readonly (QueryFilterNode | undefined)[]
): QueryFilterNode | undefined => {
  const present = nodes.filter((node): node is QueryFilterNode => node !== undefined)
  if (present.length === 0) return undefined
  return present.length === 1 ? present[0] : { and: present }
}

/** The read verdict: the readable fields and the row rule as a filter, or a refusal. */
const readVerdict = (app: App, table: OutsideTable, caller: OutsideCaller) =>
  Effect.gen(function* () {
    const judged = yield* judgedCaller(app, table, caller)
    const verdict = yield* authorizeRead(table, judged)
    if (verdict._tag !== 'Allowed') return yield* Effect.fail(missing())
    const rowFilter = buildReadListFilter(table, judged.current)
    return {
      judged,
      readable: verdict.readableFields ?? table.fields.map((field) => field.name),
      rowFilter,
    }
  })

/**
 * A list the caller may read, or `undefined` when her row rule admits no row
 * (nothing is sent then). Refused as a missing table when she may not read it.
 */
export const authoriseOutsideList = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  request: OutsideListRequest
): Effect.Effect<
  AuthorisedQuery<'list'> | undefined,
  NotFoundError | ValidationError,
  OutsideAuthorisationRequirements
> =>
  Effect.gen(function* () {
    const { readable, rowFilter } = yield* readVerdict(app, table, caller)
    const refused =
      refuseUnreadable(new Set(readable), request.filter, request.sort) ??
      requestRefusal(table, request)
    if (refused !== undefined) return yield* Effect.fail(refused)
    if (rowFilter === 'empty' || rowFilter === 'reject') return undefined
    return authorised({
      operation: 'list',
      table: tableRef(table),
      projection: readable,
      filter: andFilters(rowFilter, request.filter),
      sort: request.sort,
      limit: request.limit,
      offset: request.offset,
    })
  }).pipe(Effect.withSpan('tables.outside.authorise-list', { attributes: { table: table.name } }))

/** One record the caller may read, refused as missing when her row rule hides it. */
export const authoriseOutsideGet = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  recordId: string
): Effect.Effect<AuthorisedQuery<'get'>, NotFoundError, OutsideAuthorisationRequirements> =>
  Effect.gen(function* () {
    const { readable, rowFilter } = yield* readVerdict(app, table, caller)
    if (rowFilter === 'empty' || rowFilter === 'reject') return yield* Effect.fail(missing())
    if (!(yield* idCanExist(table, recordId))) return yield* Effect.fail(missing())
    return authorised({
      operation: 'get',
      table: tableRef(table),
      projection: readable,
      filter: rowFilter,
      recordId,
    })
  }).pipe(Effect.withSpan('tables.outside.authorise-get', { attributes: { table: table.name } }))

/**
 * The read a write is judged on: her read rule, every field (the row rules may
 * read a field she may not), never answered to her. Refused as missing when the
 * table does not admit her, or when the source does not declare the write: a
 * write the source does not take is never sent.
 */
export const authoriseOutsideWriteTarget = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  write: { readonly recordId: string; readonly kind: 'update' | 'delete' }
): Effect.Effect<AuthorisedQuery<'get'>, NotFoundError, OutsideAuthorisationRequirements> =>
  Effect.gen(function* () {
    const { judged, rowFilter } = yield* readVerdict(app, table, caller)
    if (!sourceDeclaresWrite(table.source, write.kind)) return yield* Effect.fail(missing())
    const op = write.kind === 'update' ? 'write' : 'delete'
    if (!tableGrantAdmits(table, op, judged)) return yield* Effect.fail(missing())
    if (rowFilter === 'empty' || rowFilter === 'reject') return yield* Effect.fail(missing())
    if (!(yield* idCanExist(table, write.recordId))) return yield* Effect.fail(missing())
    return authorised({
      operation: 'get',
      table: tableRef(table),
      projection: table.fields.map((field) => field.name),
      filter: rowFilter,
      recordId: write.recordId,
    })
  }).pipe(
    Effect.withSpan('tables.outside.authorise-write-target', { attributes: { table: table.name } })
  )

/**
 * The fields of a write that name fields the writer knows of; any other is
 * refused. A declared field she may neither read nor write is refused as a
 * field the table does not have, and the answer names the field only when
 * the table hides none from her, so it never tells her a hidden field exists.
 */
const declaredValues = (
  app: App,
  table: OutsideTable,
  writer: FieldWriter,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<Readonly<Record<string, unknown>>, ValidationError> => {
  const forbidden = new Set(forbiddenWriteFields(app, table.name, writer, values))
  const known = (name: string): boolean =>
    table.fields.some((field) => field.name === name) &&
    !(forbidden.has(name) && !isFieldReadableByCaller(app, table.name, writer, name))
  const unknown = Object.keys(values).find((name) => !known(name))
  if (unknown === undefined) return Effect.succeed(values)
  return Effect.fail(
    new ValidationError(
      knowsEveryField(app, table.name, writer) ? `Unknown field: ${unknown}` : 'Unknown field'
    )
  )
}

/** The values the caller may write: her forbidden fields left out, nothing left refused as missing. */
const writableValues = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<Readonly<Record<string, unknown>>, NotFoundError | ValidationError> => {
  const writer = { role: caller.userRole, groups: caller.userGroups }
  return Effect.flatMap(declaredValues(app, table, writer, values), (declared) => {
    const forbidden = new Set(forbiddenWriteFields(app, table.name, writer, declared))
    const kept = Object.fromEntries(
      Object.entries(declared).filter(([name]) => !forbidden.has(name))
    )
    const refused = Object.keys(kept).length === 0 ? missing() : valuesRefusal(table, kept)
    return refused === undefined ? Effect.succeed(kept) : Effect.fail(refused)
  })
}

/**
 * An update of the row `existing` the caller reached through
 * {@link authoriseOutsideWriteTarget}: her write rule on the row as it stands
 * and as it would be written, her field write rules, and the row's own read
 * rule kept in the statement, so a row that left her reach meanwhile is not
 * written.
 */
export const authoriseOutsideUpdate = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  update: {
    readonly recordId: string
    readonly existing: Readonly<Record<string, unknown>>
    readonly values: Readonly<Record<string, unknown>>
  }
): Effect.Effect<
  AuthorisedQuery<'update'>,
  NotFoundError | ValidationError,
  OutsideAuthorisationRequirements
> =>
  Effect.gen(function* () {
    const { judged, readable, rowFilter } = yield* readVerdict(app, table, caller)
    const values = yield* writableValues(app, table, caller, update.values)
    const rlp = table.rowLevelPermissions
    const existing = { id: update.recordId, ...update.existing }
    const admitted = existingRowWriteAllowed({
      rlp,
      op: 'write',
      existing,
      change: values,
      ctx: judged.current,
    })
    const writeRule = verbRuleFilter(projectRowRule(rlp, 'write', judged.current))
    if (!admitted || writeRule === 'refused' || rowFilter === 'empty' || rowFilter === 'reject') {
      return yield* Effect.fail(missing())
    }
    return authorised({
      operation: 'update',
      table: tableRef(table),
      projection: readable,
      filter: andFilters(rowFilter, writeRule),
      recordId: update.recordId,
      values,
    })
  }).pipe(Effect.withSpan('tables.outside.authorise-update', { attributes: { table: table.name } }))

/** A delete of a row the caller reached through {@link authoriseOutsideWriteTarget}. */
export const authoriseOutsideDelete = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  remove: { readonly recordId: string; readonly existing: Readonly<Record<string, unknown>> }
): Effect.Effect<AuthorisedQuery<'delete'>, NotFoundError, OutsideAuthorisationRequirements> =>
  Effect.gen(function* () {
    const { judged, rowFilter } = yield* readVerdict(app, table, caller)
    const rlp = table.rowLevelPermissions
    const admitted = existingRowWriteAllowed({
      rlp,
      op: 'delete',
      existing: { id: remove.recordId, ...remove.existing },
      ctx: judged.current,
    })
    const deleteRule = verbRuleFilter(projectRowRule(rlp, 'delete', judged.current))
    if (!admitted || deleteRule === 'refused' || rowFilter === 'empty' || rowFilter === 'reject') {
      return yield* Effect.fail(missing())
    }
    return authorised({
      operation: 'delete',
      table: tableRef(table),
      projection: [],
      filter: andFilters(rowFilter, deleteRule),
      recordId: remove.recordId,
    })
  }).pipe(Effect.withSpan('tables.outside.authorise-delete', { attributes: { table: table.name } }))

/**
 * A create: the table's create grant, the source's create write, the caller's
 * field write rules and her create rule on the row as it will be stored.
 */
export const authoriseOutsideCreate = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<
  AuthorisedQuery<'create'>,
  NotFoundError | ValidationError,
  OutsideAuthorisationRequirements
> =>
  Effect.gen(function* () {
    const judged = yield* judgedCaller(app, table, caller)
    if (!sourceDeclaresWrite(table.source, 'create')) return yield* Effect.fail(missing())
    if (!tableGrantAdmits(table, 'create', judged)) return yield* Effect.fail(missing())
    const written = yield* writableValues(app, table, caller, values)
    if (!createAllowed(table, written, judged.current)) return yield* Effect.fail(missing())
    // The echo carries what she may read of the row, nothing when she may not read the table.
    const verdict = yield* authorizeRead(table, judged)
    return authorised({
      operation: 'create',
      table: tableRef(table),
      projection: verdict._tag === 'Allowed' ? (verdict.readableFields ?? []) : [],
      filter: undefined,
      values: written,
    })
  }).pipe(Effect.withSpan('tables.outside.authorise-create', { attributes: { table: table.name } }))

/**
 * Whether a refusal of the outside database on its own rule may be told to the
 * caller as such (`409`): she reads the whole table (no row rule hides a row
 * from her) and every field she wrote. Otherwise the refusal could be about a
 * row she may not read, and is answered as a write out of her reach.
 */
export const readsWholeTable = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  written: readonly string[]
): Effect.Effect<boolean, never, OutsideAuthorisationRequirements> =>
  readVerdict(app, table, caller).pipe(
    Effect.map(({ readable, rowFilter }) => {
      const reads = new Set(readable)
      return rowFilter === undefined && written.every((field) => reads.has(field))
    }),
    // effect-swallow: a caller the table does not admit reads none of it; her refusal is the answer.
    Effect.orElseSucceed(() => false),
    Effect.withSpan('tables.outside.reads-whole-table', { attributes: { table: table.name } })
  )
