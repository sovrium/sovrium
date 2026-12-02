/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'

/**
 * Account export — one answer the caller gave to an approval request
 *
 * The single answer that decided a request, or one vote she cast on a request
 * requiring several approvers: which request, which automation raised it,
 * what she chose and when. Another approver's answer to the same request is
 * never listed. The request belongs to the workspace; that she answered it
 * is data about her.
 *
 * @public
 */
export const accountExportApprovalAnswerSchema = Schema.Struct({
  requestId: Schema.String.annotate({ description: 'The approval request she answered' }),
  automation: Schema.String.annotate({ description: 'The automation that raised the request' }),
  answer: Schema.String.annotate({
    description: 'What she chose: approve, reject, or the value of a custom option',
  }),
  answeredAt: looseIsoDateTime({ description: 'ISO 8601 timestamp she answered' }),
}).annotate({ identifier: 'AccountExportApprovalAnswer' })

/** The export's `approvalAnswers` section: every answer she gave to an approval request. */
export const accountExportApprovalAnswersField = Schema.Array(
  accountExportApprovalAnswerSchema
).annotate({
  description: 'Every answer the caller gave to an approval request, quorum votes included',
})

/** @public */
export type AccountExportApprovalAnswer = typeof accountExportApprovalAnswerSchema.Type
