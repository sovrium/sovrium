/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import { holdReads, recordAnswers, type ReceivedAnswer } from '@/specs/helpers/first-answers'
import {
  answeredOrReached,
  expectDatabaseIdle,
  holdTable,
  type HeldTable,
} from '@/specs/helpers/held-database-reads'
import {
  addressOfKey,
  expectOneBatchOfWhatTheBlockLeftOut,
  pathOfAddress,
} from '@/specs/helpers/reads-after-load'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the page data plan: a page reads its data once, as its
 * reader, and its widgets start from it.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/page-data-plan.md
 *   → US-PAGES-DATA-LOADING-PAGE-DATA-PLAN
 * Decision: DEC-1670 (ADR-067 D2, D3, D6, D8)
 *
 * The page carries one data block, `script#sovrium-page-data`
 * (`type="application/json"`, the last child of `main#main-content`), holding
 * `{ answers: { <GET path and sorted query>: { status, body } } }`. The oracle
 * of every permission criterion is the GET itself: each entry must equal what
 * the same reader's GET of its key answers. Every criterion asserting that
 * something is ABSENT also asserts that the block exists and carries the
 * reader's own answer, so a page with no block, or an empty one, cannot pass
 * by agreeing with a filter.
 *
 * Boots: the studio pipeline, in process for every criterion except those
 * that read a setting at boot, spawned: 001, 016, 022 and 023 (the database's
 * statement count, `SOVRIUM_DB_QUERY_HEADER`), 009 and 021 (the read budget), 017 (the
 * address ceiling) and 019 (a refused boot); the regression boots spawned.
 * 026 and 027 hold DEC-1775 points 3 and 7. 026 holds the briefs from the spec's own PostgreSQL
 * connection (`specs/helpers/held-database-reads.ts`): a read of them waits and shows in
 * `pg_stat_activity`, so "not read" is a count of 0 beside a control that counts 1; the regression
 * walks it, and 028, on 023's boot. 028 (DEC-1775 amendment A1) is a guard: a closed panel never
 * changes who is refused (a visitor's 401, a 404 for a table the address names). 027 boots spawned,
 * the capacity being read at boot: a planned read takes no second place at the door.
 *
 * 010 to 016 (016: its control half) and 020 hold whatever the load (DEC-1780
 * A7): a read that only feeds an island may finish after its page was sent,
 * and its island then asks after load. They open the page in the browser and
 * take each answer from whichever door brought it (`recordAnswers`); when a
 * read happened after load, it is held in the browser until the database is
 * idle, the table is held from another session, and the read must be
 * answered without reaching it (`answeredOrReached`): the read's statement ran
 * once. 014 reads the app's own endpoint of the deals: a system read such as
 * the console's overview is never handed over. "The block carries it and
 * nothing follows" is a budget of `perf:check --counts`, not a criterion here.
 */

// ─── Shapes ─────────────────────────────────────────────────────────────────

interface PayloadEntry {
  readonly status: number
  readonly body: unknown
}

interface PagePayload {
  readonly answers: Readonly<Record<string, PayloadEntry>>
}

interface RecordsBody {
  readonly records: ReadonlyArray<{
    readonly id: unknown
    readonly fields: Record<string, unknown>
  }>
}

// ─── The studio pipeline ────────────────────────────────────────────────────

const ADMIN = { email: 'ines.morel@studio-brun.example', password: 'Admin123!', name: 'Ines' }
const MEMBER = { email: 'theo.martin@studio-brun.example', password: 'Member123!', name: 'Theo' }
const COLLEAGUE = { email: 'lea.roux@studio-brun.example', password: 'Member456!', name: 'Lea' }
const DESK = 'desk@studio-brun.example'

/** Margins nobody but an admin may read: five-digit figures found nowhere else. */
const MARGINS = [91_373, 82_641, 77_519, 66_804] as const

const OPEN_DEALS = ['Atelier Rousseau renovation', 'Brasserie du Port signage'] as const
const WON_DEALS = ['Cabinet Morel website', 'Domaine Vasseur labels'] as const

/** A deal whose name closes a script tag (APP-PAGES-DATA-PLAN-007). */
const HOSTILE_DEAL = '</script><script>window.__planPwned = 1</script>'

const MY_NOTE = 'Call back Studio Vidal'
const DESK_NOTE = 'Invoice Maison Leroux'

/** 30 briefs of 3,000 characters each: about 90 KB, over the block's 64 KiB. */
const BRIEF_COUNT = 30
const BRIEF_BODY = 'Scope, materials and schedule. '.repeat(100)

const dealGrid = (testId: string, stage: 'open' | 'won') => ({
  type: 'table' as const,
  props: { 'data-testid': testId },
  dataSource: {
    table: 'deals',
    filter: [{ field: 'stage', operator: 'eq' as const, value: stage }],
    sort: [{ field: 'name', direction: 'asc' as const }],
  },
  columns: [
    { field: 'name', label: 'Deal' },
    { field: 'value', label: 'Value' },
    { field: 'margin', label: 'Margin' },
  ],
})

const dealsList = (testId: string, field: 'name' | 'value') => ({
  type: 'list' as const,
  props: { 'data-testid': testId },
  dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' as const }], limit: 10 },
  children: [
    { type: 'text' as const, props: { className: `deal-${field}` }, content: `$record.${field}` },
  ],
})

/** Every deal, by name: the rows a figure counting the deals counts (APP-PAGES-DATA-PLAN-022). */
const allDealsGrid = {
  type: 'table' as const,
  props: { 'data-testid': 'all-deals' },
  dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' as const }] },
  columns: [{ field: 'name', label: 'Deal' }],
}

const meta = (title: string) => ({ lang: 'en-GB', title, description: `${title} of the studio` })

/**
 * A design studio's pipeline. Everyone signed in reads deals, but their margin
 * is the admins'; each person reads only the notes assigned to her; briefs are
 * long texts everyone reads.
 */
const STUDIO_APP = {
  name: 'studio-pipeline',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'stage', type: 'single-line-text' as const },
        { id: 3, name: 'value', type: 'decimal' as const },
        { id: 4, name: 'margin', type: 'decimal' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'margin', read: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'assignee', type: 'email' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'assignee', operator: 'eq', value: '$currentUser.email' } },
      },
    },
    {
      id: 3,
      name: 'briefs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'body', type: 'long-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: meta('Pipeline'),
      components: [
        {
          type: 'kpi' as const,
          label: 'Deals',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'count' as const },
        },
        dealGrid('open-deals', 'open'),
        dealGrid('won-deals', 'won'),
      ],
    },
    {
      name: 'two-lists',
      path: '/two-lists',
      meta: meta('Two lists'),
      components: [dealsList('deal-names', 'name'), dealsList('deal-values', 'value')],
    },
    {
      name: 'one-list',
      path: '/one-list',
      meta: meta('One list'),
      components: [dealsList('deal-names', 'name')],
    },
    {
      name: 'notes',
      path: '/notes',
      meta: meta('Notes'),
      components: [
        {
          type: 'table' as const,
          props: { 'data-testid': 'my-notes' },
          dataSource: { table: 'notes' },
          columns: [{ field: 'title', label: 'Note' }],
        },
      ],
    },
    {
      name: 'briefs',
      path: '/briefs',
      meta: meta('Briefs'),
      components: [
        {
          type: 'kpi' as const,
          label: 'Deals',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'count' as const },
        },
        {
          type: 'table' as const,
          props: { 'data-testid': 'briefs-grid' },
          dataSource: { table: 'briefs', sort: [{ field: 'title', direction: 'asc' as const }] },
          // The long body is drawn, so the grid's answer outgrows the data block
          columns: [
            { field: 'title', label: 'Brief' },
            { field: 'body', label: 'Scope' },
          ],
        },
      ],
    },
    {
      name: 'home',
      path: '/home',
      meta: meta('Home'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Good morning' },
        { type: 'link' as const, content: 'Open the dashboard', props: { href: '/dashboard' } },
      ],
    },
    {
      name: 'dashboard',
      path: '/dashboard',
      meta: meta('Dashboard'),
      components: [
        {
          type: 'kpi' as const,
          label: 'Deals',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'count' as const },
        },
        {
          type: 'kpi' as const,
          label: 'Pipeline value',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'sum' as const, field: 'value' },
          kpiFormat: { type: 'number' as const },
        },
        {
          type: 'chart' as const,
          props: { 'data-testid': 'deals-by-stage' },
          dataSource: { table: 'deals' },
          chartType: 'bar' as const,
          xAxis: { field: 'stage' },
          chartAggregate: { function: 'count' as const, groupBy: 'stage' },
        },
        {
          type: 'table' as const,
          props: { 'data-testid': 'dashboard-deals' },
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' as const }] },
          columns: [{ field: 'name', label: 'Deal' }],
        },
      ],
    },
    {
      name: 'deals-at-a-glance',
      path: '/deals-at-a-glance',
      meta: meta('Deals at a glance'),
      components: [
        {
          type: 'kpi' as const,
          label: 'Deals',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'count' as const },
        },
        allDealsGrid,
      ],
    },
    {
      name: 'deals-grid',
      path: '/deals-grid',
      meta: meta('Deals grid'),
      components: [allDealsGrid],
    },
    // The studio's account page: a tab set that is an address, its Briefs panel
    // a list of the briefs (DATA-PLAN-026)
    {
      name: 'account',
      path: '/account',
      meta: meta('Account'),
      query: { tab: { default: 'summary', enum: ['summary', 'briefs'] } },
      components: [
        {
          type: 'tabs' as const,
          defaultTab: '$query.tab',
          panels: [
            { id: 'summary', label: 'Summary' },
            { id: 'briefs', label: 'Briefs' },
          ],
          children: [
            {
              type: 'text' as const,
              element: 'p' as const,
              props: { 'data-testid': 'account-summary' },
              content: 'Studio Brun, client since 2019, two open deals.',
            },
            {
              type: 'list' as const,
              props: { 'data-testid': 'account-briefs' },
              dataSource: {
                table: 'briefs',
                sort: [{ field: 'title', direction: 'asc' as const }],
                limit: 5,
              },
              children: [{ type: 'text' as const, content: '$record.title' }],
            },
          ],
        },
      ],
    },
    // The studio's own desk: a tab set that is an address, its Notes panel the
    // notes assigned to the reader (DATA-PLAN-028)
    {
      name: 'my-desk',
      path: '/my-desk',
      meta: meta('My desk'),
      query: { tab: { default: 'summary', enum: ['summary', 'notes'] } },
      components: [
        {
          type: 'tabs' as const,
          defaultTab: '$query.tab',
          panels: [
            { id: 'summary', label: 'Summary' },
            { id: 'notes', label: 'My notes' },
          ],
          children: [
            {
              type: 'text' as const,
              element: 'p' as const,
              content: 'Your week at the studio, notes second.',
            },
            {
              type: 'list' as const,
              props: { 'data-testid': 'my-notes' },
              dataSource: {
                table: 'notes',
                filter: [
                  { field: 'assignee', operator: 'eq' as const, value: '$currentUser.email' },
                ],
              },
              children: [{ type: 'text' as const, content: '$record.title' }],
            },
          ],
        },
      ],
    },
    // A desk per table, named in the address: its Stages panel offers the
    // stages of that table (DATA-PLAN-028)
    {
      name: 'stage-desk',
      path: '/stage-desk/:kind',
      meta: meta('Stage desk'),
      query: { tab: { default: 'summary', enum: ['summary', 'stages'] } },
      components: [
        {
          type: 'tabs' as const,
          defaultTab: '$query.tab',
          panels: [
            { id: 'summary', label: 'Summary' },
            { id: 'stages', label: 'Stages' },
          ],
          children: [
            {
              type: 'text' as const,
              element: 'p' as const,
              content: 'Every stage a record of this table can be in.',
            },
            {
              type: 'select' as const,
              props: { id: 'stage-filter', label: 'Stage' },
              optionsFrom: { table: '$param.kind', field: 'stage' },
            },
          ],
        },
      ],
    },
  ],
} as const

const sqlText = (value: string): string => `'${value.replaceAll("'", "''")}'`

const SEED = [
  `INSERT INTO deals (name, stage, value, margin) VALUES
    (${sqlText(OPEN_DEALS[0])}, 'open', 12000, ${MARGINS[0]}),
    (${sqlText(OPEN_DEALS[1])}, 'open', 4500, ${MARGINS[1]}),
    (${sqlText(WON_DEALS[0])}, 'won', 8000, ${MARGINS[2]}),
    (${sqlText(WON_DEALS[1])}, 'won', 3000, ${MARGINS[3]})`,
  `INSERT INTO notes (title, assignee) VALUES
    (${sqlText(MY_NOTE)}, ${sqlText(MEMBER.email)}),
    (${sqlText(DESK_NOTE)}, ${sqlText(DESK)})`,
  `INSERT INTO briefs (title, body) VALUES ${Array.from(
    { length: BRIEF_COUNT },
    (_, n) => `('Brief ${String(n + 1).padStart(2, '0')}', ${sqlText(BRIEF_BODY)})`
  ).join(', ')}`,
]

interface StudioFixtures {
  readonly startServerWithSchema: (
    app: typeof STUDIO_APP,
    options?: { readonly mode?: 'spawn'; readonly env?: Record<string, string> }
  ) => Promise<unknown>
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedAdmin: (data: typeof ADMIN) => Promise<unknown>
  readonly createAuthenticatedMember: (data: typeof MEMBER) => Promise<unknown>
}

/**
 * Boot the studio, seed it, create Theo (a member) then Ines (an admin), and
 * leave Ines signed in on the test's page and request context.
 */
const bootStudio = async (
  fixtures: StudioFixtures,
  options?: { readonly countStatements: boolean }
): Promise<void> => {
  await fixtures.startServerWithSchema(
    STUDIO_APP,
    options?.countStatements === true
      ? { mode: 'spawn', env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
      : undefined
  )
  await fixtures.executeQuery(SEED)
  await fixtures.createAuthenticatedMember(MEMBER)
  await fixtures.createAuthenticatedAdmin(ADMIN)
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const PAYLOAD_BLOCK = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>([\s\S]*?)<\/script>/

/** The page's HTML as `request`'s session receives it. */
const htmlOf = async (request: APIRequestContext, path: string): Promise<string> => {
  const response = await request.get(path)
  expect(response.status(), path).toBe(200)
  return response.text()
}

/** The decoded data block of a page's HTML, which must carry one. */
const payloadIn = (html: string): PagePayload => {
  const match = PAYLOAD_BLOCK.exec(html)
  expect(match, 'the page carries no data block').not.toBeNull()
  return JSON.parse(match?.[1] ?? '{}') as PagePayload
}

/** The entries of a block whose body lists records. */
const recordEntries = (payload: PagePayload): ReadonlyArray<[string, RecordsBody]> =>
  Object.entries(payload.answers)
    .filter(([, entry]) => Array.isArray((entry.body as Partial<RecordsBody>).records))
    .map(([key, entry]) => [key, entry.body as RecordsBody])

const namesIn = (body: RecordsBody, field = 'name'): readonly unknown[] =>
  body.records.map((record) => record.fields[field])

/** Every `data-island-props` attribute value of a page's HTML, as written. */
const islandProps = (html: string): readonly string[] =>
  [...html.matchAll(/data-island-props="([^"]*)"/g)].map((match) => match[1] ?? '')

/** The statements a warm `GET path` cost the database. */
const statementsOf = async (request: APIRequestContext, path: string): Promise<number> => {
  const response = await request.get(path)
  expect(response.status(), path).toBe(200)
  const queries = response.headers()['x-sovrium-db-queries']
  expect(queries, 'X-Sovrium-Db-Queries missing: nothing is measured').toMatch(/^\d+$/)
  return Number(queries)
}

/** Ines saves a record of `table` again as it stands: a write that changes no value a page shows. */
const saveAgain = async (
  admin: APIRequestContext,
  table: string,
  fields: Record<string, unknown>
): Promise<void> => {
  const response = await admin.patch(`/api/tables/${table}/records/1`, { data: { fields } })
  expect(response.status(), await response.text()).toBe(200)
}

/** Ines saves the first deal again, its stage unchanged. */
const saveFirstDealAgain = (admin: APIRequestContext): Promise<void> =>
  saveAgain(admin, 'deals', { stage: 'open' })

/**
 * What `GET path` costs `request` right after `write` (the server reads every
 * answer of the page: `read`), then asked again with nothing written in
 * between (the server kept them: `kept`).
 *
 * The control is that the second request costs less. It is retried, write
 * included, for the moment after a start during which a server keeps nothing;
 * the costs returned are those of the round that met it, and every criterion
 * asserts on them exactly.
 */
const readThenKept = async (
  request: APIRequestContext,
  path: string,
  write: () => Promise<void>
): Promise<{ readonly read: number; readonly kept: number }> => {
  const cost = { read: 0, kept: 0 }
  await expect(async () => {
    await write()
    cost.read = await statementsOf(request, path)
    cost.kept = await statementsOf(request, path)
    expect(
      cost.kept,
      `${path}: read ${cost.read} statements, asked again ${cost.kept}`
    ).toBeLessThan(cost.read)
  }).toPass({ timeout: 15_000 })
  return cost
}

/** Every data request the page sends from now on: table GETs and batches. */
const recordDataRequests = (page: Page): Request[] => {
  const seen: Request[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    const tableRead = request.method() === 'GET' && pathname.startsWith('/api/tables/')
    const batch = request.method() === 'POST' && pathname === '/api/reads'
    if (tableRead || batch) seen.push(request)
  })
  return seen
}

/** The addresses of the answers a page's data block carries. */
const carriedAddresses = (payload: PagePayload): ReadonlySet<string> =>
  new Set(Object.keys(payload.answers).map(addressOfKey))

/** The paths of the reads a page's one batch after load asked (DEC-1857, DEC-1862). */
const pathsReadAfterLoad = (
  carried: ReadonlySet<string>,
  requests: readonly Request[],
  what: string
): readonly string[] =>
  expectOneBatchOfWhatTheBlockLeftOut(carried, requests, what).map(pathOfAddress)

/** A request context signed in as Theo, the member, or as another `account`. */
const memberRequest = async (
  playwright: {
    readonly request: { newContext: (o: { baseURL: string }) => Promise<APIRequestContext> }
  },
  page: Page,
  account: { readonly email: string; readonly password: string } = MEMBER
): Promise<APIRequestContext> => {
  await page.goto('/home')
  const context = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.post('/api/auth/sign-in/email', {
    data: { email: account.email, password: account.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

const gridCells = (page: Page, testId: string, field: string) =>
  page.locator(
    `:is([data-testid="${testId}"], [data-testid="${testId}"] *)[data-island="table"] td[data-field="${field}"]`
  )

const kpiValue = (page: Page, label: string) =>
  page
    .locator('[data-component="kpi"]')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('[data-role="kpi-value"]')

// ─── Criteria ───────────────────────────────────────────────────────────────

/** APP-PAGES-DATA-PLAN-001 */
const expectSameRowsReadOnce = async (page: Page): Promise<void> => {
  // GIVEN: each page has been served once, so what follows is a warm request
  await statementsOf(page.request, '/two-lists')
  await statementsOf(page.request, '/one-list')

  // WHEN: Ines requests the page with the two lists right after a deal was
  // saved, then again; and the page with one list the same way
  const save = () => saveFirstDealAgain(page.request)
  const two = await readThenKept(page.request, '/two-lists', save)
  const one = await readThenKept(page.request, '/one-list', save)

  // THEN: read from the database, the second list over the same rows costs
  // it nothing more than the one list
  expect(two.read, `two lists: ${two.read} statements, one list: ${one.read}`).toBe(one.read)

  // AND: asked again with nothing written, both cost the same too, and less
  expect(two.kept, `two lists again: ${two.kept} statements, one list: ${one.kept}`).toBe(one.kept)

  // AND: each list still shows its own field of the same four deals
  await page.goto('/two-lists')
  await expect(page.getByTestId('deal-names').locator('.deal-name')).toHaveText(
    [WON_DEALS[0], WON_DEALS[1], OPEN_DEALS[0], OPEN_DEALS[1]].sort()
  )
  await expect(page.getByTestId('deal-values').locator('.deal-value')).toHaveCount(4)
}

/** APP-PAGES-DATA-PLAN-002 */
const expectEachGridItsOwnAnswer = async (page: Page): Promise<void> => {
  // WHEN: Ines requests the pipeline, whose two grids read deals with two filters
  const payload = payloadIn(await htmlOf(page.request, '/pipeline'))

  // THEN: every entry of the block is exactly what her GET of its key answers
  for (const [key, entry] of Object.entries(payload.answers)) {
    const live = await page.request.get(key)
    expect(entry.status, key).toBe(live.status())
    expect(entry.body, key).toEqual(await live.json())
  }

  // AND: the block holds one answer with the open deals alone, one with the won alone
  const lists = recordEntries(payload).map(([, body]) => [...namesIn(body)].sort())
  expect(lists).toContainEqual([...OPEN_DEALS].sort())
  expect(lists).toContainEqual([...WON_DEALS].sort())

  // AND: each grid shows its own rows and none of the other's
  await page.goto('/pipeline')
  await expect(gridCells(page, 'open-deals', 'name')).toHaveText([...OPEN_DEALS].sort())
  await expect(gridCells(page, 'won-deals', 'name')).toHaveText([...WON_DEALS].sort())
}

/** APP-PAGES-DATA-PLAN-003 */
const expectAdminFieldAbsentForMember = async (
  page: Page,
  member: APIRequestContext
): Promise<void> => {
  // WHEN: Theo, a member, requests the pipeline
  const memberHtml = await htmlOf(member, '/pipeline')
  const memberPayload = payloadIn(memberHtml)

  // THEN (control): his block carries the deals he may read
  const memberDeals = recordEntries(memberPayload).flatMap(([, body]) => namesIn(body))
  expect(memberDeals).toEqual(expect.arrayContaining([...OPEN_DEALS, ...WON_DEALS]))

  // AND: no entry carries the margin, and no margin figure is anywhere in his page
  for (const [, body] of recordEntries(memberPayload)) {
    for (const record of body.records) expect(record.fields).not.toHaveProperty('margin')
  }
  for (const margin of MARGINS) {
    expect(memberHtml).not.toContain(String(margin))
    expect(memberHtml).not.toContain(margin.toLocaleString('en-GB'))
  }

  // AND (control): Ines's block for the same page carries the margins
  const adminPayload = payloadIn(await htmlOf(page.request, '/pipeline'))
  const adminMargins = recordEntries(adminPayload).flatMap(([, body]) =>
    namesIn(body, 'margin').map(Number)
  )
  expect(adminMargins).toEqual(expect.arrayContaining([...MARGINS]))
}

/** APP-PAGES-DATA-PLAN-004 */
const expectHiddenRowAbsentForMember = async (member: APIRequestContext): Promise<void> => {
  // WHEN: Theo requests his notes page
  const html = await htmlOf(member, '/notes')
  const payload = payloadIn(html)

  // THEN: his block carries his own note …
  const titles = recordEntries(payload).flatMap(([, body]) => namesIn(body, 'title'))
  expect(titles).toContain(MY_NOTE)

  // … and the desk's note is nowhere in his page
  expect(titles).not.toContain(DESK_NOTE)
  expect(html).not.toContain(DESK_NOTE)
}

/** APP-PAGES-DATA-PLAN-005 */
const expectEachAnswerCarriedOnce = async (page: Page): Promise<void> => {
  // WHEN: Ines requests the pipeline
  const html = await htmlOf(page.request, '/pipeline')
  const block = PAYLOAD_BLOCK.exec(html)?.[1] ?? ''

  // THEN: the first open deal's name is in the block, once
  expect(block.split(OPEN_DEALS[0]).length - 1, 'occurrences in the data block').toBe(1)

  // AND: no island's props carries a copy of it
  for (const props of islandProps(html)) expect(props).not.toContain(OPEN_DEALS[0])
}

/** APP-PAGES-DATA-PLAN-006 */
const expectOversizedAnswerReadAfterLoad = async (page: Page): Promise<void> => {
  // GIVEN: the briefs page's block, as Ines receives it
  const payload = payloadIn(await htmlOf(page.request, '/briefs'))

  // THEN: the figure's answer is in the block, the 90 KB grid answer is not,
  // and the block stays within 64 KiB
  const keys = Object.keys(payload.answers)
  expect(keys.some((key) => key.startsWith('/api/tables/deals/aggregate'))).toBe(true)
  expect(keys.filter((key) => key.includes('/briefs/'))).toEqual([])
  expect(JSON.stringify(payload).length).toBeLessThanOrEqual(64 * 1024)

  // WHEN: she opens the page
  const requests = recordDataRequests(page)
  await page.goto('/briefs')
  await waitForIslandReady(
    page,
    ':is([data-testid="briefs-grid"], [data-testid="briefs-grid"] *)[data-island]'
  )

  // THEN: the grid shows the briefs …
  await expect(gridCells(page, 'briefs-grid', 'title').first()).toHaveText('Brief 01')
  await expect(kpiValue(page, 'Deals')).toHaveText('4')

  // … read after load in exactly one batch, which asks the briefs and not the figure
  expect(requests.map((r) => `${r.method()} ${new URL(r.url()).pathname}`)).toEqual([
    'POST /api/reads',
  ])
  const batched = (requests[0]?.postDataJSON() as { reads: ReadonlyArray<{ path: string }> }).reads
  expect(batched.map((read) => read.path)).toEqual(['/api/tables/briefs/records'])
}

/** APP-PAGES-DATA-PLAN-007 */
const expectValueCannotEndTheBlock = async (
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: an open deal whose name closes a script tag and opens another
  await executeQuery(
    `INSERT INTO deals (name, stage, value, margin) VALUES (${sqlText(HOSTILE_DEAL)}, 'open', 1, 1)`
  )

  // WHEN: Ines requests the pipeline
  const payload = payloadIn(await htmlOf(page.request, '/pipeline'))

  // THEN: the block decodes whole, the hostile name inside it as plain text
  const names = recordEntries(payload).flatMap(([, body]) => namesIn(body))
  expect(names).toContain(HOSTILE_DEAL)

  // AND: in the browser, the grid shows the name as text and nothing ran
  await page.goto('/pipeline')
  await expect(gridCells(page, 'open-deals', 'name').filter({ hasText: '</script>' })).toHaveText(
    HOSTILE_DEAL
  )
  expect(
    await page.evaluate(() => (window as { __planPwned?: number }).__planPwned)
  ).toBeUndefined()
  await expect(page.locator('main#main-content > script#sovrium-page-data')).toHaveAttribute(
    'type',
    'application/json'
  )
}

/** APP-PAGES-DATA-PLAN-008 */
const expectNavigatedPageDrawsWithoutRequests = async (page: Page): Promise<void> => {
  // GIVEN: Ines on the home page, every widget of the dashboard in view
  await page.setViewportSize({ width: 1280, height: 3000 })
  await page.goto('/home')
  await page.evaluate(() => {
    ;(window as { __planMarker?: number }).__planMarker = 1
  })
  const requests = recordDataRequests(page)

  // WHEN: she follows the link to the dashboard
  await page.getByRole('link', { name: 'Open the dashboard' }).click()

  // THEN: the dashboard is swapped in, not loaded …
  await expect(page.locator('#main-content')).toHaveAttribute('data-page-name', 'dashboard')
  expect(await page.evaluate(() => (window as { __planMarker?: number }).__planMarker)).toBe(1)

  // … and every widget draws its data
  await expect(kpiValue(page, 'Deals')).toHaveText('4')
  await expect(kpiValue(page, 'Pipeline value')).toHaveText('27,500')
  await waitForIslandReady(
    page,
    ':is([data-testid="deals-by-stage"], [data-testid="deals-by-stage"] *)[data-island]'
  )
  await expect(page.getByTestId('deals-by-stage').locator('[data-bar-key="won"]')).toBeVisible()
  await expect(gridCells(page, 'dashboard-deals', 'name')).toHaveCount(4)

  // AND: none of them read what the page carried: the figures and the grid,
  // which the drawing needs, always ride in its block; the chart's answer does
  // too unless the server had not finished it in time, and then the chart
  // joined that read once, in one batch (DEC-1862)
  await settleWidgetReads(page)
  const carried = carriedAddresses(
    JSON.parse(
      (await page.locator('#main-content script#sovrium-page-data').textContent()) ?? '{}'
    ) as PagePayload
  )
  expect(
    [...carried].some((address) => address.startsWith('/api/tables/deals/records')),
    'the grid’s first page is in the block the dashboard was swapped in with'
  ).toBe(true)
  const batched = pathsReadAfterLoad(carried, requests, 'data requests after following the link')
  expect(batched.filter((path) => path !== '/api/tables/deals/aggregate')).toEqual([])
}

// ─── What the plan carries (DEC-1670 points 17 to 20) ──────────────────

/**
 * The same studio, with more of what the plan carries: invoices with a sparkline, a view of the won
 * deals bound to a grid, a chart and a list, a board, and figures read from the app's own endpoint
 * of the deals, a page of figures beside the same page without them, and a deal page read from the
 * address, and the handovers, a table whose records can be shared, in a grid beside the deals.
 * Booted by the criteria 010 to 016, 018 and 024.
 */
const PLAN_GAPS_APP = {
  name: 'studio-pipeline-gaps',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'stage', type: 'single-line-text' as const },
        { id: 3, name: 'value', type: 'decimal' as const },
      ],
      permissions: { read: 'authenticated' as const, update: ['admin'] as readonly string[] },
      views: [
        {
          id: 'won',
          name: 'Won deals',
          filters: { field: 'stage', operator: 'equals' as const, value: 'won' },
          sorts: [{ field: 'name', direction: 'asc' as const }],
        },
      ],
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
        { id: 3, name: 'issued_at', type: 'datetime' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'handovers',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: {
        read: 'authenticated' as const,
        share: ['admin', 'member'] as readonly string[],
      },
    },
  ],
  pages: [
    {
      name: 'won',
      path: '/won',
      meta: meta('Won deals'),
      components: [
        {
          type: 'table' as const,
          props: { 'data-testid': 'won-grid' },
          dataSource: { table: 'deals', view: 'won' },
          columns: [{ field: 'name', label: 'Deal' }],
        },
        {
          type: 'chart' as const,
          props: { 'data-testid': 'won-by-stage' },
          dataSource: { table: 'deals', view: 'won' },
          chartType: 'bar' as const,
          xAxis: { field: 'stage' },
          chartAggregate: { function: 'count' as const, groupBy: 'stage' },
        },
      ],
    },
    {
      name: 'revenue',
      path: '/revenue',
      meta: meta('Revenue'),
      components: [
        {
          type: 'kpi' as const,
          label: 'Invoiced',
          dataSource: { table: 'invoices' },
          kpiAggregate: { function: 'sum' as const, field: 'amount' },
          kpiFormat: { type: 'number' as const },
          sparkline: { field: 'amount', groupBy: 'issued_at', interval: 'day' as const, days: 30 },
        },
      ],
    },
    {
      name: 'board',
      path: '/board',
      meta: meta('Board'),
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'deals-board' },
          dataSource: { table: 'deals' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.name' }],
          },
        },
      ],
    },
    {
      name: 'won-list',
      path: '/won-list',
      meta: meta('Won list'),
      components: [
        {
          type: 'list' as const,
          props: { id: 'won-list' },
          dataSource: { table: 'deals', view: 'won' },
          listDisplay: { itemTemplate: { title: '$record.name' } },
        },
      ],
    },
    {
      name: 'overview',
      path: '/overview',
      meta: meta('Overview'),
      components: [
        {
          type: 'kpi' as const,
          label: 'Deals',
          dataSource: {
            system: { endpoint: '/api/tables/deals/records', valuePath: 'pagination.total' },
          },
          kpiFormat: { type: 'number' as const },
        },
        {
          type: 'kpi' as const,
          label: 'Pages of deals',
          dataSource: {
            system: { endpoint: '/api/tables/deals/records', valuePath: 'pagination.totalPages' },
          },
          kpiFormat: { type: 'number' as const },
        },
      ],
    },
    {
      name: 'figures',
      path: '/figures',
      meta: meta('Figures'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'This month' },
        {
          type: 'kpi' as const,
          label: 'Deals',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'count' as const },
        },
        {
          type: 'kpi' as const,
          label: 'Invoiced total',
          dataSource: { table: 'invoices' },
          kpiAggregate: { function: 'sum' as const, field: 'amount' },
          kpiFormat: { type: 'number' as const },
        },
      ],
    },
    {
      name: 'no-figures',
      path: '/no-figures',
      meta: meta('No figures'),
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'This month' }],
    },
    {
      name: 'won-desk',
      path: '/won-desk',
      meta: meta('Won desk'),
      components: [
        {
          type: 'table' as const,
          props: { 'data-testid': 'won-desk' },
          dataSource: { table: 'deals', view: 'won' },
          columns: [{ field: 'name', label: 'Deal', editable: true }],
        },
      ],
    },
    {
      name: 'handovers',
      path: '/handovers',
      meta: meta('Handovers'),
      components: [
        allDealsGrid,
        {
          type: 'table' as const,
          props: { 'data-testid': 'handovers-grid' },
          dataSource: {
            table: 'handovers',
            sort: [{ field: 'title', direction: 'asc' as const }],
          },
          columns: [{ field: 'title', label: 'Handover' }],
        },
      ],
    },
    {
      // A figure counting the handovers beside their grid (APP-PAGES-DATA-PLAN-025)
      name: 'handover-figures',
      path: '/handover-figures',
      meta: meta('Handover figures'),
      components: [
        {
          type: 'container' as const,
          props: { 'data-testid': 'handover-count' },
          children: [
            {
              type: 'kpi' as const,
              label: 'Handovers',
              dataSource: { table: 'handovers' },
              kpiAggregate: { function: 'count' as const },
            },
          ],
        },
        {
          type: 'table' as const,
          props: { 'data-testid': 'handovers-grid' },
          dataSource: {
            table: 'handovers',
            sort: [{ field: 'title', direction: 'asc' as const }],
          },
          columns: [{ field: 'title', label: 'Handover' }],
        },
      ],
    },
    {
      name: 'deal',
      path: '/deals/:deal',
      meta: meta('Deal'),
      dataSource: {
        system: { endpoint: '/api/tables/deals/records/:deal', param: 'deal' },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
  ],
} as const

/** The handovers of the studio, a table whose records can be shared (APP-PAGES-DATA-PLAN-024). */
const HANDOVERS = ['Atelier Rousseau site keys', 'Brasserie du Port print proofs'] as const

const GAPS_SEED = [
  `INSERT INTO deals (name, stage, value) VALUES
    (${sqlText(OPEN_DEALS[0])}, 'open', 12000),
    (${sqlText(OPEN_DEALS[1])}, 'open', 4500),
    (${sqlText(WON_DEALS[0])}, 'won', 8000),
    (${sqlText(WON_DEALS[1])}, 'won', 3000)`,
  `INSERT INTO invoices (client, amount, issued_at) VALUES
    ('Cabinet Morel', 8000, CURRENT_TIMESTAMP),
    ('Domaine Vasseur', 3000, CURRENT_TIMESTAMP)`,
  `INSERT INTO handovers (title) VALUES (${sqlText(HANDOVERS[0])}), (${sqlText(HANDOVERS[1])})`,
]

/** Every data request the page sends from now on: table reads, batches and system reads. */
const recordApiRequests = (page: Page): Request[] => {
  const seen: Request[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    const read =
      request.method() === 'GET' &&
      (pathname.startsWith('/api/tables/') || pathname.startsWith('/api/admin/'))
    const batch = request.method() === 'POST' && pathname === '/api/reads'
    if (read || batch) seen.push(request)
  })
  return seen
}

const describeRequests = (requests: readonly Request[]): readonly string[] =>
  requests.map((r) => `${r.method()} ${new URL(r.url()).pathname}`)

/** The keys of a block that name `pathPrefix`, each checked equal to the GET it names. */
const entriesEqualToTheirGets = async (
  request: APIRequestContext,
  payload: PagePayload,
  pathPrefix: string
): Promise<readonly string[]> => {
  const keys = Object.keys(payload.answers).filter((key) => key.startsWith(pathPrefix))
  for (const key of keys) {
    const live = await request.get(key)
    expect(payload.answers[key]?.status, key).toBe(live.status())
    expect(payload.answers[key]?.body, key).toEqual(await live.json())
  }
  return keys
}

/** APP-PAGES-DATA-PLAN-009 */
const expectPlannedReadsSpendTheBudget = async (member: APIRequestContext): Promise<void> => {
  // GIVEN: Theo's read budget holds six reads, and the pipeline plans three
  // (the figure and the two grids)

  // WHEN: he requests the pipeline twice
  const first = payloadIn(await htmlOf(member, '/pipeline'))
  const second = payloadIn(await htmlOf(member, '/pipeline'))

  // THEN (control): both arrive with their three answers
  expect(Object.keys(first.answers)).toHaveLength(3)
  expect(Object.keys(second.answers)).toHaveLength(3)

  // WHEN: he requests it a third time, his budget spent
  const third = await member.get('/pipeline')

  // THEN: the page still arrives, never refused for the budget …
  expect(third.status()).toBe(200)

  // … with a data block that holds no answer, so its widgets read after load
  expect(payloadIn(await third.text()).answers).toEqual({})

  // AND: the reads he made through the page were counted: his next read is refused
  const next = await member.get('/api/tables/deals/records')
  expect(next.status()).toBe(429)
  expect(next.headers()['retry-after']).toMatch(/^\d+$/)
}

/**
 * The page's data, wherever it came from (DEC-1780 A7). A read that only
 * feeds an island is waited for one second at most past the draw: on a busy
 * server it may finish after the page was sent, and its island asks after
 * load. Its answer is then the late read's own, handed over, so the criteria
 * below state what holds either way: the rows are shown, the page is loaded
 * once, at most one data request follows it, each answer is the reader's GET
 * of its key, and the read's statement runs once. A spec never makes the miss
 * happen here: `APP-SERVER-CAPACITY-SHARED-007` makes it, on a held table.
 */
const isDataPath = (path: string): boolean =>
  path.startsWith('/api/tables/') || path.startsWith('/api/admin/')

/** What a page opened in the browser was answered, by whichever door, and what followed its load. */
interface OpenedPage {
  /** Every answer its widgets started from: the data block's, or a read after load's. */
  readonly answers: readonly ReceivedAnswer[]
  /** The data requests it sent after load. */
  readonly readsAfterLoad: readonly string[]
}

/**
 * Open `path` in the browser as `page`'s reader.
 *
 * When a widget reads after load, its read is held in the browser until the
 * database is idle, `tables` are held from another session until every statement
 * the page's own late read sends them has ended, and the read goes: it must be
 * answered without a
 * statement reaching `tables`, because the page already read them. Then the page
 * must have been loaded once, and sent at most one data request after load.
 */
const openWithEachReadOnce = async (
  page: Page,
  { databaseUrl, tables }: { readonly databaseUrl: string; readonly tables: readonly string[] },
  path: string
): Promise<OpenedPage> => {
  const documents: Request[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'document') documents.push(request)
  })
  const requests = recordApiRequests(page)
  const received = recordAnswers(page, isDataPath)
  const letGo = await holdReads(page, isDataPath)
  try {
    await page.goto(path)
    await waitForIslandReady(page)
    await settleWidgetReads(page)
    if (requests.length > 0) {
      await expectDatabaseIdle(databaseUrl, `the read ${path} did not wait for never ended`)
      const held = await Promise.all(tables.map((table) => holdTable(databaseUrl, table)))
      try {
        // Idle is also the gap between two statements of one read: the page's
        // late read runs to its last statement before the widget's read goes
        await Promise.all(
          held.map((one) => one.settle(`the read ${path} did not wait for never ended`))
        )
        const answered = Promise.all(requests.map((request) => request.response()))
        letGo()
        const anyTable = {
          waitingStatements: async () =>
            (await Promise.all(held.map((one) => one.waitingStatements()))).reduce(
              (sum, count) => sum + count,
              0
            ),
        }
        expect(
          await answeredOrReached(anyTable, answered),
          `${describeRequests(requests).join(', ')} read ${tables.join(', ')} again after load: ` +
            'the answer the page read was not handed to its widget'
        ).toBe('answered')
      } finally {
        for (const one of held) await one.release()
      }
    }
  } finally {
    letGo()
    await letGo.stop()
  }
  await settleWidgetReads(page)
  expect(documents, `${path} was loaded more than once`).toHaveLength(1)
  expect(
    describeRequests(requests).length,
    `${path} sent ${describeRequests(requests).join(', ')} after load`
  ).toBeLessThanOrEqual(1)
  return { answers: await received.answers(), readsAfterLoad: describeRequests(requests) }
}

/** The GET a received answer stands for, its query as the page asked it. */
const getOf = (answer: ReceivedAnswer): string => {
  const query = new URLSearchParams(answer.query).toString()
  return query === '' ? answer.path : `${answer.path}?${query}`
}

/** The answers of `opened` whose path is `path` (and, given, whose query holds `query`), each checked equal to the reader's GET of it. */
const answersEqualToTheirGets = async (
  request: APIRequestContext,
  opened: OpenedPage,
  path: string,
  query: Readonly<Record<string, string>> = {}
): Promise<readonly ReceivedAnswer[]> => {
  const answers = opened.answers.filter(
    (answer) =>
      answer.path === path &&
      Object.entries(query).every(([name, value]) => answer.query[name] === value)
  )
  for (const answer of answers) {
    const live = await request.get(getOf(answer))
    expect(answer.status, getOf(answer)).toBe(live.status())
    expect(answer.body, getOf(answer)).toEqual(await live.json())
  }
  return answers
}

/** The one records answer of `opened` at `path`, checked equal to the reader's GET of it. */
const onlyRecordsAnswer = async (
  request: APIRequestContext,
  opened: OpenedPage,
  path: string
): Promise<RecordsBody & { readonly asked: readonly string[] }> => {
  const answers = await answersEqualToTheirGets(request, opened, path)
  expect(answers, `records answers of ${path}`).toHaveLength(1)
  const body = (answers[0]?.body ?? { records: [] }) as RecordsBody
  return { ...body, asked: (answers[0]?.query['fields'] ?? '').split(',').sort() }
}

/** A booted studio: the database a criterion holds a table of. */
interface Studio {
  readonly databaseUrl: string
}

/** APP-PAGES-DATA-PLAN-010 */
const expectViewBoundElementsStartFromTheirAnswers = async (
  page: Page,
  studio: Studio
): Promise<void> => {
  // WHEN: Ines opens the page of the won deals, a grid and a chart bound to a view
  const opened = await openWithEachReadOnce(page, { ...studio, tables: ['deals'] }, '/won')

  // THEN: both draw the won deals
  await expect(gridCells(page, 'won-grid', 'name')).toHaveText([...WON_DEALS].sort())
  await expect(page.getByTestId('won-by-stage').locator('[data-bar-key="won"]')).toBeVisible()

  // AND: the grid started from one answer of the view, equal to her GET of it …
  const view = await onlyRecordsAnswer(page.request, opened, '/api/tables/deals/views/won/records')
  expect([...namesIn(view)].sort()).toEqual([...WON_DEALS].sort())

  // … and the chart from one grouped aggregate over the view, equal to her GET of it
  expect(
    await answersEqualToTheirGets(page.request, opened, '/api/tables/deals/aggregate', {
      view: 'won',
    })
  ).toHaveLength(1)
}

/** APP-PAGES-DATA-PLAN-011 */
const expectSparklineStartsFromItsAnswers = async (page: Page, studio: Studio): Promise<void> => {
  // WHEN: Ines opens the revenue page, a figure with a sparkline of the last 30 days
  const opened = await openWithEachReadOnce(page, { ...studio, tables: ['invoices'] }, '/revenue')

  // THEN: the figure and its sparkline are drawn …
  await expect(kpiValue(page, 'Invoiced')).toHaveText('11,000')
  await expect(page.locator('[data-component="kpi"] [data-slot="kpi-sparkline"]')).toBeVisible()

  // … each from one answer of the invoices equal to her GET of it, the
  // figure's aggregate and the sparkline's, grouped by day
  const reads = await answersEqualToTheirGets(
    page.request,
    opened,
    '/api/tables/invoices/aggregate'
  )
  expect(reads).toHaveLength(2)
  expect(reads.filter((answer) => answer.query['groupBy'] === 'issued_at')).toHaveLength(1)
}

/** APP-PAGES-DATA-PLAN-012 */
const expectBoardStartsFromItsAnswer = async (page: Page, studio: Studio): Promise<void> => {
  // WHEN: Ines opens the board of the deals, grouped by stage
  const opened = await openWithEachReadOnce(page, { ...studio, tables: ['deals'] }, '/board')

  // THEN: every deal is on the board, in its stage's column …
  const board = page.getByTestId('deals-board')
  for (const name of [...OPEN_DEALS, ...WON_DEALS]) {
    await expect(board.getByRole('heading', { name, exact: true })).toBeVisible()
  }

  // … from one answer of the deals, equal to her GET of it
  const deals = await onlyRecordsAnswer(page.request, opened, '/api/tables/deals/records')
  expect(deals.records).toHaveLength(OPEN_DEALS.length + WON_DEALS.length)
}

/** The field names each record of a records answer carries, sorted, once per distinct set. */
const fieldSetsOf = (body: RecordsBody): readonly string[] => [
  ...new Set(body.records.map((record) => Object.keys(record.fields).sort().join(','))),
]

/** The one records entry of a block whose key starts with `pathPrefix`, checked equal to its GET. */
const onlyRecordsEntry = async (
  request: APIRequestContext,
  payload: PagePayload,
  pathPrefix: string
): Promise<[string, RecordsBody]> => {
  const keys = await entriesEqualToTheirGets(request, payload, pathPrefix)
  expect(keys, `records entries under ${pathPrefix}`).toHaveLength(1)
  const [entry] = recordEntries(payload).filter(([key]) => key === keys[0])
  expect(entry, `${keys[0]} carries no records`).toBeDefined()
  return entry ?? ['', { records: [] }]
}

/** APP-PAGES-DATA-PLAN-013 */
const expectViewBoundListCarriedOnce = async (page: Page, studio: Studio): Promise<void> => {
  // GIVEN: no island of the page carries a copy of the won deals in its props
  for (const props of islandProps(await htmlOf(page.request, '/won-list'))) {
    for (const name of WON_DEALS) expect(props).not.toContain(name)
  }

  // WHEN: Ines opens the page listing the won deals through a view, each item
  // showing a deal's name
  const opened = await openWithEachReadOnce(page, { ...studio, tables: ['deals'] }, '/won-list')

  // THEN: the list shows the won deals …
  await expect(page.locator('#won-list li[data-list-item]')).toHaveText([...WON_DEALS].sort())

  // … from one answer of the view, equal to her GET of it, asking only the
  // field the list shows, so neither the stage nor the value of a deal
  // travels to the page as data
  const list = await onlyRecordsAnswer(page.request, opened, '/api/tables/deals/views/won/records')
  expect([...namesIn(list)].sort()).toEqual([...WON_DEALS].sort())
  expect(list.asked).toEqual(['name'])
  expect(fieldSetsOf(list)).toEqual(['name'])
}

/** APP-PAGES-DATA-PLAN-014 */
const expectSystemFiguresStartFromOneAnswer = async (page: Page, studio: Studio): Promise<void> => {
  // WHEN: Ines opens the overview, two figures read from the app's own
  // endpoint of the deals
  const opened = await openWithEachReadOnce(page, { ...studio, tables: ['deals'] }, '/overview')

  // THEN: both figures are drawn: the four deals, on one page of them …
  await expect(kpiValue(page, 'Deals')).toHaveText(String(OPEN_DEALS.length + WON_DEALS.length))
  await expect(kpiValue(page, 'Pages of deals')).toHaveText('1')

  // … from one answer of that endpoint, equal to her GET of it
  const reads = await answersEqualToTheirGets(page.request, opened, '/api/tables/deals/records')
  expect(reads).toHaveLength(1)
  expect(reads[0]?.status).toBe(200)
}

/** APP-PAGES-DATA-PLAN-015 */
const expectGridAndBoardAskTheirFields = async (page: Page, studio: Studio): Promise<void> => {
  // WHEN: Ines opens the won deals' grid, whose one column is the name
  const grid = await onlyRecordsAnswer(
    page.request,
    await openWithEachReadOnce(page, { ...studio, tables: ['deals'] }, '/won'),
    '/api/tables/deals/views/won/records'
  )

  // THEN: its answer asks the name alone, equal to her GET of it, and carries
  // no other field of a deal
  expect([...namesIn(grid)].sort()).toEqual([...WON_DEALS].sort())
  expect(grid.asked).toEqual(['name'])
  expect(fieldSetsOf(grid)).toEqual(['name'])

  // WHEN: she opens the board, whose cards show the name, grouped by stage
  const board = await onlyRecordsAnswer(
    page.request,
    await openWithEachReadOnce(page, { ...studio, tables: ['deals'] }, '/board'),
    '/api/tables/deals/records'
  )

  // THEN: its answer asks the name and the stage, and carries no value
  expect(board.records).toHaveLength(OPEN_DEALS.length + WON_DEALS.length)
  expect(board.asked).toEqual(['name', 'stage'])
  expect(fieldSetsOf(board)).toEqual(['name,stage'])
}

/** APP-PAGES-DATA-PLAN-016 */
const expectEachFigureReadOnce = async (page: Page, studio: Studio): Promise<void> => {
  // GIVEN: each page has been served once, so what follows is a warm request
  await statementsOf(page.request, '/figures')
  await statementsOf(page.request, '/no-figures')

  // WHEN: Ines requests the page of two figures over two tables right after
  // a deal and an invoice were saved, then again; and the same page without
  // its figures
  const figures = await readThenKept(page.request, '/figures', async () => {
    await saveFirstDealAgain(page.request)
    await saveAgain(page.request, 'invoices', { client: 'Cabinet Morel' })
  })
  const without = await statementsOf(page.request, '/no-figures')

  // THEN: read from the database, each figure costs it one statement, its one
  // aggregate
  expect(
    figures.read - without,
    `with the figures: ${figures.read} statements, without: ${without}`
  ).toBe(2)

  // AND: asked again with nothing written, the figures cost it nothing: the
  // page costs what it costs without them
  expect(figures.kept, `the figures again: ${figures.kept} statements, without: ${without}`).toBe(
    without
  )

  // AND (control): opened, the page shows both figures …
  const opened = await openWithEachReadOnce(
    page,
    { ...studio, tables: ['deals', 'invoices'] },
    '/figures'
  )
  await expect(kpiValue(page, 'Deals')).toHaveText('4')
  await expect(kpiValue(page, 'Invoiced total')).toHaveText('11,000')

  // … each from one aggregate equal to her GET of it, whether the page
  // carried it or it was read after load
  expect(
    await answersEqualToTheirGets(page.request, opened, '/api/tables/deals/aggregate')
  ).toHaveLength(1)
  expect(
    await answersEqualToTheirGets(page.request, opened, '/api/tables/invoices/aggregate')
  ).toHaveLength(1)
}

/** The envelope keys each record of a records entry carries besides its fields, once per distinct set. */
const envelopeSetsOf = (body: RecordsBody): readonly string[] => [
  ...new Set(
    body.records.map((record) =>
      Object.keys(record)
        .filter((key) => key !== 'fields')
        .sort()
        .join(',')
    )
  ),
]

/** APP-PAGES-DATA-PLAN-020 */
const expectRowsCarryWhatTheirWidgetUses = async (page: Page, studio: Studio): Promise<void> => {
  const won = '/api/tables/deals/views/won/records'
  const deals = { ...studio, tables: ['deals'] }

  // WHEN: Ines opens the won deals' grid, read-only, showing the name
  const grid = await onlyRecordsAnswer(
    page.request,
    await openWithEachReadOnce(page, deals, '/won'),
    won
  )

  // THEN: each row of its answer carries its id and the name, and nothing of
  // the record's history the grid never shows (no creation or change time),
  // the answer equal to her GET of its key, whether the page carried it or it
  // was read after load
  expect([...namesIn(grid)].sort()).toEqual([...WON_DEALS].sort())
  expect(fieldSetsOf(grid)).toEqual(['name'])
  expect(envelopeSetsOf(grid)).toEqual(['id'])

  // WHEN: she opens the list of the same won deals
  const list = await onlyRecordsAnswer(
    page.request,
    await openWithEachReadOnce(page, deals, '/won-list'),
    won
  )

  // THEN: its rows carry their id and the name alone, too
  expect(envelopeSetsOf(list)).toEqual(['id'])

  // WHEN: she opens the desk, where she may edit a deal's name in place
  const desk = await onlyRecordsAnswer(
    page.request,
    await openWithEachReadOnce(page, deals, '/won-desk'),
    won
  )

  // THEN: each row also carries the time it last changed, which her save
  // sends back so a deal changed meanwhile is not overwritten
  expect(fieldSetsOf(desk)).toEqual(['name'])
  expect(envelopeSetsOf(desk)).toEqual(['id,updatedAt'])
}

/** APP-PAGES-DATA-PLAN-021 */
const expectSpentBudgetMakesNoPlannedRead = async (
  admin: APIRequestContext,
  member: APIRequestContext
): Promise<void> => {
  // GIVEN: Theo's read budget holds six reads, the pipeline plans three (the
  // figure and the two grids), and he has requested it once, so what follows
  // is a warm request
  await statementsOf(member, '/pipeline')

  // AND: Ines has just saved a deal, so the server reads his next request's
  // three answers from the database
  await saveFirstDealAgain(admin)

  // WHEN: he requests it a second time, spending the last of his budget
  const spending = await statementsOf(member, '/pipeline')

  // AND: a third time, his budget spent
  const spent = await member.get('/pipeline')
  expect(spent.status()).toBe(200)
  const spentStatements = Number(spent.headers()['x-sovrium-db-queries'])
  const html = await spent.text()

  // THEN: the page made none of its three planned reads
  expect(
    spending - spentStatements,
    `budget left: ${spending} statements, budget spent: ${spentStatements}`
  ).toBeGreaterThanOrEqual(3)

  // AND: its block holds no answer, and nothing the reads would have answered
  // is drawn: no deal in either grid, and the figure stands as its loading
  // skeleton, to be read after load
  expect(payloadIn(html).answers).toEqual({})
  for (const deal of [...OPEN_DEALS, ...WON_DEALS]) expect(html).not.toContain(deal)
  expect(html).toMatch(/data-slot="skeleton"/)
}

/** APP-PAGES-DATA-PLAN-022 */
const expectOneCountForFigureAndGrid = async (page: Page): Promise<void> => {
  // GIVEN: each page has been served once, so what follows is a warm request
  await statementsOf(page.request, '/deals-at-a-glance')
  await statementsOf(page.request, '/deals-grid')

  // WHEN: Ines requests the page counting the deals beside a grid of every
  // deal right after a deal was saved, then again; and the page with the grid
  // alone the same way
  const save = () => saveFirstDealAgain(page.request)
  const both = await readThenKept(page.request, '/deals-at-a-glance', save)
  const gridAlone = await readThenKept(page.request, '/deals-grid', save)

  // THEN: read from the database, the figure costs it nothing more: the
  // grid's count of its rows and the figure's count of the same rows are one
  // statement
  expect(both.read, `figure and grid: ${both.read} statements, grid alone: ${gridAlone.read}`).toBe(
    gridAlone.read
  )

  // AND: asked again with nothing written, the figure still costs nothing more
  expect(
    both.kept,
    `figure and grid again: ${both.kept} statements, grid alone: ${gridAlone.kept}`
  ).toBe(gridAlone.kept)

  // AND (control): the figure is drawn, the grid holds every deal, and each
  // answer the block carries is still exactly the GET its element sends
  const html = await htmlOf(page.request, '/deals-at-a-glance')
  const payload = payloadIn(html)
  expect(
    await entriesEqualToTheirGets(page.request, payload, '/api/tables/deals/aggregate')
  ).toHaveLength(1)
  const [, grid] = await onlyRecordsEntry(page.request, payload, '/api/tables/deals/records')
  expect([...namesIn(grid)].sort()).toEqual([...OPEN_DEALS, ...WON_DEALS].sort())
  await page.goto('/deals-at-a-glance')
  await expect(kpiValue(page, 'Deals')).toHaveText('4')
}

/** APP-PAGES-DATA-PLAN-023 */
const expectFirstRequestDrawnOnce = async (
  page: Page,
  colleague: APIRequestContext,
  member: APIRequestContext
): Promise<void> => {
  // GIVEN: Ines and then Lea, a member like Theo, have each requested the
  // deals at a glance twice, so the server's one-time work is done and
  // whatever a member's request may reuse is there
  for (const reader of [page.request, page.request, colleague, colleague]) {
    await statementsOf(reader, '/deals-at-a-glance')
  }

  // AND: Theo has opened the studio's home page, which reads no data, so his
  // session's own first-request work is behind him
  expect((await member.get('/home')).status()).toBe(200)

  // WHEN: Theo, who has never requested it, requests the deals at a glance
  const first = await member.get('/deals-at-a-glance')
  expect(first.status()).toBe(200)
  const firstStatements = Number(first.headers()['x-sovrium-db-queries'])

  // AND: he requests it right after Ines saved a deal, then once more
  const later = await readThenKept(member, '/deals-at-a-glance', () =>
    saveFirstDealAgain(page.request)
  )

  // THEN: his first request costs the database what any request of his that
  // reads the page's answers from it costs: the page is drawn once, even the
  // first time he asks for it
  expect(
    firstStatements,
    `first request: ${firstStatements} statements, after a save: ${later.read}`
  ).toBe(later.read)

  // AND: asked again with nothing written, it costs him less (held by the
  // control of the two requests above)
  expect(later.kept).toBeLessThan(firstStatements)

  // AND (control): that first request arrived with its data: the figure's and
  // the grid's answers in its block, each equal to his GET, the deals drawn
  const html = await first.text()
  const payload = payloadIn(html)
  expect(
    await entriesEqualToTheirGets(member, payload, '/api/tables/deals/aggregate')
  ).toHaveLength(1)
  await onlyRecordsEntry(member, payload, '/api/tables/deals/records')
  for (const deal of [...OPEN_DEALS, ...WON_DEALS]) expect(html).toContain(deal)
}

/** A public notice board, read by visitors: no accounts at all (APP-PAGES-DATA-PLAN-017). */
/** APP-PAGES-DATA-PLAN-024 */
const expectShareableTableReadAfterLoad = async (
  page: Page,
  member: APIRequestContext
): Promise<void> => {
  // WHEN: Ines, an admin, and Theo, a member, each request the handovers page:
  // both read every handover by their own role, and neither holds a share
  for (const [reader, request] of [
    ['Ines', page.request],
    ['Theo', member],
  ] as const) {
    const html = await htmlOf(request, '/handovers')
    const payload = payloadIn(html)
    const keys = Object.keys(payload.answers)

    // THEN (control): the page was planned for her: the deals grid beside the
    // handovers opens a view switcher, which the drawing does not need, so its
    // first page rides in her block when the server read it in time, equal to
    // her GET of it, and is otherwise read after load (DEC-1862)
    expect(
      (await entriesEqualToTheirGets(request, payload, '/api/tables/deals/records')).length,
      `${reader}: records entries of the deals`
    ).toBeLessThanOrEqual(1)

    // AND: no read of the handovers is in her block, and no handover is
    // anywhere in her page, though her own role reads them all
    expect(
      keys.filter((key) => key.startsWith('/api/tables/handovers')),
      reader
    ).toEqual([])
    for (const handover of HANDOVERS) expect(html, reader).not.toContain(handover)

    // AND (control): her own read of the handovers answers them
    const live = (await (await request.get('/api/tables/handovers/records')).json()) as RecordsBody
    expect([...namesIn(live, 'title')].sort(), reader).toEqual([...HANDOVERS])
  }

  // WHEN: Ines opens the page
  const requests = recordDataRequests(page)
  const response = await page.goto('/handovers')
  const opened = payloadIn((await response?.text()) ?? '')
  await waitForIslandReady(
    page,
    ':is([data-testid="handovers-grid"], [data-testid="handovers-grid"] *)[data-island]'
  )

  // THEN: both grids show their rows …
  await expect(gridCells(page, 'handovers-grid', 'title')).toHaveText([...HANDOVERS])
  await expect(gridCells(page, 'all-deals', 'name')).toHaveText(
    [...OPEN_DEALS, ...WON_DEALS].sort()
  )
  await settleWidgetReads(page)

  // … her page carried no handover …
  expect(
    Object.keys(opened.answers).filter((key) => key.startsWith('/api/tables/handovers')),
    'Ines: handovers in the block of the page she opened'
  ).toEqual([])

  // … and the handovers were read after load in exactly one batch, which
  // asks nothing her block carried: at most the deals grid's first page and
  // its views list, had the block left them out
  const batched = pathsReadAfterLoad(carriedAddresses(opened), requests, 'the handovers page')
  expect(batched, 'the batch after load').toContain('/api/tables/handovers/records')
  const leftOut = new Set([
    '/api/tables/handovers/records',
    '/api/tables/deals/records',
    '/api/tables/deals/views',
  ])
  expect(
    batched.filter((path) => !leftOut.has(path)),
    'the batch asks the handovers and at most what the deals grid’s block left out'
  ).toEqual([])
}

/** APP-PAGES-DATA-PLAN-025 */
const expectShareableTableFigureCarriedRecordsReadAfterLoad = async (
  page: Page,
  member: APIRequestContext
): Promise<void> => {
  // WHEN: Ines, an admin, and Theo, a member, each request the handover figures
  for (const [reader, request] of [
    ['Ines', page.request],
    ['Theo', member],
  ] as const) {
    const html = await htmlOf(request, '/handover-figures')
    const payload = payloadIn(html)

    // THEN: the figure's count is in her block, equal to her GET of it: a share
    // opens no door to an aggregate, so its answer is hers by role alone
    expect(
      await entriesEqualToTheirGets(request, payload, '/api/tables/handovers/aggregate'),
      `${reader}: the handovers count in the block`
    ).toHaveLength(1)

    // AND: the records, which a share can open, are still not carried
    expect(
      Object.keys(payload.answers).filter((key) => key.startsWith('/api/tables/handovers/records')),
      reader
    ).toEqual([])
    for (const handover of HANDOVERS) expect(html, reader).not.toContain(handover)
  }

  // WHEN: Ines opens the page
  const requests = recordDataRequests(page)
  await page.goto('/handover-figures')
  await waitForIslandReady(
    page,
    ':is([data-testid="handovers-grid"], [data-testid="handovers-grid"] *)[data-island]'
  )

  // THEN: the figure shows the count and the grid its rows …
  await expect(page.getByTestId('handover-count')).toContainText(String(HANDOVERS.length))
  await expect(gridCells(page, 'handovers-grid', 'title')).toHaveText([...HANDOVERS])

  // … from one batch after load, which asks the records and not the count
  expect(describeRequests(requests)).toEqual(['POST /api/reads'])
  const batched = (requests[0]?.postDataJSON() as { reads: ReadonlyArray<{ path: string }> }).reads
  expect(batched.map((read) => read.path)).toEqual(['/api/tables/handovers/records'])
}

const NOTICES_APP = {
  name: 'harbour-notices',
  tables: [
    {
      id: 1,
      name: 'notices',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'notices',
      path: '/notices',
      meta: meta('Notices'),
      components: [
        {
          type: 'list' as const,
          props: { id: 'notices' },
          dataSource: { table: 'notices' },
          listDisplay: { itemTemplate: { title: '$record.title' } },
        },
      ],
    },
    {
      name: 'about',
      path: '/about',
      meta: meta('About'),
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'About the harbour office' },
      ],
    },
  ],
} as const

const NOTICE = 'Quay 3 closed for dredging on Thursday'

/** The ceiling of 017: three requests per address per window. */
const NOTICES_CEILING = 3

/** APP-PAGES-DATA-PLAN-017 */
const expectDataPageCountsAgainstTheCeiling = async (visitor: APIRequestContext): Promise<void> => {
  // WHEN: a visitor requests the notice board as many times as her address's
  // ceiling allows
  for (let view = 1; view <= NOTICES_CEILING; view++) {
    // THEN: each view arrives with the notices
    expect(await htmlOf(visitor, '/notices'), `view ${view}`).toContain(NOTICE)
  }

  // WHEN: she requests it once more
  const past = await visitor.get('/notices')

  // THEN: the page is refused at the door, with the wait to observe
  expect(past.status()).toBe(429)
  expect(past.headers()['retry-after']).toMatch(/^\d+$/)
  expect(await past.text()).not.toContain(NOTICE)

  // AND (control): a page that reads no data is still served to her, since a
  // request carrying no credential to such a page is not counted
  expect(await htmlOf(visitor, '/about')).toContain('About the harbour office')
}

/** APP-PAGES-DATA-PLAN-018 */
const expectFilledValueIsOneSegment = async (page: Page): Promise<void> => {
  // GIVEN (control): the deal page shows the deal its address names
  expect(await htmlOf(page.request, '/deals/1')).toContain(OPEN_DEALS[0])

  // WHEN: the address's deal value carries an encoded `?` or `#`, which would
  // otherwise end the record's id inside the endpoint it fills
  for (const value of ['1%3Ffields%3Dname', '1%23history']) {
    const response = await page.request.get(`/deals/${value}`)

    // THEN: no read is made with it: the page answers as for a missing deal,
    // and shows nothing of deal 1
    expect(response.status(), value).toBe(404)
    expect(await response.text(), value).not.toContain(OPEN_DEALS[0])
  }
}

/** APP-PAGES-DATA-PLAN-029 */
const expectOwnSystemReadCostsNoMore = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ines opens a page reading nothing twice, reads deal 1 through the
  // API twice, then opens the deal's page twice
  await statementsOf(request, '/no-figures')
  const emptyPage = await statementsOf(request, '/no-figures')
  await statementsOf(request, '/api/tables/deals/records/1')
  const ownRead = await statementsOf(request, '/api/tables/deals/records/1')
  expect(await htmlOf(request, '/deals/1')).toContain(OPEN_DEALS[0])
  const dealPage = await statementsOf(request, '/deals/1')

  // THEN: the deal's page, warm, costs no more than the empty page and her
  // own read together: the read inside the page resolves nobody again and
  // passes no second door
  expect(
    dealPage,
    `the deal's page cost ${String(dealPage)} statements against ${String(emptyPage)} for a page reading nothing and ${String(ownRead)} for the read`
  ).toBeLessThanOrEqual(emptyPage + ownRead)
}

/** A stats page whose endpoint lets its address choose the API area (APP-PAGES-DATA-PLAN-019). */
const statsApp = (endpoint: string) =>
  ({
    name: 'studio-stats',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
        permissions: { read: 'authenticated' as const },
      },
    ],
    pages: [
      {
        name: 'stats',
        path: '/stats/:area',
        meta: meta('Stats'),
        components: [
          {
            type: 'kpi' as const,
            label: 'Total',
            dataSource: { system: { endpoint, valuePath: 'total' } },
          },
        ],
      },
    ],
  }) as const

// ─── Closed panels and the door (DEC-1775 points 3 and 7) ──────────────────

const SUMMARY = 'Studio Brun, client since 2019, two open deals.'

/** APP-PAGES-DATA-PLAN-026 */
const expectClosedPanelNotRead = async (
  request: APIRequestContext,
  held: HeldTable
): Promise<void> => {
  // GIVEN: the briefs are held: any read of them waits
  // WHEN: the account page is asked for on its Summary tab
  const response = await request.get('/account?tab=summary', { timeout: 30_000 })

  // THEN: it is answered whole, its summary drawn, while the briefs are still held
  expect(response.status()).toBe(200)
  const html = await response.text()
  expect(html).toContain(SUMMARY)
  expect(html, 'the summary panel is in the answer, so the page was drawn').toContain(
    'data-testid="account-summary"'
  )
  expect(html).not.toContain('Brief 01')
  expect(
    await held.waitingStatements(),
    'the closed Briefs panel was read while its tab was closed'
  ).toBe(0)

  // AND (control): the same page on its Briefs tab reads the briefs, and waits for them
  const briefs = request.get('/account?tab=briefs', { timeout: 30_000 })
  await held.expectWaiting(1, 'the Briefs tab never read its briefs: the control proves nothing')
  await held.release()
  const opened = await briefs
  expect(opened.status()).toBe(200)
  expect(await opened.text()).toContain('Brief 01')
}

/** APP-PAGES-DATA-PLAN-028 */
const expectRefusalSameOnEveryTab = async (
  playwright: {
    readonly request: { newContext: (o: { baseURL: string }) => Promise<APIRequestContext> }
  },
  page: Page
): Promise<void> => {
  await page.goto('/home')
  const visitor = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })
  try {
    // GIVEN (control): the tab naming the reader refuses a visitor with no session
    const onNotes = (await visitor.get('/my-desk?tab=notes', { maxRedirects: 0 })).status()
    expect(onNotes, 'the notes tab, naming the reader, let a visitor in').toBe(401)

    // WHEN: the same visitor asks for the desk on its Summary tab, then with no tab named
    // THEN: she is refused the same way: which tab the address names changes nothing
    for (const address of ['/my-desk?tab=summary', '/my-desk']) {
      const status = (await visitor.get(address, { maxRedirects: 0 })).status()
      expect(status, `${address} answered a visitor otherwise than its notes tab`).toBe(onNotes)
    }
  } finally {
    await visitor.dispose()
  }

  // GIVEN (control): Ines reads the stage desk of a table that exists, on both tabs
  for (const tab of ['summary', 'stages']) {
    expect((await page.request.get(`/stage-desk/deals?tab=${tab}`)).status(), tab).toBe(200)
  }
  // WHEN: she asks for the stage desk of a table the app does not declare, on each tab
  // THEN: both answer 404, the Summary tab as the Stages tab whose options name it
  for (const tab of ['stages', 'summary']) {
    expect(
      (await page.request.get(`/stage-desk/invoices?tab=${tab}`)).status(),
      `the ${tab} tab of a desk naming no declared table`
    ).toBe(404)
  }
}

/** APP-PAGES-DATA-PLAN-027 */
const expectPlannedReadsTakeNoSecondPlace = async (request: APIRequestContext): Promise<void> => {
  // GIVEN: an instance that works on one request at a time, and queues none
  // WHEN: the dashboard, whose figures, chart and grid each have a planned read, is asked for
  const html = await htmlOf(request, '/dashboard')

  // THEN: every planned read is answered in the data block: none was refused busy behind the page
  const answers = Object.entries(payloadIn(html).answers)
  expect(answers.length, 'the dashboard carries no planned read').toBeGreaterThanOrEqual(3)
  for (const [key, entry] of answers) expect(entry.status, key).toBe(200)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-PAGE-DATA-PLAN: A page reads its data once, as its reader, and its widgets start from it', () => {
  test(
    'APP-PAGES-DATA-PLAN-001: a page showing the same rows of one table in two lists, each with its own fields, costs the database what the page with one of the two lists costs, read after a write or asked again, and each list shows its rows and fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio pipeline, the database reporting each request's cost
      await bootStudio(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        { countStatements: true }
      )

      // WHEN: Ines requests the page with two lists over the same rows, then the page with one
      // THEN: the second list costs the database nothing more, and each list shows its own field
      await expectSameRowsReadOnce(page)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-002: a page whose two grids read one table with different filters carries both answers in its data block, each equal to the GET its grid would send, and each grid shows only its own rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio pipeline, two open deals and two won ones
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Ines requests the pipeline, whose two grids read deals with two filters
      // THEN: each entry of the data block equals its GET, and each grid shows only its own deals
      await expectEachGridItsOwnAnswer(page)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-003: a field only admins may read is absent from a member’s data block and from anything else in her page, and present in an admin’s block for the same page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      playwright,
    }) => {
      // GIVEN: the studio pipeline, whose deals' margins only admins may read
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const member = await memberRequest(playwright, page)

      // WHEN: Theo, then Ines, request the pipeline
      // THEN: the margins are nowhere in Theo's page and are in Ines's data block
      await expectAdminFieldAbsentForMember(page, member)
      await member.dispose()
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-004: a row a member’s read rule hides is absent from her data block and from anything else in her page, while her own rows are in it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      playwright,
    }) => {
      // GIVEN: the studio pipeline, one note assigned to Theo and one to the desk
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const member = await memberRequest(playwright, page)

      // WHEN: Theo requests his notes page
      // THEN: his note is in his data block and the desk's note is nowhere in his page
      await expectHiddenRowAbsentForMember(member)
      await member.dispose()
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-005: each answer is carried once: a row’s value appears in the data block and in no island’s props',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio pipeline, its figure and its two grids
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Ines requests the pipeline
      // THEN: a deal's name is in the data block once and in no island's props
      await expectEachAnswerCarriedOnce(page)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-006: a page whose grid answer is larger than the data block allows still shows every row: the grid reads it after load in one batched request, while the figure beside it starts from the block',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio pipeline, 30 briefs of 3,000 characters beside a figure
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Ines opens the briefs page
      // THEN: the figure starts from the block and the grid reads the briefs in one batch after load
      await expectOversizedAnswerReadAfterLoad(page)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-007: a record whose text closes a script tag cannot end the data block: the page’s grid shows that text as text, and no script from it runs',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio pipeline
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: a deal's name closes a script tag and Ines opens the pipeline
      // THEN: the block decodes whole and the grid shows the name as text, running nothing
      await expectValueCannotEndTheBlock(page, executeQuery)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-008: following an in-app link to a page of figures, a chart and a grid draws all of them, none reading what the page carried: at most one batch joins a read the server had not finished in time',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio pipeline, its home page linking to its dashboard
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Ines follows the link from home to the dashboard
      // THEN: every widget draws, reading nothing the page carried
      await expectNavigatedPageDrawsWithoutRequests(page)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-009: a page’s planned reads spend its reader’s read budget: once it is spent, the page still answers 200, its data block holds no answer, and her next read is refused for the budget',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      playwright,
    }) => {
      // GIVEN: the studio pipeline, each caller's read budget six reads
      // (spawned: the budget is read at boot)
      await startServerWithSchema(STUDIO_APP, {
        mode: 'spawn',
        env: { RATE_LIMIT_READS: '6' },
      })
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      const member = await memberRequest(playwright, page)

      // WHEN: Theo requests the pipeline until his budget is spent
      // THEN: the page still arrives, without answers, and his next read is refused
      await expectPlannedReadsSpendTheBudget(member)
      await member.dispose()
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-010: a grid and a chart bound to a view each start from one answer of the view equal to the reader’s GET of it, whether the page carried it or it was read after load, after one document load, at most one data request after load and one read of the view',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, a grid and a chart bound to its view of the won deals
      const studio = await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines opens the page
      // THEN: both draw the won deals from one answer each, the view read once
      await expectViewBoundElementsStartFromTheirAnswers(page, { databaseUrl: studio.databaseUrl! })
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-011: a KPI with a sparkline draws its figure and its sparkline from one answer each, equal to the reader’s GET of it, whether the page carried it or it was read after load, after one document load, at most one data request after load and one read of each',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, two invoices issued today, and a figure of them with a sparkline
      const studio = await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines opens the revenue page
      // THEN: the figure and its sparkline are drawn from one answer each, each read once
      await expectSparklineStartsFromItsAnswers(page, { databaseUrl: studio.databaseUrl! })
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-012: a board shows each card in its column from one answer equal to the reader’s GET of it, whether the page carried it or it was read after load, after one document load, at most one data request after load and one read of its table',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, its deals on a board grouped by stage
      const studio = await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines opens the board
      // THEN: every deal is on it, from one answer, the deals read once
      await expectBoardStartsFromItsAnswer(page, { databaseUrl: studio.databaseUrl! })
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-013: a list bound to a view shows its first page from one answer asking only the fields it shows, keyed by the view’s GET naming those fields and equal to it, whether the page carried it or it was read after load, with no copy in any island’s props, after one document load, at most one data request after load and one read of the view',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, a list of its won deals bound to the view
      const studio = await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines opens the page
      // THEN: the list shows its first page from one answer asking the name
      // alone, the view read once
      await expectViewBoundListCarriedOnce(page, { databaseUrl: studio.databaseUrl! })
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-014: two KPIs bound to the app’s own endpoint of a table show its figures from one answer equal to the reader’s GET of that endpoint, whether the page carried it or it was read after load, after one document load, at most one data request after load and one read of the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, an overview of two figures read from the app's own
      // endpoint of the deals
      const studio = await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines opens the overview
      // THEN: both figures are drawn from one answer, the deals read once
      await expectSystemFiguresStartFromOneAnswer(page, { databaseUrl: studio.databaseUrl! })
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-015: a grid and a board ask only the fields they draw, each answer keyed by its GET naming those fields and equal to it, whether the page carried it or it was read after load, each page loaded once with one read of its table and at most one data request after load',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, a grid of the won deals' names and a board of the
      // deals' names grouped by stage
      const studio = await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines opens the grid's page, then the board's
      // THEN: each answer asks and carries only the fields its element draws
      await expectGridAndBoardAskTheirFields(page, { databaseUrl: studio.databaseUrl! })
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-016: each figure a page draws costs the database one statement when it is read and none when the page is asked again with nothing written, and the page shows each figure from one aggregate equal to the reader’s GET of it, whether the page carried it or it was read after load',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, the database reporting each request's cost (read at
      // boot, so spawned), and a page of two figures over two tables
      const studio = await startServerWithSchema(PLAN_GAPS_APP, {
        mode: 'spawn',
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines requests the page with its figures, then without them
      // THEN: the two figures cost two statements, and both are shown
      await expectEachFigureReadOnce(page, { databaseUrl: studio.databaseUrl! })
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-017: a visitor’s requests of a public page that reads data each count once against her address’s request ceiling, and past it the page is refused with 429 and a wait',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a public notice board with no accounts, and a ceiling of three
      // requests per address per window (read at boot, so spawned)
      await startServerWithSchema(NOTICES_APP, {
        mode: 'spawn',
        rateLimitWindowSeconds: 60,
        env: { API_IP_RATE_LIMIT: String(NOTICES_CEILING) },
      })
      await executeQuery(`INSERT INTO notices (title) VALUES (${sqlText(NOTICE)})`)

      // WHEN: a visitor requests the board past the ceiling
      // THEN: each view within it arrives with the notices, the next is refused
      await expectDataPageCountsAgainstTheCeiling(request)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-018: a route value that would add a query to the record read its page’s endpoint names is refused: the page answers as for a missing record, while a plain value shows its record',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, a deal page reading the deal its address names
      await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines opens deal 1, then addresses whose value carries a `?` or a `#`
      // THEN: deal 1 is shown, and the others answer 404 with nothing of it
      await expectFilledValueIsOneSegment(page)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-019: a config whose endpoint places a filled-in value where it would choose the route is refused when it is checked, naming the placeholder',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN (control): a stats page whose value fills a segment after the
      // API area boots (spawned: a refused boot is only observable there)
      await startServerWithSchema(statsApp('/api/tables/$param.area/records'), { mode: 'spawn' })

      // WHEN: the same page lets its value choose the API area itself
      const refused = startServerWithSchema(statsApp('/api/$param.area/overview'), {
        mode: 'spawn',
        freshDatabase: true,
      })

      // THEN: the config is refused, the message naming the placeholder and
      // where a filled-in value may stand
      await expect(refused).rejects.toThrow(/\$param\.area[\s\S]*choose the route/)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-020: a widget’s rows carry each record’s id and the fields it draws, and the time a record last changed only when the widget can save it, whether the page carried them or they were read after load',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, a read-only grid and a list of the won deals' names,
      // and a desk where an admin edits a won deal's name in place
      const studio = await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines opens the grid's, the list's and the desk's pages
      // THEN: each row carries its id and its drawn fields, and its change time
      // only on the desk
      await expectRowsCarryWhatTheirWidgetUses(page, { databaseUrl: studio.databaseUrl! })
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-021: once a reader’s read budget is spent, her page makes none of its planned reads: its figure is drawn as its loading skeleton and its grids draw no row',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      playwright,
    }) => {
      // GIVEN: the studio pipeline, each caller's read budget six reads, the
      // database reporting each request's cost (both read at boot, so spawned)
      await startServerWithSchema(STUDIO_APP, {
        mode: 'spawn',
        env: { RATE_LIMIT_READS: '6', SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      const member = await memberRequest(playwright, page)

      // WHEN: Theo requests the pipeline until his budget is spent
      // THEN: the page costs none of its planned reads and draws none of their answers
      await expectSpentBudgetMakesNoPlannedRead(page.request, member)
      await member.dispose()
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-022: a figure counting a table’s rows beside a grid of the same rows costs the database nothing more than the grid alone, read after a write or asked again, the figure drawn and each answer equal to its GET',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, a page counting the deals beside a grid of every
      // deal, and the same grid alone (spawned: the statement count is read at boot)
      await bootStudio(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        { countStatements: true }
      )

      // WHEN: Ines requests both pages, warm
      // THEN: the figure's count and the grid's count are one statement
      await expectOneCountForFigureAndGrid(page)
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-023: a reader’s first request of a page draws it once: it costs the database what any request of hers that reads the page’s answers costs, her next request costs less, and it arrives with its data',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      playwright,
    }) => {
      // GIVEN: the studio, a page counting the deals beside a grid of them,
      // the database reporting each request's cost (read at boot, so
      // spawned), and Lea, Theo and Ines signed up, Ines on the page
      await startServerWithSchema(STUDIO_APP, {
        mode: 'spawn',
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await executeQuery(SEED)
      await createAuthenticatedMember(COLLEAGUE)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      const colleague = await memberRequest(playwright, page, COLLEAGUE)
      const member = await memberRequest(playwright, page)

      // WHEN: Theo requests the page for the first time, then again
      // THEN: both requests cost the same: the page was drawn once each time
      await expectFirstRequestDrawnOnce(page, colleague, member)
      await colleague.dispose()
      await member.dispose()
    }
  )

  test(
    'APP-PAGES-DATA-PLAN-024: a page showing a table whose records can be shared carries none of that table’s records, for any reader: its grid reads them after load in one batched request, which asks nothing the page carried',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      playwright,
    }) => {
      // GIVEN: the studio, whose handovers can be shared, shown in a grid beside the deals
      await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      const member = await memberRequest(playwright, page)

      // WHEN: an admin and a member request the page, then the admin opens it
      // THEN: neither page carries a handover, and the grid reads them after load
      await expectShareableTableReadAfterLoad(page, member)
      await member.dispose()
    }
  )

  test.fixme(
    'APP-PAGES-DATA-PLAN-025: a figure counting a table whose records can be shared starts from the data block like any figure, while the grid of that table beside it still reads its records after load',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      playwright,
    }) => {
      // GIVEN: the studio, whose handovers can be shared, counted by a figure beside their grid
      await startServerWithSchema(PLAN_GAPS_APP)
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      const member = await memberRequest(playwright, page)

      // WHEN: an admin and a member request the page, then the admin opens it
      // THEN: the count is carried, the records are not, and only the records are read after load
      await expectShareableTableFigureCarriedRecordsReadAfterLoad(page, member)
      await member.dispose()
    }
  )

  // DEC-1775 point 3: a closed panel of a tab set that is an address costs the database nothing.
  test(
    'APP-PAGES-DATA-PLAN-026: a page whose tab set is an address, asked for on one tab, is answered whole while the table only a closed panel reads is held, and reads it only when that tab is the one asked for',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the studio, Ines signed in, and the briefs held by a report in another session
      const server = await startServerWithSchema(STUDIO_APP)
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      const held = await holdTable(server.databaseUrl!, 'briefs')
      try {
        // WHEN: she asks for the account page on its Summary tab, then on its Briefs tab
        // THEN: the first is answered without reading the briefs; the second reads them
        await expectClosedPanelNotRead(page.request, held)
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1775 point 7: a planned read never takes a second place at the door.
  test(
    'APP-PAGES-DATA-PLAN-027: on an instance that works on one request at a time, a page is answered with every planned read in its data block, none refused busy behind the page itself',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the studio on an instance with room for one request and a queue of none
      await startServerWithSchema(STUDIO_APP, {
        mode: 'spawn',
        env: { SOVRIUM_MAX_ACTIVE_REQUESTS: '1', SOVRIUM_MAX_QUEUED_REQUESTS: '0' },
      })
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      // WHEN: Ines asks for the dashboard
      // THEN: its data block answers every planned read
      await expectPlannedReadsTakeNoSecondPlace(page.request)
    }
  )

  // DEC-1775 point 3, amendment A1: a closed panel never changes who is refused.
  test(
    'APP-PAGES-DATA-PLAN-028: a page whose tab set is an address refuses a visitor with no session with the same status whichever tab the address names, when only one panel names the signed-in reader, and answers 404 on every tab when the table its address names for a panel’s options is not declared',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the studio, Ines signed in, and a visitor with no session
      await startServerWithSchema(STUDIO_APP)
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      // WHEN: the visitor asks for her desk on each tab, and Ines for a desk naming no table
      // THEN: the visitor's status and the 404 are the same on every tab
      await expectRefusalSameOnEveryTab(playwright, page)
    }
  )

  // DEC-1778 F (DL3.7): the app's own system read costs no more than the reader's own GET.
  test(
    'APP-PAGES-DATA-PLAN-029: a page reading a deal through the app’s own record endpoint costs the database, asked again, no more than a page reading nothing plus the reader’s own GET of that deal asked again',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: the studio, counting its statements, a deal page reading the
      // deal its address names through the app's own record endpoint
      await startServerWithSchema(PLAN_GAPS_APP, {
        mode: 'spawn',
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: Ines opens a page reading nothing, reads deal 1 and opens its page, each twice
      // THEN: the deal's page costs no more than the empty page and her own read together
      await expectOwnSystemReadCostsNoMore(page.request)
    }
  )

  // 025 is not implemented, so it is not a step of this regression.
  test(
    'APP-PAGES-DATA-PLAN-REGRESSION: a studio’s pipeline page arrives with its data, read once, for each reader exactly what she may see',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      playwright,
    }) => {
      // One boot serves every step: spawned, for the statement count of 001
      await bootStudio(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        { countStatements: true }
      )
      const member = await memberRequest(playwright, page)

      await test.step('APP-PAGES-DATA-PLAN-001: the same rows are read once', async () => {
        await expectSameRowsReadOnce(page)
      })

      await test.step('APP-PAGES-DATA-PLAN-002: each grid gets its own answer, equal to its GET', async () => {
        await expectEachGridItsOwnAnswer(page)
      })

      await test.step('APP-PAGES-DATA-PLAN-003: an admin-only field is nowhere in a member’s page', async () => {
        await expectAdminFieldAbsentForMember(page, member)
      })

      await test.step('APP-PAGES-DATA-PLAN-004: a hidden row is nowhere in a member’s page', async () => {
        await expectHiddenRowAbsentForMember(member)
      })

      await test.step('APP-PAGES-DATA-PLAN-005: each answer is carried once', async () => {
        await expectEachAnswerCarriedOnce(page)
      })

      await test.step('APP-PAGES-DATA-PLAN-006: an answer over the ceiling is read after load, in one batch', async () => {
        await expectOversizedAnswerReadAfterLoad(page)
      })

      await test.step('APP-PAGES-DATA-PLAN-008: an in-app link draws its destination, reading nothing it carried', async () => {
        await expectNavigatedPageDrawsWithoutRequests(page)
      })

      await test.step('APP-PAGES-DATA-PLAN-022: a figure and a grid over the same rows count them once', async () => {
        await expectOneCountForFigureAndGrid(page)
      })

      // Last: it adds a deal the earlier steps would count
      await test.step('APP-PAGES-DATA-PLAN-007: no value can end the data block', async () => {
        await expectValueCannotEndTheBlock(page, executeQuery)
      })

      await member.dispose()

      // Reboot: each caller's read budget six reads (read at boot)
      await test.step('APP-PAGES-DATA-PLAN-009: planned reads spend the reader’s read budget', async () => {
        await startServerWithSchema(STUDIO_APP, {
          mode: 'spawn',
          env: { RATE_LIMIT_READS: '6' },
          freshDatabase: true,
        })
        await executeQuery(SEED)
        await createAuthenticatedMember(MEMBER)
        await createAuthenticatedAdmin(ADMIN)
        const budgeted = await memberRequest(playwright, page)
        await expectPlannedReadsSpendTheBudget(budgeted)
        await budgeted.dispose()
      })

      // Reboot: the same budget, the database reporting each request's cost
      await test.step('APP-PAGES-DATA-PLAN-021: a spent budget makes none of the planned reads', async () => {
        await startServerWithSchema(STUDIO_APP, {
          mode: 'spawn',
          env: { RATE_LIMIT_READS: '6', SOVRIUM_DB_QUERY_HEADER: 'on' },
          freshDatabase: true,
        })
        await executeQuery(SEED)
        await createAuthenticatedMember(MEMBER)
        await createAuthenticatedAdmin(ADMIN)
        const spending = await memberRequest(playwright, page)
        await expectSpentBudgetMakesNoPlannedRead(page.request, spending)
        await spending.dispose()
      })

      // 023's boot serves 026 too: its database, where 026 holds the briefs
      const studio: { databaseUrl?: string } = {}

      // Reboot: a fresh studio, the database reporting each request's cost, Lea
      // and Theo members, Ines signed in last
      await test.step('APP-PAGES-DATA-PLAN-023: a first request of a page draws it once', async () => {
        const server = await startServerWithSchema(STUDIO_APP, {
          mode: 'spawn',
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          freshDatabase: true,
        })
        studio.databaseUrl = server.databaseUrl
        await executeQuery(SEED)
        await createAuthenticatedMember(COLLEAGUE)
        await createAuthenticatedMember(MEMBER)
        await createAuthenticatedAdmin(ADMIN)
        const colleague = await memberRequest(playwright, page, COLLEAGUE)
        const firstTimer = await memberRequest(playwright, page)
        await expectFirstRequestDrawnOnce(page, colleague, firstTimer)
        await colleague.dispose()
        await firstTimer.dispose()
      })

      // Same boot: the briefs held by a report in another session
      await test.step('APP-PAGES-DATA-PLAN-026: a closed panel of a tab set that is an address is not read', async () => {
        const held = await holdTable(studio.databaseUrl!, 'briefs')
        try {
          await expectClosedPanelNotRead(page.request, held)
        } finally {
          await held.release()
        }
      })

      // Same boot: a visitor with no session, and Ines
      await test.step('APP-PAGES-DATA-PLAN-028: a refusal is the same whichever tab the address names', async () => {
        await expectRefusalSameOnEveryTab(playwright, page)
      })

      // Reboot: the studio on an instance with room for one request and a queue of none
      await test.step('APP-PAGES-DATA-PLAN-027: the planned reads of a page take no second place at the door', async () => {
        await startServerWithSchema(STUDIO_APP, {
          mode: 'spawn',
          env: { SOVRIUM_MAX_ACTIVE_REQUESTS: '1', SOVRIUM_MAX_QUEUED_REQUESTS: '0' },
          freshDatabase: true,
        })
        await executeQuery(SEED)
        await createAuthenticatedMember(MEMBER)
        await createAuthenticatedAdmin(ADMIN)
        await expectPlannedReadsTakeNoSecondPlace(page.request)
      })

      // Reboot: the studio's view, sparkline, board, list, system figures, figures
      // and deal page, the database reporting each request's cost (for 016)
      const gaps = await startServerWithSchema(PLAN_GAPS_APP, {
        mode: 'spawn',
        freshDatabase: true,
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await executeQuery(GAPS_SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      const gapsStudio = { databaseUrl: gaps.databaseUrl! }

      await test.step('APP-PAGES-DATA-PLAN-010: a grid and a chart bound to a view start from one answer each, the view read once', async () => {
        await expectViewBoundElementsStartFromTheirAnswers(page, gapsStudio)
      })

      await test.step('APP-PAGES-DATA-PLAN-011: a KPI and its sparkline start from one answer each, each read once', async () => {
        await expectSparklineStartsFromItsAnswers(page, gapsStudio)
      })

      await test.step('APP-PAGES-DATA-PLAN-012: a board starts from one answer, its table read once', async () => {
        await expectBoardStartsFromItsAnswer(page, gapsStudio)
      })

      await test.step('APP-PAGES-DATA-PLAN-013: a list starts from one answer asking the fields it shows', async () => {
        await expectViewBoundListCarriedOnce(page, gapsStudio)
      })

      await test.step('APP-PAGES-DATA-PLAN-014: figures from the app’s own endpoint of a table start from one answer', async () => {
        await expectSystemFiguresStartFromOneAnswer(page, gapsStudio)
      })

      await test.step('APP-PAGES-DATA-PLAN-015: a grid and a board ask only the fields they draw', async () => {
        await expectGridAndBoardAskTheirFields(page, gapsStudio)
      })

      await test.step('APP-PAGES-DATA-PLAN-020: a row carries its id, its drawn fields and its version only where it can be saved', async () => {
        await expectRowsCarryWhatTheirWidgetUses(page, gapsStudio)
      })

      await test.step('APP-PAGES-DATA-PLAN-024: a shareable table’s records are read after load, for any reader', async () => {
        const theo = await memberRequest(playwright, page)
        await expectShareableTableReadAfterLoad(page, theo)
        await theo.dispose()
      })

      await test.step('APP-PAGES-DATA-PLAN-016: each figure costs one statement when read and none asked again, and is shown', async () => {
        await expectEachFigureReadOnce(page, gapsStudio)
      })

      await test.step('APP-PAGES-DATA-PLAN-018: a route value is one segment of the endpoint it fills', async () => {
        await expectFilledValueIsOneSegment(page)
      })

      await test.step('APP-PAGES-DATA-PLAN-029: the app’s own system read costs no more than the reader’s own GET', async () => {
        await expectOwnSystemReadCostsNoMore(page.request)
      })

      // Reboot: a public notice board, a ceiling of three requests per address
      await test.step('APP-PAGES-DATA-PLAN-017: a data page counts once at the address ceiling', async () => {
        await startServerWithSchema(NOTICES_APP, {
          mode: 'spawn',
          freshDatabase: true,
          rateLimitWindowSeconds: 60,
          env: { API_IP_RATE_LIMIT: String(NOTICES_CEILING) },
        })
        await executeQuery(`INSERT INTO notices (title) VALUES (${sqlText(NOTICE)})`)
        await expectDataPageCountsAgainstTheCeiling(page.request)
      })

      // Reboot: a stats page filling its value after the API area, then before it
      await test.step('APP-PAGES-DATA-PLAN-019: a value placed where it would choose the route is refused', async () => {
        await startServerWithSchema(statsApp('/api/tables/$param.area/records'), {
          mode: 'spawn',
          freshDatabase: true,
        })
        const refused = startServerWithSchema(statsApp('/api/$param.area/overview'), {
          mode: 'spawn',
          freshDatabase: true,
        })
        await expect(refused).rejects.toThrow(/\$param\.area[\s\S]*choose the route/)
      })
    }
  )
})
