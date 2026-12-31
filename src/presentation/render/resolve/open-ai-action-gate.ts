/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  DENY_WHEN_UNDECLARED,
  evaluatePermission,
  permits,
  toPermissionValue,
} from '@/domain/models/app/auth/permission-evaluation'
import {
  hasCreatePermissionForRoles,
  hasExportPermissionForRoles,
  hasReadPermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  pageAiActionOf,
  resolveAiActionTarget,
  type AiActionKind,
  type AiActionTarget,
  type PageAiAction,
} from '@/domain/models/app/pages/page-ai-action-service'
import { writeGateRoles } from '@/domain/models/app/pages/record-create-offer-service'
import { isQueryView } from '@/domain/models/app/tables/views/view-read-service'
import { isAiProviderConfigured } from '@/domain/models/process-env/ai/ai-providers'
import { renderEnv } from '@/presentation/render/page/render-env'
import type { OpenImportGateContext } from './open-import-gate'

/**
 * The render-time gate of a page's AI buttons (`openAiSummary`,
 * `openAiDrafts`): drawn only for a signed-in person, on an instance with an
 * AI provider, when the button's table, view and agent resolve as its route
 * resolves a request (`page-ai-action-service.ts`, the reading both share),
 * its agent is not disabled, and only for a person who may read and export
 * the table and read the view (a summary) or whom the table lets create
 * records (drafts). The route answers 404 to anyone this gate leaves
 * the button out for. A mounted console page renders without a session, so
 * there it is never drawn.
 */

export type { PageAiAction }

const KINDS: readonly AiActionKind[] = ['openAiSummary', 'openAiDrafts']

/** The page AI action a node carries, of either kind. */
export const openAiAction = (node: unknown): PageAiAction | undefined =>
  KINDS.map((kind) => pageAiActionOf(node, kind)).find((action) => action !== undefined)

/**
 * Whether the view's own grant admits the session, as the summary route judges
 * it: a view with no `permissions` inherits its table's read, `public: true`
 * opens it, and a `read` list is evaluated with an admin outranking it.
 */
const viewGrantAdmits = (
  view: AiActionTarget['view'],
  ctx: OpenImportGateContext,
  tableReads: boolean
): boolean => {
  const permissions: unknown = view?.permissions
  if (permissions === undefined || permissions === null) return tableReads
  if (typeof permissions === 'object' && 'public' in permissions) {
    return (permissions as { readonly public?: unknown }).public === true
  }
  const role = ctx.session?.role ?? ''
  return permits(
    evaluatePermission(
      toPermissionValue((permissions as { readonly read?: unknown }).read),
      {
        role,
        groups: ctx.session?.groups ?? [],
        adminEquivalent: isAdminEquivalent(role, ctx.app),
      },
      { whenUndeclared: DENY_WHEN_UNDECLARED, adminOverride: 'admin-outranks-role-list' }
    )
  )
}

/**
 * {@link viewGrantAdmits} for a view the button names: a view written as a
 * query opens to nobody, whatever it declares, since it is never served as
 * records.
 */
const viewOpens = (
  view: NonNullable<AiActionTarget['view']>,
  ctx: OpenImportGateContext,
  tableReads: boolean
): boolean => !isQueryView(view) && viewGrantAdmits(view, ctx, tableReads)

/** Whether the button's agent is declared, not disabled, and lists the table in its tools. */
const agentLends = (
  action: PageAiAction,
  ctx: OpenImportGateContext,
  target: AiActionTarget
): boolean => {
  const agent = ctx.app.agents?.find((candidate) => candidate.name === action.agent)
  return agent?.enabled !== false && agent?.tools?.tables?.includes(target.table.name) === true
}

/**
 * Whether the button's table and agent resolve, the agent is not disabled, and
 * the reader's roles admit its kind, by the route's own verdict: a summary
 * sends the rows out of the app, so it needs the table's read and `export`
 * grants and the view's own grant; drafts need the table's create grant.
 */
const actionAdmits = (
  action: PageAiAction,
  ctx: OpenImportGateContext,
  roles: readonly string[]
) => {
  const target = resolveAiActionTarget(ctx.app, action)
  if (target === undefined || !agentLends(action, ctx, target)) return false
  if (action.action === 'openAiDrafts') {
    return hasCreatePermissionForRoles(target.table, roles, ctx.app)
  }
  const reads = hasReadPermissionForRoles(target.table, roles, ctx.app)
  return (
    reads &&
    hasExportPermissionForRoles(target.table, roles, ctx.app) &&
    (target.view === undefined || viewOpens(target.view, ctx, reads))
  )
}

/** Keep every node but a page AI button its reader may not use. */
export function isOpenAiActionAdmitted(node: unknown, ctx: OpenImportGateContext): boolean {
  const action = openAiAction(node)
  if (action === undefined) return true
  if (ctx.session === undefined || ctx.granted !== undefined) return false
  if (!isAiProviderConfigured(renderEnv())) return false
  return actionAdmits(action, ctx, writeGateRoles(ctx.session))
}
