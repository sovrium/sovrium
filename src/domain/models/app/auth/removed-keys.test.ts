/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REMOVED_AUTH_HINTS, migrationHintForRemovedAuthKey } from './removed-keys'

describe('migrationHintForRemovedAuthKey', () => {
  test('says nothing about a key it does not list', () => {
    expect(migrationHintForRemovedAuthKey('auth.strategies[0]', 'strategy')).toBeUndefined()
    expect(migrationHintForRemovedAuthKey('auth', 'strategies')).toBeUndefined()
  })

  test('names the fixed figure for each removed strategy key', () => {
    expect(migrationHintForRemovedAuthKey('auth.strategies[0]', 'maxPasswordLength')).toContain(
      '128 characters'
    )
    expect(migrationHintForRemovedAuthKey('auth.strategies[1]', 'expirationMinutes')).toContain(
      '15 minutes'
    )
    expect(migrationHintForRemovedAuthKey('auth.strategies[2]', 'codeMinutes')).toContain(
      '5 minutes'
    )
  })

  test('says nothing about those keys outside a strategy', () => {
    expect(migrationHintForRemovedAuthKey('auth', 'maxPasswordLength')).toBeUndefined()
    expect(migrationHintForRemovedAuthKey('auth.sessions', 'expirationMinutes')).toBeUndefined()
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_AUTH_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})
