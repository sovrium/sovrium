/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { migrationHintForExcessKey } from './removed-key-hints'

describe('migrationHintForExcessKey', () => {
  test('answers for a promoted type', () => {
    expect(
      migrationHintForExcessKey('pages[0].components[0]', 'native-select', 'native')
    ).toContain('drop the key')
  })

  test('answers for a removed page-form key', () => {
    expect(migrationHintForExcessKey('pages[0].components[0]', 'form', 'wizard')).toContain(
      '`forms[]`'
    )
  })

  test('answers for disabledWhen on a hosted form field', () => {
    expect(migrationHintForExcessKey('forms[0].fields[1]', undefined, 'disabledWhen')).toContain(
      '`visibleWhen`'
    )
  })

  test('answers for conditions on a single-select table field', () => {
    expect(
      migrationHintForExcessKey('tables[0].fields[2]', 'single-select', 'conditions')
    ).toContain('kind: lock')
  })

  test('names the new key for a renamed type under design.components', () => {
    expect(migrationHintForExcessKey('design.components', undefined, 'divider')).toContain(
      '`design.components.separator`'
    )
    expect(migrationHintForExcessKey('design.components', undefined, 'empty-state')).toContain(
      '`design.components.empty`'
    )
    // `calendar` and `drawer` are styleable types, with their shadcn meaning.
    expect(migrationHintForExcessKey('design.components', undefined, 'calendar')).toBeUndefined()
    expect(migrationHintForExcessKey('design', undefined, 'divider')).toBeUndefined()
    // `command` takes a `design.components` entry, so its old name points at it.
    expect(migrationHintForExcessKey('design.components', undefined, 'command-palette')).toContain(
      '`design.components.command`'
    )
  })

  test('is undefined for a key nobody lists', () => {
    expect(migrationHintForExcessKey('pages[0].components[0]', 'text', 'tag')).toBeUndefined()
  })
})
