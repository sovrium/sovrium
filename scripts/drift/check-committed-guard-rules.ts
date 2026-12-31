#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Committed Guard Rules — what a Claude Code hook refuses at a tool call, held
 * on the files, so the rule binds whatever tool or person wrote the change.
 *
 * Three hooks have a rule a file can break:
 *   - `add-license-header` stamps the copyright header on a file it sees
 *     written: here, a licensed source file without one is a finding;
 *   - `enforce-no-wait-loop` refuses a `while`/`until` loop that sleeps: here,
 *     one in a committed shell script, workflow step or package.json script;
 *   - `enforce-e2e-scope` refuses Playwright called directly and
 *     `SOVRIUM_FULL_REGRESSION` set by hand: here, the same, in the same places.
 *
 * The decisions are the hooks' own functions, imported. What each hook refuses
 * and which command answers the same in another tool:
 * `docs/contributing/guards.md`.
 *
 * {@link ALLOWED} names the CI steps that are the legitimate callers. An entry
 * that excuses nothing any more fails, so the list only says what is true.
 *
 * Enforcing, no baseline. Invoked by:
 *   - `bun run scripts/drift/check-committed-guard-rules.ts`
 *   - `check-drift.ts` (skip with `--skip-committed-guard-rules`)
 *
 * Exit codes: 0 clean, 1 a file breaks a guard's rule.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { decideScope } from '../hooks/enforce-e2e-scope'
import { expandSegments, hasWaitLoop } from '../hooks/enforce-no-wait-loop'
import { canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { inspectHeader, isLicensedPath } from '../lib/license-header'
import type { Canary } from '../lib/drift/canaries'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-committed-guard-rules'

/** Floors on the licensed files and on the command texts. */
const MIN_LICENSED = 10_000
const MIN_COMMANDS = 150

export type GuardRule = 'wait-loop' | 'e2e-scope'

/** A piece of shell a file holds: a whole script, one `run:` step, one package.json script. */
export interface CommandText {
  readonly file: string
  /** The step's or the script's name; empty for a whole file. */
  readonly step: string
  readonly text: string
}

interface Allowance {
  readonly rule: GuardRule
  readonly file: string
  readonly step: string
  readonly why: string
}

export const ALLOWED: readonly Allowance[] = [
  {
    rule: 'e2e-scope',
    file: '.github/workflows/ci.yml',
    step: 'Run the E2E tests',
    why: 'the CI shard, whose file list was already selected',
  },
]

/** An Actions expression is not shell: one plain word stands for it. */
const withoutExpressions = (text: string): string => text.replace(/\$\{\{[^}]*\}\}/g, 'EXPR')

/** The guards a piece of shell breaks; `undefined` when it cannot be read as shell. Pure. */
export const brokenRules = (text: string): readonly GuardRule[] | undefined => {
  const command = withoutExpressions(text)
  const segments = expandSegments(command)
  if (segments === undefined) return undefined
  return [
    ...(hasWaitLoop(segments) ? (['wait-loop'] as const) : []),
    ...(decideScope(command, undefined).kind === 'deny' ? (['e2e-scope'] as const) : []),
  ]
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** Every `run:` of a workflow or composite action, with its step's name. Pure. */
export const workflowCommands = (file: string, value: unknown): readonly CommandText[] => {
  if (!isRecord(value)) return []
  const own = value['run']
  const { name } = value
  return [
    ...(typeof own === 'string'
      ? [{ file, step: typeof name === 'string' ? name : '', text: own }]
      : []),
    ...Object.values(value).flatMap((child) => workflowCommands(file, child)),
  ]
}

/** Every piece of shell in one file; none for a file that holds no shell. */
const commandsOf = (file: string, read: () => string): readonly CommandText[] => {
  if (file.endsWith('.sh')) return [{ file, step: '', text: read() }]
  if (/^\.github\/(?:workflows|actions)\/.+\.ya?ml$/.test(file))
    return workflowCommands(file, Bun.YAML.parse(read()))
  if (file !== 'package.json') return []
  const { scripts } = JSON.parse(read()) as { readonly scripts: Readonly<Record<string, string>> }
  return Object.entries(scripts).map(([step, text]) => ({ file, step, text }))
}

const FIXES: Readonly<Record<GuardRule, string>> = {
  'wait-loop':
    'a loop that sleeps and checks. Use the tool’s own `--wait`, or a bounded `for i in $(seq 1 N)`',
  'e2e-scope':
    'Playwright called directly, or SOVRIUM_FULL_REGRESSION set. Go through `bun test:e2e`',
}

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'a wait loop',
    input: 'until curl -s localhost:3000; do\n  sleep 1\ndone',
    expect: 'flag',
    why: 'a script that waits for ever is committed.',
  },
  {
    name: 'a bounded retry',
    input: 'for i in $(seq 1 10); do curl -s localhost:3000 && break; sleep 1; done',
    expect: 'silent',
    why: 'the shape the rule recommends is refused.',
  },
  {
    name: 'a direct Playwright run',
    input: 'bunx playwright test specs/tables',
    expect: 'flag',
    why: 'a script bypasses the scope of the E2E wrapper.',
  },
  {
    name: 'the wrapper, beside an Actions expression',
    input: 'bun test:e2e -- ${{ inputs.spec }}',
    expect: 'silent',
    why: 'every workflow step that runs a test is refused.',
  },
]

const HEADER_CANARIES: readonly Canary<string>[] = [
  {
    name: 'no header',
    input: 'export const a = 1\n',
    expect: 'flag',
    why: 'a file with no licence header is committed.',
  },
  {
    name: 'an older year',
    input:
      '/**\n * Copyright (c) 2025 ESSENTIAL SERVICES\n *\n * This source code is licensed under the Business Source License 1.1\n * found in the LICENSE.md file in the root directory of this source tree.\n */\n\nexport const a = 1\n',
    expect: 'silent',
    why: 'every file fails on the first of January; the release restamps the year.',
  },
]
const lacksHeader = (content: string): boolean => inspectHeader(content).state === 'missing'

/** Tracked files and new ones that git does not ignore: a contributor runs this before the commit. */
const listFiles = (): Promise<readonly string[]> =>
  Effect.runPromise(
    spawn(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
      cwd: REPO_ROOT,
      timeout: 30_000,
    }).pipe(
      Effect.map(({ stdout }) => [...new Set(stdout.split('\0').filter((path) => path !== ''))]),
      Effect.provide(CommandServiceLive)
    )
  )

/** `undefined` for a tracked file deleted in the work tree. */
const readFile = (path: string): string | undefined => {
  try {
    return readFileSync(join(REPO_ROOT, path), 'utf8')
  } catch {
    return undefined
  }
}

/** The findings of the shell half, the allowances consumed. Pure. */
export const judgeCommands = (
  commands: readonly CommandText[],
  allowed: readonly Allowance[] = ALLOWED
): { readonly findings: readonly string[]; readonly unread: readonly string[] } => {
  const label = ({ file, step }: CommandText): string => (step === '' ? file : `${file} (${step})`)
  const read = commands.map((command) => ({ command, rules: brokenRules(command.text) }))
  const broken = read.flatMap(({ command, rules }) =>
    (rules ?? []).map((rule) => ({ command, rule }))
  )
  const excuses = (entry: Allowance, item: (typeof broken)[number]): boolean =>
    entry.rule === item.rule && entry.file === item.command.file && entry.step === item.command.step
  return {
    findings: [
      ...broken
        .filter((item) => !allowed.some((entry) => excuses(entry, item)))
        .map(({ command, rule }) => `${label(command)}: ${FIXES[rule]}.`),
      ...allowed
        .filter((entry) => !broken.some((item) => excuses(entry, item)))
        .map(
          (entry) =>
            `${entry.file} (${entry.step}): the ${entry.rule} allowance excuses nothing any more; remove it from ALLOWED.`
        ),
    ],
    unread: read.filter(({ rules }) => rules === undefined).map(({ command }) => label(command)),
  }
}

export const runCommittedGuardRules = async (): Promise<DriftOutcome> => {
  runCanaries(CHECK, CANARIES, (text) => (brokenRules(text) ?? []).length > 0)
  runCanaries(CHECK, HEADER_CANARIES, lacksHeader)
  const files = await listFiles()
  const licensed = files.filter(isLicensedPath)
  const commands = files.flatMap((file) => commandsOf(file, () => readFile(file) ?? ''))
  const why = 'The tree was not listed, so "nothing breaks a guard" would mean "nothing was read".'
  assertFloors([
    { check: CHECK, name: 'licensed file(s)', actual: licensed.length, min: MIN_LICENSED, why },
    { check: CHECK, name: 'piece(s) of shell', actual: commands.length, min: MIN_COMMANDS, why },
  ])
  const headers = licensed
    .filter((file) => {
      const content = readFile(file)
      return content !== undefined && lacksHeader(content)
    })
    .map((file) => `${file}: no copyright header. Run \`bun run license\`.`)
  const { findings, unread } = judgeCommands(commands)
  censusLine('committed-guard-rules', [
    `${licensed.length} licensed file(s), ${commands.length} piece(s) of shell`,
    `${canaryCensus(CANARIES)} on the shell, ${canaryCensus(HEADER_CANARIES)} on the header`,
    `not covered: a loop in TypeScript, and ${unread.length} text(s) that do not read as POSIX shell (${unread.join(', ')})`,
  ])
  const all = [...headers, ...findings]
  return {
    ok: all.length === 0,
    report:
      all.length === 0
        ? `No committed file breaks a rule a hook holds (${licensed.length} headers, ${commands.length} pieces of shell).`
        : [
            `${all.length} committed file(s) break a rule a hook holds in Claude Code.`,
            ...all.map((line) => `  ${line}`),
            '',
            'The rules and their commands: docs/contributing/guards.md',
          ].join('\n'),
  }
}

const main = async (): Promise<number> => {
  const outcome = await runCommittedGuardRules()
  if (outcome.ok) console.log(outcome.report)
  else printStderr(outcome.report)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) process.exit(await main())
