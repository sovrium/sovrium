/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SYSTEM_AGENT_NAME } from './agent-identity'
import { buildSystemAgent, buildSystemAgentPrompt } from './system-agent-service'

const APP = {
  name: 'atelier-nord-crm',
  description: 'Customer relationships for the Atelier Nord woodshop',
}
const CUSTOMERS = { name: 'customers', fields: [{ name: 'name' }, { name: 'city' }] }

describe('buildSystemAgentPrompt', () => {
  test('names the app, its description and every table it is handed, with its fields', () => {
    const prompt = buildSystemAgentPrompt(APP, [CUSTOMERS])
    expect(prompt).toContain('atelier-nord-crm')
    expect(prompt).toContain('Customer relationships for the Atelier Nord woodshop')
    expect(prompt).toContain('- customers (fields: name, city)')
  })

  test('names no table it was not handed — the caller scope decides the list', () => {
    expect(buildSystemAgentPrompt(APP, [CUSTOMERS])).not.toContain('invoices')
  })

  test('omits the description line when the app has none', () => {
    expect(buildSystemAgentPrompt({ name: 'bare' }, [])).not.toContain('About this application')
  })

  test('says so when the caller can read no table at all', () => {
    expect(buildSystemAgentPrompt(APP, [])).toContain('cannot read any data table')
  })

  test('states that the agent only reads', () => {
    expect(buildSystemAgentPrompt(APP, [])).toMatch(/cannot create, update or delete/)
  })
})

describe('buildSystemAgent', () => {
  test('carries the reserved system name and the generated prompt', () => {
    const agent = buildSystemAgent(APP, [CUSTOMERS])
    expect(agent.name).toBe(SYSTEM_AGENT_NAME)
    expect(agent.systemPrompt).toBe(buildSystemAgentPrompt(APP, [CUSTOMERS]))
  })
})
