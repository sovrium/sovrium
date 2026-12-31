/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { ROLE_FILE, writeCheckoutRole } from './checkout-role'
import {
  HOLDERLESS_GRACE_MS,
  QUALITY_LOCK_DIRNAME,
  QUALITY_LOCK_LABELS,
  QUALITY_LOCK_TICKET_STALE_MS,
  acquireQualityLock,
  liveQualityLockTickets,
  makeQualityLockTicket,
  parseQualityLockTicket,
  qualityQueueDir,
  describeQualityLockHolder,
  descendantPids,
  holdMachineLock,
  machineLockBrokeStale,
  machineLockRefusal,
  machineLockWaiting,
  parseQualityLockHolder,
  qualityLockBreakDir,
  releaseQualityLock,
  resolveQualityLockDir,
  tryAcquireQualityLock,
} from './quality-lock'
import type { QualityLockDeps } from './quality-lock'

const LOCK = '/repo/.git/sovrium-quality.lock'
const HOLDER = `${LOCK}/holder.json`
const QUEUE = '/repo/.git/sovrium-quality.queue'

/** An in-memory filesystem shared by several fake "processes". */
const makeWorld = () => {
  const dirs = new Map<string, number>() // path -> age in ms
  const files = new Map<string, string>()
  const fileAges = new Map<string, number>() // path -> age in ms; absent = fresh
  const alive = new Set<number>()
  // Rebuilt rather than `.delete()`d: the drizzle lint rule reads any
  // `.delete(` call as an unfiltered table delete.
  const dropFile = (path: string): void => {
    const kept = [...files].filter(([key]) => key !== path)
    files.clear()
    for (const [key, value] of kept) files.set(key, value)
  }
  const process = (pid: number, overrides: Partial<QualityLockDeps> = {}): QualityLockDeps => ({
    mkdir: (path) => {
      if (dirs.has(path)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      dirs.set(path, 0)
    },
    writeFile: (path, data) => {
      files.set(path, data)
      fileAges.set(path, 0)
    },
    readFile: (path) => files.get(path),
    removeDir: (path) => {
      // Rebuilt rather than `.delete()`d: the drizzle lint rule reads any
      // `.delete(` call as an unfiltered table delete.
      const keptDirs = [...dirs].filter(([key]) => key !== path)
      const keptFiles = [...files].filter(([key]) => !key.startsWith(`${path}/`))
      dirs.clear()
      files.clear()
      for (const [key, value] of keptDirs) dirs.set(key, value)
      for (const [key, value] of keptFiles) files.set(key, value)
    },
    ensureDir: (path) => void (dirs.has(path) ? undefined : dirs.set(path, 0)),
    listDir: (path) =>
      [...files.keys()]
        .filter((key) => key.startsWith(`${path}/`))
        .map((key) => key.slice(path.length + 1))
        .filter((name) => !name.includes('/')),
    removeFile: dropFile,
    ageMs: (path) => dirs.get(path) ?? fileAges.get(path),
    isAlive: (candidate) => alive.has(candidate),
    pid,
    worktree: `/worktree-${pid}`,
    now: () => new Date('2026-09-29T12:00:00Z'),
    ...overrides,
  })
  return { dirs, files, fileAges, alive, process }
}

describe('tryAcquireQualityLock', () => {
  test('a free lock is taken and names its holder', () => {
    const world = makeWorld()
    const attempt = tryAcquireQualityLock(LOCK, world.process(100))
    expect(attempt).toEqual({ kind: 'acquired' })
    expect(parseQualityLockHolder(world.files.get(HOLDER))).toEqual({
      pid: 100,
      worktree: '/worktree-100',
      startedAt: '2026-09-29T12:00:00.000Z',
    })
  })

  test('a lock held by a live pid refuses the second caller and names the holder', () => {
    const world = makeWorld()
    world.alive.add(100)
    tryAcquireQualityLock(LOCK, world.process(100))
    const attempt = tryAcquireQualityLock(LOCK, world.process(200))
    expect(attempt.kind).toBe('held')
    expect(attempt.kind === 'held' ? attempt.holder?.pid : undefined).toBe(100)
    // The live holder's file is untouched.
    expect(parseQualityLockHolder(world.files.get(HOLDER))?.pid).toBe(100)
  })

  test('a lock whose holder pid is dead is broken and taken', () => {
    const world = makeWorld()
    tryAcquireQualityLock(LOCK, world.process(100)) // 100 never marked alive
    const attempt = tryAcquireQualityLock(LOCK, world.process(200))
    expect(attempt.kind).toBe('acquired')
    expect(
      attempt.kind === 'acquired' && attempt.brokeStale !== 'holderless'
        ? attempt.brokeStale?.pid
        : undefined
    ).toBe(100)
    expect(parseQualityLockHolder(world.files.get(HOLDER))?.pid).toBe(200)
  })

  test('a YOUNG holderless lock is a winner still writing — held, not broken', () => {
    const world = makeWorld()
    world.dirs.set(LOCK, 5)
    const attempt = tryAcquireQualityLock(LOCK, world.process(200))
    expect(attempt).toEqual({ kind: 'held', holder: undefined })
    expect(world.dirs.has(LOCK)).toBe(true)
  })

  test('an OLD holderless lock is a crash between mkdir and write — broken', () => {
    const world = makeWorld()
    world.dirs.set(LOCK, HOLDERLESS_GRACE_MS + 1)
    const attempt = tryAcquireQualityLock(LOCK, world.process(200))
    expect(attempt).toEqual({ kind: 'acquired', brokeStale: 'holderless' })
  })

  test('a malformed holder file counts as holderless', () => {
    const world = makeWorld()
    world.dirs.set(LOCK, HOLDERLESS_GRACE_MS + 1)
    world.files.set(HOLDER, '{"pid":"not-a-number"}')
    expect(tryAcquireQualityLock(LOCK, world.process(200)).kind).toBe('acquired')
  })

  test('two callers racing to break the same stale lock produce one winner', () => {
    const world = makeWorld()
    tryAcquireQualityLock(LOCK, world.process(100)) // dead holder
    const loser = world.process(300)
    world.alive.add(300)
    // Caller 200 breaks the lock; just before its second mkdir, 300 wins it.
    const racing = world.process(200, {
      removeDir: (path) => {
        loser.removeDir(path)
        tryAcquireQualityLock(LOCK, loser)
      },
    })
    const attempt = tryAcquireQualityLock(LOCK, racing)
    expect(attempt.kind).toBe('held')
    expect(attempt.kind === 'held' ? attempt.holder?.pid : undefined).toBe(300)
  })

  test('a caller that judged a lock stale never removes the lock another breaker took meanwhile', () => {
    // The interleaving: 200 judges the dead holder's lock stale, then
    // (preempted right there) 300 breaks it and takes it; 200 then resumes.
    // Without the re-check under the break mutex, 200 would remove 300's fresh
    // lock and take it too: two holders.
    const world = makeWorld()
    tryAcquireQualityLock(LOCK, world.process(100)) // 100 never marked alive
    const first = world.process(300)
    world.alive.add(300)
    world.alive.add(200)
    const preempted = { done: false }
    const late = world.process(200, {
      isAlive: (pid) => {
        if (!preempted.done) {
          preempted.done = true
          expect(tryAcquireQualityLock(LOCK, first).kind).toBe('acquired')
        }
        return world.alive.has(pid)
      },
    })
    const attempt = tryAcquireQualityLock(LOCK, late)
    expect(attempt.kind).toBe('held')
    expect(attempt.kind === 'held' ? attempt.holder?.pid : undefined).toBe(300)
    expect(parseQualityLockHolder(world.files.get(HOLDER))?.pid).toBe(300)
    expect(world.dirs.has(qualityLockBreakDir(LOCK))).toBe(false)
  })

  test('a stale lock is not broken while another caller holds the break mutex', () => {
    const world = makeWorld()
    tryAcquireQualityLock(LOCK, world.process(100)) // dead holder
    world.dirs.set(qualityLockBreakDir(LOCK), 5)
    const attempt = tryAcquireQualityLock(LOCK, world.process(200))
    expect(attempt.kind).toBe('held')
    expect(parseQualityLockHolder(world.files.get(HOLDER))?.pid).toBe(100)
  })

  test('a break mutex abandoned by a crashed breaker is cleared once old', () => {
    const world = makeWorld()
    tryAcquireQualityLock(LOCK, world.process(100)) // dead holder
    world.dirs.set(qualityLockBreakDir(LOCK), HOLDERLESS_GRACE_MS + 1)
    const attempt = tryAcquireQualityLock(LOCK, world.process(200))
    expect(attempt.kind).toBe('acquired')
    expect(parseQualityLockHolder(world.files.get(HOLDER))?.pid).toBe(200)
    expect(world.dirs.has(qualityLockBreakDir(LOCK))).toBe(false)
  })

  test('an mkdir error other than EEXIST is not mistaken for a held lock', () => {
    const world = makeWorld()
    const deps = world.process(100, {
      mkdir: () => {
        throw Object.assign(new Error('denied'), { code: 'EACCES' })
      },
    })
    expect(() => tryAcquireQualityLock(LOCK, deps)).toThrow('denied')
  })
})

describe('releaseQualityLock', () => {
  test('removes the lock this process holds', () => {
    const world = makeWorld()
    const deps = world.process(100)
    tryAcquireQualityLock(LOCK, deps)
    expect(releaseQualityLock(LOCK, deps)).toBe(true)
    expect(world.dirs.has(LOCK)).toBe(false)
  })

  test("never removes another process's lock", () => {
    const world = makeWorld()
    world.alive.add(100)
    tryAcquireQualityLock(LOCK, world.process(100))
    expect(releaseQualityLock(LOCK, world.process(200))).toBe(false)
    expect(world.dirs.has(LOCK)).toBe(true)
  })

  test('is idempotent', () => {
    const world = makeWorld()
    const deps = world.process(100)
    tryAcquireQualityLock(LOCK, deps)
    releaseQualityLock(LOCK, deps)
    expect(releaseQualityLock(LOCK, deps)).toBe(false)
  })
})

describe('acquireQualityLock', () => {
  test('without wait, returns the first refusal and never sleeps', async () => {
    const world = makeWorld()
    world.alive.add(100)
    tryAcquireQualityLock(LOCK, world.process(100))
    const sleeps: number[] = []
    const attempt = await acquireQualityLock(LOCK, world.process(200), {
      wait: false,
      sleep: async (ms) => void sleeps.push(ms),
    })
    expect(attempt.kind).toBe('held')
    expect(sleeps).toEqual([])
  })

  test('with wait, polls until the holder releases, then acquires', async () => {
    const world = makeWorld()
    const holder = world.process(100)
    world.alive.add(100)
    tryAcquireQualityLock(LOCK, holder)
    const sleeps: number[] = []
    const waited: (number | undefined)[] = []
    const attempt = await acquireQualityLock(LOCK, world.process(200), {
      wait: true,
      pollMs: 7,
      onWaiting: (h) => void waited.push(h?.pid),
      sleep: async (ms) => {
        sleeps.push(ms)
        if (sleeps.length === 2) releaseQualityLock(LOCK, holder)
      },
    })
    expect(attempt).toEqual({ kind: 'acquired' })
    expect(sleeps).toEqual([7, 7])
    expect(waited).toEqual([100, 100])
  })
})

describe('resolveQualityLockDir', () => {
  test('a relative common dir (primary checkout) resolves against the cwd', () => {
    expect(resolveQualityLockDir('.git\n', '/repo')).toBe(`/repo/.git/${QUALITY_LOCK_DIRNAME}`)
  })

  test('an absolute common dir (linked worktree) is used as-is', () => {
    expect(resolveQualityLockDir('/repo/.git', '/elsewhere/worktree')).toBe(
      `/repo/.git/${QUALITY_LOCK_DIRNAME}`
    )
  })

  test('no answer from git means no lock directory', () => {
    expect(resolveQualityLockDir(undefined, '/repo')).toBeUndefined()
    expect(resolveQualityLockDir('  ', '/repo')).toBeUndefined()
  })
})

describe('descendantPids', () => {
  test('walks children and grandchildren, never the root, never twice', () => {
    const tree: Record<number, readonly number[]> = { 1: [2, 3], 2: [4], 3: [4, 5], 4: [1] }
    expect(descendantPids(1, (pid) => tree[pid] ?? [])).toEqual([2, 3, 4, 5])
  })

  test('a childless root has no descendants', () => {
    expect(descendantPids(1, () => [])).toEqual([])
  })
})

describe('describeQualityLockHolder', () => {
  test('names pid, worktree and start time', () => {
    expect(
      describeQualityLockHolder({ pid: 7, worktree: '/w', startedAt: '2026-09-29T00:00:00Z' })
    ).toBe('pid 7 in /w, started 2026-09-29T00:00:00Z')
  })

  test('says so when no holder file is readable yet', () => {
    expect(describeQualityLockHolder(undefined)).toContain('not yet written')
  })
})

describe('one lock shared by every heavy gate', () => {
  test('the holder file names which gate holds it', () => {
    const world = makeWorld()
    tryAcquireQualityLock(LOCK, world.process(100, { command: 'bun test:e2e:domain tables' }))
    expect(parseQualityLockHolder(world.files.get(HOLDER))).toEqual({
      pid: 100,
      worktree: '/worktree-100',
      startedAt: '2026-09-29T12:00:00.000Z',
      command: 'bun test:e2e:domain tables',
    })
  })

  test('a quality run refuses an E2E sweep, and the sweep can say why', () => {
    const world = makeWorld()
    world.alive.add(100)
    tryAcquireQualityLock(LOCK, world.process(100, { command: 'bun run quality' }))
    const attempt = tryAcquireQualityLock(
      LOCK,
      world.process(200, { command: 'bun test:e2e:domain tables' })
    )
    expect(attempt.kind).toBe('held')
    const holder = attempt.kind === 'held' ? attempt.holder : undefined
    expect(describeQualityLockHolder(holder)).toBe(
      'pid 100 in /worktree-100, started 2026-09-29T12:00:00.000Z (bun run quality)'
    )
  })

  test('an E2E sweep refuses a quality run in the other direction', () => {
    const world = makeWorld()
    world.alive.add(100)
    tryAcquireQualityLock(LOCK, world.process(100, { command: 'bun test:e2e:domain tables' }))
    expect(
      tryAcquireQualityLock(LOCK, world.process(200, { command: 'bun run quality' })).kind
    ).toBe('held')
  })

  test('a holder written by an older branch, with no command, still parses and still excludes', () => {
    const world = makeWorld()
    world.alive.add(100)
    tryAcquireQualityLock(LOCK, world.process(100))
    expect(parseQualityLockHolder(world.files.get(HOLDER))).not.toHaveProperty('command')
    expect(tryAcquireQualityLock(LOCK, world.process(200, { command: 'x' })).kind).toBe('held')
  })

  test('a non-string or empty command is dropped rather than rejecting the holder', () => {
    const base = { pid: 7, worktree: '/w', startedAt: 't' }
    expect(parseQualityLockHolder(JSON.stringify({ ...base, command: 42 }))).toEqual(base)
    expect(parseQualityLockHolder(JSON.stringify({ ...base, command: '' }))).toEqual(base)
  })

  test('a dead E2E holder is broken by a quality run like any other', () => {
    const world = makeWorld()
    tryAcquireQualityLock(LOCK, world.process(100, { command: 'bun test:e2e:domain tables' }))
    const attempt = tryAcquireQualityLock(LOCK, world.process(200, { command: 'bun run quality' }))
    expect(attempt.kind).toBe('acquired')
    expect(attempt.kind === 'acquired' ? attempt.brokeStale : undefined).toMatchObject({
      pid: 100,
      command: 'bun test:e2e:domain tables',
    })
  })

  test('quality prints the same sentences for both gates, plus its place in the queue', () => {
    const holder = { pid: 1, worktree: '/w', startedAt: 't' }
    expect(machineLockRefusal(QUALITY_LOCK_LABELS, holder, LOCK)).toBe(
      'Another quality run holds the machine-wide lock: pid 1 in /w, started t. ' +
        'Nothing was run. Re-run with --wait to queue behind it; if that process is not a ' +
        `quality run, remove ${LOCK} by hand.`
    )
    expect(machineLockWaiting(QUALITY_LOCK_LABELS, holder)).toBe(
      'Waiting for the quality lock, held by pid 1 in /w, started t — next in line, retrying in 30 s.'
    )
    expect(machineLockWaiting(QUALITY_LOCK_LABELS, holder, 2, 30_000)).toBe(
      'Waiting for the quality lock, held by pid 1 in /w, started t — 2 waiters ahead, retrying in 30 s.'
    )
    expect(machineLockBrokeStale(QUALITY_LOCK_LABELS, 'holderless')).toBe(
      'Broke a stale quality lock left by a run that crashed before naming itself.'
    )
    expect(machineLockBrokeStale(QUALITY_LOCK_LABELS, holder)).toBe(
      'Broke a stale quality lock left by dead pid 1 in /w, started t.'
    )
  })
})

/**
 * A sleep that FAILS after `limit` polls. The fakes resolve at once, so a
 * waiter that can never acquire would otherwise spin the microtask queue and
 * starve the test runner's own timeout.
 */
const bounded = (
  body: (ms: number) => void | Promise<void> = () => undefined,
  limit = 20
): ((ms: number) => Promise<void>) => {
  const calls = { n: 0 }
  return async (ms) => {
    calls.n += 1
    if (calls.n > limit) throw new Error(`still waiting after ${limit} polls`)
    await body(ms)
  }
}

/** The ticket path a waiter of `pid` arriving at `ms` writes. */
const ticketPath = (ms: number, pid: number): string =>
  `${QUEUE}/${makeQualityLockTicket(new Date(ms), pid).name}`

const T0 = Date.parse('2026-09-29T12:00:00Z')

describe('--wait is a queue, oldest waiter first', () => {
  test('ticket names sort in arrival order and round-trip their pid', () => {
    const early = makeQualityLockTicket(new Date(T0), 99_999)
    const late = makeQualityLockTicket(new Date(T0 + 1), 7)
    expect([late.name, early.name].sort()).toEqual([early.name, late.name])
    expect(parseQualityLockTicket(early.name)).toEqual(early)
    expect(parseQualityLockTicket('holder.json')).toBeUndefined()
    expect(parseQualityLockTicket('12-34.ticket')).toBeUndefined()
  })

  test('the queue sits BESIDE the lock directory, never inside it', () => {
    expect(qualityQueueDir(LOCK)).toBe(QUEUE)
  })

  test('an older waiter takes the lock before a newer one that polls first', async () => {
    const world = makeWorld()
    const holder = world.process(100)
    const older = world.process(200, { now: () => new Date(T0) })
    world.alive.add(100).add(200).add(300)
    tryAcquireQualityLock(LOCK, holder)
    // The older waiter is queued (its process is between polls).
    world.files.set(ticketPath(T0, 200), '{}')
    const order: string[] = []
    const newer = await acquireQualityLock(
      LOCK,
      world.process(300, { now: () => new Date(T0 + 60_000) }),
      {
        wait: true,
        pollMs: 7,
        sleep: bounded(() => {
          order.push(`newer polls (lock ${world.dirs.has(LOCK) ? 'held' : 'free'})`)
          switch (order.length) {
            case 1:
              releaseQualityLock(LOCK, holder) // the holder finishes
              break
            case 2:
              // The newer waiter polled a FREE lock and left it alone; the older
              // one now wakes, is head, and takes it.
              expect(tryAcquireQualityLock(LOCK, older).kind).toBe('acquired')
              older.removeFile(ticketPath(T0, 200)) // the winner leaves the queue
              order.push('older acquires')
              break
            case 4:
              releaseQualityLock(LOCK, older)
              order.push('older releases')
              break
          }
        }),
      }
    )
    expect(newer).toEqual({ kind: 'acquired' })
    expect(order).toEqual([
      'newer polls (lock held)',
      'newer polls (lock free)',
      'older acquires',
      'newer polls (lock held)',
      'older releases',
    ])
  })

  test('the waiter that acquires removes its own ticket', async () => {
    const world = makeWorld()
    const attempt = await acquireQualityLock(LOCK, world.process(200), {
      wait: true,
      sleep: bounded(),
    })
    expect(attempt).toEqual({ kind: 'acquired' })
    expect(world.files.has(ticketPath(T0, 200))).toBe(false)
  })

  test('a dead waiter ahead is pruned, and the next one becomes head', async () => {
    const world = makeWorld()
    world.files.set(ticketPath(T0 - 5000, 150), '{}') // pid 150 never alive
    const sleeps: number[] = []
    const attempt = await acquireQualityLock(LOCK, world.process(200), {
      wait: true,
      sleep: bounded((ms) => void sleeps.push(ms)),
    })
    expect(attempt).toEqual({ kind: 'acquired' })
    expect(sleeps).toEqual([])
    expect(world.files.has(ticketPath(T0 - 5000, 150))).toBe(false)
  })

  test('a ticket not refreshed for the stale window is pruned even when its pid is alive (pid reuse)', () => {
    const world = makeWorld()
    world.alive.add(150).add(160)
    world.files.set(ticketPath(T0 - 1, 150), '{}')
    world.fileAges.set(ticketPath(T0 - 1, 150), QUALITY_LOCK_TICKET_STALE_MS + 1)
    world.files.set(ticketPath(T0, 160), '{}')
    const live = liveQualityLockTickets(QUEUE, world.process(200))
    expect(live.map((t) => t.pid)).toEqual([160])
    expect(world.files.has(ticketPath(T0 - 1, 150))).toBe(false)
  })

  test('a waiter never prunes its OWN ticket, and restores it under the same name', async () => {
    const world = makeWorld()
    world.alive.add(100).add(150)
    tryAcquireQualityLock(LOCK, world.process(100))
    world.files.set(ticketPath(T0 - 1, 150), '{}') // a live waiter ahead
    const own = ticketPath(T0, 200)
    const seen: boolean[] = []
    await acquireQualityLock(LOCK, world.process(200), {
      wait: true,
      sleep: bounded(() => {
        seen.push(world.files.has(own))
        if (seen.length === 1) {
          world.fileAges.set(own, QUALITY_LOCK_TICKET_STALE_MS + 1)
          expect(liveQualityLockTickets(QUEUE, world.process(200)).map((t) => t.pid)).toEqual([
            150, 200,
          ])
          // Pruned by a peer while this machine slept.
          const kept = [...world.files].filter(([key]) => key !== own)
          world.files.clear()
          for (const [key, value] of kept) world.files.set(key, value)
        } else if (seen.length === 2) {
          world.alive.clear() // the holder and the waiter ahead both end
        }
      }),
    })
    expect(seen).toEqual([true, true])
  })

  test('a caller without --wait refuses a FREE lock while waiters are queued', async () => {
    const world = makeWorld()
    world.alive.add(150)
    world.files.set(ticketPath(T0, 150), '{}')
    const attempt = await acquireQualityLock(LOCK, world.process(200), {
      wait: false,
      sleep: bounded(),
    })
    expect(attempt).toEqual({ kind: 'held', holder: undefined, queued: 1 })
    expect(world.dirs.has(LOCK)).toBe(false)
    expect(machineLockRefusal(QUALITY_LOCK_LABELS, undefined, LOCK, 1)).toContain(
      '1 --wait run is queued for it'
    )
  })

  test('the head polls faster than a waiter with others ahead, and reports its place', async () => {
    const world = makeWorld()
    world.alive.add(100).add(150).add(200)
    tryAcquireQualityLock(LOCK, world.process(100))
    world.files.set(ticketPath(T0 - 1, 150), '{}')
    const polls: string[] = []
    await acquireQualityLock(LOCK, world.process(200), {
      wait: true,
      pollMs: 30,
      headPollMs: 5,
      onWaiting: (_holder, ahead, retryMs) => void polls.push(`${ahead}@${retryMs}`),
      sleep: bounded(() => {
        if (polls.length === 1) world.alive.delete(150) // the waiter ahead is gone
        if (polls.length === 2) world.alive.delete(100) // the holder is gone
      }),
    })
    expect(polls).toEqual(['1@30', '0@5'])
  })

  test('onTicket hands back a remover for the exit hook', async () => {
    const world = makeWorld()
    world.alive.add(100)
    tryAcquireQualityLock(LOCK, world.process(100))
    const removers: (() => void)[] = []
    await acquireQualityLock(LOCK, world.process(200), {
      wait: true,
      onTicket: (remove) => void removers.push(remove),
      sleep: bounded(() => {
        expect(world.files.has(ticketPath(T0, 200))).toBe(true)
        removers[0]?.()
        expect(world.files.has(ticketPath(T0, 200))).toBe(false)
        world.alive.clear()
      }),
    })
    expect(removers).toHaveLength(1)
  })
})

describe('a clone declared contributor', () => {
  test('takes no machine lock, even while another run holds it', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-lock-role-')))
    try {
      execFileSync('git', ['init', '-q', root])
      const lock = join(root, '.git', QUALITY_LOCK_DIRNAME)
      mkdirSync(lock)
      const holder = { pid: process.pid, worktree: root, startedAt: new Date().toISOString() }
      writeFileSync(join(lock, 'holder.json'), JSON.stringify(holder))
      writeCheckoutRole(join(root, '.git', ROLE_FILE), 'contributor')
      // Held and without `--wait`, an undeclared clone would exit 1 here.
      const release = await holdMachineLock({ wait: false, cwd: root, labels: QUALITY_LOCK_LABELS })
      release()
      expect(existsSync(join(lock, 'holder.json'))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)
})
