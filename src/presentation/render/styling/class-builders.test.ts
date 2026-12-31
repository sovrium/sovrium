/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildFlexClasses, buildGridClasses } from './class-builders'

describe('buildFlexClasses', () => {
  test('always emits the base flex class', () => {
    expect(buildFlexClasses()).toBe('flex')
    expect(buildFlexClasses({})).toBe('flex')
  })

  test('honors numeric gap (back-compat)', () => {
    expect(buildFlexClasses({ gap: 4 })).toBe('flex gap-4')
  })

  test('maps named gap scale to Tailwind gap utilities', () => {
    expect(buildFlexClasses({ gap: 'sm' })).toBe('flex gap-2')
    expect(buildFlexClasses({ gap: 'md' })).toBe('flex gap-4')
    expect(buildFlexClasses({ gap: 'lg' })).toBe('flex gap-6')
    expect(buildFlexClasses({ gap: 'xl' })).toBe('flex gap-8')
    expect(buildFlexClasses({ gap: 'none' })).toBe('flex gap-0')
  })

  test('drops an unknown string gap', () => {
    expect(buildFlexClasses({ gap: 'enormous' })).toBe('flex')
  })

  test('maps direction', () => {
    expect(buildFlexClasses({ direction: 'column' })).toBe('flex flex-col')
    expect(buildFlexClasses({ direction: 'row' })).toBe('flex flex-row')
    expect(buildFlexClasses({ direction: 'col-reverse' })).toBe('flex flex-col-reverse')
  })

  test('maps align (incl. stretch/baseline)', () => {
    expect(buildFlexClasses({ align: 'center' })).toBe('flex items-center')
    expect(buildFlexClasses({ align: 'stretch' })).toBe('flex items-stretch')
    expect(buildFlexClasses({ align: 'baseline' })).toBe('flex items-baseline')
  })

  test('maps justify', () => {
    expect(buildFlexClasses({ justify: 'between' })).toBe('flex justify-between')
    expect(buildFlexClasses({ justify: 'evenly' })).toBe('flex justify-evenly')
  })

  test('maps wrap (boolean + string forms)', () => {
    expect(buildFlexClasses({ wrap: true })).toBe('flex flex-wrap')
    expect(buildFlexClasses({ wrap: 'wrap' })).toBe('flex flex-wrap')
    expect(buildFlexClasses({ wrap: 'nowrap' })).toBe('flex flex-nowrap')
    expect(buildFlexClasses({ wrap: 'wrap-reverse' })).toBe('flex flex-wrap-reverse')
  })

  test('composes direction + justify + align + gap + wrap in order', () => {
    expect(
      buildFlexClasses({
        direction: 'row',
        justify: 'between',
        align: 'center',
        gap: 'md',
        wrap: true,
      })
    ).toBe('flex flex-row items-center justify-between gap-4 flex-wrap')
  })
})

describe('buildGridClasses', () => {
  test('defaults to a single column', () => {
    expect(buildGridClasses()).toBe('grid grid-cols-1')
    expect(buildGridClasses({})).toBe('grid grid-cols-1')
  })

  test('honors numeric columns (back-compat) + numeric responsive md/lg', () => {
    expect(buildGridClasses({ columns: 3 })).toBe('grid grid-cols-3')
    expect(buildGridClasses({ columns: 1, responsive: { md: 2, lg: 4 } })).toBe(
      'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4'
    )
  })

  test('maps named column scale (base + sm/md/lg responsive)', () => {
    expect(buildGridClasses({ columns: 'lg' })).toBe('grid grid-cols-3')
    expect(buildGridClasses({ columns: 'sm', responsive: { md: 'md', lg: 'xl' } })).toBe(
      'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4'
    )
  })

  test('honors gap (number + named scale) on grids', () => {
    expect(buildGridClasses({ columns: 2, gap: 6 })).toBe('grid grid-cols-2 gap-6')
    expect(buildGridClasses({ columns: 2, gap: 'lg' })).toBe('grid grid-cols-2 gap-6')
  })
})
