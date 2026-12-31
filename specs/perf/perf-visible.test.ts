/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { answeredBeforeVisible, type VisibleObservation } from './_perf-visible'

const observation = (over: Partial<VisibleObservation>): VisibleObservation => ({
  visibleAt: 50,
  fromMemory: false,
  destination: '/overview',
  requests: [],
  ...over,
})

describe('answeredBeforeVisible', () => {
  test('a page read before it shows counts its read', () => {
    const seen = observation({
      requests: [{ path: '/overview', startTime: 2, responseEnd: 40 }],
    })
    expect(answeredBeforeVisible(seen)).toBe(1)
  })

  test('a page shown from memory never counts its own re-read, however fast', () => {
    const seen = observation({
      fromMemory: true,
      requests: [{ path: '/overview', startTime: 2, responseEnd: 3 }],
    })
    expect(answeredBeforeVisible(seen)).toBe(0)
  })

  test('a page shown from memory still counts another read answered before it showed', () => {
    const seen = observation({
      fromMemory: true,
      requests: [
        { path: '/overview', startTime: 2, responseEnd: 3 },
        { path: '/api/reads', startTime: 4, responseEnd: 30 },
      ],
    })
    expect(answeredBeforeVisible(seen)).toBe(1)
  })

  test('a request answered after the page showed is behind it', () => {
    const seen = observation({
      requests: [{ path: '/api/reads', startTime: 51, responseEnd: 60 }],
    })
    expect(answeredBeforeVisible(seen)).toBe(0)
  })

  test('the instant the page shows is inclusive', () => {
    const seen = observation({
      requests: [{ path: '/api/reads', startTime: 10, responseEnd: 50 }],
    })
    expect(answeredBeforeVisible(seen)).toBe(1)
  })

  test('static files are never counted', () => {
    const seen = observation({
      requests: [
        { path: '/assets/island-entry.js', startTime: 1, responseEnd: 5 },
        { path: '/assets/app.css', startTime: 1, responseEnd: 5 },
      ],
    })
    expect(answeredBeforeVisible(seen)).toBe(0)
  })
})
