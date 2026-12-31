/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  findAnatomyFindings,
  recipeSizes,
  runRenderedButtonAnatomy,
} from './check-rendered-button-anatomy'

const SMALL = computeButtonDefaultClasses({ size: 'sm' })
const DEFAULT = computeButtonDefaultClasses()

describe('findAnatomyFindings', () => {
  test('a recipe element with no data-slot is missing its anatomy', () => {
    const { elements, findings } = findAnatomyFindings(`<button class="${DEFAULT}">Save</button>`)
    expect(elements).toBe(1)
    expect(findings.map((finding) => finding.kind)).toEqual(['missing-anatomy'])
    expect(findings[0]!.tag).toStartWith('<button class="group/button')
  })

  test('a slot with no size is a finding only when the recipe draws a size other than default', () => {
    expect(
      findAnatomyFindings(`<a data-slot="button" class="${SMALL}">x</a>`).findings.map(
        (f) => f.kind
      )
    ).toEqual(['missing-size'])
    expect(findAnatomyFindings(`<a data-slot="button" class="${DEFAULT}">x</a>`).findings).toEqual(
      []
    )
  })

  test('a stamped size differing from the recipe alone is wrong', () => {
    const { findings } = findAnatomyFindings(
      `<button data-slot="button" data-size="lg" class="${SMALL}">x</button>`
    )
    expect(findings.map((finding) => finding.kind)).toEqual(['wrong-size'])
    expect(findings[0]!.detail).toContain('"sm"')
  })

  test('a class list adding to the recipe has no known size, so only the slot is checked', () => {
    expect(
      findAnatomyFindings(
        `<button data-slot="button" data-size="lg" class="${SMALL} h-10">x</button>`
      ).findings
    ).toEqual([])
  })

  test('another anatomy slot is accepted', () => {
    expect(
      findAnatomyFindings(`<button data-slot="popover-trigger" class="${SMALL}">x</button>`)
        .findings
    ).toEqual([])
  })

  test('the part recipe is read too', () => {
    const part = computePartButtonClasses({ variant: 'outline', size: 'icon-sm' })
    expect(
      findAnatomyFindings(
        `<button data-slot="button" data-size="sm" class="${part}"></button>`
      ).findings.map((finding) => finding.kind)
    ).toEqual(['wrong-size'])
  })

  test('an element without the recipe mark is not a recipe element', () => {
    expect(findAnatomyFindings('<button class="inline-flex h-8">x</button>').elements).toBe(0)
  })

  test('a quoted > inside an attribute does not cut the tag short', () => {
    const { elements } = findAnatomyFindings(
      `<button title="a > b" data-slot="button" data-size="sm" class="${SMALL}">x</button>`
    )
    expect(elements).toBe(1)
  })
})

describe('recipeSizes', () => {
  test('maps a recipe class list to the size it draws, state and submit modifier included', () => {
    const sizes = recipeSizes()
    expect(sizes.get(SMALL)).toBe('sm')
    expect(sizes.get(computeButtonDefaultClasses({ size: 'lg', state: 'loading' }))).toBe('lg')
    expect(sizes.get(`${computeButtonDefaultClasses({ variant: 'outline' })} btn-outline`)).toBe(
      'default'
    )
  })
})

describe('runRenderedButtonAnatomy', () => {
  test(
    'passes on the tree, above its floors',
    async () => {
      const outcome = await runRenderedButtonAnatomy()
      expect(outcome.report).toContain('Every one carries its anatomy')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
