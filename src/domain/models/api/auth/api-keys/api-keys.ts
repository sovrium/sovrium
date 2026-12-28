/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'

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

/** The most records, and the most automations, one key may name. */
const MAX_NAMED_RECORDS = 100
const MAX_NAMED_AUTOMATIONS = 50

const appearsOnce = (what: string) =>
  Schema.makeFilter((names: ReadonlyArray<string>) =>
    new Set(names).size === names.length ? undefined : `each ${what} may appear only once`
  )

const nonEmpty = (description: string) =>
  Schema.String.annotate({ description }).check(Schema.isMinLength(1))

const apiKeyRecordsSchema = Schema.Struct({
  table: nonEmpty('The table the named records belong to'),
  ids: Schema.Array(nonEmpty('Id of one record the key may reach'))
    .annotate({ description: 'The records of that table the key may reach' })
    .check(Schema.isMinLength(1), Schema.isMaxLength(MAX_NAMED_RECORDS), appearsOnce('record')),
}).annotate({
  description:
    'Limits the key to these records of one table and to the records linking directly to them. A table common to every organisation stays readable; every other table, and every other record, answers 404. The limit follows the key into the runs it starts',
})

const apiKeyAutomationsSchema = Schema.Array(nonEmpty('Name of one automation the key may start'))
  .annotate({
    description:
      'Limits what the key may change to starting these automations: every other write answers 404. It keeps reading what its owner reads, within the other limits',
  })
  .check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_NAMED_AUTOMATIONS),
    appearsOnce('automation')
  )

const apiKeyOrganizationSchema = nonEmpty(
  'Id of the one organisation the key works in, for an app serving several'
)

/** A read key changes nothing, so it starts nothing: naming automations beside it says two things. */
const readKeyStartsNothing = Schema.makeFilter(
  (scope: { readonly access?: string | undefined; readonly automations?: unknown }) =>
    scope.access === 'read' && scope.automations !== undefined
      ? "a key with access 'read' starts no automation: leave automations out, or use access 'full'"
      : undefined
)

/** What a key may be limited to when it is asked for; its organisation is chosen apart. */
const requestedLimits = {
  access: optionalField(
    Schema.Literals(apiKeyAccessLevels).annotate({
      description:
        "'read': the key reads what its owner reads and changes nothing, on every route and MCP tool. 'full' (default): the key acts with its owner's whole role",
    })
  ),
  surfaces: optionalField(apiKeySurfaceListSchema),
  records: optionalField(apiKeyRecordsSchema.annotate(strictKeysAnnotation())),
  automations: optionalField(apiKeyAutomationsSchema),
}

/**
 * The optional `scope` of `POST /api/auth/api-key/create`. A scope only
 * narrows the owner's live role: it never grants what the role does not, and
 * it cannot be changed once the key exists.
 *
 * `organization` left out is the owner's active organisation, in an app serving
 * several; any other app refuses the member with 400. A name it does not have
 * is refused, down to the records it names; `{}` asks for no limit.
 *
 * @public
 */
export const apiKeyScopeSchema = Schema.Struct({
  ...requestedLimits,
  organization: optionalField(apiKeyOrganizationSchema),
})
  .annotate(strictKeysAnnotation('ApiKeyScope'))
  .check(readKeyStartsNothing)

/** @public */
export type ApiKeyScope = Schema.Schema.Type<typeof apiKeyScopeSchema>

/**
 * The limits a program asks for when it starts a sign-in from the binary
 * (`key_scope` of `POST /api/auth/device/code`). It names no organisation: the
 * person chooses it on the approval page.
 *
 * @public
 */
export const requestedKeyScopeSchema = Schema.Struct(requestedLimits)
  .annotate(strictKeysAnnotation('RequestedKeyScope'))
  .check(readKeyStartsNothing)

/** @public */
export type RequestedKeyScope = Schema.Schema.Type<typeof requestedKeyScopeSchema>

/**
 * A key's scope as the create answer, `list` and `get` return it: `access` and
 * `surfaces` written out, the defaults included for a key minted without a
 * scope; the three limits present only on a key that has them.
 *
 * @public
 */
export const apiKeyScopeAnswerSchema = Schema.Struct({
  access: Schema.Literals(apiKeyAccessLevels).annotate({
    description: "What the key may do: 'read' or 'full'",
  }),
  surfaces: apiKeySurfaceListSchema,
  organization: optionalField(apiKeyOrganizationSchema),
  records: optionalField(apiKeyRecordsSchema),
  automations: optionalField(apiKeyAutomationsSchema),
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
