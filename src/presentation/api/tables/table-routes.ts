/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Schema } from 'effect'
import { createListTablesProgram } from '@/application/use-cases/tables/list-tables-program'
import {
  createGetTableProgram,
  createGetPermissionsProgram,
} from '@/application/use-cases/tables/table-operations'
import { getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  getTableResponseSchema,
  getTablePermissionsResponseSchema,
} from '@/domain/models/api/tables/tables'
import { listWebhooksResponseSchema } from '@/domain/models/api/tables/webhooks'
import { getSessionContext, getTableContext } from '@/presentation/api/runtime/context-helpers'
import { respondWith, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { handleAiDrafts } from './ai-drafts-handler'
import { handleAiSummary } from './ai-summary-handler'
import { handleEmailExport } from './export-email-handler'
import { handleExportTableCsv } from './export-handlers'
import { handlePrintDocument } from './print-handler'
import { handleAskProposals, handleDismissProposals } from './proposal-handlers'
import { refuseTableWithNoReaderRow } from './readable-table-gate'
import { resolveAccessRolesFor } from './row-level-guard'
import { resolveTableReadCaller } from './table-read-caller'
import {
  denyUnlessWebhookAdmin,
  handleGetDelivery,
  handleListDeliveries,
  handleRetryDelivery,
  handleTestWebhook,
} from './webhook-delivery-handlers'
import type { App } from '@/domain/models/app'
import type { PageSessionReader } from '@/presentation/api/middleware/page-press-reader'
import type { Context, Hono } from 'hono'

// Handler for GET /api/tables
// Note: This route doesn't have :tableId, so validateTable/enrichUserRole don't run.
// With `auth`, requireAuth guarantees a session; without it no session is ever
// mounted and every caller is the guest, as on the records routes.
function handleListTables(c: Context, app: App) {
  const session = app.auth === undefined ? undefined : getSessionContext(c)
  const program = Effect.gen(function* () {
    const [userRole, userGroups]: readonly [string, readonly string[]] =
      session === undefined
        ? ['guest', []]
        : yield* Effect.all([getUserRole(session.userId, app), getUserGroups(session.userId)], {
            concurrency: 'unbounded',
          })
    // The `user_access` roles the records route adds on a table with row-level
    // rules, so the list names exactly the tables those records admit.
    const accessRoles = yield* resolveAccessRolesFor(session, app.tables ?? [])
    const reader =
      session === undefined ? undefined : { session, role: userRole, groups: userGroups }
    const result = yield* createListTablesProgram(
      { role: userRole, groups: userGroups, accessRoles },
      app,
      reader
    )
    return decodeOrThrow(Schema.Array(Schema.Unknown))(result)
  })

  return runHandlerEffect(c, respondWith(c, program))
}

// Handler for GET /api/tables/:tableId
function handleGetTable(c: Context, app: App) {
  // Session, tableId, and userRole are guaranteed by middleware chain
  const { session, tableName, tableId, userRole, userGroups } = getTableContext(c)

  const program = Effect.gen(function* () {
    const caller = yield* resolveTableReadCaller(app, { session, tableName, userRole, userGroups })
    const result = yield* createGetTableProgram(tableId, app, caller)
    const validated = decodeOrThrow(getTableResponseSchema)(result)
    // Return the table object directly (unwrapped) to match test expectations
    return validated.table
  })

  return runHandlerEffect(c, respondWith(c, program))
}

// Handler for GET /api/tables/:tableId/webhooks
// Lists the outgoing webhook configurations declared on a table, to admins
// only (every other caller gets the missing-table 404). Webhook secrets are
// stripped from the response so auth credentials never leak.
function handleListWebhooks(c: Context, app: App) {
  const denied = denyUnlessWebhookAdmin(c, app)
  if (denied) return denied
  const { tableId } = getTableContext(c)
  const table = app.tables?.find((t) => t.name === tableId)
  const webhooks = (table?.webhooks ?? []).map((webhook) => ({
    name: webhook.name,
    url: webhook.url,
    events: webhook.events,
    enabled: webhook.enabled !== false,
  }))
  return shapedJson(c, { webhooks }, listWebhooksResponseSchema)
}

// Handler for GET /api/tables/:tableId/permissions
function handleGetPermissions(c: Context, app: App) {
  // Session, tableId, and userRole are guaranteed by middleware chain. The
  // caller is resolved as the records route resolves her — assignment roles
  // included on a table with row-level rules — so the map admits whom they do.
  const { session, tableName, tableId, userRole, userGroups } = getTableContext(c)

  const program = Effect.gen(function* () {
    const caller = yield* resolveTableReadCaller(app, { session, tableName, userRole, userGroups })
    const result = yield* createGetPermissionsProgram(tableId, app, caller)
    return decodeOrThrow(getTablePermissionsResponseSchema)(result)
  })

  return runHandlerEffect(c, respondWith(c, program))
}

export function chainTableRoutesMethods<T extends Hono>(
  honoApp: T,
  app: App,
  getSession?: PageSessionReader
) {
  return (
    honoApp
      .get('/api/tables', (c) => handleListTables(c, app))
      .get('/api/tables/:tableId', refuseTableWithNoReaderRow(app), (c) => handleGetTable(c, app))
      .get('/api/tables/:tableId/permissions', refuseTableWithNoReaderRow(app), (c) =>
        handleGetPermissions(c, app)
      )
      .get('/api/tables/:tableId/webhooks', (c) => handleListWebhooks(c, app))
      .get('/api/tables/:tableId/webhooks/:webhookName/deliveries', (c) =>
        handleListDeliveries(c, app)
      )
      .get('/api/tables/:tableId/webhooks/:webhookName/deliveries/:deliveryId', (c) =>
        handleGetDelivery(c, app)
      )
      .post('/api/tables/:tableId/webhooks/:webhookName/deliveries/:deliveryId/retry', (c) =>
        handleRetryDelivery(c, app)
      )
      .post('/api/tables/:tableId/webhooks/:webhookName/test', (c) => handleTestWebhook(c, app))
      // A table whose list admits the caller no row answers as a missing one
      // whatever the export asks — before its query, or a row rule matching
      // nothing, shapes an empty file.
      .get('/api/tables/:tableId/export', refuseTableWithNoReaderRow(app), (c) =>
        handleExportTableCsv(c, app)
      )
      // The same export, drawn as a document to print from a page (`openPrint`),
      // refused exactly as the download is.
      .get('/api/tables/:tableId/print', refuseTableWithNoReaderRow(app), (c) =>
        handlePrintDocument(c, app)
      )
      // The same export, emailed as a file from a page (`openEmailExport`).
      .post('/api/tables/:tableId/export/email', (c) => handleEmailExport(c, app, getSession))
      // A view summarised by an agent from a page (`openAiSummary`), read as the caller's export.
      .post('/api/ai/summaries', (c) => handleAiSummary(c, app, getSession))
      // Records drafted by an agent from a page (`openAiDrafts`); it writes nothing.
      .post('/api/ai/drafts', (c) => handleAiDrafts(c, app, getSession))
      // Proposals of a reviewed AI field asked for existing records, or dismissed.
      .post('/api/tables/:tableId/proposals', (c) => handleAskProposals(c, app))
      .post('/api/tables/:tableId/proposals/dismiss', (c) => handleDismissProposals(c, app))
  )
}
