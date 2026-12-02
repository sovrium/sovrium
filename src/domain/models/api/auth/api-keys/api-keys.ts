/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

// ============================================================================
// Self-service API keys — scope and dead-key trace (auth.apiKeys)
// ============================================================================

/** What a key may do once minted. */
export const apiKeyAccessLevels = ['read', 'full'] as const

/** Where a key authenticates: the REST API under `/api/*`, or the MCP server at `/mcp`. */
export const apiKeySurfaces = ['api', 'mcp'] as const

const apiKeySurfaceListSchema = Schema.Array(
  Schema.Literals(apiKeySurfaces).annotate({
    description: "'api': the REST API under /api/*. 'mcp': the MCP server at /mcp",
  })
)
  .annotate({
    description:
      'Where the key authenticates; elsewhere it answers 401. Each surface at most once, at least one',
  })
  .check(
    Schema.isMinLength(1),
    Schema.makeFilter((surfaces: ReadonlyArray<string>) =>
      new Set(surfaces).size === surfaces.length ? undefined : 'each surface may appear only once'
    )
  )

/**
 * The optional `scope` of `POST /api/auth/api-key/create`. A scope only
 * narrows the owner's live role: it never grants what the role does not, and
 * it cannot be changed once the key exists.
 *
 * @public
 */
export const apiKeyScopeSchema = Schema.Struct({
  access: optionalField(
    Schema.Literals(apiKeyAccessLevels).annotate({
      description:
        "'read': the key reads what its owner reads and changes nothing, on every route and MCP tool. 'full' (default): the key acts with its owner's whole role",
    })
  ),
  surfaces: optionalField(apiKeySurfaceListSchema),
}).annotate({ identifier: 'ApiKeyScope' })

/** @public */
export type ApiKeyScope = Schema.Schema.Type<typeof apiKeyScopeSchema>

/**
 * A key's scope as the create answer, `list` and `get` return it: every member
 * written out, the defaults included for a key minted without a scope.
 *
 * @public
 */
export const apiKeyScopeAnswerSchema = Schema.Struct({
  access: Schema.Literals(apiKeyAccessLevels).annotate({
    description: "What the key may do: 'read' or 'full'",
  }),
  surfaces: apiKeySurfaceListSchema,
}).annotate({ identifier: 'ApiKeyScopeAnswer' })

/** @public */
export type ApiKeyScopeAnswer = Schema.Schema.Type<typeof apiKeyScopeAnswerSchema>

/**
 * One entry of `revokedApiKeys`, which `GET /api/auth/api-key/list?includeRevoked=true`
 * adds beside `apiKeys`: a key that was revoked or expired less than 30 days
 * ago. It never authenticates, and never carries the key or its hash.
 *
 * @public
 */
export const revokedApiKeySchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Identifier the key had' }).check(
    Schema.isMinLength(1)
  ),
  name: Schema.NullOr(Schema.String).annotate({ description: 'Name the key was given' }),
  start: Schema.NullOr(Schema.String).annotate({
    description: 'The first characters of the key, as the key list showed them',
  }),
  reason: Schema.Literals(['revoked', 'expired']).annotate({
    description: "Why the key stopped working: 'revoked' by its owner, or 'expired'",
  }),
  revokedAt: looseIsoDateTime({
    description: 'When the key stopped working; the entry is removed 30 days later',
  }),
  refusedCount: Schema.Number.annotate({
    description: 'How many requests have presented the key since it stopped working',
  }).check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  lastRefusedAt: Schema.NullOr(
    looseIsoDateTime({ description: 'When the last refused request presented the key' })
  ).annotate({ description: 'When the last refused request presented the key; null if none' }),
}).annotate({ identifier: 'RevokedApiKey' })

/** @public */
export type RevokedApiKey = Schema.Schema.Type<typeof revokedApiKeySchema>
