/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The command line of `bun run eval:models`. Pure, so every refusal is unit-tested. */

import { BUILDER_MAX_STEPS } from './eval-builder'
import { DEFAULT_LOAD_THRESHOLD } from './eval-load'
import { DEFAULT_REQUEST_TIMEOUT_MS } from './eval-loop'
import { DEFAULT_DESIGN_TARGET } from './eval-providers'
import { TOOLS_MODES, isToolsMode, type ToolsMode } from './eval-tools'
import { DEFAULT_SETTINGS, type ModelSettings } from './eval-wire'
import type { ContextMode } from './eval-run'

/** The limits that can decide a result, printed in the run header and part of the cache key. */
export interface RunLimits {
  readonly requestTimeoutMs: number
  /** Overrides every scenario's action budget; `undefined` keeps each scenario's own. */
  readonly maxActions: number | undefined
}

export const MAX_REPEAT = 20

export interface EvalArgs {
  readonly models: ReadonlyArray<string>
  /** Scenario ids; empty means all. */
  readonly scenarios: ReadonlyArray<string>
  readonly maxUsd: number
  readonly price: readonly [number, number] | undefined
  readonly useCache: boolean
  readonly updateBaseline: boolean
  readonly context: ContextMode
  readonly tools: ToolsMode
  readonly settings: ModelSettings
  readonly limits: RunLimits
  /** Runs of each scenario; the bar must hold on each pass (`eval-results.ts`). */
  readonly repeat: number
  /** The builder's one-time reminder: `undefined` keeps the context's default (on for `builder`). */
  readonly remind: boolean | undefined
  /** A run whose 1-minute load went above this marks its model "not counted" (`eval-load.ts`). */
  readonly loadThreshold: number
}

export const USAGE = `Usage: bun run eval:models [options]

  --models <a,b>       model specs <provider>:<model> (default ${DEFAULT_DESIGN_TARGET})
                       providers: fake (fake, fake:flaky), ollama, openai, mistral,
                       anthropic, openrouter, scaleway; keys from <PROVIDER>_API_KEY only
  --scenarios <a,b>    scenario ids (default: all)
  --max-usd <n>        spend ceiling for the whole run (default 0: priced models refuse)
  --price <in,out>     USD per 1M tokens for a remote model without a known price
  --context <mode>     core-skill (default: preamble + the sovrium-app skill) | minimal
                       | builder: what the desktop builder sends (its system prompt,
                       the app digest, the request), on its step budget (${String(BUILDER_MAX_STEPS)} model
                       calls), with its one-time reminder; the scenario budgets are
                       reported, not judged
  --reminder <on|off>  the builder's one-time reminder after a ready call left
                       unmade (default: on with --context builder, off otherwise)
  --load-threshold <n> a 1-minute load above n, before or after any run, marks the
                       model "not counted", in the report and in its baseline row
                       (default ${String(DEFAULT_LOAD_THRESHOLD)})
  --tools <mode>       which form the model is served, and what of it:
                         operations: exactly what 'sovrium mcp --apps <list> --app <id>'
                           serves, one app's desktop window (every operation, no app
                           argument); the bar is judged here
                         several-apps-one | several-apps-two: exactly what
                           'sovrium mcp --apps <list>' serves (sovrium_apps and an
                           app argument) on a list of one app, or of two (the
                           scenario's app, then a bakery); reported beside the
                           bar, never as it, and never written to the baseline
                         all (default): everything 'sovrium mcp --project' serves
                         whole-file: '--project' with the edit operations hidden
                         project-operations: '--project' without the whole-file write
  --num-ctx <n>        context window in tokens, sent to Ollama (default ${String(DEFAULT_SETTINGS.numCtx)})
  --think <on|off>     let the model think before answering, sent to Ollama (default off)
  --temperature <t>    sampling temperature, sent to every model that takes one (default ${String(DEFAULT_SETTINGS.temperature)})
  --request-timeout <s>  seconds one model request may take (default ${String(DEFAULT_REQUEST_TIMEOUT_MS / 1000)})
  --max-actions <n>    action budget for every scenario (default: each scenario's own)
  --repeat <n>         run each scenario n times (default 1, at most ${String(MAX_REPEAT)})
  --no-cache           ignore cached results
  --update-baseline    write measured models to scripts/baselines/model-compatibility.json
  --show <model> <scenario> [pass]
                       print one cached run (calls, answers, last message) without
                       replaying it; --tools and --context narrow the match,
                       before or after --show
  --help               print this text

Exit code: 1 when a model was not measured (it does not answer, or a run got no
answer from it), 2 on a refused command line, 0 otherwise, whatever the scores.

Never run on a PR or in the quality gate: refuses when CI is set.`

/** Flags that take a value: the word after one is never read as a flag. */
const VALUE_FLAGS = [
  '--models',
  '--scenarios',
  '--max-usd',
  '--price',
  '--context',
  '--tools',
  '--num-ctx',
  '--think',
  '--temperature',
  '--request-timeout',
  '--max-actions',
  '--repeat',
  '--reminder',
  '--load-threshold',
] as const
const SWITCHES = ['--no-cache', '--update-baseline'] as const

/** Whether the command line asks for the usage: `--help` or `-h`, anywhere. */
export const wantsHelp = (argv: ReadonlyArray<string>): boolean =>
  argv.includes('--help') || argv.includes('-h')

/**
 * The first word that is neither a known flag, `<flag>=<value>`, nor the value
 * after a flag that takes one. Refused rather than passed over: a mistyped
 * flag would otherwise start a measurement under defaults nobody asked for.
 */
export const unknownArgument = (argv: ReadonlyArray<string>): string | undefined => {
  const isValueFlag = (word: string | undefined) =>
    (VALUE_FLAGS as ReadonlyArray<string | undefined>).includes(word)
  return argv.find((word, index) => {
    if (isValueFlag(argv[index - 1])) return false
    if (isValueFlag(word) || (SWITCHES as ReadonlyArray<string>).includes(word)) return false
    return !VALUE_FLAGS.some((flag) => word.startsWith(`${flag}=`))
  })
}

const valueOf = (argv: ReadonlyArray<string>, flag: string): string | undefined => {
  const index = argv.indexOf(flag)
  if (index !== -1) return argv[index + 1]
  return argv.find((arg) => arg.startsWith(`${flag}=`))?.slice(flag.length + 1)
}

/** A whole number in [min, max] when given, the fallback when not, or null when invalid. */
const integerOf = (
  raw: string | undefined,
  min: number,
  max: number
): number | null | undefined => {
  if (raw === undefined) return undefined
  const value = Number(raw)
  return Number.isInteger(value) && value >= min && value <= max ? value : null
}

const list = (raw: string | undefined): ReadonlyArray<string> =>
  raw === undefined
    ? []
    : raw
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)

export const parseEvalArgs = (
  argv: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>
): EvalArgs | { readonly error: string } => {
  if (env['CI'] !== undefined && env['CI'] !== '' && env['CI'] !== 'false') {
    return {
      error: 'eval:models never runs in CI (CI is set): it calls models and may spend money',
    }
  }
  const unknown = unknownArgument(argv)
  if (unknown !== undefined) return { error: `"${unknown}" is not an option` }
  const maxUsdRaw = valueOf(argv, '--max-usd')
  const maxUsd = maxUsdRaw === undefined ? 0 : Number(maxUsdRaw)
  if (!Number.isFinite(maxUsd) || maxUsd < 0)
    return { error: `--max-usd "${maxUsdRaw ?? ''}" is not a non-negative number` }

  const priceRaw = valueOf(argv, '--price')
  const priceParts = list(priceRaw).map(Number)
  const price =
    priceRaw === undefined
      ? undefined
      : priceParts.length === 2 && priceParts.every((n) => Number.isFinite(n) && n >= 0)
        ? ([priceParts[0] ?? 0, priceParts[1] ?? 0] as const)
        : null
  if (price === null)
    return { error: `--price "${priceRaw ?? ''}" must be <in>,<out> in USD per 1M tokens` }

  const context = valueOf(argv, '--context') ?? 'core-skill'
  if (context !== 'core-skill' && context !== 'minimal' && context !== 'builder') {
    return { error: `--context "${context}" must be core-skill, minimal or builder` }
  }
  const reminderRaw = valueOf(argv, '--reminder')
  if (reminderRaw !== undefined && reminderRaw !== 'on' && reminderRaw !== 'off')
    return { error: `--reminder "${reminderRaw}" must be on or off` }
  const loadRaw = valueOf(argv, '--load-threshold')
  const loadThreshold = loadRaw === undefined ? DEFAULT_LOAD_THRESHOLD : Number(loadRaw)
  if (!Number.isFinite(loadThreshold) || loadThreshold <= 0)
    return { error: `--load-threshold "${loadRaw ?? ''}" must be a positive number` }
  const tools = valueOf(argv, '--tools') ?? 'all'
  if (!isToolsMode(tools)) {
    return { error: `--tools "${tools}" must be one of ${TOOLS_MODES.join(', ')}` }
  }
  const numCtxRaw = valueOf(argv, '--num-ctx')
  const numCtx = integerOf(numCtxRaw, 2048, 1_048_576)
  if (numCtx === null)
    return { error: `--num-ctx "${numCtxRaw ?? ''}" must be a whole number from 2048 to 1048576` }
  const thinkRaw = valueOf(argv, '--think')
  if (thinkRaw !== undefined && thinkRaw !== 'on' && thinkRaw !== 'off')
    return { error: `--think "${thinkRaw}" must be on or off` }
  const temperatureRaw = valueOf(argv, '--temperature')
  const temperature = temperatureRaw === undefined ? undefined : Number(temperatureRaw)
  if (
    temperature !== undefined &&
    !(Number.isFinite(temperature) && temperature >= 0 && temperature <= 2)
  )
    return { error: `--temperature "${temperatureRaw ?? ''}" must be a number from 0 to 2` }
  const timeoutRaw = valueOf(argv, '--request-timeout')
  const timeoutS = integerOf(timeoutRaw, 1, 3600)
  if (timeoutS === null)
    return { error: `--request-timeout "${timeoutRaw ?? ''}" must be whole seconds from 1 to 3600` }
  const maxActionsRaw = valueOf(argv, '--max-actions')
  const maxActions = integerOf(maxActionsRaw, 1, 50)
  if (maxActions === null)
    return { error: `--max-actions "${maxActionsRaw ?? ''}" must be a whole number from 1 to 50` }
  const repeatRaw = valueOf(argv, '--repeat')
  const repeat = integerOf(repeatRaw, 1, MAX_REPEAT)
  if (repeat === null)
    return {
      error: `--repeat "${repeatRaw ?? ''}" must be a whole number from 1 to ${String(MAX_REPEAT)}`,
    }

  const models = list(valueOf(argv, '--models'))
  return {
    models: models.length === 0 ? [DEFAULT_DESIGN_TARGET] : models,
    scenarios: list(valueOf(argv, '--scenarios')),
    maxUsd,
    price,
    useCache: !argv.includes('--no-cache'),
    updateBaseline: argv.includes('--update-baseline'),
    context,
    tools,
    settings: {
      numCtx: numCtx ?? DEFAULT_SETTINGS.numCtx,
      think: thinkRaw === undefined ? DEFAULT_SETTINGS.think : thinkRaw === 'on',
      temperature: temperature ?? DEFAULT_SETTINGS.temperature,
    },
    limits: {
      requestTimeoutMs: timeoutS === undefined ? DEFAULT_REQUEST_TIMEOUT_MS : timeoutS * 1000,
      maxActions,
    },
    repeat: repeat ?? 1,
    remind: reminderRaw === undefined ? undefined : reminderRaw === 'on',
    loadThreshold,
  }
}
