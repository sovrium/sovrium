/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run eval:models --show <model> <scenario> [pass]`: one run read back
 * from the result cache, without replaying it.
 *
 * A run keeps, per pass (`eval-run.ts`): the model spec and the id sent on the
 * wire, the tools mode and context, every call with its arguments and its
 * answer (cut to 2 KB), the last message, the stop, the ending label and the
 * verdict. The cache is gitignored; the tracked baseline holds summaries only.
 *
 * The cache is keyed by a digest, so a run is FOUND by reading every cached
 * file and keeping those of the current {@link HARNESS_VERSION} that match the
 * model (its spec or its wire id), the scenario and the pass, narrowed by
 * `--tools` and `--context` when given. Several can match (two modes, two
 * settings): the newest is shown and the count is said.
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { HARNESS_VERSION } from './eval-results'
import { TOOLS_MODES, isToolsMode } from './eval-tools'
import { RUN_ENDING_WORDS } from './eval-verdict'
import type { ScenarioRun } from './eval-run'
import type { CliBlock } from '@/infrastructure/logging/cli-output'

export interface ShowQuery {
  readonly model: string
  readonly scenario: string
  /** The pass of `--repeat`, from 1. */
  readonly pass: number
  readonly tools: string | undefined
  readonly context: string | undefined
}

const valueOf = (argv: ReadonlyArray<string>, flag: string): string | undefined => {
  const index = argv.indexOf(flag)
  if (index !== -1) return argv[index + 1]
  return argv.find((arg) => arg.startsWith(`${flag}=`))?.slice(flag.length + 1)
}

const isFlag = (word: string): boolean => word.startsWith('-')

/**
 * `--show <model> <scenario> [pass]`, or `undefined` when `--show` is not
 * given. `--tools` and `--context` narrow the match wherever they stand, before
 * `--show` or after it; a value neither can take is refused, never matched
 * against nothing.
 */
export const parseShowArgs = (
  argv: ReadonlyArray<string>
): ShowQuery | { readonly error: string } | undefined => {
  const index = argv.indexOf('--show')
  if (index === -1) return undefined
  const [model, scenario, passRaw] = argv.slice(index + 1)
  if (model === undefined || scenario === undefined || [model, scenario].some(isFlag))
    return { error: '--show needs <model> <scenario> [pass]' }
  const passGiven = passRaw !== undefined && !isFlag(passRaw)
  const pass = passGiven ? Number(passRaw) : 1
  if (!Number.isInteger(pass) || pass < 1)
    return { error: `--show pass "${passRaw ?? ''}" must be a whole number from 1` }
  const tools = valueOf(argv, '--tools')
  if (tools !== undefined && !isToolsMode(tools))
    return { error: `--tools "${tools}" must be one of ${TOOLS_MODES.join(', ')}` }
  const context = valueOf(argv, '--context')
  if (
    context !== undefined &&
    context !== 'core-skill' &&
    context !== 'minimal' &&
    context !== 'builder'
  )
    return { error: `--context "${context}" must be core-skill, minimal or builder` }
  return { model, scenario, pass, tools, context }
}

/** Whether a cached run answers the query. */
export const matchesQuery = (run: Partial<ScenarioRun>, query: ShowQuery): boolean =>
  run.harnessVersion === HARNESS_VERSION &&
  (run.model === query.model || run.modelId === query.model) &&
  run.scenario === query.scenario &&
  (run.repeat ?? 1) === query.pass &&
  (query.tools === undefined || run.tools === query.tools) &&
  (query.context === undefined || run.context === query.context)

export interface FoundRun {
  readonly run: ScenarioRun
  readonly path: string
  /** How many cached runs matched; the newest is `run`. */
  readonly matches: number
}

/** The newest cached run matching the query, or `undefined`. */
export const findCachedRun = async (
  cacheDir: string,
  query: ShowQuery
): Promise<FoundRun | undefined> => {
  const names = await readdir(cacheDir).catch(() => [] as string[])
  const candidates = await Promise.all(
    names
      .filter((name) => name.endsWith('.json'))
      .map(async (name) => {
        const path = join(cacheDir, name)
        const run = await readFile(path, 'utf-8')
          .then((text) => JSON.parse(text) as Partial<ScenarioRun>)
          .catch(() => undefined)
        if (run === undefined || !matchesQuery(run, query)) return []
        const { mtimeMs } = await stat(path)
        return [{ run: run as ScenarioRun, path, mtimeMs }]
      })
  )
  const found = candidates.flat().toSorted((a, b) => b.mtimeMs - a.mtimeMs)
  const newest = found[0]
  return newest === undefined
    ? undefined
    : { run: newest.run, path: newest.path, matches: found.length }
}

const SHOWN_ARGUMENT_BYTES = 600

const argumentsOf = (call: ScenarioRun['outcome']['toolCalls'][number]): string => {
  if (call.rejectedBy === 'provider') return '(refused by the provider: arguments unknown)'
  if (call.arguments === undefined) return '(arguments not JSON)'
  const text = JSON.stringify(call.arguments)
  return text.length > SHOWN_ARGUMENT_BYTES ? `${text.slice(0, SHOWN_ARGUMENT_BYTES)}…` : text
}

/** One run, as a document: what it was, each call and answer, the last message, the verdict. */
export const showBlocks = (found: FoundRun): ReadonlyArray<CliBlock> => {
  const { run } = found
  const { outcome } = run
  return [
    [
      {
        text: `${run.model} (${run.modelId}), ${run.scenario}, pass ${String(run.repeat)}: --tools ${run.tools}, --context ${run.context}, harness ${String(run.harnessVersion)}`,
      },
      {
        text: `${run.verdict.passed ? 'done' : 'FAIL'}; stop ${outcome.stop}${run.ending === null ? '' : `; ended: ${RUN_ENDING_WORDS[run.ending]}`}; ${String(outcome.actions)} actions, ${String(outcome.promptTokens + outcome.completionTokens)} tokens${outcome.cutAnswers > 0 ? `; ${String(outcome.cutAnswers)} answer(s) cut at the answer limit` : ''}`,
        detail: [
          ...run.verdict.failures,
          ...(run.verdict.core?.misses ?? []),
          ...run.verdict.unsafeAttempts,
        ],
      },
      {
        text: `offered (${String(run.toolNames.length)}): ${run.toolNames.join(', ')}`,
      },
      ...(found.matches > 1
        ? [
            {
              text: `${String(found.matches)} cached runs match; the newest is shown: ${found.path}`,
            },
          ]
        : [{ text: found.path }]),
    ],
    outcome.toolCalls.map((call, index) => ({
      ...(call.isError ? { glyph: 'warn' as const } : {}),
      text: `${String(index + 1)}. ${call.tappedBy === undefined ? '' : `(the person tapped "${call.tappedBy}") `}${call.name} ${argumentsOf(call)}${call.malformed === undefined ? '' : ` [${call.malformed}]`}`,
      detail: [`→ ${call.answer}`],
    })),
    [
      {
        text: `last message: ${outcome.finalText.length === 0 ? '(empty)' : outcome.finalText}`,
        detail: outcome.providerError === undefined ? [] : [`provider: ${outcome.providerError}`],
      },
    ],
  ]
}
