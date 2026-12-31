/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unreadable table census: every component type that can be bound to a table,
 * drawn for a reader the table refuses, either leaves the page or keeps a shape
 * that names nothing of the table — no table name, no field name, no option
 * label — among children and in a card footer alike.
 *
 * The bound types are DERIVED from the component union (every type whose fields
 * declare `dataSource`), so a new bound type fails here until it is classified
 * below and its drawing answers the classification.
 */

import { describe, expect, test } from 'bun:test'
import { isWithheldOverUnreadableTable } from '@/domain/models/app/pages/bound-component-service'
import { allComponents } from '@/domain/models/app/pages/components/component-types/component-type-union-definitions'
import { renderPage } from '@/presentation/render/page/render-page'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

type Outcome = 'leaves' | 'keeps a nameless shape'

/** Every component type whose fields declare a `dataSource`, read off the union. */
const BOUND_TYPES: readonly string[] = (
  allComponents as unknown as readonly (readonly [
    { readonly literal: string },
    Readonly<Record<string, unknown>>,
  ])[]
)
  .filter(([, fields]) => 'dataSource' in fields)
  .map(([literal]) => literal.literal)

/**
 * What each bound type becomes for a reader the table refuses. A grid keeps
 * its empty frame and a KPI its label; a section keeps its frame without its
 * rows, a choice control its frame without options, a record value and an
 * avatar their empty frame, a matrix and a graph the drawing of what the
 * reader may read. Every other bound type leaves the page: withheld by the
 * resolver, or, for a progress bar, drawn as nothing by its own renderer.
 */
const OUTCOMES: Readonly<Record<string, Outcome>> = {
  container: 'keeps a nameless shape',
  'message-scroller': 'leaves',
  table: 'keeps a nameless shape',
  kanban: 'leaves',
  matrix: 'keeps a nameless shape',
  graph: 'keeps a nameless shape',
  'event-calendar': 'leaves',
  chart: 'leaves',
  kpi: 'keeps a nameless shape',
  gallery: 'leaves',
  carousel: 'leaves',
  form: 'leaves',
  list: 'leaves',
  map: 'leaves',
  tree: 'leaves',
  'record-picker': 'leaves',
  select: 'keeps a nameless shape',
  'native-select': 'keeps a nameless shape',
  combobox: 'keeps a nameless shape',
  sheet: 'leaves',
  timeline: 'leaves',
  'record-field': 'keeps a nameless shape',
  avatar: 'keeps a nameless shape',
  progress: 'leaves',
}

/** What names the ledger: its table name, every field name and its option label. */
const LEDGER_MARKERS = ['ledger', 'secret_', 'Hidden band'] as const

/** A ledger only an admin reads, that a member may update but not read, and a table everyone reads. */
const app = {
  name: 'census',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'ledger',
      fields: [
        { id: 1, name: 'secret_label', type: 'single-line-text' },
        { id: 2, name: 'secret_band', type: 'single-select', options: ['Hidden band'] },
        { id: 3, name: 'secret_when', type: 'date' },
        { id: 4, name: 'secret_parent', type: 'relationship', relatedTable: 'ledger' },
        { id: 5, name: 'secret_loc', type: 'geolocation' },
      ],
      permissions: {
        read: ['admin'],
        create: ['admin'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'notices',
      fields: [{ id: 1, name: 'heading', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
  ],
} as unknown as App

/**
 * The database a page reads, the table API answering the ledger as `ledger`
 * says: every read draws one row, so a row template is drawn and a bound
 * component in it is not left out for want of a row.
 */
const dbAnswering = (ledger: object): DataSourceDb =>
  ({
    fetchRecords: () => Promise.resolve([{ id: 1, heading: 'Row' }]),
    countRecords: () => Promise.resolve(1),
    fetchSingleRecord: () => Promise.resolve({ id: 1, heading: 'Row', secret_label: 'Kept' }),
    fetchUserAssignments: () => Promise.resolve([]),
    readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
    readTableAsCaller: (_app: App, table: string) =>
      Promise.resolve(
        table === 'ledger'
          ? { views: [], ...ledger }
          : { views: [], permissionMap: { table: { read: true }, fields: {} } }
      ),
  }) as unknown as DataSourceDb

/**
 * The table API's two refusals: no row her list admits (`refused`), and a read
 * rule that answers her no permission map at all.
 */
const REFUSALS = [
  ['no row', dbAnswering({ permissionMap: undefined, refused: true })],
  ['no permission map', dbAnswering({ permissionMap: undefined })],
] as const

/** The ledger's option source, as a choice control names it. */
const optionSource = {
  dataSource: { table: 'ledger', displayField: 'secret_label', valueField: 'secret_band' },
}
/** The ledger as a matrix or a graph reads it. */
const nodeSource = {
  dataSource: {
    nodes: [
      { table: 'ledger', kind: 'line', labelField: 'secret_label', stateField: 'secret_band' },
    ],
  },
}

/** Each type's configuration beside its binding, naming the ledger's fields where it can. */
const CONFIGS: Readonly<Record<string, object>> = {
  container: { children: [{ type: 'text', content: '$record.secret_label' }] },
  kanban: { groupBy: 'secret_band' },
  matrix: nodeSource,
  graph: nodeSource,
  'event-calendar': { dateField: 'secret_when', titleField: 'secret_label' },
  kpi: { label: 'Open lines', kpiAggregate: { fn: 'count' } },
  form: {
    dataSource: { table: 'ledger', mode: 'single', param: 'id' },
    fields: [{ field: 'secret_label' }, { field: 'secret_band' }],
    action: { type: 'crud', operation: 'update', table: 'ledger' },
  },
  list: {
    listDisplay: {
      itemTemplate: { title: '$record.secret_label', badge: '$record.secret_band' },
    },
  },
  map: { locationField: 'secret_loc', labelField: 'secret_label', colorField: 'secret_band' },
  tree: { parentField: 'secret_parent', labelField: 'secret_label' },
  select: optionSource,
  'native-select': optionSource,
  combobox: optionSource,
  'record-field': {
    props: { 'data-testid': 'bound', field: 'secret_label' },
    dataSource: { table: 'ledger', mode: 'single', param: 'id' },
  },
  avatar: { userField: 'secret_label' },
  progress: { kpiAggregate: { fn: 'count' } },
}

const boundOf = (type: string): Readonly<Record<string, unknown>> => ({
  type,
  props: { 'data-testid': 'bound' },
  dataSource: { table: 'ledger' },
  ...CONFIGS[type],
})

/**
 * Whether a placement's absence check is asserted: a card template is drawn
 * by its island from each card's record, so only that nothing of the table
 * reaches the page is asserted there.
 */
const assertsFrame = (where: string): boolean => where !== 'in a card template'

const notices = { table: 'notices' }
const placements = (node: unknown) =>
  [
    ['among children', [node]],
    [
      'in a card footer',
      [{ type: 'card', children: [{ type: 'text', content: 'k' }], footer: [node] }],
    ],
    ['in a row template', [{ type: 'container', dataSource: notices, children: [node] }]],
    [
      'in a record-bound section',
      [
        {
          type: 'container',
          dataSource: { ...notices, mode: 'single', param: 'id' },
          children: [node],
        },
      ],
    ],
    ['in a specimen', [{ type: 'specimen', component: node }]],
    [
      'in a card template',
      [
        {
          type: 'gallery',
          dataSource: notices,
          galleryCard: { hoverOverlay: { children: [node] } },
        },
      ],
    ],
  ] as const

/** The page holding `components`, drawn for `session`. */
const drawn = async (
  components: readonly unknown[],
  session: SessionInfo | undefined,
  db: DataSourceDb
): Promise<string> => {
  const page = { name: 'p', path: '/p/:id', meta: { lang: 'en-US', title: 'P' }, components }
  const html = await renderPage({ ...app, pages: [page] } as unknown as App, '/p/1', {
    ...(session === undefined ? {} : { session }),
    db,
  })
  return String(html ?? '')
}

const READERS: readonly (readonly [string, SessionInfo | undefined])[] = [
  ['a signed-out visitor', undefined],
  ['a member who may update but not read', { userId: 'u1', role: 'member' }],
]

describe('unreadable table census', () => {
  test('classifies every bound type of the component union, and only those', () => {
    expect(BOUND_TYPES.length).toBeGreaterThanOrEqual(20)
    expect([...BOUND_TYPES].sort()).toEqual(Object.keys(OUTCOMES).sort())
  })

  test('every type the resolver withholds is one that leaves the page', () => {
    const withheld = BOUND_TYPES.filter((type) =>
      isWithheldOverUnreadableTable(boundOf(type) as unknown as Component)
    )
    expect(withheld.length).toBeGreaterThanOrEqual(14)
    // A KPI is withheld down to its label card, the one withheld shape kept.
    withheld
      .filter((type) => type !== 'kpi')
      .forEach((type) => expect([type, OUTCOMES[type]]).toEqual([type, 'leaves']))
  })

  describe.each(BOUND_TYPES.map((type) => [type, OUTCOMES[type]] as const))(
    '%s',
    (type, outcome) => {
      describe.each(READERS)('for %s', (_reader, session) => {
        describe.each(REFUSALS)('refused with %s', (_refusal, db) => {
          test.each(placements(boundOf(type)))(`${outcome}, %s`, async (where, components) => {
            const html = await drawn(components, session, db)
            expect([type, LEDGER_MARKERS.filter((marker) => html.includes(marker))]).toEqual([
              type,
              [],
            ])
            if (assertsFrame(where) && outcome === 'leaves') {
              expect([type, html.includes('data-testid="bound"')]).toEqual([type, false])
            }
          })
        })
      })
    }
  )

  test.each(READERS)(
    'an update form with no binding of its own leaves for %s',
    async (_r, session) => {
      const form = {
        type: 'form',
        props: { 'data-testid': 'bound' },
        fields: [{ field: 'secret_label' }, { field: 'secret_band' }],
        action: { type: 'crud', operation: 'update', table: 'ledger' },
      }
      const pages = await Promise.all(REFUSALS.map(([, db]) => drawn([form], session, db)))
      pages.forEach((html) => {
        expect(LEDGER_MARKERS.filter((marker) => html.includes(marker))).toEqual([])
        expect(html.includes('data-testid="bound"')).toBe(false)
      })
    }
  )

  test('the frame a kept shape draws is still drawn among children', async () => {
    const [, db] = REFUSALS[0]
    const kept = BOUND_TYPES.filter((type) => OUTCOMES[type] !== 'leaves')
    const pages = await Promise.all(kept.map((type) => drawn([boundOf(type)], undefined, db)))
    expect(kept.filter((_type, i) => !pages[i]?.includes('data-testid="bound"'))).toEqual([])
  })
})
