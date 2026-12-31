/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { COMPONENT_UI_STRINGS } from './interpreter-ui-strings-components'

describe('COMPONENT_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(COMPONENT_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French', () => {
    const incomplete = Object.entries(COMPONENT_UI_STRINGS)
      .filter(([, catalog]) => !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('keeps the English words the components drew before the key existed', () => {
    expect(COMPONENT_UI_STRINGS['gallery.empty']?.['en']).toBe('No records yet.')
    expect(COMPONENT_UI_STRINGS['tree.loadFailed']?.['en']).toBe(
      '{label} could not be loaded. Refresh to try again.'
    )
    expect(COMPONENT_UI_STRINGS['action.completed']?.['en']).toBe('Action completed.')
    expect(COMPONENT_UI_STRINGS['action.accepted']?.['en']).toBe('The action is under way.')
  })

  test('keeps the English a Gantt timeline read out before its words were in the catalogue', () => {
    expect(COMPONENT_UI_STRINGS['timeline.summary']?.['en']).toBe('Summary')
    expect(COMPONENT_UI_STRINGS['timeline.summaryOf']?.['en']).toBe('Summary, {lane}')
    expect(COMPONENT_UI_STRINGS['timeline.milestone']?.['en']).toBe('Milestone:')
    expect(COMPONENT_UI_STRINGS['timeline.criticalPath']?.['en']).toBe('(critical path)')
  })

  test('words a failed read of a page, and of one section, with a Retry, in both languages', () => {
    expect(COMPONENT_UI_STRINGS['page.readFailed']).toEqual({
      en: 'This page’s data could not be loaded.',
      fr: 'Les données de cette page n’ont pas pu être chargées.',
    })
    expect(COMPONENT_UI_STRINGS['page.sectionReadFailed']).toEqual({
      en: 'This section’s data could not be loaded.',
      fr: 'Les données de cette section n’ont pas pu être chargées.',
    })
    expect(COMPONENT_UI_STRINGS['page.retry']).toEqual({ en: 'Retry', fr: 'Réessayer' })
  })

  test('words the password rule with the catalogue’s `{count}` placeholder', () => {
    expect(COMPONENT_UI_STRINGS['password.minLength']).toEqual({
      en: 'At least {count} characters',
      fr: 'Au moins {count} caractères',
    })
  })
})
