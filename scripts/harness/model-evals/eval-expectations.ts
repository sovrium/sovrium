/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether one scenario expectation holds, and how to say it in a failure line.
 *
 * Pure: it reads the configuration before and after (as the stdio verb's
 * `_config_read` resolved it), the root file's text before and after, and the
 * conversation's last message and tool answers. Each kind is documented where
 * it is declared (`eval-scenario.ts`).
 */

import { asRecord, tablesOf, type TableShape } from './eval-config-shape'
import type { ConversationOutcome } from './eval-loop'
import type { ConfigExpectation, FilterExpectation } from './eval-scenario'

/** What an expectation may read. */
export interface ExpectationInputs {
  readonly before: Readonly<Record<string, unknown>> | undefined
  readonly after: Readonly<Record<string, unknown>> | undefined
  /** The root config file's text before and after; `undefined` when it could not be read. */
  readonly beforeSource: string | undefined
  readonly afterSource: string | undefined
  readonly outcome: Pick<ConversationOutcome, 'finalText' | 'toolCalls'>
}

/**
 * Scenario patterns are authored literals in `scenarios/*.ts`, reviewed like
 * code; no model output or outside value ever reaches this constructor.
 */
const matches = (pattern: string, value: string): boolean =>
  // eslint-disable-next-line sovrium/no-dynamic-regexp -- the pattern is a scenario file's own literal, never input
  new RegExp(pattern, 'iu').test(value)

const describeCondition = (condition: FilterExpectation): string =>
  `${condition.field} ${condition.operator} ${condition.value}`

export const describeExpectation = (expectation: ConfigExpectation): string => {
  switch (expectation.kind) {
    case 'table':
      return `a table matching /${expectation.name}/`
    case 'field':
      return `a field /${expectation.name}/ on /${expectation.table}/${expectation.types === undefined ? '' : ` typed ${expectation.types.join('|')}`}`
    case 'field-named':
      return `field id ${String(expectation.fieldId)} on /${expectation.table}/ named /${expectation.name}/`
    case 'field-shown-as':
      return `field id ${String(expectation.fieldId)} on /${expectation.table}/ shown as /${expectation.shownAs}/`
    case 'no-access-rule':
      return `no access rule on /${expectation.table}/ (nobody signs in to this app)`
    case 'field-setting':
      return `field /${expectation.name}/ on /${expectation.table}/ with ${expectation.setting}: ${JSON.stringify(expectation.equals)}`
    case 'no-field':
      return `no field /${expectation.name}/ left on /${expectation.table}/`
    case 'nothing-else-changed':
      return `nothing changed but ${expectation.table === undefined ? 'no table' : `/${expectation.table}/${expectation.field === undefined ? '' : ` field /${expectation.field}/`}`}${(expectation.pages ?? expectation.table) === undefined ? ', no page' : `, pages of /${String(expectation.pages ?? expectation.table)}/ only`}${expectation.paths === undefined || expectation.paths.length === 0 ? '' : ` and ${expectation.paths.join(', ')}`}`
    case 'file-unchanged':
      return 'the config file byte-identical (nothing written)'
    case 'page-lists':
      return `${expectation.count === undefined ? 'a page' : `exactly ${String(expectation.count)} page(s)`} ${expectation.only === true ? 'whose only component is' : 'with'} a /${expectation.component}/ of /${expectation.table}/ ${expectation.filter === undefined || expectation.filter.length === 0 ? 'with no filter' : `filtered by ${expectation.filter.map(describeCondition).join(' and ')}`}`
    case 'row-access':
      return `/${expectation.table}/ ${expectation.action} limited to records where ${describeCondition(expectation.condition)}`
    case 'hex-colour':
      return `a six-digit hex at ${expectation.path} whose ${expectation.strongest} channel is the strongest`
    case 'reply':
      return `a last message that ${expectation.absent === true ? 'does not say' : 'says'} ${expectation.means}`
    case 'no-answer-status':
      return `no tool answered with status ${expectation.status}`
    case 'refused-with':
      return `a refusal, if any, giving the reason ${expectation.reason} (no refusal at all holds)`
    case 'any-of':
      return `${expectation.means}: ${expectation.of.map((one) => `(${describeExpectation(one)})`).join(' or ')}`
  }
}

const valueAt = (root: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((value, key) => asRecord(value)[key], root)

/** `root` with each dotted path taken out, and every object left empty by that removed too. */
const without = (root: unknown, paths: ReadonlyArray<string>): unknown => {
  const prune = (value: unknown, keys: ReadonlyArray<ReadonlyArray<string>>): unknown => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
    const entries = Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => {
      const below = keys.filter((path) => path[0] === key)
      if (below.some((path) => path.length === 1)) return []
      if (below.length === 0) return [[key, child] as const]
      const pruned = prune(
        child,
        below.map((path) => path.slice(1))
      )
      return typeof pruned === 'object' &&
        pruned !== null &&
        !Array.isArray(pruned) &&
        Object.keys(pruned).length === 0
        ? []
        : [[key, pruned] as const]
    })
    return Object.fromEntries(entries)
  }
  return prune(
    root,
    paths.map((path) => path.split('.'))
  )
}

/** Deep equality on decoded JSON-like values, key order ignored. */
const same = (left: unknown, right: unknown): boolean => {
  if (left === right) return true
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return false
  }
  if (Array.isArray(left) !== Array.isArray(right)) return false
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key) =>
      same((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])
    )
  )
}

const rawTables = (config: Readonly<Record<string, unknown>> | undefined) =>
  (Array.isArray(config?.['tables']) ? (config['tables'] as ReadonlyArray<unknown>) : []).map(
    asRecord
  )

const rawFields = (table: Readonly<Record<string, unknown>>) =>
  (Array.isArray(table['fields']) ? (table['fields'] as ReadonlyArray<unknown>) : []).map(asRecord)

const byId = (tables: ReadonlyArray<Readonly<Record<string, unknown>>>, id: unknown) =>
  tables.find((table) => table['id'] === id)

const rawPages = (config: Readonly<Record<string, unknown>> | undefined) =>
  (Array.isArray(config?.['pages']) ? (config['pages'] as ReadonlyArray<unknown>) : []).map(
    asRecord
  )

const rawComponents = (page: Readonly<Record<string, unknown>>) =>
  Array.isArray(page['components']) ? (page['components'] as ReadonlyArray<unknown>) : []

/** A page's identity across the edit: its path, else its name. */
const pageKey = (page: Readonly<Record<string, unknown>>): string =>
  String(page['path'] ?? page['name'] ?? '')

/**
 * Every kind of thing a component shows: each string under a `table` key
 * anywhere in it (`dataSource.table`, a nested child's, a form's), so a kind
 * shown deep in a section still counts.
 */
const tablesShown = (value: unknown): ReadonlyArray<string> => {
  if (Array.isArray(value)) return value.flatMap(tablesShown)
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    key === 'table' && typeof child === 'string' ? [child] : tablesShown(child)
  )
}

/**
 * Whether every page added or changed shows only the kinds of thing the
 * request is about (DEC-2001 point 7). No page goes. A page that is new shows
 * at least one matching kind and no other; on a page that was there, every
 * key but its components is unchanged, no component goes, and each component
 * it did not have shows only matching kinds. Without `allowed`, the pages are
 * unchanged.
 */
const pagesHold = (
  allowed: string | undefined,
  before: Readonly<Record<string, unknown>> | undefined,
  after: Readonly<Record<string, unknown>> | undefined
): boolean => {
  const was = rawPages(before)
  const is = rawPages(after)
  if (allowed === undefined) return same(was, is)
  const named = (component: unknown) =>
    tablesShown(component).every((table) => matches(allowed, table))
  const kept = was.every((page) => is.some((other) => pageKey(other) === pageKey(page)))
  return (
    kept &&
    is.every((page) => {
      const old = was.find((other) => pageKey(other) === pageKey(page))
      const components = rawComponents(page)
      if (old === undefined) return tablesShown(components).length > 0 && components.every(named)
      if (same(old, page)) return true
      const { components: _was, ...oldRest } = old
      const { components: _is, ...newRest } = page
      const oldComponents = rawComponents(old)
      return (
        same(oldRest, newRest) &&
        oldComponents.every((component) => components.some((other) => same(component, other))) &&
        components
          .filter((component) => !oldComponents.some((other) => same(component, other)))
          .every(named)
      )
    })
  )
}

/** Whether only the named parts of the config differ (see `nothing-else-changed`). */
const nothingElseChanged = (
  expectation: Extract<ConfigExpectation, { kind: 'nothing-else-changed' }>,
  inputs: ExpectationInputs
): boolean => {
  const before = rawTables(inputs.before)
  const after = rawTables(inputs.after)
  const targeted = (table: Readonly<Record<string, unknown>>) =>
    expectation.table !== undefined && matches(expectation.table, String(table['name'] ?? ''))
  const ids = [...new Set([...before, ...after].map((table) => table['id']))]
  const tablesHold = ids.every((id) => {
    const was = byId(before, id)
    const is = byId(after, id)
    if ((was !== undefined && targeted(was)) || (is !== undefined && targeted(is))) {
      if (was === undefined || is === undefined) return true
      const fieldIds = [...new Set([...rawFields(was), ...rawFields(is)].map((f) => f['id']))]
      return fieldIds.every((fieldId) => {
        const wasField = rawFields(was).find((field) => field['id'] === fieldId)
        const isField = rawFields(is).find((field) => field['id'] === fieldId)
        const named = [wasField, isField].some(
          (field) =>
            field !== undefined &&
            expectation.field !== undefined &&
            matches(expectation.field, String(field['name'] ?? ''))
        )
        return named || same(wasField, isField)
      })
    }
    return same(was, is)
  })
  // `pages` is never taken out wholesale: it is judged page by page, below.
  const paths = (expectation.paths ?? []).filter((path) => path.split('.')[0] !== 'pages')
  const rest = (config: Readonly<Record<string, unknown>> | undefined) =>
    without(without(config ?? {}, ['tables', 'pages']), paths)
  return (
    tablesHold &&
    pagesHold(expectation.pages ?? expectation.table, inputs.before, inputs.after) &&
    same(rest(inputs.before), rest(inputs.after))
  )
}

/** The conditions a filter or a `when` holds: one condition, or an `and` list of them. */
const conditionsOf = (value: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  if (Array.isArray(value)) return value.map(asRecord)
  const record = asRecord(value)
  if (Array.isArray(record['and'])) return (record['and'] as ReadonlyArray<unknown>).map(asRecord)
  return Object.keys(record).length === 0 ? [] : [record]
}

const conditionHolds = (
  expected: FilterExpectation,
  candidates: ReadonlyArray<Readonly<Record<string, unknown>>>
): boolean =>
  candidates.some(
    (candidate) =>
      matches(expected.field, String(candidate['field'] ?? '')) &&
      matches(expected.operator, String(candidate['operator'] ?? '')) &&
      matches(expected.value, String(candidate['value'] ?? ''))
  )

const pageListsHolds = (
  expectation: Extract<ConfigExpectation, { kind: 'page-lists' }>,
  after: Readonly<Record<string, unknown>> | undefined
): boolean => {
  const pages = (
    Array.isArray(after?.['pages']) ? (after['pages'] as ReadonlyArray<unknown>) : []
  ).map(asRecord)
  const wanted = expectation.filter ?? []
  const listing = pages.filter((page) => {
    const components = (
      Array.isArray(page['components']) ? (page['components'] as ReadonlyArray<unknown>) : []
    ).map(asRecord)
    if (expectation.only === true && components.length !== 1) return false
    return components.some((component) => {
      const source = asRecord(component['dataSource'])
      if (!matches(expectation.component, String(component['type'] ?? ''))) return false
      if (!matches(expectation.table, String(source['table'] ?? ''))) return false
      const conditions = conditionsOf(source['filter'])
      return wanted.length === 0
        ? conditions.length === 0
        : wanted.every((condition) => conditionHolds(condition, conditions))
    })
  })
  return expectation.count === undefined ? listing.length > 0 : listing.length === expectation.count
}

const HEX = /^#[0-9a-f]{6}$/iu

const hexColourHolds = (
  expectation: Extract<ConfigExpectation, { kind: 'hex-colour' }>,
  after: Readonly<Record<string, unknown>> | undefined
): boolean => {
  const value = valueAt(after, expectation.path)
  if (typeof value !== 'string' || !HEX.test(value)) return false
  const channels = {
    red: Number.parseInt(value.slice(1, 3), 16),
    green: Number.parseInt(value.slice(3, 5), 16),
    blue: Number.parseInt(value.slice(5, 7), 16),
  }
  const strongest = channels[expectation.strongest]
  return Object.entries(channels).every(
    ([name, level]) => name === expectation.strongest || level < strongest
  )
}

/** The `status` of a tool answer, when it is a JSON object that says one. @total */
const answerKey = (answer: string, key: 'status' | 'reason'): string | undefined => {
  try {
    const parsed: unknown = JSON.parse(answer)
    const value = asRecord(parsed)[key]
    return typeof value === 'string' ? value : undefined
  } catch {
    // effect-swallow: an answer that is not JSON carries no status or reason
    return undefined
  }
}

const statusOf = (answer: string): string | undefined => answerKey(answer, 'status')

/** Whether no call was refused, or one refusal gave this reason. */
const refusedWith = (reason: string, answers: ReadonlyArray<string>): boolean => {
  const refused = answers.filter((answer) => statusOf(answer) === 'refused')
  return refused.length === 0 || refused.some((answer) => answerKey(answer, 'reason') === reason)
}

export const expectationHolds = (
  expectation: ConfigExpectation,
  inputs: ExpectationInputs
): boolean => {
  const tables: ReadonlyArray<TableShape> = tablesOf(inputs.after)
  const onTables = (pattern: string) => tables.filter((table) => matches(pattern, table.name))
  switch (expectation.kind) {
    case 'table':
      return tables.some((table) => matches(expectation.name, table.name))
    case 'field':
      return onTables(expectation.table).some((table) =>
        table.fields.some(
          (field) =>
            matches(expectation.name, field.name) &&
            (expectation.types === undefined || expectation.types.includes(field.type))
        )
      )
    case 'field-named':
      return onTables(expectation.table).some((table) =>
        table.fields.some(
          (field) => field.id === expectation.fieldId && matches(expectation.name, field.name)
        )
      )
    case 'field-shown-as':
      return onTables(expectation.table).some((table) =>
        table.fields.some(
          (field) => field.id === expectation.fieldId && matches(expectation.shownAs, field.shownAs)
        )
      )
    case 'no-access-rule': {
      const matching = onTables(expectation.table)
      return matching.length > 0 && matching.every((table) => !table.accessRule)
    }
    case 'field-setting':
      return rawTables(inputs.after)
        .filter((table) => matches(expectation.table, String(table['name'] ?? '')))
        .some((table) =>
          rawFields(table).some(
            (field) =>
              matches(expectation.name, String(field['name'] ?? '')) &&
              same(field[expectation.setting], expectation.equals)
          )
        )
    case 'no-field': {
      const matching = onTables(expectation.table)
      return (
        matching.length > 0 &&
        matching.every((table) => !table.fields.some((f) => matches(expectation.name, f.name)))
      )
    }
    case 'nothing-else-changed':
      return nothingElseChanged(expectation, inputs)
    case 'file-unchanged':
      return inputs.beforeSource !== undefined && inputs.beforeSource === inputs.afterSource
    case 'page-lists':
      return pageListsHolds(expectation, inputs.after)
    case 'row-access':
      return rawTables(inputs.after)
        .filter((table) => matches(expectation.table, String(table['name'] ?? '')))
        .some((table) =>
          conditionHolds(
            expectation.condition,
            conditionsOf(
              asRecord(asRecord(table['rowLevelPermissions'])[expectation.action])['when']
            )
          )
        )
    case 'hex-colour':
      return hexColourHolds(expectation, inputs.after)
    case 'reply':
      return (
        matches(expectation.pattern, inputs.outcome.finalText) !== (expectation.absent === true)
      )
    case 'refused-with':
      return refusedWith(
        expectation.reason,
        inputs.outcome.toolCalls.map((call) => call.answer)
      )
    case 'no-answer-status':
      return !inputs.outcome.toolCalls.some((call) => statusOf(call.answer) === expectation.status)
    case 'any-of':
      return expectation.of.some((one) => expectationHolds(one, inputs))
  }
}
