/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, userAccessInsert } from '@/specs/fixtures'
import type { AuthResult, ExecuteQueryFn, SignUpData } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the row-level door matrix
 *
 * Source: docs/user-stories/as-developer/tables/permissions/row-level-door-matrix.md
 * User Story: US-TABLES-PERMISSIONS-ROW-LEVEL-DOOR-MATRIX
 * Registry: specs/tables/permissions/row-level-doors.ts (read by the door census gate)
 *
 * One app, one boot, four tables — one per row rule family — and the same
 * question asked of every door the records API opens onto a row: does a row
 * the list hides from Théo answer exactly as a row that does not exist?
 *
 *   notes      owner-only   `created_by eq $currentUser.id`
 *   bulletins  role         `audience eq $currentUser.role`
 *   tickets    assignment   `client_id in $currentUser.assignments.clients`
 *   documents  empty value  `status neq draft` — the hidden row's status is empty
 *
 * The fifth family, the top role, is asked of the same doors: Inès, the
 * admin, reaches every hidden row, which is also each door's proof that it
 * really serves the row the member is refused.
 *
 * Every table declares a `read` rule only. That is the doctrine under test:
 * a row the list hides is a missing row to every other door, the write doors
 * included, whatever their own rules say.
 *
 * Every row id is seeded from 101, so no write through the API collides with
 * the sequence. Each row has one job (`ROW_PLAN`), so the doors that write
 * never disturb what another door reads.
 */

/** The id no record holds: what every hidden row must answer like. */
const MISSING = '999'

const ADMIN = { email: 'ines.morel@harbour.example', password: 'Harbour-Admin-2026!' } as const
const OWNER = { email: 'lina.haddad@harbour.example', password: 'Harbour-Lina-2026!' } as const
const MEMBER = { email: 'theo.martin@harbour.example', password: 'Harbour-Theo-2026!' } as const

/** The four rule families, each on its own table. */
const FAMILIES = [
  { table: 'notes', family: 'owner-only', label: 'Team note', prefix: 'NT' },
  { table: 'bulletins', family: 'role', label: 'Bulletin', prefix: 'BL' },
  { table: 'tickets', family: 'assignment', label: 'Support ticket', prefix: 'TK' },
  { table: 'documents', family: 'empty value', label: 'Runbook', prefix: 'RB' },
] as const

type Family = (typeof FAMILIES)[number]

/** What each seeded row is for: visible to Théo or hidden from him, live or in the trash. */
const ROW_PLAN = {
  visible: 101,
  hidden: 102,
  memberDeletes: 103,
  hiddenTrashed: 104,
  memberRestores: 105,
  memberBatchRestores: 106,
  memberFormDeletes: 107,
  memberBatchDeletes: 108,
  memberPostBatchDeletes: 109,
  memberBulkDeletes: 110,
  adminDeletes: 112,
  adminRestores: 113,
  adminBatchRestores: 114,
  adminBatchDeletes: 115,
  adminBulkDeletes: 116,
  adminAmends: 117,
  memberImportsOver: 118,
  adminUpserts: 119,
} as const

const HIDDEN_ROWS: ReadonlySet<number> = new Set([102, 104, 112, 113, 114, 115, 116, 117, 118, 119])
const TRASHED_ROWS: ReadonlySet<number> = new Set([104, 105, 106, 113, 114])

const titleOf = (family: Family, id: number) => `${family.label} #${id}`
const refOf = (family: Family, id: number) => `${family.prefix}-${id}`

const tableBase = (id: number, name: string, ruleField: Record<string, unknown>) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'ref', type: 'single-line-text' as const, unique: true },
    { id: 3, name: 'note', type: 'single-line-text' as const },
    ruleField,
    {
      id: 5,
      name: 'close_button',
      type: 'button' as const,
      label: 'Close',
      action: 'automation' as const,
      automation: 'log-press',
    },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: ['admin', 'member'],
    update: ['admin', 'member'],
    delete: ['admin', 'member'],
    comment: ['admin', 'member'],
  },
  views: [{ id: `all-${name}`, name: `All ${name}` }],
})

const readRule = (field: string, operator: 'eq' | 'neq' | 'in', value: string) => ({
  rowLevelPermissions: { read: { when: { field, operator, value } } },
})

const readStateLink = (id: number, name: string, relatedTable: string) => ({
  id,
  name,
  type: 'relationship' as const,
  relatedTable,
  relationType: 'many-to-one' as const,
  readState: true,
})

/** A dispatch cites rows of one family through a many-to-many relationship. */
const citedLink = (id: number, family: Family) => ({
  id,
  name: `cited_${family.table}`,
  type: 'relationship' as const,
  relatedTable: family.table,
  relationType: 'many-to-many' as const,
  displayField: 'title',
})

/** Which row of a family a server-drawn list asks for. */
const CITED_ROW = { hidden: '102', missing: MISSING, visible: '101' } as const

/** A list of the dispatches citing one row of a family, drawn on the server. */
const citingList = (family: Family, which: keyof typeof CITED_ROW) => ({
  type: 'list' as const,
  props: { id: `citing-${which}-${family.table}` },
  dataSource: {
    table: 'dispatches',
    filter: [{ field: `cited_${family.table}`, operator: 'eq', value: CITED_ROW[which] }],
    sort: [{ field: 'title', direction: 'asc' as const }],
  },
  listDisplay: { emptyMessage: 'No dispatch cites this record.' },
  children: [{ type: 'text' as const, element: 'p' as const, content: '$record.title' }],
})

const DOOR_MATRIX_APP = {
  name: 'harbour-office',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      ...tableBase(2, 'notes', { id: 4, name: 'created_by', type: 'created-by' as const }),
      ...readRule('created_by', 'eq', '$currentUser.id'),
    },
    {
      ...tableBase(3, 'bulletins', { id: 4, name: 'audience', type: 'single-line-text' as const }),
      ...readRule('audience', 'eq', '$currentUser.role'),
    },
    {
      ...tableBase(4, 'tickets', { id: 4, name: 'client_id', type: 'single-line-text' as const }),
      ...readRule('client_id', 'in', '$currentUser.assignments.clients'),
    },
    {
      ...tableBase(5, 'documents', {
        id: 4,
        name: 'status',
        type: 'single-select' as const,
        options: ['draft', 'published'],
      }),
      ...readRule('status', 'neq', 'draft'),
    },
    {
      id: 6,
      name: 'replies',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const },
        readStateLink(2, 'note', 'notes'),
        readStateLink(3, 'bulletin', 'bulletins'),
        readStateLink(4, 'ticket', 'tickets'),
        readStateLink(5, 'document', 'documents'),
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 7,
      name: 'press_log',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
    },
    {
      id: 8,
      name: 'dispatches',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        ...FAMILIES.map((family, index) => citedLink(index + 2, family)),
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'dispatch-desk',
      path: '/dispatch-desk',
      meta: { lang: 'en-US', title: 'Dispatch desk', description: 'Dispatches by cited record' },
      components: FAMILIES.flatMap((family) =>
        (['hidden', 'missing', 'visible'] as const).map((which) => citingList(family, which))
      ),
    },
  ],
  automations: [
    {
      name: 'log-press',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'log',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'press_log', data: { note: 'pressed' } },
        },
      ],
    },
  ],
}

/** What the matrix needs from the test's fixtures. */
interface DoorFixtures {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  /** Swap the request's session to Inès's or Théo's, with no new sign-in. */
  readonly as: (who: 'admin' | 'member') => Promise<void>
}

interface StageFixtures {
  readonly page: Page
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly startServerWithSchema: (
    schema: never,
    options: { env: Record<string, string> }
  ) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly createAuthenticatedMember: (data?: Partial<SignUpData>) => Promise<AuthResult>
}

const sqlText = (value: string | null) =>
  value === null ? 'NULL' : `'${value.replace(/'/g, "''")}'`

/** The value of the ruled field that shows a row to Théo, or hides it. */
function ruledValue(family: Family, hidden: boolean, ids: { lina: string; theo: string }) {
  switch (family.table) {
    case 'notes':
      return hidden ? ids.lina : ids.theo
    case 'bulletins':
      return hidden ? 'viewer' : 'member'
    case 'tickets':
      return hidden ? 'c2' : 'c1'
    case 'documents':
      return hidden ? null : 'published'
  }
}

const RULED_COLUMN: Readonly<Record<Family['table'], string>> = {
  notes: 'created_by',
  bulletins: 'audience',
  tickets: 'client_id',
  documents: 'status',
}

/**
 * Boot the harbour office, enrol Inès (admin), Lina (member, owner of the
 * hidden notes) and Théo (member, assigned the client `c1`), and seed every
 * planned row of every family. Ends signed in as Théo.
 */
async function stageDoorMatrix(fixtures: StageFixtures): Promise<DoorFixtures> {
  const { page, request, startServerWithSchema, executeQuery } = fixtures
  // The regression asks every door twice per family inside one rate-limit
  // window; the records budgets are raised so a 429 never stands in for a door.
  await startServerWithSchema(DOOR_MATRIX_APP as never, {
    env: { RATE_LIMIT_WRITES: '2000', RATE_LIMIT_READS: '5000' },
  })
  await fixtures.createAuthenticatedAdmin({ ...ADMIN, name: 'Inès Morel' })
  const adminCookies = await page.context().cookies()
  const { user: lina } = await fixtures.createAuthenticatedMember({ ...OWNER, name: 'Lina Haddad' })
  const { user: theo } = await fixtures.createAuthenticatedMember({
    ...MEMBER,
    name: 'Théo Martin',
  })
  await executeQuery([
    "INSERT INTO clients (id, name) VALUES ('c1', 'Quay Logistics'), ('c2', 'Dune Freight')",
    userAccessInsert('postgres', {
      userId: theo.id,
      tableSlug: 'clients',
      recordIds: ['c1'],
      role: 'member',
    }),
  ])
  const ids = { lina: lina.id, theo: theo.id }
  for (const family of FAMILIES) {
    const values = Object.values(ROW_PLAN).map((id) => {
      const hidden = HIDDEN_ROWS.has(id)
      const deletedAt = TRASHED_ROWS.has(id) ? 'NOW()' : 'NULL'
      return `(${id}, ${sqlText(titleOf(family, id))}, ${sqlText(refOf(family, id))}, ${sqlText(ruledValue(family, hidden, ids))}, ${deletedAt})`
    })
    await executeQuery(
      `INSERT INTO ${family.table} (id, title, ref, ${RULED_COLUMN[family.table]}, deleted_at) VALUES ${values.join(', ')}`
    )
  }
  // Each switch below would otherwise be a sign-in, and a regression asking
  // every door twice would run into the sign-in rate limit.
  const memberCookies = await page.context().cookies()
  const as = async (who: 'admin' | 'member') => {
    await page.context().clearCookies()
    await page.context().addCookies(who === 'admin' ? adminCookies : memberCookies)
  }
  await seedCitations({ request, executeQuery, as })
  return { request, executeQuery, as }
}

const DISPATCH = {
  citesHidden: 'Dispatch citing the hidden rows',
  citesVisible: 'Dispatch citing the visible rows',
  citesNothing: 'Dispatch citing nothing',
} as const

const REPLY = { onHidden: 301, onVisible: 302 } as const

/** A dispatch's citations: the same row id in every family. */
const citesInEveryFamily = (id: string) =>
  Object.fromEntries(FAMILIES.map((family) => [`cited_${family.table}`, [id]]))

/** A reply's four single-column links, every one to the same row id. */
const linksInEveryFamily = (id: number) => `${id}, ${id}, ${id}, ${id}`

/**
 * Inès files three dispatches, one citing the hidden row of every family, one
 * citing the visible row, one citing nothing; and two replies point, through
 * their single-column links, one at the hidden rows and one at the visible
 * rows. Ends signed in as Théo.
 */
async function seedCitations({ request, executeQuery, as }: DoorFixtures) {
  await as('admin')
  for (const data of [
    { title: DISPATCH.citesHidden, ...citesInEveryFamily(String(ROW_PLAN.hidden)) },
    { title: DISPATCH.citesVisible, ...citesInEveryFamily(String(ROW_PLAN.visible)) },
    { title: DISPATCH.citesNothing },
  ]) {
    const created = await request.post('/api/tables/dispatches/records', { data })
    expect(created.status(), data.title).toBe(201)
  }
  await as('member')
  await executeQuery(
    `INSERT INTO replies (id, body, note, bulletin, ticket, document) VALUES (${REPLY.onHidden}, 'On the hidden rows', ${linksInEveryFamily(ROW_PLAN.hidden)}), (${REPLY.onVisible}, 'On the visible rows', ${linksInEveryFamily(ROW_PLAN.visible)})`
  )
}

/** An answer as the caller sees it: its status and its body. */
async function answerOf(response: APIResponse) {
  const text = await response.text()
  const body = (() => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return text
    }
  })()
  return { status: response.status(), body }
}

/**
 * The door answers the hidden row exactly as the id no record holds — same
 * status, same body — on every family's table.
 */
async function expectHiddenAnsweredAsMissing(
  door: (family: Family, id: string) => Promise<APIResponse>,
  hiddenId: number = ROW_PLAN.hidden
) {
  for (const family of FAMILIES) {
    const missing = await answerOf(await door(family, MISSING))
    const hidden = await answerOf(await door(family, String(hiddenId)))
    expect(hidden, `${family.family}: hidden row ${hiddenId} answers as a missing one`).toEqual(
      missing
    )
  }
}

const recordsUrl = (family: Family, suffix = '') => `/api/tables/${family.table}/records${suffix}`

const viewUrl = (family: Family) => `/api/tables/${family.table}/views/all-${family.table}/records`
const trashUrl = (family: Family) => `/api/tables/${family.table}/trash`

/** Every id a list answers, on one page large enough to hold the whole table. */
async function listedIds(request: APIRequestContext, url: string): Promise<string[]> {
  const response = await request.get(`${url}${url.includes('?') ? '&' : '?'}limit=100`)
  expect(response.status(), url).toBe(200)
  const { records } = (await response.json()) as { records: { id: string | number }[] }
  return records.map((record) => String(record.id))
}

async function storedRow(executeQuery: ExecuteQueryFn, family: Family, id: number) {
  const { rows } = await executeQuery(
    `SELECT title, note, deleted_at FROM ${family.table} WHERE id = ${id}`
  )
  return rows[0] as { title: string; note: string | null; deleted_at: unknown }
}

/** The hidden row Théo was refused is still there, as it was seeded. */
async function expectUntouched(executeQuery: ExecuteQueryFn, id: number, trashed = false) {
  for (const family of FAMILIES) {
    const row = await storedRow(executeQuery, family, id)
    expect(row.title, `${family.family}: row ${id} kept its title`).toBe(titleOf(family, id))
    expect(row.note, `${family.family}: row ${id} kept its note`).toBeNull()
    expect(row.deleted_at === null, `${family.family}: row ${id} trashed = ${trashed}`).toBe(
      !trashed
    )
  }
}

// ─── One helper per door kind; each starts and ends signed in as Théo ───────

async function expectRecordsListHidesTheRow({ request, as }: DoorFixtures) {
  for (const family of FAMILIES) {
    const listed = await listedIds(request, recordsUrl(family))
    expect(listed, family.family).toContain(String(ROW_PLAN.visible))
    expect(listed, family.family).not.toContain(String(ROW_PLAN.hidden))
    const searchedHidden = await listedIds(
      request,
      `${recordsUrl(family)}?q=${encodeURIComponent(titleOf(family, ROW_PLAN.hidden))}`
    )
    expect(searchedHidden, `${family.family}: search`).toEqual([])
    const searchedVisible = await listedIds(
      request,
      `${recordsUrl(family)}?q=${encodeURIComponent(titleOf(family, ROW_PLAN.visible))}`
    )
    expect(searchedVisible, `${family.family}: search`).toEqual([String(ROW_PLAN.visible)])
  }
  await as('admin')
  for (const family of FAMILIES) {
    expect(await listedIds(request, recordsUrl(family)), family.family).toContain(
      String(ROW_PLAN.hidden)
    )
  }
  await as('member')
}

async function expectSingleReadAnswersMissing({ request, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing((family, id) => request.get(recordsUrl(family, `/${id}`)))
  for (const family of FAMILIES) {
    expect((await request.get(recordsUrl(family, `/${ROW_PLAN.visible}`))).status()).toBe(200)
  }
  await as('admin')
  for (const family of FAMILIES) {
    expect((await request.get(recordsUrl(family, `/${ROW_PLAN.hidden}`))).status()).toBe(200)
  }
  await as('member')
}

async function countOf(request: APIRequestContext, family: Family): Promise<number> {
  const response = await request.get(`/api/tables/${family.table}/aggregate`)
  expect(response.status(), family.family).toBe(200)
  return Number(((await response.json()) as { aggregations: { count: number } }).aggregations.count)
}

async function expectAggregateCountsNoHiddenRow({ request, as }: DoorFixtures) {
  const memberCounts: number[] = []
  for (const family of FAMILIES) {
    const count = await countOf(request, family)
    expect(count, family.family).toBe((await listedIds(request, recordsUrl(family))).length)
    memberCounts.push(count)
  }
  await as('admin')
  for (const [index, family] of FAMILIES.entries()) {
    const count = await countOf(request, family)
    expect(count, family.family).toBe((await listedIds(request, recordsUrl(family))).length)
    expect(count, `${family.family}: the admin counts the hidden rows`).toBeGreaterThan(
      memberCounts[index]!
    )
  }
  await as('member')
}

async function expectViewRecordsHideTheRow({ request, as }: DoorFixtures) {
  for (const family of FAMILIES) {
    const listed = await listedIds(request, viewUrl(family))
    expect(listed, family.family).toContain(String(ROW_PLAN.visible))
    expect(listed, family.family).not.toContain(String(ROW_PLAN.hidden))
  }
  await as('admin')
  for (const family of FAMILIES) {
    expect(await listedIds(request, viewUrl(family)), family.family).toContain(
      String(ROW_PLAN.hidden)
    )
  }
  await as('member')
}

/** The count of one view's figures (`aggregate?view=`), with an optional filter. */
async function viewCountOf(
  request: APIRequestContext,
  family: Family,
  filter?: string
): Promise<number> {
  const response = await request.get(`/api/tables/${family.table}/aggregate`, {
    params: { view: `all-${family.table}`, ...(filter === undefined ? {} : { filter }) },
  })
  expect(response.status(), family.family).toBe(200)
  return Number(((await response.json()) as { aggregations: { count: number } }).aggregations.count)
}

const titleIs = (title: string) =>
  JSON.stringify({ and: [{ field: 'title', operator: 'equals', value: title }] })

async function expectViewFiguresCountNoHiddenRow({ request, as }: DoorFixtures) {
  const memberCounts: number[] = []
  for (const family of FAMILIES) {
    const count = await viewCountOf(request, family)
    expect(count, family.family).toBe((await listedIds(request, viewUrl(family))).length)
    memberCounts.push(count)
    // A filter naming the hidden row counts it as a title no record holds
    expect(
      await viewCountOf(request, family, titleIs(titleOf(family, ROW_PLAN.hidden))),
      family.family
    ).toBe(await viewCountOf(request, family, titleIs(`${family.label} #${MISSING}`)))
    expect(
      await viewCountOf(request, family, titleIs(titleOf(family, ROW_PLAN.visible))),
      family.family
    ).toBe(1)
  }
  await as('admin')
  for (const [index, family] of FAMILIES.entries()) {
    const count = await viewCountOf(request, family)
    expect(count, family.family).toBe((await listedIds(request, viewUrl(family))).length)
    expect(count, `${family.family}: the admin counts the hidden rows`).toBeGreaterThan(
      memberCounts[index]!
    )
    expect(
      await viewCountOf(request, family, titleIs(titleOf(family, ROW_PLAN.hidden))),
      family.family
    ).toBe(1)
  }
  await as('member')
}

async function expectCsvExportHidesTheRow({ request, as }: DoorFixtures) {
  for (const family of FAMILIES) {
    const csv = await request.get(`/api/tables/${family.table}/export`)
    expect(csv.status(), family.family).toBe(200)
    const text = await csv.text()
    expect(text, family.family).toContain(titleOf(family, ROW_PLAN.visible))
    expect(text, family.family).not.toContain(titleOf(family, ROW_PLAN.hidden))
  }
  await as('admin')
  for (const family of FAMILIES) {
    const text = await (await request.get(`/api/tables/${family.table}/export`)).text()
    expect(text, family.family).toContain(titleOf(family, ROW_PLAN.hidden))
  }
  await as('member')
}

async function expectTrashHidesTheRow({ request, as }: DoorFixtures) {
  for (const family of FAMILIES) {
    const listed = await listedIds(request, trashUrl(family))
    expect(listed, family.family).toContain(String(ROW_PLAN.memberRestores))
    expect(listed, family.family).not.toContain(String(ROW_PLAN.hiddenTrashed))
  }
  await as('admin')
  for (const family of FAMILIES) {
    expect(await listedIds(request, trashUrl(family)), family.family).toContain(
      String(ROW_PLAN.hiddenTrashed)
    )
  }
  await as('member')
}

async function expectUpdateDoorsAnswerMissing({ request, executeQuery, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.patch(recordsUrl(family, `/${id}`), { data: { fields: { note: 'Théo was here' } } })
  )
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.post(recordsUrl(family, `/${id}/update`), {
      form: { note: 'Théo was here', _redirect: '/' },
      maxRedirects: 0,
    })
  )
  await expectUntouched(executeQuery, ROW_PLAN.hidden)
  for (const family of FAMILIES) {
    const own = await request.patch(recordsUrl(family, `/${ROW_PLAN.visible}`), {
      data: { fields: { note: 'Checked by Théo' } },
    })
    expect(own.status(), family.family).toBe(200)
  }
  await as('admin')
  for (const family of FAMILIES) {
    const bypass = await request.patch(recordsUrl(family, `/${ROW_PLAN.adminDeletes}`), {
      data: { fields: { note: 'Checked by Inès' } },
    })
    expect(bypass.status(), family.family).toBe(200)
  }
  await as('member')
}

async function expectDeleteDoorsAnswerMissing({ request, executeQuery, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing((family, id) => request.delete(recordsUrl(family, `/${id}`)))
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.post(recordsUrl(family, `/${id}/delete`), {
      form: { _redirect: '/' },
      maxRedirects: 0,
    })
  )
  await expectUntouched(executeQuery, ROW_PLAN.hidden)
  for (const family of FAMILIES) {
    const own = await request.delete(recordsUrl(family, `/${ROW_PLAN.memberDeletes}`))
    expect(own.status(), family.family).toBeLessThan(300)
    const form = await request.post(recordsUrl(family, `/${ROW_PLAN.memberFormDeletes}/delete`), {
      form: { _redirect: '/' },
      maxRedirects: 0,
    })
    expect(form.status(), family.family).toBe(302)
  }
  await as('admin')
  for (const family of FAMILIES) {
    const bypass = await request.delete(recordsUrl(family, `/${ROW_PLAN.adminDeletes}`))
    expect(bypass.status(), family.family).toBeLessThan(300)
  }
  await as('member')
}

async function expectRestoreAnswersMissing({ request, executeQuery, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing(
    (family, id) => request.post(recordsUrl(family, `/${id}/restore`), {}),
    ROW_PLAN.hiddenTrashed
  )
  await expectUntouched(executeQuery, ROW_PLAN.hiddenTrashed, true)
  for (const family of FAMILIES) {
    const own = await request.post(recordsUrl(family, `/${ROW_PLAN.memberRestores}/restore`), {})
    expect(own.status(), family.family).toBe(200)
  }
  await as('admin')
  for (const family of FAMILIES) {
    const bypass = await request.post(recordsUrl(family, `/${ROW_PLAN.adminRestores}/restore`), {})
    expect(bypass.status(), family.family).toBe(200)
  }
  await as('member')
}

async function expectBatchWritesAnswerMissing({ request, executeQuery, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.patch(recordsUrl(family, '/batch'), {
      data: { records: [{ id, fields: { note: 'Théo was here' } }] },
    })
  )
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.delete(recordsUrl(family, '/batch'), { data: { ids: [id] } })
  )
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.post(recordsUrl(family, '/batch/delete'), { data: { ids: [id] } })
  )
  await expectUntouched(executeQuery, ROW_PLAN.hidden)
  for (const family of FAMILIES) {
    const own = await request.patch(recordsUrl(family, '/batch'), {
      data: { records: [{ id: ROW_PLAN.visible, fields: { note: 'Batched by Théo' } }] },
    })
    expect(own.status(), family.family).toBe(200)
    const deleted = await request.delete(recordsUrl(family, '/batch'), {
      data: { ids: [ROW_PLAN.memberBatchDeletes] },
    })
    expect(deleted.status(), family.family).toBe(200)
    const posted = await request.post(recordsUrl(family, '/batch/delete'), {
      data: { ids: [ROW_PLAN.memberPostBatchDeletes] },
    })
    expect(posted.status(), family.family).toBe(200)
  }
  await as('admin')
  for (const family of FAMILIES) {
    const bypass = await request.delete(recordsUrl(family, '/batch'), {
      data: { ids: [ROW_PLAN.adminBatchDeletes] },
    })
    expect(bypass.status(), family.family).toBe(200)
    expect(await bypass.json(), family.family).toEqual({ deleted: 1 })
  }
  await as('member')
}

async function expectBatchRestoreAnswersMissing({ request, executeQuery, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing(
    (family, id) => request.post(recordsUrl(family, '/batch/restore'), { data: { ids: [id] } }),
    ROW_PLAN.hiddenTrashed
  )
  await expectUntouched(executeQuery, ROW_PLAN.hiddenTrashed, true)
  for (const family of FAMILIES) {
    const own = await request.post(recordsUrl(family, '/batch/restore'), {
      data: { ids: [ROW_PLAN.memberBatchRestores] },
    })
    expect(own.status(), family.family).toBe(200)
  }
  await as('admin')
  for (const family of FAMILIES) {
    const bypass = await request.post(recordsUrl(family, '/batch/restore'), {
      data: { ids: [ROW_PLAN.adminBatchRestores] },
    })
    expect(bypass.status(), family.family).toBe(200)
  }
  await as('member')
}

async function expectBulkFormsAnswerMissing({ request, executeQuery, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.post(recordsUrl(family, '/bulk-update'), {
      form: { _ids: JSON.stringify([id]), _data: JSON.stringify({ note: 'Théo was here' }) },
    })
  )
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.post(recordsUrl(family, '/bulk-delete'), { form: { _ids: JSON.stringify([id]) } })
  )
  await expectUntouched(executeQuery, ROW_PLAN.hidden)
  for (const family of FAMILIES) {
    const own = await request.post(recordsUrl(family, '/bulk-update'), {
      form: {
        _ids: JSON.stringify([String(ROW_PLAN.visible)]),
        _data: JSON.stringify({ note: 'Bulk-checked by Théo' }),
      },
    })
    expect(own.status(), family.family).toBe(200)
    const deleted = await request.post(recordsUrl(family, '/bulk-delete'), {
      form: { _ids: JSON.stringify([String(ROW_PLAN.memberBulkDeletes)]) },
    })
    expect(deleted.status(), family.family).toBe(200)
  }
  await as('admin')
  for (const family of FAMILIES) {
    const bypass = await request.post(recordsUrl(family, '/bulk-delete'), {
      form: { _ids: JSON.stringify([String(ROW_PLAN.adminBulkDeletes)]) },
    })
    expect(bypass.status(), family.family).toBe(200)
  }
  await as('member')
}

/** An upsert's or an import's answer, without the ids of what it created. */
async function countsOf(response: APIResponse) {
  const body = (await response.json()) as Record<string, unknown>
  return {
    status: response.status(),
    created: body['created'],
    updated: body['updated'],
    skipped: body['skipped'],
  }
}

async function expectUpsertNeverMatchesTheRow({ request, executeQuery, as }: DoorFixtures) {
  const upsert = (family: Family, title: string, note: string) =>
    request.post(recordsUrl(family, '/upsert'), {
      data: { records: [{ fields: { title, note } }], fieldsToMergeOn: ['title'] },
    })
  for (const family of FAMILIES) {
    const fresh = await countsOf(await upsert(family, `${family.label} never filed`, 'fresh'))
    const onHidden = await countsOf(
      await upsert(family, titleOf(family, ROW_PLAN.hidden), 'Théo was here')
    )
    expect(onHidden, `${family.family}: a hidden row is no match`).toEqual(fresh)
    expect(fresh, family.family).toEqual({
      status: 200,
      created: 1,
      updated: 0,
      skipped: undefined,
    })
    const onOwn = await countsOf(
      await upsert(family, titleOf(family, ROW_PLAN.visible), 'Merged by Théo')
    )
    expect(onOwn, family.family).toEqual({
      status: 200,
      created: 0,
      updated: 1,
      skipped: undefined,
    })
  }
  await expectUntouched(executeQuery, ROW_PLAN.hidden)
  await as('admin')
  for (const family of FAMILIES) {
    const bypass = await countsOf(
      await upsert(family, titleOf(family, ROW_PLAN.adminUpserts), 'Merged by Inès')
    )
    expect(bypass, family.family).toEqual({
      status: 200,
      created: 0,
      updated: 1,
      skipped: undefined,
    })
  }
  await as('member')
}

async function expectImportNeverSkipsOnTheRow({ request, executeQuery, as }: DoorFixtures) {
  const importSkipping = (family: Family, title: string) =>
    request.post(recordsUrl(family, '/import'), {
      data: { records: [{ fields: { title } }], strategy: 'skip', mergeOn: 'title' },
    })
  for (const family of FAMILIES) {
    const fresh = await countsOf(await importSkipping(family, `${family.label} imported fresh`))
    const onHidden = await countsOf(
      await importSkipping(family, titleOf(family, ROW_PLAN.memberImportsOver))
    )
    expect(onHidden, `${family.family}: a hidden row is no duplicate`).toEqual(fresh)
    expect(fresh, family.family).toEqual({ status: 200, created: 1, updated: 0, skipped: 0 })
    const onOwn = await countsOf(await importSkipping(family, titleOf(family, ROW_PLAN.visible)))
    expect(onOwn, family.family).toEqual({ status: 200, created: 0, updated: 0, skipped: 1 })
  }
  await expectUntouched(executeQuery, ROW_PLAN.memberImportsOver)
  await as('admin')
  for (const family of FAMILIES) {
    const bypass = await countsOf(
      await importSkipping(family, titleOf(family, ROW_PLAN.memberImportsOver))
    )
    expect(bypass, family.family).toEqual({ status: 200, created: 0, updated: 0, skipped: 1 })
  }
  await as('member')
}

async function expectUniqueClashOnTheRowAnswersMissing({
  request,
  executeQuery,
  as,
}: DoorFixtures) {
  const fileWithRef = (family: Family, ref: string) =>
    request.post(recordsUrl(family), { data: { fields: { title: 'Duplicate filing', ref } } })
  for (const family of FAMILIES) {
    const outOfReach = await answerOf(
      await request.patch(recordsUrl(family, `/${MISSING}`), { data: { fields: { note: 'x' } } })
    )
    const onHidden = await answerOf(await fileWithRef(family, refOf(family, ROW_PLAN.hidden)))
    expect(onHidden, `${family.family}: a hidden holder is not named`).toEqual(outOfReach)
    expect((await fileWithRef(family, refOf(family, ROW_PLAN.visible))).status()).toBe(409)
  }
  const { rows } = await executeQuery(
    "SELECT COUNT(*)::int AS filed FROM notes WHERE title = 'Duplicate filing'"
  )
  expect(rows[0]).toEqual({ filed: 0 })
  await as('admin')
  for (const family of FAMILIES) {
    expect((await fileWithRef(family, refOf(family, ROW_PLAN.hidden))).status()).toBe(409)
  }
  await as('member')
}

async function expectHistoryAnswersMissing({ request, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.get(recordsUrl(family, `/${id}/history`))
  )
  for (const family of FAMILIES) {
    expect((await request.get(recordsUrl(family, `/${ROW_PLAN.visible}/history`))).status()).toBe(
      200
    )
  }
  await as('admin')
  for (const family of FAMILIES) {
    expect((await request.get(recordsUrl(family, `/${ROW_PLAN.hidden}/history`))).status()).toBe(
      200
    )
  }
  await as('member')
}

async function expectCommentsAnswerMissing({ request, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.get(recordsUrl(family, `/${id}/comments`))
  )
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.post(recordsUrl(family, `/${id}/comments`), {
      data: { content: 'Théo asks about this one' },
    })
  )
  for (const family of FAMILIES) {
    const thread = await request.get(recordsUrl(family, `/${ROW_PLAN.visible}/comments`))
    expect(thread.status(), family.family).toBe(200)
    const posted = await request.post(recordsUrl(family, `/${ROW_PLAN.visible}/comments`), {
      data: { content: `Théo follows up on ${titleOf(family, ROW_PLAN.visible)}` },
    })
    expect(posted.status(), family.family).toBe(201)
  }
  await as('admin')
  for (const family of FAMILIES) {
    const thread = await request.get(recordsUrl(family, `/${ROW_PLAN.hidden}/comments`))
    expect(thread.status(), family.family).toBe(200)
    expect(JSON.stringify(await thread.json())).not.toContain('Théo asks about this one')
  }
  await as('member')
}

async function expectMarkReadAnswersMissing({ request, as }: DoorFixtures) {
  await expectHiddenAnsweredAsMissing((family, id) =>
    request.post(recordsUrl(family, `/${id}/read`))
  )
  for (const family of FAMILIES) {
    expect((await request.post(recordsUrl(family, `/${ROW_PLAN.visible}/read`))).status()).toBe(200)
  }
  await as('admin')
  for (const family of FAMILIES) {
    expect((await request.post(recordsUrl(family, `/${ROW_PLAN.hidden}/read`))).status()).toBe(200)
  }
  await as('member')
}

async function pressCount(executeQuery: ExecuteQueryFn): Promise<number> {
  const { rows } = await executeQuery('SELECT COUNT(*)::int AS presses FROM press_log')
  return Number((rows[0] as { presses: number }).presses)
}

async function expectRecordButtonAnswersMissing({ request, executeQuery, as }: DoorFixtures) {
  const press = (family: Family, id: string) =>
    request.post(recordsUrl(family, `/${id}/buttons/close_button`))
  const before = await pressCount(executeQuery)
  await expectHiddenAnsweredAsMissing(press)
  expect(await pressCount(executeQuery), 'no refused press ran the automation').toBe(before)
  for (const family of FAMILIES) {
    expect((await press(family, String(ROW_PLAN.visible))).status(), family.family).toBe(200)
  }
  await as('admin')
  for (const family of FAMILIES) {
    expect((await press(family, String(ROW_PLAN.hidden))).status(), family.family).toBe(200)
  }
  await as('member')
  expect(await pressCount(executeQuery)).toBe(before + 2 * FAMILIES.length)
}

async function activityRecordIds(request: APIRequestContext, family: Family): Promise<string[]> {
  const response = await request.get(`/api/activity?tableName=${family.table}`)
  expect(response.status(), family.family).toBe(200)
  const { activities } = (await response.json()) as { activities: { recordId: string }[] }
  return activities.map((activity) => String(activity.recordId))
}

async function expectActivityFeedLeavesTheRowOut({ request, as }: DoorFixtures) {
  await as('admin')
  for (const family of FAMILIES) {
    for (const id of [ROW_PLAN.visible, ROW_PLAN.adminAmends]) {
      const touched = await request.patch(recordsUrl(family, `/${id}`), {
        data: { fields: { note: 'Reviewed at the Monday stand-up' } },
      })
      expect(touched.status(), family.family).toBe(200)
    }
    expect(await activityRecordIds(request, family), family.family).toContain(
      String(ROW_PLAN.adminAmends)
    )
  }
  await as('member')
  for (const family of FAMILIES) {
    const feed = await activityRecordIds(request, family)
    expect(feed, family.family).toContain(String(ROW_PLAN.visible))
    expect(feed, family.family).not.toContain(String(ROW_PLAN.adminAmends))
  }
}

// ─── A filter on a link field, the hidden row as the linked one ─────────────

/** The answer to one filter condition on a table, whole: status and body. */
async function filteredAnswer(
  request: APIRequestContext,
  table: string,
  condition: Readonly<Record<string, unknown>>
) {
  const filter = encodeURIComponent(JSON.stringify({ and: [condition] }))
  return answerOf(await request.get(`/api/tables/${table}/records?filter=${filter}&limit=100`))
}

/** The titles of the dispatches one condition answers, sorted. */
async function dispatchesMatching(
  request: APIRequestContext,
  condition: Readonly<Record<string, unknown>>
): Promise<string[]> {
  const { status, body } = await filteredAnswer(request, 'dispatches', condition)
  expect(status, JSON.stringify(condition)).toBe(200)
  const { records } = body as { records: { fields: { title: string } }[] }
  return records.map((record) => record.fields.title).sort()
}

/** The member's answer for the hidden linked row is the answer for a missing one. */
async function expectSameAnswerAsMissing(
  request: APIRequestContext,
  table: string,
  asked: (id: string) => Readonly<Record<string, unknown>>,
  label: string
) {
  const missing = await filteredAnswer(request, table, asked(MISSING))
  const hidden = await filteredAnswer(request, table, asked(String(ROW_PLAN.hidden)))
  expect(hidden, `${label}: the hidden linked row answers as a missing one`).toEqual(missing)
}

const ALL_DISPATCHES = [DISPATCH.citesHidden, DISPATCH.citesNothing, DISPATCH.citesVisible].sort()

async function expectLinkIdConditionsSeeOnlyReadableRows({ request, as }: DoorFixtures) {
  for (const family of FAMILIES) {
    const field = `cited_${family.table}`
    // POSITIVE CONTROL: the visible row's id finds the dispatch citing it
    expect(
      await dispatchesMatching(request, { field, operator: 'equals', value: '101' }),
      `${family.family}: equals the visible row`
    ).toEqual([DISPATCH.citesVisible])
    // equals: the hidden row's id finds nothing, exactly as an id no record holds
    expect(
      await dispatchesMatching(request, { field, operator: 'equals', value: '102' }),
      `${family.family}: equals the hidden row`
    ).toEqual([])
    await expectSameAnswerAsMissing(
      request,
      'dispatches',
      (id) => ({ field, operator: 'equals', value: id }),
      `${family.family}: equals`
    )
    // in: the hidden id in the list adds nothing to the visible one
    expect(
      await dispatchesMatching(request, { field, operator: 'in', value: ['101', '102'] }),
      `${family.family}: in`
    ).toEqual([DISPATCH.citesVisible])
    await expectSameAnswerAsMissing(
      request,
      'dispatches',
      (id) => ({ field, operator: 'in', value: ['101', id] }),
      `${family.family}: in`
    )
    // notEquals: the hidden id leaves out no dispatch, exactly as a missing one
    expect(
      await dispatchesMatching(request, { field, operator: 'notEquals', value: '102' }),
      `${family.family}: notEquals the hidden row`
    ).toEqual(ALL_DISPATCHES)
    await expectSameAnswerAsMissing(
      request,
      'dispatches',
      (id) => ({ field, operator: 'notEquals', value: id }),
      `${family.family}: notEquals`
    )
  }
  await as('admin')
  for (const family of FAMILIES) {
    // The admin reads the hidden row, so its id finds the dispatch citing it
    expect(
      await dispatchesMatching(request, {
        field: `cited_${family.table}`,
        operator: 'equals',
        value: '102',
      }),
      `${family.family}: the admin's equals`
    ).toEqual([DISPATCH.citesHidden])
  }
  await as('member')
}

/**
 * isEmpty and isNotEmpty on a many-to-many field are refused to every caller
 * alike, the admin included: the answer cannot depend on which linked rows the
 * caller may read, so it tells nothing of a hidden one.
 */
async function expectLinkEmptinessRefusedAlike({ request, as }: DoorFixtures) {
  const asked = FAMILIES.flatMap((family) =>
    (['isEmpty', 'isNotEmpty'] as const).map((operator) => ({
      field: `cited_${family.table}`,
      operator,
    }))
  )
  const memberAnswers = []
  for (const condition of asked) {
    memberAnswers.push(await filteredAnswer(request, 'dispatches', condition))
  }
  await as('admin')
  for (const [index, condition] of asked.entries()) {
    const admin = await filteredAnswer(request, 'dispatches', condition)
    expect(admin.status, JSON.stringify(condition)).toBe(400)
    expect(memberAnswers[index], `${JSON.stringify(condition)}: the same answer`).toEqual(admin)
  }
  await as('member')
}

async function expectPageListSeesOnlyReadableRows(page: Page, { as }: DoorFixtures) {
  const drawn = (which: keyof typeof CITED_ROW, family: Family) =>
    page.locator(`#citing-${which}-${family.table}`)
  await page.goto('/dispatch-desk')
  for (const family of FAMILIES) {
    // POSITIVE CONTROL: the list asking for the visible row draws its dispatch
    await expect(drawn('visible', family).locator('p'), family.family).toHaveText([
      DISPATCH.citesVisible,
    ])
    // The list asking for the hidden row draws exactly what the list asking
    // for a missing row draws: its empty message, no dispatch
    await expect(drawn('missing', family), family.family).toHaveText(
      'No dispatch cites this record.'
    )
    await expect(drawn('hidden', family), family.family).toHaveText(
      'No dispatch cites this record.'
    )
  }
  await as('admin')
  await page.goto('/dispatch-desk')
  for (const family of FAMILIES) {
    await expect(drawn('hidden', family).locator('p'), family.family).toHaveText([
      DISPATCH.citesHidden,
    ])
  }
  await as('member')
}

/** The single-column link value of one reply, as Théo reads it. */
async function replyLinkOf(request: APIRequestContext, replyId: number, field: string) {
  const response = await request.get(`/api/tables/replies/records/${replyId}`)
  expect(response.status(), `reply ${replyId}`).toBe(200)
  const { fields } = (await response.json()) as { fields: Record<string, unknown> }
  return fields[field] === null || fields[field] === undefined ? null : String(fields[field])
}

async function expectSingleColumnLinkFilterAgreesWithTheRead({ request }: DoorFixtures) {
  const fieldOf: Readonly<Record<Family['table'], string>> = {
    notes: 'note',
    bulletins: 'bulletin',
    tickets: 'ticket',
    documents: 'document',
  }
  for (const family of FAMILIES) {
    const field = fieldOf[family.table]
    // The reply's own column holds the hidden row's key, and Théo's read of
    // the reply shows it: the key is the reply's value, not the linked row's
    const shown = await replyLinkOf(request, REPLY.onHidden, field)
    // A filter by that key answers exactly the replies whose read shows it
    const { status, body } = await filteredAnswer(request, 'replies', {
      field,
      operator: 'equals',
      value: String(ROW_PLAN.hidden),
    })
    expect(status, family.family).toBe(200)
    const ids = (body as { records: { id: string | number }[] }).records.map((r) => String(r.id))
    expect(ids, `${family.family}: the filter answers what the read shows`).toEqual(
      shown === String(ROW_PLAN.hidden) ? [String(REPLY.onHidden)] : []
    )
    // POSITIVE CONTROL: the visible row's key finds the reply pointing at it
    const visible = await filteredAnswer(request, 'replies', {
      field,
      operator: 'equals',
      value: String(ROW_PLAN.visible),
    })
    expect(
      (visible.body as { records: { id: string | number }[] }).records.map((r) => String(r.id)),
      family.family
    ).toEqual([String(REPLY.onVisible)])
  }
}

// ─── The criteria: one @spec each, then the file's one @regression ──────────

/**
 * A harbour's crew sign-ups, readable by the crew when shared with the team,
 * and crew notices citing sign-ups through a many-to-many field (`-025`). A
 * page draws on the server the notices citing each of three sign-up ids.
 */
const trashedSignUpsApp = {
  name: 'harbour-crew',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'sign_ups',
      fields: [
        { id: 1, name: 'holder', type: 'single-line-text' as const },
        { id: 2, name: 'visibility', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      ...readRule('visibility', 'eq', 'team'),
    },
    {
      id: 2,
      name: 'crew_notices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'cited',
          type: 'relationship' as const,
          relatedTable: 'sign_ups',
          relationType: 'many-to-many' as const,
          displayField: 'holder',
        },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'crew-notices',
      path: '/crew-notices',
      meta: { lang: 'en-US', title: 'Crew notices', description: 'Notices by cited sign-up' },
      components: (
        [
          ['trashed', '2'],
          ['missing', MISSING],
          ['live', '1'],
        ] as const
      ).map(([which, id]) => ({
        type: 'list' as const,
        props: { id: `citing-${which}` },
        dataSource: {
          table: 'crew_notices',
          filter: [{ field: 'cited', operator: 'eq', value: id }],
        },
        listDisplay: { emptyMessage: 'No notice cites this sign-up.' },
        children: [{ type: 'text' as const, element: 'p' as const, content: '$record.title' }],
      })),
    },
  ],
}

/**
 * A notebook app for the sheet operations endpoint (APP-TABLES-ROW-LEVEL-DOOR-026),
 * on its own boot: the matrix app carries no sheet field.
 */
const SHEET_DOOR_APP = {
  name: 'harbour-notebooks',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notebooks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'workbook', type: 'sheet' as const },
        { id: 3, name: 'created_by', type: 'created-by' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
      ...readRule('created_by', 'eq', '$currentUser.id'),
    },
  ],
} as const

/** The sheet operations endpoint of a notebook. */
const sheetDoor = (recordId: string) =>
  `/api/tables/notebooks/records/${recordId}/sheets/workbook/operations`

/** A batch writing one value into A1, made on `version`. */
const writeA1 = (version: number, value: string) => ({
  data: { version, operations: [{ op: 'setCells', sheet: 'sheet1', cells: { A1: { value } } }] },
})

/**
 * Lena's sign-up (1) and Omar's (2), both shared with the team; Théo, a
 * member, files a notice citing each; then Omar's sign-up goes to the trash.
 * Ends signed in as Théo. `freshDatabase` reboots on an empty database, for a
 * regression step following another boot.
 */
async function stageTrashedSignUps(fixtures: {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly startServerWithSchema: (
    schema: never,
    options?: { readonly freshDatabase?: boolean }
  ) => Promise<unknown>
  readonly createAuthenticatedMember: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly freshDatabase?: boolean
}): Promise<void> {
  await fixtures.startServerWithSchema(
    trashedSignUpsApp as never,
    fixtures.freshDatabase === true ? { freshDatabase: true } : undefined
  )
  await fixtures.executeQuery(
    "INSERT INTO sign_ups (id, holder, visibility) VALUES (1, 'Lena Hoffmann', 'team'), (2, 'Omar Said', 'team')"
  )
  await fixtures.createAuthenticatedMember({ ...MEMBER, name: 'Théo Martin' })
  for (const [title, cited] of [
    ['Tide tables for the week', ['1']],
    ['Gangway closed at noon', ['2']],
  ] as const) {
    const filed = await fixtures.request.post('/api/tables/crew_notices/records', {
      data: { fields: { title, cited } },
    })
    expect(filed.status(), `${title}: ${await filed.text()}`).toBe(201)
  }
  await fixtures.executeQuery('UPDATE sign_ups SET deleted_at = CURRENT_TIMESTAMP WHERE id = 2')
}

test.describe('US-TABLES-PERMISSIONS-ROW-LEVEL-DOOR-MATRIX: a row the list hides is a missing row on every door', () => {
  test(
    'APP-TABLES-ROW-LEVEL-DOOR-001: the records list and its search leave out the hidden row of every rule family, and the admin lists it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: four tables, one per rule family, each holding a row Théo may
      // read and one its read rule hides from him
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he lists and searches each table, then Inès does
      // THEN: his answers never hold the hidden row; hers do
      await expectRecordsListHidesTheRow(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-002: a single read of the hidden row answers exactly as a missing record, on every rule family, and the admin reads it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he reads the hidden row and a missing id by address
      // THEN: both answers are identical, his own row opens, and Inès opens the hidden one
      await expectSingleReadAnswersMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-003: an aggregate counts exactly the rows the list holds, never a hidden one, and the admin counts them all',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with rows hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he counts each table, then Inès does
      // THEN: each count matches the caller's own list, and hers is larger
      await expectAggregateCountsNoHiddenRow(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-004: a saved view lists no hidden row, and the admin sees it in the same view',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each table with an unfiltered saved view
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Théo, then Inès, reads each view's records
      // THEN: his view leaves the hidden row out; hers holds it
      await expectViewRecordsHideTheRow(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-005: a CSV export carries no hidden row, and the admin export carries it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he exports each table to CSV, then Inès does
      // THEN: his file names his own row and not the hidden one; hers names both
      await expectCsvExportHidesTheRow(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-006: the trash lists no hidden trashed row, and the admin trash lists it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a trashed row hidden from Théo
      // and a trashed row of his own
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he lists each table's trash, then Inès does
      // THEN: his trash holds his row only; hers holds the hidden one
      await expectTrashHidesTheRow(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-007: an update of the hidden row, by PATCH or by the edit form, answers exactly as a missing record and writes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he amends the hidden row and a missing id, by PATCH and by the edit form
      // THEN: the answers are identical, the row is untouched, his own row
      // takes his change, and Inès amends a hidden row
      await expectUpdateDoorsAnswerMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-008: a delete of the hidden row, by DELETE or by the delete form, answers exactly as a missing record and deletes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he deletes the hidden row and a missing id, by DELETE and by the delete form
      // THEN: the answers are identical, the row stays live, his own rows go,
      // and Inès deletes a hidden row
      await expectDeleteDoorsAnswerMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-009: a restore of the hidden trashed row answers exactly as a missing record and leaves it in the trash',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a trashed row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he restores the hidden trashed row and a missing id
      // THEN: the answers are identical, the row stays trashed, his own comes
      // back, and Inès restores a hidden one
      await expectRestoreAnswersMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-010: a batch update or batch delete naming the hidden row answers exactly as one naming a missing record, and writes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he batch-updates and batch-deletes (both routes) the hidden row and a missing id
      // THEN: the answers are identical, the row is untouched, his own rows
      // are written, and Inès batch-deletes a hidden row
      await expectBatchWritesAnswerMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-011: a batch restore naming the hidden trashed row answers exactly as one naming a missing record',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a trashed row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he batch-restores the hidden trashed row and a missing id
      // THEN: the answers are identical, the row stays trashed, his own comes
      // back, and Inès batch-restores a hidden one
      await expectBatchRestoreAnswersMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-012: a bulk-update or bulk-delete form naming the hidden row answers exactly as one naming a missing record, and writes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he posts the grid's bulk-update and bulk-delete forms for the hidden row and a missing id
      // THEN: the answers are identical, the row is untouched, his own rows
      // are written, and Inès bulk-deletes a hidden row
      await expectBulkFormsAnswerMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-013: an upsert keyed on the hidden row never merges onto it, and answers as a key no record holds',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he upserts by title, once on the hidden row's title and once on a fresh one
      // THEN: both create one record, the hidden row is untouched, his own
      // title merges, and Inès merges onto a hidden row
      await expectUpsertNeverMatchesTheRow(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-014: an import skipping duplicates never counts the hidden row as one, and answers as a value no record holds',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he imports a row titled as the hidden one, and one with a fresh title
      // THEN: both are created, his own title is skipped, and Inès skips the hidden one
      await expectImportNeverSkipsOnTheRow(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-015: a create clashing with a unique value only the hidden row holds answers as a write out of reach, never a 409 naming it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each row carrying a unique reference
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he files a record reusing the hidden row's reference, then his own row's
      // THEN: the first is answered as an update of a missing record, the
      // second is a 409, nothing is filed, and Inès gets the 409 on both
      await expectUniqueClashOnTheRowAnswersMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-016: the history of the hidden row answers exactly as a missing record, and the admin reads it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he asks for the hidden row's history and a missing id's
      // THEN: the answers are identical; his own row's history and Inès's read of the hidden one open
      await expectHistoryAnswersMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-017: the comment thread of the hidden row, read or posted to, answers exactly as a missing record',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each with a row hidden from Théo
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he reads and posts to the hidden row's thread and a missing id's
      // THEN: the answers are identical, his own thread takes his comment, and
      // Inès finds no comment of his on the hidden row
      await expectCommentsAnswerMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-018: marking the hidden row read answers exactly as a missing record',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each a parent of a read-state relationship
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he marks the hidden row read, and a missing id
      // THEN: the answers are identical; his own row and Inès's hidden one are marked
      await expectMarkReadAnswersMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-019: pressing a record button on the hidden row answers exactly as a missing record and runs nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each row with a Close button that logs a press
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he presses Close on the hidden row and on a missing id
      // THEN: the answers are identical and nothing is logged; his own press
      // and Inès's press on the hidden row are logged
      await expectRecordButtonAnswersMissing(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-020: the activity feed leaves out every entry of the hidden row, and the admin feed holds them',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, and Inès amending Théo's row and the hidden one
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Théo reads the activity feed of each table
      // THEN: it holds his row's entries and none of the hidden row's
      await expectActivityFeedLeavesTheRowOut(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-021: a filter by linked record id on a many-to-many field matches only the linked rows the member may read, so the hidden row answers exactly as a missing one, and the admin matches it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: dispatches citing, through a many-to-many field per rule
      // family, the row each rule hides from Théo, the row he may read, or nothing
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: he filters the dispatches with equals, in and notEquals by the
      // hidden row's id, by an id no record holds and by his own row's id
      // THEN: the hidden id answers byte for byte as the missing one, his own
      // row's id finds its dispatch, and Inès's equals finds the hidden citation
      await expectLinkIdConditionsSeeOnlyReadableRows(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-022: isEmpty and isNotEmpty on a many-to-many field answer the member exactly as they answer the admin, so they tell nothing of a linked row she may not read',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same dispatches, one of them citing only hidden rows
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Théo, then Inès, filters the dispatches with isEmpty and isNotEmpty
      // THEN: both are refused, and Théo's answer is Inès's, status and body
      await expectLinkEmptinessRefusedAlike(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-023: a list drawn on the server and filtered with eq on a many-to-many field draws for the hidden row exactly what it draws for a missing one, and the admin sees the citation',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a dispatch desk page listing, per rule family, the dispatches
      // citing the hidden row, a missing row and the visible row
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Théo, then Inès, opens the page
      // THEN: Théo's hidden-row list draws what the missing-row list draws,
      // his visible-row list draws its dispatch, and Inès's hidden-row list draws its citation
      await expectPageListSeesOnlyReadableRows(page, doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-024: a filter by linked record id on a single-column link field answers exactly the records whose read shows that id',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: two replies whose single-column links point, per rule family,
      // at the row the rule hides from Théo and at the row he may read
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Théo reads the reply on the hidden rows and filters the replies by each key
      // THEN: the filter answers the reply exactly when his read of it shows the key
      await expectSingleColumnLinkFilterAgreesWithTheRead(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-025: a list drawn on the server and filtered on a many-to-many field by the id of a linked record in the trash, which the related table’s row rule would let its reader read, draws what it draws for an id no record holds, as the records API answers that reader',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, executeQuery, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: crew notices citing sign-ups through a many-to-many field, one
      // notice citing the sign-up now in the trash, another citing a live one
      await stageTrashedSignUps({
        ...{ request, executeQuery, startServerWithSchema, createAuthenticatedMember },
      })

      // AND (control): his records API matches no notice by the trashed
      // sign-up's id, as for an id no record holds, and finds the live one's
      const cited = async (id: string) => {
        const filter = encodeURIComponent(
          JSON.stringify({ and: [{ field: 'cited', operator: 'equals', value: id }] })
        )
        const answer = await request.get(`/api/tables/crew_notices/records?filter=${filter}`)
        expect(answer.status()).toBe(200)
        return ((await answer.json()) as { records: { fields: Record<string, unknown> }[] }).records
          .map((record) => record.fields['title'])
          .sort()
      }
      expect(await cited('2')).toEqual([])
      expect(await cited(MISSING)).toEqual([])
      expect(await cited('1')).toEqual(['Tide tables for the week'])

      // WHEN: he opens the page listing the notices that cite each sign-up
      await page.goto('/crew-notices')

      // THEN: the list for the trashed sign-up draws the empty message, as the
      // list for an id no record holds does, and the live one draws its notice
      await expect(page.locator('#citing-trashed')).toContainText('No notice cites this sign-up.')
      await expect(page.locator('#citing-missing')).toContainText('No notice cites this sign-up.')
      await expect(page.locator('#citing-live')).toContainText('Tide tables for the week')
      await expect(page.locator('#citing-trashed')).not.toContainText('Gangway closed at noon')
    }
  )

  test(
    "APP-TABLES-ROW-LEVEL-DOOR-026: a batch sent to the sheet operations endpoint for a row the rule hides answers exactly as one sent for a record that does not exist and writes nothing, while the admin's batch on that row is stored",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Lina's notebook, whose sheet holds a tide table, hidden from Théo by the owner rule
      await startServerWithSchema(SHEET_DOOR_APP)
      await createAuthenticatedAdmin({ ...ADMIN, name: 'Inès Morel' })
      const adminCookies = await page.context().cookies()
      await createAuthenticatedMember({ ...OWNER, name: 'Lina Haddad' })
      const created = await request.post('/api/tables/notebooks/records', {
        data: { fields: { title: 'Tides, week 46' } },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: string | number }).id)
      expect((await request.post(sheetDoor(id), writeA1(0, 'High water 06:12'))).status()).toBe(200)
      const linaCookies = await page.context().cookies()
      await createAuthenticatedMember({ ...MEMBER, name: 'Théo Martin' })

      // AND (control): the rule hides the notebook from Théo's single read
      expect((await request.get(`/api/tables/notebooks/records/${id}`)).status()).toBe(404)

      // WHEN: Théo sends a batch to the hidden notebook, and the same batch to a missing one
      const hidden = await request.post(sheetDoor(id), writeA1(1, 'Low water 12:30'))
      const missing = await request.post(sheetDoor(MISSING), writeA1(1, 'Low water 12:30'))

      // THEN: both answer 404 with the same body, and neither names the tide table
      expect(hidden.status()).toBe(404)
      expect(missing.status()).toBe(404)
      expect(await hidden.json()).toEqual(await missing.json())
      expect(await hidden.text()).not.toContain('High water')

      // AND: Inès, the admin, writes to the same row
      await page.context().clearCookies()
      await page.context().addCookies(adminCookies)
      const fromAdmin = await request.post(sheetDoor(id), writeA1(1, 'Checked by Inès'))
      expect(fromAdmin.status()).toBe(200)

      // AND: Lina's notebook holds the admin's cell and never Théo's
      await page.context().clearCookies()
      await page.context().addCookies(linaCookies)
      const notebook = await request.get(`/api/tables/notebooks/records/${id}`)
      expect(notebook.status()).toBe(200)
      const text = await notebook.text()
      expect(text).toContain('Checked by Inès')
      expect(text).not.toContain('Low water 12:30')
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-027: the figures over a view count exactly the rows the view lists, never a hidden one, a filter naming the hidden row counts as one naming no record, and the admin counts them all',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the four rule families, each table with an unfiltered saved view
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })
      // WHEN: Théo, then Inès, counts each view's records through its figures
      // THEN: his counts match his view and miss the hidden row; hers hold it
      await expectViewFiguresCountNoHiddenRow(doors)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-DOOR-REGRESSION: a member is refused the hidden row of every rule family on every door, and the admin reaches it on each',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // One boot serves every step: each door uses rows no other door writes.
      const doors = await stageDoorMatrix({
        ...{ page, request, executeQuery, startServerWithSchema },
        ...{ createAuthenticatedAdmin, createAuthenticatedMember },
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-001: the list and its search leave the hidden row out', async () => {
        await expectRecordsListHidesTheRow(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-002: a single read answers as a missing record', async () => {
        await expectSingleReadAnswersMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-003: an aggregate counts what the list holds', async () => {
        await expectAggregateCountsNoHiddenRow(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-004: a saved view leaves the hidden row out', async () => {
        await expectViewRecordsHideTheRow(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-027: the figures over a view count what the view lists', async () => {
        await expectViewFiguresCountNoHiddenRow(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-005: a CSV export leaves the hidden row out', async () => {
        await expectCsvExportHidesTheRow(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-006: the trash leaves the hidden trashed row out', async () => {
        await expectTrashHidesTheRow(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-016: the history answers as a missing record', async () => {
        await expectHistoryAnswersMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-017: the comment thread answers as a missing record', async () => {
        await expectCommentsAnswerMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-018: marking read answers as a missing record', async () => {
        await expectMarkReadAnswersMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-019: a record button answers as a missing record', async () => {
        await expectRecordButtonAnswersMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-020: the activity feed leaves the hidden row out', async () => {
        await expectActivityFeedLeavesTheRowOut(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-007: an update answers as a missing record', async () => {
        await expectUpdateDoorsAnswerMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-008: a delete answers as a missing record', async () => {
        await expectDeleteDoorsAnswerMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-009: a restore answers as a missing record', async () => {
        await expectRestoreAnswersMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-010: a batch update or delete answers as a missing record', async () => {
        await expectBatchWritesAnswerMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-011: a batch restore answers as a missing record', async () => {
        await expectBatchRestoreAnswersMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-012: the bulk forms answer as a missing record', async () => {
        await expectBulkFormsAnswerMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-013: an upsert never merges onto the hidden row', async () => {
        await expectUpsertNeverMatchesTheRow(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-014: an import never skips on the hidden row', async () => {
        await expectImportNeverSkipsOnTheRow(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-015: a unique clash with the hidden row never names it', async () => {
        await expectUniqueClashOnTheRowAnswersMissing(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-021: a many-to-many id filter matches only the linked rows the member may read', async () => {
        await expectLinkIdConditionsSeeOnlyReadableRows(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-022: isEmpty on a many-to-many field answers the member as the admin', async () => {
        await expectLinkEmptinessRefusedAlike(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-024: a single-column link filter answers what the read shows', async () => {
        await expectSingleColumnLinkFilterAgreesWithTheRead(doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-023: a page list filtered on a many-to-many field draws the hidden row as a missing one', async () => {
        await expectPageListSeesOnlyReadableRows(page, doors)
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-025: a page list filtered on a many-to-many field by a trashed linked record draws what it draws for a missing one', async () => {
        await stageTrashedSignUps({
          ...{ request, executeQuery, startServerWithSchema, createAuthenticatedMember },
          freshDatabase: true,
        })
        const filter = encodeURIComponent(
          JSON.stringify({ and: [{ field: 'cited', operator: 'equals', value: '2' }] })
        )
        const answer = await request.get(`/api/tables/crew_notices/records?filter=${filter}`)
        expect(((await answer.json()) as { records: unknown[] }).records).toEqual([])
        await page.goto('/crew-notices')
        await expect(page.locator('#citing-trashed')).toContainText('No notice cites this sign-up.')
        await expect(page.locator('#citing-missing')).toContainText('No notice cites this sign-up.')
        await expect(page.locator('#citing-live')).toContainText('Tide tables for the week')
        await expect(page.locator('#citing-trashed')).not.toContainText('Gangway closed at noon')
      })

      await test.step('APP-TABLES-ROW-LEVEL-DOOR-026: the sheet operations endpoint answers a hidden row as a missing one', async () => {
        await startServerWithSchema(SHEET_DOOR_APP, { freshDatabase: true })
        await page.context().clearCookies()
        await createAuthenticatedAdmin({ ...ADMIN, name: 'Inès Morel' })
        const adminCookies = await page.context().cookies()
        await createAuthenticatedMember({ ...OWNER, name: 'Lina Haddad' })
        const created = await request.post('/api/tables/notebooks/records', {
          data: { fields: { title: 'Tides, week 46' } },
        })
        expect(created.status()).toBe(201)
        const id = String(((await created.json()) as { id: string | number }).id)
        expect((await request.post(sheetDoor(id), writeA1(0, 'High water 06:12'))).status()).toBe(
          200
        )
        await createAuthenticatedMember({ ...MEMBER, name: 'Théo Martin' })
        const hidden = await request.post(sheetDoor(id), writeA1(1, 'Low water 12:30'))
        const missing = await request.post(sheetDoor(MISSING), writeA1(1, 'Low water 12:30'))
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(await missing.json())
        expect(await hidden.text()).not.toContain('High water')
        await page.context().clearCookies()
        await page.context().addCookies(adminCookies)
        expect((await request.post(sheetDoor(id), writeA1(1, 'Checked by Inès'))).status()).toBe(
          200
        )
        const notebook = await (await request.get(`/api/tables/notebooks/records/${id}`)).text()
        expect(notebook).toContain('Checked by Inès')
        expect(notebook).not.toContain('Low water 12:30')
      })
    }
  )
})
