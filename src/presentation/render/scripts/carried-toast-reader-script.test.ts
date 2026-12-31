/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  CARRIED_TOAST_KEY,
  carryToast,
  takeCarriedToast,
} from '@/presentation/design/carried-toast'
import {
  CARRIED_TOAST_READER_SCRIPT,
  TAKE_CARRIED_TOAST_SOURCE,
  compactInlineScript,
} from './carried-toast-reader-script'

/** The few DOM members the inline toast policy touches, recorded. */
interface FakeElement {
  readonly tag: string
  readonly attributes: Map<string, string>
  readonly children: FakeElement[]
  readonly style: Record<string, string>
  textContent: string
  setAttribute: (name: string, value: string) => void
  getAttribute: (name: string) => string | null
  hasAttribute: (name: string) => boolean
  appendChild: (child: FakeElement) => FakeElement
  addEventListener: () => void
  remove: () => void
}

function fakeElement(tag: string): FakeElement {
  const attributes = new Map<string, string>()
  const children: FakeElement[] = []
  return {
    tag,
    attributes,
    children,
    style: {},
    textContent: '',
    setAttribute: (name, value) => void attributes.set(name, value),
    getAttribute: (name) => attributes.get(name) ?? null,
    hasAttribute: (name) => attributes.has(name),
    appendChild: (child) => {
      children.push(child)
      return child
    },
    addEventListener: () => undefined,
    remove: () => undefined,
  }
}

/** A parsed document with an optional server-rendered toaster. */
function fakeDocument(toaster?: FakeElement) {
  const body = fakeElement('body')
  if (toaster !== undefined) body.appendChild(toaster)
  return {
    body,
    documentElement: fakeElement('html'),
    readyState: 'interactive',
    createElement: fakeElement,
    addEventListener: () => undefined,
    querySelector: (selector: string) =>
      selector === '[data-sonner-toaster]'
        ? (body.children.find((c) => c.attributes.has('data-sonner-toaster')) ?? null)
        : null,
    querySelectorAll: () => [],
  }
}

/** Run the page's enhancer against `document`. */
function runReader(document: ReturnType<typeof fakeDocument>): void {
  new Function('document', 'setTimeout', CARRIED_TOAST_READER_SCRIPT)(document, () => 0)
}

/** The message of every toast drawn in `toaster`. */
function toastMessages(toaster: FakeElement | undefined): readonly string[] {
  return (toaster?.children ?? []).map(
    (toast) =>
      toast.children.find((child) => child.hasAttribute('data-toast-message'))?.textContent ?? ''
  )
}

describe('carried toast reader script', () => {
  let items: Map<string, string>
  beforeEach(() => {
    items = new Map<string, string>()
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
        removeItem: (key: string) => void items.delete(key),
      },
    })
  })
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'sessionStorage')
  })

  test('a page with no toaster draws the carried toast in one it creates, once', () => {
    carryToast({ message: 'Post saved', variant: 'success' })
    const document = fakeDocument()
    runReader(document)
    const created = document.body.children[0]
    expect(created?.attributes.has('data-sonner-toaster')).toBe(true)
    expect(toastMessages(created)).toEqual(['Post saved'])
    expect(created?.children[0]?.attributes.get('data-variant')).toBe('success')
    expect(items.has(CARRIED_TOAST_KEY)).toBe(false)
    runReader(document)
    expect(toastMessages(created)).toEqual(['Post saved'])
  })

  test('a server-rendered toaster is adopted rather than duplicated', () => {
    carryToast({ message: 'Invoice created' })
    const toaster = fakeElement('div')
    toaster.setAttribute('data-sonner-toaster', '')
    const document = fakeDocument(toaster)
    runReader(document)
    expect(document.body.children).toHaveLength(1)
    expect(toastMessages(toaster)).toEqual(['Invoice created'])
  })

  test('a page with nothing carried draws nothing', () => {
    const document = fakeDocument()
    runReader(document)
    expect(document.body.children).toHaveLength(0)
  })

  test('markup in a carried message is drawn as text', () => {
    carryToast({ message: '<img src=x onerror=alert(1)>' })
    const document = fakeDocument()
    runReader(document)
    expect(toastMessages(document.body.children[0])).toEqual(['<img src=x onerror=alert(1)>'])
  })

  test('the transcribed reader answers every stored payload as takeCarriedToast does', () => {
    const transcribed = new Function(
      `return ${TAKE_CARRIED_TOAST_SOURCE}`
    )() as typeof takeCarriedToast
    const now = 1_000_000
    const kept = (payload: Readonly<Record<string, unknown>>): string =>
      JSON.stringify({ message: 'Saved', at: now - 10, ...payload })
    const stored: ReadonlyArray<string | undefined> = [
      undefined,
      kept({}),
      kept({ variant: 'success', duration: 8000 }),
      ...['default', 'info', 'warning', 'error', 'destructive', 'shout', 7, null].map((variant) =>
        kept({ variant })
      ),
      ...[0, -1, 2.5, '3000', null].map((duration) => kept({ duration })),
      kept({ at: now - 60_000 }),
      kept({ at: now - 60_001 }),
      kept({ at: now + 1 }),
      kept({ at: String(now) }),
      kept({ message: '' }),
      kept({ message: 42 }),
      kept({ message: '<img src=x onerror=alert(1)>' }),
      'not json',
      'null',
      '5',
      '[]',
    ]
    stored.forEach((raw) => {
      const answers = [takeCarriedToast, transcribed].map((read) => {
        items.clear()
        if (raw !== undefined) items.set(CARRIED_TOAST_KEY, raw)
        let answer: unknown
        try {
          answer = read(now)
        } catch {
          answer = 'threw'
        }
        return { answer, left: [...items.keys()] }
      })
      expect(answers[1]).toEqual(answers[0])
    })
  })

  test('the transcribed reader reads nothing from storage that refuses', () => {
    const transcribed = new Function(
      `return ${TAKE_CARRIED_TOAST_SOURCE}`
    )() as typeof takeCarriedToast
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get: () => {
        throw new Error('denied')
      },
    })
    expect(takeCarriedToast()).toBeUndefined()
    expect(transcribed()).toBeUndefined()
  })

  test('the compaction keeps code and drops whole-line comments only', () => {
    expect(compactInlineScript('  // note\n  var a = 1;\n\n    // more\n  f(a);\n')).toBe(
      'var a = 1;\nf(a);'
    )
  })
})
