/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { pageNames } from './browser-page-names-runtime'
import { installPageRuntime, type PageMatch, type PageQuery } from './browser-page-runtime'

const scope = globalThis as unknown as Record<string, unknown>

/** A node as the finding half reads it: plain objects, since Bun has no DOM. */
interface FakeNode {
  readonly nodeType: number
  parentNode: FakeNode | null
}

interface FakeElement extends FakeNode {
  readonly tagName: string
  readonly attributes: Readonly<Record<string, string>>
  shadowRoot: FakeRoot | null
  ownerDocument: unknown
  readonly getAttribute: (name: string) => string | null
  readonly hasAttribute: (name: string) => boolean
  readonly getBoundingClientRect: () => { left: number; top: number; width: number; height: number }
  readonly scrollIntoView: () => void
  readonly contains: (other: unknown) => boolean
}

interface FakeRoot extends FakeNode {
  readonly host: FakeElement
  readonly querySelectorAll: (selector: string) => FakeElement[]
  readonly elementFromPoint: () => FakeElement | null
}

const element = (tagName: string, attributes: Record<string, string> = {}): FakeElement => {
  const self: FakeElement = {
    nodeType: 1,
    parentNode: null,
    tagName,
    attributes,
    shadowRoot: null,
    ownerDocument: undefined,
    getAttribute: (name) => attributes[name] ?? null,
    hasAttribute: (name) => name in attributes,
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 100, height: 30 }),
    scrollIntoView: () => undefined,
    contains: (other) => other === self,
  }
  return self
}

/**
 * A page whose one element, `<pay-button data-testid="pay">`, draws a native
 * button in its open shadow root: the button is what the point hits.
 */
const componentPage = (): { resolve: (q: PageQuery) => PageMatch } => {
  const host = element('PAY-BUTTON', { 'data-testid': 'pay' })
  const button = element('BUTTON')
  const root: FakeRoot = {
    nodeType: 11,
    parentNode: null,
    host,
    querySelectorAll: (selector) => (selector === '*' ? [button] : []),
    elementFromPoint: () => button,
  }
  button.parentNode = root
  host.shadowRoot = root
  const doc = {
    defaultView: {
      getComputedStyle: () => ({ display: 'inline-block', visibility: 'visible' }),
    },
    querySelectorAll: (selector: string) =>
      selector === '[data-testid]' || selector === '*' ? [host] : [],
    elementFromPoint: () => host,
  }
  host.ownerDocument = doc
  button.ownerDocument = doc
  scope['window'] = {}
  scope['document'] = doc
  installPageRuntime(pageNames)
  return (scope['window'] as { __sovrium: { resolve: (q: PageQuery) => PageMatch } }).__sovrium
}

afterEach(() => {
  delete scope['window']
  delete scope['document']
  delete scope['ShadowRoot']
})

describe('whether something covers the element a step acts on', () => {
  test('a component is not covered by what its own open shadow root draws', () => {
    expect(componentPage().resolve({ testId: 'pay' }).point?.obscured).toBe(false)
  })

  test('nor is a component of a same-origin frame, whose nodes come from its own window', () => {
    // The frame's shadow root is no instance of this window's `ShadowRoot`.
    scope['ShadowRoot'] = class ShadowRoot {}
    expect(componentPage().resolve({ testId: 'pay' }).point?.obscured).toBe(false)
  })
})

/** The few selectors these tests use: a tag, `*`, or `[attribute]`. */
const matching = (elements: readonly FakeElement[], selector: string): FakeElement[] => {
  if (selector === '*') return [...elements]
  const attribute = /^\[([\w-]+)\]$/.exec(selector)?.[1]
  if (attribute !== undefined) return elements.filter((el) => el.hasAttribute(attribute))
  return elements.filter((el) => el.tagName === selector.toUpperCase())
}

/**
 * A page with one field outside components (`outside`) after a component
 * whose open shadow root draws `inside`, each a field with the attributes given.
 */
const mixedPage = (
  inside: Record<string, string>,
  outside: Record<string, string>
): { resolve: (q: PageQuery) => PageMatch; inner: FakeElement; outer: FakeElement } => {
  const host = element('CARD-BOX')
  const inner = element('INPUT', inside)
  const outer = element('INPUT', outside)
  const root: FakeRoot = {
    nodeType: 11,
    parentNode: null,
    host,
    querySelectorAll: (selector) => matching([inner], selector),
    elementFromPoint: () => inner,
  }
  inner.parentNode = root
  host.shadowRoot = root
  const doc = {
    defaultView: { getComputedStyle: () => ({ display: 'block', visibility: 'visible' }) },
    querySelectorAll: (selector: string) => matching([host, outer], selector),
    elementFromPoint: () => outer,
  }
  for (const el of [host, inner, outer]) el.ownerDocument = doc
  scope['window'] = {}
  scope['document'] = doc
  installPageRuntime(pageNames)
  const core = (scope['window'] as { __sovrium: { resolve: (q: PageQuery) => PageMatch } })
    .__sovrium
  return { resolve: core.resolve, inner, outer }
}

/** The element the last resolve chose. */
const chosen = (): unknown =>
  (scope['window'] as { __sovrium: { target: () => unknown } }).__sovrium.target()

describe('where a locator looks', () => {
  test('outside components first: a selector matching inside and outside names the outside field alone', () => {
    const page = mixedPage({}, {})
    expect(page.resolve({ selector: 'input' }).count).toBe(1)
    expect(chosen()).toBe(page.outer)
  })

  test('nth counts the matches outside components when there are any', () => {
    const page = mixedPage({}, {})
    expect(page.resolve({ role: 'textbox', nth: 0 }).count).toBe(1)
    expect(chosen()).toBe(page.outer)
  })

  test('inside open components only when nothing outside matches', () => {
    const page = mixedPage({ 'data-testid': 'group-2' }, { 'data-testid': 'holder' })
    expect(page.resolve({ testId: 'group-2' }).count).toBe(1)
    expect(chosen()).toBe(page.inner)
    expect(page.resolve({ testId: 'holder' }).count).toBe(1)
    expect(chosen()).toBe(page.outer)
  })
})

describe('what a resolve reports for a model locator', () => {
  test('the texts each element was compared with, and the vetoed ones left out before nth', () => {
    const page = mixedPage({}, { placeholder: 'Code 4821' })
    const reported = page.resolve({ placeholder: 'Code', report: true })
    expect(reported.texts).toEqual([['Code 4821']])
    expect(reported.count).toBe(1)
    const left = page.resolve({ placeholder: 'Code', report: true, veto: [0] })
    expect(left.count).toBe(0)
    expect(left.texts).toEqual([['Code 4821']])
    expect(left.point).toBeUndefined()
  })

  test('a vetoed element outside components lets the search look inside them, as when it is absent', () => {
    const page = mixedPage({ placeholder: 'Code 40' }, { placeholder: 'Code 4821' })
    const reported = page.resolve({ placeholder: 'Code 4', report: true })
    // Outside components first, then inside them: the order `veto` counts in.
    expect(reported.texts).toEqual([['Code 4821'], ['Code 40']])
    expect(chosen()).toBe(page.outer)
    const read = page.resolve({ placeholder: 'Code 4', report: true, veto: [0] })
    expect(read.count).toBe(1)
    expect(chosen()).toBe(page.inner)
  })

  test('nothing is reported unless asked', () => {
    const page = mixedPage({}, { placeholder: 'Code 4821' })
    expect(page.resolve({ placeholder: 'Code' }).texts).toBeUndefined()
  })
})
