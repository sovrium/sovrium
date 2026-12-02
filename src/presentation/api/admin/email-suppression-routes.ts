/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `DELETE /api/admin/email/suppressions` with `{ address, category?, force? }`:
 * an admin puts an address back on a list. The address travels in the body,
 * never the URL, which reaches access logs. A `bounce` or `complaint` entry is
 * lifted only with `force: true`; without it the answer is `409` naming the
 * reason, and nothing is lifted.
 *
 * Administrators only (the guard is in `admin-route-guards.ts`, the write in
 * `admin-editor-writes.ts`): anyone else receives the 404 every admin route
 * gives a stranger. A lift that took an entry off writes one audit entry
 * naming the admin and the category, never the address. The suppression list
 * is not a record any page reads, so the route writes no receipt.
 */

import { Effect } from 'effect'
import { liftEmailSuppression } from '@/application/use-cases/automations/email-suppression-lift'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  liftEmailSuppressionRequestSchema,
  liftEmailSuppressionResponseSchema,
} from '@/domain/models/api/admin/email/suppressions'
import { emitAuditEventAs } from '@/presentation/api/admin/audit-events'
import { conflict, validationError } from '@/presentation/api/runtime/auth-helpers'
import { decodeJsonBody } from '@/presentation/api/runtime/request-body'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import type { ContextWithSession } from '@/presentation/api/middleware/auth'
import type { Context, Hono } from 'hono'

const SUPPRESSIONS_PATH = '/api/admin/email/suppressions'

/** One address, nothing else: no list, no display name, no spaces. */
const SINGLE_ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/

const actorOf = (c: Context): string => (c as ContextWithSession).var.session?.userId ?? ''

async function handleLift(c: Context): Promise<Response> {
  const { decoded } = await decodeJsonBody(c, liftEmailSuppressionRequestSchema)
  const address = decoded.success ? decoded.data.address.trim() : ''
  if (!decoded.success || !SINGLE_ADDRESS.test(address)) {
    return validationError(c, [{ field: 'address', message: 'Name exactly one address to lift' }])
  }
  const category = decoded.data.category ?? null
  const forced = decoded.data.force === true
  const program = Effect.gen(function* () {
    const outcome = yield* liftEmailSuppression({
      address,
      ...(category === null ? {} : { category }),
      force: forced,
    })
    if (outcome.kind === 'refused') {
      return conflict(c, `The address has a ${outcome.reason} entry: send force: true to lift it`)
    }
    if (outcome.lifted > 0) {
      yield* emitAuditEventAs(actorOf(c), {
        action: AUDIT_ACTIONS.EMAIL_SUPPRESSION_LIFTED,
        resourceId: category ?? '*',
        severity: 'info',
        result: 'success',
        metadata: { category, lifted: outcome.lifted, reasons: outcome.reasons, forced },
      })
    }
    return shapedJson(c, { lifted: outcome.lifted, category }, liftEmailSuppressionResponseSchema)
  })
  return runHandlerEffect(c, answerFailures(c, program))
}

/** Chain the route; its guard and its editor-only listing live with the other admin guards. */
export const chainEmailSuppressionAdminRoutes = <T extends Hono>(honoApp: T): T => {
  honoApp.delete(SUPPRESSIONS_PATH, (c) => handleLift(c))
  return honoApp
}
