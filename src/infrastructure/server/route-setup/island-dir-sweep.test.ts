/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { islandDirName, isProcessAlive, sweepStaleIslandDirs } from './island-dir-sweep'

/**
 * Every test runs against a real temporary directory rather than a mocked
 * filesystem: the behaviour under test IS the deletion, and a mocked `rm` would
 * assert only that we called it. Liveness is the one injected seam — it is the
 * part that cannot be staged, since a test cannot conjure a dead pid on demand.
 */
/** Every parent directory the tests create, removed once they finish. */
const parentDirs: string[] = []
afterAll(() => Promise.all(parentDirs.map((dir) => rm(dir, { recursive: true, force: true }))))

async function makeParentDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-sweep-test-'))
  parentDirs.push(dir)
  return dir
}

/** Creates a populated island build directory for `pid`. */
async function seedIslandDir(parentDir: string, pid: number): Promise<string> {
  const dir = join(parentDir, islandDirName(pid))
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'island-client-abc12345.js'), 'export const a = 1')
  return dir
}

const nothingIsAlive = (): boolean => false
const everythingIsAlive = (): boolean => true

describe('island-dir-sweep - islandDirName', () => {
  describe('Given the builder and the sweeper must agree on a name', () => {
    test('When a directory is named for a dead pid Then the sweep recognises it', async () => {
      // The invariant that makes the sweep correct at all: a name the builder
      // produces must be one the sweeper matches. If these ever drift, the
      // sweep silently collects nothing.
      const parentDir = await makeParentDir()
      await seedIslandDir(parentDir, 424_242)

      const removed = await sweepStaleIslandDirs({
        parentDir,
        selfPid: 1,
        isAlive: nothingIsAlive,
      })

      expect(removed).toEqual([islandDirName(424_242)])
    })
  })
})

describe('island-dir-sweep - isProcessAlive', () => {
  describe('Given a probe against real processes', () => {
    test('When the pid is our own Then it reports alive', () => {
      expect(isProcessAlive(process.pid)).toBe(true)
    })

    test('When the pid cannot exist Then it reports dead', () => {
      // Above every platform's pid ceiling, so the kernel answers ESRCH.
      expect(isProcessAlive(999_999)).toBe(false)
    })

    test('When the pid is a process we may not signal Then it reports alive', () => {
      // pid 1 (launchd / init) is owned by root, so an unprivileged probe gets
      // EPERM rather than ESRCH. Only ESRCH proves absence, so this must read as
      // alive — a running server whose bundle is not ours to delete. Running as
      // root instead makes the call simply succeed, which is also alive.
      expect(isProcessAlive(1)).toBe(true)
    })
  })
})

describe('island-dir-sweep - sweepStaleIslandDirs', () => {
  describe('Given directories belonging to other processes', () => {
    test('When their pids are dead Then the directories are removed', async () => {
      const parentDir = await makeParentDir()
      await seedIslandDir(parentDir, 111)
      await seedIslandDir(parentDir, 222)

      const removed = await sweepStaleIslandDirs({
        parentDir,
        selfPid: 999,
        isAlive: nothingIsAlive,
      })

      expect([...removed].sort()).toEqual([islandDirName(111), islandDirName(222)].sort())
      expect(await readdir(parentDir)).toEqual([])
    })

    test('When their pids are alive Then the directories are left alone', async () => {
      const parentDir = await makeParentDir()
      await seedIslandDir(parentDir, 111)

      const removed = await sweepStaleIslandDirs({
        parentDir,
        selfPid: 999,
        isAlive: everythingIsAlive,
      })

      expect(removed).toEqual([])
      expect(await readdir(parentDir)).toEqual([islandDirName(111)])
    })
  })

  describe('Given the sweeping process own directory', () => {
    test('When its own pid is reported dead Then it still refuses to remove it', async () => {
      // Belt and braces: deleting our own bundle mid-serve is the exact failure
      // the per-process scheme exists to prevent, so it must not depend on the
      // liveness probe being right about us.
      const parentDir = await makeParentDir()
      await seedIslandDir(parentDir, 777)

      const removed = await sweepStaleIslandDirs({
        parentDir,
        selfPid: 777,
        isAlive: nothingIsAlive,
      })

      expect(removed).toEqual([])
      expect(await readdir(parentDir)).toEqual([islandDirName(777)])
    })
  })

  describe('Given unrelated entries in the same parent directory', () => {
    test('When sweeping Then only island directories are considered', async () => {
      const parentDir = await makeParentDir()
      await mkdir(join(parentDir, 'some-other-tool'), { recursive: true })
      await writeFile(join(parentDir, 'sovrium-islands-notapid'), 'decoy')
      await seedIslandDir(parentDir, 111)

      const removed = await sweepStaleIslandDirs({
        parentDir,
        selfPid: 999,
        isAlive: nothingIsAlive,
      })

      expect(removed).toEqual([islandDirName(111)])
      expect([...(await readdir(parentDir))].sort()).toEqual(
        ['some-other-tool', 'sovrium-islands-notapid'].sort()
      )
    })
  })

  describe('Given the legacy shared directory from the pre-per-pid scheme', () => {
    test('When it has gone quiet Then it is reclaimed', async () => {
      const parentDir = await makeParentDir()
      const legacy = join(parentDir, 'sovrium-islands')
      await mkdir(legacy, { recursive: true })
      const stale = new Date(Date.now() - 10 * 60 * 60 * 1000)
      await writeFile(join(legacy, 'island-client-abc12345.js'), 'export const a = 1')
      await utimes(join(legacy, 'island-client-abc12345.js'), stale, stale)

      const removed = await sweepStaleIslandDirs({
        parentDir,
        selfPid: 999,
        isAlive: nothingIsAlive,
      })

      expect(removed).toEqual(['sovrium-islands'])
    })

    test('When a server on an older build is still writing to it Then it survives', async () => {
      // Dated by the newest entry, not the directory mtime: a rebuild overwrites
      // the same filenames in place, so the directory itself looks untouched
      // even while it is being rewritten on every request.
      const parentDir = await makeParentDir()
      const legacy = join(parentDir, 'sovrium-islands')
      await mkdir(legacy, { recursive: true })
      await writeFile(join(legacy, 'island-client-abc12345.js'), 'export const a = 1')

      const removed = await sweepStaleIslandDirs({
        parentDir,
        selfPid: 999,
        isAlive: nothingIsAlive,
      })

      expect(removed).toEqual([])
      expect(await readdir(parentDir)).toEqual(['sovrium-islands'])
    })
  })

  describe('Given more leftovers than one sweep should take on', () => {
    test('When the cap is reached Then removals stop there', async () => {
      const parentDir = await makeParentDir()
      await Promise.all([101, 102, 103, 104, 105].map((pid) => seedIslandDir(parentDir, pid)))

      const removed = await sweepStaleIslandDirs({
        parentDir,
        selfPid: 999,
        isAlive: nothingIsAlive,
        maxRemovals: 3,
      })

      expect(removed).toHaveLength(3)
      // The remainder is collected by the next process to start.
      expect(await readdir(parentDir)).toHaveLength(2)
    })
  })

  describe('Given a parent directory that cannot be read', () => {
    test('When sweeping Then it resolves empty rather than throwing', async () => {
      // A cleanup step that can break boot is worse than the leak it fixes.
      const removed = await sweepStaleIslandDirs({
        parentDir: join(tmpdir(), 'sovrium-definitely-not-here-9e3f1a'),
        selfPid: 999,
        isAlive: nothingIsAlive,
      })

      expect(removed).toEqual([])
    })
  })
})
