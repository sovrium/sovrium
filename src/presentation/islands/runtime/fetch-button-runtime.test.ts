/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { dispatchToastResponse, setupFetchButtonHandlers } from './fetch-button-runtime'

/** Just enough of an element for a press: no DOM library ships with the runner. */
class FakeElement {
  readonly attributes = new Map<string, string>()
  readonly dataset = {}
  readonly childNodes: readonly unknown[] = []
  readonly tagName = 'BUTTON'
  group: FakeGroup | undefined
  getAttribute = (name: string) => this.attributes.get(name) ?? null
  setAttribute = (name: string, value: string) => void this.attributes.set(name, value)
  removeAttribute = (name: string) => void this.attributes.delete(name)
  append = () => undefined
  prepend = () => undefined
  replaceChildren = () => undefined
  focus = () => undefined
  get ownerDocument() {
    return { createElementNS: () => new FakeElement() }
  }
  closest = (selector: string): unknown => {
    if (selector === '[data-press-group]') return this.group ?? null
    return selector.startsWith('button[data-action-type="fetch"]') ? this : null
  }
}

class FakeGroup {
  constructor(readonly buttons: readonly FakeElement[]) {
    buttons.forEach((button) => (button.group = this))
  }
  querySelector = () => this.buttons.find((button) => button.attributes.has('data-pending')) ?? null
  querySelectorAll = () => this.buttons.filter(({ attributes }) => !attributes.has('aria-disabled'))
}

const buttonTo = (url: string): FakeElement => {
  const button = new FakeElement()
  button.setAttribute('data-action-config', JSON.stringify({ type: 'fetch', method: 'GET', url }))
  button.setAttribute('data-action-pending-label', '')
  return button
}

const listeners: Array<(event: { readonly target: unknown }) => void> = []
const press = (button: FakeElement) => listeners.forEach((listener) => listener({ target: button }))

const asked: string[] = []
const answers: Array<() => void> = []

const fakes: Readonly<Record<string, unknown>> = {
  Element: FakeElement,
  window: { addEventListener: () => undefined },
  location: { href: 'https://app.example/', origin: 'https://app.example' },
  document: {
    addEventListener: (_type: string, listener: (typeof listeners)[number]) =>
      void listeners.push(listener),
    getElementById: () => null,
  },
  fetch: (url: string) => {
    asked.push(url)
    return new Promise((resolve) => {
      answers.push(() => resolve(Response.json({}, { status: 500 })))
    })
  },
}
const before = Object.keys(fakes).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)

beforeAll(() => {
  Object.entries(fakes).forEach(([name, value]) =>
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  )
  setupFetchButtonHandlers()
})

afterAll(() => {
  before.forEach(([name, descriptor]) => {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name)
    else Object.defineProperty(globalThis, name, descriptor)
  })
})

beforeEach(() => {
  asked.splice(0)
  answers.splice(0)
})

/** Long enough for the chunk a first press of a group fetches, and for an answer to settle. */
const settled = () => Bun.sleep(20)

/** A toast's nodes, as far as the message, the Retry and the live region go. */
class FakeNode {
  readonly attributes = new Map<string, string>()
  readonly children: FakeNode[] = []
  readonly style = { position: '' }
  parentNode: FakeNode | undefined
  textContent = ''
  getAttribute = (name: string) => this.attributes.get(name) ?? null
  setAttribute = (name: string, value: string) => void this.attributes.set(name, value)
  hasAttribute = (name: string) => this.attributes.has(name)
  addEventListener = () => undefined
  appendChild = (child: FakeNode) => {
    child.parentNode = this
    this.children.push(child)
    return child
  }
  replaceChild = (child: FakeNode, replaced: FakeNode) => {
    child.parentNode = this
    this.children.splice(this.children.indexOf(replaced), 1, child)
  }
}

/** What a Retry runs: nothing here. */
const retry = () => undefined

describe('the toast of a failed request', () => {
  const onError = {
    type: 'toast',
    variant: 'error',
    message: '$response.message',
    actionLabel: 'Retry',
  } as const
  const region = { current: new FakeNode() }
  const page: Readonly<Record<string, unknown>> = {
    querySelector: () => region.current,
    createElement: () => new FakeNode(),
    documentElement: new FakeNode(),
    body: new FakeNode(),
  }
  const textsOf = (node: FakeNode): readonly string[] => [
    ...(node.textContent === '' ? [] : [node.textContent]),
    ...node.children.flatMap(textsOf),
  ]
  const raised = () =>
    region.current.children.map((toast) => ({
      role: toast.getAttribute('role'),
      texts: textsOf(toast),
    }))

  beforeAll(() => {
    Object.assign(document, page)
    Object.defineProperty(globalThis, 'getComputedStyle', {
      configurable: true,
      value: () => ({ position: 'static' }),
    })
  })
  afterAll(() => void Reflect.deleteProperty(globalThis, 'getComputedStyle'))
  beforeEach(() => {
    region.current = new FakeNode()
  })

  test('quotes what the server answered', () => {
    dispatchToastResponse(onError, undefined, retry, { message: 'This visit is closed.' })
    expect(raised()).toEqual([{ role: 'alert', texts: ['This visit is closed.', 'Retry', '×'] }])
  })

  test('is still an alert with its Retry when the server was never reached', () => {
    dispatchToastResponse(onError, undefined, retry, undefined)
    expect(raised()).toEqual([{ role: 'alert', texts: ['Retry', '×'] }])
  })

  test('is still an alert when the answer carries no message', () => {
    dispatchToastResponse(onError, undefined, retry, {})
    expect(raised()).toHaveLength(1)
  })

  test('takes the place of the loading one', () => {
    const loading = region.current.appendChild(new FakeNode())
    dispatchToastResponse(onError, loading as unknown as Element, retry, undefined)
    expect(raised()).toEqual([{ role: 'alert', texts: ['Retry', '×'] }])
  })

  test('is not raised for an answer the page has said itself', () => {
    dispatchToastResponse(onError, undefined, retry, { error: 'any', message: '' })
    expect(raised()).toEqual([])
  })

  test('keeps words of its own whatever the answer says', () => {
    const fixed = { ...onError, message: 'Could not book.' }
    dispatchToastResponse(fixed, undefined, retry, { message: '' })
    expect(raised()).toEqual([{ role: 'alert', texts: ['Could not book.', 'Retry', '×'] }])
  })

  test('a success with nothing to say raises none', () => {
    dispatchToastResponse({ type: 'toast', variant: 'success', message: '$response.message' })
    expect(raised()).toEqual([])
  })
})

describe('a press in a group of answers to one question', () => {
  test('two presses at once, on one button or on two, send one request', async () => {
    const [first, second] = [buttonTo('/api/first'), buttonTo('/api/second')]
    const group = new FakeGroup([first, second])
    press(first)
    press(first)
    press(second)
    expect(group.querySelector()).toBe(first)
    expect(asked).toEqual([])
    await settled()
    expect(asked).toEqual(['/api/first'])
    expect(second.getAttribute('aria-disabled')).toBe('true')
  })

  test('once the first is refused, another takes a press', async () => {
    const [first, second] = [buttonTo('/api/first'), buttonTo('/api/second')]
    new FakeGroup([first, second])
    press(first)
    await settled()
    answers[0]?.()
    await settled()
    expect(second.attributes.has('aria-disabled')).toBe(false)
    press(second)
    await settled()
    expect(asked).toEqual(['/api/first', '/api/second'])
  })

  test('buttons in no group each send their own, at once', () => {
    const [first, second] = [buttonTo('/api/first'), buttonTo('/api/second')]
    press(first)
    press(second)
    expect(first.getAttribute('data-pending')).toBe('true')
    expect(second.getAttribute('data-pending')).toBe('true')
  })
})
