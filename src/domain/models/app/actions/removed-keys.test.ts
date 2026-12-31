/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { buildDecodeIssueReport } from '@/domain/models/app/app-excess-property-report'
import { REMOVED_ACTIONS_HINTS, migrationHintForRemovedActionsKey } from './removed-keys'
import type { SchemaIssue } from 'effect'

describe('migrationHintForRemovedActionsKey', () => {
  test('refuses `aiAccess` on an action template, naming the manual automation road', () => {
    const hint = migrationHintForRemovedActionsKey('actions[1]', 'aiAccess')
    expect(hint).toContain('`aiAccess` has been removed from action templates')
    expect(hint).toContain('manual trigger')
    expect(hint).toContain('`requiredRole`')
  })

  test('says nothing about another key, or about `aiAccess` below a template', () => {
    expect(migrationHintForRemovedActionsKey('actions[0]', 'name')).toBeUndefined()
    expect(migrationHintForRemovedActionsKey('actions[0].action', 'aiAccess')).toBeUndefined()
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_ACTIONS_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})

describe('a config still carrying `aiAccess` on an action template, through the real decode', () => {
  test('is refused with the migration sentence', () => {
    const result = Schema.decodeUnknownResult(AppSchema)(
      {
        name: 'desk',
        actions: [
          {
            name: 'notify',
            action: { name: 'pause', type: 'delay', operator: 'wait', props: { duration: '30s' } },
            aiAccess: true,
          },
        ],
      },
      { onExcessProperty: 'error', errors: 'all' }
    )
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isSuccess(result)) return
    const { issue } = result.failure as { readonly issue: SchemaIssue.Issue }
    expect(buildDecodeIssueReport(issue, new Map()).join('\n')).toContain(
      '`aiAccess` has been removed from action templates'
    )
  })
})
