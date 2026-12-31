/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, freshOnFirstBoot, userAccessInsert } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { asApiKey } from '@/specs/fixtures/mcp'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for User Field
 *
 * Source: src/domain/models/app/table/field-types/user-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (10 tests) - Exhaustive acceptance criteria
 * 2. @regression tests - TWO, split along the dialect boundary described below
 *
 * NOTE ON DIALECT COVERAGE: the column/DDL @regression is Postgres-only by
 * construction (`information_schema`, schema-qualified `auth.user`, `SERIAL`),
 * so it cannot be wrapped in `eachDialect`. USER-010 is therefore a dedicated
 * single-dialect SQLite probe rather than a parameterized arm. The directory
 * criteria (006-010) are HTTP-only and DO parameterize, so they live in a
 * separate `eachDialect` regression.
 *
 * NOTE: User fields reference Better Auth's users table which has TEXT ids (UUIDs).
 * Tests use createAuthenticatedUser fixture to create users with proper Better Auth structure.
 */

/** Read the candidate directory through HTTP, as a picker would. */
const readDirectory = async (request: APIRequestContext, query = '') => {
  const res = await request.get(`/api/users/directory${query}`)
  return { status: res.status(), body: (await res.json()) as Record<string, unknown> }
}

/**
 * A content calendar whose pieces are owned by whoever adds them, unless the
 * author names someone else — and whose owner can be handed on afterwards,
 * which is what a `created-by` stamp cannot do.
 */
const ownedPiecesApp = {
  name: 'loomwork-content',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'pieces',
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'owner', type: 'user' as const, default: '$currentUser' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-piece',
      title: 'New piece',
      submitTo: { table: 'pieces' },
      fields: [{ kind: 'table-field' as const, column: 'title' }],
    },
  ],
}

/**
 * APP-TABLES-FIELD-TYPES-USER-013 — the same pieces, re-imported by their
 * slug. An upsert that creates a piece is a create, so the signed-in person
 * owns it; an upsert that updates one never takes the piece over.
 */
const importedPiecesApp = {
  name: 'loomwork-content',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'pieces',
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const, unique: true, required: true },
        { id: 2, name: 'title', type: 'single-line-text' as const },
        { id: 3, name: 'owner', type: 'user' as const, default: '$currentUser' as const },
      ],
    },
  ],
}

// ============================================================================
// APP-TABLES-FIELD-TYPES-USER-014 … -022 — several people in one `user` field
//
// A `user` field with `allowMultiple: true` holds a LIST of accounts: a job's
// crew, a project's managers, a document's reviewers.
//
// The list is the field's value everywhere it crosses: the records API, a
// form, the MCP tools. It keeps the order it was written in, holds each person
// once, refuses an account that does not exist, reads as names wherever it is
// shown, answers `contains` in a filter, loses an erased account (see
// `specs/account/erasure-coverage.spec.ts`, API-ACCOUNT-DELETE-047), and keeps
// the one account an older install stored in it.
//
// Each criterion is a helper named `expect…`, shared by its @spec test and by
// APP-TABLES-FIELD-TYPES-USER-REGRESSION, which runs them on both engines.
// ============================================================================

/** The crew of the harbour works desk. Inès signs up last, so she is the one signed in. */
const CREW = {
  nadia: {
    email: 'nadia.benali@harbourworks.example',
    password: 'NadiaCrew123!',
    name: 'Nadia Benali',
  },
  tomas: {
    email: 'tomas.ruiz@harbourworks.example',
    password: 'TomasCrew123!',
    name: 'Tomás Ruiz',
  },
  ines: {
    email: 'ines.moreau@harbourworks.example',
    password: 'InesCrew123!',
    name: 'Inès Moreau',
  },
} as const

/**
 * A harbour works desk: each job lists the crew working it (several people)
 * and names its lead (one person, the control). A grid lists the jobs, a page
 * shows one, a form files a new one, and the MCP tools may create and list.
 */
const crewDeskApp = {
  name: 'harbourworks',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [
    {
      id: 1,
      name: 'jobs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'crew', type: 'user', allowMultiple: true },
        { id: 3, name: 'lead', type: 'user' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-job',
      title: 'New job',
      submitTo: { table: 'jobs' },
      fields: [
        { kind: 'table-field', column: 'title', required: true },
        { kind: 'table-field', column: 'crew' },
      ],
    },
  ],
  pages: [
    {
      name: 'jobs',
      path: '/jobs',
      meta: { lang: 'en-GB', title: 'Jobs', description: 'The jobs of the harbour works' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'jobs' },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'crew', label: 'Crew' },
            { field: 'lead', label: 'Lead' },
          ],
        },
      ],
    },
    {
      name: 'job',
      path: '/jobs/:id',
      meta: { lang: 'en-GB', title: 'Job', description: 'One job of the harbour works' },
      dataSource: { table: 'jobs', mode: 'single', param: 'id' },
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Job details' },
          items: [
            { term: 'Crew', field: 'crew' },
            { term: 'Title', field: 'title' },
          ],
        },
        { type: 'record-field', props: { id: 'job-crew', field: 'crew' } },
      ],
    },
    {
      name: 'new-job',
      path: '/new-job',
      meta: { lang: 'en-GB', title: 'New job', description: 'File a job' },
      components: [{ type: 'form', formRef: 'new-job' }],
    },
  ],
} as const

/** The ids of `count` people the desk does not know. */
const unknownPeople = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, i) => `p${100_000 + i}`)

/** What every crew criterion is handed: its fixtures, and the engine it boots. */
type CrewFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedUser' | 'executeQuery' | 'signIn'
> & {
  readonly request: APIRequestContext
  readonly engine: DatabaseDialect
}

/** The account ids of the crew, by first name. */
type CrewIds = { readonly nadia: string; readonly tomas: string; readonly ines: string }

/** Boot the desk on `engine`, sign the crew up, and leave Inès signed in. */
const bootCrewDesk = async (
  f: CrewFixtures,
  options: {
    readonly env?: Readonly<Record<string, string>>
    readonly app?: Parameters<CrewFixtures['startServerWithSchema']>[0]
  } = {}
): Promise<CrewIds> => {
  const { app = crewDeskApp, ...boot } = options
  await f.startServerWithSchema(app, { databaseEngine: f.engine, ...boot })
  const nadia = await f.createAuthenticatedUser(CREW.nadia)
  const tomas = await f.createAuthenticatedUser(CREW.tomas)
  const ines = await f.createAuthenticatedUser(CREW.ines)
  return { nadia: nadia.user.id, tomas: tomas.user.id, ines: ines.user.id }
}

/** File a job through the records API, answering the status and the stored fields. */
const fileJob = async (request: APIRequestContext, fields: Record<string, unknown>) => {
  const response = await request.post('/api/tables/jobs/records', { data: { fields } })
  const body = (await response.json()) as {
    readonly id?: string | number
    readonly fields?: Record<string, unknown>
  }
  return { status: response.status(), id: String(body.id), fields: body.fields ?? {}, body }
}

/** The stored fields of job `id`, as a single read answers them. */
const readJob = async (request: APIRequestContext, id: string) => {
  const response = await request.get(`/api/tables/jobs/records/${id}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

/** APP-TABLES-FIELD-TYPES-USER-014 */
const expectCrewStoredInWrittenOrder = async (f: CrewFixtures) => {
  // GIVEN: the desk, its crew signed up, Inès signed in
  const crew = await bootCrewDesk(f)

  // WHEN: she files a job worked by Nadia then herself, led by Tomás
  const filed = await fileJob(f.request, {
    title: 'Replace the harbour fenders',
    crew: [crew.nadia, crew.ines],
    lead: crew.tomas,
  })

  // THEN: the job is filed, and its crew reads back as both people, in the
  // order she wrote them
  expect(filed.status, JSON.stringify(filed.body)).toBe(201)
  expect(filed.fields.crew).toEqual([crew.nadia, crew.ines])
  expect((await readJob(f.request, filed.id)).crew).toEqual([crew.nadia, crew.ines])

  // AND (control): the lead, a field holding one person, still reads as one id
  expect((await readJob(f.request, filed.id)).lead).toBe(crew.tomas)

  // WHEN: the crew is replaced, naming Tomás twice
  const replaced = await f.request.patch(`/api/tables/jobs/records/${filed.id}`, {
    data: { fields: { crew: [crew.tomas, crew.nadia, crew.tomas] } },
  })

  // THEN: the new list replaces the old one, each person kept once, where she
  // first appears
  expect(replaced.status()).toBe(200)
  expect((await readJob(f.request, filed.id)).crew).toEqual([crew.tomas, crew.nadia])

  // WHEN: the crew is cleared with an empty list
  const cleared = await f.request.patch(`/api/tables/jobs/records/${filed.id}`, {
    data: { fields: { crew: [] } },
  })

  // THEN: the job names no one
  expect(cleared.status()).toBe(200)
  expect((await readJob(f.request, filed.id)).crew ?? []).toEqual([])
}

/** APP-TABLES-FIELD-TYPES-USER-015 */
const expectUnknownAccountRefused = async (f: CrewFixtures) => {
  // GIVEN: a job worked by Nadia
  const crew = await bootCrewDesk(f)
  const filed = await fileJob(f.request, { title: 'Paint the bollards', crew: [crew.nadia] })
  expect(filed.status, JSON.stringify(filed.body)).toBe(201)

  // WHEN: Inès adds herself and an account that does not exist
  const refused = await f.request.patch(`/api/tables/jobs/records/${filed.id}`, {
    data: { fields: { crew: [crew.ines, 'acct-left-the-company'] } },
  })

  // THEN: the change is refused as invalid, naming the field
  expect(refused.status()).toBe(400)
  const body = (await refused.json()) as { code?: string; field?: string }
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.field).toBe('crew')

  // AND: the job keeps the crew it had — the valid half was not written either
  expect((await readJob(f.request, filed.id)).crew).toEqual([crew.nadia])

  // AND: a new job naming the unknown account is refused too, and not filed
  const refusedCreate = await fileJob(f.request, {
    title: 'Survey the slipway',
    crew: ['acct-left-the-company'],
  })
  expect(refusedCreate.status).toBe(400)
  const listed = await f.request.get('/api/tables/jobs/records')
  const titles = (
    (await listed.json()) as { records: { fields: { title: string } }[] }
  ).records.map((record) => record.fields.title)
  expect(titles).toEqual(['Paint the bollards'])
}

/** APP-TABLES-FIELD-TYPES-USER-017 */
const expectContainsFilterListsHerJobs = async (f: CrewFixtures) => {
  // GIVEN: one job Inès works among others, one worked by Nadia alone, and
  // one with no crew yet
  const crew = await bootCrewDesk(f)
  for (const fields of [
    { title: 'Replace the harbour fenders', crew: [crew.nadia, crew.ines, crew.tomas] },
    { title: 'Paint the bollards', crew: [crew.nadia] },
    { title: 'Survey the slipway' },
  ]) {
    const filed = await fileJob(f.request, fields)
    expect(filed.status, JSON.stringify(filed.body)).toBe(201)
  }

  // WHEN: the jobs are filtered on the crew containing Inès
  const filter = JSON.stringify({
    and: [{ field: 'crew', operator: 'contains', value: crew.ines }],
  })
  const listed = await f.request.get(
    `/api/tables/jobs/records?filter=${encodeURIComponent(filter)}`
  )

  // THEN: only the job that lists her is answered — membership, not a text match
  expect(listed.status()).toBe(200)
  const titles = (
    (await listed.json()) as { records: { fields: { title: string } }[] }
  ).records.map((record) => record.fields.title)
  expect(titles).toEqual(['Replace the harbour fenders'])

  // AND (control): the same filter on Nadia answers both of her jobs
  const nadiaFilter = JSON.stringify({
    and: [{ field: 'crew', operator: 'contains', value: crew.nadia }],
  })
  const nadiasJobs = await f.request.get(
    `/api/tables/jobs/records?filter=${encodeURIComponent(nadiaFilter)}`
  )
  expect(
    ((await nadiasJobs.json()) as { records: { fields: { title: string } }[] }).records
      .map((record) => record.fields.title)
      .toSorted()
  ).toEqual(['Paint the bollards', 'Replace the harbour fenders'])
}

/** APP-TABLES-FIELD-TYPES-USER-018 */
const expectEveryNameShown = async (f: CrewFixtures & { readonly page: Page }) => {
  // GIVEN: a job worked by Nadia then Inès
  const crew = await bootCrewDesk(f)
  const filed = await fileJob(f.request, {
    title: 'Replace the harbour fenders',
    crew: [crew.nadia, crew.ines],
  })
  expect(filed.status, JSON.stringify(filed.body)).toBe(201)

  // WHEN: Inès opens the jobs grid
  await f.page.goto('/jobs')

  // THEN: the crew cell names both people, in the stored order, and shows no id
  const cell = f.page
    .getByRole('row')
    .filter({ hasText: 'Replace the harbour fenders' })
    .locator('[data-field="crew"]')
  await expect(cell).toContainText(/Nadia Benali.*Inès Moreau/)
  await expect(cell).not.toContainText(crew.nadia)
  await expect(cell).not.toContainText(crew.ines)

  // WHEN: she opens the job's own page
  await f.page.goto(`/jobs/${filed.id}`)

  // THEN: the description list and the record field name both people too
  const entry = f.page.getByRole('definition').first()
  await expect(entry).toContainText(/Nadia Benali.*Inès Moreau/)
  await expect(entry).not.toContainText(crew.nadia)
  const field = f.page.locator('#job-crew')
  await expect(field).toContainText(/Nadia Benali.*Inès Moreau/)
  await expect(field).not.toContainText(crew.ines)
}

/** APP-TABLES-FIELD-TYPES-USER-019 */
const expectPickerSubmitsSeveral = async (f: CrewFixtures & { readonly page: Page }) => {
  // GIVEN: the New job form, Inès signed in
  const crew = await bootCrewDesk(f)
  await f.page.goto('/new-job')

  // WHEN: she names the job and picks Nadia and Tomás, by name, in the people
  // picker — the design system's Select holding a set, never the browser's
  // multiple select: she opens it and takes each person from the list
  await f.page.locator('input[name="title"]').fill('Dredge the inner basin')
  const picker = f.page.locator('[data-field-type="user"][data-field-name="crew"]')
  await expect(picker).toHaveAttribute('data-allow-multiple', 'true')
  await expect(picker.locator('select')).toHaveCount(0)
  await picker.getByRole('combobox').click()
  const people = f.page.getByRole('listbox')
  await people.getByRole('option', { name: 'Nadia Benali', exact: true }).click()
  await people.getByRole('option', { name: 'Tomás Ruiz', exact: true }).click()
  await f.page.keyboard.press('Escape')
  await f.page.getByRole('button', { name: 'Submit' }).click()

  // THEN: the job is filed with both of them, and nobody else
  await expect(async () => {
    const listed = await f.request.get('/api/tables/jobs/records')
    const job = (
      (await listed.json()) as { records: { fields: { title: string; crew?: unknown } }[] }
    ).records.find((record) => record.fields.title === 'Dredge the inner basin')
    expect(job?.fields.crew).toEqual(expect.arrayContaining([crew.nadia, crew.tomas]))
    expect(job?.fields.crew).toHaveLength(2)
  }).toPass({ timeout: 10_000 })
}

/** APP-TABLES-FIELD-TYPES-USER-020 */
const expectMcpWritesSeveral = async (
  f: CrewFixtures & Pick<ServerFixtures, 'mcpClient' | 'createApiKey' | 'createAuthenticatedAdmin'>
) => {
  // GIVEN: the desk with its MCP server on, and an operator's key
  const crew = await bootCrewDesk(f, { env: { MCP_ENABLED: 'true' } })
  await f.createAuthenticatedAdmin({
    email: 'margot.ops@harbourworks.example',
    password: 'MargotOps123!',
    name: 'Margot Lefèvre',
  })
  const key = await f.createApiKey({ name: 'harbour-assistant' })
  await f.mcpClient.connect('http', asApiKey(key.key))

  // WHEN: an assistant files a job worked by Tomás and Nadia through the create tool
  const result = await f.mcpClient.callTool('harbourworks_jobs_create', {
    data: { title: 'Grease the crane winch', crew: [crew.tomas, crew.nadia] },
  })

  // THEN: the job is filed with both of them, in that order
  expect(result.isError).not.toBe(true)
  const listed = await f.request.get('/api/tables/jobs/records')
  const job = (
    (await listed.json()) as { records: { fields: { title: string; crew?: unknown } }[] }
  ).records.find((record) => record.fields.title === 'Grease the crane winch')
  expect(job?.fields.crew).toEqual([crew.tomas, crew.nadia])
}

/**
 * Put `jobs.crew` back the way an older binary left it — one text column
 * keyed to the account table — and store `accountId` in it, on a job titled
 * `title`. Derived from the live column rather than hard-coded, so it holds
 * before the list storage exists (the column is already that shape) and after.
 */
const storeAsAnOlderInstallDid = async (
  f: CrewFixtures,
  title: string,
  accountId: string,
  leadId: string
) => {
  if (f.engine === 'postgres') {
    const live = await f.executeQuery(
      "SELECT data_type FROM information_schema.columns WHERE table_name = 'jobs' AND column_name = 'crew'"
    )
    if (live.data_type === 'ARRAY') {
      await f.executeQuery(
        'ALTER TABLE jobs ALTER COLUMN crew TYPE text USING crew[1], ADD CONSTRAINT jobs_crew_fkey FOREIGN KEY (crew) REFERENCES auth."user"(id) ON DELETE SET NULL'
      )
    }
    // Positive control: the column really is the old single-account shape.
    const downgraded = await f.executeQuery(
      "SELECT data_type FROM information_schema.columns WHERE table_name = 'jobs' AND column_name = 'crew'"
    )
    expect(downgraded.data_type).toBe('text')
  }
  // On SQLite an older binary kept the bare account id in a text column.
  await f.executeQuery(
    `INSERT INTO jobs (title, crew, lead) VALUES ('${title}', '${accountId}', '${leadId}')`
  )
}

/** APP-TABLES-FIELD-TYPES-USER-021 (postgres) and -022 (sqlite) */
const expectOneAccountKeptOnUpgrade = async (f: CrewFixtures) => {
  // GIVEN: an install whose crew field an older binary stored as one account:
  // the dredging job is worked by Nadia and led by Tomás
  const crew = await bootCrewDesk(f)
  await storeAsAnOlderInstallDid(f, 'Dredge the inner basin', crew.nadia, crew.tomas)

  // WHEN: the operator upgrades WITHOUT touching the config — the same config
  // boots the same database again
  await f.startServerWithSchema(crewDeskApp, { databaseEngine: f.engine })
  await f.signIn({ email: CREW.ines.email, password: CREW.ines.password })

  // THEN: the job keeps its one person, now as a one-person crew
  const listed = await f.request.get('/api/tables/jobs/records')
  expect(listed.status()).toBe(200)
  const job = (
    (await listed.json()) as {
      records: { id: string | number; fields: { title: string; crew?: unknown; lead?: unknown } }[]
    }
  ).records.find((record) => record.fields.title === 'Dredge the inner basin')
  expect(job?.fields.crew).toEqual([crew.nadia])

  // AND (control): the lead, which holds one person, is untouched
  expect(job?.fields.lead).toBe(crew.tomas)

  // AND: the crew can now hold a second person
  const widened = await f.request.patch(`/api/tables/jobs/records/${String(job?.id)}`, {
    data: { fields: { crew: [crew.nadia, crew.ines] } },
  })
  expect(widened.status()).toBe(200)
  expect((await readJob(f.request, String(job?.id))).crew).toEqual([crew.nadia, crew.ines])
}

// ============================================================================
// 023-024 — `contains` is membership on every filter path
//
// The records API and row rules read `contains` on a `user` field holding
// several people as membership (-017). A page's own `dataSource.filter` and an
// automation `record` action's filter compile it themselves, and must answer
// the same: the jobs whose crew names the person, never a job whose list
// merely holds an id that CONTAINS hers as text.
// ============================================================================

/**
 * The desk again, its jobs carrying a status, with a "My jobs" page listing the
 * jobs whose crew names the signed-in person, and two webhooks: one lists the
 * jobs whose crew names a person, the other closes them.
 */
const crewFilterDeskApp = {
  ...crewDeskApp,
  name: 'harbourworks-filters',
  tables: [
    {
      ...crewDeskApp.tables[0],
      fields: [
        ...crewDeskApp.tables[0].fields,
        { id: 4, name: 'status', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'my-jobs',
      path: '/my-jobs',
      meta: { lang: 'en-GB', title: 'My jobs', description: 'The jobs you are crewed on' },
      components: [
        {
          type: 'list',
          props: { id: 'my-jobs' },
          dataSource: {
            table: 'jobs',
            filter: [{ field: 'crew', operator: 'contains', value: '$currentUser.id' }],
          },
          children: [{ type: 'text', element: 'h2', content: '$record.title' }],
        },
      ],
    },
  ],
  automations: [
    {
      name: 'jobs-crewed-by',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listJobs',
          type: 'record',
          operator: 'list',
          props: {
            table: 'jobs',
            filter: {
              conditions: [
                { field: 'crew', operator: 'contains', value: '{{trigger.data.person}}' },
              ],
            },
            sort: [{ field: 'title', direction: 'asc' }],
          },
        },
        respondWithStepOutput('{{steps.listJobs}}'),
      ],
    },
    {
      name: 'close-jobs-crewed-by',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'closeJobs',
          type: 'record',
          operator: 'update',
          props: {
            table: 'jobs',
            filter: {
              conditions: [
                { field: 'crew', operator: 'contains', value: '{{trigger.data.person}}' },
              ],
            },
            data: { status: 'closed' },
          },
        },
      ],
    },
  ],
} as const

/**
 * Four jobs: one Inès works with Nadia, one Nadia works alone, one with no
 * crew, and one whose list holds a stray id that merely CONTAINS Inès's id as
 * text — a value only a direct write can leave, written here straight into the
 * column in each engine's list shape.
 */
const fileCrewedJobs = async (f: CrewFixtures, crew: CrewIds) => {
  for (const fields of [
    { title: 'Replace the harbour fenders', crew: [crew.nadia, crew.ines], status: 'open' },
    { title: 'Paint the bollards', crew: [crew.nadia], status: 'open' },
    { title: 'Survey the slipway', status: 'open' },
  ]) {
    const filed = await fileJob(f.request, fields)
    expect(filed.status, JSON.stringify(filed.body)).toBe(201)
  }
  const stray = `${crew.ines}-archived`
  const list = f.engine === 'postgres' ? `ARRAY['${stray}']` : `'${JSON.stringify([stray])}'`
  await f.executeQuery(
    `INSERT INTO jobs (title, crew, status) VALUES ('Dredge the inner basin', ${list}, 'open')`
  )
}

/** The titles of every job and its status, as the records API lists them. */
const jobStatuses = async (request: APIRequestContext) => {
  const listed = await request.get('/api/tables/jobs/records')
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: { fields: { title: string; status?: string } }[]
  }
  return Object.fromEntries(records.map((record) => [record.fields.title, record.fields.status]))
}

/** APP-TABLES-FIELD-TYPES-USER-023 */
const expectPageFilterTestsMembership = async (f: CrewFixtures) => {
  // GIVEN: the desk with its "My jobs" page, Inès signed in, and the four jobs
  const crew = await bootCrewDesk(f, { app: crewFilterDeskApp })
  await fileCrewedJobs(f, crew)

  // WHEN: Inès opens "My jobs"
  const response = await f.request.get('/my-jobs')
  const html = await response.text()

  // THEN: the page lists the job whose crew names her among others
  expect(response.status(), f.engine).toBe(200)
  expect(html, f.engine).toContain('Replace the harbour fenders')

  // AND: no job whose crew does not name her — not even the one whose list
  // holds an id containing hers as text
  expect(html, f.engine).not.toContain('Paint the bollards')
  expect(html, f.engine).not.toContain('Survey the slipway')
  expect(html, f.engine).not.toContain('Dredge the inner basin')
}

/** APP-TABLES-FIELD-TYPES-USER-024 */
const expectAutomationFilterTestsMembership = async (f: CrewFixtures) => {
  // GIVEN: the desk with its two webhooks, and the four jobs
  const crew = await bootCrewDesk(f, { app: crewFilterDeskApp })
  await fileCrewedJobs(f, crew)

  // WHEN: an automation lists the jobs whose crew names Inès
  const listed = await f.request.post('/api/automations/jobs-crewed-by/webhook', {
    data: { person: crew.ines },
  })

  // THEN: it answers the job crewed by her among others, and no other
  expect(listed.status(), f.engine).toBe(200)
  const body = (await listed.json()) as {
    readonly output?: { readonly records?: ReadonlyArray<{ readonly title?: unknown }> }
  }
  expect(
    (body.output?.records ?? []).map((record) => record.title),
    f.engine
  ).toEqual(['Replace the harbour fenders'])

  // WHEN: an automation closes the jobs whose crew names Inès
  const closed = await f.request.post('/api/automations/close-jobs-crewed-by/webhook', {
    data: { person: crew.ines },
  })

  // THEN: exactly her job is closed; the others, the stray list included, stay open
  expect(closed.status(), f.engine).toBe(200)
  expect(await jobStatuses(f.request), f.engine).toEqual({
    'Replace the harbour fenders': 'closed',
    'Paint the bollards': 'open',
    'Survey the slipway': 'open',
    'Dredge the inner basin': 'open',
  })
}

// ============================================================================
// 025 — widening a one-person field on SQLite
//
// A one-person `user` column carries a foreign key to the account table. On
// SQLite a key cannot be dropped in place: the table is rebuilt. Changing the
// config of such a field to `allowMultiple: true` must rebuild it into a list
// column that keeps the person it held and no longer carries the key.
// ============================================================================

/** The desk as its config first declared it: the crew a field holding one person. */
const oneCrewDeskApp = {
  ...crewDeskApp,
  tables: [
    {
      ...crewDeskApp.tables[0],
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'crew', type: 'user' },
        { id: 3, name: 'lead', type: 'user' },
      ],
    },
  ],
} as const

/** The columns of `jobs` that carry a foreign key on SQLite. */
const keyedJobColumns = async (f: CrewFixtures): Promise<readonly string[]> => {
  const keys = await f.executeQuery(
    `SELECT "from" AS col FROM pragma_foreign_key_list('jobs') ORDER BY "from"`
  )
  return (keys.rows as ReadonlyArray<{ readonly col: string }>).map((row) => row.col)
}

/** APP-TABLES-FIELD-TYPES-USER-025 */
const expectKeyedColumnWidenedOnSqlite = async (f: CrewFixtures) => {
  // GIVEN: on SQLite, the desk whose crew holds one person, and a job crewed by
  // Nadia and led by Tomás
  const crew = await bootCrewDesk(f, { app: oneCrewDeskApp })
  const filed = await fileJob(f.request, {
    title: 'Dredge the inner basin',
    crew: crew.nadia,
    lead: crew.tomas,
  })
  expect(filed.status, JSON.stringify(filed.body)).toBe(201)

  // AND (control): the crew column carries a foreign key, as the lead column does
  expect(await keyedJobColumns(f)).toEqual(['crew', 'lead'])

  // WHEN: the operator changes the crew to hold several people and boots the
  // same database again
  await f.startServerWithSchema(crewDeskApp, { databaseEngine: f.engine })
  await f.signIn({ email: CREW.ines.email, password: CREW.ines.password })

  // THEN: the job keeps its one person, now as a one-person crew, and its lead
  const job = await readJob(f.request, filed.id)
  expect(job.crew).toEqual([crew.nadia])
  expect(job.lead).toBe(crew.tomas)

  // AND: the crew now takes a second person
  const widened = await f.request.patch(`/api/tables/jobs/records/${filed.id}`, {
    data: { fields: { crew: [crew.nadia, crew.ines] } },
  })
  expect(widened.status()).toBe(200)
  expect((await readJob(f.request, filed.id)).crew).toEqual([crew.nadia, crew.ines])

  // AND: the list column no longer carries the key; the lead keeps its own
  expect(await keyedJobColumns(f)).toEqual(['lead'])
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-USER: User Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-USER-001: should create PostgreSQL TEXT column with FOREIGN KEY to Better Auth users',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: table configuration with user field
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'assigned_to', type: 'user', allowMultiple: false },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // GIVEN: users created via Better Auth (TEXT id) - creating users populates the users table
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      await createAuthenticatedUser({ name: 'Bob Smith', email: 'bob@example.com' })

      // Verify users exist in Better Auth table
      const usersCount = await executeQuery('SELECT COUNT(*) as count FROM auth.user')
      expect(Number(usersCount.count)).toBeGreaterThanOrEqual(2)

      // WHEN: querying the database schema
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='tasks' AND column_name='assigned_to'"
      )
      // THEN: column should be TEXT (compatible with Better Auth TEXT id)
      expect(columnInfo.column_name).toBe('assigned_to')
      expect(columnInfo.data_type).toBe('text')

      // THEN: foreign key should reference Better Auth users table
      const fkCount = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='tasks' AND constraint_type='FOREIGN KEY' AND constraint_name LIKE '%assigned_to%'"
      )
      expect(Number(fkCount.count)).toBe(1)

      const referencedTable = await executeQuery(
        "SELECT ccu.table_schema as referenced_schema, ccu.table_name as referenced_table FROM information_schema.table_constraints tc JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name WHERE tc.table_name='tasks' AND tc.constraint_type='FOREIGN KEY'"
      )
      expect(referencedTable.referenced_schema).toBe('auth')
      expect(referencedTable.referenced_table).toBe('user')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-002: should enforce valid user foreign key references',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'issues',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'reporter', type: 'user' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // GIVEN: user created via Better Auth
      const user = await createAuthenticatedUser({ name: 'John Doe', email: 'john@example.com' })

      // WHEN: inserting with valid user reference
      const validInsert = await executeQuery(
        `INSERT INTO issues (title, reporter) VALUES ('Bug report', '${user.user.id}') RETURNING reporter`
      )
      // THEN: should accept valid user id
      expect(validInsert.reporter).toBe(user.user.id)

      // THEN: should reject invalid user id (foreign key constraint)
      await expect(
        executeQuery(
          "INSERT INTO issues (title, reporter) VALUES ('Feature request', 'invalid-uuid-999')"
        )
      ).rejects.toThrow(/violates foreign key constraint/)

      // THEN: should allow NULL for optional user field
      const nullInsert = await executeQuery(
        "INSERT INTO issues (title, reporter) VALUES ('Unassigned issue', NULL) RETURNING reporter IS NULL as is_null"
      )
      expect(nullInsert.is_null).toBe(true)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-003: should support multiple user assignments via junction table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: users created via Better Auth
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 999,
            name: 'placeholder',
            fields: [{ id: 1, name: 'id', type: 'integer' }],
          },
        ],
      })

      const alice = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob@example.com' })
      const charlie = await createAuthenticatedUser({
        name: 'Charlie',
        email: 'charlie@example.com',
      })

      // GIVEN: projects table and junction table
      await executeQuery([
        'CREATE TABLE projects (id SERIAL PRIMARY KEY, name VARCHAR(255))',
        "INSERT INTO projects (name) VALUES ('Website Redesign')",
        'CREATE TABLE project_collaborators (project_id INTEGER REFERENCES projects(id), user_id TEXT REFERENCES auth.user(id), PRIMARY KEY (project_id, user_id))',
        `INSERT INTO project_collaborators (project_id, user_id) VALUES (1, '${alice.user.id}'), (1, '${bob.user.id}'), (1, '${charlie.user.id}')`,
      ])

      // WHEN: querying junction table
      const junctionTable = await executeQuery(
        "SELECT table_name FROM information_schema.tables WHERE table_name = 'project_collaborators'"
      )
      // THEN: junction table should exist
      expect(junctionTable.table_name).toBe('project_collaborators')

      // WHEN: counting collaborators
      const collaboratorCount = await executeQuery(
        'SELECT COUNT(*) as count FROM project_collaborators WHERE project_id = 1'
      )
      // THEN: should have 3 collaborators
      expect(Number(collaboratorCount.count)).toBe(3)

      // WHEN: joining to get names
      const collaborators = await executeQuery(
        'SELECT p.name as project_name, u.name as user_name FROM projects p JOIN project_collaborators pc ON p.id = pc.project_id JOIN auth.user u ON pc.user_id = u.id WHERE p.id = 1 ORDER BY u.name'
      )
      // THEN: should return all collaborators
      expect(collaborators.rows).toEqual([
        { project_name: 'Website Redesign', user_name: 'Alice' },
        { project_name: 'Website Redesign', user_name: 'Bob' },
        { project_name: 'Website Redesign', user_name: 'Charlie' },
      ])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-004: a user field crosses the records API as the account id, resolved to a name by the directory',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // Asserted through HTTP: the stored value IS the Better Auth account id, and the human label
      // for it comes from the directory — never from the record. No table route expands a user
      // field, and `/api/users/directory` never answers an email (USER-006).

      // GIVEN: an app with a user field, and an account to point it at
      await startServerWithSchema(directoryApp)
      const sarah = await createAuthenticatedUser({
        name: 'Sarah Connor',
        email: 'sarah.connor@example.com',
        password: 'SecurePass123!',
      })

      // WHEN: a record is written with that account in the user field
      const created = await request.post('/api/tables/tasks/records', {
        data: { title: 'Project Plan', assignee: sarah.user.id },
      })
      expect(created.status()).toBe(201)
      const createdId = ((await created.json()) as { id: string }).id

      // THEN: reading it back returns the ID, not an expanded profile. This is
      // the whole shape of the contract — a `user` field is a foreign key on
      // the wire, so a client holds a stable handle rather than a snapshot of
      // someone's name that goes stale the moment they rename themselves.
      const read = await request.get(`/api/tables/tasks/records/${createdId}`)
      expect(read.status()).toBe(200)
      const record = (await read.json()) as { fields: Record<string, unknown> }
      expect(record.fields.assignee).toBe(sarah.user.id)
      expect(record.fields.title).toBe('Project Plan')

      // AND: the record never carries the address. Asserted on the serialized
      // document, which also catches an address smuggled in under another key.
      expect(JSON.stringify(record)).not.toContain('sarah.connor@example.com')

      // AND: the id RESOLVES — the directory is what turns the stored handle
      // into something a person can read. Without this half the assertion above
      // would be satisfied by a field that stores an unusable value.
      const { status, body } = await readDirectory(request)
      expect(status).toBe(200)
      const directoryEntry = (body.users as ReadonlyArray<Record<string, unknown>>).find(
        (u) => u.id === sarah.user.id
      )
      expect(directoryEntry?.name).toBe('Sarah Connor')

      // AND: not even there is the address exposed.
      expect(JSON.stringify(body)).not.toContain('@')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-005: should serve a view filtering on a user field with the index the engine keeps on that column, without a second index',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: pull requests read by a "To review" view keeping the ones the reader reviews
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'pull_requests',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'reviewer', type: 'user' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'to_review',
                name: 'To review',
                filters: { field: 'reviewer', operator: 'equals', value: '$currentUser.id' },
              },
            ],
          },
        ],
      })

      // WHEN: listing the indexes over the reviewer column
      const reviewerIndexes = await executeQuery(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'pull_requests' AND indexdef LIKE '%(reviewer)%'"
      )

      // THEN: the one index over it is the btree the engine keeps on every
      // user column, which serves the view: no derived index beside it
      expect(reviewerIndexes.rows).toEqual([
        {
          indexname: 'idx_pull_requests_reviewer_fk',
          indexdef:
            'CREATE INDEX idx_pull_requests_reviewer_fk ON public.pull_requests USING btree (reviewer)',
        },
      ])
    }
  )

  // -------------------------------------------------------------------------
  // 006-009 — the candidate directory a `user` picker reads
  //
  // `UserFieldSchema` declares only `type` and `allowMultiple`: the column is a
  // foreign key into the Better Auth user table and that is the whole of it. WHICH users a picker
  // may offer is the contract of `GET /api/users/directory`, which these criteria pin.
  //
  // Asserted through HTTP, never `executeQuery`. What is being pinned is what
  // the ENDPOINT discloses to a signed-in caller; a SQL probe would confirm the
  // rows exist while saying nothing about what crosses the wire, which is the
  // only place the exposure actually happens.
  // -------------------------------------------------------------------------

  /** The one app these four criteria share: auth on, one table with a user field. */
  const directoryApp = {
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 5,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'assignee', type: 'user' },
        ],
      },
    ],
  } as const

  test(
    'APP-TABLES-FIELD-TYPES-USER-006: the directory offers a display name and never an email',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in caller and a second account to find
      await startServerWithSchema(directoryApp)
      await createAuthenticatedUser({
        name: 'Dana Reyes',
        email: 'dana.reyes@example.com',
        password: 'SecurePass123!',
      })

      // WHEN: the directory is read
      const { status, body } = await readDirectory(request)

      // THEN: the entry is labelled by NAME, and carries an id to write
      expect(status).toBe(200)
      const users = body.users as ReadonlyArray<Record<string, unknown>>
      const dana = users.find((u) => u.name === 'Dana Reyes')
      expect(dana).toBeDefined()
      expect(dana?.id).toBeTruthy()

      // AND: `image` rides along, because `name` is user-supplied and NOT unique
      // — two people called "Jean Martin" are indistinguishable without it.
      expect(dana).toHaveProperty('image')

      // AND: no email, anywhere in the payload. Asserted on the SERIALIZED body
      // rather than per-entry: a picker needs a label, not an address, and this
      // list is readable by every signed-in account. Checking the whole document
      // is what also catches an address smuggled in under another key.
      expect(JSON.stringify(body)).not.toContain('dana.reyes@example.com')
      expect(JSON.stringify(body)).not.toContain('@')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-007: the directory refuses an unauthenticated caller with 401',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: auth configured and nobody signed in
      await startServerWithSchema(directoryApp)

      // WHEN: the directory is read without a session
      const res = await request.get('/api/users/directory')

      // THEN: 401, not 404.
      //
      // The anti-enumeration 404 belongs to the admin-tier paths, where the
      // EXISTENCE of the surface is the thing being hidden. This endpoint is
      // readable by every signed-in account, so answering 404 would claim it is
      // not there while it plainly is for anyone with a session — and would
      // report a missing session as a missing route.
      expect(res.status()).toBe(401)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-008: the directory lists people and not agent accounts',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an app whose agents are mirrored into the auth user table so they
      // inherit RBAC. They are accounts, not people.
      await startServerWithSchema({
        ...directoryApp,
        agents: [
          {
            name: 'triage-bot',
            role: 'member',
            systemPrompt: 'You triage tasks.',
            tools: { tables: ['tasks'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedUser({
        name: 'Dana Reyes',
        email: 'dana.reyes@example.com',
        password: 'SecurePass123!',
      })

      // WHEN: the directory is read
      const { status, body } = await readDirectory(request)
      expect(status).toBe(200)
      const users = body.users as ReadonlyArray<Record<string, unknown>>

      // THEN: the human is offered and the agent is not.
      //
      // Note what would NOT have caught this: an organization filter. Agents are
      // enrolled into the organization exactly like people, so a membership
      // scope returns them in full. The account's address suffix is the
      // predicate that actually separates a person from automation.
      expect(users.some((u) => u.name === 'Dana Reyes')).toBe(true)
      expect(users.some((u) => String(u.name).includes('triage-bot'))).toBe(false)
      expect(JSON.stringify(body)).not.toContain('agents.sovrium.local')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-009: the directory caps a page and searches by name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: three accounts with distinguishable names
      await startServerWithSchema(directoryApp)
      for (const [name, email] of [
        ['Dana Reyes', 'dana.reyes@example.com'],
        ['Mina Okafor', 'mina.okafor@example.com'],
        ['Yusuf Baran', 'yusuf.baran@example.com'],
      ] as const) {
        await createAuthenticatedUser({ name, email, password: 'SecurePass123!' })
      }

      // WHEN: a page is requested with a cap
      const capped = await readDirectory(request, '?limit=2')

      // THEN: the cap is honoured server-side.
      //
      // This is a PERFORMANCE bound and explicitly NOT a confidentiality
      // control: a caller who may read one page may read every page by asking
      // again. It is asserted so a large directory costs one small query — and
      // documented as such so nothing is ever built on top of it as if it were
      // a boundary.
      expect(capped.status).toBe(200)
      expect(capped.body.users as readonly unknown[]).toHaveLength(2)

      // WHEN: the directory is searched
      const searched = await readDirectory(request, '?q=Okafor')

      // THEN: it matches on name, server-side, and excludes the others.
      // Asserting the exclusion is what makes this a search rather than a list.
      const names = (searched.body.users as ReadonlyArray<Record<string, unknown>>).map(
        (u) => u.name
      )
      expect(names).toContain('Mina Okafor')
      expect(names).not.toContain('Dana Reyes')

      // AND: the match is case-INSENSITIVE. Asserted on Postgres specifically,
      // because this is the engine where it can silently regress: SQLite's bare
      // `LIKE` is already case-insensitive for ASCII, so a portable predicate
      // that accidentally dropped case-folding would still pass there while
      // turning Postgres case-SENSITIVE. A picker whose search only matches the
      // capitalisation the account was created with is not a search.
      const lowercased = await readDirectory(request, '?q=okafor')
      expect(lowercased.status).toBe(200)
      expect(
        (lowercased.body.users as ReadonlyArray<Record<string, unknown>>).map((u) => u.name)
      ).toContain('Mina Okafor')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-010: the directory answers on the SQLite default engine',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the ZERO-CONFIG engine. SQLite is what `sovrium init` produces and
      // what a self-hoster runs unless they set `DATABASE_URL`. This probe exists because the rest
      // of this file cannot reach it: `@spec` boots Postgres, and the `@regression` test below is
      // Postgres-only by construction (`information_schema`, schema-qualified `auth.user`,
      // `SERIAL`), so it cannot be parameterized.
      await startServerWithSchema(directoryApp, { databaseEngine: 'sqlite' })
      for (const [name, email] of [
        ['Dana Reyes', 'dana.reyes@example.com'],
        ['Mina Okafor', 'mina.okafor@example.com'],
      ] as const) {
        await createAuthenticatedUser({ name, email, password: 'SecurePass123!' })
      }

      // WHEN: the directory is read with NO search term
      //
      // The unsearched read is the case that matters most: the agent-exclusion predicate is
      // UNCONDITIONAL, so it runs on every request.
      const unsearched = await readDirectory(request)

      // THEN: it answers, and offers the people
      expect(unsearched.status).toBe(200)
      const unsearchedNames = (unsearched.body.users as ReadonlyArray<Record<string, unknown>>).map(
        (u) => u.name
      )
      expect(unsearchedNames).toContain('Dana Reyes')
      expect(unsearchedNames).toContain('Mina Okafor')

      // AND: the wire contract is the same one Postgres serves — a label, never
      // an address. Dialect parity is worthless if the SQLite arm leaks more.
      expect(JSON.stringify(unsearched.body)).not.toContain('@')

      // WHEN: the directory is searched on SQLite
      const searched = await readDirectory(request, '?q=Okafor')

      // THEN: the search predicate runs here too, and still excludes non-matches
      expect(searched.status).toBe(200)
      const searchedNames = (searched.body.users as ReadonlyArray<Record<string, unknown>>).map(
        (u) => u.name
      )
      expect(searchedNames).toContain('Mina Okafor')
      expect(searchedNames).not.toContain('Dana Reyes')
    }
  )

  eachDialect('APP-TABLES-FIELD-TYPES-USER-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-USER-REGRESSION: user can complete full user-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        page,
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        signIn,
        createAuthenticatedMember,
        createAuthenticatedViewer,
      }) => {
        test.setTimeout(600_000)

        if (dialect === 'postgres') {
          // Setup: Start server with comprehensive schema covering ALL test scenarios (except junction table)
          await startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'assigned_to', type: 'user', allowMultiple: false },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              {
                id: 2,
                name: 'issues',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'reporter', type: 'user' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              {
                id: 3,
                name: 'documents',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'author', type: 'user' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              {
                id: 4,
                name: 'pull_requests',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                  { id: 3, name: 'reviewer', type: 'user' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'to_review',
                    name: 'To review',
                    filters: { field: 'reviewer', operator: 'equals', value: '$currentUser.id' },
                  },
                ],
              },
            ],
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-001: Create PostgreSQL TEXT column with FOREIGN KEY to Better Auth users', async () => {
            await createAuthenticatedUser({
              name: 'Alice Johnson',
              email: 'alice-step1@example.com',
            })
            await createAuthenticatedUser({ name: 'Bob Smith', email: 'bob-step1@example.com' })
            const usersCount = await executeQuery('SELECT COUNT(*) as count FROM auth.user')
            expect(Number(usersCount.count)).toBeGreaterThanOrEqual(2)
            const columnInfo = await executeQuery(
              "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='tasks' AND column_name='assigned_to'"
            )
            expect(columnInfo.column_name).toBe('assigned_to')
            expect(columnInfo.data_type).toBe('text')
            const fkCount = await executeQuery(
              "SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='tasks' AND constraint_type='FOREIGN KEY' AND constraint_name LIKE '%assigned_to%'"
            )
            expect(Number(fkCount.count)).toBe(1)
            const referencedTable = await executeQuery(
              "SELECT ccu.table_schema || '.' || ccu.table_name as referenced_table FROM information_schema.table_constraints tc JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name WHERE tc.table_name='tasks' AND tc.constraint_type='FOREIGN KEY'"
            )
            expect(referencedTable.referenced_table).toBe('auth.user')
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-002: Enforce valid user foreign key references', async () => {
            const user = await createAuthenticatedUser({
              name: 'John Doe',
              email: 'john-step2@example.com',
            })
            const validInsert = await executeQuery(
              `INSERT INTO issues (title, reporter) VALUES ('Bug report', '${user.user.id}') RETURNING reporter`
            )
            expect(validInsert.reporter).toBe(user.user.id)
            await expect(
              executeQuery(
                "INSERT INTO issues (title, reporter) VALUES ('Feature request', 'invalid-uuid-999')"
              )
            ).rejects.toThrow(/violates foreign key constraint/)
            const nullInsert = await executeQuery(
              "INSERT INTO issues (title, reporter) VALUES ('Unassigned issue', NULL) RETURNING reporter IS NULL as is_null"
            )
            expect(nullInsert.is_null).toBe(true)
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-003: Support multiple user assignments via junction table', async () => {
            const alice = await createAuthenticatedUser({
              name: 'Alice',
              email: 'alice-step3@example.com',
            })
            const bob = await createAuthenticatedUser({
              name: 'Bob',
              email: 'bob-step3@example.com',
            })
            const charlie = await createAuthenticatedUser({
              name: 'Charlie',
              email: 'charlie-step3@example.com',
            })
            await executeQuery([
              'CREATE TABLE projects (id SERIAL PRIMARY KEY, name VARCHAR(255))',
              "INSERT INTO projects (name) VALUES ('Website Redesign')",
              'CREATE TABLE project_collaborators (project_id INTEGER REFERENCES projects(id), user_id TEXT REFERENCES auth.user(id), PRIMARY KEY (project_id, user_id))',
              `INSERT INTO project_collaborators (project_id, user_id) VALUES (1, '${alice.user.id}'), (1, '${bob.user.id}'), (1, '${charlie.user.id}')`,
            ])
            const junctionTable = await executeQuery(
              "SELECT table_name FROM information_schema.tables WHERE table_name = 'project_collaborators'"
            )
            expect(junctionTable.table_name).toBe('project_collaborators')
            const collaboratorCount = await executeQuery(
              'SELECT COUNT(*) as count FROM project_collaborators WHERE project_id = 1'
            )
            expect(Number(collaboratorCount.count)).toBe(3)
            const collaborators = await executeQuery(
              'SELECT p.name as project_name, u.name as user_name FROM projects p JOIN project_collaborators pc ON p.id = pc.project_id JOIN auth.user u ON pc.user_id = u.id WHERE p.id = 1 ORDER BY u.name'
            )
            expect(collaborators.rows).toEqual([
              { project_name: 'Website Redesign', user_name: 'Alice' },
              { project_name: 'Website Redesign', user_name: 'Bob' },
              { project_name: 'Website Redesign', user_name: 'Charlie' },
            ])
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-004: user field crosses the API as the account id, resolved by the directory', async () => {
            // Through HTTP, like the @spec arm.
            const sarah = await createAuthenticatedUser({
              name: 'Sarah Connor',
              email: 'sarah-step4@example.com',
            })

            const created = await request.post('/api/tables/documents/records', {
              data: { title: 'Project Plan', author: sarah.user.id },
            })
            expect(created.status()).toBe(201)
            const createdId = ((await created.json()) as { id: string }).id

            // The stored value is the account id — a stable handle, not a snapshot
            // of a name that goes stale when the person renames themselves.
            const read = await request.get(`/api/tables/documents/records/${createdId}`)
            expect(read.status()).toBe(200)
            const record = (await read.json()) as { fields: Record<string, unknown> }
            expect(record.fields.author).toBe(sarah.user.id)
            expect(JSON.stringify(record)).not.toContain('sarah-step4@example.com')

            // And the handle resolves to a label through the directory, never an address.
            const { status, body } = await readDirectory(request)
            expect(status).toBe(200)
            const entry = (body.users as ReadonlyArray<Record<string, unknown>>).find(
              (u) => u.id === sarah.user.id
            )
            expect(entry?.name).toBe('Sarah Connor')
            expect(JSON.stringify(body)).not.toContain('@')
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-005: A view filtering on a user field is served by the index on its column', async () => {
            const reviewerIndexes = await executeQuery(
              "SELECT indexname FROM pg_indexes WHERE tablename = 'pull_requests' AND indexdef LIKE '%(reviewer)%'"
            )
            expect(reviewerIndexes.rows).toEqual([{ indexname: 'idx_pull_requests_reviewer_fk' }])
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-USER-DIRECTORY-REGRESSION ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-USER-DIRECTORY-REGRESSION: a picker reads a directory of people, never addresses or automation', async () => {
            await startServerWithSchema(
              {
                ...directoryApp,
                agents: [
                  {
                    name: 'triage-bot',
                    role: 'member',
                    systemPrompt: 'You triage tasks.',
                    tools: { tables: ['tasks'], actions: ['record.read'] },
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
          })

          // Runs FIRST, while nobody has signed in — the fixtures below establish
          // a session, and there is no way to drop it afterwards.
          await test.step('APP-TABLES-FIELD-TYPES-USER-007: an unauthenticated caller gets 401, not 404', async () => {
            const res = await request.get('/api/users/directory')
            // 404 would claim the surface is absent while it is readable by
            // every signed-in account, and would report a missing session as a
            // missing route.
            expect(res.status()).toBe(401)
          })

          for (const [name, email] of [
            ['Dana Reyes', 'dana.reyes@example.com'],
            ['Mina Okafor', 'mina.okafor@example.com'],
            ['Yusuf Baran', 'yusuf.baran@example.com'],
          ] as const) {
            await createAuthenticatedUser({ name, email, password: 'SecurePass123!' })
          }

          await test.step('APP-TABLES-FIELD-TYPES-USER-006: entries carry a display name and an id, never an email', async () => {
            const { status, body } = await readDirectory(request)
            expect(status).toBe(200)
            const users = body.users as ReadonlyArray<Record<string, unknown>>
            const dana = users.find((u) => u.name === 'Dana Reyes')
            expect(dana).toBeDefined()
            expect(dana?.id).toBeTruthy()
            // `name` is user-supplied and NOT unique, so the avatar disambiguates.
            expect(dana).toHaveProperty('image')
            // Asserted on the SERIALIZED body, which also catches an address
            // smuggled in under another key.
            expect(JSON.stringify(body)).not.toContain('@')
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-008: mirrored agent accounts are not offered as people', async () => {
            const { status, body } = await readDirectory(request)
            expect(status).toBe(200)
            const users = body.users as ReadonlyArray<Record<string, unknown>>
            // Positive control: an empty directory would satisfy the exclusion
            // below for the wrong reason.
            expect(users.some((u) => u.name === 'Dana Reyes')).toBe(true)
            expect(users.some((u) => String(u.name).includes('triage-bot'))).toBe(false)
            expect(JSON.stringify(body)).not.toContain('agents.sovrium.local')
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-009: the page cap and the name search both run server-side', async () => {
            const capped = await readDirectory(request, '?limit=2')
            expect(capped.status).toBe(200)
            // A PERFORMANCE bound, explicitly not a confidentiality control.
            expect(capped.body.users as readonly unknown[]).toHaveLength(2)

            const searched = await readDirectory(request, '?q=Okafor')
            const names = (searched.body.users as ReadonlyArray<Record<string, unknown>>).map(
              (u) => u.name
            )
            expect(names).toContain('Mina Okafor')
            // Asserting the exclusion is what makes this a search, not a list.
            expect(names).not.toContain('Dana Reyes')

            const lowercased = await readDirectory(request, '?q=okafor')
            expect(
              (lowercased.body.users as ReadonlyArray<Record<string, unknown>>).map((u) => u.name)
            ).toContain('Mina Okafor')
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-010: the endpoint answers on whichever engine is configured', async () => {
            // The SQLite arm IS the subject here: SQLite is the zero-config
            // default. The Postgres arm is the parity control — dialect parity is worthless if one
            // arm leaks more.
            //
            // The UNSEARCHED read is the case that matters: the agent-exclusion
            // predicate is unconditional, so it runs before any `?q=` is involved.
            const unsearched = await readDirectory(request)
            expect(unsearched.status).toBe(200)
            const names = (unsearched.body.users as ReadonlyArray<Record<string, unknown>>).map(
              (u) => u.name
            )
            expect(names).toContain('Dana Reyes')
            expect(names).toContain('Mina Okafor')
            expect(JSON.stringify(unsearched.body)).not.toContain('@')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-USER-REGRESSION-2 ──
        if (dialect === 'postgres') {
          const { tomas, nadia } =
            await test.step('APP-TABLES-FIELD-TYPES-USER-REGRESSION-2: a writer adds pieces and owns them, then hands one on', async () => {
              await startServerWithSchema(ownedPiecesApp, { freshDatabase: true })
              const { user: tomas } = await createAuthenticatedUser({
                email: 'tomas.ruiz@loomwork.example',
                name: 'Tomás Ruiz',
              })
              const { user: nadia } = await createAuthenticatedUser({
                email: 'nadia.brandt@loomwork.example',
                name: 'Nadia Brandt',
              })
              return { tomas, nadia }
            })

          await test.step('APP-TABLES-FIELD-TYPES-USER-011: the signed-in person owns what she adds', async () => {
            const created = await (
              await request.post('/api/tables/pieces/records', {
                data: { fields: { title: 'Benchmarks, explained' } },
              })
            ).json()
            expect(created.fields.owner).toBe(nadia.id)
            const handed = await request.patch(`/api/tables/pieces/records/${created.id}`, {
              data: { fields: { owner: tomas.id } },
            })
            expect((await handed.json()).fields.owner).toBe(tomas.id)
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-012: a batch she adds is hers too', async () => {
            const batch = await request.post('/api/tables/pieces/records/batch', {
              data: { records: [{ fields: { title: 'Launch week recap' } }], returnRecords: true },
            })
            expect(batch.status()).toBe(201)
            const { records } = (await batch.json()) as { records: { fields: { owner: string } }[] }
            expect(records[0]?.fields.owner).toBe(nadia.id)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-USER-REGRESSION-3 ──
        if (dialect === 'postgres') {
          const { tomas, nadia } =
            await test.step('APP-TABLES-FIELD-TYPES-USER-REGRESSION-3: a writer re-imports her pieces by slug and owns only the new ones', async () => {
              await startServerWithSchema(importedPiecesApp, { freshDatabase: true })
              const { user: tomas } = await createAuthenticatedUser({
                email: 'tomas.ruiz@loomwork.example',
                name: 'Tomás Ruiz',
              })
              await request.post('/api/tables/pieces/records', {
                data: { fields: { slug: 'winter-retrospective', title: 'Winter retro' } },
              })
              const { user: nadia } = await createAuthenticatedUser({
                email: 'nadia.brandt@loomwork.example',
                name: 'Nadia Brandt',
              })
              return { tomas, nadia }
            })

          await test.step('APP-TABLES-FIELD-TYPES-USER-013: the new piece is hers, the old one stays Tomás', async () => {
            const response = await request.post('/api/tables/pieces/records/upsert', {
              data: {
                records: [
                  { fields: { slug: 'winter-retrospective', title: 'Winter retrospective' } },
                  { fields: { slug: 'launch-week-recap', title: 'Launch week recap' } },
                ],
                fieldsToMergeOn: ['slug'],
                returnRecords: true,
              },
            })
            const { records } = (await response.json()) as {
              records: { fields: { slug: string; owner: string | null } }[]
            }
            const ownerOf = (slug: string) =>
              records.find((r) => r.fields.slug === slug)?.fields.owner
            expect(ownerOf('launch-week-recap')).toBe(nadia.id)
            expect(ownerOf('winter-retrospective')).toBe(tomas.id)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-USER-REGRESSION-4: a harbour desk crews its jobs with
        // several people, on every door
        /** Each story boots its own database, on this arm's engine. */
        const story = () => ({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedUser,
          executeQuery,
          signIn,
          engine: dialect,
        })

        if (dialect === 'postgres') {
          await test.step('APP-TABLES-FIELD-TYPES-USER-014: the crew reads back as written, each person once', async () => {
            await expectCrewStoredInWrittenOrder(story())
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-015: an account that does not exist is refused, naming the field', async () => {
            await expectUnknownAccountRefused(story())
          })
        } else {
          await test.step('APP-TABLES-FIELD-TYPES-USER-016: on SQLite the crew is stored and refused alike', async () => {
            await expectCrewStoredInWrittenOrder(story())
            await expectUnknownAccountRefused(story())
          })
        }

        await test.step('APP-TABLES-FIELD-TYPES-USER-017: a contains filter answers the jobs listing her', async () => {
          await expectContainsFilterListsHerJobs(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-USER-018: the grid and the job page name everyone on the crew', async () => {
          await expectEveryNameShown({ ...story(), page })
        })

        await test.step('APP-TABLES-FIELD-TYPES-USER-019: the people picker files the job with everyone picked', async () => {
          await expectPickerSubmitsSeveral({ ...story(), page })
        })

        await test.step('APP-TABLES-FIELD-TYPES-USER-020: an assistant files a crewed job through MCP', async () => {
          await expectMcpWritesSeveral({
            ...story(),
            createAuthenticatedAdmin,
            createApiKey,
            mcpClient,
          })
        })

        await test.step('APP-TABLES-FIELD-TYPES-USER-023: the "My jobs" page lists the jobs naming the reader', async () => {
          await expectPageFilterTestsMembership(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-USER-024: an automation lists and closes the jobs naming a person', async () => {
          await expectAutomationFilterTestsMembership(story())
        })

        if (dialect === 'postgres') {
          await test.step('APP-TABLES-FIELD-TYPES-USER-021: an upgrade keeps the one account stored on PostgreSQL', async () => {
            await expectOneAccountKeptOnUpgrade(story())
          })
        } else {
          await test.step('APP-TABLES-FIELD-TYPES-USER-022: an upgrade keeps the one account stored on SQLite', async () => {
            // Re-boot: the SQLite twin of the branch above — exactly one of the two runs per engine
            await expectOneAccountKeptOnUpgrade(story())
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-025: a one-person crew keyed to the accounts widens to a list on SQLite', async () => {
            await expectKeyedColumnWidenedOnSqlite(story())
          })
        }

        // ── Story: the directory answers only where a person can be picked ──
        await test.step('APP-TABLES-FIELD-TYPES-USER-026: a signed-in reader who may neither create nor update records in any table holding a person field is answered 404 by the directory', async () => {
          await startServerWithSchema(
            {
              name: 'repair-desk',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'jobs',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'technician', type: 'user' },
                  ],
                  permissions: {
                    read: ['admin', 'member', 'viewer'],
                    create: ['admin', 'member'],
                    update: ['admin', 'member'],
                  },
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          await createAuthenticatedMember({
            email: 'karim026@repairs.example',
            password: 'SecurePass123!',
            name: 'Karim Haddad',
          })
          await createAuthenticatedViewer({
            email: 'sofia026@repairs.example',
            password: 'SecurePass123!',
            name: 'Sofia Ricci',
          })
          const asViewer = await request.get('/api/users/directory')
          expect(asViewer.status()).toBe(404)
          expect(await asViewer.text()).not.toContain('Karim Haddad')
          await createAuthenticatedMember({
            email: 'yann026@repairs.example',
            password: 'SecurePass123!',
            name: 'Yann Leclerc',
          })
          const asMember = await request.get('/api/users/directory?q=Karim')
          expect(asMember.status()).toBe(200)
          const names = (
            (await asMember.json()) as { users: ReadonlyArray<{ name: string }> }
          ).users.map((user) => user.name)
          expect(names).toContain('Karim Haddad')
        })

        await test.step('APP-TABLES-FIELD-TYPES-USER-027: on an app with no person field, no presence shown and no page listing the directory, the directory answers 404 to every signed-in account, admins included', async () => {
          await startServerWithSchema(
            {
              name: 'field-notes',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'notes',
                  fields: [{ id: 1, name: 'body', type: 'long-text' }],
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          await createAuthenticatedMember({
            email: 'elise027@notes.example',
            password: 'SecurePass123!',
            name: 'Élise Marchetti',
          })
          const asMember = await request.get('/api/users/directory')
          expect(asMember.status()).toBe(404)
          expect(await asMember.text()).not.toContain('Marchetti')
          await createAuthenticatedAdmin({
            email: 'olivier027@notes.example',
            password: 'SecurePass123!',
            name: 'Olivier Blanc',
          })
          const asAdmin = await request.get('/api/users/directory')
          expect(asAdmin.status()).toBe(404)
          expect(await asAdmin.text()).not.toContain('Marchetti')
        })

        await test.step('APP-TABLES-FIELD-TYPES-USER-028: a reader who may add records to a table but may write none of its user fields is answered 404 by the directory, and a created-by or updated-by stamp gives no reason to pick anyone', async () => {
          await startServerWithSchema(
            {
              name: 'repair-desk',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'jobs',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'technician', type: 'user' },
                  ],
                  permissions: {
                    read: ['admin', 'member'],
                    create: ['admin', 'member'],
                    update: ['admin'],
                    fields: [{ field: 'technician', read: ['admin'], write: ['admin'] }],
                  },
                },
                {
                  id: 2,
                  name: 'notes',
                  fields: [
                    { id: 1, name: 'body', type: 'long-text' },
                    { id: 2, name: 'written_by', type: 'created-by' },
                    { id: 3, name: 'edited_by', type: 'updated-by' },
                  ],
                  permissions: {
                    read: ['admin', 'member'],
                    create: ['admin', 'member'],
                    update: ['admin', 'member'],
                  },
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          await createAuthenticatedAdmin({
            email: 'olivier028@repairs.example',
            password: 'SecurePass123!',
            name: 'Olivier Blanc',
          })
          await createAuthenticatedMember({
            email: 'karim028@repairs.example',
            password: 'SecurePass123!',
            name: 'Karim Haddad',
          })
          const asMember = await request.get('/api/users/directory')
          expect(asMember.status()).toBe(404)
          expect(await asMember.text()).not.toContain('Olivier Blanc')
          await createAuthenticatedAdmin({
            email: 'yann028@repairs.example',
            password: 'SecurePass123!',
            name: 'Yann Leclerc',
          })
          const asAdmin = await request.get('/api/users/directory?q=Karim')
          expect(asAdmin.status()).toBe(200)
          const names = (
            (await asAdmin.json()) as { users: ReadonlyArray<{ name: string }> }
          ).users.map((user) => user.name)
          expect(names).toContain('Karim Haddad')
        })

        await test.step('APP-TABLES-FIELD-TYPES-USER-029: in an app scoped by scopeTables, the directory lists only the accounts sharing a scope record with the reader, while an administrator lists everyone', async () => {
          await startServerWithSchema(
            {
              name: 'help-desk',
              auth: {
                strategies: [{ type: 'emailAndPassword' }],
                defaultRole: 'member',
                roles: [{ name: 'staff', level: 30 }],
                scopeTables: ['companies'],
              },
              tables: [
                {
                  id: 1,
                  name: 'companies',
                  primaryKey: { type: 'text', field: 'id' },
                  fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
                  permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
                },
                {
                  id: 2,
                  name: 'tickets',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'assignee', type: 'user' },
                  ],
                  permissions: {
                    read: ['admin', 'member'],
                    create: ['admin', 'member'],
                    update: ['admin', 'member'],
                  },
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          await executeQuery(
            "INSERT INTO companies (id, name) VALUES ('acme', 'Acme Plumbing'), ('beta', 'Beta Roofing')"
          )
          const { user: bob } = await createAuthenticatedMember({
            email: 'bob029@beta-roofing.example',
            password: 'SecurePass123!',
            name: 'Bob Durand',
          })
          const { user: carol } = await createAuthenticatedMember({
            email: 'carol029@acme-plumbing.example',
            password: 'SecurePass123!',
            name: 'Carol Nguyen',
          })
          await createAuthenticatedAdmin({
            email: 'olivier029@help-desk.example',
            password: 'SecurePass123!',
            name: 'Olivier Blanc',
          })
          const { user: alice } = await createAuthenticatedMember({
            email: 'alice029@acme-plumbing.example',
            password: 'SecurePass123!',
            name: 'Alice Martin',
          })
          await executeQuery([
            userAccessInsert(dialect, {
              userId: alice.id,
              tableSlug: 'companies',
              recordIds: ['acme'],
              role: 'staff',
            }),
            userAccessInsert(dialect, {
              userId: carol.id,
              tableSlug: 'companies',
              recordIds: ['acme'],
              role: 'staff',
            }),
            userAccessInsert(dialect, {
              userId: bob.id,
              tableSlug: 'companies',
              recordIds: ['beta'],
              role: 'staff',
            }),
          ])
          const listed = await request.get('/api/users/directory')
          const searched = await request.get('/api/users/directory?q=Bob')
          expect(listed.status()).toBe(200)
          const names = (
            (await listed.json()) as { users: ReadonlyArray<{ name: string }> }
          ).users.map((user) => user.name)
          expect(names).toContain('Alice Martin')
          expect(names).toContain('Carol Nguyen')
          expect(names).not.toContain('Bob Durand')
          expect(names).not.toContain('Olivier Blanc')
          expect(searched.status()).toBe(200)
          expect(await searched.text()).not.toContain('Bob Durand')
          await signIn({ email: 'olivier029@help-desk.example', password: 'SecurePass123!' })
          const asAdmin = await request.get('/api/users/directory')
          expect(asAdmin.status()).toBe(200)
          const everyone = (
            (await asAdmin.json()) as { users: ReadonlyArray<{ name: string }> }
          ).users.map((user) => user.name)
          expect(everyone).toEqual(
            expect.arrayContaining(['Alice Martin', 'Bob Durand', 'Carol Nguyen'])
          )
        })

        // ── Story: who a user field may name (candidates) ──
        /** The project desk, booted fresh on this arm's engine. */
        const desk = () => ({
          request,
          startServerWithSchema,
          createAuthenticatedUser,
          executeQuery,
          signIn,
          engine: dialect,
        })

        if (dialect === 'postgres') {
          await test.step('APP-TABLES-FIELD-TYPES-USER-030: the directory read for a user field with candidates lists only the accounts whose role is a candidate, and tells no one their role', async () => {
            await expectDirectoryNarrowedToCandidates(desk())
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-032: a records API create or update naming an account outside a user field’s candidates is refused with 400, naming the field, and nothing of it is written', async () => {
            await expectWriteOutsideCandidatesRefused(desk())
          })

          await test.step("APP-TABLES-FIELD-TYPES-USER-031: a form's picker for a user field with candidates offers only the accounts whose role is a candidate", async () => {
            // GIVEN: the New project form, Inès (admin) signed in
            await bootProjectDesk({
              request,
              startServerWithSchema,
              createAuthenticatedUser,
              executeQuery,
              signIn,
              engine: 'postgres',
            })
            await page.goto('/new-project')

            // WHEN: she opens the lead engineer picker
            const lead = page.locator('[data-field-type="user"][data-field-name="lead_engineer"]')
            await lead.getByRole('combobox').click()
            const offered = page.getByRole('listbox')

            // THEN: it offers the engineer and the admin, and neither the client nor
            // the banned engineer
            await expect(
              offered.getByRole('option', { name: 'Nadia Benali', exact: true })
            ).toBeVisible()
            await expect(
              offered.getByRole('option', { name: 'Inès Moreau', exact: true })
            ).toBeVisible()
            await expect(
              offered.getByRole('option', { name: 'Tomás Ruiz', exact: true })
            ).toHaveCount(0)
            await expect(
              offered.getByRole('option', { name: 'Yusuf Kaya', exact: true })
            ).toHaveCount(0)
            await page.keyboard.press('Escape')

            // AND (control): the client contact picker, with no candidates, offers Tomás
            const contact = page.locator(
              '[data-field-type="user"][data-field-name="client_contact"]'
            )
            await contact.getByRole('combobox').click()
            await expect(
              page.getByRole('listbox').getByRole('option', { name: 'Tomás Ruiz', exact: true })
            ).toBeVisible()
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-033: a form submission naming an account outside a user field’s candidates is refused with 400 and files nothing', async () => {
            // GIVEN: the New project form, Inès (admin) signed in
            const desk = await bootProjectDesk({
              request,
              startServerWithSchema,
              createAuthenticatedUser,
              executeQuery,
              signIn,
              engine: 'postgres',
            })

            // WHEN: a submission of the form names Tomás, a client, as lead engineer,
            // as a client that does not use the picker can send it
            const refused = await request.post('/api/forms/new-project/submissions', {
              data: { title: 'Rebuild the quay wall', lead_engineer: desk.tomas },
            })

            // THEN: it is refused as invalid, and no project is filed
            expect(refused.status(), await refused.text()).toBe(400)
            expect(await projectTitles(request)).toEqual([])

            // AND (control): the same submission led by Nadia, an engineer, is filed
            const accepted = await request.post('/api/forms/new-project/submissions', {
              data: { title: 'Rebuild the quay wall', lead_engineer: desk.nadia },
            })
            expect(accepted.status(), await accepted.text()).toBe(201)
            expect(await projectTitles(request)).toEqual(['Rebuild the quay wall'])
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-034: a record naming someone who is no longer a candidate keeps that person, shows her name in its edit form, and saves when the field is left unchanged', async () => {
            // GIVEN: a project led and reviewed by Nadia while she was an engineer
            const f = {
              request,
              startServerWithSchema,
              createAuthenticatedUser,
              executeQuery,
              signIn,
              engine: 'postgres' as const,
            }
            const desk = await bootProjectDesk(f)
            const filed = await fileProject(request, {
              title: 'Survey the slipway',
              lead_engineer: desk.nadia,
              reviewers: [desk.nadia, desk.ines],
            })
            expect(filed.status, JSON.stringify(filed.body)).toBe(201)
            // and a second project she leads, with no reviewers yet, to edit in its form
            const silt = await fileProject(request, {
              title: 'Clear the silt trap',
              lead_engineer: desk.nadia,
            })
            expect(silt.status, JSON.stringify(silt.body)).toBe(201)

            // WHEN: Nadia moves to the client side, so she is no longer a candidate
            await setStoredRole(f, desk.nadia, 'client')

            // THEN: the project still names her, as lead and as reviewer
            const held = await readProject(request, filed.id)
            expect(held.lead_engineer).toBe(desk.nadia)
            expect(held.reviewers).toEqual([desk.nadia, desk.ines])

            // AND: renaming the project leaves her in place
            const renamed = await request.patch(`/api/tables/projects/records/${filed.id}`, {
              data: { fields: { title: 'Survey the north slipway' } },
            })
            expect(renamed.status(), await renamed.text()).toBe(200)

            // AND: a write that sends the field back unchanged is accepted, as an
            // edit form sends every field it shows
            const resent = await request.patch(`/api/tables/projects/records/${filed.id}`, {
              data: {
                fields: {
                  title: 'Survey the north slipway',
                  lead_engineer: desk.nadia,
                  reviewers: [desk.nadia, desk.ines],
                },
              },
            })
            expect(resent.status(), await resent.text()).toBe(200)
            const kept = await readProject(request, filed.id)
            expect(kept.lead_engineer).toBe(desk.nadia)
            expect(kept.reviewers).toEqual([desk.nadia, desk.ines])

            // AND: the second project's edit form shows her name in the lead
            // engineer picker
            await page.goto(`/projects/${silt.id}`)
            await expect(page.getByRole('combobox', { name: 'Lead Engineer' })).toHaveValue(
              'Nadia Benali'
            )

            // AND: saving that form with a new title keeps her as lead
            await page.locator('input[name="title"]').fill('Clear both silt traps')
            await page.getByRole('button', { name: 'Save project' }).click()
            await expect(async () => {
              const saved = await readProject(request, silt.id)
              expect(saved.title).toBe('Clear both silt traps')
              expect(saved.lead_engineer).toBe(desk.nadia)
            }).toPass({ timeout: 10_000 })

            // AND (control): naming her as lead of another project is refused, since
            // she is no longer a candidate
            const refused = await fileProject(request, {
              title: 'Paint the bollards',
              lead_engineer: desk.nadia,
            })
            expect(refused.status).toBe(400)
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-035: the directory read for a field the caller may not write, or that is not a user field, is answered 404, and names no one', async () => {
            // GIVEN: a project desk where only admins and engineers may write the
            // lead engineer, while anyone signed in may write the client contact
            const f = {
              request,
              startServerWithSchema,
              createAuthenticatedUser,
              executeQuery,
              signIn,
              engine: 'postgres' as const,
            }
            await bootProjectDesk(f, {
              ...projectDeskApp,
              tables: [
                {
                  ...projectsTable,
                  permissions: {
                    ...projectsTable.permissions,
                    fields: [
                      {
                        field: 'lead_engineer',
                        read: 'authenticated' as const,
                        write: ['admin', 'engineer'],
                      },
                    ],
                  },
                },
              ],
            })

            // WHEN: Tomás, a client, reads the directory for the lead engineer field
            await signIn({ email: PROJECT_DESK.tomas.email, password: PROJECT_DESK.tomas.password })
            const forLead = await request.get(
              '/api/users/directory?table=projects&field=lead_engineer'
            )

            // THEN: he is answered 404, and learns nobody's name, let alone who the
            // engineers are
            expect(forLead.status()).toBe(404)
            const body = await forLead.text()
            expect(body).not.toContain('Nadia Benali')
            expect(body).not.toContain('Inès Moreau')

            // AND: a field that is not a person field, a field the table does not
            // have, and a table the app does not have are answered 404 alike
            for (const query of [
              '?table=projects&field=title',
              '?table=projects&field=harbour_master',
              '?table=berths&field=lead_engineer',
            ]) {
              const answered = await request.get(`/api/users/directory${query}`)
              expect(answered.status(), query).toBe(404)
            }

            // AND (control): the client contact, which he may write, lists people
            const forContact = await request.get(
              '/api/users/directory?table=projects&field=client_contact'
            )
            expect(forContact.status()).toBe(200)
            expect(await forContact.text()).toContain('Tomás Ruiz')
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-036: validate refuses user field candidates naming a role the app does not have', async () => {
            // GIVEN: the project desk, its lead engineer limited to a role nobody declared
            const config = {
              ...projectDeskApp,
              tables: [
                {
                  ...projectsTable,
                  fields: projectsTable.fields.map((field) =>
                    field.name === 'lead_engineer'
                      ? { ...field, candidates: { roles: ['admin', 'enginer'] } }
                      : field
                  ),
                },
              ],
            }
            const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
            try {
              // WHEN: the config is validated
              const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath])
              const output = `${stdout}\n${stderr}`

              // THEN: it is refused, naming the field and the unknown role
              expect(exitCode, output).toBe(1)
              expect(output).toContain('lead_engineer')
              expect(output).toContain('enginer')
            } finally {
              await cleanupTempConfigFile(configPath)
            }

            // AND (control): the same desk with the role spelled right is valid
            const validPath = await createTempConfigFile(JSON.stringify(projectDeskApp), 'json')
            try {
              const { stdout, stderr, exitCode } = await captureCliCommand('validate', [validPath])
              expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
            } finally {
              await cleanupTempConfigFile(validPath)
            }
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-037: validate warns that options and optionsSource do not apply to a page form field bound to a user column, and still accepts the config', async () => {
            // GIVEN: the project edit form, its lead engineer drawn as a select with
            // a fixed list, and its client contact reading its choices from a table
            const config = {
              ...projectDeskApp,
              pages: [
                {
                  name: 'project',
                  path: '/projects/:id',
                  meta: { lang: 'en-GB', title: 'Project', description: 'One project' },
                  components: [
                    {
                      type: 'form',
                      dataSource: { table: 'projects', mode: 'single', param: 'id' },
                      action: { type: 'crud', operation: 'update', table: 'projects' },
                      fields: [
                        { field: 'title' },
                        {
                          field: 'lead_engineer',
                          control: 'select',
                          options: [{ value: 'nadia', label: 'Nadia Benali' }],
                        },
                        {
                          field: 'client_contact',
                          control: 'select',
                          optionsSource: {
                            system: { endpoint: '/api/admin/users', rowsKey: 'users' },
                            valueKey: 'id',
                            labelKey: 'name',
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            }
            const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
            try {
              // WHEN: the config is validated
              const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath])
              const output = `${stdout}\n${stderr}`

              // THEN: it is accepted, with one warning per field naming the key that
              // does not apply to a user column
              expect(exitCode, output).toBe(0)
              const warnings = output.split('\n').filter((line) => /warning/i.test(line))
              const lead = warnings.find((line) => line.includes('lead_engineer'))
              const contact = warnings.find((line) => line.includes('client_contact'))
              expect(lead, output).toBeDefined()
              expect(lead).toContain('options')
              expect(lead).toMatch(/user/)
              expect(contact, output).toBeDefined()
              expect(contact).toContain('optionsSource')
            } finally {
              await cleanupTempConfigFile(configPath)
            }

            // AND (control): the desk without those keys validates with no such warning
            const plainPath = await createTempConfigFile(JSON.stringify(projectDeskApp), 'json')
            try {
              const { stdout, stderr } = await captureCliCommand('validate', [plainPath])
              expect(`${stdout}\n${stderr}`).not.toMatch(/warning.*(lead_engineer|client_contact)/i)
            } finally {
              await cleanupTempConfigFile(plainPath)
            }
          })

          await test.step('APP-TABLES-FIELD-TYPES-USER-039: a form answer naming many people is answered in time with their number, and unknown ones are refused with nothing filed', async () => {
            // GIVEN: the harbour works desk and its public form, nobody signed in
            await startServerWithSchema(crewDeskApp, { freshDatabase: true })
            const answerIn = async (count: number): Promise<number> => {
              const sentAt = performance.now()
              const answered = await request.post('/api/forms/new-job/submissions', {
                data: { title: 'Repaint the lock gates', crew: unknownPeople(count) },
              })
              expect(answered.status(), `${count} people`).toBe(400)
              return performance.now() - sentAt
            }
            await answerIn(1)

            // WHEN: a visitor names 10,000 people the desk does not know, then 40,000,
            // three times each, the quickest of each kept
            const short: number[] = []
            const long: number[] = []
            for (let turn = 0; turn < 3; turn++) {
              short.push(await answerIn(10_000))
              long.push(await answerIn(40_000))
            }

            // THEN: the longer list takes about four times as long as the shorter one
            const ratio = Math.min(...long) / Math.min(...short)
            expect(ratio, `${short.map(Math.round)}, then ${long.map(Math.round)}`).toBeLessThan(8)

            // AND: nothing was filed
            const filed = await executeQuery('SELECT COUNT(*) AS count FROM jobs')
            expect(Number(filed.rows[0]?.['count'])).toBe(0)
          })
        } else {
          await test.step('APP-TABLES-FIELD-TYPES-USER-038: on SQLite, the directory narrows a user field to its candidates and a write outside them is refused, exactly as on PostgreSQL', async () => {
            await expectDirectoryNarrowedToCandidates(desk())
            await expectWriteOutsideCandidatesRefused(desk())
          })
        }
      }
    )
  })

  test(
    'APP-TABLES-FIELD-TYPES-USER-011: a user field defaulting to $currentUser is filled with the signed-in person when a record is created without it, and stays editable',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: pieces whose owner defaults to whoever adds them; Tomás exists,
      // and Nadia is signed in
      await startServerWithSchema(ownedPiecesApp)
      const { user: tomas } = await createAuthenticatedUser({
        email: 'tomas.ruiz@loomwork.example',
        name: 'Tomás Ruiz',
      })
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia.brandt@loomwork.example',
        name: 'Nadia Brandt',
      })

      // WHEN: she adds a piece through the API, naming no owner
      const response = await request.post('/api/tables/pieces/records', {
        data: { fields: { title: 'Benchmarks, explained' } },
      })

      // THEN: the piece is created, and she owns it
      expect(response.status()).toBe(201)
      const created = await response.json()
      expect(created.fields.owner).toBe(nadia.id)

      // WHEN: she adds one through the New piece form
      expect(
        (
          await request.post('/api/forms/new-piece/submissions', {
            data: { title: 'The full conference agenda' },
          })
        ).status()
      ).toBe(201)

      // THEN: she owns that one too
      const listed = (await (await request.get('/api/tables/pieces/records')).json()).records as {
        fields: { title: string; owner: string }
      }[]
      expect(
        listed.find((r) => r.fields.title === 'The full conference agenda')?.fields.owner
      ).toBe(nadia.id)

      // AND (control): an owner she names is kept
      const named = await (
        await request.post('/api/tables/pieces/records', {
          data: { fields: { title: 'Winter retrospective', owner: tomas.id } },
        })
      ).json()
      expect(named.fields.owner).toBe(tomas.id)

      // AND: the owner can be handed on afterwards
      const handed = await request.patch(`/api/tables/pieces/records/${created.id}`, {
        data: { fields: { owner: tomas.id } },
      })
      expect(handed.status()).toBe(200)
      expect((await handed.json()).fields.owner).toBe(tomas.id)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-012: a batch create fills a $currentUser default for every row that leaves it absent, null or empty, and keeps a named owner',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: pieces whose owner defaults to whoever adds them; Tomás exists,
      // and Nadia is signed in
      await startServerWithSchema(ownedPiecesApp)
      const { user: tomas } = await createAuthenticatedUser({
        email: 'tomas.ruiz@loomwork.example',
        name: 'Tomás Ruiz',
      })
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia.brandt@loomwork.example',
        name: 'Nadia Brandt',
      })

      // WHEN: she imports four pieces in one batch — one naming no owner, one
      // an owner of null, one an empty owner, and one naming Tomás
      const response = await request.post('/api/tables/pieces/records/batch', {
        data: {
          records: [
            { fields: { title: 'Launch week recap' } },
            { fields: { title: 'Pricing page rewrite', owner: null } },
            { fields: { title: 'Customer story: Halden', owner: '' } },
            { fields: { title: 'Winter retrospective', owner: tomas.id } },
          ],
          returnRecords: true,
        },
      })

      // THEN: the batch is created
      expect(response.status()).toBe(201)
      const { records } = (await response.json()) as {
        records: { fields: { title: string; owner: string | null } }[]
      }
      const ownerOf = (title: string): string | null | undefined =>
        records.find((r) => r.fields.title === title)?.fields.owner

      // AND: the three rows that named nobody are hers
      expect(ownerOf('Launch week recap')).toBe(nadia.id)
      expect(ownerOf('Pricing page rewrite')).toBe(nadia.id)
      expect(ownerOf('Customer story: Halden')).toBe(nadia.id)

      // AND: the row that named Tomás keeps him
      expect(ownerOf('Winter retrospective')).toBe(tomas.id)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-013: an upsert fills a $currentUser default on the rows it creates and never on the rows it updates',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a piece Tomás already owns, and Nadia signed in
      await startServerWithSchema(importedPiecesApp)
      const { user: tomas } = await createAuthenticatedUser({
        email: 'tomas.ruiz@loomwork.example',
        name: 'Tomás Ruiz',
      })
      const existing = await request.post('/api/tables/pieces/records', {
        data: { fields: { slug: 'winter-retrospective', title: 'Winter retro' } },
      })
      expect((await existing.json()).fields.owner).toBe(tomas.id)
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia.brandt@loomwork.example',
        name: 'Nadia Brandt',
      })

      // WHEN: she re-imports the pieces by slug — the retrospective, retitled,
      // and a piece that does not exist yet — naming no owner
      const response = await request.post('/api/tables/pieces/records/upsert', {
        data: {
          records: [
            { fields: { slug: 'winter-retrospective', title: 'Winter retrospective' } },
            { fields: { slug: 'launch-week-recap', title: 'Launch week recap' } },
          ],
          fieldsToMergeOn: ['slug'],
          returnRecords: true,
        },
      })

      // THEN: one is updated and one created
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        created: number
        updated: number
        records: { fields: { slug: string; title: string; owner: string | null } }[]
      }
      expect(body.created).toBe(1)
      expect(body.updated).toBe(1)
      const bySlug = (slug: string) => body.records.find((r) => r.fields.slug === slug)?.fields

      // AND: the piece she created is hers
      expect(bySlug('launch-week-recap')?.owner).toBe(nadia.id)

      // AND: the piece she updated is retitled and still Tomás's
      expect(bySlug('winter-retrospective')?.title).toBe('Winter retrospective')
      expect(bySlug('winter-retrospective')?.owner).toBe(tomas.id)
    }
  )

  // -------------------------------------------------------------------------
  // 014-022 — several people in one `user` field (`allowMultiple: true`)
  // -------------------------------------------------------------------------

  test(
    'APP-TABLES-FIELD-TYPES-USER-014: a user field with allowMultiple stores the people a record lists, in the order written, each once, through the records API',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: a job desk whose crew field holds several people
      // WHEN: a job is filed with two of them, then re-crewed naming one twice, then cleared
      // THEN: each list reads back as written, each person once, and an empty list names no one
      await expectCrewStoredInWrittenOrder({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-015: a list naming an account that does not exist is refused with 400 naming the field, and nothing of it is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: a job worked by Nadia
      // WHEN: the crew is changed to Inès and an account that does not exist
      // THEN: 400 VALIDATION_ERROR on "crew", and the job keeps Nadia alone
      await expectUnknownAccountRefused({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-016: on the SQLite default engine, a user field with allowMultiple stores and refuses lists exactly as on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: the same desk on SQLite, the engine `sovrium init` produces —
      // each half on a database of its own
      const onSqlite = () => ({
        request,
        startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'sqlite' as const,
      })
      // WHEN: lists are written, replaced and cleared
      // THEN: they read back in order, each person once
      await expectCrewStoredInWrittenOrder(onSqlite())
      // WHEN: a list names an account that does not exist
      // THEN: it is refused, naming the field, and nothing of it is written
      await expectUnknownAccountRefused(onSqlite())
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-017: a records filter contains on a user field holding several people lists the records naming that person among others',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: a job Inès works with two others, one Nadia works alone, one with no crew
      // WHEN: the jobs are filtered on the crew containing Inès, then Nadia
      // THEN: each filter answers exactly the jobs listing that person
      await expectContainsFilterListsHerJobs({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-018: a grid cell, a description-list entry and a record-field show every person of the list by name, in order, never their ids',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      signIn,
    }) => {
      // GIVEN: a job worked by Nadia then Inès
      // WHEN: the jobs grid and the job's page are opened
      // THEN: each shows "Nadia Benali" then "Inès Moreau", and no account id
      await expectEveryNameShown({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-019: a form people picker for a user field with allowMultiple submits every person picked, stored as the list',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      signIn,
    }) => {
      // GIVEN: the New job form
      // WHEN: Nadia and Tomás are picked by name and the form is submitted
      // THEN: the filed job's crew is exactly those two accounts
      await expectPickerSubmitsSeveral({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-020: a record an AI client creates over MCP stores the list of account ids it gives a user field with allowMultiple, in order',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      executeQuery,
      signIn,
    }) => {
      // GIVEN: the desk with its MCP server on, and an operator's API key
      // WHEN: an assistant files a job worked by Tomás and Nadia through the create tool
      // THEN: the job stores both, in order
      await expectMcpWritesSeveral({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
        createApiKey,
        mcpClient,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-021: on PostgreSQL, an upgrade with unchanged config keeps the one account an older install stored in a user field with allowMultiple, as a one-person list',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: the crew column in the shape an older binary left it, holding Nadia
      // WHEN: the same config boots the same database again
      // THEN: the job reads [Nadia], its lead is untouched, and a second person can be added
      await expectOneAccountKeptOnUpgrade({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-022: on SQLite, an upgrade with unchanged config keeps the one account an older install stored in a user field with allowMultiple, as a one-person list',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: the crew column holding Nadia's bare account id, as an older binary stored it
      // WHEN: the same config boots the same database again
      // THEN: the job reads [Nadia], its lead is untouched, and a second person can be added
      await expectOneAccountKeptOnUpgrade({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'sqlite',
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-023: a page list whose filter is contains a person on a user field holding several people lists the records naming that person, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      for (const engine of ['sqlite', 'postgres'] as const) {
        // GIVEN: a "My jobs" page filtering the jobs on the crew containing the reader
        // WHEN: Inès opens it
        // THEN: it lists the job naming her, and no job whose list does not
        await expectPageFilterTestsMembership({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedUser,
          executeQuery,
          signIn,
          engine,
        })
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-024: an automation record filter contains a person on a user field holding several people lists and updates the records naming that person, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      for (const engine of ['sqlite', 'postgres'] as const) {
        // GIVEN: a webhook listing, and one closing, the jobs whose crew names a person
        // WHEN: both are called for Inès
        // THEN: the list holds her job only, and only her job is closed
        await expectAutomationFilterTestsMembership({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedUser,
          executeQuery,
          signIn,
          engine,
        })
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-025: on SQLite, changing a one-person user field that carries a foreign key to allowMultiple keeps its person as a one-person list and drops the key',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: on SQLite, a job whose one-person crew field, keyed to the account table, holds Nadia
      // WHEN: the config makes the crew hold several people and the same database boots again
      // THEN: the job reads [Nadia], takes a second person, and the column carries no key
      await expectKeyedColumnWidenedOnSqlite({
        request,
        startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'sqlite',
      })
    }
  )
})

// ============================================================================
// APP-TABLES-FIELD-TYPES-USER-030 … -038 — who a `user` field may name
//
// `candidates: { roles }` on the field is a business rule: who may hold this job. It binds every
// road a record is written by (records API, a form's submission), the picker offers only those
// people, and a person already held who falls out of the set (her role changed) stays, by name, and
// does not make the record unsaveable. There is no `status` key: an account that cannot act
// (banned, or deactivated by the identity provider, which bans it) is never offered by any picker
// already, which `-030` pins as a control.
//
// The directory learns which field a picker serves from `?table=&field=`. That
// is a narrowing only: it never lists anyone the caller could not already list
// (her scope still applies), and naming a field she may not write, or one that
// is not a person field, is answered 404 like a directory she has no use for.
// ============================================================================

/** The harbour works project desk: Inès runs it, Nadia engineers, Tomás is a client. */
const PROJECT_DESK = {
  ines: {
    email: 'ines.moreau@harbourworks.example',
    password: 'InesDesk123!',
    name: 'Inès Moreau',
  },
  nadia: {
    email: 'nadia.benali@harbourworks.example',
    password: 'NadiaDesk123!',
    name: 'Nadia Benali',
  },
  tomas: {
    email: 'tomas.ruiz@quayside-client.example',
    password: 'TomasDesk123!',
    name: 'Tomás Ruiz',
  },
  yusuf: {
    email: 'yusuf.kaya@harbourworks.example',
    password: 'YusufDesk123!',
    name: 'Yusuf Kaya',
  },
} as const

/**
 * Projects of the harbour works. Everyone signed in may file and edit a
 * project (clients included: they file their own requests), but only an admin
 * or an engineer may lead or review one. `client_contact` is the control: a
 * person field with no candidates, which still takes anyone.
 */
const projectsTable = {
  id: 1,
  name: 'projects',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'lead_engineer',
      type: 'user' as const,
      candidates: { roles: ['admin', 'engineer'] },
    },
    {
      id: 3,
      name: 'reviewers',
      type: 'user' as const,
      allowMultiple: true,
      candidates: { roles: ['admin', 'engineer'] },
    },
    { id: 4, name: 'client_contact', type: 'user' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: 'authenticated' as const,
    update: 'authenticated' as const,
  },
}

const projectDeskApp = {
  name: 'harbourworks-projects',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [
      { name: 'engineer', level: 40 },
      { name: 'client', level: 10 },
    ],
  },
  tables: [projectsTable],
  forms: [
    {
      id: 1,
      name: 'new-project',
      title: 'New project',
      submitTo: { table: 'projects' },
      fields: [
        { kind: 'table-field' as const, column: 'title', required: true },
        { kind: 'table-field' as const, column: 'lead_engineer' },
        { kind: 'table-field' as const, column: 'client_contact' },
      ],
    },
  ],
  pages: [
    {
      name: 'new-project',
      path: '/new-project',
      meta: { lang: 'en-GB', title: 'New project', description: 'File a project' },
      components: [{ type: 'form' as const, formRef: 'new-project' }],
    },
    {
      name: 'project',
      path: '/projects/:id',
      meta: { lang: 'en-GB', title: 'Project', description: 'One project of the harbour works' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'project-form' },
          dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'projects',
            submitLabel: 'Save project',
          },
        },
      ],
    },
  ],
}

/** What every project-desk criterion is handed: its fixtures, and the engine it boots. */
type ProjectDeskFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedUser' | 'executeQuery' | 'signIn'
> & {
  readonly request: APIRequestContext
  readonly engine: DatabaseDialect
}

/** The account ids of the desk, by first name. */
type ProjectDeskIds = {
  readonly ines: string
  readonly nadia: string
  readonly tomas: string
  readonly yusuf: string
}

/** Give an account its stored role, on either engine. */
const setStoredRole = async (
  f: Pick<ProjectDeskFixtures, 'executeQuery' | 'engine'>,
  userId: string,
  role: string
) =>
  f.executeQuery(
    f.engine === 'sqlite'
      ? 'UPDATE auth_user SET role = ? WHERE id = ?'
      : 'UPDATE auth.user SET role = $1 WHERE id = $2',
    [role, userId]
  )

/**
 * Boot the desk on `engine` and sign its people up: Nadia an engineer, Tomás
 * a client, Yusuf an engineer since banned, and Inès, an admin, signed in last.
 */
const bootProjectDesk = async (
  f: ProjectDeskFixtures,
  app: Parameters<ProjectDeskFixtures['startServerWithSchema']>[0] = projectDeskApp
): Promise<ProjectDeskIds> => {
  await f.startServerWithSchema(app, { databaseEngine: f.engine, freshDatabase: true })
  const nadia = await f.createAuthenticatedUser(PROJECT_DESK.nadia)
  const tomas = await f.createAuthenticatedUser(PROJECT_DESK.tomas)
  const yusuf = await f.createAuthenticatedUser(PROJECT_DESK.yusuf)
  const ines = await f.createAuthenticatedUser(PROJECT_DESK.ines)
  await setStoredRole(f, nadia.user.id, 'engineer')
  await setStoredRole(f, tomas.user.id, 'client')
  await setStoredRole(f, yusuf.user.id, 'engineer')
  await setStoredRole(f, ines.user.id, 'admin')
  await f.executeQuery(
    f.engine === 'sqlite'
      ? 'UPDATE auth_user SET banned = 1 WHERE id = ?'
      : 'UPDATE auth.user SET banned = true WHERE id = $1',
    [yusuf.user.id]
  )
  return { ines: ines.user.id, nadia: nadia.user.id, tomas: tomas.user.id, yusuf: yusuf.user.id }
}

/** The names a directory read lists, failing on any status but 200. */
const listedNames = async (request: APIRequestContext, query: string) => {
  const response = await request.get(`/api/users/directory${query}`)
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as { users: ReadonlyArray<Record<string, unknown>> }
  return { names: body.users.map((user) => String(user.name)), entries: body.users }
}

/** File a project through the records API, answering the status and the body. */
const fileProject = async (request: APIRequestContext, fields: Record<string, unknown>) => {
  const response = await request.post('/api/tables/projects/records', { data: { fields } })
  const body = (await response.json()) as Record<string, unknown>
  return { status: response.status(), id: String(body.id), body }
}

/** The stored fields of project `id`, as a single read answers them. */
const readProject = async (request: APIRequestContext, id: string) => {
  const response = await request.get(`/api/tables/projects/records/${id}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

/** The titles of every filed project. */
const projectTitles = async (request: APIRequestContext) => {
  const listed = await request.get('/api/tables/projects/records')
  return ((await listed.json()) as { records: { fields: { title: string } }[] }).records
    .map((record) => record.fields.title)
    .toSorted()
}

/** APP-TABLES-FIELD-TYPES-USER-030 (and the SQLite half of -038) */
const expectDirectoryNarrowedToCandidates = async (f: ProjectDeskFixtures) => {
  // GIVEN: the project desk, Inès (admin) signed in
  await bootProjectDesk(f)

  // WHEN: her picker for the lead engineer reads the directory for that field
  const forLead = await listedNames(f.request, '?table=projects&field=lead_engineer')

  // THEN: it lists the admins and engineers who can act, and nobody else
  expect(forLead.names.toSorted()).toEqual(['Inès Moreau', 'Nadia Benali'])
  expect(forLead.names).not.toContain('Tomás Ruiz')

  // AND: a search by name inside that field reaches no client either
  const searched = await listedNames(f.request, '?table=projects&field=lead_engineer&q=Tom')
  expect(searched.names).toEqual([])

  // AND: the narrowing never tells the reader anyone's role
  for (const entry of forLead.entries) {
    expect(Object.keys(entry)).not.toContain('role')
  }

  // AND (control): the banned engineer is not offered, here or anywhere
  expect(forLead.names).not.toContain('Yusuf Kaya')

  // AND (control): a person field with no candidates still lists every
  // account that can act, the client included
  const forContact = await listedNames(f.request, '?table=projects&field=client_contact')
  expect(forContact.names.toSorted()).toEqual(['Inès Moreau', 'Nadia Benali', 'Tomás Ruiz'])

  // AND (control): the directory read with no field is unchanged
  const unnamed = await listedNames(f.request, '')
  expect(unnamed.names.toSorted()).toEqual(['Inès Moreau', 'Nadia Benali', 'Tomás Ruiz'])
}

/** APP-TABLES-FIELD-TYPES-USER-032 (and the SQLite half of -038) */
const expectWriteOutsideCandidatesRefused = async (f: ProjectDeskFixtures) => {
  // GIVEN: the project desk, Inès (admin) signed in
  const desk = await bootProjectDesk(f)

  // WHEN: she files a project led by Tomás, a client
  const refusedCreate = await fileProject(f.request, {
    title: 'Dredge the inner basin',
    lead_engineer: desk.tomas,
  })

  // THEN: it is refused as invalid, naming the field, and nothing is filed
  expect(refusedCreate.status, JSON.stringify(refusedCreate.body)).toBe(400)
  expect(refusedCreate.body.code).toBe('VALIDATION_ERROR')
  expect(refusedCreate.body.field).toBe('lead_engineer')
  expect(await projectTitles(f.request)).toEqual([])

  // AND (control): the same project led by Nadia, an engineer, is filed, and
  // Tomás is accepted where the field names no candidates
  const filed = await fileProject(f.request, {
    title: 'Dredge the inner basin',
    lead_engineer: desk.nadia,
    client_contact: desk.tomas,
  })
  expect(filed.status, JSON.stringify(filed.body)).toBe(201)

  // WHEN: she then hands the lead to Tomás
  const refusedUpdate = await f.request.patch(`/api/tables/projects/records/${filed.id}`, {
    data: { fields: { lead_engineer: desk.tomas } },
  })

  // THEN: the change is refused, naming the field, and the lead stays Nadia
  expect(refusedUpdate.status()).toBe(400)
  const updateBody = (await refusedUpdate.json()) as { code?: string; field?: string }
  expect(updateBody.code).toBe('VALIDATION_ERROR')
  expect(updateBody.field).toBe('lead_engineer')
  expect((await readProject(f.request, filed.id)).lead_engineer).toBe(desk.nadia)

  // AND: a reviewer list naming one client among engineers is refused whole
  const refusedList = await f.request.patch(`/api/tables/projects/records/${filed.id}`, {
    data: { fields: { reviewers: [desk.nadia, desk.tomas] } },
  })
  expect(refusedList.status()).toBe(400)
  expect(((await refusedList.json()) as { field?: string }).field).toBe('reviewers')
  expect((await readProject(f.request, filed.id)).reviewers ?? []).toEqual([])

  // AND: a banned engineer cannot be named either: she cannot act
  const refusedBanned = await f.request.patch(`/api/tables/projects/records/${filed.id}`, {
    data: { fields: { lead_engineer: desk.yusuf } },
  })
  expect(refusedBanned.status()).toBe(400)
}

// ---------------------------------------------------------------------------
// 026-027 — who may list the other accounts
//
// The directory names every account to whoever reads it, so it answers only
// where the app gives the caller a reason to pick a person: a person field on
// a table she may create or update records in, presence shown to her role, or
// a page that lists the directory. Anywhere else it answers 404, as a route the
// app does not have.
// ---------------------------------------------------------------------------

test.describe('US-TABLES-FIELD-TYPES-USER: the directory answers only where a person can be picked', () => {
  /** A repair desk: members file and reassign jobs, viewers only read them. */
  const repairDeskApp = {
    name: 'repair-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'jobs',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'technician', type: 'user' as const },
        ],
        permissions: {
          read: ['admin' as const, 'member' as const, 'viewer' as const],
          create: ['admin' as const, 'member' as const],
          update: ['admin' as const, 'member' as const],
        },
      },
    ],
  }

  test(
    'APP-TABLES-FIELD-TYPES-USER-026: a signed-in reader who may neither create nor update records in any table holding a person field is answered 404 by the directory',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: a repair desk with a technician field, Karim a member who files
      // jobs, and Sofia a viewer who only reads them
      await startServerWithSchema(repairDeskApp)
      await createAuthenticatedMember({
        email: 'karim.haddad@repairs.example',
        password: 'SecurePass123!',
        name: 'Karim Haddad',
      })
      await createAuthenticatedViewer({
        email: 'sofia.ricci@repairs.example',
        password: 'SecurePass123!',
        name: 'Sofia Ricci',
      })

      // WHEN: Sofia reads the directory
      const asViewer = await request.get('/api/users/directory')

      // THEN: it answers 404 and names nobody
      expect(asViewer.status()).toBe(404)
      expect(await asViewer.text()).not.toContain('Karim Haddad')

      // AND (control): Karim, who may assign a technician, lists the people
      await createAuthenticatedMember({
        email: 'yann.leclerc@repairs.example',
        password: 'SecurePass123!',
        name: 'Yann Leclerc',
      })
      const asMember = await request.get('/api/users/directory?q=Karim')
      expect(asMember.status()).toBe(200)
      const names = (
        (await asMember.json()) as { users: ReadonlyArray<{ name: string }> }
      ).users.map((user) => user.name)
      expect(names).toContain('Karim Haddad')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-027: on an app with no person field, no presence shown and no page listing the directory, the directory answers 404 to every signed-in account, admins included',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a notes app with no person field anywhere, and two accounts
      await startServerWithSchema({
        name: 'field-notes',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [{ id: 1, name: 'body', type: 'long-text' as const }],
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'elise.marchetti@notes.example',
        password: 'SecurePass123!',
        name: 'Élise Marchetti',
      })

      // WHEN: the member reads the directory
      const asMember = await request.get('/api/users/directory')

      // THEN: it answers 404 and names nobody
      expect(asMember.status()).toBe(404)
      expect(await asMember.text()).not.toContain('Marchetti')

      // AND: so does an administrator — no part of the app needs the list
      await createAuthenticatedAdmin({
        email: 'olivier.blanc@notes.example',
        password: 'SecurePass123!',
        name: 'Olivier Blanc',
      })
      const asAdmin = await request.get('/api/users/directory')
      expect(asAdmin.status()).toBe(404)
      expect(await asAdmin.text()).not.toContain('Marchetti')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-028: a reader who may add records to a table but may write none of its user fields is answered 404 by the directory, and a created-by or updated-by stamp gives no reason to pick anyone',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: members file jobs, but only admins may choose the technician;
      // members also file notes stamped with who wrote them
      await startServerWithSchema({
        name: 'repair-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'jobs',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              { id: 2, name: 'technician', type: 'user' as const },
            ],
            permissions: {
              read: ['admin' as const, 'member' as const],
              create: ['admin' as const, 'member' as const],
              update: ['admin' as const],
              fields: [
                { field: 'technician', read: ['admin' as const], write: ['admin' as const] },
              ],
            },
          },
          {
            id: 2,
            name: 'notes',
            fields: [
              { id: 1, name: 'body', type: 'long-text' as const },
              { id: 2, name: 'written_by', type: 'created-by' as const },
              { id: 3, name: 'edited_by', type: 'updated-by' as const },
            ],
            permissions: {
              read: ['admin' as const, 'member' as const],
              create: ['admin' as const, 'member' as const],
              update: ['admin' as const, 'member' as const],
            },
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'olivier.blanc@repairs.example',
        password: 'SecurePass123!',
        name: 'Olivier Blanc',
      })
      await createAuthenticatedMember({
        email: 'karim.haddad@repairs.example',
        password: 'SecurePass123!',
        name: 'Karim Haddad',
      })

      // WHEN: Karim, who may write neither the technician nor a stamp, reads the directory
      const asMember = await request.get('/api/users/directory')

      // THEN: it answers 404 and names nobody
      expect(asMember.status()).toBe(404)
      expect(await asMember.text()).not.toContain('Olivier Blanc')

      // AND (control): an administrator, who may choose the technician, lists the people
      await createAuthenticatedAdmin({
        email: 'yann.leclerc@repairs.example',
        password: 'SecurePass123!',
        name: 'Yann Leclerc',
      })
      const asAdmin = await request.get('/api/users/directory?q=Karim')
      expect(asAdmin.status()).toBe(200)
      const names = (
        (await asAdmin.json()) as { users: ReadonlyArray<{ name: string }> }
      ).users.map((user) => user.name)
      expect(names).toContain('Karim Haddad')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-029: in an app scoped by scopeTables, the directory lists only the accounts sharing a scope record with the reader, while an administrator lists everyone',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a help desk serving two client companies, where any member may
      // file a ticket and assign it to someone
      await startServerWithSchema({
        name: 'help-desk',
        auth: {
          strategies: [{ type: 'emailAndPassword' as const }] as const,
          defaultRole: 'member',
          roles: [{ name: 'staff', level: 30 }],
          scopeTables: ['companies'],
        },
        tables: [
          {
            id: 1,
            name: 'companies',
            primaryKey: { type: 'text' as const, field: 'id' as const },
            fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
            permissions: {
              read: ['admin' as const],
              create: ['admin' as const],
              update: ['admin' as const],
            },
          },
          {
            id: 2,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              { id: 2, name: 'assignee', type: 'user' as const },
            ],
            permissions: {
              read: ['admin' as const, 'member' as const],
              create: ['admin' as const, 'member' as const],
              update: ['admin' as const, 'member' as const],
            },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO companies (id, name) VALUES ('acme', 'Acme Plumbing'), ('beta', 'Beta Roofing')"
      )
      const { user: bob } = await createAuthenticatedMember({
        email: 'bob.durand@beta-roofing.example',
        password: 'SecurePass123!',
        name: 'Bob Durand',
      })
      const { user: carol } = await createAuthenticatedMember({
        email: 'carol.nguyen@acme-plumbing.example',
        password: 'SecurePass123!',
        name: 'Carol Nguyen',
      })
      await createAuthenticatedAdmin({
        email: 'olivier.blanc@help-desk.example',
        password: 'SecurePass123!',
        name: 'Olivier Blanc',
      })
      const { user: alice } = await createAuthenticatedMember({
        email: 'alice.martin@acme-plumbing.example',
        password: 'SecurePass123!',
        name: 'Alice Martin',
      })
      await executeQuery([
        userAccessInsert('postgres', {
          userId: alice.id,
          tableSlug: 'companies',
          recordIds: ['acme'],
          role: 'staff',
        }),
        userAccessInsert('postgres', {
          userId: carol.id,
          tableSlug: 'companies',
          recordIds: ['acme'],
          role: 'staff',
        }),
        userAccessInsert('postgres', {
          userId: bob.id,
          tableSlug: 'companies',
          recordIds: ['beta'],
          role: 'staff',
        }),
      ])

      // WHEN: Alice, of Acme, reads the directory, and searches it for Bob
      const listed = await request.get('/api/users/directory')
      const searched = await request.get('/api/users/directory?q=Bob')

      // THEN: she sees the people of Acme, herself included, and nobody else
      expect(listed.status()).toBe(200)
      const names = ((await listed.json()) as { users: ReadonlyArray<{ name: string }> }).users.map(
        (user) => user.name
      )
      expect(names).toContain('Alice Martin')
      expect(names).toContain('Carol Nguyen')
      expect(names).not.toContain('Bob Durand')
      expect(names).not.toContain('Olivier Blanc')

      // THEN: a search by name does not reach Bob either
      expect(searched.status()).toBe(200)
      expect(await searched.text()).not.toContain('Bob Durand')

      // AND (control): an administrator lists both companies' people
      await signIn({ email: 'olivier.blanc@help-desk.example', password: 'SecurePass123!' })
      const asAdmin = await request.get('/api/users/directory')
      expect(asAdmin.status()).toBe(200)
      const everyone = (
        (await asAdmin.json()) as { users: ReadonlyArray<{ name: string }> }
      ).users.map((user) => user.name)
      expect(everyone).toEqual(
        expect.arrayContaining(['Alice Martin', 'Bob Durand', 'Carol Nguyen'])
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-030: the directory read for a user field with candidates lists only the accounts whose role is a candidate, and tells no one their role',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: a project desk whose lead engineer must be an admin or an engineer
      // WHEN: the lead engineer's picker reads the directory for that field
      // THEN: only the admins and engineers who can act are listed, without
      // their role, while a field with no candidates and an unnamed read list
      // every account that can act
      await expectDirectoryNarrowedToCandidates({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
    }
  )

  test(
    "APP-TABLES-FIELD-TYPES-USER-031: a form's picker for a user field with candidates offers only the accounts whose role is a candidate",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      signIn,
    }) => {
      // GIVEN: the New project form, Inès (admin) signed in
      await bootProjectDesk({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
      await page.goto('/new-project')

      // WHEN: she opens the lead engineer picker
      const lead = page.locator('[data-field-type="user"][data-field-name="lead_engineer"]')
      await lead.getByRole('combobox').click()
      const offered = page.getByRole('listbox')

      // THEN: it offers the engineer and the admin, and neither the client nor
      // the banned engineer
      await expect(offered.getByRole('option', { name: 'Nadia Benali', exact: true })).toBeVisible()
      await expect(offered.getByRole('option', { name: 'Inès Moreau', exact: true })).toBeVisible()
      await expect(offered.getByRole('option', { name: 'Tomás Ruiz', exact: true })).toHaveCount(0)
      await expect(offered.getByRole('option', { name: 'Yusuf Kaya', exact: true })).toHaveCount(0)
      await page.keyboard.press('Escape')

      // AND (control): the client contact picker, with no candidates, offers Tomás
      const contact = page.locator('[data-field-type="user"][data-field-name="client_contact"]')
      await contact.getByRole('combobox').click()
      await expect(
        page.getByRole('listbox').getByRole('option', { name: 'Tomás Ruiz', exact: true })
      ).toBeVisible()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-032: a records API create or update naming an account outside a user field’s candidates is refused with 400, naming the field, and nothing of it is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: a project desk whose lead engineer and reviewers must be admins
      // or engineers
      // WHEN: a project is filed, or changed, naming a client, a list naming a
      // client among engineers, or a banned engineer
      // THEN: each write is refused with 400 naming the field and nothing of it
      // is written, while an engineer, and a client on the field with no
      // candidates, are accepted
      await expectWriteOutsideCandidatesRefused({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-033: a form submission naming an account outside a user field’s candidates is refused with 400 and files nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: the New project form, Inès (admin) signed in
      const desk = await bootProjectDesk({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres',
      })

      // WHEN: a submission of the form names Tomás, a client, as lead engineer,
      // as a client that does not use the picker can send it
      const refused = await request.post('/api/forms/new-project/submissions', {
        data: { title: 'Rebuild the quay wall', lead_engineer: desk.tomas },
      })

      // THEN: it is refused as invalid, and no project is filed
      expect(refused.status(), await refused.text()).toBe(400)
      expect(await projectTitles(request)).toEqual([])

      // AND (control): the same submission led by Nadia, an engineer, is filed
      const accepted = await request.post('/api/forms/new-project/submissions', {
        data: { title: 'Rebuild the quay wall', lead_engineer: desk.nadia },
      })
      expect(accepted.status(), await accepted.text()).toBe(201)
      expect(await projectTitles(request)).toEqual(['Rebuild the quay wall'])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-034: a record naming someone who is no longer a candidate keeps that person, shows her name in its edit form, and saves when the field is left unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      signIn,
    }) => {
      // GIVEN: a project led and reviewed by Nadia while she was an engineer
      const f = {
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres' as const,
      }
      const desk = await bootProjectDesk(f)
      const filed = await fileProject(request, {
        title: 'Survey the slipway',
        lead_engineer: desk.nadia,
        reviewers: [desk.nadia, desk.ines],
      })
      expect(filed.status, JSON.stringify(filed.body)).toBe(201)
      // and a second project she leads, with no reviewers yet, to edit in its form
      const silt = await fileProject(request, {
        title: 'Clear the silt trap',
        lead_engineer: desk.nadia,
      })
      expect(silt.status, JSON.stringify(silt.body)).toBe(201)

      // WHEN: Nadia moves to the client side, so she is no longer a candidate
      await setStoredRole(f, desk.nadia, 'client')

      // THEN: the project still names her, as lead and as reviewer
      const held = await readProject(request, filed.id)
      expect(held.lead_engineer).toBe(desk.nadia)
      expect(held.reviewers).toEqual([desk.nadia, desk.ines])

      // AND: renaming the project leaves her in place
      const renamed = await request.patch(`/api/tables/projects/records/${filed.id}`, {
        data: { fields: { title: 'Survey the north slipway' } },
      })
      expect(renamed.status(), await renamed.text()).toBe(200)

      // AND: a write that sends the field back unchanged is accepted, as an
      // edit form sends every field it shows
      const resent = await request.patch(`/api/tables/projects/records/${filed.id}`, {
        data: {
          fields: {
            title: 'Survey the north slipway',
            lead_engineer: desk.nadia,
            reviewers: [desk.nadia, desk.ines],
          },
        },
      })
      expect(resent.status(), await resent.text()).toBe(200)
      const kept = await readProject(request, filed.id)
      expect(kept.lead_engineer).toBe(desk.nadia)
      expect(kept.reviewers).toEqual([desk.nadia, desk.ines])

      // AND: the second project's edit form shows her name in the lead
      // engineer picker
      await page.goto(`/projects/${silt.id}`)
      await expect(page.getByRole('combobox', { name: 'Lead Engineer' })).toHaveValue(
        'Nadia Benali'
      )

      // AND: saving that form with a new title keeps her as lead
      await page.locator('input[name="title"]').fill('Clear both silt traps')
      await page.getByRole('button', { name: 'Save project' }).click()
      await expect(async () => {
        const saved = await readProject(request, silt.id)
        expect(saved.title).toBe('Clear both silt traps')
        expect(saved.lead_engineer).toBe(desk.nadia)
      }).toPass({ timeout: 10_000 })

      // AND (control): naming her as lead of another project is refused, since
      // she is no longer a candidate
      const refused = await fileProject(request, {
        title: 'Paint the bollards',
        lead_engineer: desk.nadia,
      })
      expect(refused.status).toBe(400)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-035: the directory read for a field the caller may not write, or that is not a user field, is answered 404, and names no one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: a project desk where only admins and engineers may write the
      // lead engineer, while anyone signed in may write the client contact
      const f = {
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'postgres' as const,
      }
      await bootProjectDesk(f, {
        ...projectDeskApp,
        tables: [
          {
            ...projectsTable,
            permissions: {
              ...projectsTable.permissions,
              fields: [
                {
                  field: 'lead_engineer',
                  read: 'authenticated' as const,
                  write: ['admin', 'engineer'],
                },
              ],
            },
          },
        ],
      })

      // WHEN: Tomás, a client, reads the directory for the lead engineer field
      await signIn({ email: PROJECT_DESK.tomas.email, password: PROJECT_DESK.tomas.password })
      const forLead = await request.get('/api/users/directory?table=projects&field=lead_engineer')

      // THEN: he is answered 404, and learns nobody's name, let alone who the
      // engineers are
      expect(forLead.status()).toBe(404)
      const body = await forLead.text()
      expect(body).not.toContain('Nadia Benali')
      expect(body).not.toContain('Inès Moreau')

      // AND: a field that is not a person field, a field the table does not
      // have, and a table the app does not have are answered 404 alike
      for (const query of [
        '?table=projects&field=title',
        '?table=projects&field=harbour_master',
        '?table=berths&field=lead_engineer',
      ]) {
        const answered = await request.get(`/api/users/directory${query}`)
        expect(answered.status(), query).toBe(404)
      }

      // AND (control): the client contact, which he may write, lists people
      const forContact = await request.get(
        '/api/users/directory?table=projects&field=client_contact'
      )
      expect(forContact.status()).toBe(200)
      expect(await forContact.text()).toContain('Tomás Ruiz')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-036: validate refuses user field candidates naming a role the app does not have',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the project desk, its lead engineer limited to a role nobody declared
      const config = {
        ...projectDeskApp,
        tables: [
          {
            ...projectsTable,
            fields: projectsTable.fields.map((field) =>
              field.name === 'lead_engineer'
                ? { ...field, candidates: { roles: ['admin', 'enginer'] } }
                : field
            ),
          },
        ],
      }
      const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
      try {
        // WHEN: the config is validated
        const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath])
        const output = `${stdout}\n${stderr}`

        // THEN: it is refused, naming the field and the unknown role
        expect(exitCode, output).toBe(1)
        expect(output).toContain('lead_engineer')
        expect(output).toContain('enginer')
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // AND (control): the same desk with the role spelled right is valid
      const validPath = await createTempConfigFile(JSON.stringify(projectDeskApp), 'json')
      try {
        const { stdout, stderr, exitCode } = await captureCliCommand('validate', [validPath])
        expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
      } finally {
        await cleanupTempConfigFile(validPath)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-037: validate warns that options and optionsSource do not apply to a page form field bound to a user column, and still accepts the config',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the project edit form, its lead engineer drawn as a select with
      // a fixed list, and its client contact reading its choices from a table
      const config = {
        ...projectDeskApp,
        pages: [
          {
            name: 'project',
            path: '/projects/:id',
            meta: { lang: 'en-GB', title: 'Project', description: 'One project' },
            components: [
              {
                type: 'form',
                dataSource: { table: 'projects', mode: 'single', param: 'id' },
                action: { type: 'crud', operation: 'update', table: 'projects' },
                fields: [
                  { field: 'title' },
                  {
                    field: 'lead_engineer',
                    control: 'select',
                    options: [{ value: 'nadia', label: 'Nadia Benali' }],
                  },
                  {
                    field: 'client_contact',
                    control: 'select',
                    optionsSource: {
                      system: { endpoint: '/api/admin/users', rowsKey: 'users' },
                      valueKey: 'id',
                      labelKey: 'name',
                    },
                  },
                ],
              },
            ],
          },
        ],
      }
      const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
      try {
        // WHEN: the config is validated
        const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath])
        const output = `${stdout}\n${stderr}`

        // THEN: it is accepted, with one warning per field naming the key that
        // does not apply to a user column
        expect(exitCode, output).toBe(0)
        const warnings = output.split('\n').filter((line) => /warning/i.test(line))
        const lead = warnings.find((line) => line.includes('lead_engineer'))
        const contact = warnings.find((line) => line.includes('client_contact'))
        expect(lead, output).toBeDefined()
        expect(lead).toContain('options')
        expect(lead).toMatch(/user/)
        expect(contact, output).toBeDefined()
        expect(contact).toContain('optionsSource')
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // AND (control): the desk without those keys validates with no such warning
      const plainPath = await createTempConfigFile(JSON.stringify(projectDeskApp), 'json')
      try {
        const { stdout, stderr } = await captureCliCommand('validate', [plainPath])
        expect(`${stdout}\n${stderr}`).not.toMatch(/warning.*(lead_engineer|client_contact)/i)
      } finally {
        await cleanupTempConfigFile(plainPath)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-038: on SQLite, the directory narrows a user field to its candidates and a write outside them is refused, exactly as on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signIn }) => {
      // GIVEN: the project desk on the SQLite default engine
      // WHEN: the lead engineer's picker reads the directory, and projects are
      // filed and changed naming a client
      // THEN: the picker lists only admins and engineers, and the writes are
      // refused with 400 naming the field
      const f = {
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        signIn,
        engine: 'sqlite' as const,
      }
      await expectDirectoryNarrowedToCandidates(f)
      await expectWriteOutsideCandidatesRefused(f)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-USER-039: a form answer naming many people is answered in time with their number: four times as many people take about four times as long, never sixteen, and unknown ones are refused with nothing filed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the harbour works desk and its public form, nobody signed in
      await startServerWithSchema(crewDeskApp)
      const answerIn = async (count: number): Promise<number> => {
        const sentAt = performance.now()
        const answered = await request.post('/api/forms/new-job/submissions', {
          data: { title: 'Repaint the lock gates', crew: unknownPeople(count) },
        })
        expect(answered.status(), `${count} people`).toBe(400)
        return performance.now() - sentAt
      }
      await answerIn(1)

      // WHEN: a visitor names 10,000 people the desk does not know, then 40,000,
      // three times each, the quickest of each kept
      const short: number[] = []
      const long: number[] = []
      for (let turn = 0; turn < 3; turn++) {
        short.push(await answerIn(10_000))
        long.push(await answerIn(40_000))
      }

      // THEN: the longer list takes about four times as long as the shorter one
      const ratio = Math.min(...long) / Math.min(...short)
      expect(ratio, `${short.map(Math.round)} ms, then ${long.map(Math.round)} ms`).toBeLessThan(8)

      // AND: nothing was filed
      const filed = await executeQuery('SELECT COUNT(*) AS count FROM jobs')
      expect(Number(filed.rows[0]?.['count'])).toBe(0)
    }
  )
})
