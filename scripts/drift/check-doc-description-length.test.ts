/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CANARIES,
  MAX_DESCRIPTION_LENGTH,
  MIN_ARTICLES,
  descriptionLength,
  findLongDescriptions,
  isOverLimit,
  runDocDescriptionLength,
} from './check-doc-description-length'
import type { DocArticle, DocSection } from '@/docs/sections'

const article = (slug: string, description: string): DocArticle => ({
  slug,
  title: slug,
  description,
  keywords: [],
  order: 0,
  sidebarLabel: slug,
  body: `${slug}.md`,
  documents: [],
  stories: [],
})

/** A manual padded past the floor with short descriptions, plus `extra`. */
const manual = (extra: readonly DocArticle[]): readonly DocSection[] => [
  {
    slug: 'padding',
    title: 'Padding',
    order: 0,
    tab: 'build',
    articles: Array.from({ length: MIN_ARTICLES + 1 }, (_, i) =>
      article(`a-${i}`, 'A short description.')
    ),
  },
  { slug: 'probe', title: 'Probe', order: 1, tab: 'build', articles: extra },
]

describe('the predicate', () => {
  test.each(CANARIES.map((c) => [c.name, c.input, c.expect] as const))(
    'canary: %s',
    (_name, input, expected) => {
      expect(isOverLimit(input)).toBe(expected === 'flag')
    }
  )

  test('the canary set discriminates in both directions', () => {
    expect(CANARIES.some((c) => c.expect === 'flag')).toBe(true)
    expect(CANARIES.some((c) => c.expect === 'silent')).toBe(true)
  })

  test('length counts code points, so an astral character is one', () => {
    expect(descriptionLength('a😀b')).toBe(3)
  })
})

describe('the gate', () => {
  test('a manual within the limit passes', () => {
    expect(runDocDescriptionLength(manual([article('ok', 'x'.repeat(160))])).ok).toBe(true)
  })

  test('POSITIVE CONTROL — one long description fails and is named with its length', () => {
    const outcome = runDocDescriptionLength(
      manual([article('too-long', 'x'.repeat(MAX_DESCRIPTION_LENGTH + 9))])
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('section probe, article too-long  (169)')
  })

  test('every long description is reported, in registry order', () => {
    const { long } = findLongDescriptions(
      manual([article('b', 'y'.repeat(200)), article('c', 'z'.repeat(161))])
    )
    expect(long.map((entry) => entry.slug)).toEqual(['b', 'c'])
  })

  test('the walk floor throws rather than reporting an empty manual as clean', () => {
    expect(() => runDocDescriptionLength([])).toThrow(/below the floor of/)
  })
})
