/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { countDatabaseListeners } from './app-database-listeners-service'
import type { App } from './app'

const table = (fieldType: string) => ({
  id: 1,
  name: 'notes',
  fields: [{ id: 1, name: 'body', type: fieldType }],
})

const knowingAgent = (name: string) => ({
  name,
  knowledge: { tables: [{ table: 'notes', fields: ['body'] }] },
})

describe('countDatabaseListeners', () => {
  test('an app without AI fields or knowledge opens no listener', () => {
    expect(
      countDatabaseListeners({ name: 'a', tables: [table('long-text')] } as unknown as App)
    ).toBe(0)
  })

  test('an AI compute field opens the compute listener', () => {
    expect(
      countDatabaseListeners({ name: 'a', tables: [table('ai-summary')] } as unknown as App)
    ).toBe(1)
  })

  test('agents with knowledge tables open the knowledge listener once, whatever their number', () => {
    expect(
      countDatabaseListeners({
        name: 'a',
        tables: [table('ai-summary')],
        agents: [knowingAgent('one'), knowingAgent('two')],
      } as unknown as App)
    ).toBe(2)
  })
})
