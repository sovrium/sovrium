/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  approvalArguments,
  approvalRecordFromStored,
  approvalStateAt,
  buildApprovalRecord,
  isOvertakenByRow,
} from './approval-record-service'
import type { Agent } from './agent'

const agent = {
  name: 'followup-agent',
  role: 'admin',
  systemPrompt: 'x',
  approval: { mode: 'all', timeout: 60, escalation: { after: 30, to: 'boss@example.com' } },
} as unknown as Agent

const record = buildApprovalRecord({
  id: 'a1',
  nowMs: 1000,
  agent,
  action: 'record.create',
  payload: { table: 'tasks' },
  requestedById: undefined,
})

describe('buildApprovalRecord', () => {
  test('opens a pending request with its deadline and escalation instant', () => {
    expect(record).toMatchObject({
      id: 'a1',
      action: 'record.create',
      status: 'pending',
      expiresAtMs: 61_000,
      escalateAfterMs: 31_000,
      escalatedTo: 'boss@example.com',
    })
  })
})

describe('approvalStateAt', () => {
  test('keeps a fresh request pending, escalates it, then expires it', () => {
    expect(approvalStateAt(record, 2000)).toEqual({ status: 'pending', escalated: false })
    expect(approvalStateAt(record, 31_000)).toEqual({ status: 'pending', escalated: true })
    expect(approvalStateAt(record, 61_000).status).toBe('expired')
  })

  test('never moves a decided request', () => {
    expect(approvalStateAt({ ...record, status: 'approved' }, 99_000).status).toBe('approved')
  })
})

describe('isOvertakenByRow', () => {
  test('a row closed while the request is still pending here, or that keeps no call', () => {
    expect(isOvertakenByRow({ status: 'pending' }, { status: 'rejected' })).toBe(true)
    expect(isOvertakenByRow({ status: 'approved' }, { status: 'approved', emptied: true })).toBe(
      true
    )
  })

  test('not a row that says the same, or is behind a decision just taken here', () => {
    expect(isOvertakenByRow({ status: 'pending' }, { status: 'pending' })).toBe(false)
    expect(isOvertakenByRow({ status: 'approved' }, { status: 'pending' })).toBe(false)
  })
})

describe('approvalArguments', () => {
  test('the call as the agent wrote it, without the action name', () => {
    expect(
      approvalArguments({ actionPayload: { action: 'record.delete', table: 'tickets', id: 4 } })
    ).toEqual({ table: 'tickets', id: 4 })
  })

  test('a long text and a long list are cut, whatever their depth', () => {
    const shown = approvalArguments({
      actionPayload: {
        action: 'email.send',
        body: 'x'.repeat(5000),
        to: Array.from({ length: 250 }, (_, i) => `p${String(i)}@example.com`),
        nested: { deeper: { text: 'y'.repeat(3000) } },
      },
    }) as { body: string; to: string[]; nested: { deeper: { text: string } } }
    expect(shown.body.length).toBe(2001)
    expect(shown.to.length).toBe(100)
    expect(shown.nested.deeper.text.endsWith('…')).toBe(true)
  })

  test('code the agent wrote is read whole, with everything it is handed', () => {
    const code = `/* ${'x'.repeat(9000)} */ async function execute() {}`
    const inputData = { rows: Array.from({ length: 250 }, (_, i) => ({ n: i })) }
    expect(
      approvalArguments({ actionPayload: { action: 'code.runTypescript', code, inputData } })
    ).toEqual({ code, inputData })
  })
})

describe('approvalRecordFromStored', () => {
  const stored = {
    id: 'a9',
    agentName: 'followup-agent',
    status: 'pending',
    actionPayload: { action: 'record.update', table: 'tasks', id: '3' },
    actionExecuted: false,
    executedAs: undefined,
    timeoutSeconds: 60,
    escalated: false,
    escalatedTo: undefined,
    createdAtMs: 5000,
    expiresAtMs: 65_000,
    requestedById: 'u1',
    origin: { kind: 'mail' as const, runId: 'r1', automation: 'inbox', messageId: 'm@x' },
    execution: undefined,
  }

  test('reads its action from the payload and its escalation from the agent', () => {
    expect(approvalRecordFromStored(stored, agent)).toMatchObject({
      action: 'record.update',
      status: 'pending',
      agentRole: 'admin',
      escalateAfterMs: 35_000,
      escalatedTo: 'boss@example.com',
      origin: { kind: 'mail', messageId: 'm@x' },
    })
  })

  test('an unknown status reads as expired, so nothing runs from it', () => {
    expect(approvalRecordFromStored({ ...stored, status: 'odd' }, agent).status).toBe('expired')
  })
})

describe('isOvertakenByRow', () => {
  test('a row closed or emptied while the request waits here says more than the server', () => {
    expect(isOvertakenByRow({ status: 'pending' }, { status: 'rejected' })).toBe(true)
    expect(isOvertakenByRow({ status: 'approved' }, { status: 'approved', emptied: true })).toBe(
      true
    )
  })

  test('a row merely behind says nothing new', () => {
    expect(isOvertakenByRow({ status: 'approved' }, { status: 'pending' })).toBe(false)
    expect(isOvertakenByRow({ status: 'pending' }, { status: 'pending', emptied: false })).toBe(
      false
    )
  })
})
