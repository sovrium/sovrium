/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { MAX_FOLLOWED_TABLES, followRun } from './apply-write-follow'

/** A stand-in for the browser's feed: counts what is opened and still open. */
class FakeFeed {
  static opened: FakeFeed[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  closed = false
  constructor(readonly url: string) {
    FakeFeed.opened.push(this)
  }
  close(): void {
    this.closed = true
  }
  say(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent)
  }
}

const scope = globalThis as unknown as { EventSource?: unknown }
const original = scope.EventSource

beforeEach(() => {
  FakeFeed.opened = []
  scope.EventSource = FakeFeed
})

afterEach(() => {
  scope.EventSource = original
})

const open = () => FakeFeed.opened.filter((feed) => !feed.closed)
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('following a run that answered before it ended', () => {
  test('holds a bounded number of feeds for every run together, and leaves the rest to one read', async () => {
    const tables = ['orders', 'lines', 'stock', 'customers', 'notes']
    const heard: string[] = []
    const first = followRun('run-1', tables, (table) => heard.push(table), 20)
    expect(open()).toHaveLength(MAX_FOLLOWED_TABLES)
    expect(first).toEqual(tables.slice(MAX_FOLLOWED_TABLES))
    // A second run while the bound is reached opens nothing, and reads its tables at the end.
    expect(followRun('run-2', ['notes'], () => undefined, 20)).toEqual(['notes'])
    expect(open()).toHaveLength(MAX_FOLLOWED_TABLES)
    FakeFeed.opened[0]?.say({ type: 'heartbeat', mutationId: 'run-1' })
    FakeFeed.opened[1]?.say({ type: 'heartbeat' })
    expect(heard).toEqual(['orders'])
    await pause(30)
    // The window ended: every feed is closed, and the bound is free again.
    expect(open()).toHaveLength(0)
    expect(followRun('run-3', ['notes'], () => undefined, 5)).toEqual([])
    await pause(10)
  })
})
