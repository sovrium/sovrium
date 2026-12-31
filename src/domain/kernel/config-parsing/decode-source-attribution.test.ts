/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  attributeSourceFile,
  attributeSourcePath,
  comparePositions,
  declaredLanguageCodes,
  documentPosition,
  refusedKeyMessage,
} from './decode-source-attribution'

const document = {
  name: 'app',
  languages: { supported: [{ code: 'en' }, { code: 'fr' }] },
  pages: [{ name: 'home', path: '/' }],
}

describe('documentPosition', () => {
  test('should locate a path by key order and array index, an absent key last', () => {
    expect(documentPosition(document, ['pages', 0, 'path'])).toEqual([2, 0, 1])
    expect(documentPosition(document, ['pages', 0, 'missing'])).toEqual([2, 0, 2])
  })
})

describe('comparePositions', () => {
  test('should order lexicographically with a prefix first', () => {
    expect(comparePositions([1, 0], [1, 2])).toBeLessThan(0)
    expect(comparePositions([1], [1, 0])).toBeLessThan(0)
    expect(comparePositions([2], [1, 5])).toBeGreaterThan(0)
  })
})

describe('declaredLanguageCodes', () => {
  test('should read the declared codes, and nothing from a document without languages', () => {
    expect(declaredLanguageCodes(document)).toEqual(['en', 'fr'])
    expect(declaredLanguageCodes({ name: 'app' })).toEqual([])
  })
})

describe('refusedKeyMessage', () => {
  test('should quote the key and list the languages for an i18n key only', () => {
    expect(refusedKeyMessage(['pages', 0, 'i18n', 'FR'], 'rule', document)).toBe(
      "Key 'FR' is not accepted: rule. This app declares the languages: en, fr"
    )
    expect(refusedKeyMessage(['pages', 0, 'props', '2xl'], 'rule', document)).toBe(
      "Key '2xl' is not accepted: rule"
    )
  })
})

describe('attributeSourceFile', () => {
  const refs: ReadonlyMap<string, string> = new Map([
    ['pages[0]', '/tmp/app/config/home.json'],
    ['tables', '/tmp/app/config/tables.yaml'],
  ])

  test('names the partial an indexed array element came from', () => {
    expect(attributeSourceFile('pages[0].components[0]', refs)).toBe('home.json')
  })

  test('names the partial a bulk property came from', () => {
    expect(attributeSourceFile('tables[2].fields[0]', refs)).toBe('tables.yaml')
  })

  test('is undefined for a path no $ref covers', () => {
    expect(attributeSourceFile('pages[1].components[0]', refs)).toBeUndefined()
  })

  test('prefers the deepest matching key', () => {
    const nested: ReadonlyMap<string, string> = new Map([
      ['pages', '/tmp/app/all-pages.json'],
      ['pages[0]', '/tmp/app/home.json'],
    ])
    expect(attributeSourceFile('pages[0].components[0]', nested)).toBe('home.json')
  })
})

describe('attributeSourcePath', () => {
  test('returns the full recorded path of the partial, not its bare name', () => {
    const refSources = new Map([['pages[0]', '/project/pages/home.yaml']])
    expect(attributeSourcePath('pages[0].components[0]', refSources)).toBe(
      '/project/pages/home.yaml'
    )
    expect(attributeSourcePath('tables[0]', refSources)).toBeUndefined()
  })
})
