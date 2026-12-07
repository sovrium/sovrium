/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The output keys a run shows only to a reader who reads every run (an
 * admin-equivalent): the `journal` of an instance `health` step and the
 * `lines` of an instance `logs` step, both what a supervised app printed (and
 * a crashing app prints its secrets); and the `disks`, `memory` and `cpus` of
 * an instance `hostResources` step, the machine's figures. Anyone else allowed
 * to read the run — whoever started it by hand, an approver — sees the step
 * and the rest of its output without those keys.
 *
 * The lines stay admin-only wherever the run carries them: a later step that
 * substitutes them (`{{steps.probe.journal}}` into an alert) publishes them
 * under its own key, so every string a non-admin reader receives from the run
 * has each admin-only line painted over with `***` — raw, or JSON-escaped as a
 * substituted array renders it.
 *
 * A step is named by the automation, so it is found in the automation's action
 * tree as a run executes it (`$ref` templates expanded), at any depth a step
 * can sit. A run an MCP client started from an action template is found in
 * that template's action.
 *
 * Pure: it reads the app's configuration and the values handed to it, so every
 * road that shows a run — the run history, the trigger response and the MCP
 * tools — strips alike.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { expandRefActions, type ActionTemplateLike } from './expand-action-refs'
import type { App } from '@/domain/models/app'

type Json = Readonly<Record<string, unknown>>

/**
 * The automation name a run started from action template `<name>` over MCP
 * carries. An action template is no longer an MCP tool, but the runs it
 * started before stay in the history under this name, and are read as before.
 */
const MCP_ACTION_RUN_PREFIX = 'mcp-action:'

/**
 * The output keys an instance operator keeps for an admin-equivalent reader,
 * and whether a copy of what they hold is painted over elsewhere in the run.
 * Journal and log lines are: a crash prints secrets. The machine's figures are
 * not secrets, and painting numbers would deface unrelated values; a later
 * step that sends them somewhere is its author's explicit statement.
 */
interface AdminOnlyRule {
  readonly keys: readonly string[]
  readonly painted: boolean
}

const ADMIN_ONLY: Readonly<Record<string, AdminOnlyRule>> = {
  health: { keys: ['journal'], painted: true },
  logs: { keys: ['lines'], painted: true },
  hostResources: { keys: ['disks', 'memory', 'cpus'], painted: false },
}

/** Every key some operator keeps for an admin-equivalent reader. */
const ADMIN_ONLY_KEYS: readonly string[] = [
  ...new Set(Object.values(ADMIN_ONLY).flatMap((rule) => rule.keys)),
]

/** The action tree a run of `automationName` executes, `$ref` templates expanded. */
const actionTreeOf = (app: App, automationName: string): unknown => {
  const templates = (app.actions ?? []) as readonly unknown[] as ReadonlyArray<ActionTemplateLike>
  if (automationName.startsWith(MCP_ACTION_RUN_PREFIX)) {
    const name = automationName.slice(MCP_ACTION_RUN_PREFIX.length)
    return templates.filter((template) => template.name === name).map(({ action }) => action)
  }
  const automation = app.automations?.find((candidate) => candidate.name === automationName)
  if (automation === undefined) return []
  return expandRefActions(automation.actions as readonly unknown[] as readonly Json[], templates)
}

/**
 * Every instance step `node` holds that keeps keys for an admin, as
 * `[stepName, rule]`, in the order a depth-first walk meets them.
 */
const adminOnlyEntries = (node: unknown): ReadonlyArray<readonly [string, AdminOnlyRule]> => {
  if (Array.isArray(node)) return node.flatMap(adminOnlyEntries)
  if (!isRecord(node)) return []
  const { type, operator, name } = node
  const rule =
    type === 'instance' && typeof operator === 'string' ? ADMIN_ONLY[operator] : undefined
  const own = rule === undefined ? [] : [[String(name ?? ''), rule] as const]
  return [...own, ...Object.values(node).flatMap(adminOnlyEntries)]
}

/**
 * The admin-only rule of each instance step of `automationName`, by step name —
 * the first one a walk meets when two steps share a name. Read once per road,
 * not once per published step: a loop of a thousand items is a thousand steps.
 */
const adminOnlyKeysOf = (app: App, automationName: string): ReadonlyMap<string, AdminOnlyRule> =>
  new Map(adminOnlyEntries(actionTreeOf(app, automationName)).toReversed())

/**
 * The output keys of the step named `stepName` that only an admin-equivalent
 * reads — `journal` for an instance health step, `lines` for an instance logs
 * step, `disks`, `memory` and `cpus` for an instance hostResources step — or
 * none for any other step.
 */
export const adminOnlyKeysOfStep = (
  app: App,
  automationName: string,
  stepName: string
): readonly string[] => adminOnlyKeysOf(app, automationName).get(stepName)?.keys ?? []

/** `output` without `keys`, or `output` itself when it carries none of them. */
const withoutKeys = (output: unknown, rule: AdminOnlyRule | undefined): unknown => {
  if (rule === undefined || !isRecord(output) || !rule.keys.some((key) => key in output)) {
    return output
  }
  return Object.fromEntries(Object.entries(output).filter(([name]) => !rule.keys.includes(name)))
}

/**
 * Shorter lines are not painted: a lone `}` or `OK` would deface every string
 * the reader receives, and carries nothing a crash would leak.
 */
const MIN_PAINTED_LENGTH = 6

/** The lines an admin-only value holds — a `journal` or `lines` array — worth painting over. */
const linesOf = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (line): line is string => typeof line === 'string' && line.trim().length >= MIN_PAINTED_LENGTH
  )

/** Each line, raw and as JSON escapes it inside a string, the longest first. */
const paintedForms = (lines: readonly string[]): readonly string[] =>
  [...new Set(lines.flatMap((line) => [line, JSON.stringify(line).slice(1, -1)]))].toSorted(
    (left, right) => right.length - left.length
  )

/**
 * `text` with every form painted over. A form longer than what is left of the
 * text cannot occur in it and costs no search: most strings a run carries are
 * shorter than a log line.
 */
const paintText = (text: string, forms: readonly string[]): string =>
  forms.reduce(
    (painted, form) => (form.length > painted.length ? painted : painted.replaceAll(form, '***')),
    text
  )

/** `value` with every admin-only line painted over in each string it holds, at any depth. */
const paintOver = (value: unknown, forms: readonly string[]): unknown => {
  if (typeof value === 'string') return paintText(value, forms)
  if (Array.isArray(value)) return value.map((item) => paintOver(item, forms))
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, paintOver(v, forms)]))
}

/** A published step, with the steps a path or a loop ran inside it. */
interface StrippableStep {
  readonly name: string
  readonly output: unknown
  readonly error?: string | null
  readonly logs?: unknown
  readonly paths?: ReadonlyArray<{ readonly steps: readonly StrippableStep[] }>
  readonly iterations?: ReadonlyArray<{ readonly steps: readonly StrippableStep[] }>
}

/** The lines of every health and logs step in `steps`, at any depth. */
const linesOfSteps = (
  keys: ReadonlyMap<string, AdminOnlyRule>,
  steps: readonly StrippableStep[]
): readonly string[] =>
  steps.flatMap((step) => {
    const rule = keys.get(step.name)
    const { output } = step
    const own =
      rule?.painted === true && isRecord(output)
        ? rule.keys.flatMap((key) => linesOf(output[key]))
        : []
    const inner = [...(step.paths ?? []), ...(step.iterations ?? [])].flatMap((run) =>
      linesOfSteps(keys, run.steps)
    )
    return [...own, ...inner]
  })

/**
 * Every admin-only line a run's steps carry, at any depth: the `journal` of
 * each health step and the `lines` of each logs step, as they ran.
 */
export const adminOnlyLinesOfSteps = (
  app: App,
  automationName: string,
  steps: readonly StrippableStep[]
): readonly string[] => linesOfSteps(adminOnlyKeysOf(app, automationName), steps)

/** A code step's log entries with each message painted; the level is the contract's. */
const paintLogs = (logs: unknown, forms: readonly string[]): unknown =>
  Array.isArray(logs)
    ? logs.map((entry) =>
        isRecord(entry) && typeof entry['message'] === 'string'
          ? { ...entry, message: paintText(entry['message'], forms) }
          : entry
      )
    : logs

/**
 * `step` without its admin-only keys, and with each line painted over in what
 * the step CARRIES — its output, its error and its log messages — at every
 * depth. Its name, status and timings are the run's contract, never painted: a
 * log line that reads `completed` must not turn a step status into `***`.
 */
const strippedStep = <T extends StrippableStep>(
  keys: ReadonlyMap<string, AdminOnlyRule>,
  step: T,
  forms: readonly string[]
): T => {
  const stripRun = <R extends { readonly steps: readonly StrippableStep[] }>(run: R): R => ({
    ...run,
    steps: run.steps.map((nested) => strippedStep(keys, nested, forms)),
  })
  const output = withoutKeys(step.output, keys.get(step.name))
  return {
    ...step,
    output: forms.length === 0 ? output : paintOver(output, forms),
    ...(typeof step.error === 'string' ? { error: paintText(step.error, forms) } : {}),
    ...(step.logs === undefined ? {} : { logs: paintLogs(step.logs, forms) }),
    ...(step.paths === undefined ? {} : { paths: step.paths.map(stripRun) }),
    ...(step.iterations === undefined ? {} : { iterations: step.iterations.map(stripRun) }),
  }
}

/**
 * A published step without its admin-only lines, at every depth: the key a
 * health, logs or hostResources step keeps is dropped, and each of the run's admin-only
 * `lines` is painted over wherever the step carries it.
 */
export const stepWithoutAdminOnlyLines = <T extends StrippableStep>(
  app: App,
  automationName: string,
  step: T,
  lines: readonly string[] = []
): T => strippedStep(adminOnlyKeysOf(app, automationName), step, paintedForms(lines))

/**
 * Text the run carries outside its steps — its own error, an approval request's
 * message — with each admin-only line of `lines` painted over.
 */
export const textWithoutAdminOnlyLines = (text: string, lines: readonly string[]): string =>
  lines.length === 0 ? text : paintText(text, paintedForms(lines))

/** Every admin-only line the outputs of a finished run's steps carry, keyed by step name. */
const linesOfOutputs = (
  keys: ReadonlyMap<string, AdminOnlyRule>,
  actions: Readonly<Record<string, unknown>>
): readonly string[] =>
  linesOfSteps(
    keys,
    Object.entries(actions).map(([name, output]) => ({ name, output }))
  )

/**
 * A finished run's own error as its answer shows it: whole to an
 * admin-equivalent, and to anyone else with each admin-only line its steps
 * carry painted over — a step that failed quoting the journal fails the run
 * with the same text. Anyone else is shown the run's `clientError` instead
 * when it has one (a hand-started write refused for a taken value).
 */
export const runErrorAsSeenBy = (
  app: App,
  input: {
    readonly automationName: string
    readonly readsWhole: boolean
    readonly result: {
      readonly actions: Readonly<Record<string, unknown>>
      readonly error?: string | undefined
      readonly clientError?: string | undefined
    }
  }
): string | undefined => {
  const { automationName, readsWhole, result } = input
  if (readsWhole || result.error === undefined) return result.error
  if (result.clientError !== undefined) return result.clientError
  const lines = linesOfOutputs(adminOnlyKeysOf(app, automationName), result.actions)
  return textWithoutAdminOnlyLines(result.error, lines)
}

/**
 * A run's last output — every step's output shallow-merged, later steps
 * winning — without the admin-only lines: a key is dropped when the last step
 * that wrote it is an instance step keeping it for an admin, and each
 * admin-only line a step's output carries is painted over wherever it was copied.
 */
export const lastOutputWithoutAdminOnlyLines = (
  app: App,
  automationName: string,
  input: { readonly actions: Readonly<Record<string, unknown>>; readonly output: unknown }
): unknown => {
  const { actions, output } = input
  if (!isRecord(output)) return output
  const keys = adminOnlyKeysOf(app, automationName)
  const writerOf = (key: string): string | undefined =>
    Object.keys(actions)
      .filter((stepName) => {
        const stepOutput = actions[stepName]
        return isRecord(stepOutput) && key in stepOutput
      })
      .at(-1)
  const dropped = ADMIN_ONLY_KEYS.filter((key) => {
    const writer = key in output ? writerOf(key) : undefined
    return writer !== undefined && keys.get(writer)?.keys.includes(key) === true
  })
  const kept =
    dropped.length === 0
      ? output
      : Object.fromEntries(Object.entries(output).filter(([key]) => !dropped.includes(key)))
  const lines = linesOfOutputs(keys, actions)
  return lines.length === 0 ? kept : paintOver(kept, paintedForms(lines))
}
