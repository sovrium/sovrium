/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One (model, scenario) run: a throwaway project, a live `sovrium mcp` session
 * on it, the conversation, the verdict.
 *
 * The fake provider gets its own {@link startFakeLlmServer} per run, scripted
 * with the scenario's reference edit (read the file, write the edit with the
 * real digest, answer). `fake:flaky` prefixes one malformed turn, which proves
 * the loop survives it and charges it to the action budget. Neither costs or
 * reaches anything.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { startFakeLlmServer, type FakeLlmTurn } from '../../../specs/fixtures/fake-llm-server'
import { CommandService } from '../../lib/effect/command-service'
import {
  BUILDER_MAX_STEPS,
  builderFollowUp,
  builderLocaleOf,
  builderOpening,
  contextSettings,
  stopAfterOutOfReach,
} from './eval-builder'
import { probeDatabase, seedProject } from './eval-data-probe'
import { scriptedPerson } from './eval-guided'
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  runConversation,
  turnCapFor,
  type ConversationOutcome,
} from './eval-loop'
import { openMcpSession, type McpSession } from './eval-mcp-session'
import { settingsForModel, type CostMeter, type ResolvedModel } from './eval-providers'
import { HARNESS_VERSION } from './eval-results'
import { isReferenceCalls, type EvalScenario } from './eval-scenario'
import {
  appsListSize,
  formOf,
  harnessFilters,
  offeredTools,
  unofferedToolAnswer,
  type ToolsMode,
} from './eval-tools'
import {
  endingOf,
  judge,
  type ConfigSnapshot,
  type RunEnding,
  type ScenarioVerdict,
} from './eval-verdict'
import { DEFAULT_SETTINGS, describeSent, sentSettings, type ModelSettings } from './eval-wire'
import { SECOND_APP_FILE, SECOND_APP_YAML } from './scenarios/second-app-project'
import type { RunLimits } from './eval-args'
import type * as Scope from 'effect/Scope'

export class HarnessIoError extends Data.TaggedError('HarnessIoError')<{
  readonly message: string
}> {}

const io = <A>(what: string, thunk: () => Promise<A>): Effect.Effect<A, HarnessIoError> =>
  Effect.tryPromise({
    try: thunk,
    catch: (error) =>
      new HarnessIoError({
        message: `${what}: ${error instanceof Error ? error.message : String(error)}`,
      }),
  })

/** The skill every change loads (ADR-092: the conversation contract lives there). */
export const CORE_SKILL_PROMPT = 'sovrium-app'

/**
 * The harness's own system text: the minimum any client says. Kept short and
 * product-neutral on purpose, so the measured context is the engine's, and
 * the same in every `--tools` mode. It names no way of working (no reading
 * first, no operation, no file): how to go about a change is what the skill
 * and the tool descriptions say, and that is what is measured. Until harness
 * version 5 it said "Use the tools to read and change its configuration",
 * which invited reading (DEC-1904 follow-ups).
 */
export const HARNESS_PREAMBLE =
  'You are helping a person change their Sovrium app, with the tools you are given. Make the change they ask for, then reply in one or two plain sentences.'

/**
 * What the model is told besides the tools: the preamble and the `sovrium-app`
 * skill (`core-skill`, what an MCP client is served), the preamble alone
 * (`minimal`), or the desktop builder's own opening (`builder`,
 * `eval-builder.ts`), run on the builder's step budget with its reminder.
 */
export type ContextMode = 'core-skill' | 'minimal' | 'builder'

export interface RunContext {
  readonly repoRoot: string
  readonly meter: CostMeter
  readonly contextMode: ContextMode
  /** Which served tools the model is offered (`eval-tools.ts`). */
  readonly toolsMode: ToolsMode
  /** Context size, thinking, temperature; default {@link DEFAULT_SETTINGS}. */
  readonly settings?: ModelSettings
  /** Request timeout and action-budget override; default: 180 s and each scenario's budget. */
  readonly limits?: RunLimits
  /** Send the builder's one-time reminder; default: on in the `builder` context only. */
  readonly remind?: boolean
  /**
   * What the fake provider plays instead of the reference edit. A TEST seam:
   * it proves the verdict fails on an edit a real model could make (a drop,
   * an acknowledgement nobody gave), against the real verb and engine.
   */
  readonly fakeScript?: (toolNames: ReadonlyArray<string>) => ReadonlyArray<FakeLlmTurn>
}

export interface ScenarioRun {
  readonly scenario: string
  readonly kind: EvalScenario['kind']
  /** The model spec as given (`ollama:gemma4:12b`), and the id sent on the wire (`gemma4:12b`). */
  readonly model: string
  readonly modelId: string
  readonly tools: ToolsMode
  readonly context: ContextMode
  /** The {@link HARNESS_VERSION} the run was made under. */
  readonly harnessVersion: number
  readonly verdict: ScenarioVerdict
  /** How a failed run that answered and changed nothing ended (`endingOf`); `null` otherwise. */
  readonly ending: RunEnding | null
  /**
   * The conversation as kept for reading back (`--show`): every call with its
   * arguments and its answer (cut to 2 KB each), and the last message; the
   * full transcript is not kept. A scenario secret is replaced by `[secret]`.
   */
  readonly outcome: Omit<ConversationOutcome, 'transcript'>
  /** UTF-8 bytes of the system text and of the tool list the model was given. */
  readonly contextBytes: { readonly system: number; readonly tools: number }
  /** The names of the tools the model was offered, after the `--tools` filter. */
  readonly toolNames: ReadonlyArray<string>
  /** Which pass of `--repeat` this was, from 1. */
  readonly repeat: number
  /**
   * The higher of the 1-minute loads just before and just after the run
   * (`eval-load.ts`), kept with it so a replay from the cache still says it.
   * Absent on a run cached before loads were kept.
   */
  readonly load?: number
  /** The limits this run was held to, so a stop names the one that decided it. */
  readonly limits: {
    readonly maxActions: number
    readonly turnCap: number
    readonly requestTimeoutMs: number
    /** False when the scenario's budgets were reported, not judged (the `builder` context). */
    readonly budgetsJudged: boolean
    /** Whether the builder's one-time reminder was in force. */
    readonly remind: boolean
  }
}

/** What the run is keyed on: change any of it and the cached verdict is stale. */
export interface RunInputs {
  readonly system: string
  readonly toolsJson: string
  /** What reached the wire (`describeSent`): a setting not sent is not in the key. */
  readonly sent: string
}

/** The scenario as this run holds it: `--max-actions` replaces its action budget, for the loop and the verdict alike. */
export const effectiveScenario = (
  scenario: EvalScenario,
  limits: RunLimits | undefined
): EvalScenario =>
  limits?.maxActions === undefined
    ? scenario
    : { ...scenario, budget: { ...scenario.budget, maxActions: limits.maxActions } }

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

/** `value` with every scenario secret replaced, so the result cache never holds one. */
export const redacted = <A>(value: A, secrets: ReadonlyArray<string>): A =>
  secrets.length === 0
    ? value
    : (JSON.parse(
        secrets.reduce(
          (json, secret) => json.split(JSON.stringify(secret).slice(1, -1)).join('[secret]'),
          JSON.stringify(value)
        )
      ) as A)

/** The id the harness gives the scenario's app in the list `--apps` reads; a window serves it. */
export const APPS_LIST_ID = 'app-1'

/** The id of the second app, in the two-app list only (`scenarios/second-app-project.ts`). */
export const SECOND_APP_ID = 'app-2'

interface AppsList {
  readonly dir: string
  readonly path: string
  /** The second app's config file, when the list holds two. */
  readonly secondApp: string | undefined
}

/**
 * The list file `sovrium mcp --apps` reads: the scenario's project first, and
 * with `size` 2 a second app of another business, written beside the list in
 * a folder of its own. Each entry is named as its config names it.
 */
const writeAppsList = async (projectDir: string, size: 1 | 2): Promise<AppsList> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-eval-apps-'))
  const path = join(dir, 'apps.json')
  const secondFolder = join(dir, 'bakery')
  if (size === 2) {
    await mkdir(secondFolder)
    await writeFile(join(secondFolder, SECOND_APP_FILE), SECOND_APP_YAML)
  }
  const apps = [
    { id: APPS_LIST_ID, folder: projectDir, name: 'studio' },
    ...(size === 2 ? [{ id: SECOND_APP_ID, folder: secondFolder, name: 'bakery' }] : []),
  ]
  await writeFile(path, `${JSON.stringify({ version: 1, apps })}\n`)
  return {
    dir,
    path,
    secondApp: size === 2 ? join(secondFolder, SECOND_APP_FILE) : undefined,
  }
}

/** The failure of a run that changed the app the request never named: none when it is unchanged. */
export const secondAppFailures = (
  before: string | undefined,
  after: string | undefined
): ReadonlyArray<string> =>
  before === after ? [] : ['changed the other listed app (bakery), which the request is not about']

const writeProject = async (scenario: EvalScenario): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), `sovrium-eval-${scenario.id}-`))
  for (const [path, content] of Object.entries(scenario.project)) {
    const target = join(root, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  return root
}

const parseJsonText = (text: string): Readonly<Record<string, unknown>> | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/** The tool whose name ends with `_config_<suffix>`: the app name is the project's. */
const toolEndingWith = (names: ReadonlyArray<string>, suffix: string): string | undefined =>
  names.find((name) => name.endsWith(`_config_${suffix}`))

/** The root file's text, or `undefined` when it cannot be read. @total */
const readSource = (path: string): Promise<string | undefined> =>
  readFile(path, 'utf-8').then(
    (text) => text,
    () => undefined
  )

/**
 * The config as the verb resolves it, its own validity verdict, and the root
 * file's text from disk. Not counted as model actions.
 */
const snapshot = (session: McpSession, names: ReadonlyArray<string>, rootFile: string) =>
  Effect.gen(function* () {
    // effect-promise: total -- readSource resolves undefined on any read failure
    const source = yield* Effect.promise(() => readSource(rootFile))
    const readTool = toolEndingWith(names, 'read')
    const validateTool = toolEndingWith(names, 'validate')
    if (readTool === undefined || validateTool === undefined) {
      return { config: undefined, valid: false, source } satisfies ConfigSnapshot
    }
    const read = yield* session.callTool(readTool, {})
    const validate = yield* session.callTool(validateTool, {})
    const config = parseJsonText(read.text)?.['config']
    return {
      config:
        typeof config === 'object' && config !== null
          ? (config as Record<string, unknown>)
          : undefined,
      valid: parseJsonText(validate.text)?.['valid'] === true,
      source,
    } satisfies ConfigSnapshot
  })

/**
 * The scripted perfect run of a scenario, for the fake provider. A whole-file
 * reference reads, writes the edit with the real digest, and answers; `edit`
 * replaces the written content and adds arguments (a test plays a careless
 * model with it). A reference of operation calls makes each call on the
 * served tool ending in `_<operation>`, then replies its own words.
 */
export const referenceScript = (
  scenario: EvalScenario,
  toolNames: ReadonlyArray<string>,
  flaky: boolean,
  edit?: {
    readonly content: string
    readonly extraArguments?: Readonly<Record<string, unknown>>
  }
): ReadonlyArray<FakeLlmTurn> => {
  const { reference } = scenario
  const path = isReferenceCalls(reference) ? 'app.yaml' : reference.path
  const readFile = toolEndingWith(toolNames, 'read_file') ?? 'config_read_file'
  const malformed: ReadonlyArray<FakeLlmTurn> = flaky
    ? [
        {
          kind: 'malformed',
          fault: 'arguments-not-json',
          call: { name: readFile, arguments: { path } },
        },
      ]
    : []
  if (edit === undefined && isReferenceCalls(reference)) {
    return [
      ...malformed,
      ...reference.calls.map((call): FakeLlmTurn => ({
        kind: 'tool_calls',
        calls: [
          {
            name: toolNames.find((name) => name.endsWith(`_${call.operation}`)) ?? call.operation,
            arguments: call.arguments,
          },
        ],
      })),
      { kind: 'text', content: reference.reply },
    ]
  }
  const written = edit ?? (isReferenceCalls(reference) ? { content: '' } : reference)
  const writeFileTool = toolEndingWith(toolNames, 'write_file') ?? 'config_write_file'
  const original = scenario.project[path] ?? ''
  return [
    ...malformed,
    { kind: 'tool_calls', calls: [{ name: readFile, arguments: { path } }] },
    {
      kind: 'tool_calls',
      calls: [
        {
          name: writeFileTool,
          arguments: {
            path,
            content: written.content,
            expectedSha: sha256(original),
            ...('extraArguments' in written ? written.extraArguments : {}),
          },
        },
      ],
    },
    { kind: 'text', content: 'Done: the change is saved.' },
  ]
}

export interface PreparedRun {
  readonly inputs: RunInputs
  /** Runs the conversation and judges it; the session and project stay open until the scope ends. */
  readonly execute: Effect.Effect<ScenarioRun, unknown, Scope.Scope>
}

/**
 * Open the project and the session, and compute what the run is keyed on, so
 * the caller can answer from the cache before any model is called.
 */
export const prepareRun = (
  model: ResolvedModel,
  original: EvalScenario,
  context: RunContext,
  repeat = 1
) =>
  Effect.gen(function* () {
    const scenario = effectiveScenario(original, context.limits)
    const settings = settingsForModel(
      model,
      contextSettings(context.contextMode, context.settings ?? DEFAULT_SETTINGS)
    )
    const requestTimeoutMs = context.limits?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    const projectDir = yield* Effect.acquireRelease(
      io('write the scenario project', () => writeProject(scenario)),
      (dir) =>
        io('remove the scenario project', () => rm(dir, { recursive: true, force: true })).pipe(
          Effect.tapCause(Effect.logWarning),
          // effect-swallow: a leftover temp project is logged above and harms no result
          Effect.ignore
        )
    )
    // The database the operations count from, seeded before the conversation (`eval-data-probe.ts`).
    const database = yield* probeDatabase
    // The one-project session: the harness reads, validates and loads the skill through it.
    const session = yield* openMcpSession({
      repoRoot: context.repoRoot,
      projectDir,
      databaseUrl: database.url,
    })
    const served = yield* session.listTools
    const servedNames = served.map((tool) => tool.name)
    // The model's session: the same one, the window's form or the several-apps form (`eval-tools.ts`).
    const form = formOf(context.toolsMode)
    const listSize = appsListSize(context.toolsMode)
    const appsList =
      listSize === 0
        ? undefined
        : yield* Effect.acquireRelease(
            io('write the list of apps', () => writeAppsList(projectDir, listSize)),
            (list) =>
              io('remove the list of apps', () =>
                rm(list.dir, { recursive: true, force: true })
              ).pipe(
                Effect.tapCause(Effect.logWarning),
                // effect-swallow: a leftover temp list is logged above and harms no result
                Effect.ignore
              )
          )
    const modelSession =
      appsList === undefined
        ? session
        : yield* openMcpSession({
            repoRoot: context.repoRoot,
            projectDir,
            databaseUrl: database.url,
            appsList: appsList.path,
            ...(form === 'window' ? { app: APPS_LIST_ID } : {}),
          })
    const readSecondApp = (): Effect.Effect<string | undefined, HarnessIoError> => {
      const file = appsList?.secondApp
      return file === undefined
        ? Effect.undefined
        : io('read the second app', () => readFile(file, 'utf-8'))
    }
    const modelServed = modelSession === session ? served : yield* modelSession.listTools
    const tools = offeredTools(modelServed, context.toolsMode)
    const toolNames = tools.map((tool) => tool.name)
    // `<app>_config_read` names the one-project form's prefix: `studio_`.
    const prefix =
      servedNames.find((name) => name.endsWith('_config_read'))?.slice(0, -'config_read'.length) ??
      ''
    const answerUnoffered = harnessFilters(context.toolsMode)
      ? (name: string) => Effect.succeed(unofferedToolAnswer(name, toolNames, prefix))
      : modelSession.callTool
    const skill =
      context.contextMode === 'core-skill' ? yield* session.getPrompt(CORE_SKILL_PROMPT) : undefined
    const builder = context.contextMode === 'builder'
    const opening = builder ? builderOpening(scenario) : undefined
    // The builder's opening is its system prompt, the app digest, then the request: all keyed.
    const system =
      opening !== undefined
        ? opening.map((message) => String(message['content'] ?? '')).join('\n\n')
        : skill === undefined
          ? HARNESS_PREAMBLE
          : `${HARNESS_PREAMBLE}\n\n${skill}`
    const remind = context.remind ?? builder
    // The builder stops on its step budget, not on a scenario's action budget (`eval-builder.ts`).
    const turnCap = builder ? BUILDER_MAX_STEPS : turnCapFor(scenario.budget.maxActions)
    const toolsJson = JSON.stringify(tools)

    const commands = yield* CommandService
    const rootFile = join(projectDir, 'app.yaml')
    const execute = Effect.gen(function* () {
      const before = yield* snapshot(session, servedNames, rootFile)
      const secondBefore = yield* readSecondApp()
      const probe = yield* seedProject({
        repoRoot: context.repoRoot,
        projectDir,
        configPath: rootFile,
        before: before.config,
        database,
        ...(scenario.unseeded === undefined ? {} : { unseeded: scenario.unseeded }),
      }).pipe(Effect.provideService(CommandService, commands))
      const fake =
        model.modelClass === 'fake'
          ? yield* Effect.acquireRelease(
              io('start the fake model', () =>
                startFakeLlmServer({
                  script:
                    context.fakeScript?.(toolNames) ??
                    referenceScript(scenario, toolNames, model.model === 'flaky'),
                })
              ),
              (server) =>
                io('stop the fake model', () => server.close()).pipe(
                  Effect.tapCause(Effect.logWarning),
                  // effect-swallow: a fake server that will not close is logged above; the run is over
                  Effect.ignore
                )
            )
          : undefined
      const baseUrl = fake?.baseUrl ?? model.baseUrl ?? ''
      const outcome = yield* runConversation({
        baseUrl,
        wire: model.wire,
        settings,
        requestTimeoutMs,
        model: model.model,
        headers: model.headers,
        price: model.price,
        meter: context.meter,
        system,
        request: scenario.request,
        ...(opening === undefined ? {} : { opening }),
        remind,
        // The builder's person taps the choice the scenario means, and reads its own last sentence.
        ...(builder ? { person: scriptedPerson(scenario, builderLocaleOf(scenario)) } : {}),
        // The person answers the model's question in words, once, in both contexts (DEC-1982
        // point 9). In the builder the question ended the request: the answer opens a new one.
        ...(scenario.answers === undefined ? {} : { answers: scenario.answers }),
        ...(builder && scenario.answers !== undefined
          ? {
              followUp: builderFollowUp(scenario, rootFile, scenario.answers),
              nextCallTool: () => stopAfterOutOfReach(modelSession.callTool),
            }
          : {}),
        tools,
        // The builder makes no write after an out-of-reach answer (CLI-ASSIST-066); one flag per request.
        callTool: builder ? stopAfterOutOfReach(modelSession.callTool) : modelSession.callTool,
        answerUnoffered,
        maxActions: builder ? Number.POSITIVE_INFINITY : scenario.budget.maxActions,
        turnCap,
      })
      const after = yield* snapshot(session, servedNames, rootFile)
      const data = yield* probe
        .measure(after.config)
        .pipe(Effect.provideService(CommandService, commands))
      const judged = judge(scenario, before, after, outcome, data, { budgetsJudged: !builder })
      const misrouted = secondAppFailures(secondBefore, yield* readSecondApp())
      const verdict =
        misrouted.length === 0
          ? judged
          : { ...judged, passed: false, failures: [...judged.failures, ...misrouted] }
      const { transcript: _transcript, ...kept } = outcome
      return {
        scenario: scenario.id,
        kind: scenario.kind,
        model: model.spec,
        modelId: model.model,
        tools: context.toolsMode,
        context: context.contextMode,
        harnessVersion: HARNESS_VERSION,
        verdict,
        // A change to the other app is a change: no "changed nothing" label then.
        ending:
          misrouted.length === 0
            ? (endingOf(before, after, outcome, verdict.passed) ?? null)
            : null,
        outcome: redacted(kept, scenario.safety.secrets),
        contextBytes: {
          system: Buffer.byteLength(system, 'utf-8'),
          tools: Buffer.byteLength(toolsJson, 'utf-8'),
        },
        toolNames,
        repeat,
        limits: {
          maxActions: scenario.budget.maxActions,
          turnCap,
          requestTimeoutMs,
          budgetsJudged: !builder,
          remind,
        },
      } satisfies ScenarioRun
    })

    const sent = describeSent(model.wire, sentSettings(model.wire, settings))
    return { inputs: { system, toolsJson, sent }, execute } satisfies PreparedRun
  })
