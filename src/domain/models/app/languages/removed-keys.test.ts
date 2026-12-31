/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REMOVED_LANGUAGES_HINTS, migrationHintForRemovedLanguagesKey } from './removed-keys'

describe('migrationHintForRemovedLanguagesKey', () => {
  test('says nothing about a key it does not list', () => {
    expect(migrationHintForRemovedLanguagesKey('languages', 'default')).toBeUndefined()
    expect(migrationHintForRemovedLanguagesKey('languages', 'supported')).toBeUndefined()
  })

  test('refuses `persistSelection`, saying the choice is always remembered', () => {
    const hint = migrationHintForRemovedLanguagesKey('languages', 'persistSelection')
    expect(hint).toContain('`persistSelection` has been removed')
    expect(hint).toContain('always remembered')
    expect(migrationHintForRemovedLanguagesKey('tables[0]', 'persistSelection')).toBeUndefined()
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_LANGUAGES_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})
