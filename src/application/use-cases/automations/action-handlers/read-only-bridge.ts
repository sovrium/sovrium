/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The READ-ONLY bridge a `code` read model runs on: the operator's code, on a
 * fresh worker of its own (ADR-050), in the sealed realm
 * (`code-step-sealed-realm.ts`), whose only way out is this bridge.
 *
 * The bridge is an ALLOWLIST. It answers exactly three actions, the record
 * reads `record.list`, `record.read` and `record.aggregate`, each run by the
 * automation record handlers as a run started by the READER, so each read is
 * judged as the records API judges her: her table grants, her row rules, her
 * field permissions, a visitor's rules for a visitor (an app with no sign-in
 * included). Every other call (a write, `http`, an AI call, an email, a
 * connection, another automation, a template) is refused and ENDS the run
 * then, naming the action, whatever the code would have done with the refusal.
 * A read of a table the read model's `reads` does not name ends the run the
 * same way, naming the table: `reads` is a check against what the run read,
 * never a grant.
 *
 * Bounds, the engine's own: a time ceiling (the worker is terminated when it
 * passes), a number of record reads per run, and the size of the answer.
 */

import { Clock, Effect, MutableRef } from 'effect'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { transpileOrFailure } from './code'
import { createCodeLogCollector } from './code-log-collector'
import { timeoutMessage } from './code-step-protocol'
import { SEALED_MAX_ANSWER_LENGTH, SEALED_SIZE_LIMIT } from './code-step-sealed-realm'
import { runOnWorker } from './code-step-session'
import { handleRecordAggregate } from './record/aggregate'
import { servingOwnTablesOnly } from './record/outside-table-refusal'
import { handleRecordList, handleRecordRead } from './record/read'
import type { StepRequirements } from '../run/types'
import type { ActionTarget } from './code-step-protocol'
import type { ActionHandler, AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

/** The engine's time ceiling for one run of a read model's code. */
export const READ_MODEL_TIMEOUT_MS = 10_000
/** The record reads one run may make. */
export const MAX_READS_PER_RUN = 100
/** The rows one run may answer, and the size of their JSON. */
export const MAX_ROWS_PER_RUN = 10_000
export const MAX_ANSWER_BYTES = SEALED_MAX_ANSWER_LENGTH

/** The three actions the bridge answers: the record reads. */
const READS: Readonly<Record<string, ActionHandler>> = {
  list: servingOwnTablesOnly(handleRecordList),
  read: servingOwnTablesOnly(handleRecordRead),
  aggregate: servingOwnTablesOnly(handleRecordAggregate),
}

const ONLY_READS = 'a read model only reads records (record.list, record.read, record.aggregate)'

/** Who reads: a signed-in account, or a visitor. */
export type BridgeReader =
  { readonly signedOut: false; readonly userId: string } | { readonly signedOut: true }

/** One run's input: the read model's code and reads, its checked params, its reader. */
export interface ReadOnlyRunInput {
  readonly app: App
  readonly name: string
  readonly code: string
  readonly reads: readonly string[]
  readonly params: Readonly<Record<string, unknown>>
  readonly reader: BridgeReader
  /** The time ceiling, the engine's by default; a test may shorten it. */
  readonly timeoutMs?: number
}

/** How a run ended: its rows and the tables it read, or why it failed and the kind of failure. */
export type ReadOnlyRunOutcome =
  | {
      readonly ok: true
      readonly rows: readonly Readonly<Record<string, unknown>>[]
      readonly readTables: readonly string[]
      readonly durationMs: number
    }
  | {
      readonly ok: false
      readonly error: string
      readonly kind: ReadModelFailureKind
      readonly durationMs: number
    }

/**
 * The table a record read names, exactly as written, or `undefined` when its
 * props are no object or name no table as text. Never normalised: the handler
 * reads `table` as it is given (a list or a number turns into text there, and
 * one trims it), so only a name the check reads the same way may pass it.
 */
const tableOf = (props: unknown): string | undefined => {
  if (props === null || typeof props !== 'object' || Array.isArray(props)) return undefined
  const { table } = props as Readonly<Record<string, unknown>>
  return typeof table === 'string' && table !== '' ? table : undefined
}

/**
 * A failed run's kind, one kept run per read model and kind in an hour: an
 * action refused or a table read outside `reads` (each naming it), each of the
 * engine's limits, or an error the code threw (or anything else that ended it).
 */
export type ReadModelFailureKind =
  | `refused-action:${string}`
  | `undeclared-table:${string}`
  | 'limit:time'
  | 'limit:record-reads'
  | 'limit:rows'
  | 'limit:size'
  | 'threw'

/** A refused call: why, as the kept run says it, and its kind. */
export interface BridgeRefusal {
  readonly error: string
  readonly kind: ReadModelFailureKind
}

/**
 * Why a call is refused, ending the run, and its kind, or `undefined` for a
 * record read of a declared table, within the run's budget of reads.
 */
export const bridgeRefusalOf = (
  target: ActionTarget,
  props: Readonly<Record<string, unknown>> | undefined,
  run: { readonly reads: readonly string[]; readonly readsSoFar: number }
): BridgeRefusal | undefined => {
  if (target.kind === 'ref') {
    return {
      error: `context.actions.ref is refused: ${ONLY_READS}`,
      kind: 'refused-action:ref',
    }
  }
  const action = `${target.type}.${target.operator}`
  if (target.type !== 'record' || !Object.hasOwn(READS, target.operator)) {
    return { error: `${action} is refused: ${ONLY_READS}`, kind: `refused-action:${action}` }
  }
  const table = tableOf(props)
  if (table === undefined) {
    return {
      error: `${action} names no table, as text, of this read model's reads`,
      kind: `undeclared-table:`,
    }
  }
  if (!run.reads.includes(table)) {
    return {
      error: `${action} read table '${table}', which this read model's reads do not name`,
      kind: `undeclared-table:${table}`,
    }
  }
  return run.readsSoFar >= MAX_READS_PER_RUN
    ? {
        error: `the read model made more than ${String(MAX_READS_PER_RUN)} record reads in one run`,
        kind: 'limit:record-reads',
      }
    : undefined
}

/** Why a call is refused, ending the run, or `undefined` when it is a read the bridge answers. */
export const bridgeRefusal = (
  target: ActionTarget,
  props: Readonly<Record<string, unknown>> | undefined,
  run: { readonly reads: readonly string[]; readonly readsSoFar: number }
): string | undefined => bridgeRefusalOf(target, props, run)?.error

/** The limits as the kept run names them to the operator. */
const TIME_LIMIT = 'the read model ran longer than 10 seconds'
const ROWS_LIMIT = 'the read model answered more than 10,000 rows'

/** The run's code returned rows, one row, or nothing; anything else fails it, with its kind. */
export const rowsOfAnswer = (
  json: string
):
  | readonly Readonly<Record<string, unknown>>[]
  | { readonly error: string; readonly kind: ReadModelFailureKind } => {
  if (json.length > MAX_ANSWER_BYTES) return { error: SEALED_SIZE_LIMIT, kind: 'limit:size' }
  const value = JSON.parse(json) as unknown
  const isRow = (row: unknown): row is Record<string, unknown> =>
    row !== null && typeof row === 'object' && !Array.isArray(row)
  if (value === null) return []
  if (isRow(value)) return [value]
  if (!Array.isArray(value) || !value.every(isRow)) {
    return {
      error: 'the read model must return a list of rows (objects), or one row',
      kind: 'threw',
    }
  }
  return value.length > MAX_ROWS_PER_RUN ? { error: ROWS_LIMIT, kind: 'limit:rows' } : value
}

/** The run a read model's record reads are judged as: one its reader started by hand. */
const readerRun = (name: string, reader: BridgeReader): AutomationContext => ({
  name,
  id: `read-model:${name}`,
  startedByHand: true,
  readsMasked: true,
  ...(reader.signedOut ? { startedAsGuest: true as const } : { userId: reader.userId }),
})

/** A record read's props as the handler takes them: a record id read as text. */
const readProps = (
  props: Readonly<Record<string, unknown>> | undefined
): Readonly<Record<string, unknown>> => {
  const given = props ?? {}
  return typeof given['id'] === 'number' ? { ...given, id: String(given['id']) } : given
}

/** A record read the bridge answers, run by its handler as the reader's run. */
const answerRead =
  (
    input: ReadOnlyRunInput,
    runProgram: <A, E>(program: Effect.Effect<A, E, StepRequirements>) => Promise<A>,
    read: Readonly<MutableRef.MutableRef<readonly string[]>>
  ) =>
  (type: string, operator: string, props?: Readonly<Record<string, unknown>>): Promise<unknown> => {
    const handler = Object.hasOwn(READS, operator) ? READS[operator] : undefined
    if (type !== 'record' || handler === undefined) {
      return Promise.reject(new Error(`${type}.${operator} is refused: ${ONLY_READS}`))
    }
    // eslint-disable-next-line functional/no-expression-statements -- the run's tally of the tables it read, read back when it ends
    MutableRef.update(read, (tables) => [...tables, tableOf(props) ?? ''])
    const action = { name: `read-model:${operator}`, type, operator, props: readProps(props) }
    return runProgram(handler(action, input.app, readerRun(input.name, input.reader))).then(
      (answer) =>
        answer.status === 'success'
          ? (answer.output ?? {})
          : Promise.reject(new Error(answer.error ?? `record.${operator} failed`))
    )
  }

/** The run's outcome read off the worker's: its rows and the tables it read, or why it failed. */
const outcomeOf = (
  outcome: {
    readonly status: string
    readonly error?: string
    readonly output?: Readonly<Record<string, unknown>>
  },
  run: {
    readonly read: readonly string[]
    readonly refused: BridgeRefusal | undefined
    readonly timeoutMs: number
  },
  durationMs: number
): ReadOnlyRunOutcome => {
  if (outcome.status !== 'success') {
    const error = outcome.error ?? 'the read model failed'
    if (run.refused !== undefined) return { ok: false, ...run.refused, durationMs }
    if (error === timeoutMessage(run.timeoutMs)) {
      return { ok: false, error: TIME_LIMIT, kind: 'limit:time', durationMs }
    }
    const kind = error === SEALED_SIZE_LIMIT ? 'limit:size' : 'threw'
    return { ok: false, error, kind, durationMs }
  }
  const json = outcome.output?.['json']
  const rows = rowsOfAnswer(typeof json === 'string' ? json : 'null')
  if ('error' in rows) return { ok: false, error: rows.error, kind: rows.kind, durationMs }
  return { ok: true, rows, readTables: [...new Set(run.read)].toSorted(), durationMs }
}

/** Run a read model's code once, as its reader, on the read-only bridge. */
export const runReadOnlyCode = (
  input: ReadOnlyRunInput
): Effect.Effect<ReadOnlyRunOutcome, never, StepRequirements> =>
  Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis
    const elapsed = Effect.map(Clock.currentTimeMillis, (now) => Math.max(1, now - startedAt))
    const compiled = transpileOrFailure(input.code)
    if ('failure' in compiled) {
      const error = compiled.failure.error ?? 'the read model failed to compile'
      return { ok: false, error, kind: 'threw', durationMs: yield* elapsed } as const
    }
    const services = yield* Effect.context<StepRequirements>()
    const runProgram = (yield* AutomationFiberBridge).promiseRunner(services)
    // The run's own tally of the tables it read: its read set, and its reads budget.
    const read = MutableRef.make<readonly string[]>([])
    // The refusal that ended the run, if one did: its kind is kept with it.
    const refused = MutableRef.make<BridgeRefusal | undefined>(undefined)
    const refusedRef = `context.actions.ref is refused: ${ONLY_READS}`
    const timeoutMs = input.timeoutMs ?? READ_MODEL_TIMEOUT_MS
    const outcome = yield* runOnWorker({
      source: compiled.source,
      data: { inputData: {}, env: {}, run: { attempt: 1 }, params: input.params },
      sealed: true,
      quiet: true,
      timeoutMs,
      log: createCodeLogCollector().log,
      refuse: (target, props) => {
        const refusal = bridgeRefusalOf(target, props, {
          reads: input.reads,
          readsSoFar: MutableRef.get(read).length,
        })
        // eslint-disable-next-line functional/no-expression-statements -- the run's one refusal, read back when it ends
        if (refusal !== undefined) MutableRef.set(refused, refusal)
        return refusal?.error
      },
      dispatchers: {
        invokeTemplate: () => Promise.reject(new Error(refusedRef)),
        invokeNativeAction: answerRead(input, runProgram, read),
      },
    })
    const run = { read: MutableRef.get(read), refused: MutableRef.get(refused), timeoutMs }
    return outcomeOf(outcome, run, yield* elapsed)
  }).pipe(
    Effect.withSpan('automations.run-read-only-code', {
      attributes: { 'read-model.name': input.name },
    })
  )
