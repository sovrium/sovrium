/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type {
  ApprovalExecution,
  ApprovalOrigin,
  StoredApproval,
} from '@/domain/models/app/agents/approval-record-service'
import type { Effect } from 'effect'

/**
 * Approval Repository Port
 *
 * Database mirror for AI agent approval requests. The authoritative runtime
 * state for agent approvals lives in the presentation in-memory store
 * (`approval-store.ts`); this port mirrors a subset of that state into
 * `system.automation_approval_requests` so DB-readback spec assertions
 * (e.g. `SELECT status FROM system.automation_approval_requests`) observe the
 * row. It also reads the accounts of who decided: their names and addresses.
 *
 * The mirror writes are best-effort: a DB failure must never break the agent
 * runtime. The repository surfaces a typed {@link ApprovalDatabaseError} on
 * failure; the discard-on-error policy is applied by the route side
 * (`mirrorBestEffort`), so this port stays a clean, honest contract.
 *
 * {@link ApprovalMirrorRecord} is a port-level input type carrying exactly the
 * fields a DB write needs. It is deliberately decoupled from the presentation
 * `ApprovalRecord` (which carries extra runtime-only fields), so the
 * application layer never depends on a presentation type — the route maps its
 * `ApprovalRecord` onto this shape.
 *
 * Implementation lives in the infrastructure layer
 * (approval-repository-live.ts).
 */

/**
 * Port-level input for a mirror insert/update — exactly the columns the
 * `system.automation_approval_requests` write touches. `executedAs` /
 * `escalatedTo` are `undefined` when unset (omitted from the write); the
 * `run_id` column is always null for agent approvals (made nullable in
 * migration 0006).
 */
export interface ApprovalMirrorRecord {
  readonly id: string
  readonly status: string
  readonly agentName: string
  readonly actionPayload: Readonly<Record<string, unknown>>
  readonly actionExecuted: boolean
  readonly timeoutSeconds: number
  readonly escalated: boolean
  readonly executedAs: string | undefined
  readonly escalatedTo: string | undefined
  readonly expiresAtMs: number
  /**
   * The user who started the run that opened the request, written to
   * `requested_by_id`. `undefined` for a run nobody started (a schedule).
   */
  readonly requestedById: string | undefined
  /** The customer organisation the held call works in; absent for none. */
  readonly organizationId?: string | undefined
  /** Where the held call came from: its run in `agent_run_id`, its message id in `message`. */
  readonly origin?: ApprovalOrigin | undefined
  /** What happened when the approved call ran. */
  readonly execution?: ApprovalExecution | undefined
}

/** Whether a new request was written, or its asker has no account any more. */
export type KeptRequest = 'kept' | 'asker-gone'

/** A request and the call its row keeps, its action under `action`. */
export type KeptAgentCall = Pick<StoredApproval, 'id' | 'actionPayload'>

/** An account as the agent runtime names it: `''` for a name or an address it does not have. */
export interface ApprovalUserIdentity {
  readonly email: string
  readonly name: string
}

/**
 * Database error for agent-approval mirror operations.
 */
export class ApprovalDatabaseError extends Data.TaggedError('ApprovalDatabaseError')<{
  readonly cause: unknown
}> {}

export class ApprovalRepository extends Context.Service<
  ApprovalRepository,
  {
    /**
     * Insert the row of a new request: `kept`, or `asker-gone` when the account it
     * names as its asker is there no more, and nothing is written. One act: no
     * account can go between the check and the write.
     */
    readonly insertApprovalRow: (
      record: ApprovalMirrorRecord
    ) => Effect.Effect<KeptRequest, ApprovalDatabaseError>

    /** Update an existing agent-approval mirror row from the runtime record. */
    readonly updateApprovalRow: (
      record: ApprovalMirrorRecord
    ) => Effect.Effect<void, ApprovalDatabaseError>

    /**
     * Write a decision on a request's row while it still waits there: `decided`
     * once written; `closed` when the row was answered, emptied or deleted
     * meanwhile, or no longer names who asked, so the decision runs nothing;
     * `unkept` when no row ever kept the request and the run that raised it, if
     * one did, is still in the history.
     */
    readonly decideAgentApprovalRow: (
      record: ApprovalMirrorRecord
    ) => Effect.Effect<'decided' | 'closed' | 'unkept', ApprovalDatabaseError>

    /** Those of the automation runs `runIds` the history still holds, no erasure having emptied them. */
    readonly findRunsInHistory: (
      runIds: readonly string[]
    ) => Effect.Effect<ReadonlySet<string>, ApprovalDatabaseError>

    /** An agent's request as its row keeps it, when it has one within the caller's organisation. */
    readonly findAgentApprovalRow: (
      id: string
    ) => Effect.Effect<StoredApproval | undefined, ApprovalDatabaseError, OrganizationBoundary>

    /** Every request of `agentName` its rows keep within the caller's organisation, oldest first. */
    readonly listAgentApprovalRows: (
      agentName: string
    ) => Effect.Effect<readonly StoredApproval[], ApprovalDatabaseError, OrganizationBoundary>

    /**
     * Which of `organizationIds` are erased. The erasure runs in a process of
     * its own, so a server asks before it answers with what it holds in memory
     * for one.
     */
    readonly findErasedOrganizations: (
      organizationIds: readonly string[]
    ) => Effect.Effect<readonly string[], ApprovalDatabaseError>

    /**
     * The agents' waiting requests nobody is known to have asked for
     * (`unasked-call-service.ts`), among `limit` rows in id order after `after`,
     * and where the next page starts: none after the last.
     */
    readonly listUnaskedAgentCalls: (
      after: string | undefined,
      limit: number
    ) => Effect.Effect<
      { readonly ids: readonly string[]; readonly next: string | undefined },
      ApprovalDatabaseError
    >

    /** Close such a request as `rejected`, its call out of its row: `false` when it no longer waited. */
    readonly closeUnaskedAgentCall: (id: string) => Effect.Effect<boolean, ApprovalDatabaseError>

    /** The agents' requests still waiting on their row past their deadline, at most `limit`. */
    readonly listExpiredAgentCalls: (
      now: Date,
      limit: number
    ) => Effect.Effect<readonly KeptAgentCall[], ApprovalDatabaseError>

    /**
     * Close a request on its row as `expired`, keeping `actionPayload` of its
     * call: `false` when the row no longer waited.
     */
    readonly expireAgentCall: (
      id: string,
      actionPayload: KeptAgentCall['actionPayload']
    ) => Effect.Effect<boolean, ApprovalDatabaseError>

    /** The agents' requests already closed whose row keeps a call, in id order after `after`. */
    readonly listClosedAgentCalls: (
      after: string | undefined,
      limit: number
    ) => Effect.Effect<readonly KeptAgentCall[], ApprovalDatabaseError>

    /** Replace the call a closed request's row keeps; a row that keeps none is left alone. */
    readonly replaceClosedAgentCall: (
      id: string,
      actionPayload: KeptAgentCall['actionPayload']
    ) => Effect.Effect<void, ApprovalDatabaseError>

    /**
     * The name and email address of each of `userIds`, in one query, by account
     * id. An id no account holds is absent; no ids read nothing.
     */
    readonly lookupUserIdentities: (
      userIds: readonly string[]
    ) => Effect.Effect<ReadonlyMap<string, ApprovalUserIdentity>, ApprovalDatabaseError>
  }
>()('ApprovalRepository') {}
