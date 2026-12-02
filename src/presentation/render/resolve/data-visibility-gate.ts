/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The DATA pass of component visibility: removes every component whose
 * `visibility.data` gate is not met for this reader, with its subtree.
 *
 * ─── TWO HALVES, BECAUSE THE PRUNE IS SYNCHRONOUS ──────────────────────────
 *
 * Every other gate is a pure function of the request, so it runs inside the
 * synchronous prune (`visibility-filter.ts`). This one needs a read. So the
 * answers are read FIRST ({@link resolveDataGateAnswers}, over the tree the
 * other gates already kept, so a component they removed costs no read), and
 * the prune ({@link applyDataVisibilityGate}) then only looks them up.
 *
 * ─── ASKED AS THE READER ───────────────────────────────────────────────────
 *
 * Each question is the reader's own list of the table with the filter, one row
 * at most, through the read every server-drawn list goes through
 * (`readRowsForCaller`): her table permission, her row rules, her grants. A
 * record she may not read is never counted.
 *
 * ─── FAILS CLOSED, IN BOTH POLARITIES ──────────────────────────────────────
 *
 * When she may not ask the question (the table is closed to her, the filter
 * names a field she may not read or reads masked, a `$currentUser` value is
 * asked of a visitor) or the read fails, there is NO answer, and a gate with no
 * answer is absent whether `exists` is true or false. Drawing the `exists:
 * false` half there would turn "you may not know" into "there is none".
 *
 * ─── ONE READ PER QUESTION ─────────────────────────────────────────────────
 *
 * Two gates asking the same `(table, filter)` (the two halves of one choice)
 * share one read. The answers live for one request only; a read of the
 * request's server may still be kept under the rules every page read is kept
 * under, which a write to the table moves.
 */

import {
  callerReaderFromSession,
  callerTableGate,
} from '@/domain/models/app/tables/caller-record-gate-service'
import { isSystemFieldName } from '@/domain/models/app/tables/system-fields'
import { logError } from '@/infrastructure/logging/logger'
import { renderDateClock } from '@/presentation/render/page/render-clock'
import { gateCommandRows } from './command-row-gate'
import { isComponentReferenceNode } from './component-reference'
import { componentFields, synthesizedComponent, tableBindingOf } from './component-rewrite'
import { componentEntryLists, templateListsOf } from './component-slot-walk'
import { resolveCurrentUserFilters } from './current-user-filter-pass'
import { scopeTablesOf } from './current-user-resolver'
import { UNAUTHORIZED, type DataSourceDb } from './data-source-contracts'
import { mountedOperatorRead, NO_OPERATOR } from './mounted-operator-read'
import { readsOutside, type OutsideReadingDb } from './outside-rows-guard'
import { restrictedColumnsForReader } from './reader-row-admission'
import { readRowsForCaller } from './record-read-gate'
import { bindRouteParams } from './route-param-binding'
import { extractVisibility, pruneNodes } from './visibility-filter'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'
import type { DataVisibility } from '@/domain/models/app/pages/components/visibility-data'

/**
 * Whether a record matches, per question. A question with no entry has no
 * answer this reader may be given, and its gate is never met.
 */
export type DataGateAnswers = ReadonlyMap<string, boolean>

/** The request a question is asked in. */
export interface DataGateRequest {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly cookies: Readonly<Record<string, string>> | undefined
  readonly db: DataSourceDb
  readonly routeParams: Readonly<Record<string, string>>
}

/** A node's `visibility.data` gate, from either position a visibility block is read at. */
const dataGateOf = (node: unknown): DataVisibility | undefined => {
  const visibility = extractVisibility(node) as { readonly data?: unknown } | undefined
  const data = visibility?.data
  return typeof data === 'object' &&
    data !== null &&
    typeof (data as DataVisibility).table === 'string'
    ? (data as DataVisibility)
    : undefined
}

/** The key two gates asking the same question share: the table and the filter as written. */
export const dataQuestionKey = (gate: DataVisibility): string =>
  JSON.stringify([gate.table, gate.filter ?? []])

/** The entries at the end of one template path of a node (a card template, a specimen's component). */
const entriesAt = (node: unknown, path: readonly string[]): readonly unknown[] => {
  const value = path.reduce<unknown>(
    (current, key) =>
      typeof current === 'object' && current !== null
        ? (current as Readonly<Record<string, unknown>>)[key]
        : undefined,
    node
  )
  if (Array.isArray(value)) return value
  return typeof value === 'object' && value !== null ? [value] : []
}

/**
 * Every data gate in `nodes`, at every position the prune walks: `children`,
 * each slot, each breakpoint's `children` and each card template. A component
 * reference has no subtree here (references are inlined before these passes).
 */
export function collectDataGates(nodes: readonly unknown[]): readonly DataVisibility[] {
  return nodes.flatMap((node) => {
    if (typeof node !== 'object' || node === null) return []
    if (isComponentReferenceNode(node)) return []
    const own = dataGateOf(node)
    const { type } = componentFields(node)
    const lists = [
      ...componentEntryLists(node as Component),
      ...templateListsOf(typeof type === 'string' ? type : '').map((path) => entriesAt(node, path)),
    ]
    return [
      ...(own === undefined ? [] : [own]),
      ...commandRowGates(node),
      ...lists.flatMap(collectDataGates),
    ]
  })
}

/** A list of plain rows, or none. */
const rowsOf = (value: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(value) ? (value as readonly Readonly<Record<string, unknown>>[]) : []

/**
 * The gates of a `command`'s authored groups and items: rows, not components,
 * judged by the prune as components are (`command-row-gate.ts`).
 */
const commandRowGates = (node: object): readonly DataVisibility[] => {
  const { type, groups } = node as { readonly type?: unknown; readonly groups?: unknown }
  if (type !== 'command') return []
  return rowsOf(groups)
    .flatMap((group) => [group, ...rowsOf(group['items'])])
    .flatMap((row) => {
      const gate = dataGateOf(row)
      return gate === undefined ? [] : [gate]
    })
}

/** The fields one filter names. */
const fieldsNamed = (filter: readonly DataFilter[]): readonly string[] =>
  filter.map((condition) => condition.field)

/**
 * The filter with every request value concrete: `$param.<name>` the matched
 * segment, `$currentUser.*` the reader's own value, a relative date the day of
 * the request. `undefined` when a value names the reader and there is none.
 */
async function concreteFilter(
  gate: DataVisibility,
  request: DataGateRequest
): Promise<readonly DataFilter[] | undefined> {
  if (gate.filter === undefined) return []
  const host = synthesizedComponent({
    type: 'container',
    dataSource: { table: gate.table, filter: gate.filter },
  })
  const resolved = await resolveCurrentUserFilters(bindRouteParams(host, request.routeParams), {
    clock: renderDateClock(),
    tables: request.app.tables,
    session: request.session,
    cookies: request.cookies,
    db: request.db,
    scopeTables: scopeTablesOf(request.app),
  })
  if (resolved === UNAUTHORIZED) return undefined
  return tableBindingOf(resolved)?.filter ?? []
}

/**
 * Whether the reader may ask a question of `tableName` filtered on `fields`:
 * the table is open to her and every field is one she reads whole. A field she
 * may not read, or reads masked, would let a page of gates read it value by
 * value; it is never dropped from the filter, which would widen the match.
 */
async function mayAsk(
  tableName: string,
  fields: readonly string[],
  request: GateReader
): Promise<boolean> {
  const { app, session, db } = request
  const table = (app.tables ?? []).find((candidate) => candidate.name === tableName)
  if (table === undefined) return false
  const reader = callerReaderFromSession(session, app)
  const gate = callerTableGate(app, tableName, reader, db.unlockedReadPasswords)
  if (gate.kind === 'refused') return false
  // A table her records list admits no row of answers her as one that does not
  // exist (a 404, as the records API answers it), and so does a list whose
  // admission could not be read: no answer, rather than "none matches".
  const { admission } = await db.readReaderRows(app, tableName, session)
  if (admission.kind === 'no-row') return false
  const declared = new Set(table.fields.map((field) => field.name))
  if (fields.some((field) => !declared.has(field) && !isSystemFieldName(field))) return false
  const restricted = await restrictedColumnsForReader({
    app,
    tableName,
    session,
    db,
    plan: gate.plan,
  })
  const masked = gate.plan?.maskedColumns ?? new Set<string>()
  return fields.every((field) => !restricted.has(field) && !masked.has(field))
}

/** Who a question of `tableName` is asked for, on which app and through which readers. */
type GateReader = Pick<DataGateRequest, 'app' | 'session' | 'db'>

/**
 * The reader a question of `tableName` is answered for, or `undefined` when
 * no read could answer it. The read every list goes through answers "no row"
 * when it cannot be made at all (a mounted console with no operator, an
 * outside table with no reader of its rows): for a gate that is no answer,
 * never "none matches". On a mounted console, the operator, on the host app.
 */
function gateReaderFor(tableName: string, request: DataGateRequest): GateReader | undefined {
  const { app, session, db } = request
  const operator = mountedOperatorRead({ app, tableName, session, db })
  if (operator === NO_OPERATOR) return undefined
  const reader: GateReader = operator ?? { app, session, db }
  const outside = readsOutside({ app: reader.app, tableName })
  if (outside && (reader.db as OutsideReadingDb).readOutsideRows === undefined) return undefined
  return reader
}

/** One question, answered as the reader, or `undefined` when she may not be answered. */
async function answerOne(
  gate: DataVisibility,
  request: DataGateRequest
): Promise<boolean | undefined> {
  const filter = await concreteFilter(gate, request)
  if (filter === undefined) return undefined
  const reader = gateReaderFor(gate.table, request)
  if (reader === undefined) return undefined
  if (!(await mayAsk(gate.table, fieldsNamed(gate.filter ?? []), reader))) return undefined
  const { rows } = await readRowsForCaller({
    ...reader,
    tableName: gate.table,
    query: { filter, fields: ['id'], pageSize: 1, page: 1 },
  })
  return rows.length > 0
}

/** {@link answerOne}, a failed read answering nothing rather than "no record". */
const answerOrNothing = (
  gate: DataVisibility,
  request: DataGateRequest
): Promise<boolean | undefined> =>
  answerOne(gate, request).catch((error: unknown) => {
    // A failed read is no answer: the gate stays closed in both polarities, so
    // "the read failed" never reads as "no record matches".
    logError(`[pages] visibility.data: the read of "${gate.table}" failed`, error)
    return undefined
  })

/**
 * Answer every distinct data question of `components`, once each, as the
 * reader. Run over the tree the other gates kept.
 */
export async function resolveDataGateAnswers(
  components: Page['components'],
  request: DataGateRequest
): Promise<DataGateAnswers> {
  if (!components || components.length === 0) return new Map()
  const questions = new Map(
    collectDataGates(components).map((gate) => [dataQuestionKey(gate), gate])
  )
  if (questions.size === 0) return new Map()
  const answered = await Promise.all(
    [...questions].map(async ([key, gate]) => [key, await answerOrNothing(gate, request)] as const)
  )
  return new Map(
    answered.flatMap(([key, answer]) => (answer === undefined ? [] : [[key, answer] as const]))
  )
}

/** Whether a node's data gate is met; a node carrying none always is. */
const isDataGateMet = (node: unknown, answers: DataGateAnswers): boolean => {
  if (typeof node !== 'object' || node === null || isComponentReferenceNode(node)) return true
  const gate = dataGateOf(node)
  if (gate === undefined) return true
  const matched = answers.get(dataQuestionKey(gate))
  if (matched === undefined) return false
  return matched === (gate.exists ?? true)
}

/** A `visibility` block less its `data` gate; `undefined` when nothing else is left. */
const withoutData = (visibility: Readonly<Record<string, unknown>>): object | undefined => {
  const rest = Object.fromEntries(Object.entries(visibility).filter(([key]) => key !== 'data'))
  return Object.keys(rest).length === 0 ? undefined : rest
}

/** `holder` with its `visibility` less the `data` gate, by reference when it carries none. */
const strippedVisibility = <T extends object>(holder: T): T => {
  const { visibility } = holder as { readonly visibility?: unknown }
  if (typeof visibility !== 'object' || visibility === null || !('data' in visibility)) {
    return holder
  }
  const rest = withoutData(visibility as Readonly<Record<string, unknown>>)
  const others = Object.fromEntries(
    Object.entries(holder).filter(([key]) => key !== 'visibility')
  ) as T
  return rest === undefined ? others : ({ ...others, visibility: rest } as T)
}

/**
 * A kept node less its data gate, from both positions: the question has been
 * answered, and a template an island serialises would otherwise carry its
 * filter into the HTML.
 */
const withoutDataGate = <T>(node: T): T => {
  if (typeof node !== 'object' || node === null) return node
  const root = strippedVisibility(node)
  const { props } = root as { readonly props?: unknown }
  if (typeof props !== 'object' || props === null) return root
  const stripped = strippedVisibility(props)
  return stripped === props ? root : ({ ...root, props: stripped } as T)
}

/** A `command`'s kept groups and items, each less its data gate. */
const withoutCommandRowGates = (node: object): object => {
  const { type, groups } = node as { readonly type?: unknown; readonly groups?: unknown }
  if (type !== 'command' || commandRowGates(node).length === 0) return node
  const stripped = rowsOf(groups).map((group) => ({
    ...withoutDataGate(group),
    ...(Array.isArray(group['items'])
      ? { items: rowsOf(group['items']).map(withoutDataGate) }
      : {}),
  }))
  return { ...(node as Readonly<Record<string, unknown>>), groups: stripped }
}

/**
 * Removes every component whose data gate is not met, with its subtree, at any
 * depth, and every `command` group or item likewise; a kept one no longer
 * carries its gate. A tree with no data gate is returned by reference.
 */
export function applyDataVisibilityGate(
  components: Page['components'],
  answers: DataGateAnswers
): Page['components'] {
  if (!components || collectDataGates(components).length === 0) return components
  const keep = (node: unknown) => isDataGateMet(node, answers)
  return pruneNodes(components, {
    keep,
    reshape: (node) => withoutDataGate(withoutCommandRowGates(gateCommandRows(node, keep))),
  }) as Page['components']
}

/** `kept` with every data gate judged for this reader: its answers read, then the prune. */
export const gateOnData = async (
  kept: Page['components'],
  request: DataGateRequest
): Promise<Page['components']> =>
  applyDataVisibilityGate(kept, await resolveDataGateAnswers(kept, request))
