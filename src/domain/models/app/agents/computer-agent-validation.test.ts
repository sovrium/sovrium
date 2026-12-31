/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sendsOut, validateComputerAgents } from './computer-agent-validation'
import { AgentActionSchema, type AgentAction } from './tools'

const EVERY_ACTION = AgentActionSchema.literals as readonly AgentAction[]

/** The closed list of actions that send data out of the app. */
const OUTBOUND: ReadonlySet<AgentAction> = new Set<AgentAction>([
  'email.send',
  'http.request',
  'browser.use',
  'file.upload',
  'auth.createUser',
  'code.runTypescript',
])

const filer = (actions: readonly string[], extra: Record<string, unknown> = {}) => ({
  agents: [
    {
      name: 'contract-filer',
      tools: { actions },
      permissions: { trigger: 'none' },
      ...extra,
    },
  ],
})

describe('sendsOut', () => {
  test.each(EVERY_ACTION.map((action) => [action, OUTBOUND.has(action)] as const))(
    '%s sends data out of the app: %p',
    (action, outbound) => {
      expect(sendsOut(action)).toBe(outbound)
    }
  )
})

describe('validateComputerAgents', () => {
  test('accepts an agent only automations reach, reading and recording', () => {
    expect(validateComputerAgents(filer(['computer.read', 'record.create']))).toBeUndefined()
  })

  test('refuses a computer tool on an agent people beyond the admins may chat with, naming both', () => {
    for (const trigger of [['member', 'admin'], 'authenticated', undefined]) {
      const refusal = validateComputerAgents(
        filer(['computer.read'], { permissions: trigger === undefined ? {} : { trigger } })
      )
      expect(refusal, String(trigger)).toContain('contract-filer')
      expect(refusal).toContain('computer.read')
    }
    expect(
      validateComputerAgents(filer(['computer.read'], { permissions: { trigger: ['admin'] } }))
    ).toBeUndefined()
  })

  test('refuses a read and an outbound action that does not wait, naming both', () => {
    for (const action of OUTBOUND) {
      const refusal = validateComputerAgents(filer(['computer.read', action]))
      expect(refusal, action).toContain('computer.read')
      expect(refusal).toContain(action)
    }
  })

  test('counts the code a model writes as outbound: it reaches the network itself', () => {
    expect(validateComputerAgents(filer(['computer.read', 'code.runTypescript']))).toContain(
      "'code.runTypescript'"
    )
    expect(
      validateComputerAgents(
        filer(['computer.read', 'code.runTypescript'], {
          approval: { mode: 'selective', required: ['code.runTypescript'] },
        })
      )
    ).toBeUndefined()
  })

  test('applies the same rule to a search, which reads what a folder holds', () => {
    const refusal = validateComputerAgents(filer(['computer.search', 'email.send']))
    expect(refusal).toContain('computer.search')
    expect(refusal).toContain('email.send')
    expect(validateComputerAgents(filer(['computer.search', 'record.create']))).toBeUndefined()
    expect(
      validateComputerAgents(filer(['computer.search'], { mcp: { servers: ['crm'] } }))
    ).toContain('crm')
  })

  test('accepts the outbound action once it waits for approval', () => {
    const held = { approval: { mode: 'selective', required: ['email.send'] } }
    expect(validateComputerAgents(filer(['computer.read', 'email.send'], held))).toBeUndefined()
    expect(
      validateComputerAgents(filer(['computer.read', 'email.send'], { approval: { mode: 'all' } }))
    ).toBeUndefined()
  })

  test('refuses a read beside an MCP server unless every call waits, naming the server', () => {
    const mcp = { mcp: { servers: ['crm'] } }
    expect(validateComputerAgents(filer(['computer.read'], mcp))).toContain('crm')
    expect(
      validateComputerAgents(filer(['computer.read'], { ...mcp, approval: { mode: 'all' } }))
    ).toBeUndefined()
    expect(validateComputerAgents(filer(['computer.list'], mcp))).toBeUndefined()
  })
})
