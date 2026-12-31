/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The write-only values a run carries, found where a record step puts them.
 *
 * A run reads a write-only field unchanged — a record step nobody started sees
 * it, and a later step templates it on — but what the run RECORDS is read by
 * people, so the value is masked there, as a resolved `$env` secret is. A
 * record step names its table in `props.table`, so its write-only fields are
 * known: their values are taken from the fields it wrote (`fields`,
 * `records[].fields`) and from the records it answered (`record`, `records[]`,
 * at the top level and under `fields`).
 *
 * A record does not stay where its step put it: a loop gathers its items'
 * outputs, a path its branch's, a called automation returns what it read, a
 * form or a webhook hands the run the answer it was sent. So every value held
 * under the NAME of any write-only field, at any depth, is masked as well
 * ({@link writeOnlyValuesIn}) — a name shared with a readable field of another
 * table is masked too, the safe direction.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  writeOnlyColumnsOf,
  writeOnlyFieldNames,
} from '@/domain/models/app/tables/write-only-field-service'
import { redactSecretsInValue, runHistorySecretValues } from '../redact-secrets'
import { runSecretValues } from './secret-props'
import type { ActionIdentity } from './action-identity'
import type { App } from '@/domain/models/app'
import type { RunWord } from '@/domain/models/app/automations/run-withheld-values-service'

/** The string values `row` holds at `names`, at its top level and under `fields`. */
const valuesIn = (row: unknown, names: readonly string[]): readonly string[] => {
  if (!isRecord(row)) return []
  const nested = isRecord(row['fields']) ? row['fields'] : {}
  return names.flatMap((name) =>
    [row[name], nested[name]].filter(
      (value): value is string => typeof value === 'string' && value !== ''
    )
  )
}

/** How deep a value is searched for write-only names: a run's data is never nested deeper. */
const MAX_DEPTH = 12

/** The names any table of the app declares write-only. */
const writeOnlyNamesOf = (app: App): ReadonlySet<string> =>
  new Set([...writeOnlyColumnsOf(app).values()].flatMap((names) => [...names]))

const stringsUnder = (
  value: unknown,
  names: ReadonlySet<string>,
  depth: number
): readonly string[] => {
  if (depth > MAX_DEPTH) return []
  if (Array.isArray(value)) return value.flatMap((item) => stringsUnder(item, names, depth + 1))
  if (!isRecord(value)) return []
  return Object.entries(value).flatMap(([key, held]) =>
    names.has(key) && typeof held === 'string' && held !== ''
      ? [held]
      : stringsUnder(held, names, depth + 1)
  )
}

/**
 * Every non-empty string `value` holds, at any depth, under the name of a
 * field some table declares write-only — whatever carried it there.
 */
export const writeOnlyValuesIn = (app: App, value: unknown): readonly string[] => {
  const names = writeOnlyNamesOf(app)
  return names.size === 0 ? [] : [...new Set(stringsUnder(value, names, 0))]
}

/** The rows a record step's value names: a `record`, a `records` list, a `fields` map. */
const rowsOf = (value: unknown): readonly unknown[] => {
  if (!isRecord(value)) return []
  const records = Array.isArray(value['records']) ? (value['records'] as readonly unknown[]) : []
  return [value, value['record'], ...records]
}

/**
 * The write-only values one step carries — in the props it was given and in
 * the output it answered: a record step's own table's fields, and for any step
 * every value held under a write-only name ({@link writeOnlyValuesIn}).
 */
export const writeOnlyValuesOfStep = (
  app: App,
  step: { readonly type: string; readonly props?: Readonly<Record<string, unknown>> | undefined },
  output: unknown
): readonly string[] => {
  const carried = writeOnlyValuesIn(app, [step.props, output])
  const table = step.props?.['table']
  if (step.type !== 'record' || typeof table !== 'string') return carried
  const names = writeOnlyFieldNames(app, table)
  const own = [...rowsOf(step.props), ...rowsOf(output)].flatMap((row) => valuesIn(row, names))
  return [...new Set([...own, ...carried])]
}

/**
 * The spellings a value takes once a step serialises it without changing it:
 * itself, and its JSON-string and URL-component escapes where they differ. A
 * value with a quote or a backslash carried inside a JSON text an `http` step
 * was answered, or a value in a query string, otherwise matches no secret.
 */
const spellingsOf = (secret: string): readonly string[] => {
  const json = JSON.stringify(secret).slice(1, -1)
  const url = encodeURIComponent(secret)
  return [secret, ...(json === secret ? [] : [json]), ...(url === secret ? [] : [url])]
}

/**
 * `value` with every one of `secrets` painted over with `***`, in every string
 * it holds — in its escaped spellings too ({@link spellingsOf}). A value a step
 * transformed otherwise (base64, a hash, a case change) is not recognised.
 */
export const maskValues = <T>(value: T, secrets: readonly string[]): T =>
  secrets.length === 0
    ? value
    : (redactSecretsInValue(
        value,
        Object.fromEntries(
          secrets.flatMap(spellingsOf).map((secret, index) => [String(index), secret])
        )
      ) as T)

/** Every record step of an action tree (paths and loops included), by name, with its table. */
const recordStepTables = (node: unknown): ReadonlyArray<readonly [string, string]> => {
  if (Array.isArray(node)) return node.flatMap(recordStepTables)
  if (!isRecord(node)) return []
  const { props } = node
  const table = isRecord(props) ? props['table'] : undefined
  const own =
    node['type'] === 'record' && typeof table === 'string' && typeof node['name'] === 'string'
      ? [[node['name'], table] as const]
      : []
  return [...own, ...Object.values(node).flatMap(recordStepTables)]
}

/** The record steps of an automation, by step name, mapped to the table each reads. */
const recordStepTablesOf = (app: App, automationName: string): ReadonlyMap<string, string> => {
  const automation = app.automations?.find((candidate) => candidate.name === automationName)
  return new Map(recordStepTables(automation?.actions).toReversed())
}

/**
 * Every write-only value the record steps of a finished run answered, read
 * from its outputs by step name — what its answer (a webhook's, an MCP tool's)
 * must not carry, to any reader.
 */
export const writeOnlyValuesOfRun = (
  app: App,
  automationName: string,
  actions: Readonly<Record<string, unknown>>
): readonly string[] => {
  const tables = recordStepTablesOf(app, automationName)
  const own = Object.entries(actions).flatMap(([stepName, output]) => {
    const table = tables.get(stepName)
    return table === undefined
      ? []
      : writeOnlyValuesOfStep(app, { type: 'record', props: { table } }, output)
  })
  return [...new Set([...own, ...writeOnlyValuesIn(app, actions)])]
}

/** A step as a run records it: its identity, and the props it was given. */
export type RecordedStep = ActionIdentity & {
  readonly props?: Readonly<Record<string, unknown>> | undefined
}

/**
 * What {@link runValuesToMask} reads of a run: the steps it recorded, with
 * their live outputs by step name (`actions`), what it was handed
 * (`triggerData`), what the runs it called read (`called`, the chain's
 * ledger), and the write-only values of the step being recorded, not yet
 * among `steps` (`current`).
 */
export interface RunValuesSource {
  readonly automationName: string
  /** Absent when only the outputs are kept: the values are then read by step name. */
  readonly steps?: ReadonlyArray<RecordedStep> | undefined
  readonly actions: Readonly<Record<string, unknown>>
  readonly triggerData?: unknown
  readonly called: readonly string[]
  readonly current?: readonly string[] | undefined
  /** What the run's `$env` values resolve from, its store values included (`run-environment.ts`). */
  readonly variableEnv?: Readonly<Record<string, string | undefined>> | undefined
}

/**
 * Every value a run masks for a reader, in one list: the only place its
 * classes are named, in this order —
 *
 *  1. the secrets earlier steps answered ({@link runSecretValues}), a minted
 *     client secret;
 *  2. the write-only values each record step wrote or read
 *     ({@link writeOnlyValuesOfStep}; by step name when no steps are given,
 *     {@link writeOnlyValuesOfRun});
 *  3. every value held under a write-only name in what the steps answered or
 *     the run was handed ({@link writeOnlyValuesIn});
 *  4. what the runs it called read;
 *  5. the step being recorded's own write-only values;
 *  6. the `$env` values and the literal connection secrets the run history
 *     hides ({@link runHistorySecretValues}).
 *
 * The step records and an approval request's message mask all six. The run's
 * last output is the answer to the caller who started the run, not a record:
 * `forCaller` leaves out the values the run produced for that caller on
 * purpose (classes 1 and 6), and it is never given the trigger data the caller
 * sent.
 */
export const runValuesToMask = (
  app: App,
  run: RunValuesSource,
  options: { readonly forCaller?: boolean } = {}
): readonly string[] => {
  const forCaller = options.forCaller === true
  const { steps, actions } = run
  const answered = forCaller || steps === undefined ? [] : runSecretValues(steps, actions)
  const recorded =
    steps === undefined
      ? writeOnlyValuesOfRun(app, run.automationName, actions)
      : steps.flatMap((step) => writeOnlyValuesOfStep(app, step, actions[step.name]))
  const declared = forCaller
    ? []
    : runHistorySecretValues(app.env, run.variableEnv ?? {}, app.connections)
  return [
    ...new Set([
      ...answered,
      ...recorded,
      ...writeOnlyValuesIn(app, [actions, run.triggerData]),
      ...run.called,
      ...(run.current ?? []),
      ...declared,
    ]),
  ]
}

/** The field names `reveal` (`table.field` entries) names on `table`. */
const namedFieldsOf = (reveal: readonly string[], table: string): ReadonlySet<string> =>
  new Set(
    reveal
      .filter((entry) => entry.startsWith(`${table}.`))
      .map((entry) => entry.slice(table.length + 1))
  )

/**
 * The write-only values a webhook answer may carry to the machine its trigger
 * authenticated, for a trigger naming `reveal` (`table.field` entries): what
 * the run's OWN record steps read under a named field of the named table.
 *
 * Masking wins a tie: a value also held where it stays masked — under a
 * write-only field nobody named, read by a record step or carried anywhere in
 * the run's outputs, or returned by a called automation (`called`, the chain's
 * ledger) — is never in the set, so a callee's read is never revealed, even
 * from a named field.
 */
export const revealableWriteOnlyValues = (
  app: App,
  automationName: string,
  input: {
    readonly actions: Readonly<Record<string, unknown>>
    readonly reveal: readonly string[]
    readonly called: readonly string[]
  }
): ReadonlySet<string> => {
  if (input.reveal.length === 0) return new Set()
  const tables = recordStepTablesOf(app, automationName)
  const reads = Object.entries(input.actions).flatMap(([stepName, output]) => {
    const table = tables.get(stepName)
    if (table === undefined) return []
    const named = namedFieldsOf(input.reveal, table)
    const fields = writeOnlyFieldNames(app, table)
    const rows = rowsOf(output)
    return [
      {
        named: rows.flatMap((row) =>
          valuesIn(
            row,
            [...named].filter((f) => fields.includes(f))
          )
        ),
        unnamed: rows.flatMap((row) =>
          valuesIn(
            row,
            fields.filter((f) => !named.has(f))
          )
        ),
      },
    ]
  })
  const namedNames = new Set(input.reveal.map((entry) => entry.slice(entry.indexOf('.') + 1)))
  const unnamedNames = new Set([...writeOnlyNamesOf(app)].filter((n) => !namedNames.has(n)))
  const masked = new Set([
    ...reads.flatMap((read) => read.unnamed),
    ...stringsUnder(input.actions, unnamedNames, 0),
    ...input.called,
  ])
  return new Set(reads.flatMap((read) => read.named).filter((value) => !masked.has(value)))
}

/**
 * `value` — a run's trigger data as a reader is shown it — with every value it
 * holds under a write-only name masked. The stored copy is left whole: a run
 * that resumes from a wait reads it back, and must still hand the value on.
 */
export const withWriteOnlyValuesMasked = (app: App, value: unknown): unknown =>
  maskValues(value, writeOnlyValuesIn(app, value))

/**
 * A run's trigger data with every value an in-process start handed it
 * ({@link WriteOnlyInheritance.handed}) masked: what a row that keeps no list
 * of them stores (the fallback insert of an ended run). A row that may still
 * go on keeps the data whole and the list beside it (`handed-values.ts`).
 */
export const withHandedMasked = <T>(
  triggerData: T,
  writeOnly: Pick<WriteOnlyInheritance, 'handed'> | undefined
): T => maskValues(triggerData, writeOnly?.handed ?? [])

/**
 * The write-only values the runs a run called had read, gathered as each call
 * returns. What a callee hands back carries them under any name — a `token`, a
 * sentence — so the caller's history masks them by value, like a value it read
 * itself. One ledger serves a whole call chain, so what a grandchild read is
 * masked in every run it travelled up through.
 */
export interface CalledWriteOnlyValues {
  /** Note the write-only values a called run read. */
  readonly record: (values: readonly string[]) => void
  /** Every value noted so far. */
  readonly values: () => readonly string[]
  /**
   * Note the password an account of the chain is being opened with. Kept apart:
   * a run may still answer it to the caller that started it (`account-passwords.ts`).
   */
  readonly recordPassword: (password: string) => void
  /** Every password noted so far. */
  readonly passwords: () => readonly string[]
  readonly tookPassword?: () => boolean // in the run it serves (`run-word.ts#ledgerOfRun`)
}

/** A fresh, empty ledger for a run started by its trigger (a callee shares its caller's). */
export const createCalledWriteOnlyValues = (): CalledWriteOnlyValues => {
  // A mutable set is the point: each call notes what its run read as the caller
  // goes on, and every later step record of the chain masks it.
  const noted = new Set<string>()
  const opened = new Set<string>()
  return {
    record: (values) => {
      // eslint-disable-next-line functional/immutable-data -- the chain's ledger; see above
      values.forEach((value) => noted.add(value))
    },
    values: () => [...noted],
    recordPassword: (password) => {
      // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- the chain's ledger; see above
      opened.add(password)
    },
    passwords: () => [...opened],
  }
}

/**
 * What a called run inherits from the run that called it about write-only
 * values: whether it may read them — never when the chain began with a person's
 * gesture, since a hand-started run reads as that person — and the ledger the
 * chain notes them in.
 */
export interface WriteOnlyInheritance {
  readonly blind: boolean
  readonly called: CalledWriteOnlyValues
  /**
   * The `table.field` names a run started by hand reads as stored, its manual
   * trigger's `revealWriteOnly` (`manual-reveal.ts`). Given only by the start
   * road that checked the starter's role; a called run's inheritance never
   * carries it, nor does a resumed or replayed run.
   */
  readonly reveal?: ReadonlySet<string> | undefined
  /** The road the reveal was asked over, for its audit entry: an MCP tool; else the API. */
  readonly revealedOver?: 'mcp' | undefined
  /**
   * The values the run that asked for this one in process held masked when it
   * asked: what it read or was handed, its ledger included. This run's records
   * mask them as their own (`step-record.ts`, its stored trigger data), while
   * its steps use them whole. Kept apart from `called` on purpose: a handed
   * value is not one this run read, so it may still answer it to the run that
   * asked, and the ledger keeps flowing one way. Handed on down the chain.
   */
  readonly handed?: readonly string[] | undefined
  readonly before?: RunWord | undefined // what a run going on, or replayed, said so far: its own
}
