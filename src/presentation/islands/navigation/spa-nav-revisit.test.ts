/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { isInteraction, samePage, settled } from './spa-nav-revisit'

/** A stand-in node tree: the region holds `inside`, and `outside` is elsewhere in the page. */
class StandInNode extends EventTarget {}
const inside = new StandInNode()
const outside = new StandInNode()
const region = { contains: (node: unknown) => node === inside } as unknown as Element

const globals = globalThis as { Node?: unknown }
const NodeBefore = globals.Node

describe('isInteraction', () => {
  beforeAll(() => {
    globals.Node = StandInNode
  })
  afterAll(() => {
    globals.Node = NodeBefore
  })

  test.each(['pointerdown', 'keydown', 'wheel', 'touchstart'])(
    'a %s anywhere in the document is the reader acting',
    (type) => {
      expect(isInteraction(type, outside, region)).toBe(true)
      expect(isInteraction(type, null, null)).toBe(true)
    }
  )

  test('the focus moving into the region is the reader acting', () => {
    expect(isInteraction('focusin', inside, region)).toBe(true)
  })

  test('the focus moving elsewhere in the page is not', () => {
    expect(isInteraction('focusin', outside, region)).toBe(false)
    expect(isInteraction('focusin', inside, null)).toBe(false)
  })

  test.each(['pointerover', 'pointermove', 'mouseover', 'scroll', 'focusout', 'click'])(
    'a %s is not: a hover, a resting pointer or a scroll moves nothing under her hand',
    (type) => {
      expect(isInteraction(type, inside, region)).toBe(false)
    }
  )
})

describe('samePage', () => {
  test('two identical partials are the same page, read as written', () => {
    expect(
      samePage(
        '<main id="main-content"><h1>Pipeline</h1></main>',
        '<main id="main-content"><h1>Pipeline</h1></main>'
      )
    ).toBe(true)
  })
})

describe('settled', () => {
  const SERVER =
    '<main id="main-content"><button id="open" class="has-[>svg]:px-3 disabled" disabled="" data-awaits-script="">New</button></main>'
  const AFTER_RUNTIME =
    '<main id="main-content"><button id="open" class="has-[>svg]:px-3 disabled">New</button></main>'

  test('a control the server drew disabled until the runtime runs reads as the runtime leaves it', () => {
    expect(settled(SERVER)).toBe(AFTER_RUNTIME)
  })

  test('a page the runtime ran on and the same page fresh from the server compare equal', () => {
    expect(settled(AFTER_RUNTIME)).toBe(settled(SERVER))
  })

  test('a control the server means disabled stays disabled', () => {
    const html = '<main id="main-content"><button disabled="">Archive</button></main>'
    expect(settled(html)).toBe(html)
  })

  test('a word of a value is never taken for an attribute', () => {
    const html =
      '<main id="main-content"><p title="a > b" class="disabled data-awaits-script">x</p><input disabled=""></main>'
    expect(settled(html)).toBe(html)
  })

  test('the marker in another attribute order, and with a value, is taken out with the disabled state', () => {
    expect(
      settled('<button data-awaits-script="true" type="submit" disabled="">Send</button>')
    ).toBe('<button type="submit">Send</button>')
  })

  test('a page that changed otherwise still differs', () => {
    expect(settled(SERVER.replace('New', 'New message'))).not.toBe(settled(AFTER_RUNTIME))
  })
})
