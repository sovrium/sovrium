/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  PROMOTED_TYPE_REFUSED_KEYS,
  migrationHintForPromotedTypeKey,
} from './promoted-removed-keys'

describe('migrationHintForPromotedTypeKey', () => {
  test('every refused key names its key and its type, and points somewhere', () => {
    for (const [type, keys] of Object.entries(PROMOTED_TYPE_REFUSED_KEYS)) {
      expect(keys.length).toBeGreaterThan(0)
      for (const key of keys) {
        const message = migrationHintForPromotedTypeKey(type, key)
        expect(message).toStartWith(`\`${key}\` does not apply to a`)
        expect(message).toContain(`\`${type}\``)
        expect(message).toMatch(/drop the key|`type: [a-z-]+`|`align: /)
      }
    }
  })

  test('a select names the type its retired switch became', () => {
    expect(migrationHintForPromotedTypeKey('select', 'native')).toContain('`type: native-select`')
    expect(migrationHintForPromotedTypeKey('select', 'searchable')).toContain('`type: combobox`')
    expect(migrationHintForPromotedTypeKey('card', 'side')).toContain('`type: bubble`')
  })

  test('says nothing about a key the type accepts, an unknown type, or no type', () => {
    expect(migrationHintForPromotedTypeKey('native-select', 'options')).toBeUndefined()
    expect(migrationHintForPromotedTypeKey('select', 'options')).toBeUndefined()
    expect(migrationHintForPromotedTypeKey(undefined, 'native')).toBeUndefined()
  })
})
