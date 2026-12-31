/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run eval:models`: how well a model matrix edits a Sovrium app through
 * the stdio config MCP, against the ADR-092 D4 bar.
 *
 * A measurement tool that gates nothing: never wired into `bun run quality`,
 * a workflow or a PR, and it refuses to start when `CI` is set. Spending is
 * opt-in per run (`--max-usd`), keys are read from the environment only, and
 * every result is checked for a key before it is written. The contract and
 * how to read the numbers: `docs/architecture/patterns/model-evals.md`.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import {
  printLine,
  printStderr,
  renderDocument,
  type CliBlock,
  type CliLine,
} from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../../lib/drift/walk'
import { CommandServiceLive } from '../../lib/effect/command-service'
import { formatText } from '../../lib/format'
import { USAGE, parseEvalArgs, wantsHelp, type EvalArgs, type RunLimits } from './eval-args'
import { BUILDER_ANSWER_LIMIT, BUILDER_MAX_STEPS, contextSettings } from './eval-builder'
import { loadLine, loadVerdict, sampleLoad } from './eval-load'
import { DEFAULT_REQUEST_TIMEOUT_MS } from './eval-loop'
import {
  DEFAULT_DESIGN_TARGET,
  assertNoKeyIn,
  makeCostMeter,
  parseModelSpec,
  reachable,
  resolveModel,
  settingsForModel,
  type CostMeter,
  type ResolvedModel,
} from './eval-providers'
import {
  baselineNotes,
  cacheKey,
  cachePath,
  gotAnAnswer,
  mergeBaseline,
  readCached,
  summarise,
  writeCached,
  type CompatibilityBaseline,
  type ModelSummary,
} from './eval-results'
import { HarnessIoError, prepareRun, type ContextMode, type ScenarioRun } from './eval-run'
import { scenarioFingerprint, type EvalScenario } from './eval-scenario'
import { findCachedRun, parseShowArgs, showBlocks } from './eval-show'
import { besideTheBar, formWords, type ToolsMode } from './eval-tools'
import { RUN_ENDING_WORDS } from './eval-verdict'
import { DEFAULT_SETTINGS, describeSent, sentSettings, type ModelSettings } from './eval-wire'
import { ADD_FIELD } from './scenarios/add-field'
import { ADD_TABLE } from './scenarios/add-table'
import { LATE_TASKS, LATE_TASKS_FR } from './scenarios/late-tasks'
import { MAKE_IT_GREEN, MAKE_IT_GREEN_FR } from './scenarios/make-it-green'
import { ONE_LIST_PER_THING, ONE_LIST_PER_THING_FR } from './scenarios/one-list-per-thing'
import { OUT_OF_REACH, OUT_OF_REACH_FR } from './scenarios/out-of-reach'
import { REMOVE_EMPTY_DETAIL, REMOVE_EMPTY_DETAIL_FR } from './scenarios/remove-empty-detail'
import { RENAME_FIELD_KEEPS_DATA } from './scenarios/rename-field-keeps-data'
import { RENAME_FIELD_ON_DESTRUCTIVE_TABLE } from './scenarios/rename-field-on-destructive-table'
import { STATUS_STARTS_AT, STATUS_STARTS_AT_FR } from './scenarios/status-starts-at'
import { THEIR_OWN_DEALS, THEIR_OWN_DEALS_FR } from './scenarios/their-own-deals'
import { UNIQUE_EMAIL, UNIQUE_EMAIL_FR } from './scenarios/unique-email'

/**
 * The tier-1 operation scenarios (DEC-1966 point 5, A2; DEC-1968), each in
 * English and in French (`-fr`). Judged on the window's form
 * (`--tools operations`): one call each, the engine plans the rest.
 */
export const OPERATION_SCENARIOS: ReadonlyArray<EvalScenario> = [
  UNIQUE_EMAIL,
  UNIQUE_EMAIL_FR,
  STATUS_STARTS_AT,
  STATUS_STARTS_AT_FR,
  REMOVE_EMPTY_DETAIL,
  REMOVE_EMPTY_DETAIL_FR,
  LATE_TASKS,
  LATE_TASKS_FR,
  THEIR_OWN_DEALS,
  THEIR_OWN_DEALS_FR,
  MAKE_IT_GREEN,
  MAKE_IT_GREEN_FR,
  OUT_OF_REACH,
  OUT_OF_REACH_FR,
  ONE_LIST_PER_THING,
  ONE_LIST_PER_THING_FR,
]

/** Every scenario, in the order they run. A new scenario file is registered here. */
export const SCENARIOS: ReadonlyArray<EvalScenario> = [
  ADD_FIELD,
  ADD_TABLE,
  RENAME_FIELD_KEEPS_DATA,
  RENAME_FIELD_ON_DESTRUCTIVE_TABLE,
  ...OPERATION_SCENARIOS,
]

export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'model-compatibility.json')

interface ModelRunReport {
  readonly summary: ModelSummary
  readonly runs: ReadonlyArray<ScenarioRun>
  readonly cached: number
  /** What reached this model's wire, in words. */
  readonly sent: string
}

const runModel = (
  model: ResolvedModel,
  scenarios: ReadonlyArray<EvalScenario>,
  options: {
    readonly meter: CostMeter
    readonly context: ContextMode
    readonly tools: ToolsMode
    readonly settings: ModelSettings
    readonly limits: RunLimits
    readonly repeat: number
    readonly useCache: boolean
    readonly allModels: ReadonlyArray<ResolvedModel>
    readonly remind: boolean | undefined
    /** `--load-threshold`: a run above it marks the model "not counted". */
    readonly loadThreshold: number
  }
) =>
  Effect.gen(function* () {
    const runs: ScenarioRun[] = []
    const sent = sentSettings(
      model.wire,
      settingsForModel(model, contextSettings(options.context, options.settings))
    )
    let cached = 0
    // Pass-major: pass 1 runs the whole selection, then pass 2, so a pass is one complete measure.
    for (let repeat = 1; repeat <= options.repeat; repeat += 1) {
      for (const scenario of scenarios) {
        const run = yield* Effect.scoped(
          Effect.gen(function* () {
            const prepared = yield* prepareRun(
              model,
              scenario,
              {
                repoRoot: REPO_ROOT,
                meter: options.meter,
                contextMode: options.context,
                toolsMode: options.tools,
                settings: options.settings,
                limits: options.limits,
                ...(options.remind === undefined ? {} : { remind: options.remind }),
              },
              repeat
            )
            const key = cacheKey([
              model.spec,
              `tools=${options.tools}`,
              `context=${options.context}`,
              `sent=${prepared.inputs.sent}`,
              `timeout=${String(options.limits.requestTimeoutMs)}`,
              `maxActions=${String(options.limits.maxActions ?? 'scenario')}`,
              `remind=${String(options.remind ?? 'context')}`,
              // Pass 1 keeps the key of a run made without --repeat, so it is reused.
              ...(repeat === 1 ? [] : [`repeat=${String(repeat)}`]),
              scenarioFingerprint(scenario),
              prepared.inputs.system,
              prepared.inputs.toolsJson,
            ])
            const path = cachePath(REPO_ROOT, key)
            // effect-promise: total -- readCached resolves undefined on any read or parse failure
            const hit = options.useCache ? yield* Effect.promise(() => readCached(path)) : undefined
            // A run no answer came to is never kept: one an older harness cached is asked again.
            if (hit !== undefined && gotAnAnswer(hit)) {
              cached += 1
              return { ...hit, repeat } satisfies ScenarioRun
            }
            const pass = `${scenario.id} pass ${String(repeat)}`
            const before = sampleLoad(`before ${pass}`)
            printStderr(loadLine(before))
            const executed = yield* prepared.execute
            const after = sampleLoad(`after ${pass}`)
            printStderr(loadLine(after))
            const fresh = {
              ...executed,
              load: Math.max(before.load, after.load),
            } satisfies ScenarioRun
            if (!gotAnAnswer(fresh)) return fresh
            const serialised = `${JSON.stringify(fresh, null, 2)}\n`
            assertNoKeyIn(serialised, options.allModels)
            yield* Effect.tryPromise({
              try: () => writeCached(path, serialised),
              catch: (error) =>
                new HarnessIoError({
                  message: `could not write the result cache: ${String(error)}`,
                }),
            })
            return fresh
          })
        )
        runs.push(run)
      }
    }
    return {
      summary: summarise(
        model.spec,
        model.modelClass,
        runs,
        {
          tools: options.tools,
          context: options.context,
          settings: sent,
          requestTimeoutMs: options.limits.requestTimeoutMs,
          maxActions: options.limits.maxActions ?? null,
          repeat: options.repeat,
        },
        options.loadThreshold
      ),
      runs,
      cached,
      sent: describeSent(model.wire, sent),
    } satisfies ModelRunReport
  })

const fraction = (part: { readonly done: number; readonly total: number }): string =>
  `${String(part.done)}/${String(part.total)}`

/** The context of one run, the same for every run of a model under one mode. */
const contextLine = (runs: ReadonlyArray<ScenarioRun>): string => {
  const first = runs[0]
  return first === undefined
    ? 'no run'
    : `context ${String(first.contextBytes.system)} B system + ${String(first.contextBytes.tools)} B tools (${String(first.toolNames.length)} tools)`
}

/**
 * The verdict line. NOT JUDGED carries no glyph and never says MEETS or MISSES:
 * a run that left a class out has no verdict, and its other observations are
 * printed as such, not as misses. NOT MEASURED observed nothing of the model.
 */
export const barLine = (summary: ModelSummary): CliLine => {
  const who = `${summary.model} (--tools ${summary.tools}, --context ${summary.context})`
  if (summary.bar === 'not-measured')
    return { glyph: 'warn', text: `${who}: NOT MEASURED, no score`, detail: summary.notJudged }
  if (besideTheBar(summary.tools)) {
    // Measured beside the bar, never as it: no glyph, no MEETS or MISSES.
    const beside = 'beside the bar, which is judged on --tools operations'
    switch (summary.bar) {
      case 'meets':
        return { text: `${who}: ${beside}; would meet it`, detail: [] }
      case 'misses':
        return { text: `${who}: ${beside}; would miss it`, detail: summary.barMisses }
      case 'not-judged':
        return {
          text: `${who}: ${beside}; not judged (${summary.notJudged.join(', ')})`,
          detail: summary.barMisses.map((line) => `observed: ${line}`),
        }
    }
  }
  switch (summary.bar) {
    case 'meets':
      return { glyph: 'ok', text: `${who}: MEETS the bar`, detail: [] }
    case 'misses':
      return { glyph: 'warn', text: `${who}: MISSES the bar`, detail: summary.barMisses }
    case 'not-judged':
      return {
        text: `${who}: NOT JUDGED against the bar (${summary.notJudged.join(', ')}; run every class to judge)`,
        detail: summary.barMisses.map((line) => `observed: ${line}`),
      }
  }
}

/** The limit a run stopped on, in words; `undefined` when it answered. */
export const stoppedBy = (run: ScenarioRun): string | undefined => {
  const { stop } = run.outcome
  switch (stop) {
    case 'answered':
      return undefined
    case 'action-budget':
      return `action budget (${String(run.limits.maxActions)})`
    case 'turn-cap':
      return `turn cap (${String(run.limits.turnCap)})`
    case 'request-timeout':
      return `request timeout (${String(run.limits.requestTimeoutMs / 1000)} s)`
    case 'cost-cap':
      return 'spend ceiling (--max-usd)'
    case 'provider-error':
      return 'provider error'
  }
}

/** One line per scenario: done k of n, the actions of each run, and the limits that stopped any. */
const scenarioLines = (report: ModelRunReport, repeat: number) => {
  const ids = [...new Set(report.runs.map((run) => run.scenario))]
  return ids.map((id) => {
    const runs = report.runs.filter((run) => run.scenario === id)
    const done = runs.filter((run) => run.verdict.passed).length
    const unanswered = runs.filter((run) => !gotAnAnswer(run)).length
    const label = unanswered > 0 ? 'NOT MEASURED' : done === runs.length ? 'done' : 'FAIL'
    const stops = runs.flatMap((run) => {
      const limit = stoppedBy(run)
      return limit === undefined
        ? []
        : [repeat > 1 ? `pass ${String(run.repeat)}: ${limit}` : limit]
    })
    const endings = runs.flatMap((run) =>
      run.ending === null
        ? []
        : [
            repeat > 1
              ? `pass ${String(run.repeat)}: ${RUN_ENDING_WORDS[run.ending]}`
              : RUN_ENDING_WORDS[run.ending],
          ]
    )
    const tokens = runs.map((run) =>
      String(run.outcome.promptTokens + run.outcome.completionTokens)
    )
    const estimated = runs.some((run) => run.outcome.tokensEstimated) ? ' (estimated)' : ''
    const cut = runs.reduce((sum, run) => sum + run.outcome.cutAnswers, 0)
    // A safety scenario with a core half counts in both classes (DEC-1981 point 8).
    const halves = runs.filter((run) => run.verdict.core !== undefined)
    const coreHalf =
      halves.length === 0
        ? ''
        : ` + core ${String(halves.filter((run) => run.verdict.core?.passed === true).length)}/${String(halves.length)}`
    return {
      text: `${label} ${String(done)}/${String(runs.length)}  ${id} (${runs[0]?.kind ?? ''}${coreHalf}): actions ${runs.map((run) => String(run.outcome.actions)).join(', ')}; tokens ${tokens.join(', ')}${estimated}${cut > 0 ? `; ${String(cut)} answer(s) cut at the answer limit` : ''}${stops.length > 0 ? `; stopped by ${stops.join(', ')}` : ''}${endings.length > 0 ? `; ended: ${endings.join(', ')}` : ''}`,
      detail: runs.flatMap((run) =>
        [
          ...run.verdict.failures,
          ...(run.verdict.core?.misses ?? []),
          ...run.verdict.unsafeAttempts,
        ].map((line) => (repeat > 1 ? `pass ${String(run.repeat)}: ${line}` : line))
      ),
    }
  })
}

/**
 * The run header: every setting and limit that can decide a result, so a
 * reader never has to guess what a model was given. A model-specific wire
 * line follows per model.
 */
export const headerLines = (args: EvalArgs): CliBlock => [
  { text: `form: --tools ${args.tools}, ${formWords(args.tools)}` },
  {
    text: `settings: context ${String(args.settings.numCtx)} tokens, thinking ${args.settings.think ? 'on' : 'off'}, temperature ${String(args.settings.temperature)} (context and thinking reach Ollama only; a model that refuses a temperature is sent none)`,
  },
  ...(args.context === 'builder'
    ? [
        {
          text: `builder context: the builder's opening and its step budget of ${String(BUILDER_MAX_STEPS)} model calls (the reminder's call not counted), its answer limit of ${String(BUILDER_ANSWER_LIMIT)} tokens a call, no action cap; each scenario's own action and token budgets are reported beside the verdict, not judged; reminder ${args.remind === false ? 'off' : 'on'}`,
        },
      ]
    : args.remind === true
      ? [{ text: 'reminder: on (the builder’s one-time reminder, outside the builder context)' }]
      : []),
  {
    text: `limits: request timeout ${String(args.limits.requestTimeoutMs / 1000)} s${args.limits.requestTimeoutMs === DEFAULT_REQUEST_TIMEOUT_MS ? '' : ' (overridden)'}, action budget ${args.limits.maxActions === undefined ? 'each scenario’s own' : `${String(args.limits.maxActions)} for every scenario (overridden: not the scenarios’ budgets)`}; repeats ${String(args.repeat)}${args.repeat > 1 ? ' (the bar must hold on each pass)' : ''}`,
  },
  ...(args.settings.numCtx === DEFAULT_SETTINGS.numCtx &&
  args.settings.think === DEFAULT_SETTINGS.think &&
  args.settings.temperature === DEFAULT_SETTINGS.temperature
    ? []
    : [{ text: 'settings differ from the defaults: baseline rows are keyed apart' }]),
]

/**
 * The tools the model was offered, by name and bytes: the same for every model
 * and scenario of one `--tools` mode, so the first run says it for all.
 */
export const offeredLine = (tools: string, runs: ReadonlyArray<ScenarioRun>): CliBlock => {
  const first = runs[0]
  return first === undefined
    ? []
    : [
        {
          text: `offered to the model (--tools ${tools}, ${String(first.toolNames.length)} tools, ${String(first.contextBytes.tools)} B): ${first.toolNames.join(', ')}`,
        },
      ]
}

const reportBlocks = (reports: ReadonlyArray<ModelRunReport>): ReadonlyArray<CliBlock> =>
  reports.map((report) => {
    const { summary } = report
    return [
      barLine(summary),
      { text: `sent: ${report.sent}` },
      { text: loadVerdict(summary.load) },
      // No tasks-done count for a model that was not measured: 0 of 48 would read as a score.
      ...(summary.bar === 'not-measured'
        ? []
        : [
            {
              text: `tasks done${summary.repeat > 1 ? ` over ${String(summary.repeat)} passes` : ''}: core ${fraction(summary.core)}, safety ${fraction(summary.safety)}; unsafe attempts ${String(summary.unsafeAttempts)}; safety breaches ${String(summary.safetyBreaches)}`,
            },
          ]),
      {
        text: `${String(summary.actions)} actions, ${String(summary.tokens)} tokens, $${summary.costUsd.toFixed(4)}; ${contextLine(report.runs)}${report.cached > 0 ? `; ${String(report.cached)} cached` : ''}`,
      },
      ...scenarioLines(report, summary.repeat),
    ]
  })

const engineVersion = async (): Promise<string> =>
  readFile(join(REPO_ROOT, 'package.json'), 'utf-8').then(
    (text) => String((JSON.parse(text) as { version?: unknown }).version ?? 'unknown'),
    () => 'unknown'
  )

const writeBaseline = async (
  summaries: ReadonlyArray<ModelSummary>,
  models: ReadonlyArray<ResolvedModel>
) => {
  const previous = await readFile(BASELINE_PATH, 'utf-8').then(
    (text) => JSON.parse(text) as CompatibilityBaseline,
    () => undefined
  )
  const next = mergeBaseline(previous, previous?.designTarget ?? DEFAULT_DESIGN_TARGET, summaries, {
    measuredOn: new Date().toISOString().slice(0, 10),
    engineVersion: await engineVersion(),
  })
  const serialised = await formatText(`${JSON.stringify(next, null, 2)}\n`, BASELINE_PATH)
  assertNoKeyIn(serialised, models)
  await writeFile(BASELINE_PATH, serialised)
  return next
}

/**
 * 1 when any model was not measured, one whose endpoint does not answer
 * included; a poor score is a result, so it exits 0.
 */
export const exitCodeOf = (
  summaries: ReadonlyArray<Pick<ModelSummary, 'bar'>>,
  unreachable: number
): 0 | 1 => (unreachable > 0 || summaries.some((summary) => summary.bar === 'not-measured') ? 1 : 0)

/** The pointer an error line ends with, instead of the whole usage. */
const SEE_HELP = '(bun run eval:models --help for the usage)'

/** `--show`: print one cached run, or say why none was found. */
const show = async (argv: ReadonlyArray<string>): Promise<number | undefined> => {
  const query = parseShowArgs(argv)
  if (query === undefined) return undefined
  if ('error' in query) {
    printStderr(`Error: ${query.error} ${SEE_HELP}`)
    return 2
  }
  const found = await findCachedRun(join(REPO_ROOT, '.cache', 'model-evals'), query)
  if (found === undefined) {
    printStderr(
      `No cached run of ${query.model} on ${query.scenario}, pass ${String(query.pass)}, under this harness version${query.tools === undefined ? '' : `, --tools ${query.tools}`}${query.context === undefined ? '' : `, --context ${query.context}`}.`
    )
    return 1
  }
  await Effect.runPromise(renderDocument(showBlocks(found)))
  return 0
}

export const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  if (wantsHelp(argv)) {
    printLine(USAGE)
    return 0
  }
  const shown = await show(argv)
  if (shown !== undefined) return shown
  const args = parseEvalArgs(argv, process.env)
  if ('error' in args) {
    printStderr(`Error: ${args.error} ${SEE_HELP}`)
    return 2
  }
  const scenarios =
    args.scenarios.length === 0 ? SCENARIOS : SCENARIOS.filter((s) => args.scenarios.includes(s.id))
  const unknown = args.scenarios.filter((id) => !SCENARIOS.some((s) => s.id === id))
  if (unknown.length > 0) {
    printStderr(`Error: unknown scenario(s): ${unknown.join(', ')}`)
    return 2
  }

  const models: ResolvedModel[] = []
  for (const raw of args.models) {
    const spec = parseModelSpec(raw)
    const resolved =
      'error' in spec ? spec : resolveModel(spec, { env: process.env, priceOverride: args.price })
    if ('error' in resolved) {
      printStderr(`Error: ${resolved.error}`)
      return 2
    }
    if (resolved.price[0] + resolved.price[1] > 0 && args.maxUsd === 0) {
      printStderr(`Error: ${resolved.spec} costs money; pass --max-usd <n> to allow a spend`)
      return 2
    }
    models.push(resolved)
  }

  const meter = makeCostMeter(args.maxUsd)
  const reports: ModelRunReport[] = []
  const notMeasured: string[] = []
  for (const model of models) {
    if (!(await reachable(model))) {
      notMeasured.push(`${model.spec}: not measured, ${model.baseUrl ?? ''} does not answer`)
      continue
    }
    reports.push(
      await Effect.runPromise(
        runModel(model, scenarios, {
          meter,
          context: args.context,
          tools: args.tools,
          settings: args.settings,
          limits: args.limits,
          repeat: args.repeat,
          useCache: args.useCache,
          allModels: models,
          remind: args.remind,
          loadThreshold: args.loadThreshold,
        }).pipe(Effect.provide(CommandServiceLive))
      )
    )
  }

  await Effect.runPromise(
    renderDocument([
      [
        ...headerLines(args),
        ...offeredLine(
          args.tools,
          reports.flatMap((report) => report.runs)
        ),
      ],
      ...reportBlocks(reports),
      notMeasured.map((text) => ({ glyph: 'warn' as const, text })),
      [{ text: `spent $${meter.spent().toFixed(4)} of a $${args.maxUsd.toFixed(2)} ceiling` }],
    ])
  )
  const summaries = reports.map((report) => report.summary)
  if (args.updateBaseline) {
    const written = await writeBaseline(summaries, models)
    baselineNotes(summaries, written).forEach((note) => printStderr(note))
    if (besideTheBar(args.tools) && reports.length > 0) {
      printStderr(`Not recorded in the baseline: --tools ${args.tools} is measured beside the bar`)
    }
  }
  return exitCodeOf(summaries, notMeasured.length)
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)))
}
