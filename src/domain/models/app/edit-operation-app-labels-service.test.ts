/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  changeLabels,
  changeOwnLabel,
  withoutUnreadWords,
} from './edit-operation-app-labels-service'
import { appLanguagesOf } from './edit-operation-app-words-service'
import { formsOf } from './edit-operation-word-change-service'

const WORD = { from: formsOf('Deals'), to: formsOf('Projects'), language: 'en' }
const NOTHING_LEFT = { keys: new Set<string>(), fields: new Set<string>() }

const DOC = {
  name: 'deals',
  languages: {
    default: 'en',
    translations: {
      en: { many: 'Deals', stage: 'Deal stage', help: 'A deal is a sale you are talking about.' },
      fr: { many: 'Affaires', stage: 'Étape' },
    },
  },
  tables: [
    {
      name: 'deals',
      labelPlural: '$t:many',
      fields: [
        { name: 'deal', type: 'single-line-text' },
        { name: 'stage', label: '$t:stage', options: ['Deal', { value: 'Deal', label: 'Deal' }] },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      components: [
        { type: 'sidebar', items: [{ label: 'Open deals', href: '/deals' }] },
        {
          type: 'table',
          dataSource: { table: 'deals', filter: { label: 'Deal' } },
          columns: [{ field: 'stage', label: '$t:stage' }],
        },
      ],
    },
  ],
  automations: [{ name: 'deal', actions: [{ title: 'Deal' }] }],
}

const [english, french] = appLanguagesOf(DOC)

describe('changeLabels', () => {
  const { doc, longer } = changeLabels(DOC, english, WORD, NOTHING_LEFT)

  test('changes the texts a person reads, and no stored name, value or address', () => {
    expect(doc).toEqual({
      ...DOC,
      languages: {
        default: 'en',
        translations: {
          en: { ...DOC.languages.translations.en, many: 'Projects', stage: 'Project stage' },
          fr: DOC.languages.translations.fr,
        },
      },
      tables: [
        {
          name: 'deals',
          labelPlural: '$t:many',
          fields: [
            { name: 'deal', type: 'single-line-text', label: 'Project' },
            {
              name: 'stage',
              label: '$t:stage',
              options: ['Deal', { value: 'Deal', label: 'Project' }],
            },
          ],
        },
      ],
      pages: [
        {
          ...DOC.pages[0],
          components: [
            { type: 'sidebar', items: [{ label: 'Open projects', href: '/deals' }] },
            DOC.pages[0]?.components[1],
          ],
        },
      ],
    })
  })

  test('counts the longer texts that still say it', () => {
    expect(longer).toBe(1)
  })

  test('touches only the words of another language when it is said in that one', () => {
    const word = { from: formsOf('Affaires'), to: formsOf('Projets'), language: 'fr' }
    const spoken = changeLabels(DOC, french, word, NOTHING_LEFT).doc
    expect(spoken).toEqual({
      ...DOC,
      languages: {
        default: 'en',
        translations: {
          ...DOC.languages.translations,
          fr: { many: 'Projets', stage: 'Étape' },
        },
      },
    })
  })

  test('leaves the keys and the details named to it', () => {
    const left = { keys: new Set(['stage']), fields: new Set(['deals.deal']) }
    const kept = changeLabels(DOC, english, WORD, left).doc
    expect(kept).toMatchObject({
      languages: { translations: { en: { stage: 'Deal stage' } } },
      tables: [{ fields: [DOC.tables[0]?.fields[0], {}] }],
    })
  })
})

describe('changeOwnLabel', () => {
  const label = {
    place: { table: 'deals', field: 'stage' },
    property: 'label',
    written: '$t:stage',
    shown: 'Deal stage',
    to: 'Step',
  } as const

  test('changes the word under a key only this detail uses', () => {
    const doc = changeOwnLabel(DOC, english, label)
    expect(doc['tables']).toEqual(DOC.tables)
    expect(doc['languages']).toMatchObject({ translations: { en: { stage: 'Step' } } })
  })

  test('gives it a key of its own when something else is named by the same one', () => {
    const shared = { ...DOC, forms: [{ name: 'ask', title: '$t:stage' }] }
    expect(changeOwnLabel(shared, english, label)).toMatchObject({
      languages: {
        translations: {
          en: { stage: 'Deal stage', 'stage-2': 'Step' },
          fr: { 'stage-2': 'Étape' },
        },
      },
      tables: [{ fields: [{}, { label: '$t:stage-2' }] }],
      pages: [{ components: [{}, { columns: [{ label: '$t:stage-2' }] }] }],
      forms: [{ title: '$t:stage' }],
    })
  })
})

describe('withoutUnreadWords', () => {
  const words = { calls: 'Calls', 'nav.calls': 'Calls', 'kind.call': 'Call', home: 'Home' }
  const doc = {
    pages: [{ title: '$t:calls' }, { content: '$t:kind.$kind' }],
    languages: { default: 'en', translations: { en: words, fr: words } },
  }
  const kept = (removed: unknown): readonly unknown[] => {
    const { translations } = withoutUnreadWords(doc, removed)['languages'] as {
      readonly translations: Readonly<Record<string, object>>
    }
    return Object.values(translations).map((each) => Object.keys(each))
  }

  test('takes the words only what is gone showed out of every language', () => {
    const left = ['calls', 'kind.call', 'home']
    expect(kept([{ label: '$t:nav.calls', href: '/calls' }])).toEqual([left, left])
  })

  test('keeps the words something else shows, a key put together on the page included', () => {
    expect(withoutUnreadWords(doc, [{ label: '$t:calls' }, { label: '$t:kind.call' }])).toBe(doc)
    expect(withoutUnreadWords(doc, [{ label: 'Calls' }])).toBe(doc)
  })
})
