/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REMOVED_ANALYTICS_HINTS, migrationHintForRemovedAnalyticsKey } from './removed-keys'

describe('migrationHintForRemovedAnalyticsKey', () => {
  test('says nothing about a key it does not list', () => {
    expect(migrationHintForRemovedAnalyticsKey('analytics', 'retentionDays')).toBeUndefined()
    expect(migrationHintForRemovedAnalyticsKey('analytics', 'profile')).toBeUndefined()
  })

  test('names the fixed behaviour for each removed key', () => {
    expect(migrationHintForRemovedAnalyticsKey('analytics', 'respectDoNotTrack')).toContain(
      'never recorded'
    )
    expect(
      migrationHintForRemovedAnalyticsKey('analytics', 'respectGlobalPrivacyControl')
    ).toContain('never recorded')
    expect(migrationHintForRemovedAnalyticsKey('analytics', 'sessionTimeout')).toContain(
      '30 minutes'
    )
  })

  test('says nothing about those keys elsewhere', () => {
    expect(migrationHintForRemovedAnalyticsKey('pages[0].meta', 'sessionTimeout')).toBeUndefined()
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_ANALYTICS_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})
