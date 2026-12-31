/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import {
  DENY_WHEN_UNDECLARED,
  evaluatePermission,
  permits,
  SIGNED_OUT_VISITOR_ROLE,
  toPermissionValue,
} from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { judgeTableExportGrant } from '@/domain/models/app/auth/table-read-grant-service'
import { matchDeclaredLanguage } from '@/domain/models/app/languages/declared-language-match-service'
import {
  openPrintActionOf,
  resolvePrintAction,
  type PrintAction,
} from '@/domain/models/app/pages/page-print-service'
import { writeGateRoles } from '@/domain/models/app/pages/record-create-offer-service'
import type { OpenImportGateContext } from './open-import-gate'
import type { Languages } from '@/domain/models/app/languages'

/**
 * The render-time gate of an `openPrint` button and menu item: drawn exactly
 * for a reader the print document's route admits. Its table and view resolve
 * as the route resolves them (`page-print-service.ts`); the table's `read` and
 * `export` grants admit her (`judgeTableExportGrant`, the route's verdict);
 * and a view's own read grant admits her (`viewReadAdmits`, the route's view
 * gate), with the same caller: her role and groups when she is signed in, the
 * signed-out visitor on an app with no `auth` block. On an app with sign-in a
 * signed-out visitor is asked for a session by every table route, so no button
 * is drawn for her. A mounted console page renders without a session, so
 * there it is never drawn.
 */

export type { PrintAction }

/** The `openPrint` action a node carries. */
export const openPrintAction = (node: unknown): PrintAction | undefined => openPrintActionOf(node)

/** Who the route reads the document as: her role and groups, or the signed-out visitor. */
interface PrintCaller {
  readonly role: string
  readonly groups: readonly string[]
  readonly signedOut: boolean
}

/** The caller the route reads the document as, or `undefined` when it answers her no document. */
const printCallerOf = (ctx: OpenImportGateContext): PrintCaller | undefined => {
  if (ctx.session !== undefined)
    return { role: ctx.session.role, groups: ctx.session.groups ?? [], signedOut: false }
  return servesNoAuthVisitor(ctx.app)
    ? { role: SIGNED_OUT_VISITOR_ROLE, groups: [], signedOut: true }
    : undefined
}

/**
 * Whether a view's own grant admits the caller, as the route's view gate
 * judges it: a view with no `permissions` inherits its table's read,
 * `public: true` opens it, and a `read` rule is evaluated with an admin
 * outranking a role list; a signed-out visitor is no signed-in caller.
 */
const viewGrantAdmits = (
  view: { readonly permissions?: unknown },
  caller: PrintCaller,
  ctx: OpenImportGateContext
): boolean => {
  const { permissions } = view
  if (permissions === undefined || permissions === null) return true
  if (typeof permissions === 'object' && 'public' in permissions)
    return (permissions as { readonly public?: unknown }).public === true
  const asked = caller.signedOut
    ? undefined
    : {
        role: caller.role,
        groups: caller.groups,
        adminEquivalent: isAdminEquivalent(caller.role, ctx.app),
      }
  return permits(
    evaluatePermission(
      toPermissionValue((permissions as { readonly read?: unknown }).read),
      asked,
      {
        whenUndeclared: DENY_WHEN_UNDECLARED,
        adminOverride: 'admin-outranks-role-list',
      }
    )
  )
}

/**
 * The table's read and `export` grants, by the route's own export verdict
 * (`judgeTableExportGrant`): a signed-in reader with her roles and groups, a
 * visitor of an app with no sign-in as the guest the route reads her as. An
 * unset `export` admits everyone who may read, for both.
 */
const exports = (
  table: Parameters<typeof judgeTableExportGrant>[0],
  caller: PrintCaller,
  ctx: OpenImportGateContext
): boolean => {
  const exporter = caller.signedOut
    ? { effectiveRoles: [GUEST_USER_ID], signedOut: true }
    : { effectiveRoles: writeGateRoles(ctx.session), signedOut: false }
  return judgeTableExportGrant(table, exporter, ctx.app)._tag === 'Allowed'
}

/** Whether the reader may print what `action` names, as the route judges her. */
export const mayPrint = (action: PrintAction, ctx: OpenImportGateContext): boolean => {
  if (ctx.granted !== undefined) return false
  const target = resolvePrintAction(ctx.app, action)
  const caller = printCallerOf(ctx)
  if (target === undefined || caller === undefined) return false
  if (!exports(target.table, caller, ctx)) return false
  return target.view === undefined || viewGrantAdmits(target.view, caller, ctx)
}

/** Keep every node but an `openPrint` button its reader may not use. */
export function isOpenPrintAdmitted(node: unknown, ctx: OpenImportGateContext): boolean {
  const action = openPrintActionOf(node)
  return action === undefined || mayPrint(action, ctx)
}

/**
 * The language code a print link carries for a page drawn in `pageLang`: the
 * declared language it names (`matchDeclaredLanguage`), else the app's
 * default; on an app declaring no languages, the page's language as it is.
 */
export const printLanguageCode = (
  pageLang: string | undefined,
  languages: Languages | undefined
): string | undefined =>
  languages === undefined
    ? pageLang
    : (matchDeclaredLanguage(pageLang, languages)?.code ?? languages.default)

/**
 * The address of the print document an action opens: the table as the action
 * names it, its view and set-up keys as query parameters, and the page's
 * language as `lang`.
 */
export const openPrintHref = (action: PrintAction, lang: string | undefined): string => {
  const query = new URLSearchParams({
    ...(action.view === undefined ? {} : { view: action.view }),
    ...action.setup,
    ...(lang === undefined ? {} : { lang }),
  }).toString()
  return `/api/tables/${encodeURIComponent(action.table)}/print${query === '' ? '' : `?${query}`}`
}

/** `action` naming its view by the resolved view's id, as the route resolves it first. */
const byViewId = (action: PrintAction, ctx: OpenImportGateContext): PrintAction => {
  const view = resolvePrintAction(ctx.app, action)?.view
  return view === undefined ? action : { ...action, view: String(view.id) }
}

/** A button's `openPrint` action, its view named by id; any other node by reference. */
const withViewId = (node: object, ctx: OpenImportGateContext): object => {
  const action = openPrintActionOf(node)
  if (action?.view === undefined) return node
  const { action: authored } = node as { readonly action: object }
  return { ...node, action: { ...authored, view: byViewId(action, ctx).view } }
}

/**
 * A node's `openPrint` actions as the reader is drawn them: a button's names
 * its view by id; a menu's rows are left out for a reader the document
 * refuses, and each kept one is drawn as a link opening the document in a new
 * tab, as a button's is, in the page's language. A node holding none is
 * returned by reference.
 */
export function gatePrintActions(
  node: object,
  ctx: OpenImportGateContext & { readonly lang?: string }
): object {
  const gated = withViewId(node, ctx)
  const { menuItems } = gated as { readonly menuItems?: unknown }
  if (!Array.isArray(menuItems) || !menuItems.some((item) => openPrintActionOf(item) !== undefined))
    return gated
  return {
    ...gated,
    menuItems: menuItems.flatMap((item: unknown) => {
      const action = openPrintActionOf(item)
      if (action === undefined) return [item]
      if (!mayPrint(action, ctx)) return []
      const lang = printLanguageCode(ctx.lang, ctx.app.languages)
      const path = openPrintHref(byViewId(action, ctx), lang)
      return [{ ...(item as object), action: { type: 'navigate', path, openInNewTab: true } }]
    }),
  }
}
