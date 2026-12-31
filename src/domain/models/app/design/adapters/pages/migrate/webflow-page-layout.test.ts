/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { layoutOf, pixelsOf } from './webflow-page-layout'
import { declarationsOf } from './webflow-site-stylesheet'

const SCALE = { '3': '0.75rem', '4': '1rem', '6': '1.5rem', '8': '2rem', '12': '3rem' }

const layout = (target: 'flex' | 'grid' | 'container', css: string, direction?: string) =>
  layoutOf(target, declarationsOf(css), SCALE, direction)

describe('pixelsOf', () => {
  test.each([
    ['16px', 16],
    ['2rem', 32],
    ['0', 0],
    ['0px', 0],
    ['.5rem', 8],
  ])('reads %p as %p px', (length, pixels) => expect(pixelsOf(length)).toBe(pixels))

  test.each(['50%', 'auto', 'calc(1rem + 2px)', 'var(--spacing--15)', '2em'])(
    'reads %p as no length',
    (length) => expect(pixelsOf(length)).toBeUndefined()
  )
})

describe('layoutOf', () => {
  test('writes a gap the scale holds as its step', () => {
    expect(layout('grid', 'gap: 2rem')).toEqual({ classes: ['gap-8'], offScale: [] })
    expect(layout('flex', 'gap: 16px')).toEqual({ classes: ['gap-4'], offScale: [] })
  })

  test('reports a gap no step holds with the nearest step, and writes nothing for it', () => {
    expect(layout('flex', 'gap: 13px; align-items: center')).toEqual({
      classes: ['items-center'],
      offScale: [{ property: 'gap', value: '13px', nearestToken: 'spacing.3' }],
    })
  })

  test('a flex box takes the gap along its axis, in Webflow’s grid-*-gap spelling', () => {
    const both = 'grid-row-gap: 24px; grid-column-gap: 12px'
    expect(layout('flex', `flex-direction: column; ${both}`).classes).toEqual(['flex-col', 'gap-6'])
    expect(layout('flex', `flex-direction: row; ${both}`).classes).toEqual(['gap-3'])
    expect(layout('flex', 'flex-flow: column wrap; row-gap: 3rem').classes).toEqual([
      'flex-col',
      'gap-12',
    ])
  })

  test('a VFlex is a column until its classes say otherwise', () => {
    expect(layout('flex', 'row-gap: 1rem', 'column').classes).toEqual(['flex-col', 'gap-4'])
    expect(layout('flex', 'flex-direction: row', 'column').classes).toEqual([])
  })

  test('a grid writes one gap when both are equal, else each axis', () => {
    expect(layout('grid', 'grid-row-gap: 1rem; grid-column-gap: 1rem').classes).toEqual(['gap-4'])
    expect(layout('grid', 'grid-row-gap: 1rem; grid-column-gap: 2rem').classes).toEqual([
      'gap-x-8',
      'gap-y-4',
    ])
  })

  test('zero is no gap and is never reported', () => {
    expect(layout('flex', 'gap: 0px')).toEqual({ classes: [], offScale: [] })
  })

  test('writes equal grid columns, and reports any other track list as written', () => {
    expect(layout('grid', 'grid-template-columns: repeat(3, 1fr)').classes).toEqual(['grid-cols-3'])
    expect(layout('grid', 'grid-template-columns: repeat(4, minmax(0, 1fr))').classes).toEqual([
      'grid-cols-4',
    ])
    expect(layout('grid', 'grid-template-columns: 1fr 2fr').offScale).toEqual([
      { property: 'columns', value: '1fr 2fr' },
    ])
    expect(layout('grid', 'grid-template-columns: repeat(13, 1fr)').offScale).toEqual([
      { property: 'columns', value: 'repeat(13, 1fr)' },
    ])
  })

  test('maps alignment and justification, and reports a keyword it has no utility for', () => {
    expect(layout('flex', 'align-items: flex-end; justify-content: space-between').classes).toEqual(
      ['items-end', 'justify-between']
    )
    expect(layout('flex', 'align-items: self-start').offScale).toEqual([
      { property: 'align', value: 'self-start' },
    ])
  })

  test('writes padding whole on the scale, or reports the whole declaration', () => {
    expect(layout('container', 'padding: 3rem').classes).toEqual(['p-12'])
    expect(layout('container', 'padding: 12px 32px').classes).toEqual(['py-3', 'px-8'])
    expect(layout('container', 'padding: 12px 16px 24px 32px').classes).toEqual([
      'pt-3',
      'pr-4',
      'pb-6',
      'pl-8',
    ])
    expect(layout('container', 'padding: 12px 40px')).toEqual({
      classes: [],
      offScale: [{ property: 'padding', value: '12px 40px', nearestToken: 'spacing.8' }],
    })
  })

  test('writes a width limit on the scale, and reports one off it', () => {
    expect(layout('container', 'max-width: 100%').classes).toEqual(['max-w-full'])
    expect(layout('container', 'max-width: none')).toEqual({ classes: [], offScale: [] })
    expect(layout('container', 'max-width: 940px').offScale).toEqual([
      { property: 'width', value: '940px', nearestToken: 'spacing.12' },
    ])
  })

  test('reads no flex or grid property on a container', () => {
    expect(layout('container', 'gap: 1rem; align-items: center; display: flex')).toEqual({
      classes: [],
      offScale: [],
    })
  })

  test('reports an off-scale value with no nearest step when the scale holds none', () => {
    expect(layoutOf('flex', declarationsOf('gap: 13px'), {})).toEqual({
      classes: [],
      offScale: [{ property: 'gap', value: '13px' }],
    })
  })
})
