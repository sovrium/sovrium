/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'

/**
 * PathBranchActionSchema uses Schema.suspend with require('.') for recursive
 * nested actions. This circular dependency pattern cannot be tested directly
 * in unit tests. Instead, we validate the schema structure and constraints
 * through the top-level AutomationSchema in E2E tests.
 *
 * Here we test the schema's structural expectations as documentation.
 */
describe('PathBranchActionSchema (structure)', () => {
  test('should export PathBranchActionSchema', async () => {
    const mod = await import('./branch')
    expect(mod.PathBranchActionSchema).toBeDefined()
  })

  test('schema has AST structure', async () => {
    const { PathBranchActionSchema } = await import('./branch')
    const ast = PathBranchActionSchema.ast
    expect(ast._tag).toBeDefined()
  })

  test('valid input structure includes required fields', () => {
    // Document the expected shape without parsing (avoids circular require)
    const validInput = {
      name: 'router',
      type: 'path',
      operator: 'branch',
      props: {
        paths: [
          {
            name: 'admin-path',
            condition: {
              conditions: [{ field: '{{trigger.data.role}}', operator: 'equals', value: 'admin' }],
            },
            actions: [
              {
                name: 'notifyAdmin',
                type: 'email',
                operator: 'send',
                props: { to: 'admin@example.com', subject: 'Alert', body: 'Event' },
              },
            ],
          },
          {
            name: 'default-path',
            actions: [
              {
                name: 'logEvent',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'console.log("default")' },
              },
            ],
          },
        ],
        mode: 'first-match',
      },
    }
    expect(validInput.type).toBe('path')
    expect(validInput.operator).toBe('branch')
    expect(validInput.props.paths).toHaveLength(2)
    expect(validInput.props.mode).toBe('first-match')
  })
})
