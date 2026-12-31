/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a records list read with `offeredFor=<table>.<field>` answers: the
 * records of the related table that the link's `selection` offers the caller,
 * computed by the ONE function the write check asks (`offeredConditionsFor`).
 * A picker reads its choices here; it is never sent the selection itself.
 *
 * The read is refused as one that names nothing, one answer for every reason
 * (the caller then gets the records API's not-found body): a table that does
 * not exist or that she may not read, a field that is not a relationship of
 * that table to the table being listed, a link with no selection, a link she
 * may not write (no create or update grant on its table, or a field write rule
 * that refuses her), and a `recordId` naming a record of that table she may not
 * read or that does not exist.
 *
 * `$record.<field>` is read from `values` when the field is there, else from
 * the record `recordId` names as she reads it, else blank. The order is the
 * view's sort, unless she sends one.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  hasCreatePermission,
  hasReadPermissionForCaller,
  hasUpdatePermission,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { filterReadableFields } from '@/domain/models/app/tables/field-read-filter-service'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import { selectionOf } from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { findViewByKey, viewSortParam } from '@/domain/models/app/tables/views/view-read-service'
import { offeredConditionsFor, offerReaderFacts, type OfferedLink } from './link-selection-offer'
import { readableKeys, type LinkReader } from './linked-row-visibility'
import { buildEffectiveRoles } from './user-groups'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  QueryFilterNode,
  TableReadError,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'

/** The answer: refused as naming nothing, or the conditions and default order to list by. */
export type OfferedScope =
  | { readonly kind: 'not-found' }
  | {
      readonly kind: 'offered'
      /** `undefined` when the selection offers her nothing at all. */
      readonly conditions: readonly QueryFilterNode[] | undefined
      /** The view's sort, the list's order unless the caller sends her own. */
      readonly sort: string | undefined
    }

const NOT_FOUND: OfferedScope = { kind: 'not-found' }

/** What the read was asked: the link, and the record whose values it reads. */
export interface OfferedRequest {
  readonly app: App
  /** The table being listed. */
  readonly relatedTable: string
  /** `<table>.<field>`, as sent. */
  readonly offeredFor: string
  readonly recordId?: string | undefined
  /** The values typed so far, already known to be an object. */
  readonly values?: Readonly<Record<string, unknown>> | undefined
  readonly reader: LinkReader
}

/** The table `offeredFor` names and the field, when the caller may read that table. */
const readableSource = (
  request: OfferedRequest
): { readonly source: Table; readonly fieldName: string } | undefined => {
  const { app, offeredFor, reader } = request
  const dot = offeredFor.indexOf('.')
  const source = dot <= 0 ? undefined : findTableByName(app.tables, offeredFor.slice(0, dot))
  if (source === undefined) return undefined
  const caller = {
    effectiveRoles: buildEffectiveRoles(reader.role, reader.groups ?? []),
    signedOut: isGuestSession(reader.session.userId),
  }
  if (!hasReadPermissionForCaller(source, caller, app)) return undefined
  return { source, fieldName: offeredFor.slice(dot + 1) }
}

/** The link `fieldName` of `source` declares to `relatedTable`, when it stores keys and has a selection. */
const selectedLinkOf = (
  app: App,
  source: Table,
  fieldName: string,
  relatedTable: string
): OfferedLink | undefined => {
  const field = source.fields.find((candidate) => candidate.name === fieldName) as
    | { readonly type: string; readonly relatedTable?: unknown; readonly relationType?: unknown }
    | undefined
  if (field?.type !== 'relationship' || field.relatedTable !== relatedTable) return undefined
  const related = findTableByName(app.tables, relatedTable)
  const selection = selectionOf(field)
  if (field.relationType === 'one-to-many' || related === undefined || selection === undefined)
    return undefined
  const declares = selection.view !== undefined || selection.filter !== undefined
  return declares ? { related, selection } : undefined
}

/** The link `offeredFor` names, when the caller may read its table and write it. */
const writableLink = (
  request: OfferedRequest
): { readonly source: Table; readonly link: OfferedLink } | undefined => {
  const named = readableSource(request)
  if (named === undefined) return undefined
  const { source, fieldName } = named
  const link = selectedLinkOf(request.app, source, fieldName, request.relatedTable)
  if (link === undefined || !writesLink(request.app, source, fieldName, request.reader))
    return undefined
  return { source, link }
}

/** Whether `reader` may write `fieldName` of `source`: a create or update grant, and its write rule. */
const writesLink = (app: App, source: Table, fieldName: string, reader: LinkReader): boolean => {
  if (isAdminEquivalent(reader.role, app)) return true
  const groups = reader.groups ?? []
  const writes =
    hasCreatePermission(source, reader.role, app.tables, groups) ||
    hasUpdatePermission(source, reader.role, app.tables, groups)
  const writer = { role: reader.role, groups }
  return (
    writes && forbiddenWriteFields(app, source.name, writer, { [fieldName]: true }).length === 0
  )
}

/**
 * The record `recordId` names, as `reader` reads it: `null` when she may not
 * read it or it does not exist, one answer for both.
 */
const recordAsRead = (
  app: App,
  source: Table,
  recordId: string,
  reader: LinkReader
): Effect.Effect<
  Readonly<Record<string, unknown>> | null,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const rows = yield* repo.listRecords({
      session: reader.session,
      tableName: source.name,
      filter: { and: [{ field: 'id', operator: 'in', value: [recordId] }] },
    })
    const [row] = rows
    if (row === undefined) return null
    if (!isAdminEquivalent(reader.role, app)) {
      const readable = yield* readableKeys(app, source, [String(row['id'])], reader)
      if (readable !== undefined && !readable.has(String(row['id']))) return null
    }
    const caller = { role: reader.role, groups: reader.groups ?? [] }
    return filterReadableFields({ app, tableName: source.name, caller, record: { ...row } })
  })

/** The offered records' conditions and order for one request, or refused as naming nothing. */
export const resolveOfferedScope = (
  request: OfferedRequest
): Effect.Effect<
  OfferedScope,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const found = writableLink(request)
    if (found === undefined) return NOT_FOUND
    const { app, recordId, values, reader } = request
    const { source, link } = found
    const stored = recordId === undefined ? {} : yield* recordAsRead(app, source, recordId, reader)
    if (stored === null) return NOT_FOUND
    const record = { ...stored, ...values }
    const facts = yield* offerReaderFacts(app, reader)
    const tableName = source.name
    const conditions = offeredConditionsFor({ app, tableName, link, reader, facts, record })
    const view =
      link.selection.view === undefined
        ? undefined
        : findViewByKey(link.related.views, link.selection.view)
    return { kind: 'offered' as const, conditions, sort: viewSortParam(view?.sorts) }
  }).pipe(Effect.withSpan('tables.resolve-offered-scope'))
