/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `integrate:lanes` against real throwaway repositories: every decision it
 * takes is a git answer, so only git can prove it.
 *
 * These fixtures pin three rules: a failed git question is a refusal, a
 * `rev-parse --verify --quiet` "no such ref" (exit 1) still reads as absent,
 * and the happy path's per-merge file list is unchanged.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { CommandServiceLive } from '../lib/effect/command-service'
import {
  mergedFiles,
  planMergeGates,
  preflight,
  refExists,
  resolveConflicts,
  runIntegrate,
} from './integrate-lanes'
import type { CommandService } from '../lib/effect/command-service'
import type { MergeLock } from './integrate-lanes'

/**
 * Every test here runs `git`, up to 24 commands, and so does the set-up.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

let root = ''
let repo = ''
let integration = ''
let notARepo = ''
let before = ''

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

/** The program's outcome as a `Result`: a failure is data the test reads, never a throw. */
const go = <A, E>(program: Effect.Effect<A, E, CommandService>) =>
  Effect.runPromise(Effect.result(program).pipe(Effect.provide(CommandServiceLive)))

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'sovrium-integrate-lanes-'))
  repo = join(root, 'primary')
  integration = join(root, 'integration')
  notARepo = join(root, 'not-a-repo')
  mkdirSync(repo)
  mkdirSync(notARepo)
  run(['init', '--quiet', '-b', 'main'], repo)
  commitAll(repo, ['src/a.ts', 'README.md'], 'base: initial')
  // A lane, cut from main, with a source file, a doc and a test.
  run(['branch', 'test/lane', 'main'], repo)
  run(['worktree', 'add', '--quiet', join(root, 'lane'), 'test/lane'], repo)
  commitAll(
    join(root, 'lane'),
    ['src/lane.ts', 'docs/lane.md', 'src/lane.test.ts'],
    'chore: the lane commit'
  )
  // The integration worktree, as `integrate:lanes new` cuts it.
  run(['worktree', 'add', '--quiet', '-b', 'chore/integrate-fixture', integration, 'main'], repo)
  before = run(['rev-parse', 'HEAD'], integration).trim()
  run(['merge', '--quiet', '--no-ff', '--no-edit', 'test/lane'], integration)
  // A second lane, not merged yet, for the preflight and the dry run.
  run(['worktree', 'add', '--quiet', '-b', 'test/next-lane', join(root, 'next-lane'), 'main'], repo)
  commitAll(join(root, 'next-lane'), ['src/next.ts'], 'chore: the next lane commit')
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('a failed git question refuses', () => {
  test('a failed diff after a merge fails, instead of planning Format and Lint out', async () => {
    const result = await go(planMergeGates(integration, '0000000000000000000000000000000000000000'))
    expect(result._tag).toBe('Failure')
    if (result._tag === 'Failure') {
      expect(result.failure._tag).toBe('LaneGitError')
      expect(result.failure.message).toContain('git diff --name-only --diff-filter=d')
      expect(result.failure.message).toMatch(/exited 128: .+/)
    }
  })

  test('outside a repository the whole command refuses with exit 1', async () => {
    const result = await go(
      runIntegrate({ kind: 'merge', branch: 'test/lane', apply: false, wait: false }, notARepo)
    )
    expect(result).toMatchObject({ _tag: 'Success', success: 1 })
  })

  test('a probe outside a repository is a failure, not "absent"', async () => {
    const result = await go(refExists('MERGE_HEAD', notARepo))
    expect(result._tag).toBe('Failure')
  })
})

describe('a missing ref still reads as absent', () => {
  test('no such branch and no MERGE_HEAD are answers, not failures', async () => {
    expect(await go(refExists('refs/heads/no-such-branch', integration))).toMatchObject({
      success: false,
    })
    expect(await go(refExists('no-such-branch^{commit}', integration))).toMatchObject({
      success: false,
    })
    expect(await go(refExists('MERGE_HEAD', integration))).toMatchObject({ success: false })
    expect(await go(refExists('test/next-lane^{commit}', integration))).toMatchObject({
      success: true,
    })
  })

  test('the preflight names a missing branch, and passes an existing one', async () => {
    expect(await go(preflight('no-such-branch', integration, false))).toMatchObject({
      success: 'refusing: no such branch no-such-branch',
    })
    expect(await go(preflight('test/next-lane', integration, false))).toMatchObject({
      _tag: 'Success',
      success: undefined,
    })
  })

  test('a merge in progress reads as present', async () => {
    const conflicted = join(root, 'conflicted')
    run(['worktree', 'add', '--quiet', '-b', 'chore/integrate-conflict', conflicted, 'main'], repo)
    commitAll(conflicted, ['src/lane.ts'], 'chore: a side that conflicts')
    // Not `run`: the merge is MEANT to stop (exit 1). The identity flags are not
    // optional: with no identity configured, Linux git refuses before merging
    // ("unable to auto-detect email address", exit 128) and leaves no MERGE_HEAD.
    const merge = Bun.spawnSync(
      [
        'git',
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        'merge',
        '--no-edit',
        'test/lane',
      ],
      { cwd: conflicted, stdout: 'pipe', stderr: 'pipe' }
    )
    expect({ exitCode: merge.exitCode, stderr: merge.stderr.toString() }).toMatchObject({
      exitCode: 1,
    })
    expect(await go(refExists('MERGE_HEAD', conflicted))).toMatchObject({ success: true })
    expect(await go(preflight('test/next-lane', conflicted, false))).toMatchObject({
      success: 'refusing: a merge is already in progress (finish it, or git merge --abort)',
    })
    run(['merge', '--abort'], conflicted)
  })
})

describe('the happy path is unchanged', () => {
  test('the per-merge file list is exactly what the merge brought', async () => {
    expect(await go(mergedFiles(integration, before))).toMatchObject({
      success: ['docs/lane.md', 'src/lane.test.ts', 'src/lane.ts'],
    })
  })

  test('Format and Lint are planned on those files', async () => {
    const result = await go(planMergeGates(integration, before))
    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success') return
    const byId = new Map(result.success.plan.map((step) => [step.id, step]))
    expect(byId.get('format')?.skipReason).toBeUndefined()
    expect(byId.get('lint')?.skipReason).toBeUndefined()
    expect(byId.get('lint')?.argv).toContain('src/lane.ts')
  })

  test('a dry-run merge of an unmerged lane plans and exits 0', async () => {
    const result = await go(
      runIntegrate(
        { kind: 'merge', branch: 'test/next-lane', apply: false, wait: false },
        integration
      )
    )
    expect(result).toMatchObject({ success: 0 })
  })
})

const head = (): string => run(['rev-parse', 'HEAD'], integration).trim()
const recordRelease = (released: string[]) => (): void => void released.push('released')

describe('merge --apply takes the machine lock, and re-checks once it has it', () => {
  const apply = { kind: 'merge', branch: 'test/next-lane', apply: true, wait: true } as const

  test('a refused lock merges nothing', async () => {
    const at = head()
    const asked: boolean[] = []
    const lock: MergeLock = {
      take: async (wait) => {
        asked.push(wait)
        return 'held by pid 1 in /elsewhere'
      },
    }
    expect(await go(runIntegrate(apply, integration, () => lock))).toMatchObject({ success: 1 })
    expect(asked).toEqual([true])
    expect(head()).toBe(at)
  })

  test('a tree that moved while the merge waited is refused under the lock, and the lock released', async () => {
    const at = head()
    const released: string[] = []
    // While "waiting", someone edits a tracked file in the integration worktree.
    const lock: MergeLock = {
      take: async () => {
        write(integration, 'README.md', 'edited while the merge waited\n')
        return recordRelease(released)
      },
    }
    expect(await go(runIntegrate(apply, integration, () => lock))).toMatchObject({ success: 1 })
    expect(released).toEqual(['released'])
    expect(head()).toBe(at)
    expect(await go(refExists('MERGE_HEAD', integration))).toMatchObject({ success: false })
    run(['checkout', '--', 'README.md'], integration)
  })
})

/** One decision-log entry, as `docs/user-stories/decisions.md` writes them. */
const logEntry = (id: number, body = `Body ${id}.`) => `## DEC-${id}: Title ${id}\n\n${body}\n\n`

/** A dry-run merge of `branch` in `cwd`. */
const dryMerge = (branch: string, cwd: string) =>
  go(runIntegrate({ kind: 'merge', branch, apply: false, wait: false }, cwd))

describe('an append-only log conflict resolves as the union, and nothing else does', () => {
  const LOG = 'docs/user-stories/decisions.md'
  const PREAMBLE = '# Decision Log\n\nAdd new entries at the top (newest first).\n\n---\n\n'
  let logs = ''
  const branchWith = (branch: string, top: string): void => {
    run(['checkout', '--quiet', '-b', branch, 'main'], logs)
    write(logs, LOG, PREAMBLE + top + logEntry(2) + logEntry(1))
    run(['commit', '--quiet', '-am', `docs: ${branch}`], logs)
  }
  const mergeStops = (branch: string): void => {
    const merge = Bun.spawnSync(['git', 'merge', '--no-ff', '--no-edit', branch], {
      cwd: logs,
      stdout: 'pipe',
      stderr: 'pipe',
    })
    expect(merge.exitCode).toBe(1)
  }

  beforeAll(() => {
    logs = join(root, 'logs')
    mkdirSync(logs)
    run(['init', '--quiet', '-b', 'main'], logs)
    run(['config', 'user.name', 't'], logs)
    run(['config', 'user.email', 't@example.com'], logs)
    write(logs, LOG, PREAMBLE + logEntry(2) + logEntry(1))
    run(['add', '.'], logs)
    run(['commit', '--quiet', '-m', 'docs: base'], logs)
    branchWith('test/lane-four', logEntry(4))
    branchWith('test/lane-clash', logEntry(3, 'Another decision under the same id.'))
    // The integration branch already carries a lane that added DEC-3.
    branchWith('chore/integrate-logs', logEntry(3))
  })

  test('the dry run predicts the union and exits 0; a clashing id predicts a stop', async () => {
    expect(await dryMerge('test/lane-four', logs)).toMatchObject({ success: 0 })
    expect(await dryMerge('test/lane-clash', logs)).toMatchObject({ success: 1 })
  })

  test('two lanes each adding an entry: both kept, newest first, the merge concluded', async () => {
    mergeStops('test/lane-four')
    expect(await go(resolveConflicts(logs, 'test/lane-four', [LOG]))).toMatchObject({
      success: 0,
    })
    expect(await go(refExists('MERGE_HEAD', logs))).toMatchObject({ success: false })
    expect(readFileSync(join(logs, LOG), 'utf8')).toBe(
      PREAMBLE + logEntry(4) + logEntry(3) + logEntry(2) + logEntry(1)
    )
    expect(run(['log', '-1', '--format=%s', 'HEAD'], logs).trim()).toStartWith('Merge branch')
  })

  test('two lanes that took the same id stop, the merge left in progress', async () => {
    mergeStops('test/lane-clash')
    expect(await go(resolveConflicts(logs, 'test/lane-clash', [LOG]))).toMatchObject({
      success: 1,
    })
    expect(await go(refExists('MERGE_HEAD', logs))).toMatchObject({ success: true })
    run(['merge', '--abort'], logs)
  })

  test('`gates` finds the last merge and gates it under the lock; without a merge it refuses', async () => {
    const asked: boolean[] = []
    const lock: MergeLock = {
      take: async (wait) => {
        asked.push(wait)
        return 'held by pid 1 in /elsewhere'
      },
    }
    expect(await go(runIntegrate({ kind: 'gates', wait: true }, logs, () => lock))).toMatchObject({
      success: 1,
    })
    expect(asked).toEqual([true])
    run(['checkout', '--quiet', '-b', 'chore/integrate-empty', 'main'], logs)
    expect(await go(runIntegrate({ kind: 'gates', wait: false }, logs, () => lock))).toMatchObject({
      success: 1,
    })
    expect(asked).toEqual([true])
  })
})
