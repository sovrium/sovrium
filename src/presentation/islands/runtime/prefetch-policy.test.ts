/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { prefetchAllowed, shouldPrefetch } from './prefetch-policy'

describe('shouldPrefetch', () => {
  test('prefetches on an ordinary connection', () => {
    expect(shouldPrefetch({})).toBe(true)
    expect(shouldPrefetch({ effectiveType: '4g' })).toBe(true)
    expect(shouldPrefetch({ effectiveType: '3g', saveData: false, lowData: false })).toBe(true)
  })

  test('never when the browser asks to save data', () => {
    expect(shouldPrefetch({ saveData: true })).toBe(false)
  })

  test('never on a 2g connection', () => {
    expect(shouldPrefetch({ effectiveType: '2g' })).toBe(false)
    expect(shouldPrefetch({ effectiveType: 'slow-2g' })).toBe(false)
  })

  test('never in low-data mode', () => {
    expect(shouldPrefetch({ lowData: true })).toBe(false)
  })
})

describe('prefetchAllowed, on the page on screen', () => {
  const globals = globalThis as Record<string, unknown>
  const saved = { navigator: globals.navigator, document: globals.document }
  afterEach(() => {
    globals.navigator = saved.navigator
    globals.document = saved.document
  })

  /** A page whose browser says `connection`, in low-data mode when `lowData`. */
  const pageWith = (connection: object | undefined, lowData = false): void => {
    globals.navigator = { connection }
    globals.document = { querySelector: () => (lowData ? {} : null) }
  }

  test('reads ahead on an ordinary connection, and when the browser says nothing', () => {
    pageWith({ effectiveType: '4g' })
    expect(prefetchAllowed()).toBe(true)
    pageWith(undefined)
    expect(prefetchAllowed()).toBe(true)
  })

  test('never under Save-Data, on 2g, or in the low-data mode', () => {
    pageWith({ saveData: true, effectiveType: '4g' })
    expect(prefetchAllowed()).toBe(false)
    pageWith({ effectiveType: '2g' })
    expect(prefetchAllowed()).toBe(false)
    pageWith({ effectiveType: '4g' }, true)
    expect(prefetchAllowed()).toBe(false)
  })
})
