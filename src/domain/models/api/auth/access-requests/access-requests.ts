/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'

/**
 * `POST /api/auth/access-requests` body. Every field is read as it comes and
 * judged by the access-request rules (`access-requests-service.ts`), which
 * answer each refusal with its own sentence; a body that is not an object is
 * refused here.
 */
export const makeAccessRequestBodySchema = Schema.Struct({
  kind: Schema.optional(Schema.Unknown).annotate({ description: '`invite` or `role`' }),
  role: Schema.optional(Schema.Unknown).annotate({
    description: 'One of the roles a request may ask for',
  }),
  email: Schema.optional(Schema.Unknown).annotate({
    description: 'The address to invite, for `invite`',
  }),
  note: Schema.optional(Schema.Unknown).annotate({
    description: 'Plain text for the approvers, at most 500 characters',
  }),
}).annotate({ identifier: 'MakeAccessRequestBody' })

/** `202` answer to a request made (or the pending one it repeats). */
export const accessRequestAcceptedSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The pending request id' }),
}).annotate({ identifier: 'AccessRequestAccepted' })

/** One pending request in a list. */
export const accessRequestListItemSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(['invite', 'role']),
  role: Schema.String,
  email: Schema.optional(Schema.String),
  note: Schema.optional(Schema.String),
  requesterId: Schema.String,
  createdAt: looseIsoDateTime({ description: 'When the request was made' }),
  expiresAt: looseIsoDateTime({ description: 'When the request expires' }),
}).annotate({ identifier: 'AccessRequestListItem' })

/** `GET /api/auth/access-requests` answer. */
export const accessRequestListSchema = Schema.Struct({
  items: Schema.Array(accessRequestListItemSchema),
}).annotate({ identifier: 'AccessRequestList' })

/** The answer to a decision made through the API. */
export const accessRequestDecidedSchema = Schema.Struct({
  decision: Schema.Literals(['approved', 'declined']),
}).annotate({ identifier: 'AccessRequestDecided' })

/** The answer to a request withdrawn. */
export const accessRequestWithdrawnSchema = Schema.Struct({
  success: Schema.Literal(true),
}).annotate({ identifier: 'AccessRequestWithdrawn' })
