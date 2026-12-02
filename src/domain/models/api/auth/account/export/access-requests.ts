/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'

/** One pending access request the caller made, with the address and the note she wrote. */
export const accountExportAccessRequestSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The request id' }),
  kind: Schema.Literals(['invite', 'role']).annotate({
    description: 'invite: an address to invite; role: a role for herself',
  }),
  role: Schema.String.annotate({ description: 'The role asked for' }),
  email: Schema.NullOr(Schema.String).annotate({
    description: 'The address to invite, for an invite request; null otherwise',
  }),
  note: Schema.NullOr(Schema.String).annotate({ description: 'The note she wrote, or null' }),
  createdAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the request was made' }),
}).annotate({ identifier: 'AccountExportAccessRequest' })

/** The export's `accessRequests` section: her pending requests, oldest first. */
export const accountExportAccessRequestsField = Schema.optional(
  Schema.Array(accountExportAccessRequestSchema).annotate({
    description: 'The access requests the caller made that are still pending, oldest first',
  })
)
