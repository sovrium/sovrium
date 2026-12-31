/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { conflictingKeys, translationOutcome } from './translation-service'

const SCOPE = {
  defaultLanguage: 'en',
  translations: {
    en: { 'dashboard.title': 'Support overview' },
    fr: { 'dashboard.title': 'Vue d’ensemble' },
    de: {},
  },
}
const EDIT = { key: '$t:dashboard.title', configText: '$t:dashboard.title', text: 'At a glance' }

describe('translationOutcome', () => {
  test('writes the default language and names each other language holding the key', () => {
    expect(translationOutcome(EDIT, SCOPE)).toEqual({
      written: 'en',
      needsTranslation: ['fr'],
      write: { language: 'en', key: 'dashboard.title', text: 'At a glance' },
    })
  })

  test('writes nothing for a key the default language lacks, and says why', () => {
    const outcome = translationOutcome({ ...EDIT, key: '$t:other', configText: '$t:other' }, SCOPE)
    expect(outcome.write).toBeUndefined()
    expect(outcome.reason).toContain('holds no entry for other')
  })

  test('writes nothing for a text holding more than its key', () => {
    expect(
      translationOutcome({ ...EDIT, configText: '$t:dashboard.title — today' }, SCOPE).write
    ).toBeUndefined()
  })

  test('writes nothing where the translations cannot be edited', () => {
    const outcome = translationOutcome(EDIT, { ...SCOPE, unwritable: 'Code.' })
    expect(outcome.write).toBeUndefined()
    expect(outcome.reason).toBe('Code. Change the en entry for dashboard.title there.')
  })
})

describe('conflictingKeys', () => {
  test('names a key drawn two ways', () => {
    const write = { language: 'en', key: 'a', text: 'One' }
    expect([...conflictingKeys([write, { ...write, text: 'Two' }])]).toEqual(['a'])
    expect([...conflictingKeys([write, write])]).toEqual([])
  })
})
