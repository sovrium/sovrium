/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the `--watch` reload scheduler.
 *
 * Why a separate module rather than a test against `createConfigGraphWatcher`:
 * that watcher owns `fs.watch` handles and nothing else — its `onChange`
 * callback fires per filesystem event with no notion of debouncing, in-flight
 * work, or coalescing. Inline in `start.ts` (a debounce constant plus a bare
 * `setTimeout`), the scheduling policy would be unreachable from a unit test,
 * and the naive version is incorrect, as the second test below documents: an
 * event arriving while `reloadServer` is still awaited arms a SECOND full
 * reload.
 */

import { describe, expect, test } from 'bun:test'
import { createReloadScheduler } from '@/cli/commands/reload-scheduler'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** A `run` implementation whose completion the test controls, recording every
 *  call and the peak number of concurrently-executing runs. */
const createControllableRun = () => {
  const calls: string[] = []
  const releases: Array<() => void> = []
  let active = 0
  let maxActive = 0

  const run = async (changedPath: string): Promise<void> => {
    calls.push(changedPath)
    active += 1
    maxActive = Math.max(maxActive, active)
    await new Promise<void>((resolve) => releases.push(resolve))
    active -= 1
  }

  return {
    run,
    calls,
    maxActive: () => maxActive,
    /** Let the Nth still-blocked run finish. */
    releaseNext: () => releases.shift()?.(),
    releaseAll: () => {
      while (releases.length > 0) releases.shift()?.()
    },
  }
}

describe('createReloadScheduler', () => {
  test('coalesces rapid changes inside the debounce window into a single run', async () => {
    const controllable = createControllableRun()
    const scheduler = createReloadScheduler({ debounceMs: 30, run: controllable.run })

    // A single editor save emits several `change` events (truncate, then write).
    scheduler.schedule('/app/app.json')
    scheduler.schedule('/app/app.json')
    scheduler.schedule('/app/app.json')

    await sleep(120)
    expect(controllable.calls).toEqual(['/app/app.json'])
    controllable.releaseAll()
  })

  test('runs exactly one catch-up reload for changes arriving mid-flight', async () => {
    const controllable = createControllableRun()
    const scheduler = createReloadScheduler({ debounceMs: 30, run: controllable.run })

    // The editor's own save starts a reload…
    scheduler.schedule('/app/app.json')
    await sleep(80)
    expect(controllable.calls).toHaveLength(1)

    // …and format-on-save rewrites the file twice while that reload is still in
    // flight. Both must fold into ONE catch-up reload, not two: a bare
    // `setTimeout` per event would arm a fresh timer for each, firing after the
    // awaited reload returns.
    scheduler.schedule('/app/app.json')
    scheduler.schedule('/app/config/pages.ts')
    await sleep(80)
    expect(
      controllable.calls,
      'a change arriving mid-reload must not start a second concurrent reload'
    ).toHaveLength(1)

    controllable.releaseNext()
    await sleep(120)
    expect(
      controllable.calls,
      'two mid-flight changes must produce exactly one catch-up reload'
    ).toHaveLength(2)

    controllable.releaseAll()
    await sleep(80)
    expect(controllable.calls, 'the catch-up reload must not itself re-trigger').toHaveLength(2)
  })

  test('never runs two reloads concurrently', async () => {
    const controllable = createControllableRun()
    const scheduler = createReloadScheduler({ debounceMs: 10, run: controllable.run })

    scheduler.schedule('/app/app.json')
    await sleep(40)
    scheduler.schedule('/app/app.json')
    await sleep(40)
    scheduler.schedule('/app/app.json')
    await sleep(40)

    expect(controllable.maxActive()).toBe(1)
    controllable.releaseAll()
    await sleep(60)
    controllable.releaseAll()
  })
})
