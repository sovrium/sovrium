/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  canvasLayoutOf,
  shownTextOf,
  textWrappersOf,
  withWrappedPaint,
} from './claude-design-canvas-style'
import type { HtmlElementNode } from '@/domain/kernel/sanitize/html-element-tree'

const SPACING = { '4': '1rem', '6': '1.5rem', '8': '2rem' }
const OPTIONS = { layoutAttribute: 'data-kit-layout', spacing: SPACING }

const element = (
  attributes: Readonly<Record<string, string>>,
  children: HtmlElementNode['children'] = []
): HtmlElementNode => ({ kind: 'element', tag: 'div', attributes, children })

describe('canvasLayoutOf', () => {
  test('reads the class list over the stamped layout, and names the conflict', () => {
    const read = canvasLayoutOf(
      element({ 'data-kit-layout': 'flex-row gap-4', class: 'flex flex-row gap-6 italic' }),
      true,
      OPTIONS
    )
    expect(read.base).toEqual({
      direction: { value: 'row' },
      gap: { value: '1.5rem', token: 'spacing.6' },
    })
    expect(read.conflicts).toEqual([
      { property: 'layout.gap', kept: 'class', overridden: ['data-kit-layout'], value: '1.5rem' },
    ])
    expect(read.unread).toEqual(['flex', 'italic'])
  })

  test('reads an inline style over both, an arbitrary class value as drawn, and paint apart', () => {
    const read = canvasLayoutOf(
      element({
        'data-kit-layout': 'gap-4 md:gap-8',
        class: 'gap-6 md:gap-[13px]',
        style: 'gap: 2rem; color: #123456; border: 1px solid',
      }),
      true,
      OPTIONS
    )
    expect(read.base?.gap).toEqual({ value: '2rem', token: 'spacing.8' })
    expect(read.responsive).toEqual({ md: { gap: { value: '13px' } } })
    expect(read.paint).toEqual({ color: { value: '#123456' } })
    expect(read.offScale).toEqual(['border is not a layout property the import reads'])
  })

  test('on a node a designer added, reads the stamped layout and style only', () => {
    const read = canvasLayoutOf(
      element({ 'data-kit-layout': 'gap-4', class: 'gap-8 italic' }),
      false,
      OPTIONS
    )
    expect(read.base).toEqual({ gap: { value: '1rem', token: 'spacing.4' } })
    expect(read.unread).toEqual([])
    expect(read.conflicts).toEqual([])
  })
})

describe('textWrappersOf', () => {
  test('names each element drawing text inside a node, and keeps its paint as wrapped', () => {
    const wrappers = textWrappersOf(
      [
        element({ style: 'color: red' }, [{ kind: 'text', text: 'Hello' }]),
        element({ 'data-kit': 'text' }, [{ kind: 'text', text: 'its own' }]),
      ],
      (inner) => inner.attributes['data-kit'] !== undefined,
      () => false
    )
    expect(wrappers).toEqual([{ tag: 'div', paint: { color: { value: 'red', wrapped: true } } }])
    expect(withWrappedPaint(undefined, wrappers)).toEqual({
      color: { value: 'red', wrapped: true },
    })
    expect(withWrappedPaint({ color: { value: 'blue' } }, wrappers)).toEqual({
      color: { value: 'blue' },
    })
  })
})

const notKit = () => false
const tagged = (tag: string, attributes: Readonly<Record<string, string>> = {}) => ({
  ...element(attributes),
  tag,
})

describe('shownTextOf', () => {
  const CODE = 'const a = 1\n  return a'
  test('collapses white space as a browser does, outside preformatted text', () => {
    expect(shownTextOf(element({}), '\n  Export\n CSV ', notKit)).toBe('Export CSV')
  })

  test('literal copy keeps the space it starts or ends with, never a line break’s indentation', () => {
    expect(shownTextOf(element({}), 'accompanied ', notKit, true)).toBe('accompanied ')
    expect(shownTextOf(element({}), '  this   year', notKit, true)).toBe(' this year')
    expect(shownTextOf(element({}), '\n    guided\n  ', notKit, true)).toBe('guided')
    expect(shownTextOf(element({}), '   ', notKit, true)).toBe('')
  })

  test('keeps every space and line break of a <pre>, a textarea, or a white-space: pre element', () => {
    expect(shownTextOf(tagged('pre'), CODE, notKit)).toBe(CODE)
    expect(shownTextOf(tagged('textarea'), CODE, notKit)).toBe(CODE)
    expect(shownTextOf(element({ style: 'white-space: pre-wrap' }), CODE, notKit)).toBe(CODE)
    expect(shownTextOf(element({ class: 'font-mono whitespace-pre' }), CODE, notKit)).toBe(CODE)
    expect(shownTextOf(element({}, [tagged('pre')]), CODE, notKit)).toBe(CODE)
  })

  test('keeps line breaks only under pre-line, and lets an explicit normal win over the tag', () => {
    expect(shownTextOf(element({ class: 'whitespace-pre-line' }), CODE, notKit)).toBe(
      'const a = 1\nreturn a'
    )
    expect(shownTextOf(tagged('pre', { style: 'white-space: normal' }), CODE, notKit)).toBe(
      'const a = 1 return a'
    )
  })

  test("never reads a kit component inside as the element's own white space", () => {
    expect(shownTextOf(element({}, [tagged('pre')]), CODE, () => true)).toBe('const a = 1 return a')
  })
})
