/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createErrorPageConfig, createNotFoundPageConfig } from './default-page-configs'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const plain = { name: 'desk' } as unknown as App

const appIn = (defaultCode: string, translations: object = {}): App =>
  ({
    name: 'desk',
    languages: {
      default: defaultCode,
      supported: [
        { code: 'en', locale: 'en-US', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
      translations,
    },
  }) as unknown as App

/** Every text the page prints, in order. */
const textsOf = (page: Page): readonly string[] => {
  const walk = (node: unknown): readonly string[] => {
    const { content, children = [] } = node as {
      readonly content?: string
      readonly children?: readonly unknown[]
    }
    return [...(content === undefined ? [] : [content]), ...children.flatMap(walk)]
  }
  return (page.components ?? []).flatMap(walk)
}

const ENGLISH_404 = ['404', 'Page not found', 'Go back home']
const FRENCH_404 = ['404', 'Page introuvable', 'Retour à l’accueil']

describe('createNotFoundPageConfig', () => {
  test('an app that declares no language, or no app at all, reads English', () => {
    for (const page of [
      createNotFoundPageConfig(),
      createNotFoundPageConfig(plain),
      createNotFoundPageConfig(plain, 'fr'),
    ]) {
      expect(page.meta?.lang).toBe('en-US')
      expect(textsOf(page)).toEqual(ENGLISH_404)
    }
  })

  test('is written in the language asked for, else in the app’s own', () => {
    expect(textsOf(createNotFoundPageConfig(appIn('en'), 'fr'))).toEqual(FRENCH_404)
    const own = createNotFoundPageConfig(appIn('fr'))
    expect(own.meta).toMatchObject({ lang: 'fr-FR', title: '404 - Page introuvable' })
    expect(textsOf(own)).toEqual(FRENCH_404)
  })

  test('a language the app does not declare reads the app’s own', () => {
    expect(textsOf(createNotFoundPageConfig(appIn('fr'), 'de'))).toEqual(FRENCH_404)
  })

  test('an app’s own words win', () => {
    const app = appIn('fr', { fr: { 'sovrium.page.notFound': 'Rien ici' } })
    expect(textsOf(createNotFoundPageConfig(app))[1]).toBe('Rien ici')
  })
})

describe('createErrorPageConfig', () => {
  test('is written in the reader’s language and quotes the request', () => {
    const page = createErrorPageConfig(appIn('en'), 'fr', 'req-7')
    expect(page.meta?.lang).toBe('fr-FR')
    const texts = textsOf(page)
    expect(texts[1]).not.toBe('Internal Server Error')
    expect(texts[2]).toBe('Retour à l’accueil')
    expect(texts[3]).toBe('Identifiant de la requête : req-7')
  })

  test('quotes the request in English on an app declaring no language', () => {
    expect(textsOf(createErrorPageConfig(plain, undefined, 'req-7'))[3]).toBe('Request id: req-7')
  })

  test('reads English without a declared language, and no line without a request', () => {
    const page = createErrorPageConfig(plain, 'fr')
    expect(page.meta?.lang).toBe('en-US')
    expect(textsOf(page)).toEqual(['500', 'Internal Server Error', 'Go back home'])
  })
})
