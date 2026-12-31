/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRowRuleExemptRoles } from './row-rule-exempt-roles-validation'

const app = (exemptRoles: readonly string[]) => ({
  auth: { roles: [{ name: 'editor' }] },
  tables: [
    {
      name: 'posts',
      rowLevelPermissions: {
        read: {
          when: { field: 'status', operator: 'eq' as const, value: 'Published' },
          exemptRoles,
        },
      },
    },
  ],
})

describe('validateRowRuleExemptRoles', () => {
  test('accepts declared and built-in roles', () => {
    expect(validateRowRuleExemptRoles(app(['editor', 'member']))).toBeUndefined()
  })
  test('refuses a role the app does not declare, naming it', () => {
    expect(validateRowRuleExemptRoles(app(['chief-editor']))).toContain('"chief-editor"')
    expect(validateRowRuleExemptRoles(app(['chief-editor']))).toContain('does not declare')
  })
})
