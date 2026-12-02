/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `spreadsheet` pass: hand each spreadsheet of the page the document its
 * reader may read, or nothing.
 *
 * The record is read through the one gated read every server-drawn component
 * goes through ({@link readRowsForCaller}), for this visitor: a table she may
 * not read, a row her row rule hides, a missing row and a sheet field she may
 * not read all leave the component without a document, and it says the sheet
 * is not available. What a reader sees is the field's permissions and the
 * table's row rules, never the page's. The document is attached as
 * `props._sheetDocument`, `props._sheetUnavailable` otherwise, and
 * `props._sheetUnreadable` when the stored value does not read as a document.
 * Beside a document go the record id the page addressed (`_sheetRecordId`) and,
 * for a reader who may also write the field, `_sheetWritable`: only then does
 * the grid draw an editing control. The operations endpoint stays the judge of
 * every batch. Those keys are the engine's: any the page's configuration wrote
 * is removed first, so the grid only ever shows the record's document as its
 * reader may read it.
 */

import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { hasUpdatePermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import { effectiveRolesOnTable } from '@/domain/models/app/tables/caller-record-gate-service'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import { servedSheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-read-service'
import { logError } from '@/infrastructure/logging/logger'
import { entryAsComponent, rewriteComponent, type ComponentEntry } from './component-rewrite'
import { readRowsForCaller } from './record-read-gate'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'

/** What the pass reads with: the app, the visitor, her database and the page's parameters. */
interface SpreadsheetContext {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
  readonly routeParams: Readonly<Record<string, string>>
}

interface SpreadsheetRoot {
  readonly table?: unknown
  readonly record?: unknown
  readonly field?: unknown
  readonly props?: Record<string, unknown>
}

/** The record id a component names: a literal id, or `$param.<name>` of the page path. */
const recordIdOf = (record: unknown, params: SpreadsheetContext['routeParams']) => {
  if (typeof record !== 'string') return undefined
  const param = /^\$param\.(.+)$/.exec(record)?.[1]
  return param === undefined ? record : params[param]
}

/** What the visitor is shown: the document, the sentence that it is not available, or that it could not be read. */
export type SheetStamp =
  | {
      readonly _sheetDocument: SheetDocument
      readonly _sheetRecordId: string
      readonly _sheetWritable?: true
    }
  | { readonly _sheetUnavailable: true }
  | { readonly _sheetUnreadable: true }

/** The engine's own props on a spreadsheet: an author's are removed before the pass stamps its own. */
const ENGINE_PROPS: ReadonlySet<string> = new Set([
  '_sheetDocument',
  '_sheetRecordId',
  '_sheetWritable',
  '_sheetUnavailable',
  '_sheetUnreadable',
])

/** A spreadsheet's props: the author's, without the engine's own keys, then the pass's stamp. */
export const stampedSpreadsheetProps = (
  props: Readonly<Record<string, unknown>> | undefined,
  stamp: SheetStamp
): Readonly<Record<string, unknown>> => ({
  ...Object.fromEntries(Object.entries(props ?? {}).filter(([key]) => !ENGINE_PROPS.has(key))),
  ...stamp,
})

/**
 * Whether the visitor may also write the field: a signed-in person whom the
 * table's update grant and the field's write rule admit, as the operations
 * endpoint asks. A row rule is left to the endpoint, which answers 404.
 */
function mayWrite(ctx: SpreadsheetContext, table: string, field: string): boolean {
  const { session, app } = ctx
  if (session === undefined || isGuestSession(session.userId)) return false
  const declared = app.tables?.find((candidate) => candidate.name === table)
  const caller = { role: session.role, groups: session.groups ?? [] }
  const roles = effectiveRolesOnTable(declared, caller)
  return (
    hasUpdatePermissionForRoles(declared, roles, app) &&
    forbiddenWriteFields(app, table, caller, { [field]: true }).length === 0
  )
}

/** What the visitor may be shown of the document the component names. */
async function readableDocument(
  root: SpreadsheetRoot,
  ctx: SpreadsheetContext
): Promise<SheetStamp> {
  const { table, field } = root
  const id = recordIdOf(root.record, ctx.routeParams)
  if (typeof table !== 'string' || typeof field !== 'string' || id === undefined) {
    return { _sheetUnavailable: true }
  }
  const { rows } = await readRowsForCaller({
    ...{ app: ctx.app, session: ctx.session, db: ctx.db, tableName: table },
    query: { filter: [{ field: 'id', operator: 'in', value: [id] }], fields: ['id', field] },
  })
  const [row] = rows
  if (row === undefined || !Object.hasOwn(row, field)) return { _sheetUnavailable: true }
  const document = servedSheetDocument(row[field])
  if (document !== null) {
    const writable = mayWrite(ctx, table, field) ? { _sheetWritable: true as const } : {}
    return { _sheetDocument: document, _sheetRecordId: id, ...writable }
  }
  logError(`[pages] the sheet document of ${table} record ${id}, field ${field}, could not be read`)
  return { _sheetUnreadable: true }
}

async function resolveNode(
  entry: ComponentEntry,
  ctx: SpreadsheetContext
): Promise<ComponentEntry> {
  if (typeof entry === 'string') return entry
  const node = entryAsComponent(entry)
  const { children } = node
  const resolvedChildren =
    children === undefined ? undefined : await Promise.all(children.map((c) => resolveNode(c, ctx)))
  const withChildren =
    resolvedChildren === undefined ? node : rewriteComponent(node, { children: resolvedChildren })
  if (node.type !== 'spreadsheet') return withChildren
  const root = node as SpreadsheetRoot
  const stamp = await readableDocument(root, ctx)
  return rewriteComponent(withChildren, { props: stampedSpreadsheetProps(root.props, stamp) })
}

/** Attach to every `spreadsheet` of the page the document its visitor may read. */
export async function resolveSheets(page: Page, ctx: SpreadsheetContext): Promise<Page> {
  if (!page.components || page.components.length === 0) return page
  const components = await Promise.all(page.components.map((c) => resolveNode(c, ctx)))
  return { ...page, components: components as Page['components'] }
}
