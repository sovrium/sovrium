/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  agentActionKey,
  buildAgentActionTools,
  buildAgentSystemPrompt,
  isAgentActionName,
  isManualAction,
  needsAutomationRun,
  toActionProps,
  toolCallTable,
} from './agent-turn-service'
import type { Agent } from './agent'

const agent = {
  name: 'intake-agent',
  role: 'admin',
  systemPrompt: 'You file leads.',
  instructions: ['Be brief.', 'Never invent an email.'],
  tools: { tables: ['leads'], actions: ['record.create', 'email.send'] },
} as unknown as Agent

describe('buildAgentSystemPrompt', () => {
  test('appends the numbered instructions, then the allowlist', () => {
    expect(buildAgentSystemPrompt(agent)).toBe(
      [
        'You file leads.',
        '',
        '1. Be brief.',
        '2. Never invent an email.',
        '',
        'Your capabilities are restricted to the following allowlist:',
        '- Tables you may access: leads',
        '- Actions you may perform: record.create, email.send',
      ].join('\n')
    )
  })

  test('resolves {{userRole}} to the agent role, and {{appName}} when the app name is given', () => {
    const templated = {
      ...agent,
      instructions: undefined,
      tools: undefined,
      systemPrompt: 'You serve {{appName}} as {{userRole}}. {{unknown}} stays.',
    } as unknown as Agent
    expect(buildAgentSystemPrompt(templated, 'lead-desk')).toBe(
      'You serve lead-desk as admin. {{unknown}} stays.'
    )
    expect(buildAgentSystemPrompt(templated)).toBe(
      'You serve {{appName}} as admin. {{unknown}} stays.'
    )
  })
})

describe('buildAgentActionTools', () => {
  test('offers one tool per allowlisted action, named after it', () => {
    const names = buildAgentActionTools(agent).map((tool) => tool.function.name)
    expect(names).toEqual(['record.create', 'email.send'])
  })

  test('offers nothing to an agent without tools', () => {
    expect(buildAgentActionTools({ ...agent, tools: undefined } as Agent)).toEqual([])
  })

  test('names the whole allowlist in each description by default', () => {
    const [create] = buildAgentActionTools(agent)
    expect(create?.function.description).toContain('Allowlisted tables: leads.')
  })

  test('names only the tables `tablesFor` keeps for each action', () => {
    const wide = { ...agent, tools: { tables: ['leads', 'payroll'], actions: ['record.list'] } }
    const [list] = buildAgentActionTools(wide as Agent, () => ['leads'])
    expect(JSON.stringify(list)).toContain('leads')
    expect(JSON.stringify(list)).not.toContain('payroll')
    const [none] = buildAgentActionTools(wide as Agent, () => [])
    expect(none?.function.description).toContain('Allowlisted tables: none.')
  })
})

describe('the manual tools', () => {
  const helper = {
    ...agent,
    tools: { tables: ['guides'], actions: ['manual.search', 'manual.read'] },
  } as unknown as Agent

  test('are recognised as manual actions, and nothing else is', () => {
    expect(isManualAction('manual.search')).toBe(true)
    expect(isManualAction('manual.read')).toBe(true)
    expect(isManualAction('record.read')).toBe(false)
    expect(isManualAction('manual')).toBe(false)
  })

  test('take their one argument and name no table', () => {
    const [search, read] = buildAgentActionTools(helper)
    expect(search?.function.name).toBe('manual.search')
    expect(search?.function.parameters).toEqual({
      type: 'object',
      properties: { query: { type: 'string', description: 'The words to look for.' } },
      required: ['query'],
    })
    expect(search?.function.description).not.toContain('Allowlisted tables')
    expect(read?.function.name).toBe('manual.read')
    expect(read?.function.parameters['required']).toEqual(['address'])
  })
})

describe('tool call helpers', () => {
  test('recognise agent actions and split them into handler keys', () => {
    expect(isAgentActionName('record.create')).toBe(true)
    expect(isAgentActionName('query_leads')).toBe(false)
    expect(agentActionKey('http.request')).toEqual({ type: 'http', operator: 'request' })
  })

  test('read the table and fold a record id onto `id`', () => {
    expect(toolCallTable({ table: 'leads' })).toBe('leads')
    expect(toolCallTable({})).toBeUndefined()
    expect(toolCallTable({ table: null })).toBeUndefined()
    expect(toolCallTable({ table: ['leads'] })).toBe('["leads"]')
    expect(toolCallTable({ table: 7 })).toBe('7')
    expect(toActionProps('record.read', { table: 'leads', recordId: 7 })).toEqual({
      table: 'leads',
      recordId: 7,
      id: '7',
    })
  })

  test("read an email's text as its body", () => {
    expect(toActionProps('email.send', { to: 'a@b.c', text: 'Hi' })).toEqual({
      to: 'a@b.c',
      text: 'Hi',
      body: 'Hi',
    })
  })

  test("never take an email's sender or blind copy from the model", () => {
    expect(
      toActionProps('email.send', {
        to: 'a@b.c',
        subject: 'Hello',
        body: 'Hi',
        from: 'ceo@example.com',
        bcc: ['outsider@example.net'],
        cc: 'team@b.c',
      })
    ).toEqual({ to: 'a@b.c', subject: 'Hello', body: 'Hi', cc: 'team@b.c' })
  })
})

describe('needsAutomationRun', () => {
  test('only the state actions need an automation run to key their values by', () => {
    expect(needsAutomationRun('state.set')).toBe(true)
    expect(needsAutomationRun('state.list')).toBe(true)
    expect(needsAutomationRun('record.create')).toBe(false)
    expect(needsAutomationRun('http.request')).toBe(false)
  })
})
