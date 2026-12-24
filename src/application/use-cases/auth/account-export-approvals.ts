/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The approval half of the GDPR export: each answer the caller gave to an
 * approval request, a vote on a request requiring several approvers included,
 * with the request, the automation that raised it and when. That she approved
 * or rejected something is data about her; read by her own id, so another
 * approver's answer to the same request is never in her export.
 */

import { Effect } from 'effect'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import type { EngineSectionsExport } from './account-export-engine-sections'
import type { RecordSharesExport } from './account-export-record-shares'
import type { SignatureExport } from './account-export-signatures'
import type { SocialExport } from './account-export-social'
import type { ConnectedAppsExport } from './oauth-connections'
import type { exportInboundEmailFrom } from '@/application/use-cases/automations/inbound-email-ledger'
import type { HeldElsewhereEntry } from '@/application/use-cases/tables/outside-personal-data-programs'
import type { AccountExportApprovalAnswer } from '@/domain/models/api/auth/account/export'

/** The approval answers section, as the export payload carries it. */
export interface ApprovalAnswerExport {
  readonly approvalAnswers: readonly AccountExportApprovalAnswer[]
}

/** Every section the export's social half carries: social, signatures and approval answers. */
/** The tables whose rows live in an outside database, as the export names them. */
interface HeldElsewhereExport {
  readonly heldElsewhere: readonly HeldElsewhereEntry[]
}

/** The received email the account's verified address sent (`inbound-email-ledger.ts`). */
interface InboundEmailExport {
  readonly inboundEmails: Effect.Success<ReturnType<typeof exportInboundEmailFrom>>
}

export type AccountExportSocial = SocialExport &
  ConnectedAppsExport &
  SignatureExport &
  ApprovalAnswerExport &
  HeldElsewhereExport &
  RecordSharesExport &
  InboundEmailExport &
  EngineSectionsExport

/** Gather and shape the caller's approval answers, newest first. */
export const loadApprovalAnswerExport = Effect.fn('account.load-approval-answer-export')(function* (
  userId: string
) {
  const rows = yield* (yield* AutomationApprovalRepository).listAnswersOf(userId)
  return {
    approvalAnswers: rows.map((row) => ({
      requestId: row.requestId,
      automation: row.automation,
      answer: row.answer,
      answeredAt: row.answeredAt.toISOString(),
    })),
  } satisfies ApprovalAnswerExport
})
