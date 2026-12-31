/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * The approval requests raised on one record —
 * `GET /api/tables/{table}/records/{id}/approvals`, newest first, to whoever
 * may read the record. Approvers are named by the accounts' display names
 * only; the request's message is the one the approvers were shown.
 */
export const recordApprovalSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The approval request id' }),
  automation: Schema.String.annotate({
    description: 'The name of the automation that raised it',
  }),
  status: Schema.Literals(['pending', 'approved', 'rejected', 'expired', 'cancelled']).annotate({
    description: 'Where the request stands',
  }),
  locked: Schema.Boolean.annotate({
    description: 'Whether the record refuses changes while this request waits',
  }),
  message: Schema.String.annotate({ description: 'The message the approvers were shown' }),
  requestedAt: Schema.String.annotate({
    description: 'When the request was raised (ISO 8601)',
  }),
  decidedAt: optionalField(
    Schema.String.annotate({ description: 'When it was decided (ISO 8601); absent while pending' })
  ),
  decidedBy: optionalField(
    Schema.String.annotate({
      description: 'The display name of the approver whose answer decided it',
    })
  ),
}).annotate({
  identifier: 'RecordApproval',
  description: 'One approval request raised on a record',
})

export type RecordApproval = Schema.Schema.Type<typeof recordApprovalSchema>

export const recordApprovalsResponseSchema = Schema.Struct({
  approvals: Schema.Array(recordApprovalSchema).annotate({
    description: 'The requests raised on the record, newest first',
  }),
}).annotate({
  identifier: 'RecordApprovalsResponse',
  description: 'The approval requests raised on one record',
})

export type RecordApprovalsResponse = Schema.Schema.Type<typeof recordApprovalsResponseSchema>

/**
 * The approval requests raised on one whole table —
 * `GET /api/tables/{table}/approvals`, newest first, to whoever may read the
 * table. A request may name several tables and is listed on each; `tables`
 * gives them all, in the order the request named them.
 */
export const tableApprovalSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The approval request id' }),
  automation: Schema.String.annotate({
    description: 'The name of the automation that raised it',
  }),
  status: Schema.Literals(['pending', 'approved', 'rejected', 'expired', 'cancelled']).annotate({
    description: 'Where the request stands',
  }),
  locked: Schema.Boolean.annotate({
    description: 'Whether the tables refuse new records, changes and deletions while it waits',
  }),
  tables: Schema.Array(Schema.String).annotate({
    description:
      'The tables the request names that the reader may read, in the order it named them',
  }),
  message: Schema.String.annotate({
    description:
      'The message the approvers were shown; empty when withheld, for a confidential automation or a request naming a table the reader may not read',
  }),
  requestedAt: Schema.String.annotate({
    description: 'When the request was raised (ISO 8601)',
  }),
  decidedAt: optionalField(
    Schema.String.annotate({ description: 'When it was decided (ISO 8601); absent while pending' })
  ),
  decidedBy: optionalField(
    Schema.String.annotate({
      description: 'The display name of the approver whose answer decided it',
    })
  ),
}).annotate({
  identifier: 'TableApproval',
  description: 'One approval request raised on whole tables',
})

export type TableApproval = Schema.Schema.Type<typeof tableApprovalSchema>

export const tableApprovalsResponseSchema = Schema.Struct({
  approvals: Schema.Array(tableApprovalSchema).annotate({
    description: 'The requests raised on the table, newest first',
  }),
}).annotate({
  identifier: 'TableApprovalsResponse',
  description: 'The approval requests raised on one table',
})

export type TableApprovalsResponse = Schema.Schema.Type<typeof tableApprovalsResponseSchema>
