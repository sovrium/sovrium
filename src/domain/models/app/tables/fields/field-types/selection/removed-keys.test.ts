/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  REMOVED_SELECTION_FIELD_KEYS,
  migrationHintForRemovedSelectionFieldKey,
} from './removed-keys'

describe('migrationHintForRemovedSelectionFieldKey', () => {
  test('refuses conditions on a single-select field, naming the rules lock', () => {
    const hint = migrationHintForRemovedSelectionFieldKey(
      'tables[0].fields[2]',
      'single-select',
      'conditions'
    )
    expect(hint).toContain('`conditions` has been removed')
    expect(hint).toContain('rules: [{')
    expect(hint).toContain('kind: lock')
  })

  test('says nothing about another field type, another node, or a key it does not list', () => {
    expect(
      migrationHintForRemovedSelectionFieldKey('tables[0].fields[2]', 'multi-select', 'conditions')
    ).toBeUndefined()
    expect(
      migrationHintForRemovedSelectionFieldKey('forms[0].fields[2]', 'single-select', 'conditions')
    ).toBeUndefined()
    expect(
      migrationHintForRemovedSelectionFieldKey('tables[0].fields[2]', 'single-select', 'tag')
    ).toBeUndefined()
  })

  test('every removed key names a replacement', () => {
    for (const key of REMOVED_SELECTION_FIELD_KEYS) {
      expect(
        migrationHintForRemovedSelectionFieldKey('tables[3].fields[1]', 'single-select', key)
      ).toContain('rules: [{')
    }
  })
})
