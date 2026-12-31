/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `readLaneChange` against real throwaway repositories: what a lane's gate
 * measures is git's answer, so only git can prove it.
 *
 * These fixtures pin the three ways a run could measure files that are not the
 * lane's own: the base moving ahead after the cut (the base is read through
 * the merge base), the gate run in a checkout that IS the base (refused), and
 * a git question that fails (refused, never an empty answer).
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { CommandServiceLive } from './effect/command-service'
import {
  describeLaneChange,
  diffAgainst,
  formattableFiles,
  isLaneChangeRefusal,
  readLaneChange,
} from './lane-gates'
import type { CommandService } from './effect/command-service'
import type { LaneChange } from './lane-gates'

/**
 * Every test here runs `git`, up to 11 commands, and so does the set-up.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

let root = ''
let repo = ''
let lane = ''

const run = (args: readonly string[], cwd: string): string => {
  const result = Bun.spawnSync(
    ['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    { cwd, stdout: 'pipe', stderr: 'pipe' }
  )
  if (result.exitCode !== 0)
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString()}`)
  return result.stdout.toString()
}

const write = (dir: string, file: string, text: string): void => {
  mkdirSync(dirname(join(dir, file)), { recursive: true })
  writeFileSync(join(dir, file), text)
}

const commitAll = (dir: string, files: readonly string[], message: string): void => {
  for (const file of files) write(dir, file, `${message}\n`)
  run(['add', '--', ...files], dir)
  run(['commit', '--quiet', '-m', message], dir)
}

const measure = (cwd: string, base: string | undefined) =>
  Effect.runPromise(readLaneChange(cwd, base).pipe(Effect.provide(CommandServiceLive)))

const asChange = (result: Awaited<ReturnType<typeof measure>>): LaneChange => {
  if (isLaneChangeRefusal(result)) throw new Error(`refused: ${result.refusal}`)
  return result
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'sovrium-lane-gates-'))
  repo = join(root, 'primary')
  lane = join(root, 'lane')
  mkdirSync(repo)
  run(['init', '--quiet', '-b', 'main'], repo)
  commitAll(repo, ['src/a.ts', 'docs/user-stories/old.md'], 'base: initial')
  // The lane is cut from main, in its own worktree, as `bun run worktree new` does.
  run(['worktree', 'add', '--quiet', '-b', 'test/lane', lane, 'main'], repo)
  commitAll(lane, ['src/lane-own.test.ts'], 'test: the lane commit')
  // main moves ahead after the cut, with files the lane never touched.
  commitAll(
    repo,
    [
      'docs/user-stories/one.md',
      'docs/user-stories/two.md',
      'docs/user-stories/three.md',
      'docs/user-stories/old.md',
    ],
    'docs: main moves ahead'
  )
  // The lane's uncommitted work: an unstaged edit, a staged edit, an untracked file.
  write(lane, 'src/a.ts', 'edited, unstaged\n')
  write(lane, 'src/staged.ts', 'staged\n')
  run(['add', 'src/staged.ts'], lane)
  write(lane, 'scripts/untracked.ts', 'untracked\n')
  // A peer's uncommitted file in the primary checkout, which sits on main.
  write(repo, 'docs/user-stories/peer-draft.md', 'a peer, mid-edit\n')
  write(repo, 'docs/user-stories/one.md', 'a peer, mid-edit\n')
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('readLaneChange', () => {
  test('selects exactly the branch own change after the base moved ahead', async () => {
    const change = asChange(await measure(lane, 'main'))
    expect(change.files).toEqual([
      'scripts/untracked.ts',
      'src/a.ts',
      'src/lane-own.test.ts',
      'src/staged.ts',
    ])
    expect(change.committed).toEqual(['src/lane-own.test.ts'])
    expect(change.uncommitted).toEqual(['src/a.ts', 'src/staged.ts'])
    expect(change.untracked).toEqual(['scripts/untracked.ts'])
    expect(change.subjects).toEqual(['test: the lane commit'])
    expect(change.commits).toEqual([
      { subject: 'test: the lane commit', files: ['src/lane-own.test.ts'] },
    ])
    expect(change.files.some((file) => file.startsWith('docs/'))).toBe(false)
  })

  test('the merge base is the cut point, not the moved base tip', async () => {
    const change = asChange(await measure(lane, 'main'))
    expect(change.mergeBase).toBe(run(['merge-base', 'test/lane', 'main'], repo).trim())
    expect(change.mergeBase).not.toBe(run(['rev-parse', 'main'], repo).trim())
  })

  test('the detected base (no --base) measures the same change', async () => {
    const change = asChange(await measure(lane, undefined))
    expect(change.base).toBe('main')
    expect(change.committed).toEqual(['src/lane-own.test.ts'])
  })

  test('refuses in a checkout that IS the base, instead of measuring a peer uncommitted files', async () => {
    const result = await measure(repo, 'main')
    expect(isLaneChangeRefusal(result)).toBe(true)
    if (isLaneChangeRefusal(result)) expect(result.refusal).toContain('HEAD is main itself')
  })

  test('a failed git question refuses, never reads as an empty change', async () => {
    const result = await measure(lane, 'no-such-branch')
    expect(isLaneChangeRefusal(result)).toBe(true)
    if (isLaneChangeRefusal(result)) expect(result.refusal).toContain('could not be measured')
  })

  test('describeLaneChange names every file and where it came from', async () => {
    const [head, ...listed] = describeLaneChange(asChange(await measure(lane, 'main')))
    expect(head).toContain('4 file(s) against main')
    expect(head).toContain('1 in 1 commit(s) of this branch, 2 uncommitted, 1 untracked')
    expect(listed).toEqual([
      '  scripts/untracked.ts',
      '  src/a.ts',
      '  src/lane-own.test.ts',
      '  src/staged.ts',
    ])
  })
})

/** The program's outcome as a `Result`: a failure is data the test reads, never a throw. */
const outcome = <A, E>(program: Effect.Effect<A, E, CommandService>) =>
  Effect.runPromise(Effect.result(program).pipe(Effect.provide(CommandServiceLive)))

describe('diffAgainst', () => {
  test('a failed diff is a LaneGitError, never an empty diff read as "no export moved"', async () => {
    const result = await outcome(
      diffAgainst(lane, '0000000000000000000000000000000000000000', ['src/a.ts'])
    )
    expect(result._tag).toBe('Failure')
    if (result._tag === 'Failure') {
      expect(result.failure._tag).toBe('LaneGitError')
      expect(result.failure.message).toMatch(/git diff .* exited 128: .+/)
    }
  })

  test('a real diff against the merge base comes back whole', async () => {
    const mergeBase = run(['merge-base', 'test/lane', 'main'], repo).trim()
    const result = await outcome(diffAgainst(lane, mergeBase, ['src/a.ts']))
    expect(result._tag).toBe('Success')
    if (result._tag === 'Success') expect(result.success).toContain('+edited, unstaged')
  })
})

describe('formattableFiles', () => {
  // Measured on Bun 1.4.5: `--list-files` exits 0 for every one of these and
  // lists only the files the formatter covers; exit 2 is a real failure.
  let fixture = ''
  beforeAll(() => {
    fixture = join(root, 'fmt')
    mkdirSync(fixture)
    run(['init', '--quiet', '-b', 'main'], fixture)
    write(fixture, 'ugly.ts', 'const   a=1\n')
    write(fixture, 'ok.ts', 'export const b = 1\n')
    write(fixture, 'broken.ts', 'const = (\n')
    write(fixture, 'run.sh', 'echo hi\n')
  })

  test('an unformatted or unparseable file is listed, a file with no parser or none at all is not', async () => {
    const files = ['ugly.ts', 'ok.ts', 'broken.ts', 'run.sh', 'missing.ts']
    const result = await outcome(formattableFiles(fixture, files))
    expect(result._tag).toBe('Success')
    if (result._tag === 'Success')
      expect([...result.success].sort()).toEqual(['broken.ts', 'ok.ts', 'ugly.ts'])
  })

  test('a broken invocation (exit 2) is a LaneFormatError, never an empty list', async () => {
    const result = await outcome(formattableFiles(fixture, ['--no-such-flag', 'ugly.ts']))
    expect(result._tag).toBe('Failure')
    if (result._tag === 'Failure') {
      expect(result.failure._tag).toBe('LaneFormatError')
      expect(result.failure.message).toMatch(/bun fmt --list-files exited 2: .+/)
    }
  })

  test('a listing that cannot start is a LaneFormatError too', async () => {
    const result = await outcome(formattableFiles(join(root, 'no-such-dir'), ['ugly.ts']))
    expect(result._tag).toBe('Failure')
    if (result._tag === 'Failure') expect(result.failure._tag).toBe('LaneFormatError')
  })
})
