/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
/**
 * The approval reads a person asks for (`approval-reader-methods.ts`), each
 * limited to the caller's organisation: the requests of one status, one
 * request by its id, and who a run's requests name.
 */

import { and, desc, eq, isNotNull, or, sql, type SQL } from 'drizzle-orm'
import {
  AutomationApprovalDatabaseError,
  type AutomationApprovalListRow,
  type AutomationApprovalRepository,
  type AutomationApprovalRow,
  type RunApproversRow,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationDefinitions as definitionsPg,
  automationRuns as runsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import { automationApprovalRequests as approvalsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import {
  automationDefinitions as definitionsSqlite,
  automationRuns as runsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationApprovalRequests as approvalsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { ownedWithinReach } from '@/infrastructure/database/table-queries/statement/owned-rows'
import { withinBoundary } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { MembersOverDatabase } from '@/infrastructure/database/drizzle/layer'

const automationApprovalRequests = resolveDialectSchema(approvalsPg, approvalsSqlite)
const automationRuns = resolveDialectSchema(runsPg, runsSqlite)
const automationDefinitions = resolveDialectSchema(definitionsPg, definitionsSqlite)

/** Wrap a DB promise, adapting failures to AutomationApprovalDatabaseError. */
const wrap = makeDbWrap((cause) => new AutomationApprovalDatabaseError({ cause }))

/**
 * The requests whose persisted approvers mention one of `needles` anywhere in
 * their JSON text — bound values, so a role name is data, never SQL. The match
 * only ever WIDENS: `%`/`_` are wildcards, and a `"` or `\\` (which JSON text
 * escapes, and PostgreSQL's LIKE reads as its escape) is matched as a wildcard
 * run. The caller applies the exact approver rule to what comes back.
 * No needle list: no narrowing.
 */
const mentioningFilter = (needles: readonly string[] | undefined): readonly SQL[] =>
  needles === undefined
    ? []
    : [
        or(
          ...needles.map(
            (needle) =>
              sql`CAST(${automationApprovalRequests.approvers} AS TEXT) LIKE ${`%${needle.split(/["\\]/).join('%')}%`}`
          )
        ) ?? sql`1 = 0`,
      ]

/** The columns an {@link AutomationApprovalRow} projects. */
export const approvalRowColumns = {
  id: automationApprovalRequests.id,
  runId: automationApprovalRequests.runId,
  stepIndex: automationApprovalRequests.stepIndex,
  status: automationApprovalRequests.status,
  approvers: automationApprovalRequests.approvers,
  expiresAt: automationApprovalRequests.expiresAt,
  message: automationApprovalRequests.message,
  requiredApprovals: automationApprovalRequests.requiredApprovals,
  organizationId: automationApprovalRequests.organizationId,
}

/** The members of the repository this module implements. */
export const approvalReaderMembers: Pick<
  MembersOverDatabase<typeof AutomationApprovalRepository>,
  'findAnswerable' | 'listAutomationStepRequests' | 'listRunApprovers'
> = {
  findAnswerable: (db, dialect) => (id) =>
    withinBoundary(dialect, (limited) =>
      wrap(async (): Promise<AutomationApprovalRow | undefined> => {
        const rows = await db
          .select(approvalRowColumns)
          .from(automationApprovalRequests)
          .where(
            and(
              eq(automationApprovalRequests.id, id),
              ownedWithinReach(limited, automationApprovalRequests.organizationId)
            )
          )
          .limit(1)
        return rows[0]
      })
    ),

  // An INNER join on the run is what keeps agent approvals (no run) out, and
  // it names each row's automation from its definition in the same read.
  listAutomationStepRequests:
    (db, dialect) =>
    ({ status, limit }) =>
      withinBoundary(dialect, (limited) =>
        wrap(async (): Promise<readonly AutomationApprovalListRow[]> => {
          const rows = await db
            .select({
              id: automationApprovalRequests.id,
              runId: automationRuns.id,
              runStartedAt: automationRuns.startedAt,
              automationName: automationDefinitions.name,
              stepIndex: automationApprovalRequests.stepIndex,
              status: automationApprovalRequests.status,
              message: automationApprovalRequests.message,
              approvers: automationApprovalRequests.approvers,
              createdAt: automationApprovalRequests.createdAt,
              expiresAt: automationApprovalRequests.expiresAt,
              respondedAt: automationApprovalRequests.respondedAt,
            })
            .from(automationApprovalRequests)
            .innerJoin(automationRuns, eq(automationRuns.id, automationApprovalRequests.runId))
            .innerJoin(
              automationDefinitions,
              eq(automationDefinitions.id, automationRuns.automationId)
            )
            .where(
              and(
                eq(automationApprovalRequests.status, status),
                ownedWithinReach(limited, automationApprovalRequests.organizationId)
              )
            )
            .orderBy(
              desc(automationApprovalRequests.createdAt),
              desc(automationApprovalRequests.id)
            )
            .limit(limit)
          return rows
        })
      ),

  listRunApprovers:
    (db, dialect) =>
    ({ runId, mentioning }) =>
      withinBoundary(dialect, (limited) =>
        wrap(async (): Promise<readonly RunApproversRow[]> => {
          const rows = await db
            .select({
              runId: automationApprovalRequests.runId,
              approvers: automationApprovalRequests.approvers,
            })
            .from(automationApprovalRequests)
            .where(
              and(
                runId === undefined
                  ? isNotNull(automationApprovalRequests.runId)
                  : eq(automationApprovalRequests.runId, runId),
                ...mentioningFilter(mentioning),
                ownedWithinReach(limited, automationApprovalRequests.organizationId)
              )
            )
          return rows.flatMap((row) =>
            row.runId === null ? [] : [{ runId: row.runId, approvers: row.approvers }]
          )
        })
      ),
}
