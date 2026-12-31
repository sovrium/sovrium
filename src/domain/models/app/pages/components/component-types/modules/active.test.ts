/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActiveWhenSchema, activeFields } from './active'

describe('ActiveWhenSchema', () => {
  const decode = Schema.decodeUnknownSync(ActiveWhenSchema)

  test('accepts a $-reference compared against a literal', () => {
    expect(decode({ value: '$window.id', equals: '7d' })).toEqual({
      value: '$window.id',
      equals: '7d',
    })
  })

  test('accepts any reference family — the key knows nothing about URLs', () => {
    expect(decode({ value: '$query.tab', equals: 'overview' }).value).toBe('$query.tab')
    expect(decode({ value: '$param.section', equals: 'billing' }).value).toBe('$param.section')
    expect(decode({ value: '$app.name', equals: 'partner' }).value).toBe('$app.name')
  })

  test('requires both sides — a comparison needs two operands', () => {
    expect(() => decode({ value: '$window.id' })).toThrow(/equals/)
    expect(() => decode({ equals: '7d' })).toThrow(/value/)
  })

  test('refuses an empty value', () => {
    expect(() => decode({ value: '', equals: '7d' })).toThrow()
  })

  test('accepts an empty `equals` — "no period selected" is a real state', () => {
    expect(decode({ value: '$query.tab', equals: '' }).equals).toBe('')
  })

  test('admits no operator vocabulary — equality only', () => {
    // `in` or `contains` would let two items of a set both claim to be current,
    // which is an aria-current violation rather than a design choice. A
    // non-strict struct drops the unknown key rather than throwing, so the
    // assertion is that it does not survive the decode.
    const result = decode({ value: '$window.id', equals: '7d', in: ['7d', '30d'] }) as Record<
      string,
      unknown
    >
    expect(result['in']).toBeUndefined()
  })
})

describe('activeFields', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(activeFields))

  test('exposes exactly the two keys', () => {
    expect(Object.keys(activeFields).toSorted()).toEqual(['activeProps', 'activeWhen'])
  })

  test('both are optional at the field level — the pairing rule is a page rule', () => {
    // Each key alone decodes here and is refused by
    // `collectPageBindingViolations`, which is where a cross-key rule has to
    // live: a `Schema.check` would WRAP the node and re-key the published
    // property universe the docs gate compares against.
    expect(decode({}).activeWhen).toBeUndefined()
    expect(decode({ activeProps: { 'aria-current': 'page' } }).activeWhen).toBeUndefined()
    expect(
      decode({ activeWhen: { value: '$window.id', equals: '7d' } }).activeProps
    ).toBeUndefined()
  })

  test('activeProps takes the full component-props vocabulary', () => {
    const result = decode({
      activeWhen: { value: '$window.id', equals: '7d' },
      activeProps: { 'aria-current': 'page', className: 'font-medium', 'data-active': true },
    })
    expect(result.activeProps).toEqual({
      'aria-current': 'page',
      className: 'font-medium',
      'data-active': true,
    })
  })

  test('activeProps is validated as component props, class list included', () => {
    // The same Tailwind class-list guard `props` carries: a `url(` inside a
    // class is refused there and must be refused here, or the merge is an
    // escape hatch around the check.
    expect(() =>
      decode({
        activeWhen: { value: '$window.id', equals: '7d' },
        activeProps: { className: 'bg-[url(https://example.com/x.png)]' },
      })
    ).toThrow()
  })
})
