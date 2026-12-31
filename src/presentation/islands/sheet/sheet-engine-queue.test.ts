/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  engineQueueOf,
  isLayoutGesture,
  loadsEngineOnMount,
  writesIntoWaitingMerge,
} from './sheet-engine-queue'

/** A load the test settles by hand. */
const deferred = () => {
  const handle: { settle?: (ok: boolean) => void } = {}
  const promise = new Promise<void>((resolve, reject) => {
    handle.settle = (ok) => (ok ? resolve() : reject(new Error('offline')))
  })
  return { promise, settle: (ok: boolean) => handle.settle?.(ok) }
}

/** A pointer target whose `closest` finds a header or not. */
const at = (match: boolean) =>
  ({
    closest: (selector: string) => (match && selector.includes('columnheader') ? {} : null),
  }) as unknown as EventTarget

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('the batches waiting for the engine chunk', () => {
  test('are given back in the order they were made, once the chunk has loaded', async () => {
    const load = deferred()
    const replayed: string[] = []
    let loads = 0
    const queue = engineQueueOf<string>({
      load: () => ((loads += 1), load.promise),
      replay: (item) => replayed.push(item),
      failed: () => replayed.push('failed'),
    })
    queue.add('merge B2:C3')
    queue.add('write D4')
    queue.add('hide row 5')
    expect(queue.holds()).toBe(true)
    expect(queue.pending()).toEqual(['merge B2:C3', 'write D4', 'hide row 5'])
    expect(replayed).toEqual([])
    load.settle(true)
    await tick()
    expect(replayed).toEqual(['merge B2:C3', 'write D4', 'hide row 5'])
    expect(queue.holds()).toBe(false)
    expect(queue.pending()).toEqual([])
    expect(loads).toBe(1)
  })

  test('stay queued when the load fails, and load again with the next change', async () => {
    const first = deferred()
    const second = deferred()
    const loads = [first, second]
    const replayed: string[] = []
    const failures: string[] = []
    const queue = engineQueueOf<string>({
      load: () => loads.shift()!.promise,
      replay: (item) => replayed.push(item),
      failed: () => failures.push('failed'),
    })
    queue.add('merge B2:C3')
    first.settle(false)
    await tick()
    expect(failures).toEqual(['failed'])
    expect(queue.holds()).toBe(true)
    queue.add('write D4')
    second.settle(true)
    await tick()
    expect(replayed).toEqual(['merge B2:C3', 'write D4'])
  })

  test('retry loads again only when something waits', async () => {
    let loads = 0
    const queue = engineQueueOf<string>({
      load: () => ((loads += 1), Promise.reject(new Error('offline'))),
      replay: () => undefined,
      failed: () => undefined,
    })
    queue.retry()
    expect(loads).toBe(0)
    queue.add('merge B2:C3')
    await tick()
    queue.retry()
    await tick()
    expect(loads).toBe(2)
  })
})

describe('when the island loads the engine ahead of a change', () => {
  const laidOut = {
    version: 1,
    sheets: [{ id: 's1', name: 'S1', rowCount: 10, columnCount: 5, cells: {}, merges: ['A1:B1'] }],
  }
  const plain = {
    version: 1,
    sheets: [{ id: 's1', name: 'S1', rowCount: 10, columnCount: 5, cells: {} }],
  }

  test('a writer of a laid-out document loads it at mount; a reader who may not write never does', () => {
    expect(loadsEngineOnMount(laidOut, true)).toBe(true)
    expect(loadsEngineOnMount(laidOut, false)).toBe(false)
    expect(loadsEngineOnMount(plain, true)).toBe(false)
  })

  test('a header or the Format button starts a layout gesture; anything else does not', () => {
    expect(isLayoutGesture(at(true))).toBe(true)
    expect(isLayoutGesture(at(false))).toBe(false)
    expect(isLayoutGesture(null)).toBe(false)
  })
})

describe('a value typed while a merge waits for the engine', () => {
  const merge = [{ op: 'mergeCells', sheet: 's1', range: 'B2:C3', how: 'all' }] as const
  const value = (address: string) =>
    [{ op: 'setCells', sheet: 's1', cells: { [address]: { value: 'x' } } }] as const

  test('inside the waiting merge, it is kept behind it, not drawn; outside every merge, it is drawn as typed', () => {
    expect(writesIntoWaitingMerge([merge], value('C3'))).toBe(true)
    expect(writesIntoWaitingMerge([merge], value('B2'))).toBe(true)
    expect(writesIntoWaitingMerge([merge], value('D4'))).toBe(false)
    expect(writesIntoWaitingMerge([], value('C3'))).toBe(false)
  })

  test('with an engine that never loads, the value inside the merge stays queued with it', () => {
    const replayed: string[] = []
    const queue = engineQueueOf<readonly (typeof merge | ReturnType<typeof value>)[number][]>({
      load: () => new Promise(() => undefined),
      replay: () => replayed.push('replayed'),
      failed: () => undefined,
    })
    queue.add(merge)
    queue.add(value('C3'))
    expect(queue.pending()).toHaveLength(2)
    expect(writesIntoWaitingMerge(queue.pending().slice(0, 1), queue.pending()[1]!)).toBe(true)
    expect(replayed).toEqual([])
  })
})
