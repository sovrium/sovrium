/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answers one person gave to approval requests, for her account export:
 * each vote she cast on a request requiring several approvals, and each
 * request her own answer decided (the first answer of a request requiring
 * one, or an admin's release of a request she held no vote on). Only her own
 * answers: another approver's answer to the same request is never read.
 */

import { and, eq, isNotNull, notExists } from 'drizzle-orm'
import {
  AutomationApprovalDatabaseError,
  type ApprovalAnswerRow,
  type AutomationApprovalRepository,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationDefinitions as definitionsPg,
  automationRuns as runsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import {
  automationApprovalRequests as approvalsPg,
  automationApprovalVotes as votesPg,
} from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import {
  automationDefinitions as definitionsSqlite,
  automationRuns as runsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import {
  automationApprovalRequests as approvalsSqlite,
  automationApprovalVotes as votesSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type { MembersOverDatabase } from '@/infrastructure/database/drizzle/layer'

const requests = resolveDialectSchema(approvalsPg, approvalsSqlite)
const votes = resolveDialectSchema(votesPg, votesSqlite)
const runs = resolveDialectSchema(runsPg, runsSqlite)
const definitions = resolveDialectSchema(definitionsPg, definitionsSqlite)

const wrap = makeDbWrap((cause) => new AutomationApprovalDatabaseError({ cause }))

/** The answer as a person chose it: `approve`, `reject`, or a custom option's value. */
const answerOf = (stored: string): string => {
  if (stored === 'approved') return 'approve'
  return stored === 'rejected' ? 'reject' : stored
}

const toDate = (value: Date | number | string): Date =>
  value instanceof Date ? value : new Date(value)

type Db = Parameters<MembersOverDatabase<typeof AutomationApprovalRepository>['listAnswersOf']>[0]

/** The votes `userId` cast on requests requiring several approvals. */
const castVotesOf = (db: Db, userId: string) =>
  db
    .select({
      requestId: requests.id,
      automation: definitions.name,
      decision: votes.decision,
      answeredAt: votes.decidedAt,
    })
    .from(votes)
    .innerJoin(requests, eq(requests.id, votes.requestId))
    .innerJoin(runs, eq(runs.id, requests.runId))
    .innerJoin(definitions, eq(definitions.id, runs.automationId))
    .where(and(eq(votes.userId, userId), isNotNull(votes.decision)))

/** The requests `userId`'s own answer decided, where she cast no vote. */
const decidedRequestsOf = (db: Db, userId: string) =>
  db
    .select({
      requestId: requests.id,
      automation: definitions.name,
      decision: requests.status,
      answeredAt: requests.respondedAt,
    })
    .from(requests)
    .innerJoin(runs, eq(runs.id, requests.runId))
    .innerJoin(definitions, eq(definitions.id, runs.automationId))
    .where(
      and(
        eq(requests.approvedById, userId),
        notExists(
          db
            .select({ id: votes.id })
            .from(votes)
            .where(and(eq(votes.requestId, requests.id), eq(votes.userId, userId)))
        )
      )
    )

/** The member of the repository this module implements. */
export const approvalAnswerMembers: Pick<
  MembersOverDatabase<typeof AutomationApprovalRepository>,
  'listAnswersOf'
> = {
  listAnswersOf: (db) => (userId) =>
    wrap(async (): Promise<readonly ApprovalAnswerRow[]> => {
      const rows = [...(await castVotesOf(db, userId)), ...(await decidedRequestsOf(db, userId))]
      return rows
        .flatMap((row) =>
          row.decision === null || row.answeredAt === null
            ? []
            : [
                {
                  requestId: row.requestId,
                  automation: row.automation,
                  answer: answerOf(row.decision),
                  answeredAt: toDate(row.answeredAt),
                },
              ]
        )
        .toSorted((a, b) => b.answeredAt.getTime() - a.answeredAt.getTime())
    }),
}
