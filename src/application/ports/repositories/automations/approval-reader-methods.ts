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
 * The approval repository's methods that answer a PERSON. Each reads within the
 * reach of whoever asks, so in an app serving several customer organisations a
 * request of another one is a request that does not exist. The sweeps and the
 * engine's own lookups read them all.
 */

import type {
  AutomationApprovalDatabaseError,
  AutomationApprovalListRow,
  AutomationApprovalRow,
  RunApproversRow,
} from './automation-approval-repository'
import type { TableApprovalListRow } from './record-approval-rows'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { Effect } from 'effect'

/** The members of `AutomationApprovalRepository` limited to the caller's organisation. */
export interface ApprovalReaderMethods {
  /** One request by its id, `undefined` alike for none and for one of another organisation. */
  readonly findAnswerable: (
    id: string
  ) => Effect.Effect<
    AutomationApprovalRow | undefined,
    AutomationApprovalDatabaseError,
    OrganizationBoundary
  >

  /** The requests raised on one whole table, newest first, each with every table it names. */
  readonly listTableRequests: (
    table: string
  ) => Effect.Effect<
    readonly TableApprovalListRow[],
    AutomationApprovalDatabaseError,
    OrganizationBoundary
  >

  /**
   * The automation-step requests (rows linked to a run) carrying `status`,
   * newest first. Agent approvals are not included. Filtering by who may
   * resolve each one is the caller's job: the rule needs the app's roles.
   */
  readonly listAutomationStepRequests: (input: {
    readonly status: string
    /** At most this many rows are read, the newest kept. */
    readonly limit: number
  }) => Effect.Effect<
    readonly AutomationApprovalListRow[],
    AutomationApprovalDatabaseError,
    OrganizationBoundary
  >

  /**
   * Every request linked to a run, whatever its status — or only those of
   * `runId` when given — with the approvers it persisted. Read to decide who
   * may read a run: an approver a request names may read the run it pauses.
   *
   * `mentioning` narrows the read in the query to the requests whose
   * persisted approvers contain one of the given strings anywhere in their
   * text (a role name, an account id). It is a SUPERSET of the requests that
   * name the caller — the caller still applies the exact approver rule — so
   * a non-admin's run list reads the requests that could name them, not the
   * whole history.
   */
  readonly listRunApprovers: (input: {
    readonly runId?: string
    readonly mentioning?: readonly string[]
  }) => Effect.Effect<
    readonly RunApproversRow[],
    AutomationApprovalDatabaseError,
    OrganizationBoundary
  >
}
