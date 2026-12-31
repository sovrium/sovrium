/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { layoutClassNameOf, layoutsOfClassName } from './page-layout-service'

const SPACING = { '4': '1rem', '6': '1.5rem', '8': '2rem' }

describe('layoutsOfClassName', () => {
  test('reads the base and each breakpoint, steps on the scale naming their token', () => {
    const node = {
      props: { className: 'flex flex-row gap-4 p-6' },
      responsive: { md: { props: { className: 'gap-8' } } },
    }
    expect(layoutsOfClassName(node, SPACING)).toEqual({
      base: {
        direction: { value: 'row' },
        gap: { value: '1rem', token: 'spacing.4' },
        padding: { value: '1.5rem', token: 'spacing.6' },
      },
      responsive: { md: { gap: { value: '2rem', token: 'spacing.8' } } },
    })
  })

  test('a step off the scale is a 0.25rem multiple with no token, an unknown class nothing', () => {
    expect(layoutsOfClassName({ props: { className: 'gap-3 rounded-xl' } }, SPACING)).toEqual({
      base: { gap: { value: '0.75rem' } },
      responsive: undefined,
    })
  })

  test('a step the app declares by name reads as that step, an undeclared name as nothing', () => {
    const named = { line: '1.75rem', 'line-two': '3.5rem' }
    expect(
      layoutsOfClassName(
        { props: { className: 'gap-line p-line md:gap-line-two gap-x-line' } },
        named
      )
    ).toEqual({
      base: {
        gap: { value: '1.75rem', token: 'spacing.line' },
        padding: { value: '1.75rem', token: 'spacing.line' },
      },
      responsive: { md: { gap: { value: '3.5rem', token: 'spacing.line-two' } } },
    })
    expect(layoutsOfClassName({ props: { className: 'gap-wide' } }, named)).toEqual({
      base: undefined,
      responsive: undefined,
    })
  })
})

describe('layoutClassNameOf', () => {
  test('writes the classes that read back as the same layout', () => {
    const node = {
      props: {
        className: 'flex-col gap-4 items-center justify-between p-6 w-full md:gap-8 md:w-6',
      },
    }
    const { base, responsive } = layoutsOfClassName(node, SPACING)
    const className = layoutClassNameOf(base, responsive)
    expect(className).toBe('flex-col gap-4 items-center justify-between p-6 w-full md:gap-8 md:w-6')
    expect(layoutsOfClassName({ props: { className } }, SPACING)).toEqual({ base, responsive })
  })

  test('a value no utility spells writes no class', () => {
    expect(layoutClassNameOf({ gap: { value: '13px' }, padding: { value: '0.75rem' } }, {})).toBe(
      'p-3'
    )
    expect(layoutClassNameOf(undefined, undefined)).toBe('')
  })
})
