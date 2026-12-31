/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The render-time WRITE gates of a table grid — create, inline edit, and the
 * per-relationship create of a related record — stamped where the session is
 * known and the island's is not. Shared by every place a grid is resolved
 * (`data-source-modes.ts`, `data-source-resolver.ts`).
 */

import {
  anonymousGrant,
  servesMountedOperator,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import {
  hasCreatePermissionForRoles,
  hasDeletePermissionForRoles,
  hasExportPermissionForRoles,
  hasInlineEditDefaultForRoles,
  hasUpdatePermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { writeGateRoles } from '@/domain/models/app/pages/record-create-offer-service'
import { rewriteComponent } from './component-rewrite'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * The per-field answer to "may this caller create in the table this
 * `relationship` column points at?", keyed by field name.
 *
 * A relationship field declaring `allowCreate` may create a missing related record from its picker.
 * Whether the affordance is DRAWN follows the same anti-enumeration rule the toolbar's own create
 * button already follows: absent, never disabled — a disabled control still tells the caller the
 * related table exists and what it would accept.
 *
 * It is the SAME `hasCreatePermission` the bound table is gated by, called a
 * second time against `relatedTable`. A second permission model in the client
 * bundle is exactly what the `Permission Evaluator Drift` gate exists to
 * prevent, and the island never receives the session role, so it could not
 * answer `create: ['admin']` at all.
 */
function relatedCreateGates(ctx: {
  readonly app: App
  readonly table: NonNullable<ReturnType<NonNullable<App['tables']>['find']>>
  readonly session: SessionInfo | undefined
}): Record<string, boolean> {
  const roles = writeGateRoles(ctx.session)
  return Object.fromEntries(
    ctx.table.fields.flatMap((field) => {
      if (field.type !== 'relationship') return []
      const { relatedTable } = field as { readonly relatedTable?: string }
      if (relatedTable === undefined) return []
      const related = ctx.app.tables?.find((t) => t.name === relatedTable)
      return [[field.name, hasCreatePermissionForRoles(related, roles, ctx.app)] as const]
    })
  )
}

/**
 * Whether the reader may update, or delete, a record of the table `tableName`
 * names, as the records API judges her: a visitor of an app with no `auth` block
 * by what the table opens to everyone, a signed-out visitor of any other app
 * never, a signed-in reader by her role and her groups. The operator of a mounted
 * console is judged by the app that hosts it. A name no table answers to is left
 * to the load-time check.
 */
export function mayWriteRecords(
  operation: 'update' | 'delete',
  tableName: string,
  { app, session }: { readonly app: App; readonly session: SessionInfo | undefined }
): boolean {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (table === undefined || servesMountedOperator(app)) return true
  if (servesNoAuthVisitor(app)) return anonymousGrant(table, operation, app)
  if (session === undefined) return false
  const judge = operation === 'delete' ? hasDeletePermissionForRoles : hasUpdatePermissionForRoles
  return session.isUnrestricted === true || judge(table, writeGateRoles(session), app)
}

type WriteGateContext = {
  readonly component: Component
  readonly app: App
  readonly table: NonNullable<ReturnType<NonNullable<App['tables']>['find']>>
  readonly session: SessionInfo | undefined
}

/**
 * The three gates for a caller WITH a session. A visitor without one gets none
 * of them: the records API answers an anonymous create or update with 401
 * whatever the grant says, and the gates mirror what the API accepts from THIS
 * caller.
 */
function signedInWriteGates(ctx: WriteGateContext, session: SessionInfo) {
  const roles = writeGateRoles(session)
  return {
    _canCreate: hasCreatePermissionForRoles(ctx.table, roles, ctx.app),
    _canUpdate: hasInlineEditDefaultForRoles(ctx.table, roles, ctx.app),
    // The selection's Delete, offered as the records API's bulk delete accepts it.
    _canDelete: hasDeletePermissionForRoles(ctx.table, roles, ctx.app),
    // A copy of a selection and the print of the page, as the CSV export admits her.
    _canExport: hasExportPermissionForRoles(ctx.table, roles, ctx.app),
    // Per-relationship-field create gates. Stamped alongside the two
    // table-level gates because this is the one layer holding BOTH the session
    // and `app.tables` — the picker's create affordance needs the second
    // table's permissions, which no other seam can see.
    _canCreateRelated: relatedCreateGates(ctx),
  }
}

/**
 * The gates for the visitor of an app with no `auth` block, who holds exactly
 * the writes a table opens with `'all'` (`anonymousGrant`), the rule the records
 * API judges her by. Only a REFUSED write is stamped (`false`): a write the
 * table opens leaves its gate absent, so the grid draws it.
 */
function noAuthVisitorWriteGates(ctx: WriteGateContext): Record<string, unknown> {
  const scope = ctx.app as Parameters<typeof anonymousGrant>[2]
  const refused = (
    table: Parameters<typeof anonymousGrant>[0],
    op: 'create' | 'update' | 'delete'
  ) => !anonymousGrant(table, op, scope)
  const relatedRefused = ctx.table.fields.flatMap((field) => {
    const { relatedTable } = field as { readonly relatedTable?: string }
    if (field.type !== 'relationship' || relatedTable === undefined) return []
    const related = ctx.app.tables?.find((t) => t.name === relatedTable)
    return refused(related, 'create') ? [[field.name, false] as const] : []
  })
  return {
    ...(refused(ctx.table, 'create') && { _canCreate: false }),
    ...(refused(ctx.table, 'update') && { _canUpdate: false }),
    ...(refused(ctx.table, 'delete') && { _canDelete: false }),
    ...(!hasExportPermissionForRoles(ctx.table, [GUEST_USER_ID], ctx.app) && { _canExport: false }),
    ...(relatedRefused.length > 0 && { _canCreateRelated: Object.fromEntries(relatedRefused) }),
  }
}

/**
 * Stamp the render-time write-permission gates into a table component's
 * props, where the session role is known and the island's is not.
 *
 * `_canCreate` (a pages datatable spec) offers the toolbar "Nouvel
 * enregistrement" affordance only when the current role may create — absent,
 * not disabled, otherwise: anti-enumeration.
 *
 * `_canUpdate` is the permission-derived default
 * behind a column's `editable`, as its schema annotation says ("default: from
 * table permissions"). It is computed from {@link hasInlineEditDefault} rather
 * than re-derived in the browser for two reasons: the island never receives the
 * session role, so it could not answer `update: ['engineer']` at all; and a
 * second permission model in the client bundle is exactly what the `Permission
 * Evaluator Drift` gate exists to prevent.
 *
 * Both are a no-op for non-data-tables and for the operator console mounted
 * into an app; an app with no `auth` block stamps what its visitor may do
 * ({@link noAuthVisitorWriteGates}). The two
 * absent-value defaults differ, deliberately: create is OFFERED when unknown
 * (full-access model), edit is WITHHELD when unknown (fail-closed).
 *
 * Both carry the caller's GROUPS as well as their role. A grant naming a group
 * (`create: ['group:ops']`) is matched against memberships and never against
 * the role string, so the role alone would leave a group-granted member without
 * a button they are entitled to press. The CRUD form gate in this same layer
 * (`render-page.tsx` → `gateCaller`) forwards them too.
 */
export function withWritePermissionGates(ctx: WriteGateContext): Component {
  if (ctx.component.type !== 'table') return ctx.component
  if (!ctx.app.auth) {
    if (servesMountedOperator(ctx.app)) return ctx.component
    const visitor = noAuthVisitorWriteGates(ctx)
    return rewriteComponent(ctx.component, {
      props: { ...(ctx.component.props ?? {}), ...visitor },
    })
  }
  const gates =
    ctx.session !== undefined
      ? signedInWriteGates(ctx, ctx.session)
      : {
          _canCreate: false,
          _canUpdate: false,
          _canDelete: false,
          _canExport: hasExportPermissionForRoles(ctx.table, [SIGNED_OUT_VISITOR_ROLE], ctx.app),
          _canCreateRelated: Object.fromEntries(
            Object.keys(relatedCreateGates(ctx)).map((name) => [name, false])
          ),
        }
  return rewriteComponent(ctx.component, { props: { ...(ctx.component.props ?? {}), ...gates } })
}

/**
 * The export courtesy of every OTHER component drawing a table's records (a
 * list, a board, a gallery, a calendar, a card, a record drawer): `_canExport:
 * false` when its reader is outside the table's export audience, so the page
 * refuses its copy and leaves its records out of the print exactly as a grid's.
 * A grid carries it with its write gates ({@link withWritePermissionGates}).
 */
export function withExportCourtesy(
  component: Component,
  ctx: { readonly app: App; readonly session: SessionInfo | undefined }
): Component {
  if (component.type === 'table') return component
  const binding = (component as { readonly dataSource?: { readonly table?: unknown } }).dataSource
  const table = ctx.app.tables?.find((candidate) => candidate.name === binding?.table)
  if (table === undefined || table.permissions?.export === undefined) return component
  const roles = exportCourtesyRoles(ctx.session)
  if (hasExportPermissionForRoles(table, roles, ctx.app)) return component
  return rewriteComponent(component, { props: { ...(component.props ?? {}), _canExport: false } })
}

/** The roles an export courtesy is judged on: the session's, else the signed-out visitor's. */
const exportCourtesyRoles = (session: SessionInfo | undefined): readonly string[] =>
  session === undefined ? [SIGNED_OUT_VISITOR_ROLE] : writeGateRoles(session)
