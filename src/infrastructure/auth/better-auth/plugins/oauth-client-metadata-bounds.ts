/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError, createAuthMiddleware } from 'better-auth/api'
import {
  CLIENT_METADATA_BOUND_WORDS,
  clientMetadataBreach,
} from '@/domain/models/app/auth/oauth-client-metadata-validation'
import type { BetterAuthPlugin } from 'better-auth'

/**
 * The bounds on what a client says about itself, held where a client is
 * written through the OAuth server's own endpoints: the RFC 7591 registration,
 * and the signed-in owner's create and update. A client above a bound is
 * refused `400 invalid_client_metadata` before the provider runs, so nothing
 * is stored, and the answer names the field, never the value sent.
 *
 * A client identified by its metadata document is held to the same bounds in
 * the transport that fetches the document (`client-metadata-fetch.ts`).
 */

/** Where each endpoint carries the client's metadata in its body. */
const METADATA_OF: ReadonlyMap<string, (body: Readonly<Record<string, unknown>>) => unknown> =
  new Map([
    ['/oauth2/register', (body) => body],
    ['/oauth2/create-client', (body) => body],
    ['/oauth2/update-client', (body) => body['update']],
  ])

/** The refusal of a client's metadata that breaks a bound, or `undefined` when it keeps them. */
export const clientMetadataRefusal = (path: string, body: unknown): APIError | undefined => {
  const metadataOf = METADATA_OF.get(path)
  if (metadataOf === undefined || typeof body !== 'object' || body === null) return undefined
  const metadata = metadataOf(body as Readonly<Record<string, unknown>>)
  if (typeof metadata !== 'object' || metadata === null) return undefined
  const breach = clientMetadataBreach(metadata as Readonly<Record<string, unknown>>)
  return breach === undefined
    ? undefined
    : new APIError('BAD_REQUEST', {
        error: 'invalid_client_metadata',
        error_description: CLIENT_METADATA_BOUND_WORDS[breach],
      })
}

/** The plugin holding the bounds before the provider's client endpoints. */
export const buildOauthClientMetadataBoundsPlugin = (): BetterAuthPlugin => ({
  id: 'sovrium-oauth-client-metadata-bounds',
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path !== undefined && METADATA_OF.has(ctx.path),
        handler: createAuthMiddleware(async (ctx) => {
          const refusal = clientMetadataRefusal(ctx.path ?? '', ctx.body)
          if (refusal !== undefined) throw refusal
        }),
      },
    ],
  },
})
