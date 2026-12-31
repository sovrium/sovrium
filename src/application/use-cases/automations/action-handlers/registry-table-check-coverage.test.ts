/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Registry ↔ table check coverage.
 *
 * A step that names a table only when it runs (a template, a code step's
 * `context.actions.*`) is held to the app's own tables by the registry's
 * `refusingOutsideTables` wrapper, which reads where each step names a table.
 * A step that reaches the registry unwrapped, or whose table lives where the
 * check does not look, names an outside table to a handler that reads the
 * app's own database for it.
 *
 * So every place the published schema lets a step name a table is asserted,
 * on the registered handler itself: the step naming an outside table there is
 * refused before the handler runs, as is one naming its table as anything but
 * text. A new action, or a new prop naming a table, fails here until the check
 * reads it, or it is listed below with the rule that holds it instead.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { generateAppJsonSchema } from '@/domain/models/app/app-json-schema'
import { OUTSIDE_FIELD_TYPES } from '@/domain/models/app/tables/source-service'
import { outsideTableStepRefusal, tableNotTextRefusal } from './record/outside-table-refusal'
import { defaultActionHandlers } from './registry'
import type { ActionOutcome, AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

type JsonNode = Record<string, unknown>

const defs = generateAppJsonSchema()['$defs'] as Record<string, JsonNode>

const literalsOf = (node: unknown): readonly string[] => {
  if (node === null || typeof node !== 'object') return []
  const obj = node as JsonNode
  if (Array.isArray(obj['enum']))
    return obj['enum'].filter((v): v is string => typeof v === 'string')
  return typeof obj['const'] === 'string' ? [obj['const']] : []
}

/** The keys under which a step's props name a table. */
const TABLE_KEYS: ReadonlySet<string> = new Set(['table', 'tables', 'names'])

/** A step's nested steps (a loop's, a path's): each is dispatched, and checked, on its own. */
const NESTED_STEPS: ReadonlySet<string> = new Set(['actions', 'paths'])

/** Whether a schema node is text, or a list of text, following `$ref`s and unions. */
const textKind = (
  node: unknown,
  seen: ReadonlySet<string> = new Set()
): 'text' | 'list' | undefined => {
  if (node === null || typeof node !== 'object') return undefined
  const obj = node as JsonNode
  const ref = obj['$ref']
  if (typeof ref === 'string') {
    const name = ref.split('/').pop() ?? ''
    return seen.has(name) ? undefined : textKind(defs[name], new Set([...seen, name]))
  }
  if (obj['type'] === 'string') return 'text'
  if (obj['type'] === 'array' && textKind(obj['items'], seen) === 'text') return 'list'
  const arms = ['anyOf', 'oneOf'].flatMap((branch) =>
    Array.isArray(obj[branch]) ? (obj[branch] as unknown[]) : []
  )
  return arms.map((arm) => textKind(arm, seen)).find((kind) => kind !== undefined)
}

/** Every path (`[]` for a list's items) at which `node` names a table, nested steps left out. */
const tablePaths = (
  node: unknown,
  path: readonly string[] = [],
  seen: ReadonlySet<string> = new Set()
): readonly string[] => {
  if (node === null || typeof node !== 'object') return []
  const obj = node as JsonNode
  const ref = obj['$ref']
  if (typeof ref === 'string') {
    const name = ref.split('/').pop() ?? ''
    return seen.has(name) ? [] : tablePaths(defs[name], path, new Set([...seen, name]))
  }
  const own = Object.entries((obj['properties'] ?? {}) as JsonNode).flatMap(([key, child]) => {
    if (NESTED_STEPS.has(key)) return []
    const at = [...path, key]
    const kind = TABLE_KEYS.has(key) ? textKind(child) : undefined
    const named =
      kind === 'text' ? [at.join('.')] : kind === 'list' ? [[...at, '[]'].join('.')] : []
    return [...named, ...tablePaths(child, at, seen)]
  })
  const items = obj['items'] === undefined ? [] : tablePaths(obj['items'], [...path, '[]'], seen)
  const arms = ['anyOf', 'oneOf', 'allOf'].flatMap((branch) =>
    Array.isArray(obj[branch])
      ? (obj[branch] as unknown[]).flatMap((arm) => tablePaths(arm, path, seen))
      : []
  )
  return [...new Set([...own, ...items, ...arms])]
}

/** Each declarable `type/operator` with the paths at which its props name a table. */
const declaredTablePaths = (): ReadonlyMap<string, readonly string[]> => {
  const found = new Map<string, readonly string[]>()
  const visited = new Set<string>()
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== 'object') return
    const obj = node as JsonNode
    const ref = obj['$ref']
    if (typeof ref === 'string') {
      const name = ref.split('/').pop() ?? ''
      if (visited.has(name)) return
      visited.add(name)
      return walk(defs[name])
    }
    const properties = (obj['properties'] ?? {}) as JsonNode
    const types = literalsOf(properties['type'])
    const operators = literalsOf(properties['operator'])
    const paths = properties['props'] === undefined ? [] : tablePaths(properties['props'])
    types.forEach((type) =>
      (operators.length === 0 ? [type] : operators.map((op) => `${type}/${op}`)).forEach((key) => {
        const all = [...new Set([...(found.get(key) ?? []), ...paths])]
        if (all.length > 0) found.set(key, all)
      })
    )
    ;['anyOf', 'oneOf', 'allOf'].forEach((branch) => {
      const arm = obj[branch]
      if (Array.isArray(arm)) arm.forEach(walk)
    })
  }
  walk(defs['AutomationAction'])
  return found
}

/**
 * The places a step names a table that another rule holds, each with that rule.
 * A file reference (`{ record: { table } }`) and an `attachTo` name an
 * attachment field, which no outside table declares (asserted below): they are
 * refused, naming the table, where they are read. `instance/seed` names the
 * tables of another app of the host, not this app's.
 */
const HELD_ELSEWHERE: readonly RegExp[] = [/(^|\.)record\.table$/, /(^|\.)attachTo\.table$/]
const OTHER_APPS: ReadonlySet<string> = new Set(['instance/seed'])

const heldElsewhere = (key: string, path: string): boolean =>
  OTHER_APPS.has(key) ||
  (HELD_ELSEWHERE.some((rule) => rule.test(path)) && !(key === 'approval/request'))

const app = {
  name: 'atelier-lefort',
  tables: [
    { id: 1, name: 'visits', fields: [] },
    {
      id: 2,
      name: 'customers',
      source: { connection: 'ops-db', table: 'crm.customers', primaryKey: 'customer_id' },
      fields: [],
    },
  ],
} as unknown as App

/** Props holding `value` at `path`, a list of one item at each `[]`. */
const propsAt = (path: readonly string[], value: unknown): unknown => {
  const [head, ...rest] = path
  if (head === undefined) return value
  return head === '[]' ? [propsAt(rest, value)] : { [head]: propsAt(rest, value) }
}

const runStep = (key: string, path: string, value: unknown) => {
  const [type, operator] = key.split('/')
  const handler = defaultActionHandlers.get(key)
  if (handler === undefined) throw new Error(`no handler registered for ${key}`)
  const action = { name: 'coverage', type, operator, props: propsAt(path.split('.'), value) }
  // The refusal answers before the handler asks for any service; a handler that
  // runs instead dies asking for one, which fails the test as it should.
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- probe test: no service is provided on purpose, the refusal must answer before any is asked for
  const program = handler(action, app, {} as AutomationContext) as Effect.Effect<ActionOutcome>
  return Effect.runPromise(program)
}

const checked = [...declaredTablePaths()].flatMap(([key, paths]) =>
  paths.filter((path) => !heldElsewhere(key, path)).map((path) => [key, path] as const)
)

describe('every place a step names a table is checked before its handler runs', () => {
  test('the schema walk finds the places it must (guards against a silent zero)', () => {
    const keys = checked.map(([key, path]) => `${key} ${path}`)
    expect(keys).toContain('record/create table')
    expect(keys).toContain('approval/request tables.names.[]')
    expect(keys).toContain('notification/create source.table')
    expect(checked.length).toBeGreaterThan(20)
  })

  test.each(checked)('%s at %s: an outside table is refused', async (key, path) => {
    expect(await runStep(key, path, 'customers')).toMatchObject({
      status: 'failure',
      error: outsideTableStepRefusal('customers'),
    })
  })

  test.each(checked)('%s at %s: a table that is not text is refused', async (key, path) => {
    expect(await runStep(key, path, ['customers'])).toMatchObject({
      status: 'failure',
      error: tableNotTextRefusal,
    })
  })

  test('a place left to another rule is one no outside table can satisfy', () => {
    expect([...OUTSIDE_FIELD_TYPES].filter((type) => type.includes('attachment'))).toEqual([])
  })
})
