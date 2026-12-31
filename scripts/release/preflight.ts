#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run release:preflight` — run CI's own release gates locally, in cut
 * order, BEFORE the `release:` push.
 *
 * WHY THIS EXISTS
 * ---------------
 * The 0.39.x cuts lost four pushes, and each one was a gate CI runs that the
 * release runbook listed as a manual check and a human then read wrongly or
 * not at all: a teardown guard visible only as `1 error was not a part of any
 * test`; a re-push that rebased onto a commit no run had tested; a code-scanning
 * gate read before CodeQL had finished analysing main. A checklist cannot
 * stop that. This runs the same commands, refuses the same states, and prints
 * ONE line per stage:
 *
 *     [preflight] <stage>: PASS|FAIL (<seconds>s)
 *
 * The stage list and every stage's exact command live in `preflight-stages.ts`.
 *
 * NOT COVERED, on purpose: the desktop dry build (GitHub-only runners), the
 * Windows binary (pre-tag coverage is the path-spelling unit tests in
 * `scripts/lib/posix-path.test.ts` and beside each path-keyed generator), and the
 * config-stability review, which is a judgement.
 *
 * Usage:
 *   bun run release:preflight                     # every stage, stop at the first FAIL
 *   bun run release:preflight --dry-run           # list the stages and their commands
 *   bun run release:preflight --from <stage>      # resume at a stage
 *   bun run release:preflight --continue          # run every stage, report all FAILs
 *   bun run release:preflight --skip-regression   # iterate without the hour-long suite
 *
 * Each stage's full output is also written to `<tmpdir>/sovrium-preflight-*\/<stage>.log`.
 */

import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { printJournalError } from '@/infrastructure/logging/cli-output'
import { STAGES } from './preflight-stages'
import type { Exec, Stage, StageContext } from './preflight-stages'

/** The repository root — every stage runs from here, wherever it was invoked. */
const REPO_ROOT = join(import.meta.dir, '..', '..')

export interface PreflightOptions {
  readonly dryRun: boolean
  readonly keepGoing: boolean
  readonly skipRegression: boolean
  readonly from?: string
}

/** Parse the command line; an unknown flag or stage throws rather than being ignored. */
export const parseArgs = (
  argv: readonly string[],
  stages: readonly Stage[] = STAGES
): PreflightOptions => {
  const known = new Set(['--dry-run', '--continue', '--skip-regression', '--from'])
  const unknown = argv.filter((arg, at) => !known.has(arg) && argv[at - 1] !== '--from')
  if (unknown.length > 0) throw new Error(`unknown argument(s): ${unknown.join(' ')}`)
  const fromAt = argv.indexOf('--from')
  const from = fromAt === -1 ? undefined : argv[fromAt + 1]
  if (fromAt !== -1 && !stages.some((stage) => stage.id === from)) {
    throw new Error(`--from needs a stage: ${stages.map((stage) => stage.id).join(', ')}`)
  }
  return {
    dryRun: argv.includes('--dry-run'),
    keepGoing: argv.includes('--continue'),
    skipRegression: argv.includes('--skip-regression'),
    ...(from === undefined ? {} : { from }),
  }
}

/** The stages this invocation runs, in order. */
export const selectStages = (
  options: PreflightOptions,
  stages: readonly Stage[] = STAGES
): readonly Stage[] => {
  const start =
    options.from === undefined ? 0 : stages.findIndex((stage) => stage.id === options.from)
  return stages
    .slice(start)
    .filter((stage) => !(options.skipRegression && stage.id === 'regression'))
}

export const stageLine = (id: string, ok: boolean, ms: number): string =>
  `[preflight] ${id}: ${ok ? 'PASS' : 'FAIL'} (${(ms / 1000).toFixed(1)}s)`

/** Run the stages; returns the ids that failed. */
export const runStages = async (
  stages: readonly Stage[],
  ctx: StageContext,
  keepGoing: boolean
): Promise<readonly string[]> => {
  const failed: string[] = []
  for (const stage of stages) {
    ctx.log(`[preflight] start ${stage.id}, ${stage.title}`)
    const started = ctx.now()
    const outcome = await stage.run(ctx).catch((error: unknown) => ({
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    }))
    ctx.log(stageLine(stage.id, outcome.ok, ctx.now() - started))
    if (outcome.detail !== undefined) ctx.log(`[preflight]   ${outcome.detail}`)
    if (!outcome.ok) {
      failed.push(stage.id)
      if (!keepGoing) break
    }
  }
  return failed
}

/**
 * `Bun.spawn`, echoing to the terminal and teeing into the stage log — except
 * a `secret` command, whose output reaches neither (only the returned result).
 */
export const spawnExec =
  (logFile: () => string, cwd: string = REPO_ROOT): Exec =>
  async (argv, options = {}) => {
    const child = Bun.spawn([...argv], {
      cwd,
      env: { ...process.env, ...options.env },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const chunks: string[] = []
    const pump = async (
      stream: ReadableStream<Uint8Array>,
      sink: NodeJS.WriteStream
    ): Promise<void> => {
      const decoder = new TextDecoder()
      for await (const chunk of stream) {
        const text = decoder.decode(chunk, { stream: true })
        chunks.push(text)
        if (options.secret === true) continue
        appendFileSync(logFile(), text)
        if (options.quiet !== true) sink.write(text)
      }
    }
    await Promise.all([pump(child.stdout, process.stdout), pump(child.stderr, process.stderr)])
    return { code: await child.exited, output: chunks.join('') }
  }

const main = async (): Promise<number> => {
  const options = parseArgs(process.argv.slice(2))
  const stages = selectStages(options)
  const logDir = mkdtempSync(join(tmpdir(), 'sovrium-preflight-'))
  const current = { id: 'preflight' }
  const ctx: StageContext = {
    exec: spawnExec(() => join(logDir, `${current.id}.log`)),
    log: (line) => console.log(line),
    sleep: (ms) => Bun.sleep(ms),
    now: () => Date.now(),
    env: process.env,
    workflow: () => readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8'),
  }
  if (options.dryRun) {
    stages.forEach((stage, at) => {
      console.log(`${at + 1}. ${stage.id} — ${stage.title}`)
      stage.describe(ctx).forEach((line) => console.log(`     ${line.replaceAll('\n', '\n     ')}`))
    })
    return 0
  }
  console.log(`[preflight] stage logs: ${logDir}`)
  const tracked = stages.map((stage) => ({
    ...stage,
    run: (inner: StageContext) => {
      current.id = stage.id
      return stage.run(inner)
    },
  }))
  const failed = await runStages(tracked, ctx, options.keepGoing)
  console.log(
    failed.length === 0
      ? `[preflight] all ${stages.length} stage(s) PASS`
      : `[preflight] FAIL: ${failed.join(', ')} — logs in ${logDir}`
  )
  return failed.length === 0 ? 0 : 1
}

if (import.meta.main) {
  try {
    process.exit(await main())
  } catch (error) {
    printJournalError('preflight', error instanceof Error ? error.message : String(error))
    process.exit(2)
  }
}
