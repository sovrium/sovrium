/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The end of a customer organisation over HTTP, in an app declaring
 * `auth.organizations`:
 *
 * - `POST /api/organizations/:id/close`: close it, as an owner, by typing its
 *   name again.
 * - `GET /api/organizations/:id/export`: all of it as one ZIP, for an owner.
 *
 * Chained by `organization-routes.ts`, behind the same session middleware. A
 * visitor gets 401; whoever does not own it, and every API key, gets the 404
 * of an organisation that does not exist; 400 says the name typed is another.
 */

import { Effect } from 'effect'
import { closeOwnOrganization } from '@/application/use-cases/auth/close-organization'
import { exportOwnOrganization } from '@/application/use-cases/auth/export-organization'
import { roadRecordWriter } from '@/application/use-cases/signatures/road-record-writer'
import {
  closeOrganizationRequestSchema,
  closeOrganizationResponseSchema,
} from '@/domain/models/api/auth/organizations'
import { badRequest, notFound } from '@/presentation/api/runtime/auth-helpers'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { streamedDownload } from '@/presentation/api/runtime/streamed-download'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { requirePerson } from './organization-caller'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/** `POST /api/organizations/:id/close`. */
const handleClose = async (c: Context, app: App): Promise<Response> => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  const body = await validateRequest(c, closeOrganizationRequestSchema)
  if (!body.success) return body.response
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(
        closeOwnOrganization(
          { app, writer: roadRecordWriter },
          caller.session.userId,
          c.req.param('id') ?? '',
          body.data.name
        ),
        (outcome) => {
          switch (outcome.kind) {
            case 'absent':
              return notFound(c)
            case 'other-name':
              return badRequest(c, 'Type the name of the organisation to close it')
            case 'closed':
              return shapedJson(
                c,
                { closedAt: outcome.closedAt.toISOString() },
                closeOrganizationResponseSchema
              )
          }
        }
      )
    )
  )
}

/** `GET /api/organizations/:id/export`. */
const handleExport = (c: Context, app: App): Promise<Response> | Response => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.flatMap(
        exportOwnOrganization(app, caller.session.userId, c.req.param('id') ?? ''),
        (archive) =>
          archive === undefined
            ? Effect.succeed(notFound(c))
            : streamedDownload(c, archive.bytes, {
                'Content-Type': 'application/zip',
                'Content-Disposition': `attachment; filename="${archive.fileName}"`,
                'Cache-Control': 'no-store',
              })
      )
    )
  )
}

/** Chain them; the caller has already checked that the app serves organisations. */
export const chainOrganizationLifecycleRoutes = (honoApp: Hono, app: App): Hono =>
  honoApp
    .post('/api/organizations/:id/close', (c) => handleClose(c, app))
    .get('/api/organizations/:id/export', (c) => handleExport(c, app))
