/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readKeyOfAddress } from '@/domain/models/api/tables/read-key'
import { holdOnceNotedLate, noteUnwaited, unwaitedUntil } from './late-page-reads'

const KEY = '/api/tables/berths/records?groupBy=pontoon&envelope=lean'
/** The same read, its parameters in the order the read key writes them. */
const SAME = '/api/tables/berths/records?envelope=lean&groupBy=pontoon'

describe('late page reads', () => {
  test('a read its page waited for carries nothing', () => {
    expect(unwaitedUntil({}, SAME)).toBeUndefined()
    expect(unwaitedUntil(undefined, SAME)).toBeUndefined()
  })

  test("a read its page stopped waiting for names the page's wait, whatever order its parameters came in", () => {
    const env = {}
    const wait = new AbortController()
    noteUnwaited(env, [KEY], wait.signal)
    expect(unwaitedUntil(env, SAME)).toBe(wait.signal)
    expect(unwaitedUntil(env, '/api/tables/orders/records')).toBeUndefined()
  })

  test('nothing is noted once the page has stopped waiting altogether', () => {
    const env = {}
    const wait = new AbortController()
    wait.abort()
    noteUnwaited(env, [KEY], wait.signal)
    noteUnwaited(env, [KEY], undefined)
    expect(unwaitedUntil(env, SAME)).toBeUndefined()
  })

  test('a read that settled before its page said it stopped waiting is held the moment it says so, once', () => {
    const env = {}
    const wait = new AbortController()
    const held: AbortSignal[] = []
    holdOnceNotedLate(env, readKeyOfAddress(SAME), (until) => held.push(until))
    holdOnceNotedLate(env, readKeyOfAddress('/api/tables/orders/records'), () =>
      held.push(wait.signal)
    )
    expect(held).toEqual([])
    noteUnwaited(env, [KEY], wait.signal)
    noteUnwaited(env, [KEY], wait.signal)
    expect(held).toEqual([wait.signal])
  })

  test('a read its page took in time is never held', () => {
    const env = {}
    const held: AbortSignal[] = []
    holdOnceNotedLate(env, readKeyOfAddress(SAME), (until) => held.push(until))
    const wait = new AbortController()
    wait.abort()
    noteUnwaited(env, [KEY], wait.signal)
    expect(held).toEqual([])
  })
})
