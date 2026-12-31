/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The steps a `path/branch` or a `loop/each` step ran, as its row keeps them
 * and as the run details read them back.
 *
 * They are stored on the parent step's own row (its `nested` column), as a
 * tree that mirrors the configuration: a branch's paths in run order, a loop's
 * items in order, each with the steps executed inside — and those nest further
 * when one is itself a path or a loop. Every value in it was masked when its
 * step record was built (`step-record.ts#buildStep`), exactly as a top-level
 * step's are. The same column keeps, beside that tree, what each attempt of a
 * retried step shows a reader who does not read every run.
 */

import { withReplacedValues } from '@/domain/models/app/automations/replaced-values-service'
import { hiddenOf, readHidden, type HiddenField, type ReplacedField } from './replaced-in-record'
import { toApiStepStatus } from './run-status'
import type { AttemptClientErrorsField } from './client-error'
import type { ExecutedStep } from './types'

/** One log entry, as a step record keeps it. */
export interface StoredLogEntry {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
}

/** One step run inside a path or a loop, as its parent's row stores it. */
export interface StoredNestedStep
  extends StoredNested, HiddenField, Pick<ReplacedField, 'replaced'> {
  readonly name: string
  readonly type: string
  readonly status: 'completed' | 'failed' | 'filtered' | 'skipped' | 'waiting'
  readonly input?: unknown
  readonly output?: unknown
  readonly error?: string
  /** What a reader who does not read every run is shown in place of `error`. */
  readonly clientError?: string
  readonly logs?: readonly StoredLogEntry[]
}

/** The paths or the items a step ran, each with its steps. */
export interface StoredNested {
  readonly paths?: readonly { readonly name: string; readonly steps: readonly StoredNestedStep[] }[]
  readonly iterations?: readonly {
    readonly index: number
    readonly steps: readonly StoredNestedStep[]
  }[]
}

const storedStep = (step: ExecutedStep): StoredNestedStep => ({
  name: step.name,
  type: step.type,
  status: toApiStepStatus(step.status),
  ...(step.props === undefined ? {} : { input: step.props }),
  ...(step.output === undefined ? {} : { output: step.output }),
  ...(step.error === undefined ? {} : { error: step.error }),
  ...(step.clientError === undefined ? {} : { clientError: step.clientError }),
  ...(step.logs === undefined ? {} : { logs: step.logs }),
  ...hiddenOf(step),
  ...storedNestedOf(step),
})

/** One loop iteration as its loop's row keeps it: what a loop measures its detail by. */
export const storedIteration = (
  index: number,
  steps: readonly ExecutedStep[]
): { readonly index: number; readonly steps: readonly StoredNestedStep[] } => ({
  index,
  steps: steps.map(storedStep),
})

/** What a step's row keeps of the steps it ran: `{}` for a step that ran none. */
export const storedNestedOf = (step: ExecutedStep): StoredNested => ({
  ...(step.paths === undefined
    ? {}
    : {
        paths: step.paths.map((path) => ({ name: path.name, steps: path.steps.map(storedStep) })),
      }),
  ...(step.iterations === undefined
    ? {}
    : {
        iterations: step.iterations.map((item) => ({
          index: item.index,
          steps: item.steps.map(storedStep),
        })),
      }),
})

/**
 * What a step's row keeps of its attempts beside the tree: the error each one
 * shows a reader who does not read every run (`client-error.ts`). Only a
 * top-level step runs under a retry policy, so no stored nested step has any.
 */
export const storedAttemptErrorsOf = (step: AttemptClientErrorsField): AttemptClientErrorsField =>
  step.attemptClientErrors === undefined ? {} : { attemptClientErrors: step.attemptClientErrors }

// ─── Reading a stored tree back ──────────────────────────────────────────────

const asRecord = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined

const LOG_LEVELS: ReadonlySet<string> = new Set(['debug', 'info', 'warn', 'error'])
const STATUSES: ReadonlySet<string> = new Set([
  'completed',
  'failed',
  'filtered',
  'skipped',
  'waiting',
])

const readLogs = (value: unknown): readonly StoredLogEntry[] | undefined =>
  Array.isArray(value)
    ? value.flatMap((entry: unknown) => {
        const log = asRecord(entry)
        return log !== undefined &&
          typeof log['level'] === 'string' &&
          LOG_LEVELS.has(log['level']) &&
          typeof log['message'] === 'string'
          ? [{ level: log['level'] as StoredLogEntry['level'], message: log['message'] }]
          : []
      })
    : undefined

/** A stored step's `error` and `clientError`, when each is text. */
const textFields = (
  step: Readonly<Record<string, unknown>>
): Pick<StoredNestedStep, 'error' | 'clientError'> => ({
  ...(typeof step['error'] === 'string' ? { error: step['error'] } : {}),
  ...(typeof step['clientError'] === 'string' ? { clientError: step['clientError'] } : {}),
})

const readStep = (value: unknown): readonly StoredNestedStep[] => {
  const step = asRecord(value)
  if (step === undefined || typeof step['name'] !== 'string') return []
  const status = String(step['status'] ?? '')
  const logs = readLogs(step['logs'])
  return [
    {
      name: step['name'],
      type: typeof step['type'] === 'string' ? step['type'] : '',
      status: STATUSES.has(status) ? (status as StoredNestedStep['status']) : 'failed',
      ...('input' in step ? { input: step['input'] } : {}),
      ...('output' in step ? { output: step['output'] } : {}),
      ...textFields(step),
      ...(logs === undefined ? {} : { logs }),
      ...readHidden(step),
      ...readStoredNested(step),
    },
  ]
}

const readSteps = (value: unknown): readonly StoredNestedStep[] =>
  Array.isArray(value) ? value.flatMap(readStep) : []

/** Read a stored tree back, dropping anything malformed: `{}` when there is none. */
export const readStoredNested = (value: unknown): StoredNested => {
  const nested = asRecord(value)
  if (nested === undefined) return {}
  const paths = Array.isArray(nested['paths'])
    ? nested['paths'].flatMap((entry: unknown) => {
        const path = asRecord(entry)
        return path !== undefined && typeof path['name'] === 'string'
          ? [{ name: path['name'], steps: readSteps(path['steps']) }]
          : []
      })
    : undefined
  const iterations = Array.isArray(nested['iterations'])
    ? nested['iterations'].flatMap((entry: unknown) => {
        const item = asRecord(entry)
        return item !== undefined && typeof item['index'] === 'number'
          ? [{ index: item['index'], steps: readSteps(item['steps']) }]
          : []
      })
    : undefined
  return {
    ...(paths === undefined ? {} : { paths }),
    ...(iterations === undefined ? {} : { iterations }),
  }
}

/** What the engine says of a stored step, a path, an item or a logged line: no run gave it. */
const isSaidByTheEngine = (key: string): boolean => /^(?:name|type|status|index|level)$/.test(key)

const isHolder = (key: string): boolean => /^(?:paths|iterations|steps|logs)$/.test(key)

/** `after`, a masked copy of a stored tree, with what the engine says in it as `before` holds it. */
const withStoredNames = (before: unknown, after: unknown): unknown => {
  if (Array.isArray(after)) {
    const was = Array.isArray(before) ? (before as readonly unknown[]) : []
    return after.map((item: unknown, index) => withStoredNames(was[index], item))
  }
  const [was, now] = [asRecord(before), asRecord(after)]
  if (was === undefined || now === undefined) return after
  return Object.fromEntries(
    Object.entries(now).map(([key, value]) => [
      key,
      isSaidByTheEngine(key) ? was[key] : isHolder(key) ? withStoredNames(was[key], value) : value,
    ])
  )
}

/** A stored `nested` column with what its steps carry through `mask`, their names and ends left. */
export const maskStoredNested = (nested: unknown, mask: (value: unknown) => unknown): unknown =>
  withStoredNames(nested, mask(nested))

/** The client errors of a step's attempts, from its row's `nested` column: none when it kept none. */
export const readStoredAttemptErrors = (value: unknown): AttemptClientErrorsField => {
  const shown = asRecord(value)?.['attemptClientErrors']
  return Array.isArray(shown)
    ? {
        attemptClientErrors: shown.map((error: unknown) =>
          typeof error === 'string' ? error : null
        ),
      }
    : {}
}

/** The engine status of a stored step. */
const ENGINE_STATUS: Readonly<Record<StoredNestedStep['status'], ExecutedStep['status']>> = {
  completed: 'success',
  failed: 'failure',
  filtered: 'filtered',
  skipped: 'skipped',
  waiting: 'waiting',
}

/**
 * A stored step back as a step record, with what it ran inside — how a run
 * resumed inside a path or a loop carries the steps that ran before it parked.
 * Its values were masked when it was first recorded and stay masked, beside
 * the ones the run kept for its resume.
 */
export const executedFromStored = (step: StoredNestedStep): ExecutedStep => ({
  name: step.name,
  type: step.type,
  status: ENGINE_STATUS[step.status],
  ...(step.input === undefined ? {} : { props: step.input as Record<string, unknown> }),
  ...(step.output === undefined ? {} : { output: step.output as Record<string, unknown> }),
  ...(step.replaced === undefined ? {} : { replaced: step.replaced }),
  ...(step.error === undefined ? {} : { error: step.error }),
  ...(step.clientError === undefined ? {} : { clientError: step.clientError }),
  ...(step.logs === undefined ? {} : { logs: step.logs }),
  ...(step.paths === undefined
    ? {}
    : {
        paths: step.paths.map((path) => ({
          name: path.name,
          steps: path.steps.map(executedFromStored),
        })),
      }),
  ...(step.iterations === undefined
    ? {}
    : {
        iterations: step.iterations.map((item) => ({
          index: item.index,
          steps: item.steps.map(executedFromStored),
        })),
      }),
})

const asOutput = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

/** A stored step's output as the run held it: what its row replaced, back or marked as not kept. */
export const heldOutputOf = (step: Pick<StoredNestedStep, 'output' | 'replaced'>): unknown =>
  step.replaced === undefined ? step.output : withReplacedValues(step.output, step.replaced)

/**
 * The outputs stored steps produced, by step name, the ones run inside a path
 * or a loop included — as later steps read them (`{{<step>.*}}`), the last
 * one of a name winning. What a resumed run reads of the steps before its park.
 */
export const outputsOfStored = (
  steps: readonly (StoredNested &
    Pick<StoredNestedStep, 'output' | 'replaced'> & { readonly name: string })[]
): Readonly<Record<string, Record<string, unknown>>> =>
  steps.reduce<Readonly<Record<string, Record<string, unknown>>>>((outputs, step) => {
    const inner = [
      ...(step.paths ?? []).flatMap((path) => path.steps),
      ...(step.iterations ?? []).flatMap((item) => item.steps),
    ]
    const own = asOutput(heldOutputOf(step))
    return {
      ...outputs,
      ...outputsOfStored(inner),
      ...(own === undefined ? {} : { [step.name]: own }),
    }
  }, {})

/** Whether a stored loop's output records item `index` as a failed item. */
const itemFailed = (output: unknown, index: number): boolean => {
  const results = asOutput(output)?.['results']
  const entry = Array.isArray(results) ? asOutput(results[index]) : undefined
  // A failed item's entry is `{ error: <text> }`; an `error` object is an output's own.
  return typeof entry?.['error'] === 'string'
}

/**
 * The items a completed loop skipped under `continueOnItemError`: its stored
 * `failed` count. A loop that stopped at a failed item is itself `failed`.
 */
const skippedItems = (step: StoredNestedStep): number => {
  const failed = asOutput(step.output)?.['failed']
  return step.iterations !== undefined && step.status === 'completed' && typeof failed === 'number'
    ? failed
    : 0
}

/**
 * How many failures `continueOnError` let stored steps go past, at any depth —
 * what a run resumed after a park still owes its `completed-with-errors`. A
 * failed step a later step of its sequence follows was tolerated, since the
 * sequence went on; the LAST step of a sequence (`lastEnds`) was tolerated
 * only when it did not end that sequence — a failed item, a failed path. An
 * item a loop skipped under `continueOnItemError` counts too.
 */
export const toleratedInStored = (steps: readonly StoredNestedStep[], lastEnds: boolean): number =>
  steps.reduce((count, step, at) => {
    const ended = lastEnds && at === steps.length - 1
    const own = (step.status === 'failed' && !ended ? 1 : 0) + skippedItems(step)
    const inPaths = (step.paths ?? []).reduce(
      (sum, path) => sum + toleratedInStored(path.steps, step.status === 'failed'),
      0
    )
    const inItems = (step.iterations ?? []).reduce(
      (sum, item) => sum + toleratedInStored(item.steps, itemFailed(step.output, item.index)),
      0
    )
    return count + own + inPaths + inItems
  }, 0)

/** A stored tree with each step projected to a run detail's step shape. */
export interface ProjectedNested<T> {
  readonly paths?: readonly {
    readonly name: string
    readonly steps: readonly (T & ProjectedNested<T>)[]
  }[]
  readonly iterations?: readonly {
    readonly index: number
    readonly steps: readonly (T & ProjectedNested<T>)[]
  }[]
}

/**
 * Project every step of a stored tree, at every depth, with `project` — given
 * the step and its position inside its path or item.
 */
export const projectNested = <T extends object>(
  nested: StoredNested,
  project: (step: StoredNestedStep, index: number) => T
): ProjectedNested<T> => {
  const projectSteps = (steps: readonly StoredNestedStep[]) =>
    steps.map((step, index) => ({ ...project(step, index), ...projectNested(step, project) }))
  return {
    ...(nested.paths === undefined
      ? {}
      : { paths: nested.paths.map((path) => ({ ...path, steps: projectSteps(path.steps) })) }),
    ...(nested.iterations === undefined
      ? {}
      : {
          iterations: nested.iterations.map((item) => ({
            ...item,
            steps: projectSteps(item.steps),
          })),
        }),
  }
}

/**
 * The `paths` / `iterations` keys of a step on the admin run detail: each
 * nested step with its position inside its path or item and its resolved
 * `input`, in the top-level admin step shape.
 */
export const adminNestedSteps = (nested: unknown) =>
  projectNested(readStoredNested(nested), (step, index) => ({
    index,
    name: step.name,
    status: step.status,
    input: step.input ?? null,
    output: step.output ?? null,
    error: step.error ?? null,
    logs: step.logs ?? [],
  }))
