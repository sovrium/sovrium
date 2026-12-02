/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { agentWrites, tablesWrittenBy } from './open-trigger-service'
import {
  offeredTemplateVars,
  offersToAi,
  stepReferenceOf,
  stepWalkerOf,
  type StepWalker,
} from './reachable-steps-service'
import { rawTriggersOf } from './trigger-entries-service'

/**
 * Which automations an AI client can start without being offered them: those
 * with a `record` trigger on a table an AI client can write, whatever events
 * the trigger lists. A table is written by an AI client when:
 *
 *   - its `aiAccess` offers `create`, `update` or `delete` (no `operations`
 *     list offers all five);
 *   - an agent's tools write it: a record write on a table its tools name, or
 *     `code.runTypescript`, which may write any;
 *   - an action template or an automation offered with `aiAccess` can run a
 *     step writing it (a step naming it or naming its table by a template, a
 *     file attached to one of its records, a signing flow on it: see
 *     `tablesWrittenBy`; or a code step), through templates and calls too;
 *   - an automation an AI client can start, by this same reading, writes it.
 *
 * A failing run starts every `automation-failure` automation watching it, so
 * such a handler is started by an AI client too when it watches a run one can
 * start ({@link aiStartedRunsOf}): by name, an automation offered with
 * `aiAccess`, one started by an AI client (a record event, or this same
 * rule), or one called at any depth by those or by an offered template; with
 * no `automations` list, any run, while anything is offered to AI clients or
 * started by one. Its writes then start their tables' automations in turn, so
 * both readings grow together until a pass finds nothing new.
 *
 * Each table is named with the road an AI client writes it by, and each
 * handler with the run it watches, worded for a refusal. Pure.
 */

type Raw = Readonly<Record<string, unknown>>

/** An automation an AI client can start through a record event. */
export interface AiStartedAutomation {
  readonly name: string
  readonly table: string
  /** How an AI client writes the table, e.g. "its aiAccess offers create". */
  readonly road: string
}

/** An `automation-failure` automation an AI client starts, by making a run it watches fail. */
export interface AiStartedFailureHandler {
  readonly name: string
  /** The automation or action template whose failing run starts it. */
  readonly watched: string
  /** Why an AI client can start that run, e.g. "action template offered with aiAccess". */
  readonly road: string
}

/** Every automation an AI client starts without being offered it. */
export interface AiStartedRuns {
  readonly byRecord: readonly AiStartedAutomation[]
  readonly byFailure: readonly AiStartedFailureHandler[]
}

const WRITE_OPERATIONS = ['create', 'update', 'delete'] as const

const listOf = (app: Raw, key: string): readonly Raw[] => {
  const list = app[key]
  return Array.isArray(list) ? list.filter(isRecord) : []
}

const nameOf = (entry: Raw): string => String(entry['name'] ?? '(unnamed)')

/** The write a table's `aiAccess` offers, or `undefined`. */
const offeredWrite = (table: Raw): string | undefined => {
  const access = table['aiAccess']
  if (!offersToAi(access)) return undefined
  const operations = isRecord(access) ? access['operations'] : undefined
  if (!Array.isArray(operations)) return 'its aiAccess offers every operation'
  const write = WRITE_OPERATIONS.find((operation) => operations.includes(operation))
  return write === undefined ? undefined : `its aiAccess offers ${write}`
}

/** Whether steps write `table` (`tablesWrittenBy`): naming it or a table by a template, or running code. */
const stepsWrite = (app: Raw, steps: readonly Raw[], table: string): boolean =>
  steps.some(
    (step) =>
      step['type'] === 'code' ||
      tablesWrittenBy(app, step).some((named) => named === table || named.includes('{{'))
  )

/** The tables an automation's record triggers fire on. */
const triggerTablesOf = (automation: Raw): readonly string[] =>
  rawTriggersOf(automation)
    .filter((trigger) => trigger['type'] === 'record' && typeof trigger['table'] === 'string')
    .map((trigger) => String(trigger['table']))

interface Reading {
  readonly app: Raw
  readonly tables: ReadonlyMap<string, Raw>
  /** The steps of every automation, by name, through templates and calls. */
  readonly stepsOf: ReadonlyMap<string, readonly Raw[]>
  /** The offered templates and automations, each with the steps it can run. */
  readonly offered: readonly OfferedRoot[]
}

/** A template or automation offered with `aiAccess`, and the steps it can run. */
interface OfferedRoot {
  readonly kind: 'template' | 'automation'
  readonly name: string
  /** How a refusal names it as a writer of a table. */
  readonly label: string
  readonly steps: readonly Raw[]
}

const readingOf = (app: Raw, walker: StepWalker): Reading => {
  const automations = listOf(app, 'automations')
  const stepsOf = new Map(
    automations.map((automation) => [
      nameOf(automation),
      walker.fromAutomation(automation).map((reached) => reached.step),
    ])
  )
  const templates = listOf(app, 'actions')
    .filter((template) => offersToAi(template['aiAccess']))
    .map((template) => ({
      kind: 'template' as const,
      name: nameOf(template),
      label: `template '${nameOf(template)}' offered to AI clients writes it`,
      steps: walker
        .fromTemplate(template, offeredTemplateVars(template))
        .map((reached) => reached.step),
    }))
  const offeredAutomations = automations
    .filter((automation) => offersToAi(automation['aiAccess']))
    .map((automation) => ({
      kind: 'automation' as const,
      name: nameOf(automation),
      label: `automation '${nameOf(automation)}' offered to AI clients writes it`,
      steps: stepsOf.get(nameOf(automation)) ?? [],
    }))
  return {
    app,
    tables: new Map(listOf(app, 'tables').map((table) => [nameOf(table), table])),
    stepsOf,
    offered: [...templates, ...offeredAutomations],
  }
}

/** What a pass has found: the automations started through a record event, and the failure handlers. */
interface Found {
  readonly byRecord: ReadonlyMap<string, AiStartedAutomation>
  readonly byFailure: ReadonlyMap<string, AiStartedFailureHandler>
}

const isStarted = (found: Found, name: string): boolean =>
  found.byRecord.has(name) || found.byFailure.has(name)

/** How an AI client writes `table`, given the automations already found started by one. */
const roadTo = (reading: Reading, table: string, found: Found): string | undefined => {
  const declared = reading.tables.get(table)
  const ownAccess = declared === undefined ? undefined : offeredWrite(declared)
  if (ownAccess !== undefined) return ownAccess
  const agent = listOf(reading.app, 'agents').find((candidate) => agentWrites(candidate, table))
  if (agent !== undefined) return `agent '${nameOf(agent)}' writes it`
  const offered = reading.offered.find((root) => stepsWrite(reading.app, root.steps, table))
  if (offered !== undefined) return offered.label
  const writer = [...found.byRecord.keys(), ...found.byFailure.keys()].find((name) =>
    stepsWrite(reading.app, reading.stepsOf.get(name) ?? [], table)
  )
  return writer === undefined
    ? undefined
    : `automation '${writer}', started by an AI client, writes it`
}

/** The automations `steps` call, at any depth (a call by a template naming every automation). */
const calledBy = (reading: Reading, steps: readonly Raw[]): readonly string[] =>
  steps.flatMap((step) => {
    const reference = stepReferenceOf(step)
    if (reference?.kind === 'automation') return [reference.name]
    return reference?.kind === 'every-automation' ? [...reading.stepsOf.keys()] : []
  })

/** The runs an AI client can start that a handler may name, each with why, the first reason kept. */
const watchableRuns = (reading: Reading, found: Found): ReadonlyMap<string, string> => {
  const own: readonly (readonly [string, string])[] = [
    ...reading.offered
      .filter((root) => root.kind === 'automation')
      .map((root) => [root.name, 'automation offered with aiAccess'] as const),
    ...[...found.byRecord.values()].map(
      (entry) =>
        [entry.name, `started by an AI client through a record event on '${entry.table}'`] as const
    ),
    ...[...found.byFailure.values()].map(
      (entry) => [entry.name, `started by an AI client when '${entry.watched}' fails`] as const
    ),
  ]
  const callers = [
    ...own.map(([name]) => ({
      steps: reading.stepsOf.get(name) ?? [],
      label: `automation '${name}'`,
    })),
    ...reading.offered
      .filter((root) => root.kind === 'template')
      .map((root) => ({
        steps: root.steps,
        label: `action template '${root.name}' offered with aiAccess`,
      })),
  ]
  const called = callers.flatMap(({ steps, label }) =>
    calledBy(reading, steps).map((name) => [name, `called by ${label}`] as const)
  )
  return new Map([...own, ...called].toReversed())
}

/** The run an unfiltered handler watches that an AI client can start: an offered template first. */
const anyWatchableRun = (
  reading: Reading,
  watchable: ReadonlyMap<string, string>
): { readonly watched: string; readonly road: string } | undefined => {
  const template = reading.offered.find((root) => root.kind === 'template')
  if (template !== undefined) {
    return { watched: template.name, road: 'action template offered with aiAccess' }
  }
  const [first] = watchable
  return first === undefined ? undefined : { watched: first[0], road: first[1] }
}

/** The failure handler `automation` is, when one of its failure triggers watches a run an AI client can start. */
const failureHandlerOf = (
  reading: Reading,
  automation: Raw,
  watchable: ReadonlyMap<string, string>
): AiStartedFailureHandler | undefined => {
  const watching = rawTriggersOf(automation)
    .filter((trigger) => trigger['type'] === 'automation-failure')
    .map((trigger) => {
      const listed = trigger['automations']
      if (!Array.isArray(listed)) return anyWatchableRun(reading, watchable)
      const watched = listed.map(String).find((name) => watchable.has(name))
      return watched === undefined ? undefined : { watched, road: watchable.get(watched) ?? '' }
    })
    .find((entry) => entry !== undefined)
  return watching === undefined ? undefined : { name: nameOf(automation), ...watching }
}

/** Both readings, grown until a pass finds no new automation. */
const startedFrom = (reading: Reading, found: Found): Found => {
  const pending = listOf(reading.app, 'automations').filter(
    (automation) => !isStarted(found, nameOf(automation))
  )
  const byRecord = pending.flatMap((automation) =>
    triggerTablesOf(automation).flatMap((table) => {
      const road = roadTo(reading, table, found)
      return road === undefined ? [] : [{ name: nameOf(automation), table, road }]
    })
  )
  const watchable = watchableRuns(reading, found)
  const byFailure = pending
    .filter((automation) => !byRecord.some((entry) => entry.name === nameOf(automation)))
    .flatMap((automation) => {
      const handler = failureHandlerOf(reading, automation, watchable)
      return handler === undefined ? [] : [handler]
    })
  if (byRecord.length === 0 && byFailure.length === 0) return found
  return startedFrom(reading, {
    byRecord: new Map([
      ...found.byRecord,
      ...byRecord.toReversed().map((entry) => [entry.name, entry] as const),
    ]),
    byFailure: new Map([
      ...found.byFailure,
      ...byFailure.map((entry) => [entry.name, entry] as const),
    ]),
  })
}

/**
 * Every automation of `app` an AI client can start without being offered it:
 * through a record event on a table it writes (with that table and the road),
 * and through the failure of a run it can start (with that run and why).
 */
export const aiStartedRunsOf = (app: unknown): AiStartedRuns => {
  if (!isRecord(app)) return { byRecord: [], byFailure: [] }
  const found = startedFrom(readingOf(app, stepWalkerOf(app)), {
    byRecord: new Map(),
    byFailure: new Map(),
  })
  return { byRecord: [...found.byRecord.values()], byFailure: [...found.byFailure.values()] }
}

/**
 * Every automation of `app` an AI client can start through a record event on
 * a table it writes, with that table and the road it writes it by.
 */
export const aiStartedAutomationsOf = (app: unknown): readonly AiStartedAutomation[] =>
  aiStartedRunsOf(app).byRecord
