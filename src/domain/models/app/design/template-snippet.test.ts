/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isHeavyTemplate, templateSnippet } from './template-snippet'

/** The console fixture's own header: a container whose whole content is one child. */
const siteHeader = {
  name: 'site-header',
  type: 'container',
  guidance: { usage: 'One per page, always the first child of the page container.' },
  children: [{ type: 'text', element: 'h2', content: 'Loud Wordmark' }],
}

describe('templateSnippet', () => {
  test('includes the template’s CHILDREN, which are its declaration', () => {
    // This is the whole reason the function exists beside `specimenSnippet`,
    // which omits `type` and `children` at the root because a specimen prints
    // them separately. A template's children ARE the template: dropping them
    // yields a block that names the header and shows none of it — config that
    // copies to something the author never wrote.
    const snippet = templateSnippet(siteHeader)
    expect(snippet).toContain('name: site-header')
    expect(snippet).toContain('Loud Wordmark')
  })

  test('keeps the root `type`, which a specimen snippet emits separately', () => {
    expect(templateSnippet(siteHeader)).toContain('type: container')
  })

  test('indents a nested value rather than flattening it', () => {
    // A block that lost its nesting would copy to config that does not decode,
    // which is worse than no block.
    expect(templateSnippet(siteHeader)).toContain('  usage: ')
  })

  test('emits nothing for a value with no serialisable members', () => {
    expect(templateSnippet({})).toBe('')
  })
})

describe('isHeavyTemplate', () => {
  test('calls a one-child container light', () => {
    // The shape a header or a badge has, and the one a card may draw inline.
    expect(isHeavyTemplate(siteHeader)).toBe(false)
  })

  test('calls a three-child container heavy', () => {
    // The shape a trust band or a footer has. Drawn inline, the fourth card
    // lands below three screenfuls of the first three.
    expect(
      isHeavyTemplate({
        name: 'site-trust-band',
        type: 'container',
        children: [
          { type: 'text', content: 'Trusted by teams' },
          { type: 'text', content: 'One config file' },
          { type: 'text', content: 'On your own infrastructure' },
        ],
      })
    ).toBe(true)
  })

  test('counts NESTED children, not just the root’s own', () => {
    // A container holding one container holding three is exactly as tall as one
    // holding three, and a shallow count would call it light.
    expect(
      isHeavyTemplate({
        name: 'wrapper',
        type: 'container',
        children: [
          {
            type: 'container',
            children: [{ type: 'text' }, { type: 'text' }, { type: 'text' }],
          },
        ],
      })
    ).toBe(true)
  })

  test('discriminates — it is not hard-wired to either answer', () => {
    // A verdict that only ever says one thing is indistinguishable from no
    // verdict, and would either collapse every card or none.
    expect(isHeavyTemplate({ type: 'text' })).toBe(false)
    expect(isHeavyTemplate({ type: 'container', children: [{}, {}, {}, {}] })).toBe(true)
  })
})
