/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'

const levelSchema = Schema.Literals(['view', 'comment', 'edit', 'full']).annotate({
  description: 'The level of the share: view, comment, edit or full',
})

/** One share the caller made, naming the person or group she gave access to. */
export const accountExportRecordShareMadeSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The share id' }),
  table: Schema.String.annotate({ description: 'The table of the shared record' }),
  recordId: Schema.String.annotate({ description: 'The id of the shared record' }),
  level: levelSchema,
  recipient: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal('user'),
      email: Schema.String.annotate({ description: 'The address she shared the record with' }),
    }),
    Schema.Struct({
      kind: Schema.Literal('group'),
      name: Schema.String.annotate({ description: 'The group she shared the record with' }),
    }),
  ]).annotate({ description: 'Who she shared it with: an address she typed, or a group' }),
  createdAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the share was made' }),
  updatedAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the share was last changed' }),
  expiresAt: Schema.NullOr(
    looseIsoDateTime({ description: 'ISO 8601 timestamp the share ends by itself' })
  ).annotate({ description: 'When the share ends by itself, or null' }),
}).annotate({ identifier: 'AccountExportRecordShareMade' })

/**
 * One share naming the caller as its person recipient. It names neither the
 * person who made it nor anyone else: only the record, the level and the dates.
 * A share to a group she belongs to is the group's, not hers, and is not listed.
 */
export const accountExportRecordShareReceivedSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The share id' }),
  table: Schema.String.annotate({ description: 'The table of the shared record' }),
  recordId: Schema.String.annotate({ description: 'The id of the shared record' }),
  level: levelSchema,
  createdAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the share was made' }),
  expiresAt: Schema.NullOr(
    looseIsoDateTime({ description: 'ISO 8601 timestamp the share ends by itself' })
  ).annotate({ description: 'When the share ends by itself, or null' }),
}).annotate({ identifier: 'AccountExportRecordShareReceived' })

/** The export's `recordShares` section: the shares she made and those naming her, newest first. */
export const accountExportRecordSharesField = Schema.optional(
  Schema.Struct({
    made: Schema.Array(accountExportRecordShareMadeSchema).annotate({
      description: 'The record shares the caller made or last changed, newest first',
    }),
    received: Schema.Array(accountExportRecordShareReceivedSchema).annotate({
      description: 'The record shares naming the caller as their person recipient, newest first',
    }),
  }).annotate({
    description:
      'The record shares the caller made and those naming her, expired ones included until they are deleted',
  })
)
