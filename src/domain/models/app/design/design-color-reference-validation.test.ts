/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectUndeclaredDesignColorRefusals } from './design-color-reference-validation'

/** A harbour office whose notice reads `reference` in its text colour and its words. */
const harbourOffice = (reference: string, colors: Record<string, string> | undefined) => ({
  name: 'harbour-office',
  ...(colors !== undefined && { design: { colors } }),
  pages: [
    {
      name: 'notice',
      path: '/notice',
      components: [
        {
          type: 'text',
          props: { style: { color: reference } },
          content: `Flag colour ${reference}`,
        },
      ],
    },
  ],
})

describe('collectUndeclaredDesignColorRefusals', () => {
  test('says nothing of a reference to a colour the design declares', () => {
    expect(
      collectUndeclaredDesignColorRefusals(
        harbourOffice('$design.colors.brand', { brand: '#0f766e' })
      )
    ).toEqual([])
  })

  test('refuses each place a page reads an undeclared colour, naming it, where and the fix', () => {
    expect(
      collectUndeclaredDesignColorRefusals(
        harbourOffice('$design.colors.harbour-mist', { brand: '#0f766e' })
      )
    ).toEqual([
      'pages[0].components[0].content reads $design.colors.harbour-mist, a colour design.colors does not declare. Declare "harbour-mist" under design.colors, or name a colour it declares.',
      'pages[0].components[0].props.style.color reads $design.colors.harbour-mist, a colour design.colors does not declare. Declare "harbour-mist" under design.colors, or name a colour it declares.',
    ])
  })

  test('refuses a template, and for a design that declares no colours at all', () => {
    const config = {
      components: [{ name: 'flag', type: 'text', children: ['$design.colors.coral'] }],
    }
    const [refusal] = collectUndeclaredDesignColorRefusals(config)
    expect(refusal).toStartWith('components[0].children[0] reads $design.colors.coral')
  })

  test('reads nothing but colour references, and nothing outside pages and templates', () => {
    expect(
      collectUndeclaredDesignColorRefusals({
        design: { colors: { brand: '#0f766e' } },
        tables: [{ name: 'notes', description: '$design.colors.nowhere' }],
        pages: [
          { name: 'p', path: '/', components: [{ type: 'text', content: '$design.spacing.x' }] },
        ],
      })
    ).toEqual([])
    expect(collectUndeclaredDesignColorRefusals('not a config')).toEqual([])
  })
})
