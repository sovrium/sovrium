/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { requiresApproval } from './agent-gate-validation'
import { agentHeldOnMailRun, isHeldOnMailRun } from './mail-run-hold-service'
import { AgentActionSchema, type AgentAction } from './tools'
import type { Agent } from './agent'

const EVERY_ACTION = AgentActionSchema.literals as readonly AgentAction[]

const READS = [
  'record.read',
  'record.list',
  'state.get',
  'state.list',
  'file.download',
  'file.list',
  'file.getMetadata',
  'manual.search',
  'manual.read',
  'ai.generate',
  'ai.classify',
  'ai.extract',
  'computer.list',
  'computer.read',
  'computer.search',
  'computer.notify',
]

describe('isHeldOnMailRun', () => {
  test('holds every write and every outbound call, and runs the reads', () => {
    const held = EVERY_ACTION.filter((action) => isHeldOnMailRun(action, []))
    expect(held.toSorted()).toEqual(
      EVERY_ACTION.filter((action) => !READS.includes(action)).toSorted()
    )
    expect(READS.every((action) => !isHeldOnMailRun(action, []))).toBe(true)
  })

  test('agentAllow lets the two writes inside the app run, and nothing else', () => {
    expect(isHeldOnMailRun('record.create', ['record.create'])).toBe(false)
    expect(isHeldOnMailRun('record.update', ['record.create'])).toBe(true)
    expect(isHeldOnMailRun('email.send', ['email.send'])).toBe(true)
    expect(isHeldOnMailRun('record.delete', ['record.delete'])).toBe(true)
  })

  test('holds any tool that is not an agent action', () => {
    expect(isHeldOnMailRun('crm_create_contact', [])).toBe(true)
  })
})

describe('agentHeldOnMailRun', () => {
  const agent = {
    name: 'triage',
    role: 'member',
    systemPrompt: 'Triage.',
    tools: { tables: ['tickets'], actions: ['record.read', 'record.create', 'record.delete'] },
    approval: { mode: 'none', timeout: 900 },
  } as unknown as Agent

  test('holds what a mail run holds, whatever the approval mode said, keeping its timeout', () => {
    const held = agentHeldOnMailRun(agent, ['record.create'])
    expect(requiresApproval(held, 'record.delete')).toBe(true)
    expect(requiresApproval(held, 'email.send')).toBe(true)
    expect(requiresApproval(held, 'record.create')).toBe(false)
    expect(requiresApproval(held, 'record.read')).toBe(false)
    expect(held.approval?.timeout).toBe(900)
  })
})
