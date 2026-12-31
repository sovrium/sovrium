/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { parseArgs, runStages, selectStages, spawnExec, stageLine } from './preflight'
import {
  ANALYSES_PATH,
  CODEQL_TIMEOUT_MS,
  REPOSITORY_URL,
  STAGES,
  codeqlStage,
  hasAnalysisFor,
  regressionStage,
  treeStage,
  workflowStep,
} from './preflight-stages'
import type { ExecOptions, ExecResult, Stage, StageContext } from './preflight-stages'

const WORKFLOW = readFileSync(join(import.meta.dir, '../../.github/workflows/ci.yml'), 'utf8')
const SHA = 'a'.repeat(40)

interface Call {
  readonly argv: readonly string[]
  readonly options?: ExecOptions
}

/** A fake context: `answer` maps a joined command line to its result. */
const fakeContext = (
  answer: (line: string, calls: readonly Call[]) => Partial<ExecResult> = () => ({})
) => {
  const calls: Call[] = []
  const logs: string[] = []
  const clock = { now: 0 }
  const ctx: StageContext = {
    exec: async (argv, options) => {
      calls.push({ argv, ...(options === undefined ? {} : { options }) })
      return { code: 0, output: '', ...answer(argv.join(' '), calls) }
    },
    log: (line) => logs.push(line),
    sleep: async (ms) => {
      clock.now += ms
    },
    now: () => clock.now,
    env: {},
    workflow: () => WORKFLOW,
  }
  return { ctx, calls, logs }
}

const ids = (stages: readonly Stage[]): readonly string[] => stages.map((stage) => stage.id)

describe('the stage list', () => {
  test('runs in cut order, with no npm build', () => {
    expect(ids(STAGES)).toEqual([
      'analyze-commits',
      'tree',
      'workflow-lint',
      'snapshot-baselines',
      'progress',
      'quality',
      'configs',
      'migrations',
      'codeql',
      'cost-criteria',
      'perf-counts',
      'regression',
    ])
  })

  test('the performance counts stage runs both engines, the default shapes then the fan-out', async () => {
    const { ctx, calls } = fakeContext()
    await STAGES.find((stage) => stage.id === 'perf-counts')?.run(ctx)
    expect(calls.map((call) => call.argv.join(' '))).toEqual([
      'bun run perf:check --counts --dialects sqlite,postgres --wait',
      'bun run perf:check --counts --shape automation-fanout --dialects sqlite,postgres --wait --out perf-results/automation-fanout',
    ])
  })

  test('the command stages run the exact commands', async () => {
    const { ctx, calls } = fakeContext()
    for (const id of [
      'analyze-commits',
      'workflow-lint',
      'snapshot-baselines',
      'progress',
      'quality',
    ]) {
      await STAGES.find((stage) => stage.id === id)?.run(ctx)
    }
    expect(calls.map((call) => call.argv.join(' '))).toEqual([
      'bun run scripts/release/analyze-commits.ts --dry-run',
      'bun run scripts/quality/check-workflow-lint.ts',
      'bun run scripts/drift/check-snapshot-baselines-present.ts',
      'bun run progress --strict',
      'bun run quality --skip-e2e --wait',
    ])
  })
})

describe('the CI steps the pre-flight reuses', () => {
  test('every step it names exists in ci.yml', () => {
    for (const name of [
      'Validate the template and console configs',
      'Migration drift (postgres and sqlite)',
    ]) {
      expect(workflowStep(WORKFLOW, name).run.length).toBeGreaterThan(0)
    }
  })

  test('runs the migration guard with CI’s env, through bash', async () => {
    const { ctx, calls } = fakeContext()
    const outcome = await STAGES.find((stage) => stage.id === 'migrations')?.run(ctx)
    expect(outcome?.ok).toBe(true)
    expect(calls[0]?.argv.slice(0, 4)).toEqual(['bash', '-eo', 'pipefail', '-c'])
    expect(calls[0]?.argv[4]).toContain('bun run db:generate:sqlite')
    expect(calls[0]?.options?.env?.['DATABASE_URL']).toStartWith('postgresql://placeholder')
  })

  test('a missing step or a runner expression throws instead of guessing', () => {
    expect(() => workflowStep(WORKFLOW, 'No such step')).toThrow('no step named')
    const yaml =
      'jobs:\n  a:\n    steps:\n      - name: S\n        env:\n          T: ${{ secrets.X }}\n        run: echo\n'
    expect(() => workflowStep(yaml, 'S')).toThrow('runner expression')
  })
})

describe('tree stage', () => {
  test('refuses when origin/main is ahead of HEAD', async () => {
    const { ctx } = fakeContext((line) =>
      line.startsWith('git rev-list') ? { output: '2\n' } : {}
    )
    const outcome = await treeStage.run(ctx)
    expect(outcome.ok).toBe(false)
    expect(outcome.detail).toContain(
      'your push would carry a tree no run has tested; merge origin/main first'
    )
  })

  test('passes and warns on a dirty worktree', async () => {
    const { ctx, logs } = fakeContext((line) =>
      line.startsWith('git rev-list')
        ? { output: '0\n' }
        : line.startsWith('git status')
          ? { output: ' M x\n' }
          : {}
    )
    expect((await treeStage.run(ctx)).ok).toBe(true)
    expect(logs.join('\n')).toContain('dirty')
  })

  test('fails when the fetch fails', async () => {
    const { ctx } = fakeContext((line) => (line === 'git fetch origin' ? { code: 128 } : {}))
    expect((await treeStage.run(ctx)).ok).toBe(false)
  })
})

const analysis = (sha: string): string =>
  JSON.stringify([{ commit_sha: sha, tool: { name: 'CodeQL' } }])

describe('codeql stage', () => {
  const clean = 'Code-scanning verdict: alerts: 3 (none blocking)\n'

  test('waits until the sha of main is analysed, then runs the gate with a token', async () => {
    const { ctx, calls, logs } = fakeContext((line, seen) => {
      if (line.startsWith('git ls-remote')) return { output: `${SHA}\trefs/heads/main\n` }
      if (line.startsWith('gh api')) {
        const polls = seen.filter((call) => call.argv[0] === 'gh' && call.argv[1] === 'api').length
        return { output: analysis(polls < 3 ? 'b'.repeat(40) : SHA) }
      }
      if (line === 'gh auth token') return { output: 'tok\n' }
      return { output: clean }
    })
    expect((await codeqlStage.run(ctx)).ok).toBe(true)
    expect(calls[0]?.argv).toEqual(['git', 'ls-remote', REPOSITORY_URL, 'main'])
    expect(calls[1]?.argv).toEqual(['gh', 'api', ANALYSES_PATH])
    expect(logs.filter((line) => line.includes('waiting'))).toHaveLength(2)
    const gate = calls.at(-1)
    expect(gate?.argv).toEqual(['bun', 'run', 'scripts/quality/check-code-scanning-alerts.ts'])
    expect(gate?.options?.env).toEqual({ CODE_SCANNING_TOKEN: 'tok' })
  })

  test('reads the token as a secret, so it never reaches the stage log', async () => {
    const { ctx, calls } = fakeContext((line) => {
      if (line.startsWith('git ls-remote')) return { output: `${SHA}\trefs/heads/main\n` }
      if (line.startsWith('gh api')) return { output: analysis(SHA) }
      if (line === 'gh auth token') return { output: 'tok\n' }
      return { output: clean }
    })
    await codeqlStage.run(ctx)
    const read = calls.find((call) => call.argv.join(' ') === 'gh auth token')
    expect(read?.options?.secret).toBe(true)
  })

  test('a non-200 from the API is FAIL, never PASS', async () => {
    const { ctx } = fakeContext((line) =>
      line.startsWith('git ls-remote')
        ? { output: `${SHA}\trefs/heads/main\n` }
        : line.startsWith('gh api')
          ? { code: 1, output: 'gh: Resource not accessible (HTTP 403)' }
          : {}
    )
    const outcome = await codeqlStage.run(ctx)
    expect(outcome.ok).toBe(false)
    expect(outcome.detail).toContain('HTTP 403')
  })

  test('gives up after the bound', async () => {
    const { ctx } = fakeContext((line) =>
      line.startsWith('git ls-remote')
        ? { output: `${SHA}\tx\n` }
        : { output: analysis('c'.repeat(40)) }
    )
    const outcome = await codeqlStage.run(ctx)
    expect(outcome.ok).toBe(false)
    expect(outcome.detail).toContain(`${CODEQL_TIMEOUT_MS / 60_000} min`)
  })

  test('a skipped gate verdict (GitHub unreachable) is not a pass', async () => {
    const { ctx } = fakeContext((line) =>
      line.startsWith('git ls-remote')
        ? { output: `${SHA}\tx\n` }
        : line.startsWith('gh api')
          ? { output: analysis(SHA) }
          : { output: 'Code-scanning verdict: skipped (HTTP 503)\n' }
    )
    expect((await codeqlStage.run({ ...ctx, env: { CODE_SCANNING_TOKEN: 't' } })).ok).toBe(false)
  })

  test('hasAnalysisFor ignores other tools and other commits', () => {
    expect(
      hasAnalysisFor(JSON.stringify([{ commit_sha: SHA, tool: { name: 'Semgrep' } }]), SHA)
    ).toBe(false)
    expect(hasAnalysisFor(analysis(SHA), SHA)).toBe(true)
    expect(hasAnalysisFor('{}', SHA)).toBe(false)
  })
})

describe('regression stage', () => {
  test('builds the binary, runs the suite on it, and fails on an error outside any test', async () => {
    const { ctx, calls, logs } = fakeContext((line) =>
      line.startsWith('bun test:e2e')
        ? {
            code: 1,
            output: '  1400 passed (40m)\n  1 error was not a part of any test, see above\n',
          }
        : {}
    )
    const outcome = await regressionStage.run(ctx)
    expect(calls.map((call) => call.argv.join(' '))).toEqual([
      'bun run build:binary',
      'bun test:e2e:regression --wait',
    ])
    expect(calls[1]?.options?.env).toEqual({
      SOVRIUM_FULL_REGRESSION: '1',
      SOVRIUM_E2E_BINARY: './sovrium',
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.detail).toBe('errors-outside-tests')
    expect(logs.join('\n')).toContain('harness failures')
  })

  test('a non-zero exit with a clean summary still fails', async () => {
    const { ctx } = fakeContext((line) =>
      line.startsWith('bun test:e2e') ? { code: 1, output: '  1400 passed (40m)\n' } : {}
    )
    expect((await regressionStage.run(ctx)).ok).toBe(false)
  })
})

const stage = (id: string, ok: boolean): Stage => ({
  id,
  title: id,
  describe: () => [],
  run: async () => ({ ok }),
})

/** Run `run` against a real `spawnExec` whose stage log lives in a fresh temp dir. */
const withLog = async (
  run: (exec: ReturnType<typeof spawnExec>, log: string) => Promise<void>
): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-preflight-exec-'))
  try {
    await run(
      spawnExec(() => join(dir, 'stage.log'), dir),
      join(dir, 'stage.log')
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('spawnExec', () => {
  test('a quiet command is still teed into the stage log', async () => {
    await withLog(async (exec, log) => {
      const result = await exec(['printf', 'polled'], { quiet: true })
      expect(result.output).toBe('polled')
      expect(readFileSync(log, 'utf8')).toBe('polled')
    })
  }, 30_000)

  test('a secret command returns its output and writes none of it to the log', async () => {
    await withLog(async (exec, log) => {
      const result = await exec(['printf', 'not-a-real-token'], { secret: true })
      expect(result.output).toBe('not-a-real-token')
      expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toBe('')
    })
  }, 30_000)
})

describe('runner', () => {
  test('parseArgs reads every flag and refuses an unknown stage or flag', () => {
    expect(parseArgs(['--from', 'codeql', '--continue', '--skip-regression', '--dry-run'])).toEqual(
      {
        dryRun: true,
        keepGoing: true,
        skipRegression: true,
        from: 'codeql',
      }
    )
    expect(() => parseArgs(['--from', 'nope'])).toThrow('--from needs a stage')
    expect(() => parseArgs(['--fast'])).toThrow('unknown argument')
  })

  test('selectStages resumes and skips the regression', () => {
    expect(ids(selectStages(parseArgs(['--from', 'codeql'])))).toEqual([
      'codeql',
      'cost-criteria',
      'perf-counts',
      'regression',
    ])
    expect(ids(selectStages(parseArgs(['--from', 'codeql', '--skip-regression'])))).toEqual([
      'codeql',
      'cost-criteria',
      'perf-counts',
    ])
  })

  test('prints one line per stage and stops at the first FAIL unless --continue', async () => {
    const stages = [stage('a', true), stage('b', false), stage('c', false)]
    const stopping = fakeContext()
    expect(await runStages(stages, stopping.ctx, false)).toEqual(['b'])
    expect(stopping.logs.filter((line) => /: (PASS|FAIL) \(/.test(line))).toEqual([
      '[preflight] a: PASS (0.0s)',
      '[preflight] b: FAIL (0.0s)',
    ])
    expect(await runStages(stages, fakeContext().ctx, true)).toEqual(['b', 'c'])
  })

  test('a stage that throws is a FAIL with its message', async () => {
    const throwing: Stage = {
      id: 'x',
      title: 'x',
      describe: () => [],
      run: () => Promise.reject(new Error('boom')),
    }
    const { ctx, logs } = fakeContext()
    expect(await runStages([throwing], ctx, false)).toEqual(['x'])
    expect(logs).toContain('[preflight]   boom')
  })

  test('stageLine format', () => {
    expect(stageLine('quality', true, 12_345)).toBe('[preflight] quality: PASS (12.3s)')
  })
})
