/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the model reads for an agent action that ran: its result, a computer
 * read cut to the engine's text cap, or one client-safe sentence for a failure.
 */

import { Effect } from 'effect'
import {
  maskPasswords,
  passwordsOfCall,
} from '@/application/use-cases/automations/run/account-passwords'
import { agentActionFailureText } from '@/domain/models/app/agents/agent-action-failure-service'
import { toolCallTable } from '@/domain/models/app/agents/agent-turn-service'
import { readAnswerForModel } from '@/domain/models/app/agents/computer-agent-service'
import { isComputerFailureCode } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import { logWarning } from '@/infrastructure/logging/logger'
import type { AgentActionResult, AgentActionRunner } from './agent-tool-call'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type { Agent } from '@/domain/models/app/agents/agent'

/**
 * What the model is handed for an executed action. A created record is read
 * back so the model sees the record as stored — its id and every value its
 * reader may read — not an acknowledgement. When the read-back finds nothing
 * (a row-level rule hides the new row from her), the model is handed the id
 * alone: the values the call wrote are never echoed, since a field may be one
 * she may write but not read.
 */
export const executedContent = <R>(
  call: ChatToolCall,
  output: Readonly<Record<string, unknown>>,
  runAction: AgentActionRunner<R>
): Effect.Effect<string, never, R> =>
  Effect.suspend((): Effect.Effect<string, never, R> => {
    if (call.name === 'computer.read')
      return Effect.succeed(JSON.stringify(readAnswerForModel(output)))
    const table = toolCallTable(call.arguments)
    const { id } = output
    if (call.name !== 'record.create' || table === undefined || id === undefined) {
      return Effect.succeed(JSON.stringify(output))
    }
    return Effect.map(runAction('record.read', { table, id: String(id) }), (read) =>
      JSON.stringify(read.ok ? read.output : { record: { id } })
    )
  }).pipe(Effect.withSpan('agents.executed-content', { attributes: { action: call.name } }))

/**
 * A computer action's own failure, which the model may read: it opens with its
 * code (`path_refused`, `folder_not_bound`) and never shows where a folder is
 * on the machine (`computerFailureMessage`). Any other failure stays the
 * operator's.
 */
const computerFailureExplanation = (action: string, error: string): string | undefined =>
  action.startsWith('computer.') && isComputerFailureCode(error.split(':', 1)[0])
    ? error
    : undefined

/**
 * What the model is handed for an action that ran and did not succeed: one
 * client-safe sentence naming the action, its table and at most the column
 * refused, or how a request it sent failed (`agentActionFailureText`). The action's own reason — on a record
 * write, the database's sentence, which can quote the value — is logged for
 * the operator first, without the password the call opens an account with, and
 * goes no further: on a chat turn the person reading
 * receives exactly what the model is handed.
 */
export const failedContent = (
  agent: Agent,
  call: ChatToolCall,
  table: string | undefined,
  result: Extract<AgentActionResult, { readonly ok: false }>
): Effect.Effect<string> =>
  Effect.sync(() => {
    const computerFailure = computerFailureExplanation(call.name, result.error)
    logWarning('[agent-runtime] agent action did not complete', {
      agent: agent.name,
      action: call.name,
      ...(table !== undefined && { table }),
      // A computer failure's code: its folder was warned about once, at start.
      reason:
        computerFailure === undefined
          ? maskPasswords(result.error, passwordsOfCall(call.name, call.arguments))
          : (computerFailure.split(':', 1)[0] ?? computerFailure),
    })
    return agentActionFailureText({
      action: call.name,
      table,
      refusedWrite: result.refusedWrite,
      requestFailure: result.requestFailure,
      explanation: result.explanation ?? computerFailure,
    })
  }).pipe(Effect.withSpan('agents.failed-content', { attributes: { action: call.name } }))
