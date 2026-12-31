/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  editedLength,
  pxOf,
  resolveLayoutValue,
  utilityOf,
  withLayoutUtility,
} from './layout-service'

const SPACING = { '3': '0.75rem', '4': '1rem', '6': '1.5rem' }

describe('resolveLayoutValue', () => {
  test('a bound variable names its step', () => {
    expect(resolveLayoutValue('gap', { value: '24px', token: 'spacing/6' }, SPACING)).toEqual({
      kind: 'step',
      step: '6',
      token: 'spacing.6',
      value: '1.5rem',
    })
  })

  test('an unbound length measuring a declared step exactly is on the scale', () => {
    expect(resolveLayoutValue('padding', { value: '16px' }, SPACING)).toMatchObject({ step: '4' })
  })

  test('any other length is off the scale, with the nearest step', () => {
    expect(resolveLayoutValue('padding', { value: '13px' }, SPACING)).toEqual({
      kind: 'off',
      value: '13px',
      nearestToken: 'spacing.3',
    })
  })

  test('an enumerated value is a keyword, an unknown one is off the scale', () => {
    expect(resolveLayoutValue('direction', { value: 'column' }, SPACING)).toEqual({
      kind: 'keyword',
      value: 'column',
    })
    expect(resolveLayoutValue('align', { value: 'sideways' }, SPACING).kind).toBe('off')
  })
})

describe('utilityOf', () => {
  test('names the class a value is written as', () => {
    expect(utilityOf('gap', { kind: 'step', step: '6', token: 'spacing.6', value: '1.5rem' })).toBe(
      'gap-6'
    )
    expect(utilityOf('justify', { kind: 'keyword', value: 'space-between' })).toBe(
      'justify-between'
    )
    expect(utilityOf('width', { kind: 'keyword', value: '100%' })).toBe('w-full')
    expect(utilityOf('gap', { kind: 'off', value: '13px' })).toBeUndefined()
  })
})

describe('pxOf', () => {
  test('reads px and rem lengths, and nothing else', () => {
    expect(pxOf('24px')).toBe(24)
    expect(pxOf('1.5rem')).toBe(24)
    expect(pxOf('12')).toBe(12)
    expect(pxOf('50%')).toBeUndefined()
  })
})

describe('withLayoutUtility', () => {
  const node = {
    type: 'flex',
    props: { className: 'flex flex-row gap-4 md:p-3 p-6' },
    responsive: { lg: { props: { className: 'flex gap-4' } } },
  }

  test('replaces the base class where it stands', () => {
    expect(withLayoutUtility(node, 'gap', 'gap-6')).toMatchObject({
      props: { className: 'flex flex-row gap-6 md:p-3 p-6' },
    })
  })

  test("prefers a breakpoint's own list, then a prefixed base class, then appends a prefixed one", () => {
    expect(withLayoutUtility(node, 'gap', 'gap-6', 'lg')).toMatchObject({
      responsive: { lg: { props: { className: 'flex gap-6' } } },
    })
    expect(withLayoutUtility(node, 'padding', 'p-4', 'md')).toMatchObject({
      props: { className: 'flex flex-row gap-4 md:p-4 p-6' },
    })
    expect(withLayoutUtility(node, 'gap', 'gap-3', 'sm')).toMatchObject({
      props: { className: 'flex flex-row gap-4 md:p-3 p-6 sm:gap-3' },
    })
  })

  test('replaces a named step class, never writing a second class beside it', () => {
    const lined = { type: 'flex', props: { className: 'flex flex-col gap-line gap-x-2 p-line' } }
    expect(withLayoutUtility(lined, 'gap', 'gap-line-two')).toMatchObject({
      props: { className: 'flex flex-col gap-line-two gap-x-2 p-line' },
    })
    expect(withLayoutUtility(lined, 'padding', 'p-6')).toMatchObject({
      props: { className: 'flex flex-col gap-line gap-x-2 p-6' },
    })
  })

  test('appends a class no other sets, creating the class list when there is none', () => {
    expect(withLayoutUtility({ type: 'flex' }, 'direction', 'flex-col')).toEqual({
      type: 'flex',
      props: { className: 'flex-col' },
    })
  })
})

describe('editedLength', () => {
  test('narrows four lengths to the one side that changed', () => {
    expect(
      editedLength({ value: '13px 24px 24px 24px' }, { value: '1.5rem', token: 'spacing.6' })
    ).toEqual({
      value: '13px',
    })
  })

  test('keeps a value whole when several sides changed, or when it is one length', () => {
    expect(editedLength({ value: '13px 14px 24px 24px' }, { value: '24px' }).value).toBe(
      '13px 14px 24px 24px'
    )
    expect(editedLength({ value: '13px' }, { value: '24px' }).value).toBe('13px')
  })
})
