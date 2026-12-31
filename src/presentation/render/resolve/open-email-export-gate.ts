/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  hasExportPermissionForRoles,
  hasReadPermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import {
  openEmailExportActionOf,
  resolveEmailExportAction,
  type EmailExportAction,
} from '@/domain/models/app/pages/page-email-export-service'
import { writeGateRoles } from '@/domain/models/app/pages/record-create-offer-service'
import { isOutgoingEmailConfigured } from '@/domain/models/process-env/email-transport'
import { renderEnv } from '@/presentation/render/page/render-env'
import type { OpenImportGateContext } from './open-import-gate'

/**
 * The render-time gate of an `openEmailExport` button: drawn only for a
 * signed-in reader whom the table's `export` permission admits (its read
 * audience when omitted), and only when its table and view resolve as the
 * route resolves a send (`page-email-export-service.ts`, the one reading both
 * share). A disabled button would still tell her the table exists; the route
 * answers 404 to anyone this gate leaves the button out for, and on an
 * instance that sends no mail, where no button is drawn either. A mounted
 * console page renders without a session, so there it is never drawn.
 */

export type { EmailExportAction }

/** The `openEmailExport` action a node carries, as its route reads it. */
export const openEmailExportAction = (node: unknown): EmailExportAction | undefined =>
  openEmailExportActionOf(node)

/** Keep every node but an `openEmailExport` button its reader may not use. */
export function isOpenEmailExportAdmitted(node: unknown, ctx: OpenImportGateContext): boolean {
  const action = openEmailExportActionOf(node)
  if (action === undefined) return true
  if (ctx.session === undefined || ctx.granted !== undefined) return false
  // An instance that sends no mail draws no button its route would refuse.
  if (!isOutgoingEmailConfigured(renderEnv())) return false
  const target = resolveEmailExportAction(ctx.app, action)
  const roles = writeGateRoles(ctx.session)
  return (
    target !== undefined &&
    hasReadPermissionForRoles(target.table, roles, ctx.app) &&
    hasExportPermissionForRoles(target.table, roles, ctx.app)
  )
}
