/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  DRAWING_OR_STRUCTURAL_KEYS,
  DRAWING_OR_STRUCTURAL_PARENTS,
  FIELD_NAMING_KEYS,
  FIELD_NAMING_PARENTS,
  maskedComponentKeyRefusal,
} from './masked-component-key-validation'

const customers = {
  name: 'customers',
  fields: [
    { name: 'company', type: 'single-line-text' },
    { name: 'card', type: 'single-line-text' },
  ],
  dataProtection: [{ detect: 'card-number', fields: ['card'], action: 'mask' }],
} as const

const source = { table: 'customers' }

/** One page drawing `component`, over the customer file. */
const appWith = (component: Readonly<Record<string, unknown>>) => ({
  tables: [customers] as never,
  pages: [{ name: 'customer-page', path: '/c', sections: [component] }],
})

/** Every key of the inventory, as one component naming `field` with it. */
const inventory = (
  field: string
): ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> => [
  [
    'chartAggregate.groupBy',
    { type: 'chart', dataSource: source, chartAggregate: { groupBy: field } },
  ],
  ['chartAggregate.field', { type: 'chart', dataSource: source, chartAggregate: { field } }],
  ['xAxis.field', { type: 'chart', dataSource: source, xAxis: { field } }],
  ['yAxis.field', { type: 'chart', dataSource: source, yAxis: { field } }],
  ['series.field', { type: 'chart', dataSource: source, series: [{ type: 'bar', field }] }],
  ['kpiAggregate.field', { type: 'kpi', dataSource: source, kpiAggregate: { field } }],
  ['sparkline.field', { type: 'kpi', dataSource: source, sparkline: { field } }],
  ['sparkline.groupBy', { type: 'kpi', dataSource: source, sparkline: { groupBy: field } }],
  ['rowColorField', { type: 'table', dataSource: source, rowColorField: field }],
  ['summary.field', { type: 'table', dataSource: source, summary: [{ field }] }],
  ['kanbanGroupBy.field', { type: 'kanban', dataSource: source, kanbanGroupBy: { field } }],
  ['swimlanes.field', { type: 'kanban', dataSource: source, swimlanes: { field } }],
  ['colorField', { type: 'kanban', dataSource: source, colorField: field }],
  ['labelField', { type: 'event-calendar', dataSource: source, labelField: field }],
  ['dateField', { type: 'event-calendar', dataSource: source, dateField: field }],
  ['endDateField', { type: 'event-calendar', dataSource: source, endDateField: field }],
  ['locationField', { type: 'map', dataSource: source, locationField: field }],
  ['startField', { type: 'data-timeline', dataSource: source, startField: field }],
  ['endField', { type: 'data-timeline', dataSource: source, endField: field }],
  ['groupBy', { type: 'data-timeline', dataSource: source, groupBy: field }],
  ['dependencyField', { type: 'data-timeline', dataSource: source, dependencyField: field }],
  [
    'props.summary.capacityField',
    {
      type: 'timeline',
      dataSource: source,
      props: { summary: { function: 'utilization', field: 'company', capacityField: field } },
    },
  ],
  [
    'props.summary.field',
    { type: 'timeline', dataSource: source, props: { summary: { function: 'sum', field } } },
  ],
  ['parentField', { type: 'tree', dataSource: source, parentField: field }],
  ['iconField', { type: 'tree', dataSource: source, iconField: field }],
  ['countField', { type: 'tree', dataSource: source, countField: field }],
  ['sortBy.field', { type: 'tree', dataSource: source, sortBy: { field } }],
  ['sortBy', { type: 'graph', dataSource: source, sortBy: field }],
  ['flag.field', { type: 'matrix', dataSource: source, flag: { field } }],
  ...[
    'idField',
    'labelField',
    'groupField',
    'stateField',
    'flagField',
    'kindField',
    'opsField',
  ].map(
    (key) =>
      [
        `dataSource.${key}`,
        { type: 'graph', dataSource: { nodes: [{ table: 'customers' }], [key]: field } },
      ] as const
  ),
  ['authorField', { type: 'message-scroller', dataSource: source, authorField: field }],
  ['dayField', { type: 'message-scroller', dataSource: source, dayField: field }],
  ['userField', { type: 'avatar', dataSource: source, userField: field }],
  ['labelKey', { type: 'sidebar', source: { table: 'customers', labelKey: field } }],
  ['optionsFrom.field', { type: 'select', optionsFrom: { table: 'customers', field } }],
  ['dataSource.labelKey', { type: 'select', dataSource: { table: 'customers', labelKey: field } }],
  [
    'optionsSource.valueKey',
    {
      type: 'filter-bar',
      fields: [{ optionsSource: { table: 'customers', labelKey: 'company', valueKey: field } }],
    },
  ],
  ['displayField', { type: 'record-picker', table: 'customers', displayField: field }],
  ['valueField', { type: 'record-picker', table: 'customers', valueField: field }],
  [
    'dataSource.searchFields',
    { type: 'list', dataSource: { table: 'customers', mode: 'search', searchFields: [field] } },
  ],
  [
    'dataSource.sort.field',
    { type: 'list', dataSource: { table: 'customers', sort: [{ field, direction: 'asc' }] } },
  ],
  [
    'sort.field',
    { type: 'record-picker', table: 'customers', sort: [{ field, direction: 'asc' }] },
  ],
  [
    'source.sort.field',
    { type: 'sidebar', source: { table: 'customers', sort: [{ field, direction: 'desc' }] } },
  ],
  [
    'kanbanGroupBy.aggregate.field',
    {
      type: 'kanban',
      dataSource: source,
      kanbanGroupBy: { field: 'company', aggregate: { field, function: 'count' } },
    },
  ],
]

describe('a component keyed by a masked field', () => {
  test.each(inventory('card'))('%s refuses, naming the page, key, field and rule', (key, c) => {
    const refusal = maskedComponentKeyRefusal(appWith(c))
    expect(refusal).toBeDefined()
    expect(refusal).toContain('customer-page')
    expect(refusal).toContain(key.split('.').at(-1)!)
    expect(refusal).toContain('"card"')
    expect(refusal).toContain('card-number mask rule')
  })

  test.each(inventory('company'))('%s on an unmasked field starts', (_key, c) => {
    expect(maskedComponentKeyRefusal(appWith(c))).toBeUndefined()
  })

  test('a key that only draws the field is allowed', () => {
    const drawn = [
      { type: 'table', dataSource: source, columns: [{ field: 'card' }] },
      { type: 'list', dataSource: source, field: 'card' },
      { type: 'form', table: 'customers', fields: [{ field: 'card' }] },
    ]
    for (const component of drawn) {
      expect(maskedComponentKeyRefusal(appWith(component))).toBeUndefined()
    }
  })

  test('a fetched source reads no table, and does not inherit the enclosing one', () => {
    for (const fetched of [
      { endpoint: '/api/partners', labelKey: 'card' },
      { http: { url: 'https://partners.example/list' }, labelKey: 'card', valueKey: 'card' },
    ]) {
      const component = {
        type: 'table',
        dataSource: source,
        children: [{ type: 'sidebar', source: fetched }],
      }
      expect(maskedComponentKeyRefusal(appWith(component))).toBeUndefined()
    }
  })

  test('a system source reads no table', () => {
    const component = {
      type: 'table',
      dataSource: source,
      children: [{ type: 'select', dataSource: { system: 'users', labelKey: 'card' } }],
    }
    expect(maskedComponentKeyRefusal(appWith(component))).toBeUndefined()
  })
})

/** A page placing `placements` of the board template, over the customer file and its suppliers. */
const templatedApp = (
  templates: readonly unknown[],
  placements: readonly Readonly<Record<string, unknown>>[]
) => ({
  tables: [
    customers,
    {
      name: 'suppliers',
      fields: [
        { name: 'company', type: 'single-line-text' },
        { name: 'card', type: 'single-line-text' },
      ],
    },
  ] as never,
  components: templates,
  pages: [{ name: 'card-board', path: '/b', sections: placements }],
})

const board = (dataSource: unknown) => ({
  name: 'card-board-template',
  type: 'kanban',
  dataSource,
  kanbanGroupBy: { field: 'card' },
})

describe('a component template is judged where it is placed', () => {
  test('a template written on a masked table refuses at its placement, naming it', () => {
    const refusal = maskedComponentKeyRefusal(
      templatedApp([board({ table: 'customers' })], [{ component: 'card-board-template' }])
    )
    expect(refusal).toContain('card-board')
    expect(refusal).toContain('template "card-board-template"')
    expect(refusal).toContain('kanbanGroupBy')
    expect(refusal).toContain('card-number mask rule')
  })

  test('a template taking its table from vars is judged with the table each placement passes', () => {
    const fromVars = board('$source')
    const placed = (table: string) =>
      maskedComponentKeyRefusal(
        templatedApp([fromVars], [{ $ref: 'card-board-template', vars: { source: { table } } }])
      )
    expect(placed('customers')).toContain('kanbanGroupBy')
    expect(placed('suppliers')).toBeUndefined()
  })

  test('a field named inside a longer string is judged as the renderer fills it', () => {
    const embedded = {
      ...board({ table: 'customers' }),
      kanbanGroupBy: { field: 'ca$k' },
    }
    const placed = (k: string) =>
      maskedComponentKeyRefusal(
        templatedApp([embedded], [{ component: 'card-board-template', vars: { k } }])
      )
    expect(placed('rd')).toContain('kanbanGroupBy')
    expect(placed('mpany')).toBeUndefined()
  })

  test("a field named with `$f | default: '…'` is judged by the value or the default", () => {
    const defaulted = {
      ...board({ table: 'customers' }),
      kanbanGroupBy: { field: "$f | default: 'card'" },
    }
    const placed = (vars: Readonly<Record<string, unknown>>) =>
      maskedComponentKeyRefusal(
        templatedApp([defaulted], [{ component: 'card-board-template', vars }])
      )
    expect(placed({})).toContain('kanbanGroupBy')
    expect(placed({ f: 'company' })).toBeUndefined()
    expect(placed({ f: 'card' })).toContain('kanbanGroupBy')
  })

  test('a template declaring inputs is expanded by its own pass, other values filling its text', () => {
    const declared = {
      ...board('$source'),
      kanbanGroupBy: { field: '$prefix$suffix' },
      inputs: { source: { kind: 'json', required: true } },
    }
    const placed = (table: string, suffix: string) =>
      maskedComponentKeyRefusal(
        templatedApp(
          [declared],
          [{ component: 'card-board-template', vars: { source: { table }, prefix: 'ca', suffix } }]
        )
      )
    expect(placed('customers', 'rd')).toContain('kanbanGroupBy')
    expect(placed('customers', 'mpany')).toBeUndefined()
    expect(placed('suppliers', 'rd')).toBeUndefined()
  })

  test('a placement passing its values under `variables` is read as the renderer reads it', () => {
    expect(
      maskedComponentKeyRefusal(
        templatedApp(
          [board('$source')],
          [{ component: 'card-board-template', variables: { source: { table: 'customers' } } }]
        )
      )
    ).toContain('kanbanGroupBy')
  })

  test('a template placed nowhere is judged against nothing', () => {
    expect(
      maskedComponentKeyRefusal(templatedApp([board({ table: 'customers' })], []))
    ).toBeUndefined()
  })

  test('a template placing itself, directly or through another, is walked once per placement', () => {
    const loopA = {
      name: 'loop-a',
      type: 'container',
      children: [{ component: 'loop-b' }, board({ table: 'suppliers' })],
    }
    const loopB = { name: 'loop-b', type: 'container', children: [{ component: 'loop-a' }] }
    expect(
      maskedComponentKeyRefusal(templatedApp([loopA, loopB], [{ component: 'loop-a' }]))
    ).toBeUndefined()
    const masked = { ...loopA, children: [{ component: 'loop-b' }, board({ table: 'customers' })] }
    expect(
      maskedComponentKeyRefusal(templatedApp([masked, loopB], [{ component: 'loop-a' }]))
    ).toContain('kanbanGroupBy')
  })
})

/** Every property name a schema node reachable from `node` declares, following `$ref`s. */
const propertyNames = (
  node: unknown,
  defs: Readonly<Record<string, unknown>>,
  seen = new Set<string>()
): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap((entry) => propertyNames(entry, defs, seen))
  if (typeof node !== 'object' || node === null) return []
  const record = node as Readonly<Record<string, unknown>>
  const ref = typeof record['$ref'] === 'string' ? record['$ref'].split('/').at(-1) : undefined
  const followed =
    ref !== undefined && !seen.has(ref) ? (seen.add(ref), propertyNames(defs[ref], defs, seen)) : []
  const own =
    typeof record['properties'] === 'object' && record['properties'] !== null
      ? Object.keys(record['properties'])
      : []
  return [
    ...own,
    ...followed,
    ...Object.entries(record)
      .filter(([key]) => key !== '$ref')
      .flatMap(([, child]) => propertyNames(child, defs, seen)),
  ]
}

/** Whether a schema node (an object, a list of them, or a union) declares a `field` property. */
const holdsField = (
  node: unknown,
  defs: Readonly<Record<string, unknown>>,
  seen: Set<string>
): boolean => {
  if (Array.isArray(node)) return node.some((entry) => holdsField(entry, defs, seen))
  if (typeof node !== 'object' || node === null) return false
  const record = node as Readonly<Record<string, unknown>>
  const ref = typeof record['$ref'] === 'string' ? record['$ref'].split('/').at(-1) : undefined
  if (ref !== undefined && !seen.has(ref) && (seen.add(ref), holdsField(defs[ref], defs, seen))) {
    return true
  }
  const properties = record['properties']
  if (typeof properties === 'object' && properties !== null && 'field' in properties) return true
  return ['items', 'anyOf', 'oneOf', 'allOf'].some((key) => holdsField(record[key], defs, seen))
}

/** Every property name, under `node`, whose value holds a `field` child, following `$ref`s once. */
const fieldParents = (
  node: unknown,
  defs: Readonly<Record<string, unknown>>,
  visited = new Set<string>()
): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap((entry) => fieldParents(entry, defs, visited))
  if (typeof node !== 'object' || node === null) return []
  const record = node as Readonly<Record<string, unknown>>
  const ref = typeof record['$ref'] === 'string' ? record['$ref'].split('/').at(-1) : undefined
  const followed =
    ref !== undefined && !visited.has(ref)
      ? (visited.add(ref), fieldParents(defs[ref], defs, visited))
      : []
  const properties = record['properties']
  const own =
    typeof properties === 'object' && properties !== null
      ? Object.entries(properties).flatMap(([key, value]) =>
          holdsField(value, defs, new Set()) ? [key] : []
        )
      : []
  return [
    ...own,
    ...followed,
    ...Object.entries(record)
      .filter(([key]) => key !== '$ref')
      .flatMap(([, child]) => fieldParents(child, defs, visited)),
  ]
}

describe('the classification covers the component schemas', () => {
  test('every field-naming key a page component declares is classified', () => {
    const schema = JSON.parse(readFileSync(join(process.cwd(), 'schemas', 'app.json'), 'utf8')) as {
      readonly properties: { readonly pages: unknown }
      readonly $defs: Readonly<Record<string, unknown>>
    }
    const keys = new Set(propertyNames(schema.properties.pages, schema.$defs))
    expect(keys.size).toBeGreaterThan(100)
    const shaped = [...keys].filter((key) => /(Field|Fields|Key|Keys|By)$/.test(key))
    const unclassified = shaped.filter(
      (key) =>
        !FIELD_NAMING_KEYS.has(key) &&
        !FIELD_NAMING_PARENTS.has(key) &&
        !DRAWING_OR_STRUCTURAL_KEYS.has(key)
    )
    expect(unclassified).toEqual([])
  })

  test('every object key holding a field child is classified', () => {
    const schema = JSON.parse(readFileSync(join(process.cwd(), 'schemas', 'app.json'), 'utf8')) as {
      readonly properties: { readonly pages: unknown; readonly components: unknown }
      readonly $defs: Readonly<Record<string, unknown>>
    }
    const parents = new Set([
      ...fieldParents(schema.properties.pages, schema.$defs),
      ...fieldParents(schema.properties.components, schema.$defs),
    ])
    expect(parents.size).toBeGreaterThan(10)
    const unclassified = [...parents].filter(
      (key) => !FIELD_NAMING_PARENTS.has(key) && !DRAWING_OR_STRUCTURAL_PARENTS.has(key)
    )
    expect(unclassified).toEqual([])
  })
})
