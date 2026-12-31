/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { responsiveClassCandidates, responsiveVariantVisibilityClass } from './responsive-service'

describe('responsiveVariantVisibilityClass', () => {
  test('a mobile text variant shows inline-block until the next override', () => {
    expect(responsiveVariantVisibilityClass('mobile', 'md', 'inline-block')).toBe(
      'inline-block max-md:inline-block md:hidden'
    )
  })

  test('a mobile children variant shows block until the next override', () => {
    expect(responsiveVariantVisibilityClass('mobile', 'md', 'block')).toBe('max-md:block md:hidden')
  })

  test('a middle variant is hidden below its breakpoint and from the next', () => {
    expect(responsiveVariantVisibilityClass('md', 'lg', 'inline-block')).toBe(
      'max-md:hidden md:inline-block max-lg:inline-block lg:hidden'
    )
  })

  test('the last variant shows from its breakpoint up', () => {
    expect(responsiveVariantVisibilityClass('lg', undefined, 'block')).toBe(
      'max-lg:hidden lg:block'
    )
  })

  test('a lone mobile variant is always shown', () => {
    expect(responsiveVariantVisibilityClass('mobile', undefined, 'inline-block')).toBe(
      'inline-block'
    )
  })
})

describe('responsiveClassCandidates', () => {
  test('offers every visibility class of a component whose content varies by breakpoint', () => {
    const app = {
      pages: [
        {
          components: [
            {
              type: 'text',
              responsive: {
                mobile: { content: 'Mobile!' },
                md: { content: 'Tablet' },
                lg: { content: 'Desktop' },
              },
            },
          ],
        },
      ],
    }
    expect(new Set(responsiveClassCandidates(app))).toEqual(
      new Set([
        'inline-block',
        'max-md:inline-block',
        'md:hidden',
        'max-md:hidden',
        'md:inline-block',
        'max-lg:inline-block',
        'lg:hidden',
        'max-lg:hidden',
        'lg:inline-block',
      ])
    )
  })

  test('offers block visibility classes for children variants, at any depth', () => {
    const app = {
      pages: [
        {
          components: [
            {
              type: 'section',
              children: [
                {
                  type: 'nav',
                  responsive: { mobile: { children: [] }, lg: { children: [] } },
                },
              ],
            },
          ],
        },
      ],
    }
    expect(new Set(responsiveClassCandidates(app))).toEqual(
      new Set(['max-lg:block', 'lg:hidden', 'max-lg:hidden', 'lg:block'])
    )
  })

  test('prefixes a wider breakpoint className and leaves the mobile one to the className scan', () => {
    const candidates = responsiveClassCandidates({
      responsive: {
        mobile: { props: { className: 'text-xl' } },
        md: { props: { className: 'text-3xl  p-8' } },
      },
    })
    expect(candidates).toEqual(['md:text-3xl', 'md:p-8'])
  })

  test('offers the visibility classes of a visible flag', () => {
    const candidates = responsiveClassCandidates({
      responsive: { mobile: { visible: false }, xl: { visible: true } },
    })
    expect(candidates).toContain('max-sm:hidden')
    expect(candidates).toContain('xl:inline')
    expect(candidates).toContain('xl:hidden')
  })

  test('offers nothing for a config without responsive overrides', () => {
    expect(responsiveClassCandidates({ pages: [{ components: [{ type: 'text' }] }] })).toEqual([])
  })
})
