/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { servesMountedOperator } from '@/domain/models/app/auth/anonymous-grant-service'
import { isTableOfCustomers } from '@/domain/models/app/auth/console-table-view-service'
import { deriveFilterBarFields } from '@/domain/models/app/pages/components/component-types/data/filter-bar-fields-from-service'
import {
  callerReaderFromSession,
  noAuthReadPlan,
  tableReadPrincipal,
} from '@/domain/models/app/tables/caller-record-gate-service'
import {
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  type TableLike,
} from '@/domain/models/app/tables/read-access-plan-service'
import { keyOf } from './component-rewrite'
import { openingOn, withServedFilters } from './filters-for-reader'
import type { DataSourceDb } from './data-source-contracts'
import type { OrganizationFilter } from './record-organization'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/**
 * Pre-render resolver for a `filter-bar`'s `fieldsFrom: { table }`: the binding
 * becomes the concrete `fields` the table declares — in declaration order, each
 * with the kind its type implies — and is REMOVED, so the island receives a
 * plain field list and the table's name never reaches the browser.
 *
 * The reader's read rules decide which fields are offered: a field the records
 * API would withhold from this reader is not offered, no condition the bar opens
 * with reads it, and its name is not written into the page.
 */

/** What resolving a bar needs about the request. */
export interface FilterBarFieldsFromContext {
  readonly app: App
  readonly session: SessionInfo | undefined
  /** The page's reads, for the tables whose password the visitor typed. */
  readonly db?: Pick<DataSourceDb, 'unlockedReadPasswords'> | undefined
  /** The choice of an organisation for a channel, for staff reading the records of every one. */
  readonly organizationOf?: ((channel: unknown) => OrganizationFilter) | undefined
}

/** The render-time-only key a bar carries the choice of an organisation under. */
export const ORGANIZATION_FILTER_KEY = '_organization'

/** Whether the reader may read `field` of `table`, as the records API decides. */
const readableBy =
  (table: TableLike, ctx: FilterBarFieldsFromContext) =>
  (field: string): boolean => {
    // No `auth`: the mounted console reads every field; a visitor with no
    // session, those her plan does not withhold.
    if (servesMountedOperator(ctx.app)) return true
    const plan = ctx.app.auth
      ? buildReadAccessPlan({
          app: ctx.app,
          table,
          principal: tableReadPrincipal(table, callerReaderFromSession(ctx.session, ctx.app)),
          policy: CANONICAL_READ_POLICY,
        })
      : noAuthReadPlan(ctx.app, table)
    return plan !== undefined && plan.allowed && !plan.restrictedColumns.has(field)
  }

/** One bar with its fields derived; any other node returned untouched. */
function resolveBar(
  record: Readonly<Record<string, unknown>>,
  ctx: FilterBarFieldsFromContext
): Readonly<Record<string, unknown>> {
  const { fieldsFrom, ...rest } = record
  if (record['type'] !== 'filter-bar' || typeof fieldsFrom !== 'object' || fieldsFrom === null) {
    return record
  }
  const name = (fieldsFrom as { readonly table?: unknown }).table
  const table = (ctx.app.tables ?? []).find((candidate) => candidate.name === name)
  if (table === undefined) return rest
  const isReadable = readableBy(table as TableLike, ctx)
  const fields = deriveFilterBarFields(table.fields, isReadable)
  // A name the table does not declare is the author's own and stays.
  const isOffered = (field: string): boolean =>
    isReadable(field) || !table.fields.some(({ name: declared }) => declared === field)
  const organization = isTableOfCustomers(ctx.app.tables, name)
    ? ctx.organizationOf?.(keyOf(record['publishes'], 'bindTo'))
    : undefined
  return {
    ...rest,
    ...openingOn(rest, isOffered),
    fields,
    ...(organization === undefined ? {} : { [ORGANIZATION_FILTER_KEY]: organization }),
  }
}

/** One node, its own bar resolved and every child walked. */
function resolveNode(node: unknown, ctx: FilterBarFieldsFromContext): unknown {
  if (Array.isArray(node)) {
    const walked = node.map((child) => resolveNode(child, ctx))
    return walked.every((child, index) => child === node[index]) ? node : walked
  }
  if (!isRecord(node)) return node
  const record = node
  if ('$ref' in record || 'component' in record) return node
  const own = resolveBar(record, ctx)
  const children = resolveNode(record['children'], ctx)
  if (own === record && children === record['children']) return node
  return children === undefined ? own : { ...own, children }
}

/**
 * The page with every `filter-bar`'s `fieldsFrom` replaced by its fields, and
 * every other filter of the page as its reader is offered it
 * (`filters-for-reader.ts`).
 */
export function resolveFilterBarFieldsFrom(page: Page, ctx: FilterBarFieldsFromContext): Page {
  if (!page.components || page.components.length === 0) return page
  const { app, session, db } = ctx
  const unlocked = db === undefined ? undefined : (db.unlockedReadPasswords ?? new Set<string>())
  const served = withServedFilters(page.components, { app, session, unlocked })
  const written = served.every((node, index) => node === page.components?.[index])
  const components = resolveNode(
    written && served.length === page.components.length ? page.components : served,
    ctx
  )
  return components === page.components
    ? page
    : { ...page, components: components as Page['components'] }
}
