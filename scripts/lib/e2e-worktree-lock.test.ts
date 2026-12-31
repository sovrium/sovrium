/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  E2E_WORKTREE_LOCK_DIRNAME,
  liveGitDirFs,
  needsWorktreeLock,
  takeWorktreeE2eLock,
  takeWorktreeE2eLockAt,
  worktreeGitDir,
} from './e2e-worktree-lock'
import { liveQualityLockDeps, type QualityLockDeps } from './quality-lock'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-e2e-lock-test-'))
  dirs.push(dir)
  return dir
}

/** A process as the lock sees it: its own pid and which pids are alive. */
const asProcess = (pid: number, alive: ReadonlySet<number>): QualityLockDeps => ({
  ...liveQualityLockDeps('/worktree', `bun test:e2e -- specs/a.spec.ts (pid ${pid})`),
  pid,
  isAlive: (candidate) => alive.has(candidate),
})

describe('takeWorktreeE2eLock', () => {
  test('HELD: a live holder refuses the second run at once, naming its pid and command', () => {
    const lock = join(scratch(), E2E_WORKTREE_LOCK_DIRNAME)
    const alive = new Set([101, 202])
    expect(takeWorktreeE2eLock(lock, asProcess(101, alive)).kind).toBe('acquired')
    const second = takeWorktreeE2eLock(lock, asProcess(202, alive))
    expect(second.kind).toBe('held')
    if (second.kind !== 'held') return
    expect(second.message).toContain('pid 101')
    expect(second.message).toContain('bun test:e2e -- specs/a.spec.ts (pid 101)')
  })

  test('STALE: a holder whose pid is dead is broken and taken, and the run says so', () => {
    const lock = join(scratch(), E2E_WORKTREE_LOCK_DIRNAME)
    expect(takeWorktreeE2eLock(lock, asProcess(101, new Set([101]))).kind).toBe('acquired')
    // 101 died without releasing (SIGKILL): 202 takes it.
    const next = takeWorktreeE2eLock(lock, asProcess(202, new Set([202])))
    expect(next.kind).toBe('acquired')
    if (next.kind !== 'acquired') return
    expect(next.notice).toContain('broke a stale worktree E2E lock (pid 101')
  })

  test('RELEASED: the holder frees it for the next run; another pid cannot release it', () => {
    const lock = join(scratch(), E2E_WORKTREE_LOCK_DIRNAME)
    const alive = new Set([101, 202])
    const first = takeWorktreeE2eLock(lock, asProcess(101, alive))
    if (first.kind !== 'acquired') throw new Error('first run must take the lock')
    const intruder = takeWorktreeE2eLock(lock, asProcess(202, alive))
    expect(intruder.kind).toBe('held')
    expect(first.release()).toBe(true)
    expect(first.release()).toBe(false)
    const second = takeWorktreeE2eLock(lock, asProcess(202, alive))
    expect(second.kind).toBe('acquired')
    if (second.kind === 'acquired') expect(second.notice).toBeUndefined()
  })
})

describe('takeWorktreeE2eLockAt', () => {
  test('the quality run and a single-file run exclude each other in one worktree', () => {
    const root = scratch()
    mkdirSync(join(root, '.git'))
    const quality = takeWorktreeE2eLockAt(root, 'bun run quality (its Smart E2E step)')
    expect(quality?.kind).toBe('acquired')
    const single = takeWorktreeE2eLockAt(root, 'bun test:e2e -- specs/a.spec.ts')
    expect(single?.kind).toBe('held')
    if (single?.kind === 'held') expect(single.message).toContain('its Smart E2E step')
    if (quality?.kind === 'acquired') expect(quality.release()).toBe(true)
    const after = takeWorktreeE2eLockAt(root, 'bun test:e2e -- specs/a.spec.ts')
    expect(after?.kind).toBe('acquired')
    if (after?.kind === 'acquired') after.release()
  })

  test('no git directory, nothing to lock against', () => {
    expect(takeWorktreeE2eLockAt(scratch(), 'bun run quality')).toBeUndefined()
  })
})

describe('worktreeGitDir', () => {
  test('the primary checkout holds it in its own .git directory', () => {
    const root = scratch()
    mkdirSync(join(root, '.git'))
    expect(worktreeGitDir(root, liveGitDirFs)).toBe(join(root, '.git'))
  })

  test('a linked worktree holds it in ITS git directory, never the common one', () => {
    const root = scratch()
    writeFileSync(join(root, '.git'), 'gitdir: /repo/.git/worktrees/lane-a\n')
    expect(worktreeGitDir(root, liveGitDirFs)).toBe('/repo/.git/worktrees/lane-a')
  })

  test('no git directory, no lock', () => {
    expect(worktreeGitDir(scratch(), liveGitDirFs)).toBeUndefined()
  })
})

describe('needsWorktreeLock', () => {
  test('every run that boots something takes it; --list and --help do not', () => {
    expect(needsWorktreeLock(['bun', 'pw', 'test', 'specs/a.spec.ts', '--grep', 'X'])).toBe(true)
    expect(needsWorktreeLock(['bun', 'pw', 'test', '--ui'])).toBe(true)
    expect(needsWorktreeLock(['bun', 'pw', 'test', '--list'])).toBe(false)
    expect(needsWorktreeLock(['bun', 'pw', 'test', '--help'])).toBe(false)
  })
})
