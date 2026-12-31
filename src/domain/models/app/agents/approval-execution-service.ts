/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { agentToolRefusal } from './agent-gate-validation'
import { isAgentActionName, toolCallTable } from './agent-turn-service'
import type { Agent } from './agent'
import type { ApprovalExecution, ApprovalRecord } from './approval-record-service'
import type { App } from '@/domain/models/app'

/**
 * What an approved call runs from, and what its answer reports.
 *
 * An approved call runs from what its request stores: the action and its
 * arguments, as the agent wrote them. It never needs the turn that paused on
 * it, so a request the execute endpoint opened, or one whose turn a restart
 * lost, runs when approved. The answer is written after the call ran.
 */

/** The code of an approved call that can no longer run. */
export const APPROVAL_CANNOT_RUN = 'APPROVAL_CANNOT_RUN'

/** The code of an approved call that ran and failed. */
export const APPROVAL_ACTION_FAILED = 'ACTION_FAILED'

/** The call a request stores, as the agent wrote it: its action and its arguments. */
export const storedApprovalCall = (
  record: Pick<ApprovalRecord, 'id' | 'action' | 'actionPayload'>
): {
  readonly id: string
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
} => {
  const { action: _action, ...args } = record.actionPayload
  return { id: record.id, name: record.action, arguments: args }
}

/**
 * Why an approved call can no longer run, as its answer says it: the agent
 * is no longer declared, is turned off (`enabled: false`), or no longer holds
 * the action or its table.
 * `undefined` when it can run. A tool that is not an agent action (an MCP
 * tool) is judged by its server when it runs.
 */
export const approvalCannotRun = (
  agent: Agent | undefined,
  record: Pick<ApprovalRecord, 'action' | 'actionPayload' | 'origin'>,
  app: App | undefined
): ApprovalExecution | undefined => {
  const notRun = (message: string): ApprovalExecution => ({
    outcome: 'not-run',
    code: APPROVAL_CANNOT_RUN,
    message,
  })
  if (agent === undefined) {
    return notRun('The agent is no longer declared, so the approved call did not run.')
  }
  if (agent.enabled === false) {
    return notRun('The agent is turned off, so the approved call did not run.')
  }
  if (!isAgentActionName(record.action)) return undefined
  const table = toolCallTable(record.actionPayload)
  // A call asked for in a chat runs as the person who asked: her standing is
  // judged when it runs, and the agent's tables and role are not read.
  const answeringPerson = record.origin?.kind === 'chat'
  return agentToolRefusal(agent, { action: record.action, table }, app, answeringPerson) ===
    undefined
    ? undefined
    : notRun(
        'The agent no longer holds this action or this table, so the approved call did not run.'
      )
}

/** What an approved call's answer says once it ran: `content` is the sentence safe to show. */
export const executionOfOutcome = (outcome: string, content: string): ApprovalExecution =>
  outcome === 'ok'
    ? { outcome: 'succeeded' }
    : { outcome: 'failed', code: APPROVAL_ACTION_FAILED, message: content }

/**
 * The fields an approved request settles to: `actionExecuted` only when the
 * call ran and succeeded, `executedAs` whenever it ran.
 */
export const settledApproval = (
  record: Pick<ApprovalRecord, 'agentName'>,
  execution: ApprovalExecution
): Pick<ApprovalRecord, 'execution' | 'actionExecuted' | 'executedAs'> => ({
  execution,
  actionExecuted: execution.outcome === 'succeeded',
  executedAs: execution.outcome === 'not-run' ? undefined : record.agentName,
})
