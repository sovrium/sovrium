/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  APPROVAL_CANNOT_RUN,
  approvalCannotRun,
  executionOfOutcome,
  settledApproval,
  storedApprovalCall,
} from './approval-execution-service'
import type { Agent } from './agent'

const agent = {
  name: 'support-agent',
  role: 'member',
  systemPrompt: 'x',
  tools: { tables: ['tickets'], actions: ['record.update'] },
} as unknown as Agent

const request = {
  id: 'a1',
  action: 'record.update',
  actionPayload: { action: 'record.update', table: 'tickets', recordId: 1, fields: { t: 'x' } },
}

describe('storedApprovalCall', () => {
  test('the call as the request keeps it, the action name taken out of its arguments', () => {
    expect(storedApprovalCall(request)).toEqual({
      id: 'a1',
      name: 'record.update',
      arguments: { table: 'tickets', recordId: 1, fields: { t: 'x' } },
    })
  })
})

describe('approvalCannotRun', () => {
  test('an agent that still holds the action and the table runs it', () => {
    expect(approvalCannotRun(agent, request, undefined)).toBeUndefined()
  })

  test('a removed agent, or one that lost the action or the table, runs nothing', () => {
    expect(approvalCannotRun(undefined, request, undefined)).toMatchObject({
      code: APPROVAL_CANNOT_RUN,
    })
    const narrowed = { ...agent, tools: { tables: ['tickets'], actions: ['record.read'] } }
    expect(approvalCannotRun(narrowed as Agent, request, undefined)?.outcome).toBe('not-run')
    const elsewhere = { ...agent, tools: { tables: ['orders'], actions: ['record.update'] } }
    expect(approvalCannotRun(elsewhere as Agent, request, undefined)?.outcome).toBe('not-run')
  })

  test('a held call whose table is not text runs nothing', () => {
    const listed = { ...request, actionPayload: { ...request.actionPayload, table: ['tickets'] } }
    expect(approvalCannotRun(agent, listed, undefined)?.outcome).toBe('not-run')
  })

  test('a turned-off agent runs nothing, whatever it still holds', () => {
    const off = { ...agent, enabled: false } as Agent
    expect(approvalCannotRun(off, request, undefined)).toMatchObject({
      outcome: 'not-run',
      code: APPROVAL_CANNOT_RUN,
    })
    const tool = { action: 'registry__lookup', actionPayload: { action: 'registry__lookup' } }
    expect(approvalCannotRun(off, tool, undefined)?.outcome).toBe('not-run')
  })

  test('a tool that is no agent action is left to its server', () => {
    const tool = { action: 'registry__lookup', actionPayload: { action: 'registry__lookup' } }
    expect(approvalCannotRun(agent, tool, undefined)).toBeUndefined()
  })
})

describe('what the answer reports', () => {
  test('a call that ran and succeeded is executed as the agent', () => {
    const execution = executionOfOutcome('ok', 'done')
    expect(settledApproval({ agentName: 'support-agent' }, execution)).toEqual({
      execution: { outcome: 'succeeded' },
      actionExecuted: true,
      executedAs: 'support-agent',
    })
  })

  test('a call that ran and failed is not executed, and says why in words safe to show', () => {
    const execution = executionOfOutcome('failed', 'The record was not found.')
    expect(settledApproval({ agentName: 'support-agent' }, execution)).toEqual({
      execution: { outcome: 'failed', code: 'ACTION_FAILED', message: 'The record was not found.' },
      actionExecuted: false,
      executedAs: 'support-agent',
    })
  })

  test('a call that could not run names no executor', () => {
    const notRun = approvalCannotRun(undefined, request, undefined)
    expect(notRun === undefined ? undefined : settledApproval({ agentName: 'a' }, notRun)).toEqual({
      execution: notRun,
      actionExecuted: false,
      executedAs: undefined,
    })
  })
})
