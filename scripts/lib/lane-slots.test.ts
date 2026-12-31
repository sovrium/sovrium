/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  LANE_GATE_SLOTS,
  laneSlotWaiting,
  laneSlotsFor,
  readLaneLoad,
  takeLaneSlot,
  tryTakeLaneSlot,
} from './lane-slots'
import {
  QUALITY_LOCK_DIRNAME,
  acquireQualityLock,
  liveQualityLockDeps,
  releaseQualityLock,
  tryAcquireQualityLock,
} from './quality-lock'
import type { LaneSlots } from './lane-slots'
import type { QualityLockDeps } from './quality-lock'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A git common directory of its own, and processes that are alive until the test says otherwise. */
const makeMachine = (count = 2) => {
  const commonDir = mkdtempSync(join(tmpdir(), 'sovrium-lane-slots-test-'))
  dirs.push(commonDir)
  const lanes = laneSlotsFor(join(commonDir, QUALITY_LOCK_DIRNAME), count)
  const dead = new Set<number>()
  const clock = { ms: Date.parse('2026-12-24T16:00:00Z') }
  const lane = (pid: number): QualityLockDeps => ({
    ...liveQualityLockDeps(`/worktree-${pid}`, 'bun run gates:lane'),
    pid,
    isAlive: (candidate) => !dead.has(candidate),
    now: () => new Date((clock.ms += 1)),
  })
  return { commonDir, lanes, dead, lane }
}

/** A sleep that fails after `limit` polls: a waiter that never gets its turn must not hang the test. */
const bounded = (body: (poll: number) => void, limit = 10) => {
  const calls = { n: 0 }
  return async (): Promise<void> => {
    calls.n += 1
    if (calls.n > limit) throw new Error(`still waiting after ${limit} polls`)
    body(calls.n)
  }
}

const neverSleeps = async (): Promise<void> => {
  throw new Error('this pass should not have waited')
}

/** Start a pass that must not wait. */
const start = (lanes: LaneSlots, deps: QualityLockDeps): Promise<() => void> =>
  takeLaneSlot(lanes, deps, { sleep: neverSleeps, print: () => undefined })

describe('the limit', () => {
  test('is two, and the slots and queue sit beside the heavy lock without being it', () => {
    const lanes = laneSlotsFor('/repo/.git/sovrium-quality.lock')
    expect(LANE_GATE_SLOTS).toBe(2)
    expect(lanes).toEqual({
      slots: [
        '/repo/.git/sovrium-gates-lane.slot-1.lock',
        '/repo/.git/sovrium-gates-lane.slot-2.lock',
      ],
      queue: '/repo/.git/sovrium-gates-lane.queue',
      heavy: '/repo/.git/sovrium-quality.lock',
    })
  })

  test('two passes run, a third takes nothing, and a release frees exactly one place', async () => {
    const { lanes, lane } = makeMachine()
    const releaseFirst = await start(lanes, lane(1))
    await start(lanes, lane(2))
    expect(tryTakeLaneSlot(lanes, lane(3))).toBeUndefined()
    releaseFirst()
    expect(tryTakeLaneSlot(lanes, lane(3))).toBeDefined()
    expect(tryTakeLaneSlot(lanes, lane(4))).toBeUndefined()
  })

  test('a pass killed without releasing gives its slot back', async () => {
    const { lanes, lane, dead } = makeMachine()
    await start(lanes, lane(1))
    await start(lanes, lane(2))
    dead.add(1)
    expect(readLaneLoad(lanes, lane(3)).running).toBe(1)
    expect(tryTakeLaneSlot(lanes, lane(3))).toBeDefined()
  })
})

describe('beside a heavy gate', () => {
  test('a live heavy gate takes one place, whichever slot is free', async () => {
    const { lanes, lane } = makeMachine()
    const releaseFirst = await start(lanes, lane(1))
    await start(lanes, lane(2))
    releaseFirst() // slot 1 is free, slot 2 is held
    tryAcquireQualityLock(lanes.heavy, lane(90))
    expect(readLaneLoad(lanes, lane(3))).toMatchObject({ limit: 1, running: 1 })
    expect(tryTakeLaneSlot(lanes, lane(3))).toBeUndefined()
  })

  test('it never takes the last place, so a long heavy queue cannot starve the lanes', () => {
    for (const count of [1, 2]) {
      const { lanes, lane } = makeMachine(count)
      tryAcquireQualityLock(lanes.heavy, lane(90))
      expect(tryTakeLaneSlot(lanes, lane(1))).toBeDefined()
      expect(tryTakeLaneSlot(lanes, lane(2))).toBeUndefined()
    }
  })

  test('a dead heavy holder counts for nothing', () => {
    const { lanes, lane, dead } = makeMachine()
    tryAcquireQualityLock(lanes.heavy, lane(90))
    dead.add(90)
    expect(readLaneLoad(lanes, lane(1)).limit).toBe(2)
  })

  test('NO DEADLOCK: running and queued lanes leave the heavy lock and its queue alone', async () => {
    const { commonDir, lanes, lane } = makeMachine()
    await start(lanes, lane(1))
    const releaseSecond = await start(lanes, lane(2))
    await takeLaneSlot(lanes, lane(3), {
      print: () => undefined,
      sleep: bounded(() => {
        // A quality run WITHOUT --wait starts while two passes run and one queues: any lane
        // ticket in the heavy queue would refuse it.
        expect(readdirSync(commonDir)).not.toContain(QUALITY_LOCK_DIRNAME)
        releaseSecond()
      }),
    })
    const quality = await acquireQualityLock(lanes.heavy, lane(90), {
      wait: false,
      sleep: neverSleeps,
    })
    expect(quality.kind).toBe('acquired')
    expect(releaseQualityLock(lanes.heavy, lane(90))).toBe(true)
  })
})

describe('the queue', () => {
  test('a pass past the limit waits, says who runs, and starts by itself', async () => {
    const { lanes, lane } = makeMachine()
    const releaseFirst = await start(lanes, lane(1))
    await start(lanes, lane(2))
    const printed: string[] = []
    const release = await takeLaneSlot(lanes, lane(3), {
      print: (line) => void printed.push(line),
      sleep: bounded((poll) => {
        if (poll === 3) releaseFirst()
      }),
    })
    expect(printed).toHaveLength(1) // once per change, not once per poll
    expect(printed[0]).toContain('next in line')
    expect(printed[0]).toContain('pid 1 in /worktree-1')
    expect(printed[0]).toContain('pid 2 in /worktree-2')
    expect(readdirSync(lanes.queue)).toEqual([]) // its ticket is gone
    release()
    expect(readLaneLoad(lanes, lane(4)).running).toBe(1)
  })

  test('the oldest waiter goes first: a later one leaves a free slot to it', async () => {
    const { lanes, lane } = makeMachine(1)
    const releaseRunning = await start(lanes, lane(1))
    const wake = Promise.withResolvers<void>()
    const older = takeLaneSlot(lanes, lane(2), {
      print: () => undefined,
      sleep: () => wake.promise,
    })
    const later = takeLaneSlot(lanes, lane(3), {
      print: () => undefined,
      sleep: bounded(() => releaseRunning(), 3), // free from the first poll on
    })
    await expect(later).rejects.toThrow('still waiting after 3 polls')
    expect(readLaneLoad(lanes, lane(4)).running).toBe(0)
    wake.resolve()
    await older
    expect(readLaneLoad(lanes, lane(4)).holders[0]).toContain('pid 2 in /worktree-2')
  })

  test('a dead waiter ahead is pruned', async () => {
    const { lanes, lane, dead } = makeMachine(1)
    const releaseRunning = await start(lanes, lane(1))
    void takeLaneSlot(lanes, lane(2), {
      print: () => undefined,
      sleep: () => new Promise(() => undefined),
    })
    dead.add(2)
    const lines: string[] = []
    await takeLaneSlot(lanes, lane(3), {
      print: (line) => void lines.push(line),
      sleep: bounded(() => releaseRunning()),
    })
    expect(lines[0]).toContain('next in line')
  })
})

describe('laneSlotWaiting', () => {
  test('names the place, the limit in force and the holders', () => {
    expect(laneSlotWaiting(1, { limit: 1, holders: ['pid 7 in /w'] })).toBe(
      'Waiting for a lane-gate slot (1 at once right now), 1 pass ahead. ' +
        'It starts by itself: do not start another. Running: pid 7 in /w.'
    )
    expect(laneSlotWaiting(3, { limit: 2, holders: [] })).toContain('3 passes ahead')
  })
})
