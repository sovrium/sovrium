/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isHiddenInLanguage,
  languageEntryOf,
  propsInEveryLanguage,
  propsInLanguage,
  treeInLanguage,
} from './component-i18n-service'

const headline = {
  type: 'text',
  props: { className: 'tracking-wide text-5xl', 'data-testid': 'headline' },
  i18n: {
    de: { props: { className: 'text-4xl' } },
    'fr-CA': { hidden: true },
    fr: { content: 'Bonjour' },
  },
}

describe('languageEntryOf', () => {
  test('matches the exact language first, then its primary subtag', () => {
    expect(languageEntryOf(headline, 'fr-CA')).toEqual({ hidden: true })
    expect(languageEntryOf(headline, 'fr-FR')).toEqual({ content: 'Bonjour' } as never)
    expect(languageEntryOf(headline, 'de-DE')?.props).toEqual({ className: 'text-4xl' })
  })

  test('answers undefined for a language with no entry, no language, or no i18n', () => {
    expect(languageEntryOf(headline, 'en')).toBeUndefined()
    expect(languageEntryOf(headline, undefined)).toBeUndefined()
    expect(languageEntryOf({ type: 'text' }, 'de')).toBeUndefined()
  })
})

describe('isHiddenInLanguage', () => {
  test('is true only where the entry says hidden', () => {
    expect(isHiddenInLanguage(headline, 'fr-CA')).toBe(true)
    expect(isHiddenInLanguage(headline, 'fr-FR')).toBe(false)
    expect(isHiddenInLanguage(headline, 'en')).toBe(false)
  })
})

describe('propsInLanguage', () => {
  test('replaces a named prop whole and keeps the props it does not name', () => {
    expect(propsInLanguage(headline.props, languageEntryOf(headline, 'de'))).toEqual({
      className: 'text-4xl',
      'data-testid': 'headline',
    })
  })

  test('keeps the component props when the entry names none', () => {
    expect(propsInLanguage(headline.props, languageEntryOf(headline, 'fr'))).toBe(headline.props)
    expect(propsInLanguage(headline.props, undefined)).toBe(headline.props)
  })

  test('gives a component with no props of its own the entry props', () => {
    expect(propsInLanguage(undefined, { props: { alt: 'Une chemise' } })).toEqual({
      alt: 'Une chemise',
    })
  })
})

describe('propsInEveryLanguage', () => {
  test('reads the node props and each language entry props', () => {
    expect(
      propsInEveryLanguage({
        props: { src: '/en.jpg' },
        i18n: { fr: { props: { src: '/fr.jpg' } }, de: { hidden: true } },
      })
    ).toEqual([{ src: '/en.jpg' }, { src: '/fr.jpg' }])
  })
})

describe('treeInLanguage', () => {
  const template = [
    {
      type: 'text',
      content: '$record.name',
      props: { className: 'text-sm' },
      i18n: {
        en: { props: { className: 'text-lg' } },
        de: { content: 'Entwurf: $record.name' },
      },
    },
    {
      type: 'container',
      i18n: { en: { hidden: true } },
      children: [{ type: 'text', content: 'Livraison offerte' }],
    },
  ]

  test('removes what the language hides and applies its props, sending no i18n entry', () => {
    expect(treeInLanguage(template, 'en')).toEqual([
      { type: 'text', content: '$record.name', props: { className: 'text-lg' } },
    ])
  })

  test("applies the language's content, and keeps a component it does not hide with its children", () => {
    expect(treeInLanguage(template, 'de')).toEqual([
      { type: 'text', content: 'Entwurf: $record.name', props: { className: 'text-sm' } },
      { type: 'container', children: [{ type: 'text', content: 'Livraison offerte' }] },
    ])
  })
})
