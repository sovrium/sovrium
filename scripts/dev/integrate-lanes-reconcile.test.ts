/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `integrate:lanes reconcile`: the refusals are git answers, so they run on a
 * real throwaway repository; the regeneration itself is the release job's
 * (`ci-progress-commit.ts`, tested beside it), so here a recording runner
 * proves the verb runs ALL of its list, the docs payload included, and
 * commits what it staged in one commit.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { CommandServiceLive } from '../lib/effect/command-service'
import { REGENERATE, type Io } from '../progress/ci-progress-commit'
import { parseIntegrateArgs } from './integrate-lanes'
import { RECONCILE_MESSAGE, reconcile } from './integrate-lanes-reconcile'

/**
 * The set-up and most tests here run several `git` commands each.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

let repo = ''

const git = (args: readonly string[]): void => {
  const result = Bun.spawnSync(
    ['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    { cwd: repo, stdout: 'pipe', stderr: 'pipe' }
  )
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`)
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'sovrium-integrate-reconcile-'))
  git(['init', '-q', '-b', 'main'])
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  git(['add', 'a.txt'])
  git(['commit', '-q', '-m', 'init'])
})

afterAll(() => rmSync(repo, { recursive: true, force: true }))

/** A runner that answers every command with exit 0, and `staged` for the staged-file question. */
const recording = (staged: string) => {
  const calls: string[] = []
  const io: Io = {
    cwd: repo,
    log: () => undefined,
    run: async (argv) => {
      calls.push(argv.join(' '))
      return { code: 0, stdout: argv.includes('--cached') ? staged : '', stderr: '' }
    },
  }
  return { io, calls }
}

const reconcileWith = (io: Io, dryRun = false) =>
  Effect.runPromise(reconcile(repo, dryRun, io).pipe(Effect.provide(CommandServiceLive)))

describe('parseIntegrateArgs reconcile', () => {
  test('takes --dry-run and nothing else', () => {
    expect(parseIntegrateArgs(['reconcile'])).toEqual({ kind: 'reconcile', dryRun: false })
    expect(parseIntegrateArgs(['reconcile', '--dry-run'])).toEqual({
      kind: 'reconcile',
      dryRun: true,
    })
    expect(typeof parseIntegrateArgs(['reconcile', '--wait'])).toBe('string')
  })
})

describe('reconcile', () => {
  test('refuses off a chore/integrate-* branch and runs nothing', async () => {
    const { io, calls } = recording('')
    expect(await reconcileWith(io)).toBe(1)
    expect(calls).toEqual([])
  })

  test('runs the story rewrite AND the payload builds, then commits once', async () => {
    git(['checkout', '-q', '-b', 'chore/integrate-x'])
    const { io, calls } = recording('docs/user-stories/a.md\n')
    expect(await reconcileWith(io)).toBe(0)
    for (const argv of REGENERATE) expect(calls).toContain(argv.join(' '))
    expect(calls).toContain('bun run build:docs')
    expect(calls).toContain('bun run scripts/drift/check-generated-assets-drift.ts')
    expect(calls.filter((call) => call.startsWith('git commit'))).toEqual([
      `git commit -m ${RECONCILE_MESSAGE}`,
    ])
  })

  test('commits nothing when nothing changed', async () => {
    const { io, calls } = recording('')
    expect(await reconcileWith(io)).toBe(0)
    expect(calls.some((call) => call.startsWith('git commit'))).toBe(false)
  })

  test('refuses on uncommitted tracked changes', async () => {
    writeFileSync(join(repo, 'a.txt'), 'changed\n')
    const { io, calls } = recording('x\n')
    expect(await reconcileWith(io)).toBe(1)
    expect(calls).toEqual([])
    git(['checkout', '--', 'a.txt'])
  })
})
