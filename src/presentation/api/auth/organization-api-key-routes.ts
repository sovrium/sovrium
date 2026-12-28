/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The API keys working in a customer organisation, over HTTP:
 *
 * - `GET /api/organizations/:id/api-keys`: each with its holder and limits,
 *   never its text, for its owners. With `?holder=me`, the caller's own, for
 *   any of its people.
 * - `DELETE /api/organizations/:id/api-keys/:keyId`: end one at once, for its
 *   owners.
 *
 * Chained by `organization-routes.ts`, behind the same session middleware. A
 * visitor gets 401; anybody else, an API key included, gets the 404 of an
 * organisation that does not exist.
 */

import { Effect } from 'effect'
import {
  listOrganizationApiKeys,
  revokeOrganizationApiKey,
} from '@/application/use-cases/auth/organization-api-keys'
import {
  organizationApiKeysQuerySchema,
  organizationHeldApiKeysResponseSchema,
} from '@/domain/models/api/auth/organization-surfaces'
import { successResponseSchema } from '@/domain/models/api/common'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { decodeOrValidationResponse } from '@/presentation/api/runtime/effect-validator'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { requirePerson } from './organization-caller'
import type { Context, Hono } from 'hono'

const organizationOf = (c: Context): string => c.req.param('id') ?? ''

/** `GET /api/organizations/:id/api-keys`. */
const handleList = (c: Context): Promise<Response> | Response => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  const asked = decodeOrValidationResponse(
    c,
    organizationApiKeysQuerySchema,
    c.req.query(),
    'query'
  )
  if (asked instanceof Response) return asked
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(
        listOrganizationApiKeys(caller.session.userId, organizationOf(c), asked),
        (keys) =>
          keys === undefined
            ? notFound(c)
            : shapedJson(c, keys, organizationHeldApiKeysResponseSchema)
      )
    )
  )
}

/** `DELETE /api/organizations/:id/api-keys/:keyId`. */
const handleRevoke = (c: Context): Promise<Response> | Response => {
  const caller = requirePerson(c)
  if (!caller.ok) return caller.response
  const target = { organizationId: organizationOf(c), keyId: c.req.param('keyId') ?? '' }
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.map(revokeOrganizationApiKey(caller.session.userId, target), (revoked) =>
        revoked ? shapedJson(c, { success: true }, successResponseSchema) : notFound(c)
      )
    )
  )
}

/** Chain them. The caller has checked that the app serves organisations. */
export const chainOrganizationApiKeyRoutes = (honoApp: Hono): Hono =>
  honoApp
    .get('/api/organizations/:id/api-keys', (c) => handleList(c))
    .delete('/api/organizations/:id/api-keys/:keyId', (c) => handleRevoke(c))
