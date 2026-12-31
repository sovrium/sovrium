/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRowRuleGrantRoles } from './row-rule-grant-role-validation'

const tableNaming = (value: unknown) => ({
  name: 'requests',
  rowLevelPermissions: {
    read: { when: { field: 'project', operator: 'in' as const, value: value as string } },
  },
})

describe('validateRowRuleGrantRoles', () => {
  const auth = { roles: [{ name: 'project-manager' }, { name: 'client' }] }

  test('accepts a declared role, in either spelling', () => {
    expect(
      validateRowRuleGrantRoles({
        auth,
        tables: [tableNaming('$currentUser.assignments.projects.client')],
      })
    ).toBeUndefined()
    expect(
      validateRowRuleGrantRoles({
        auth,
        tables: [
          tableNaming({
            kind: 'currentUser',
            path: { kind: 'assignment', tableSlug: 'projects', role: 'project-manager' },
          }),
        ],
      })
    ).toBeUndefined()
  })

  test('accepts a reference with no role', () => {
    expect(
      validateRowRuleGrantRoles({ tables: [tableNaming('$currentUser.assignments.projects')] })
    ).toBeUndefined()
  })

  test('refuses an undeclared role, naming it and auth.roles', () => {
    const message = validateRowRuleGrantRoles({
      auth,
      tables: [tableNaming('$currentUser.assignments.projects.project-lead')],
    })
    expect(message).toContain('"project-lead"')
    expect(message).toContain('auth.roles')
    expect(message).toContain('requests')
  })

  test('refuses any role when the app declares none', () => {
    expect(
      validateRowRuleGrantRoles({
        tables: [tableNaming('$currentUser.assignments.projects.client')],
      })
    ).toContain('declared: none')
  })
})
