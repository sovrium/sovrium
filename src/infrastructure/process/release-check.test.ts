/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { advisoriesCovering } from '@/domain/kernel/identity/release-status'
import { keepReleaseCheck, readKeptReleaseCheck } from './kept-release-check'
import {
  makeReleaseCheckMemory,
  recallKeptRelease,
  releaseChecksRun,
  runReleaseCheck,
  type ReleaseCheckSeams,
} from './release-check'
import type { ReleaseStatus } from '@/domain/kernel/identity/release-status'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 8, 9, 30)

const UPDATE: ReleaseStatus = { level: 'update-available', current: '0.48.2', latest: '0.49.0' }
const SECURITY: ReleaseStatus = {
  level: 'security-update',
  current: '0.48.2',
  latest: '0.49.0',
  advisories: [
    {
      id: 'GHSA-r7q2-4m8x-9vfc',
      severity: 'high',
      summary: 'Session cookie accepted after sign-out',
      url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-r7q2-4m8x-9vfc',
      fixedIn: '0.49.0',
    },
  ],
}
const UP_TO_DATE: ReleaseStatus = { level: 'up-to-date', current: '0.48.2', latest: '0.48.2' }
const UNKNOWN: ReleaseStatus = {
  level: 'unknown',
  current: '0.48.2',
  cause: { kind: 'latest-unread', failure: { kind: 'network' } },
}

/** A server start: a memory of its own, and one check when this server checks at all. */
const start = async (current: string, given: ReleaseCheckSeams) => {
  const memory = makeReleaseCheckMemory()
  if (releaseChecksRun(given)) await runReleaseCheck(memory, current, given)
  return memory
}

describe('the release check, one server start at a time', () => {
  const state = { dir: '', written: [] as string[], reads: 0 }

  beforeEach(async () => {
    state.dir = await mkdtemp(join(tmpdir(), 'sovrium-update-notice-'))
    state.written = []
    state.reads = 0
  })
  afterEach(async () => {
    await rm(state.dir, { recursive: true, force: true })
  })

  const checkFile = () => join(state.dir, '.sovrium', 'last-update-check')

  /** Seams for a released binary with the check on by default, reading `status`. */
  const seams = (status: ReleaseStatus, overrides: Partial<ReleaseCheckSeams> = {}) => ({
    env: {},
    checkFile,
    now: () => NOW,
    write: (text: string) => void state.written.push(text),
    installMethod: 'binary' as const,
    isDevBuild: () => false,
    readStatus: async () => {
      state.reads += 1
      return status
    },
    ...overrides,
  })

  test('an update prints the notice, closed by the upgrade command, and keeps the result', async () => {
    await start('0.48.2', seams(UPDATE))
    expect(state.written.join('')).toContain(
      'Update available: Sovrium v0.49.0 (you run v0.48.2).\nTo upgrade: sovrium update'
    )
    const kept = JSON.parse(await readFile(checkFile(), 'utf8'))
    expect(kept).toEqual({ checkedAt: NOW, current: '0.48.2', status: UPDATE, foundAt: NOW })
    expect(await readdir(dirname(checkFile()))).toEqual(['last-update-check'])
  })

  test('up to date and unknown print nothing, but both count', async () => {
    for (const status of [UP_TO_DATE, UNKNOWN]) {
      await rm(checkFile(), { force: true })
      await start('0.48.2', seams(status))
      await start('0.48.2', seams(status, { now: () => NOW + 60_000 }))
    }
    expect(state.written).toEqual([])
    expect(state.reads).toBe(2)
  })

  test('a failed read still counts toward the day', async () => {
    const failing = seams(UPDATE, {
      readStatus: async () => {
        state.reads += 1
        throw new Error('socket hang up')
      },
    })
    await start('0.48.2', failing)
    await start('0.48.2', failing)
    expect(state.reads).toBe(1)
    expect(state.written).toEqual([])
  })

  test('within the day, a kept security notice is repeated without a read', async () => {
    await start('0.48.2', seams(SECURITY))
    state.written = []
    await start('0.48.2', seams(SECURITY, { now: () => NOW + DAY - 1 }))
    expect(state.reads).toBe(1)
    expect(state.written.join('')).toContain(
      '  GHSA-r7q2-4m8x-9vfc (high): Session cookie accepted after sign-out — fixed in v0.49.0'
    )
  })

  test('after the day, or on another version, it asks again', async () => {
    await start('0.48.2', seams(UPDATE))
    await start('0.48.2', seams(UPDATE, { now: () => NOW + DAY }))
    await start('0.49.0', seams(UP_TO_DATE, { now: () => NOW + DAY + 1 }))
    expect(state.reads).toBe(3)
  })

  test('a kept bare time, as earlier releases wrote it, still counts', async () => {
    await start('0.48.2', seams(UPDATE, { now: () => NOW - DAY }))
    await writeFile(checkFile(), String(NOW - 1000))
    state.reads = 0
    await start('0.48.2', seams(UPDATE))
    expect(state.reads).toBe(0)
  })

  test('the switch, the build and the install method decide whether it asks at all', async () => {
    await start('0.48.2', seams(UPDATE, { env: { SOVRIUM_UPDATE_CHECK: 'off' } }))
    await start('0.48.2', seams(UPDATE, { isDevBuild: () => true }))
    await start('0.48.2', seams(UPDATE, { installMethod: 'desktop' }))
    await start(
      '0.48.2',
      seams(UPDATE, { env: { SOVRIUM_DISABLE_NETWORK: '1', SOVRIUM_UPDATE_CHECK: 'on' } })
    )
    expect(state.reads).toBe(0)
    await start(
      '0.48.2',
      seams(UPDATE, { isDevBuild: () => true, env: { SOVRIUM_UPDATE_CHECK: 'on' } })
    )
    expect(state.reads).toBe(1)
  })

  test('a kept time in the future does not hold the check off', async () => {
    await start('0.48.2', seams(UPDATE))
    await writeFile(checkFile(), JSON.stringify({ checkedAt: NOW + 365 * DAY, current: '0.48.2' }))
    state.reads = 0
    await start('0.48.2', seams(UPDATE))
    expect(state.reads).toBe(1)
  })

  test('a damaged, oversized or foreign kept file reads as no kept check', async () => {
    await start('0.48.2', seams(UPDATE))
    const damaged = [
      '{"checkedAt":',
      '"yesterday"',
      JSON.stringify({ checkedAt: -1 }),
      JSON.stringify({ checkedAt: NOW - 1000, pad: 'x'.repeat(1024 * 1024) }),
    ]
    for (const text of damaged) {
      await writeFile(checkFile(), text)
      state.reads = 0
      await start('0.48.2', seams(UPDATE))
      expect(state.reads).toBe(1)
    }
  })

  test.skipIf(process.platform === 'win32')(
    'a named pipe in the place of the kept file does not hold a start',
    async () => {
      await mkdir(dirname(checkFile()), { recursive: true })
      execFileSync('mkfifo', [checkFile()])
      const memory = makeReleaseCheckMemory()
      expect(await recallKeptRelease(memory, '0.48.2', seams(UPDATE))).toBeUndefined()

      // The next check replaces it with a file of its own.
      await runReleaseCheck(memory, '0.48.2', seams(UPDATE))
      expect((await lstat(checkFile())).isFile()).toBe(true)
    }
  )

  test('a directory in the place of the kept file costs the memory, and leaves nothing behind', async () => {
    await mkdir(checkFile(), { recursive: true })
    const memory = await start('0.48.2', seams(UPDATE))
    expect(memory.finding?.status).toEqual(UPDATE)
    expect(await readdir(dirname(checkFile()))).toEqual(['last-update-check'])
  })

  test('a link is never written through: not at the kept file, not where it is written aside', async () => {
    const victim = join(state.dir, 'victim')
    await writeFile(victim, 'untouched')
    await mkdir(dirname(checkFile()), { recursive: true })
    await symlink(victim, checkFile())
    await symlink(victim, `${checkFile()}.${process.pid}`)
    await start('0.48.2', seams(UPDATE))
    expect(await readFile(victim, 'utf8')).toBe('untouched')
    expect((await lstat(checkFile())).isFile()).toBe(true)
  })

  test('the largest finding a release host can cause is read back', async () => {
    // Four bytes a character, twelve once in an address: nothing kept is longer.
    const wide = '\u{1f512}'.repeat(500)
    const listed = Array.from({ length: 150 }, () => ({
      ghsa_id: wide,
      severity: wide,
      summary: wide,
      state: 'published',
      vulnerabilities: [
        {
          package: { name: 'sovrium' },
          vulnerable_version_range: '<= 1.0.0',
          patched_versions: '',
        },
      ],
    }))
    const advisories = advisoriesCovering(listed, '0.48.2')
    const finding = { status: { ...SECURITY, advisories } as ReleaseStatus, checkedAt: NOW }
    await keepReleaseCheck(checkFile(), { lastCheckAt: NOW, current: '0.48.2', finding })
    expect((await readKeptReleaseCheck(checkFile(), NOW))?.finding).toEqual(finding)
  })

  test('a kept notice is repeated printable, whatever the file holds', async () => {
    await start('0.48.2', seams(SECURITY))
    const kept = JSON.parse(await readFile(checkFile(), 'utf8'))
    kept.status.advisories[0].summary = 'Cookie\u001b[2J accepted'
    await writeFile(checkFile(), JSON.stringify(kept))
    state.written = []
    await start('0.48.2', seams(SECURITY, { now: () => NOW + 1000 }))
    expect(state.reads).toBe(1)
    expect(state.written.join('')).toContain('Cookie\\x1b[2J accepted')
    expect(state.written.join('')).not.toContain('\u001b')
  })

  test('a Docker install is told to pull the image', async () => {
    await start('0.48.2', seams(UPDATE, { installMethod: 'docker' }))
    expect(state.written.join('')).toContain(
      'To upgrade: docker pull ghcr.io/sovrium/sovrium:latest'
    )
  })

  test('a start inside the day holds what the last check found, all four levels, dated from it', async () => {
    const unread: ReleaseStatus = { ...UPDATE, advisoriesUnread: { kind: 'http', status: 502 } }
    for (const status of [UP_TO_DATE, UPDATE, unread, SECURITY, UNKNOWN]) {
      await rm(checkFile(), { force: true })
      state.reads = 0
      await start('0.48.2', seams(status))
      const restarted = await start('0.48.2', seams(status, { now: () => NOW + 60_000 }))
      expect(restarted.finding).toEqual({ checkedAt: NOW, status })
      expect(state.reads).toBe(1)
    }
  })

  test('a kept time with no result, or a result for another version, is held as nothing', async () => {
    await start('0.48.2', seams(UPDATE))
    const kept = [
      { checkedAt: NOW - 1000, current: '0.48.2' },
      { checkedAt: NOW - 1000, status: { ...UPDATE, current: '0.47.0' } },
    ]
    state.reads = 0
    for (const file of kept) {
      await writeFile(checkFile(), JSON.stringify(file))
      expect((await start('0.48.2', seams(UPDATE))).finding).toBeUndefined()
    }
    expect(state.reads).toBe(0)
  })

  /** What a server that has just started on the kept file knows, before any check. */
  const recalled = async (current: string, now: number) => {
    const memory = makeReleaseCheckMemory()
    await recallKeptRelease(memory, current, { checkFile, now: () => now })
    return memory
  }

  test('a start on a kept alert prints it once, whatever its own check comes to', async () => {
    for (const status of [UNKNOWN, SECURITY]) {
      await rm(checkFile(), { force: true })
      await start('0.48.2', seams(SECURITY))
      state.written = []
      await start('0.48.2', seams(status, { now: () => NOW + 2 * DAY }))
      expect(state.written).toHaveLength(1)
      expect(state.written[0]).toContain('GHSA-r7q2-4m8x-9vfc')
    }
  })

  test('a failed check leaves the alert in the file, and the day counts from the failure', async () => {
    await start('0.48.2', seams(SECURITY))
    const failed = await start('0.48.2', seams(UNKNOWN, { now: () => NOW + DAY }))
    const standing = { status: SECURITY, checkedAt: NOW, checkFailedAt: NOW + DAY }
    expect(failed.finding).toEqual(standing)
    const restarted = await start('0.48.2', seams(UNKNOWN, { now: () => NOW + 2 * DAY - 1 }))
    expect(restarted.finding).toEqual(standing)
    expect(state.reads).toBe(2)
  })

  test('a server stopped in the middle of a check still knows its alert', async () => {
    await start('0.48.2', seams(SECURITY))
    const asking = Promise.withResolvers<void>()
    // Never answers: the server is stopped while it waits.
    void start(
      '0.48.2',
      seams(UNKNOWN, {
        now: () => NOW + DAY,
        readStatus: () => {
          asking.resolve()
          return new Promise(() => undefined)
        },
      })
    )
    await asking.promise
    const next = await start('0.48.2', seams(UNKNOWN, { now: () => NOW + DAY + 1000 }))
    // A check cut short gave no answer, so it counts as a failed one.
    expect(next.finding).toEqual({ status: SECURITY, checkedAt: NOW, checkFailedAt: NOW + DAY })
    expect(state.reads).toBe(1)
  })

  test('a check that throws is a failed one, and takes the good news with it', async () => {
    await start('0.48.2', seams(UP_TO_DATE))
    await start(
      '0.48.2',
      seams(UP_TO_DATE, {
        now: () => NOW + DAY,
        readStatus: () => Promise.reject(new Error('socket hang up')),
      })
    )
    const { finding } = await recalled('0.48.2', NOW + DAY + 1000)
    expect(finding?.status.level).toBe('unknown')
  })

  test('another engine version drops the finding, from the file and from the next one', async () => {
    await start('0.48.2', seams(SECURITY))
    expect((await recalled('0.49.0', NOW + 1000)).finding).toBeUndefined()
    const failing: ReleaseStatus = { ...UNKNOWN, current: '0.49.0' }
    state.written = []
    const upgraded = await start('0.49.0', seams(failing, { now: () => NOW + 1000 }))
    expect(upgraded.finding).toEqual({ status: failing, checkedAt: NOW + 1000 })
    expect(state.written).toEqual([])
    expect(await readFile(checkFile(), 'utf8')).not.toContain('GHSA-')
  })

  test('a start knows a kept alert before any check, however old, and good news within the day', async () => {
    await start('0.48.2', seams(SECURITY))
    state.written = []
    const memory = await recalled('0.48.2', NOW + 9 * DAY)
    expect(memory.finding).toEqual({ status: SECURITY, checkedAt: NOW })
    expect(memory.askedAt).toBeUndefined()
    expect(state.written).toEqual([])

    await start('0.48.2', seams(UP_TO_DATE, { now: () => NOW + 9 * DAY }))
    expect((await recalled('0.48.2', NOW + 10 * DAY - 1)).finding?.status).toEqual(UP_TO_DATE)
    expect((await recalled('0.48.2', NOW + 10 * DAY)).finding).toBeUndefined()
  })

  test('the shapes kept by earlier releases still read', async () => {
    await mkdir(dirname(checkFile()), { recursive: true })
    await writeFile(
      checkFile(),
      JSON.stringify({ checkedAt: NOW, current: '0.48.2', status: SECURITY })
    )
    expect((await recalled('0.48.2', NOW + 2 * DAY)).finding).toEqual({
      status: SECURITY,
      checkedAt: NOW,
    })
    await writeFile(checkFile(), String(NOW))
    expect((await recalled('0.48.2', NOW + 1000)).finding).toBeUndefined()
  })

  test('a last check dated in the future is asked again, and costs no alert', async () => {
    await start('0.48.2', seams(SECURITY))
    const kept = JSON.parse(await readFile(checkFile(), 'utf8'))
    await writeFile(checkFile(), JSON.stringify({ ...kept, checkedAt: NOW + 365 * DAY }))
    const next = await start('0.48.2', seams(UNKNOWN, { now: () => NOW + 1000 }))
    expect(state.reads).toBe(2)
    expect(next.finding).toEqual({ status: SECURITY, checkedAt: NOW, checkFailedAt: NOW + 1000 })
  })

  test('a file older than the server’s own last check never replaces what it knows', async () => {
    await start('0.48.2', seams(UPDATE))
    const memory = makeReleaseCheckMemory()
    memory.askedAt = NOW + DAY
    memory.finding = { status: SECURITY, checkedAt: NOW + DAY }
    await recallKeptRelease(memory, '0.48.2', { checkFile, now: () => NOW + 2 * DAY })
    expect(memory.finding).toEqual({ status: SECURITY, checkedAt: NOW + DAY })
  })
})

/** One running server with no home to write to, whose clock and answer a test moves. */
const running = (first: ReleaseStatus) => {
  const world = { now: NOW, status: first, reads: 0, written: [] as string[] }
  const memory = makeReleaseCheckMemory()
  const seams: ReleaseCheckSeams = {
    env: {},
    checkFile: () => {
      throw new Error('this user has no home')
    },
    now: () => world.now,
    write: (text) => void world.written.push(text),
    installMethod: 'binary',
    isDevBuild: () => false,
    readStatus: async () => {
      world.reads += 1
      return world.status
    },
  }
  return { world, memory, tick: () => runReleaseCheck(memory, '0.48.2', seams) }
}

describe('the release check, while one server runs', () => {
  const HOUR = 60 * 60 * 1000

  test('hourly ticks ask once a day, never earlier than 24 hours after the last', async () => {
    const server = running(UP_TO_DATE)
    await server.tick()
    // The hourly minute falls 7 minutes after the start; each tick wakes a little early.
    const ticks = Array.from({ length: 72 }, (_, hour) => NOW + hour * HOUR + 7 * 60_000 - 5)
    const asked: number[] = [NOW]
    for (const tick of ticks) {
      const before = server.world.reads
      server.world.now = tick
      await server.tick()
      if (server.world.reads > before) asked.push(tick)
    }
    const gaps = asked.slice(1).map((time, index) => time - asked[index]!)
    expect(gaps.length).toBeGreaterThanOrEqual(2)
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(DAY)
      expect(gap).toBeLessThanOrEqual(DAY + HOUR)
    }
  })

  test('a home that cannot be written costs the memory across restarts, never the status', async () => {
    const server = running(SECURITY)
    await server.tick()
    expect(server.memory.finding).toEqual({ checkedAt: NOW, status: SECURITY })
    await server.tick()
    expect(server.world.reads).toBe(1)
  })

  test('the notice is printed again only when its text changes', async () => {
    const server = running(UPDATE)
    const nextDay = async (status: ReleaseStatus) => {
      server.world.now += DAY
      server.world.status = status
      await server.tick()
      return server.world.written.length
    }
    await server.tick()
    expect(server.world.written).toHaveLength(1)
    expect(await nextDay(UPDATE)).toBe(1)
    expect(await nextDay(UNKNOWN)).toBe(1)
    expect(await nextDay(UPDATE)).toBe(1)
    expect(await nextDay(SECURITY)).toBe(2)
    expect(await nextDay(UNKNOWN)).toBe(2)
    expect(server.memory.finding).toMatchObject({ status: SECURITY, checkFailedAt: NOW + 5 * DAY })
    expect(await nextDay(SECURITY)).toBe(2)
    expect(server.world.reads).toBe(7)
  })

  test('a server that takes over the memory asks nothing and repeats no notice', async () => {
    const before = running(UPDATE)
    await before.tick()
    const after = running(UPDATE)
    Object.assign(after.memory, before.memory)
    await after.tick()
    expect(after.world.reads).toBe(0)
    expect(after.world.written).toEqual([])
    expect(after.memory.finding).toEqual({ checkedAt: NOW, status: UPDATE })
  })

  test('two callers share one check', async () => {
    const server = running(UPDATE)
    await Promise.all([server.tick(), server.tick()])
    expect(server.world.reads).toBe(1)
  })
})
