/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isWrittenByKey,
  newLabelsWords,
  untranslatedWords,
  withKeyBeside,
  withNewKeys,
  wordIn,
} from './edit-operation-new-words-service'

const DOC = {
  languages: {
    default: 'en',
    supported: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
    ],
    translations: {
      en: { 'late.tab': 'Late', 'tasks.many': 'Tasks' },
      fr: { 'late.tab': 'En retard', 'tasks.many': 'Tâches' },
    },
  },
}

describe('withNewKeys', () => {
  test('gives every language the word, under a name no key of the app has', () => {
    const { doc, written } = withNewKeys(DOC, 'late', { title: () => 'Late tasks' })
    expect(written).toEqual({ title: '$t:late-2.title' })
    expect(doc['languages']).toMatchObject({
      translations: {
        en: { 'late.tab': 'Late', 'late-2.title': 'Late tasks' },
        fr: { 'late.tab': 'En retard', 'late-2.title': 'Late tasks' },
      },
    })
  })

  test('says a name of the app in each language', () => {
    const say = wordIn(DOC, '$t:tasks.many', 'Tasks')
    const { doc } = withNewKeys(DOC, 'tasks-2', { tab: (language) => `${say(language)} · Lune` })
    expect(doc['languages']).toMatchObject({
      translations: {
        en: { 'tasks-2.tab': 'Tasks · Lune' },
        fr: { 'tasks-2.tab': 'Tâches · Lune' },
      },
    })
  })
})

describe('isWrittenByKey', () => {
  test('is what most of the names beside it are', () => {
    expect(isWrittenByKey(DOC, ['$t:tasks.many', '$t:late.tab', 'Home'])).toBe(true)
    expect(isWrittenByKey(DOC, ['$t:tasks.many', 'Late', 'Home'])).toBe(false)
    expect(isWrittenByKey(DOC, [])).toBe(false)
    expect(isWrittenByKey({}, ['$t:tasks.many'])).toBe(false)
  })
})

describe('untranslatedWords', () => {
  test('names the other languages of the app, or says nothing', () => {
    expect(untranslatedWords(DOC)).toBe(' Français shows the same words until they are translated.')
    expect(untranslatedWords({})).toBe('')
  })
})

describe('newLabelsWords', () => {
  const KEYED = {
    ...DOC,
    tables: [{ name: 'tasks', label: '$t:tasks.one', labelPlural: '$t:tasks.many' }],
  }

  test('says the other languages show a new name as said, where the app keeps its own under keys', () => {
    expect(newLabelsWords(Bun.YAML.stringify(KEYED))).toBe(
      ' Français shows the same words until they are translated.'
    )
  })

  test('says nothing in an app that writes its names in place, or speaks one language', () => {
    expect(
      newLabelsWords(Bun.YAML.stringify({ ...DOC, tables: [{ name: 'tasks', label: 'Task' }] }))
    ).toBe('')
    expect(newLabelsWords('name: atelier\n')).toBe('')
  })
})

describe('withKeyBeside', () => {
  test('names a word as the ones beside it are named, in every language', () => {
    const { doc, written } = withKeyBeside(DOC, ['Plain', '$t:tasks.many'], 'By hand')
    expect(written).toBe('$t:tasks.by-hand')
    expect(doc['languages']).toMatchObject({
      translations: { en: { 'tasks.by-hand': 'By hand' }, fr: { 'tasks.by-hand': 'By hand' } },
    })
  })

  test('takes the key that already says it, and never one that says something else', () => {
    expect(withKeyBeside(DOC, ['$t:late.many'], 'Tab').written).toBe('$t:late.tab-2')
    const said = withKeyBeside(DOC, ['$t:tasks.one'], 'Tab')
    expect(withKeyBeside(said.doc, ['$t:tasks.one'], 'Tab')).toEqual(said)
  })
})
