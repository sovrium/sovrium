/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  CARRIED_TOAST_KEY,
  CARRIED_TOAST_LIFETIME_MS,
  carryToast,
  takeCarriedToast,
} from './carried-toast'

/** A session storage held in a Map, installed on globalThis for one test. */
function fakeStorage(): Map<string, string> {
  const items = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
  })
  return items
}

describe('carried toast', () => {
  let items: Map<string, string>
  beforeEach(() => {
    items = fakeStorage()
  })
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'sessionStorage')
  })

  test('a carried toast is read once, then gone', () => {
    carryToast({ message: 'Post saved', variant: 'success', duration: 8000 })
    expect(takeCarriedToast()).toEqual({
      message: 'Post saved',
      variant: 'success',
      duration: 8000,
    })
    expect(takeCarriedToast()).toBeUndefined()
  })

  test('the key the writer uses is the key the reader reads', () => {
    carryToast({ message: 'Saved' })
    expect([...items.keys()]).toEqual([CARRIED_TOAST_KEY])
  })

  test('a carried toast older than its lifetime is dropped, and cleared', () => {
    carryToast({ message: 'Old save' })
    const later = Date.now() + CARRIED_TOAST_LIFETIME_MS + 1
    expect(takeCarriedToast(later)).toBeUndefined()
    expect(items.size).toBe(0)
  })

  test('a payload that is not a carried toast reads as none', () => {
    items.set(CARRIED_TOAST_KEY, '{not json')
    expect(takeCarriedToast()).toBeUndefined()
    items.set(CARRIED_TOAST_KEY, JSON.stringify({ message: '', at: Date.now() }))
    expect(takeCarriedToast()).toBeUndefined()
  })

  test('a forged payload keeps its words as text and drops what no renderer knows', () => {
    items.set(
      CARRIED_TOAST_KEY,
      JSON.stringify({
        message: '<img src=x onerror=alert(1)>',
        variant: '" onmouseover="alert(1)',
        duration: -5,
        at: Date.now(),
      })
    )
    expect(takeCarriedToast()).toEqual({ message: '<img src=x onerror=alert(1)>' })
    items.set(
      CARRIED_TOAST_KEY,
      JSON.stringify({
        message: 'Saved',
        variant: 'warning',
        duration: Number.POSITIVE_INFINITY,
        at: Date.now(),
      })
    )
    expect(takeCarriedToast()).toEqual({ message: 'Saved', variant: 'warning' })
    items.set(CARRIED_TOAST_KEY, 'null')
    expect(takeCarriedToast()).toBeUndefined()
    expect(items.size).toBe(0)
  })

  test('a payload stamped in the future is not shown', () => {
    items.set(CARRIED_TOAST_KEY, JSON.stringify({ message: 'Saved', at: Date.now() + 10_000 }))
    expect(takeCarriedToast()).toBeUndefined()
  })

  test('the writer runs on its own, as the hosted-form runtime inlines it', () => {
    const inlined = new Function(`return ${String(carryToast)}`)() as typeof carryToast
    inlined({ message: 'Request received', variant: 'success' })
    expect(takeCarriedToast()).toEqual({ message: 'Request received', variant: 'success' })
  })

  test('the reader runs on its own, as the inline page runtime inlines it', () => {
    carryToast({ message: 'Invoice created', variant: 'success', duration: 8000 })
    const inlined = new Function(`return ${String(takeCarriedToast)}`)() as typeof takeCarriedToast
    expect(inlined()).toEqual({ message: 'Invoice created', variant: 'success', duration: 8000 })
    expect(items.size).toBe(0)
  })

  test('the reader holds the lifetime it is documented with', () => {
    carryToast({ message: 'Saved' })
    const at = (JSON.parse(items.get(CARRIED_TOAST_KEY) ?? '{}') as { at: number }).at
    expect(takeCarriedToast(at + CARRIED_TOAST_LIFETIME_MS)).toEqual({ message: 'Saved' })
  })

  test('storage that refuses loses the toast and nothing else', () => {
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get: () => {
        throw new Error('denied')
      },
    })
    expect(() => carryToast({ message: 'Saved' })).not.toThrow()
    expect(takeCarriedToast()).toBeUndefined()
  })

  test('a carried title comes back with its message, and a blank one is dropped', () => {
    carryToast({ message: 'Ada is up to date.', title: 'Saved.', variant: 'success' })
    expect(takeCarriedToast()?.title).toBe('Saved.')
    carryToast({ message: 'Ada is up to date.', title: '' })
    expect(takeCarriedToast()?.title).toBeUndefined()
  })
})
