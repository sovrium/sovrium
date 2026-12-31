/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateRecordAgainstPredicate,
  projectWhenToFilter,
  type CurrentUserContext,
} from './row-level-evaluator-service'
import { exemptsFromRowRule, withRowRuleExemptions } from './row-rule-exemption-service'

const app = {
  tables: [
    {
      name: 'posts',
      rowLevelPermissions: {
        read: {
          when: { field: 'status', operator: 'eq' as const, value: 'Published' },
          exemptRoles: ['editor'],
        },
      },
    },
  ],
}

const ctx = (role: string, signedOut = false): CurrentUserContext => ({
  userId: 'u1',
  email: 'u@example.test',
  role,
  isUnrestricted: false,
  assignments: new Map(),
  heldFields: new Map(),
  ...(signedOut ? { signedOut: true } : {}),
})

describe('withRowRuleExemptions', () => {
  const wrapped = withRowRuleExemptions(app).tables[0]!.rowLevelPermissions.read.when
  const draft = { status: 'Draft' }

  test('an exempt role reads every row, in memory and in SQL', () => {
    expect(exemptsFromRowRule(wrapped, ctx('editor'))).toBe(true)
    expect(evaluateRecordAgainstPredicate(draft, wrapped, ctx('editor'))).toBe(true)
    expect(projectWhenToFilter(wrapped, ctx('editor'))).toEqual({ and: [] })
  })

  test('another role, a missing role and a signed-out visitor are narrowed', () => {
    for (const reader of [ctx('member'), ctx(''), ctx('editor', true)]) {
      expect(evaluateRecordAgainstPredicate(draft, wrapped, reader)).toBe(false)
      expect(evaluateRecordAgainstPredicate({ status: 'Published' }, wrapped, reader)).toBe(true)
    }
  })

  test('the roles never reach a serialised configuration', () => {
    expect(JSON.stringify(wrapped)).not.toContain('editor')
  })

  test('an app derived twice is wrapped once', () => {
    const twice = withRowRuleExemptions(withRowRuleExemptions(app))
    expect(twice.tables[0]!.rowLevelPermissions.read.when).toEqual(wrapped)
  })

  test('an app with no exemption is returned as is', () => {
    const plain = { tables: [{ rowLevelPermissions: undefined }] }
    expect(withRowRuleExemptions(plain)).toBe(plain)
  })
})
