/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What makes a part of the page wait, and when its wait ends, over a small
 * stand-in for the document: which part an open overlay belongs to is read off
 * the host each overlay leaves where the page drew it.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { DEFERRED, held, waitUntilFree } from './spa-nav-held'

const globals = globalThis as Record<string, unknown>
const saved = { document: globals.document, MutationObserver: globals.MutationObserver }

/** An element of the stand-in document: attributes, children, and attribute selectors. */
class Part extends EventTarget {
  readonly isConnected = true
  readonly children: readonly Part[]
  readonly attributes: Map<string, string>

  constructor(attributes: Readonly<Record<string, string>>, children: readonly Part[] = []) {
    super()
    this.attributes = new Map(Object.entries(attributes))
    this.children = children
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
    observers.forEach((observer) => observer.hear(this, name))
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
    observers.forEach((observer) => observer.hear(this, name))
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  within(): readonly Part[] {
    return this.children.flatMap((child) => [child, ...child.within()])
  }

  contains(other: Part): boolean {
    return other === this || this.within().includes(other)
  }

  /** Every `[name]` or `[name="value"]` of a selector outside its `:not()`. */
  querySelectorAll(selector: string): readonly Part[] {
    const wanted = [...selector.replace(/:not\(.*\)/, '').matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)]
    if (wanted.length === 0) return []
    return this.within().filter((part) =>
      wanted.every(([, name = '', value]) =>
        value === undefined ? part.hasAttribute(name) : part.getAttribute(name) === value
      )
    )
  }

  querySelector(selector: string): Part | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
}

/** A stand-in for the browser's observer: hears the attributes it was asked for, below its root. */
class Observer {
  private root: Part | undefined
  private names: readonly string[] = []

  constructor(private readonly heard: () => void) {
    observers.add(this)
  }

  observe(root: Part, { attributeFilter }: { readonly attributeFilter: readonly string[] }): void {
    this.root = root
    this.names = attributeFilter
  }

  disconnect(): void {
    observers.delete(this)
  }

  hear(part: Part, name: string): void {
    if (this.root?.contains(part) && this.names.includes(name)) this.heard()
  }
}

const observers = new Set<Observer>()

/** Put `parts` on the page, nothing focused. */
const page = (...parts: readonly Part[]): void => {
  const body = new Part({}, parts)
  globals.document = {
    activeElement: null,
    getElementById: (id: string) =>
      body.within().find((part) => part.getAttribute('id') === id) ?? null,
  }
}

/** An overlay's host, where the page drew it: pointing at its panel while open. */
const host = (panel?: string): Part =>
  new Part({ 'data-island': 'dialog', ...(panel !== undefined && { 'aria-controls': panel }) })

const panel = (id: string, ...children: readonly Part[]): Part => new Part({ id }, children)

const isHeld = (part: Part): boolean => held(part as unknown as Element)

beforeEach(() => {
  globals.MutationObserver = Observer
})

afterEach(() => {
  observers.clear()
  globals.document = saved.document
  globals.MutationObserver = saved.MutationObserver
})

describe('which part an open overlay holds', () => {
  test('the part it was opened from and the region around it, never another part', () => {
    const tabs = new Part({}, [host('call')])
    const list = new Part({})
    const main = new Part({}, [tabs, list])
    page(main, panel('call'))
    expect(isHeld(tabs)).toBe(true)
    expect(isHeld(main)).toBe(true)
    expect(isHeld(list)).toBe(false)
  })

  test('none while it is closed', () => {
    const main = new Part({}, [host()])
    page(main)
    expect(isHeld(main)).toBe(false)
  })

  test('one opened from the sidebar holds no part of the page', () => {
    const main = new Part({}, [new Part({})])
    const sidebar = new Part({}, [host('invite')])
    page(sidebar, main, panel('invite'))
    expect(isHeld(main)).toBe(false)
    expect(isHeld(sidebar)).toBe(true)
  })

  test('a sheet opened from inside a dialog holds the part the dialog was opened from', () => {
    const tabs = new Part({}, [host('call')])
    const list = new Part({})
    page(new Part({}, [tabs, list]), panel('call', host('contact')), panel('contact'))
    expect(isHeld(tabs)).toBe(true)
    expect(isHeld(list)).toBe(false)
  })
})

/** Let the checks asked so far run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('waiting for a part to be free', () => {
  test('is marked, and ends when the overlay closes, though nothing in the part is typed or left', async () => {
    const opener = host('call')
    const tabs = new Part({}, [opener])
    page(tabs, panel('call'))
    const freed: string[] = []
    waitUntilFree(tabs as unknown as HTMLElement, () => void freed.push('free'))
    expect(tabs.getAttribute(DEFERRED)).toBe('true')
    tabs.dispatchEvent(new Event('focusout'))
    await settle()
    expect(freed).toEqual([])
    opener.removeAttribute('aria-controls')
    await settle()
    expect(freed).toEqual(['free'])
    expect(tabs.hasAttribute(DEFERRED)).toBe(false)
  })

  test('once stopped, an overlay closing calls nothing, even when a check was already asked', async () => {
    const opener = host('call')
    const tabs = new Part({}, [opener])
    page(tabs, panel('call'))
    const freed: string[] = []
    const stop = waitUntilFree(tabs as unknown as HTMLElement, () => void freed.push('free'))
    opener.removeAttribute('aria-controls')
    stop()
    await settle()
    expect(freed).toEqual([])
  })
})
