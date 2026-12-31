/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type Io, type Runner, regenerateAndStage } from './ci-progress-commit'

/**
 * Every test here builds a repository, a remote and a clone: up to 15 `git` commands.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(60_000)

/**
 * Real `git` against a real bare origin; the `bun` commands (the generators,
 * the drift assertion, the install) are simulated, because what is under test
 * is what gets staged and what is refused — not `check-progress.ts`.
 */
let scratch = ''

const sh = (cwd: string, ...argv: string[]): string => {
  const result = Bun.spawnSync(argv, { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(`${argv.join(' ')}: ${result.stderr.toString()}`)
  return result.stdout.toString().trim()
}

interface Fake {
  /** Text the "progress" generator writes into SPEC-PROGRESS.md. */
  progress?: string
  /** A tracked file outside COMMIT_PATHS the generator also dirties. */
  strayFile?: string
  /** Exit code of the drift assertion. */
  drift?: number
  readonly calls: string[]
}

const runnerFor =
  (fake: Fake): Runner =>
  async (argv, { cwd }) => {
    if (argv[0] === 'git') {
      const result = Bun.spawnSync([...argv], { cwd, stdout: 'pipe', stderr: 'pipe' })
      return {
        code: result.exitCode ?? 1,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
      }
    }
    const command = argv.join(' ')
    fake.calls.push(command)
    if (command === 'bun run progress --no-error --update-stories' && fake.progress !== undefined) {
      writeFileSync(join(cwd, 'SPEC-PROGRESS.md'), fake.progress)
      if (fake.strayFile !== undefined) writeFileSync(join(cwd, fake.strayFile), 'dirty')
    }
    if (command.endsWith('check-generated-assets-drift.ts')) {
      return { code: fake.drift ?? 0, stdout: '', stderr: '' }
    }
    return { code: 0, stdout: '', stderr: '' }
  }

const io = (cwd: string, fake: Fake, lines: string[] = []): Io => ({
  cwd,
  run: runnerFor(fake),
  log: (line) => lines.push(line),
})

/** A bare origin with one commit on main, and a fresh clone of it. */
const setup = (): { readonly origin: string; readonly clone: (name: string) => string } => {
  const origin = join(scratch, 'origin.git')
  const seed = join(scratch, 'seed')
  mkdirSync(seed)
  sh(scratch, 'git', 'init', '--quiet', '--bare', '--initial-branch=main', origin)
  sh(seed, 'git', 'init', '--quiet', '--initial-branch=main')
  sh(seed, 'git', 'config', 'user.email', 'dev@example.test')
  sh(seed, 'git', 'config', 'user.name', 'Dev')
  writeFileSync(join(seed, 'SPEC-PROGRESS.md'), 'progress v0\n')
  writeFileSync(join(seed, 'app.ts'), 'export {}\n')
  sh(seed, 'git', 'add', '.')
  sh(seed, 'git', 'commit', '--quiet', '-m', 'feat: seed')
  sh(seed, 'git', 'remote', 'add', 'origin', origin)
  sh(seed, 'git', 'push', '--quiet', 'origin', 'main')
  return {
    origin,
    clone: (name) => {
      const dir = join(scratch, name)
      sh(scratch, 'git', 'clone', '--quiet', '--depth=1', `file://${origin}`, dir)
      return dir
    },
  }
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'sovrium-ci-progress-commit-'))
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

describe('regenerateAndStage — the spec progress of the release commit', () => {
  test('stages the regenerated files after the generators and a green drift assertion', async () => {
    const { clone } = setup()
    const ws = clone('stage')
    const fake: Fake = { progress: 'progress v1\n', calls: [] }
    const files = await regenerateAndStage(io(ws, fake))

    expect(files).toEqual(['SPEC-PROGRESS.md'])
    expect(sh(ws, 'git', 'diff', '--cached', '--name-only')).toBe('SPEC-PROGRESS.md')
    expect(sh(ws, 'git', 'show', ':SPEC-PROGRESS.md')).toBe('progress v1')
    expect(fake.calls).toEqual([
      'bun run progress --no-error --update-stories',
      'bun run build:docs',
      'bun run build:css-assets',
      'bun run scripts/drift/check-generated-assets-drift.ts',
    ])
  })

  test('nothing changed: stages nothing and asserts no drift on nothing', async () => {
    const { clone } = setup()
    const ws = clone('stage')
    const fake: Fake = { calls: [] }
    expect(await regenerateAndStage(io(ws, fake))).toEqual([])
    expect(fake.calls).not.toContain('bun run scripts/drift/check-generated-assets-drift.ts')
  })

  test('refuses a red drift assertion', async () => {
    const { clone } = setup()
    const ws = clone('stage')
    const fake: Fake = { progress: 'progress v1\n', drift: 1, calls: [] }
    await expect(regenerateAndStage(io(ws, fake))).rejects.toThrow('stale generated assets')
  })

  test('refuses a tracked file left modified outside the commit paths', async () => {
    const { clone } = setup()
    const ws = clone('stage')
    const fake: Fake = { progress: 'progress v1\n', strayFile: 'app.ts', calls: [] }
    await expect(regenerateAndStage(io(ws, fake))).rejects.toThrow('unstaged')
  })
})
