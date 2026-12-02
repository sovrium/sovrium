/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Received email, exported or erased by its sender's address.
 *
 *  - `POST /api/admin/inbound-mail/export` with `{ address }`, so no address
 *    reaches an access log — every message stored from
 *    that address, oldest first, with its stored attachments, never a body;
 *  - `POST /api/admin/inbound-mail/erase` with `{ address }` — hard-deletes
 *    those messages, the files they stored and the runs they started.
 *
 * Administrators only: anyone else, signed in or not, receives the 404 every
 * admin route gives a stranger. Each act writes one audit entry holding its
 * counts, never the address: the trail outlives the erasure. The console
 * shows neither; they are data operations on the admin API.
 */

import { Effect } from 'effect'
import {
  eraseInboundEmailFrom,
  exportInboundEmailFrom,
} from '@/application/use-cases/automations/inbound-email-ledger'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  adminInboundEmailEraseRequestSchema,
  adminInboundEmailExportRequestSchema,
  adminInboundEmailEraseResponseSchema,
  adminInboundEmailExportResponseSchema,
} from '@/domain/models/api/automations/ingest/inbound-email'
import { emitAuditEventAs } from '@/presentation/api/admin/audit-events'
import { requireAdminEditor, type ContextWithSession } from '@/presentation/api/middleware/auth'
import { validationError } from '@/presentation/api/runtime/auth-helpers'
import { decodeJsonBody } from '@/presentation/api/runtime/request-body'
import { respondWith, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

const EXPORT_PATH = '/api/admin/inbound-mail/export'
const ERASE_PATH = '/api/admin/inbound-mail/erase'

/** The resource every entry names: the received mail, never an address. */
const RESOURCE_ID = 'inbound-mail'

const actorOf = (c: Context): string => (c as ContextWithSession).var.session?.userId ?? ''

/** An address as both routes read it. */
const addressOf = (raw: string | undefined): string | undefined => {
  const address = (raw ?? '').trim().toLowerCase()
  return address.length >= 3 && address.length <= 254 ? address : undefined
}

async function handleExport(c: Context): Promise<Response> {
  const { decoded } = await decodeJsonBody(c, adminInboundEmailExportRequestSchema)
  const address = decoded.success ? addressOf(decoded.data.address) : undefined
  if (address === undefined) {
    return validationError(c, [{ field: 'address', message: 'Name the sender address to export' }])
  }
  const program = Effect.gen(function* () {
    const messages = yield* exportInboundEmailFrom(address)
    yield* emitAuditEventAs(actorOf(c), {
      action: AUDIT_ACTIONS.INBOUND_MAIL_EXPORTED,
      resourceId: RESOURCE_ID,
      severity: 'info',
      result: 'success',
      metadata: { messages: messages.length },
    })
    c.header('Cache-Control', 'no-store')
    return { address, messages }
  })
  return runHandlerEffect(c, respondWith(c, program, adminInboundEmailExportResponseSchema))
}

async function handleErase(c: Context): Promise<Response> {
  const { decoded } = await decodeJsonBody(c, adminInboundEmailEraseRequestSchema)
  const address = decoded.success ? addressOf(decoded.data.address) : undefined
  if (address === undefined) {
    return validationError(c, [{ field: 'address', message: 'Name the sender address to erase' }])
  }
  const program = Effect.gen(function* () {
    const erased = yield* eraseInboundEmailFrom(address)
    yield* emitAuditEventAs(actorOf(c), {
      action: AUDIT_ACTIONS.INBOUND_MAIL_ERASED,
      resourceId: RESOURCE_ID,
      severity: 'warning',
      result: 'success',
      metadata: erased,
    })
    return { erased }
  })
  return runHandlerEffect(c, respondWith(c, program, adminInboundEmailEraseResponseSchema))
}

/** Chain the two routes, behind the admin tier and, for both, the full administrator. */
export const chainInboundMailAdminRoutes = <T extends Hono>(honoApp: T, app: App): T => {
  honoApp
    .use(EXPORT_PATH, requireAdminEditor(app))
    .use(ERASE_PATH, requireAdminEditor(app))
    .post(EXPORT_PATH, (c) => handleExport(c))
    .post(ERASE_PATH, (c) => handleErase(c))
  return honoApp
}
