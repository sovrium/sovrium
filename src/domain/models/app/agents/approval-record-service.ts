/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A pending human approval of one agent action, and the rules of its life.
 *
 * An approval is opened for ONE tool call the agent's approval rule covers
 * (`record.create`), on whatever surface the agent ran; it expires after the
 * agent's `approval.timeout`, and escalates after `approval.escalation.after`
 * while still pending. These are the pure halves: building a record, and
 * deciding its status at an instant. Where records are kept is process state.
 */

import { originAskedBy } from './unasked-call-service'
import type { Agent } from './agent'

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired'

/** What set the agent in motion when it made the held call. */
export type ApprovalOriginKind = 'mail' | 'automation' | 'schedule' | 'chat' | 'execute'

/** Where a held call came from: its run and automation, and the message a mail run received. */
export interface ApprovalOrigin {
  readonly kind: ApprovalOriginKind
  readonly runId?: string | undefined
  readonly automation?: string | undefined
  readonly messageId?: string | undefined
  /** Whether staff were behind the call, kept where the app asks them for a passkey; never shown. */
  readonly asStaff?: true | undefined
  /** Asked for in a chat by somebody who was not signed in: there is no asker to name. */
  readonly visitor?: true | undefined
}

/** What happened when an approved call ran, written after it ran. */
export type ApprovalExecution =
  | { readonly outcome: 'succeeded' }
  | { readonly outcome: 'failed'; readonly code: string; readonly message: string }
  | { readonly outcome: 'not-run'; readonly code: 'APPROVAL_CANNOT_RUN'; readonly message: string }

export interface ApprovalRecord {
  readonly id: string
  readonly agentName: string
  readonly agentRole: string
  readonly action: string
  readonly actionPayload: Readonly<Record<string, unknown>>
  readonly status: ApprovalStatus
  readonly timeoutSeconds: number
  readonly createdAtMs: number
  readonly expiresAtMs: number
  readonly actionExecuted: boolean
  readonly executedAs: string | undefined
  readonly escalated: boolean
  readonly escalatedTo: string | undefined
  readonly escalateAfterMs: number | undefined
  /**
   * The user who started the run that opened this request — the one non-admin
   * besides its approver who reads its decision in the activity feed.
   * `undefined` for a run nobody started (a schedule, an automation).
   */
  readonly requestedById: string | undefined
  /** The customer organisation the held call works in; absent for none. */
  readonly organizationId?: string | undefined
  /** Where the held call came from; absent on a request read back from before it was kept. */
  readonly origin?: ApprovalOrigin | undefined
  /** What happened when the approved call ran; absent until it has. */
  readonly execution?: ApprovalExecution | undefined
}

/** Default approval timeout when the agent declares none (seconds). */
export const DEFAULT_APPROVAL_TIMEOUT_SECONDS = 3600

/** A new pending approval of `action`, opened at `nowMs`. */
export const buildApprovalRecord = (input: {
  readonly id: string
  readonly nowMs: number
  readonly agent: Agent
  readonly action: string
  readonly payload: Readonly<Record<string, unknown>>
  readonly requestedById: string | undefined
  readonly organizationId?: string | undefined
  readonly origin?: ApprovalOrigin | undefined
}): ApprovalRecord => {
  const { agent, nowMs } = input
  const timeoutSeconds = agent.approval?.timeout ?? DEFAULT_APPROVAL_TIMEOUT_SECONDS
  const escalateAfter = agent.approval?.escalation?.after
  return {
    id: input.id,
    agentName: agent.name,
    agentRole: agent.role,
    action: input.action,
    actionPayload: input.payload,
    status: 'pending',
    timeoutSeconds,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + timeoutSeconds * 1000,
    actionExecuted: false,
    executedAs: undefined,
    escalated: false,
    escalatedTo: agent.approval?.escalation?.to,
    escalateAfterMs: escalateAfter === undefined ? undefined : nowMs + escalateAfter * 1000,
    requestedById: input.requestedById,
    ...(input.organizationId === undefined ? {} : { organizationId: input.organizationId }),
    ...(input.origin === undefined
      ? {}
      : { origin: originAskedBy(input.origin, input.requestedById) }),
  }
}

/** The longest text one argument shows, and the most items one list shows. */
const MAX_ARGUMENT_TEXT = 2000
const MAX_ARGUMENT_ITEMS = 100

const boundedValue = (value: unknown, depth: number): unknown => {
  if (typeof value === 'string') {
    return value.length > MAX_ARGUMENT_TEXT ? `${value.slice(0, MAX_ARGUMENT_TEXT)}…` : value
  }
  if (depth >= 6 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARGUMENT_ITEMS).map((item) => boundedValue(item, depth + 1))
  }
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, MAX_ARGUMENT_ITEMS)
      .map(([key, item]) => [key, boundedValue(item, depth + 1)])
  )
}

/**
 * The arguments of the held call as the agent wrote them, as a reader is
 * shown them: each text cut at 2,000 characters and each list at 100 items,
 * except those of code the agent wrote. A script is read to its last line, with
 * what it is handed, by the person who lets it run.
 */
export const approvalArguments = (
  record: Pick<ApprovalRecord, 'actionPayload'>
): Readonly<Record<string, unknown>> => {
  const { action, ...args } = record.actionPayload
  if (action === 'code.runTypescript') return args
  return boundedValue(args, 0) as Readonly<Record<string, unknown>>
}

/** A request as its row keeps it, read back after the server that opened it stopped. */
export interface StoredApproval {
  readonly id: string
  readonly agentName: string
  readonly status: string
  readonly actionPayload: Readonly<Record<string, unknown>>
  readonly actionExecuted: boolean
  readonly executedAs: string | undefined
  readonly timeoutSeconds: number | undefined
  readonly escalated: boolean
  readonly escalatedTo: string | undefined
  readonly createdAtMs: number
  readonly expiresAtMs: number | undefined
  readonly requestedById: string | undefined
  readonly organizationId?: string | undefined
  readonly origin: ApprovalOrigin | undefined
  readonly execution: ApprovalExecution | undefined
  /** Its row keeps no call any more: the person it was about was erased. */
  readonly emptied?: boolean
}

/**
 * Whether the row of a request says more than the server holding it: it was
 * closed there while still pending here, or its call was erased. A row merely
 * behind (a decision just taken here) says nothing new.
 */
export const isOvertakenByRow = (
  held: Pick<ApprovalRecord, 'status'>,
  stored: Pick<StoredApproval, 'status' | 'emptied'>
): boolean => stored.emptied === true || (held.status === 'pending' && stored.status !== 'pending')

const STATUSES: ReadonlySet<string> = new Set(['pending', 'approved', 'rejected', 'expired'])

/** How long a request read back waits: as its row says, else as its agent now says. */
const storedTimeout = (stored: StoredApproval, agent: Agent): number =>
  stored.timeoutSeconds ?? agent.approval?.timeout ?? DEFAULT_APPROVAL_TIMEOUT_SECONDS

/** The deadline and escalation of a request read back, from its row and its agent. */
const storedTimes = (stored: StoredApproval, agent: Agent) => {
  const timeoutSeconds = storedTimeout(stored, agent)
  const escalation = agent.approval?.escalation
  return {
    timeoutSeconds,
    expiresAtMs: stored.expiresAtMs ?? stored.createdAtMs + timeoutSeconds * 1000,
    escalatedTo: stored.escalatedTo ?? escalation?.to,
    escalateAfterMs:
      escalation?.after === undefined ? undefined : stored.createdAtMs + escalation.after * 1000,
  }
}

/** Where a request read back came from, and what its approved call did. */
const storedOutcome = (stored: StoredApproval) => ({
  ...(stored.organizationId === undefined ? {} : { organizationId: stored.organizationId }),
  ...(stored.origin === undefined ? {} : { origin: stored.origin }),
  ...(stored.execution === undefined ? {} : { execution: stored.execution }),
})

/** A request read back from its row, for `agent` as the config declares it now. */
export const approvalRecordFromStored = (stored: StoredApproval, agent: Agent): ApprovalRecord => {
  const { action } = stored.actionPayload
  return {
    id: stored.id,
    agentName: stored.agentName,
    agentRole: agent.role,
    action: typeof action === 'string' ? action : '',
    actionPayload: stored.actionPayload,
    status: (STATUSES.has(stored.status) ? stored.status : 'expired') as ApprovalStatus,
    createdAtMs: stored.createdAtMs,
    actionExecuted: stored.actionExecuted,
    executedAs: stored.executedAs,
    escalated: stored.escalated,
    requestedById: stored.requestedById,
    ...storedTimes(stored, agent),
    ...storedOutcome(stored),
  }
}

/**
 * The status and escalation of a record at `nowMs`: a pending request past its
 * deadline has expired, and one past its escalation instant has escalated.
 */
export const approvalStateAt = (
  record: ApprovalRecord,
  nowMs: number
): Pick<ApprovalRecord, 'status' | 'escalated'> => ({
  escalated:
    record.status === 'pending' &&
    record.escalateAfterMs !== undefined &&
    nowMs >= record.escalateAfterMs
      ? true
      : record.escalated,
  status: record.status === 'pending' && nowMs >= record.expiresAtMs ? 'expired' : record.status,
})
