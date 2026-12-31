/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  approvalStatusSchema,
  agentListResponseSchema,
  agentMemberUsageResponseSchema,
  serializedAgentSchema,
  serializedApprovalSchema,
  embedChatRequestSchema,
  embedChatResponseSchema,
  executeResultSchema,
} from './agents'

const minimalLimits = {
  maxActionsPerMinute: 10,
  maxTokensPerDay: 100_000,
  maxConcurrentTasks: 3,
}

describe('approvalStatusSchema', () => {
  test('accepts the four lifecycle statuses', () => {
    expect(decodeOrThrow(approvalStatusSchema)('pending')).toBe('pending')
    expect(decodeOrThrow(approvalStatusSchema)('approved')).toBe('approved')
    expect(decodeOrThrow(approvalStatusSchema)('rejected')).toBe('rejected')
    expect(decodeOrThrow(approvalStatusSchema)('expired')).toBe('expired')
  })

  test('rejects an unknown status', () => {
    expect(() => decodeOrThrow(approvalStatusSchema)('cancelled')).toThrow()
    expect(() => decodeOrThrow(approvalStatusSchema)('')).toThrow()
  })
})

describe('serializedAgentSchema', () => {
  test('parses a minimal agent with only required fields', () => {
    const agent = decodeOrThrow(serializedAgentSchema)({
      name: 'support-bot',
      role: 'support',
      systemPrompt: 'You are a helpful support agent.',
      enabled: true,
      limits: minimalLimits,
    })
    expect(agent.name).toBe('support-bot')
    expect(agent.enabled).toBe(true)
    expect(agent.model).toBeUndefined()
    expect(agent.approval).toBeUndefined()
    expect(agent.tools).toBeUndefined()
  })

  test('parses a fully-configured agent', () => {
    const agent = decodeOrThrow(serializedAgentSchema)({
      name: 'ops-agent',
      role: 'operations',
      systemPrompt: 'You orchestrate operational tasks.',
      enabled: false,
      model: 'qwen3:8b',
      temperature: 0.2,
      maxTokens: 4096,
      instructions: ['Be concise', 'Cite sources'],
      approval: {
        mode: 'selective',
        required: ['delete-record'],
        timeout: 3600,
        escalation: { after: 1800, to: 'admin' },
      },
      tools: { tables: ['contacts'], actions: ['send-email'] },
      limits: minimalLimits,
    })
    expect(agent.model).toBe('qwen3:8b')
    expect(agent.approval?.mode).toBe('selective')
    expect(agent.approval?.escalation?.to).toBe('admin')
    expect(agent.tools?.tables).toEqual(['contacts'])
    expect(agent.instructions).toHaveLength(2)
  })

  test('keeps the browser grant of an agent that has one', () => {
    const browser = { allowedHosts: ['example.com'], sessions: ['crm-login'] }
    const agent = decodeOrThrow(serializedAgentSchema)({
      name: 'scout',
      role: 'member',
      systemPrompt: 'Read the supplier pages.',
      enabled: true,
      tools: { tables: ['suppliers'], actions: ['browser.navigate'], browser },
      limits: minimalLimits,
    })
    expect(agent.tools?.browser).toEqual(browser)
    expect(Object.keys(agent.tools ?? {})).toEqual(['tables', 'actions', 'browser'])
  })

  test('rejects a missing required field (systemPrompt)', () => {
    expect(() =>
      decodeOrThrow(serializedAgentSchema)({
        name: 'broken',
        role: 'support',
        enabled: true,
        limits: minimalLimits,
      })
    ).toThrow()
  })

  test('rejects a missing limits object', () => {
    expect(() =>
      decodeOrThrow(serializedAgentSchema)({
        name: 'broken',
        role: 'support',
        systemPrompt: 'Prompt',
        enabled: true,
      })
    ).toThrow()
  })

  test('rejects an unknown approval mode', () => {
    expect(() =>
      decodeOrThrow(serializedAgentSchema)({
        name: 'broken',
        role: 'support',
        systemPrompt: 'Prompt',
        enabled: true,
        approval: { mode: 'auto' },
        limits: minimalLimits,
      })
    ).toThrow()
  })

  test('rejects an incomplete limits object', () => {
    expect(() =>
      decodeOrThrow(serializedAgentSchema)({
        name: 'broken',
        role: 'support',
        systemPrompt: 'Prompt',
        enabled: true,
        limits: { maxActionsPerMinute: 10 },
      })
    ).toThrow()
  })
})

describe('serializedApprovalSchema', () => {
  test('parses a minimal approval request', () => {
    const approval = decodeOrThrow(serializedApprovalSchema)({
      approvalId: 'apr_1',
      id: 'apr_1',
      agent: 'ops-agent',
      action: 'delete-record',
      status: 'pending',
      timeout: 3600,
      actionExecuted: false,
      escalated: false,
      createdAt: '2026-05-16T12:00:00Z',
      expiresAt: '2026-05-16T13:00:00Z',
    })
    expect(approval.approvalId).toBe('apr_1')
    expect(approval.status).toBe('pending')
    expect(approval.executedAs).toBeUndefined()
  })

  test('parses an escalated, executed approval', () => {
    const approval = decodeOrThrow(serializedApprovalSchema)({
      approvalId: 'apr_2',
      id: 'apr_2',
      agent: 'ops-agent',
      action: 'send-email',
      status: 'approved',
      timeout: 3600,
      actionExecuted: true,
      executedAs: 'admin',
      escalated: true,
      escalatedTo: 'admin',
      createdAt: '2026-05-16T12:00:00Z',
      expiresAt: '2026-05-16T13:00:00Z',
    })
    expect(approval.actionExecuted).toBe(true)
    expect(approval.escalatedTo).toBe('admin')
  })

  test('reads the arguments, the origin and a failed execution of an approved call', () => {
    const approval = decodeOrThrow(serializedApprovalSchema)({
      approvalId: 'apr_3',
      id: 'apr_3',
      agent: 'support-triage',
      action: 'record.update',
      status: 'approved',
      timeout: 3600,
      actionExecuted: false,
      executedAs: 'support-triage',
      escalated: false,
      createdAt: '2026-11-16T12:00:00Z',
      expiresAt: '2026-11-16T13:00:00Z',
      arguments: { table: 'tickets', id: 999, fields: { subject: 'Closed' } },
      origin: {
        kind: 'mail',
        runId: 'run-9',
        automation: 'triage-inbox',
        messageId: 'm1@client.example',
      },
      execution: { outcome: 'failed', code: 'NOT_FOUND', message: 'The record was not found' },
    })
    expect(approval.origin?.kind).toBe('mail')
    expect(approval.execution?.outcome).toBe('failed')
  })

  test('rejects an execution outcome it does not name', () => {
    expect(() =>
      decodeOrThrow(serializedApprovalSchema)({
        approvalId: 'apr_4',
        id: 'apr_4',
        agent: 'a',
        action: 'record.update',
        status: 'approved',
        timeout: 3600,
        actionExecuted: true,
        escalated: false,
        createdAt: '2026-11-16T12:00:00Z',
        expiresAt: '2026-11-16T13:00:00Z',
        execution: { outcome: 'done' },
      })
    ).toThrow()
  })

  test('rejects an invalid status', () => {
    expect(() =>
      decodeOrThrow(serializedApprovalSchema)({
        approvalId: 'apr_1',
        id: 'apr_1',
        agent: 'ops-agent',
        action: 'delete-record',
        status: 'cancelled',
        timeout: 3600,
        actionExecuted: false,
        escalated: false,
        createdAt: '2026-05-16T12:00:00Z',
        expiresAt: '2026-05-16T13:00:00Z',
      })
    ).toThrow()
  })

  test('rejects a missing required field (agent)', () => {
    expect(() =>
      decodeOrThrow(serializedApprovalSchema)({
        approvalId: 'apr_1',
        id: 'apr_1',
        action: 'delete-record',
        status: 'pending',
        timeout: 3600,
        actionExecuted: false,
        escalated: false,
        createdAt: '2026-05-16T12:00:00Z',
        expiresAt: '2026-05-16T13:00:00Z',
      })
    ).toThrow()
  })
})

describe('executeResultSchema', () => {
  test('parses a completed result', () => {
    const result = decodeOrThrow(executeResultSchema)({
      status: 'completed',
      approvalRequired: false,
      agent: 'ops-agent',
    })
    expect(result.status).toBe('completed')
  })

  test('parses a pending_approval result', () => {
    const result = decodeOrThrow(executeResultSchema)({
      status: 'pending_approval',
      approvalRequired: true,
      approvalId: 'apr_1',
      agent: 'ops-agent',
    })
    expect(result.status).toBe('pending_approval')
  })

  test('parses a queued result', () => {
    const result = decodeOrThrow(executeResultSchema)({
      status: 'queued',
      agent: 'ops-agent',
      reason: 'rate limit reached',
    })
    expect(result.status).toBe('queued')
  })

  test('rejects a completed result with approvalRequired: true', () => {
    expect(() =>
      decodeOrThrow(executeResultSchema)({
        status: 'completed',
        approvalRequired: true,
        agent: 'ops-agent',
      })
    ).toThrow()
  })

  test('rejects a pending_approval result missing approvalId', () => {
    expect(() =>
      decodeOrThrow(executeResultSchema)({
        status: 'pending_approval',
        approvalRequired: true,
        agent: 'ops-agent',
      })
    ).toThrow()
  })

  test('rejects an unknown status', () => {
    expect(() =>
      decodeOrThrow(executeResultSchema)({ status: 'failed', agent: 'ops-agent' })
    ).toThrow()
  })
})

describe('agentListResponseSchema', () => {
  test('accepts the empty inventory of a caller who may trigger nothing', () => {
    expect(decodeOrThrow(agentListResponseSchema)([])).toEqual([])
  })
})

describe('agentMemberUsageResponseSchema', () => {
  test('decodes a member halfway through her monthly allowance', () => {
    const usage = decodeOrThrow(agentMemberUsageResponseSchema)({
      agent: 'kit-assistant',
      period: 'month',
      periodStart: '2026-11-01T00:00:00.000Z',
      resetsAt: '2026-12-01T00:00:00.000Z',
      tokensUsed: 10_000,
      tokensAllowed: 20_000,
    })
    expect(usage.tokensAllowed - usage.tokensUsed).toBe(10_000)
  })

  test('refuses a period the engine never counts', () => {
    expect(() =>
      decodeOrThrow(agentMemberUsageResponseSchema)({
        agent: 'kit-assistant',
        period: 'week',
        periodStart: '2026-11-09T00:00:00.000Z',
        resetsAt: '2026-11-16T00:00:00.000Z',
        tokensUsed: 0,
        tokensAllowed: 20_000,
      })
    ).toThrow()
  })
})

describe('embedChatRequestSchema', () => {
  test('accepts a message with the turns before it', () => {
    const body = Schema.decodeSync(embedChatRequestSchema)({
      message: 'And on Sunday?',
      history: [
        { role: 'visitor', text: 'When do you open?' },
        { role: 'agent', text: 'From 7 am, Tuesday to Saturday.' },
      ],
    })
    expect(body.history).toHaveLength(2)
  })

  test('refuses an empty message and more than 20 earlier turns', () => {
    const decode = Schema.decodeUnknownSync(embedChatRequestSchema)
    expect(() => decode({ message: '' })).toThrow()
    const turn = { role: 'visitor', text: 'Hello' }
    expect(() =>
      decode({ message: 'Hi', history: Array.from({ length: 21 }, () => turn) })
    ).toThrow()
  })
})

describe('embedChatResponseSchema', () => {
  test('decodes a reply', () => {
    expect(Schema.decodeSync(embedChatResponseSchema)({ reply: 'We open at 7.' }).reply).toBe(
      'We open at 7.'
    )
  })
})
