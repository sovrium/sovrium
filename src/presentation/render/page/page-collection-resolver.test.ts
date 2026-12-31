/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import { resolveCollectionAndFilter } from './page-collection-resolver'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/**
 * A collection page prints its record and, through `$collection.previous.*` /
 * `$collection.next.*`, its two neighbours. All three answer the records API's
 * read gates for the visitor: the table read, the row-level rule, the field
 * read.
 */

const rows = [
  { id: 1, slug: 'alpha', title: 'Alpha', owner: 'u1', salary: 101 },
  { id: 2, slug: 'bravo', title: 'Bravo', owner: 'u2', salary: 202 },
  { id: 3, slug: 'charlie', title: 'Charlie', owner: 'u1', salary: 303 },
  { id: 4, slug: 'delta', title: 'Delta', owner: 'u1', salary: 404 },
] as const

/** The rows a read rule's `equals` leaf admits, as the database answers it. */
const admittedBy = (rule: unknown): readonly Readonly<Record<string, unknown>>[] => {
  const leaf = rule as { readonly field?: string; readonly value?: unknown } | undefined
  const field = leaf?.field
  if (field === undefined) return rows
  return rows.filter((row) => (row as Readonly<Record<string, unknown>>)[field] === leaf?.value)
}

const db: DataSourceDb = {
  fetchRecords: async (_table, options) => admittedBy(options?.rowRule),
  countRecords: async () => rows.length,
  fetchSingleRecord: async (_table, field, value) =>
    rows.find((row) => String(row[field as keyof (typeof rows)[number]]) === value),
  fetchUserAssignments: async () => [],
  // Every row admitted: these tests judge the read gates, not the list's admission.
  readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
}

const buildApp = (permissions: Record<string, unknown>, rowScoped = false): App =>
  ({
    name: 'collection-probe',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [
          { id: 1, name: 'slug', type: 'single-line-text' },
          { id: 2, name: 'title', type: 'single-line-text' },
          { id: 3, name: 'owner', type: 'single-line-text' },
          { id: 4, name: 'salary', type: 'integer' },
        ],
        permissions,
        ...(rowScoped && {
          rowLevelPermissions: {
            read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
          },
        }),
      },
    ],
  }) as unknown as App

const page = {
  name: 'note',
  path: '/notes/:slug',
  collection: { table: 'notes', slugField: 'slug' },
  components: [
    { type: 'text', element: 'h1', content: '$record.title / $record.salary' },
    {
      type: 'text',
      element: 'p',
      content: 'prev $collection.previous.slug $collection.previous.salary',
    },
    { type: 'text', element: 'p', content: 'next $collection.next.slug $collection.next.salary' },
  ],
} as unknown as Page

const render = async (app: App, slug: string, session?: SessionInfo) =>
  resolveCollectionAndFilter({
    matchedPage: page,
    app,
    routeParams: { slug },
    session,
    cookies: undefined,
    db,
    previewMode: false,
  })

const printed = (out: unknown): string =>
  JSON.stringify((out as { readonly page: Page } | undefined)?.page.components)

const openTable = { read: 'all', fields: [{ field: 'salary', read: ['admin'] }] }
const member: SessionInfo = { userId: 'u1', role: 'member' }

describe('resolveCollectionAndFilter — the collection record answers the read gates', () => {
  test('a column the visitor may not read is printed neither for the record nor its neighbours', async () => {
    const out = printed(await render(buildApp(openTable), 'bravo', member))
    expect(out).toContain('Bravo')
    expect(out).toContain('prev alpha')
    expect(out).toContain('next charlie')
    expect(out).not.toContain('202')
    expect(out).not.toContain('101')
    expect(out).not.toContain('303')
  })

  test('an admin still reads the neighbours whole', async () => {
    const admin: SessionInfo = { userId: 'a1', role: 'admin' }
    const out = printed(await render(buildApp(openTable), 'bravo', admin))
    expect(out).toContain('prev alpha 101')
    expect(out).toContain('next charlie 303')
  })

  test('a neighbour the row-level rule hides is skipped for the nearest visible one', async () => {
    const app = buildApp({ read: ['member', 'admin'] }, true)
    const out = printed(await render(app, 'charlie', member))
    expect(out).toContain('Charlie')
    // bravo belongs to u2: the previous link reaches past it to alpha
    expect(out).not.toContain('bravo')
    expect(out).toContain('prev alpha')
    expect(out).toContain('next delta')
  })

  test('an anonymous visitor on a public page over a table they may not read gets nothing', async () => {
    const out = await render(buildApp({ read: 'authenticated' }), 'bravo')
    expect(out).toBeUndefined()
  })

  test('a signed-in visitor the table read refuses gets nothing either', async () => {
    const viewer: SessionInfo = { userId: 'v1', role: 'viewer' }
    const out = await render(buildApp({ read: ['member', 'admin'] }), 'bravo', viewer)
    expect(out).toBeUndefined()
  })

  test('an anonymous visitor on a row-scoped table gets nothing, not an access-denied page', async () => {
    const out = await render(buildApp({ read: 'all' }, true), 'alpha')
    expect(out).toBeUndefined()
  })

  test('a signed-in visitor on a hidden row gets nothing, as on a missing one', async () => {
    const out = await render(buildApp({ read: ['member', 'admin'] }, true), 'bravo', member)
    expect(out).toBeUndefined()
  })
})

/** A records explorer: one grid bound to the table its URL segment names. */
const explorer = (lang?: string) =>
  ({
    name: 'explorer',
    path: '/records/:table',
    ...(lang !== undefined && { meta: { lang } }),
    components: [
      {
        type: 'data-table',
        dataSource: { table: '$param.table' },
        props: { 'aria-label': 'Records $param.table' },
      },
    ],
  }) as unknown as Page

/**
 * A grid bound to the table the URL names (`dataSource.table: $param.table`) is
 * announced by that table's plural label — and on a localized page, in the
 * PAGE's language, like every other text on it, never in the app's default.
 */
describe('resolveCollectionAndFilter — a route-bound grid speaks the page language', () => {
  const bilingualApp = {
    name: 'bilingual-probe',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: {
        en: { 'tables.invoiceLines.other': 'Invoice lines' },
        fr: { 'tables.invoiceLines.other': 'Lignes de facture' },
      },
    },
    tables: [
      {
        id: 1,
        name: 'invoice_lines',
        labelPlural: '$t:tables.invoiceLines.other',
        fields: [{ id: 1, name: 'description', type: 'single-line-text' }],
      },
    ],
  } as unknown as App

  const gridName = async (page: Page, urlLanguage?: string): Promise<unknown> => {
    const out = await resolveCollectionAndFilter({
      matchedPage: page,
      app: bilingualApp,
      routeParams: { table: 'invoice_lines' },
      session: undefined,
      cookies: undefined,
      db,
      previewMode: false,
      ...(urlLanguage !== undefined && { urlLanguage }),
    })
    const [grid] = ((out as { readonly page: Page } | undefined)?.page.components ??
      []) as readonly {
      readonly props?: Readonly<Record<string, unknown>>
    }[]
    return grid?.props?.['aria-label']
  }

  test('a French page names the grid in French, not in the default English', async () => {
    expect(await gridName(explorer('fr'))).toBe('Records Lignes de facture')
  })

  test('the /fr/ prefix wins over an English page pin', async () => {
    expect(await gridName(explorer('en'), 'fr')).toBe('Records Lignes de facture')
  })

  test('a page with no language reads the default', async () => {
    expect(await gridName(explorer())).toBe('Records Invoice lines')
  })
})

/**
 * A collection filter naming a lookup or count her list reads narrowed is
 * judged as her records list judges it: a record that list leaves out answers
 * as a missing one. Only a design-system specimen — drawn from sample readers,
 * never at a visitor's request — skips that filter; a served page never does,
 * whatever its query string carries.
 */
describe('resolveCollectionAndFilter — the listed filter holds on every served render', () => {
  const filteredPage = {
    ...page,
    collection: {
      table: 'notes',
      slugField: 'slug',
      filter: [{ field: 'title', operator: 'eq', value: 'Bravo' }],
    },
  } as unknown as Page
  const mask = {
    lookup: 'title',
    relatedTable: 'notes',
    relatedField: 'title',
    readable: undefined,
    link: { kind: 'column', column: 'id' },
  }
  const masksAsked: string[] = []
  // Her list, narrowed by its masks, leaves out every record: the one-row
  // read of the listed check answers nothing; any other read answers whole.
  const listedDb: DataSourceDb = {
    ...db,
    fetchRecords: async (_table, options) =>
      options?.filter?.some((f) => f.field === 'id' && f.operator === 'in') === true ? [] : rows,
    readQueryMasks: async (_app, tableName) => {
      masksAsked.push(tableName)
      return [mask] as never
    },
  }
  const renderFiltered = (extra: {
    readonly requestQuery?: Readonly<Record<string, string>>
    readonly sampleAddress?: boolean
  }) =>
    resolveCollectionAndFilter({
      matchedPage: filteredPage,
      app: buildApp({ read: 'all' }),
      routeParams: { slug: 'bravo' },
      session: undefined,
      cookies: undefined,
      db: listedDb,
      previewMode: false,
      ...extra,
    })

  test('a served page answers a record her list leaves out as a missing one', async () => {
    expect(await renderFiltered({})).toBeUndefined()
    expect(masksAsked).toContain('notes')
  })

  test('no query parameter a visitor sends lifts the filter', async () => {
    const requestQuery = { sampleAddress: 'true', specimen: 'true', preview: 'true' }
    expect(await renderFiltered({ requestQuery })).toBeUndefined()
  })

  test('a specimen sample address draws its record whatever the filter says', async () => {
    expect(printed(await renderFiltered({ sampleAddress: true }))).toContain('Bravo')
  })
})

// Of the table's own answer, the two maps this page reads.
const readTableAsCaller = async (_app: App, _table: string, session?: SessionInfo) => {
  const open = ['slug', 'title', 'owner', ...(isAdminRole(session?.role) ? ['salary'] : [])]
  const fields = Object.fromEntries(open.map((name) => [name, { read: true, write: true }]))
  return { views: [], permissionMap: { fields } }
}

describe('resolveCollectionAndFilter — a part standing on a field closed to its reader', () => {
  const parts = {
    ...page,
    components: [
      { type: 'text', content: '$record.title' },
      {
        type: 'text',
        content: 'Not paid yet',
        visibility: { record: { field: 'salary', isEmpty: true } },
      },
      {
        type: 'description-list',
        items: [
          { term: 'Whose', detail: '$record.owner' },
          { term: 'Paid', detail: '$record.salary' },
        ],
      },
    ],
  } as unknown as Page

  const served = async (role: string) =>
    printed(
      await resolveCollectionAndFilter({
        matchedPage: parts,
        app: buildApp(openTable),
        routeParams: { slug: 'bravo' },
        session: { userId: 'u1', role },
        cookies: undefined,
        db: { ...db, readTableAsCaller } as unknown as DataSourceDb,
        previewMode: false,
      })
    )

  test('is left out of her page, whatever its condition says, and stays on another', async () => {
    const hers = await served('member')
    expect(hers).toContain('Bravo')
    expect(hers).toContain('Whose')
    expect(hers).not.toMatch(/Not paid yet|Paid/)
    expect(await served('admin')).toContain('"detail":"202"')
  })
})
