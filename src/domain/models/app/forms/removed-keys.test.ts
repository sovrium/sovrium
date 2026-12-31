/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REMOVED_HOSTED_FORM_HINTS, migrationHintForRemovedHostedFormKey } from './removed-keys'

describe('migrationHintForRemovedHostedFormKey', () => {
  test('refuses disabledWhen on a hosted form field, naming visibleWhen', () => {
    const hint = migrationHintForRemovedHostedFormKey('forms[0].fields[1]', 'disabledWhen')
    expect(hint).toContain('`disabledWhen` has been removed')
    expect(hint).toContain('`visibleWhen`')
  })

  test('says nothing about a page form field, a button, or a key it does not list', () => {
    expect(
      migrationHintForRemovedHostedFormKey('pages[0].components[0].fields[0]', 'disabledWhen')
    ).toBeUndefined()
    expect(
      migrationHintForRemovedHostedFormKey('pages[0].components[1]', 'disabledWhen')
    ).toBeUndefined()
    expect(migrationHintForRemovedHostedFormKey('forms[0].fields[1]', 'tag')).toBeUndefined()
  })

  test("refuses `refresh` on an appointment question's busyTimes, naming the five-minute period", () => {
    const hint = migrationHintForRemovedHostedFormKey('forms[0].fields[2].busyTimes', 'refresh')
    expect(hint).toContain('`refresh` has been removed')
    expect(hint).toContain('every five minutes')
    expect(migrationHintForRemovedHostedFormKey('forms[0].fields[2]', 'refresh')).toBeUndefined()
  })

  test('refuses antiSpam on a hosted form, naming the protection every form carries', () => {
    const hint = migrationHintForRemovedHostedFormKey('forms[3]', 'antiSpam')
    expect(hint).toContain('`antiSpam` has been removed')
    expect(hint).toContain('10 answers per visitor address')
    expect(migrationHintForRemovedHostedFormKey('forms[3].fields[0]', 'antiSpam')).toBeUndefined()
  })

  test("refuses delaySeconds on a form's success or an ending's, naming the redirect that leaves at once", () => {
    expect(migrationHintForRemovedHostedFormKey('forms[0].onSuccess', 'delaySeconds')).toContain(
      'leaves at once'
    )
    expect(
      migrationHintForRemovedHostedFormKey('forms[2].endings[1].onSuccess', 'delaySeconds')
    ).toContain('`delaySeconds` has been removed')
    expect(migrationHintForRemovedHostedFormKey('forms[0]', 'delaySeconds')).toBeUndefined()
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_HOSTED_FORM_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})
