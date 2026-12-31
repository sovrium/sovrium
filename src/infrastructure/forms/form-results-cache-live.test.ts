/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { makeFormResultsStore } from './form-results-cache-live'
import type { FormResultsView } from '@/domain/models/app/forms/form-results-service'

const view = (missing: number): FormResultsView => ({ kind: 'awaited', missing })
const form = { name: 'workshop-feedback' }

describe('makeFormResultsStore', () => {
  test('serves a summary for the same stamp and form only', () => {
    const store = makeFormResultsStore()
    Effect.runSync(store.keep({ key: 'f\u0000en', stamp: '5:1', source: form, view: view(1) }))
    expect(Effect.runSync(store.read({ key: 'f\u0000en', stamp: '5:1', source: form }))).toEqual(
      view(1)
    )
    expect(Effect.runSync(store.read({ key: 'f\u0000en', stamp: '6:2', source: form }))).toBe(
      undefined
    )
    expect(
      Effect.runSync(store.read({ key: 'f\u0000en', stamp: '5:1', source: { ...form } }))
    ).toBe(undefined)
  })

  test('keeps one summary per key, and no more keys than its bound, the least recently used leaving first', () => {
    const store = makeFormResultsStore(2)
    const keep = (key: string, stamp: string) =>
      Effect.runSync(store.keep({ key, stamp, source: form, view: view(1) }))
    const has = (key: string, stamp: string) =>
      Effect.runSync(store.read({ key, stamp, source: form })) !== undefined
    keep('a', '1')
    keep('a', '2')
    expect(has('a', '1')).toBe(false)
    keep('b', '1')
    expect(has('a', '2')).toBe(true)
    keep('c', '1')
    expect([has('a', '2'), has('b', '1'), has('c', '1')]).toEqual([true, false, true])
  })
})
