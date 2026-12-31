/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import { eventsOfType, parseChatStream, streamedText } from '@/specs/fixtures/ai-stream-events'
import { latestRunIdOf } from '@/specs/fixtures/automations'
import { McpTestHelper, asApiKey, asBearer } from '@/specs/fixtures/mcp'
import { readXlsx } from '@/specs/fixtures/office'
import { userAccessInsert } from '@/specs/fixtures/user-access-seed'
import { purgeTriggerHeaders, sqlFor } from '@/specs/helpers/account-erasure'
import {
  MISSING_ID,
  attachmentsOf,
  connectClientOf,
  expectAnsweredAsMissing,
  fileTwins,
  openStream,
  readJson,
  readText,
} from '@/specs/helpers/two-organizations'
import {
  ASSISTED,
  customerPortal,
  grantedPortal,
  inspectedPortal,
  workPortal,
} from './_organization-portal'
import {
  expectPageShows,
  fileAgreement,
  fileAt,
  fileProject,
  listOf,
  listed,
  recordsPath,
  removeFrom,
  sendAgreement,
  start,
  storedRecord,
  uploadBrief,
} from './_organization-portal-acts'
import type { ListedRecord } from './_organization-portal-acts'
import type { AppEncoded } from '@/domain/models/app'
import type { AiTestHelper } from '@/specs/fixtures/ai'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { HeldStream } from '@/specs/helpers/two-organizations'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * E2E Tests for the records of several customer organisations in one app
 *
 * User Story: US-TABLES-PERMISSIONS-ORGANIZATION-ISOLATION
 * Source: docs/user-stories/as-developer/tables/permissions/organization-isolation.md
 *
 * Two organisations fill the same tables. Every door onto them is asked by a
 * member of each, by a person of both, by a visitor and by staff: a record of
 * another organisation is a missing record, the same status and body as for an
 * id no record holds, and her own record answers in the same test.
 *
 * `organization-doors.ts` lists the doors, each with the criterion that drives
 * it here.
 *
 * The criteria run on both databases, each on a server of its own.
 */

// ─── What the criteria share ───────────────────────────────────────────────

/** The records whose `field` holds `subject`, the way a list is filtered. */
const holding = (field: string, subject: string): string =>
  `filter=${encodeURIComponent(
    JSON.stringify({ and: [{ field, operator: 'contains', value: subject }] })
  )}`

/** The live records of a table, as the database holds them, of one organisation or of all. */
const storedRecords = async (scene: TenantScene, table: string, key?: 'a' | 'b') =>
  (
    await scene.rows(
      table,
      key === undefined ? {} : { organization_id: scene.organizations[key].id }
    )
  ).filter((row) => row['deleted_at'] == null)

/** A picture of one pixel. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

// ─── One helper per criterion ──────────────────────────────────────────────

/** 001 */
const expectListsHoldHerRecords = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB, admin } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.name', 'Warehouse', { status: 'open' })
  const path = `${recordsPath('projects')}?limit=100`

  for (const query of [holding('name', 'Warehouse'), 'q=Warehouse']) {
    expect(await listed(memberA.request, `${path}&${query}`), query).toEqual(listOf(a.id))
    expect(await listed(memberB.request, `${path}&${query}`), query).toEqual(listOf(b.id))
    expect(await listed(admin.request, `${path}&${query}`), query).toEqual(listOf(a.id, b.id))
  }

  const hers = await readText(memberA.request, path)
  expect(hers).toContain(a.word)
  expect(hers).not.toContain(b.word)
  expect((await listed(memberA.request, `${path}&q=${b.word}`)).total).toBe(0)
}

/** 002 */
const expectForeignRecordMissing = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const { a, b } = await fileTwins(scene, 'projects.name', 'Harbour', { budget: 1200 })
  const rename = { data: { fields: { name: 'Harbour renamed' } } }

  await expectAnsweredAsMissing((id) => request.get(recordsPath('projects', id)), b.id, 'read')
  await expectAnsweredAsMissing(
    (id) => request.patch(recordsPath('projects', id), rename),
    b.id,
    'update'
  )
  await expectAnsweredAsMissing((id) => request.delete(recordsPath('projects', id)), b.id, 'delete')
  expect(await storedRecord(scene, 'projects', b.id)).toMatchObject({ name: b.word })

  expect(await readText(request, recordsPath('projects', a.id))).toContain(a.word)
  expect((await request.patch(recordsPath('projects', a.id), rename)).status()).toBe(200)
  expect((await storedRecord(scene, 'projects', a.id))?.['name']).toBe('Harbour renamed')
  expect((await request.delete(recordsPath('projects', a.id))).status()).toBe(204)
  expect(await storedRecord(scene, 'projects', a.id)).toBeUndefined()
}

/** The portal where two projects of an organisation never share a code. */
const withUniqueCodes = (portal: AppEncoded = customerPortal()): AppEncoded => ({
  ...portal,
  tables: (portal.tables ?? []).map((table) =>
    table.name === 'projects'
      ? {
          ...table,
          fields: table.fields.map((field) =>
            field.name === 'code' ? { ...field, unique: true } : field
          ),
        }
      : table
  ) as AppEncoded['tables'],
})

/** 003 */
const expectCreatedRecordBelongs = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerB } = scene.people
  const { a, b } = scene.organizations
  const key = await scene.underTest.mintKey(ownerB)

  for (const { request, name, organization } of [
    { request: memberA.request, name: 'Station by a member', organization: a },
    { request: key.request, name: 'Station by a key', organization: b },
  ]) {
    expect((await fileProject(request, { name })).status(), name).toBe(201)
    expect(await scene.rows('projects', { name }), name).toMatchObject([
      { organization_id: organization.id },
    ])
  }

  for (const field of ['organization', 'organization_id']) {
    const refused = await fileProject(memberA.request, {
      name: `Station naming ${field}`,
      [field]: b.id,
    })
    expect(refused.status(), `${field}: ${await refused.text()}`).toBe(400)
    expect(await scene.rows('projects', { name: `Station naming ${field}` })).toEqual([])
  }
}

/** 004 */
const expectBulkWritesStayInside = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const { a, b } = await fileTwins(scene, 'projects.name', 'Library', { code: 'LIB-7' })
  const path = recordsPath('projects')

  await expectAnsweredAsMissing(
    (id) =>
      request.patch(`${path}/batch`, { data: { records: [{ id, fields: { status: 'done' } }] } }),
    b.id,
    'batch update',
    200
  )
  await expectAnsweredAsMissing(
    (id) => request.delete(`${path}/batch`, { data: { ids: [id] } }),
    b.id,
    'batch delete'
  )
  expect(await storedRecord(scene, 'projects', b.id)).toMatchObject({ status: null })

  const updated = await request.patch(`${path}/batch`, {
    data: { records: [{ id: a.id, fields: { status: 'done' } }] },
  })
  expect(updated.status(), await updated.text()).toBe(200)
  expect(await storedRecord(scene, 'projects', a.id)).toMatchObject({ status: 'done' })

  // The code both records hold matches hers alone.
  const upserted = await request.post(`${path}/upsert`, {
    data: {
      records: [{ fields: { name: 'Library upserted', code: 'LIB-7' } }],
      fieldsToMergeOn: ['code'],
    },
  })
  expect(await upserted.json()).toMatchObject({ created: 0, updated: 1 })
  const imported = await request.post(`${path}/import`, {
    data: {
      records: [{ fields: { name: 'Library imported', code: 'LIB-7' } }],
      strategy: 'overwrite',
      mergeOn: 'code',
    },
  })
  expect(await imported.json()).toMatchObject({ created: 0, updated: 1 })
  expect((await storedRecord(scene, 'projects', a.id))?.['name']).toBe('Library imported')
  expect((await storedRecord(scene, 'projects', b.id))?.['name']).toBe(b.word)

  // A key value only the other organisation holds is one nobody holds.
  const { b: theirs } = await fileTwins(scene, 'projects.code', 'Shelf', { name: 'Shelves' })
  const taken = await request.post(`${path}/upsert`, {
    data: {
      records: [{ fields: { name: 'Shelves again', code: theirs.word } }],
      fieldsToMergeOn: ['code'],
    },
  })
  expect(await taken.json()).toMatchObject({ created: 1, updated: 0 })
  expect((await storedRecord(scene, 'projects', theirs.id))?.['name']).toBe('Shelves')

  // Each deletes her own; a restore reaches hers only.
  const batch = { data: { ids: [a.id] } }
  expect((await request.delete(`${path}/batch`, batch)).ok()).toBe(true)
  expect((await scene.people.memberB.request.delete(recordsPath('projects', b.id))).status()).toBe(
    204
  )
  await expectAnsweredAsMissing((id) => request.post(`${path}/${id}/restore`), b.id, 'restore')
  await expectAnsweredAsMissing(
    (id) => request.post(`${path}/batch/restore`, { data: { ids: [id] } }),
    b.id,
    'batch restore'
  )
  expect(await storedRecord(scene, 'projects', b.id)).toBeUndefined()
  expect((await request.post(`${path}/${a.id}/restore`)).status()).toBe(200)
  expect(await storedRecord(scene, 'projects', a.id)).toBeDefined()
}

/** 045 */
const expectRefusedRestoreNamesTheField = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  const file = async ({ request }: ScenePerson, name: string, code: string): Promise<string> => {
    const filed = await fileProject(request, { name, code })
    expect(filed.status(), await filed.text()).toBe(201)
    return String(((await filed.json()) as { readonly id: string | number }).id)
  }
  const restore = (id: string) =>
    memberA.request.post(`${recordsPath('projects', id)}/restore`, { data: {} })
  await file(memberB, 'Harbour study', 'QZ-2026')
  const old = await file(memberA, 'Quartzite survey', 'QZ-2026')
  expect((await memberA.request.delete(recordsPath('projects', old))).status()).toBe(204)
  const current = await file(memberA, 'Quartzite survey, second start', 'QZ-2026')

  const refused = await restore(old)
  const answer = await refused.text()
  expect(refused.status(), answer).toBe(409)
  expect((JSON.parse(answer) as { readonly message: string }).message).toMatch(/\bcode\b/)
  expect(answer, 'nor the value').not.toContain('QZ-2026')
  expect((await memberA.request.get(recordsPath('projects', old))).status()).toBe(404)

  // Free in hers, the code is hers again, whoever else uses it in another organisation.
  const moved = await memberA.request.patch(recordsPath('projects', current), {
    data: { fields: { code: 'QZ-2027' } },
  })
  expect(moved.status(), await moved.text()).toBe(200)
  const back = await restore(old)
  expect(back.status(), await back.text()).toBe(200)
}

/** 005 */
const expectFiguresOverHerRecords = async (scene: TenantScene, page: Page): Promise<void> => {
  const { memberA, admin } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.code', 'Bridge', {
    name: 'Bridge works',
    status: 'open',
    budget: 1200,
  })
  await scene.seedRecord(
    'projects',
    { name: 'Bridge lighting', code: a.word, status: 'open', budget: 300 },
    scene.organizations.a
  )
  const figures = async (key?: 'a') => {
    const rows = await storedRecords(scene, 'projects', key)
    const open = rows.filter((row) => row['status'] === 'open')
    const total = (of: typeof rows) => of.reduce((sum, row) => sum + Number(row['budget'] ?? 0), 0)
    return { count: rows.length, sum: total(rows), open: open.length, openSum: total(open) }
  }

  const base = '/api/tables/projects'
  for (const { person, expected } of [
    { person: memberA, expected: await figures('a') },
    { person: admin, expected: await figures() },
  ]) {
    const { request, name } = person
    const { aggregations } = await readJson<{
      readonly aggregations: { readonly count: unknown; readonly sum: unknown }
    }>(request, `${base}/aggregate?aggregate=budget:sum`)
    expect(Number(aggregations.count), `${name}: count`).toBe(expected.count)
    expect(Number(aggregations.sum), `${name}: sum`).toBe(expected.sum)

    const view = await listed(request, `${base}/views/open-projects/records?limit=100`)
    expect(view.total, `${name}: saved view`).toBe(expected.open)
    const grouped = await listed(request, `${base}/views/by-status/records?limit=100`)
    expect(grouped.total, `${name}: grouped view`).toBe(expected.count)

    const { rows } = await readJson<{
      readonly rows: readonly Readonly<Record<string, unknown>>[]
    }>(request, '/api/read-models/budget-by-status')
    const open = rows.find((row) => row['status'] === 'open')
    expect(Number(open?.['project_count']), `${name}: read model count`).toBe(expected.open)
    expect(Number(open?.['budget_total']), `${name}: read model sum`).toBe(expected.openSum)
  }

  // The chart draws one bar per code.
  const chart = page.locator('[data-component-type="chart"]')
  await scene.showPageAs(memberA)
  await page.goto('/projects')
  await expect(chart).toContainText(a.word)
  await expect(chart).not.toContainText(b.word)
  await scene.showPageAs(admin)
  await page.goto('/projects')
  await expect(chart).toContainText(b.word)
}

/** 006 */
const expectLinksStayInside = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const { a, b } = await fileTwins(scene, 'projects.name', 'Museum', { status: 'open' })
  const roads = {
    api: (title: string, project: string) =>
      request.post(recordsPath('tasks'), { data: { fields: { title, project } } }),
    form: (title: string, project: string) =>
      request.post('/api/forms/new-task/submissions', { data: { title, project } }),
    import: (title: string, project: string) =>
      request.post(`${recordsPath('tasks')}/import`, {
        data: { records: [{ fields: { title, project: Number(project) } }], strategy: 'create' },
      }),
  }

  for (const [road, link] of Object.entries(roads)) {
    const refused = `Survey refused by ${road}`
    await expectAnsweredAsMissing((id) => link(refused, id), b.id, road, 400)
    expect(await scene.rows('tasks', { title: refused }), road).toEqual([])

    const kept = `Survey kept by ${road}`
    const answer = await link(kept, a.id)
    expect(answer.ok(), `${road}: ${await answer.text()}`).toBe(true)
    const [task] = await scene.rows('tasks', { title: kept })
    expect(String(task?.['project']), road).toBe(a.id)
  }

  // Written as a text, as a file writes it, the id is told as one no record holds.
  const fromAFile = (project: string) =>
    request.post(`${recordsPath('tasks')}/import`, {
      data: { records: [{ fields: { title: 'Survey from a file', project } }], strategy: 'create' },
    })
  await expectAnsweredAsMissing(fromAFile, b.id, 'a text in a file', 200)
  const landed = await scene.rows('tasks', { title: 'Survey from a file' })
  expect(landed.map((row) => row['project'] ?? 'no project')).toEqual(['no project', 'no project'])

  const offered = await listed(
    request,
    `${recordsPath('projects')}?limit=100&offeredFor=tasks.project&${holding('name', 'Museum')}`
  )
  expect(offered).toEqual(listOf(a.id))
}

/**
 * 007. A table with computed fields keeps its rows in `<name>_base`, behind a
 * view of its own name, so its records are filed there.
 */
const expectLinkedFiguresStayInside = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  const { a, b } = await fileTwins(scene, 'sites_base.name', 'Theatre')
  const visit = async (title: string, site: string, hours: number, key: 'a' | 'b') =>
    String(
      await scene.seedRecord(
        'visits_base',
        { title, site: Number(site), hours },
        scene.organizations[key]
      )
    )
  const own = await visit('Curtains', a.id, 16, 'a')
  await visit('Seats', b.id, 24, 'b')
  // Two links written before the app separated its customers.
  const strayed = await visit('Stage of the first', b.id, 40, 'a')
  await visit('Stage of the second', a.id, 80, 'b')

  const fieldsOf = async (request: APIRequestContext, table: string, id: string) =>
    (await readJson<ListedRecord>(request, recordsPath(table, id))).fields
  for (const { request, site, hours } of [
    { request: memberA.request, site: a, hours: 16 },
    { request: memberB.request, site: b, hours: 24 },
  ]) {
    const fields = await fieldsOf(request, 'sites', site.id)
    expect(Number(fields['visit_count']), site.word).toBe(1)
    expect(Number(fields['hours_total']), site.word).toBe(hours)
  }

  expect(await fieldsOf(memberA.request, 'visits', own)).toMatchObject({
    site_name: a.word,
    caption: `Curtains at ${a.word}`,
  })
  const stray = JSON.stringify(await fieldsOf(memberA.request, 'visits', strayed))
  expect(stray).toContain('Stage of the first')
  expect(stray).not.toContain(b.word)

  // The list shows what the record shows.
  const list = await readText(memberA.request, `${recordsPath('visits')}?limit=100`)
  expect(list).toContain(a.word)
  expect(list).not.toContain(b.word)
}

/** Where one companion of a project is kept. */
const companionPath = (id: string, companion: string) =>
  `${recordsPath('projects', id)}/${companion}`

/** 008 */
const expectRecordCompanionsMissing = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  const { request } = memberA
  const { a, b } = await fileTwins(scene, 'projects.name', 'Lighthouse')
  const written = await memberB.request.post(companionPath(b.id, 'comments'), {
    data: { content: 'Second Organisation wrote this' },
  })
  expect(written.status(), await written.text()).toBe(201)
  const comments = (await scene.rows('system.record_comments')).length

  const doors: Readonly<Record<string, (id: string) => ReturnType<typeof request.get>>> = {
    history: (id) => request.get(companionPath(id, 'history')),
    comments: (id) => request.get(companionPath(id, 'comments')),
    'a comment written': (id) =>
      request.post(companionPath(id, 'comments'), {
        data: { content: 'Noted by the site manager' },
      }),
    'a read mark': (id) => request.post(companionPath(id, 'read')),
    'a sheet operation': (id) =>
      request.post(companionPath(id, 'sheets/plan/operations'), {
        data: {
          version: 0,
          operations: [{ op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 2400 } } }],
        },
      }),
  }
  for (const [door, ask] of Object.entries(doors)) {
    await expectAnsweredAsMissing(ask, b.id, door)
  }
  expect(await scene.rows('system.record_comments')).toHaveLength(comments)
  expect((await storedRecord(scene, 'projects', b.id))?.['plan']).toBeNull()

  for (const [door, ask] of Object.entries(doors)) {
    const answer = await ask(a.id)
    expect(answer.ok(), `${door}, hers: ${await answer.text()}`).toBe(true)
  }

  const watch = async (id: string) => {
    const stream = await openStream(
      scene,
      memberA,
      `/api/realtime/presence?pagePath=${encodeURIComponent(`/projects/${id}`)}`
    )
    stream.close()
    return stream.status
  }
  expect(await watch(b.id), 'presence, theirs').toBe(404)
  expect(await watch(a.id), 'presence, hers').toBe(200)
}

/** What a favourite or a recent item names. */
const projectMark = (id: string) => ({ entityType: 'record', entityId: id, tableName: 'projects' })

/** 009 */
const expectPersonalListsStayInside = async (scene: TenantScene): Promise<void> => {
  const { both, ownerA, ownerB, memberA } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.name', 'Orchard')
  const markers = ['/api/favorites', '/api/recent']

  // The person of both follows a project in each, and is mentioned on each.
  for (const { key, record, owner } of [
    { key: 'b', record: b, owner: ownerB },
    { key: 'a', record: a, owner: ownerA },
  ] as const) {
    await scene.workIn(both, scene.organizations[key])
    for (const path of markers) {
      const kept = await both.request.post(path, { data: projectMark(record.id) })
      expect(kept.status(), `${path}: ${await kept.text()}`).toBe(201)
    }
    const said = await owner.request.post(`${recordsPath('projects', record.id)}/comments`, {
      data: { content: `@[${both.userId}] about ${record.word}`, mentions: [both.userId] },
    })
    expect(said.status(), await said.text()).toBe(201)
  }

  for (const path of [...markers, '/api/notifications']) {
    await expect
      .poll(async () => JSON.stringify(await readJson(both.request, path)), { message: path })
      .toMatch(path === '/api/notifications' ? a.word : new RegExp(`"entityId":"${a.id}"`))
    const hers = await readText(both.request, path)
    expect(hers, path).not.toContain(b.word)
    expect(hers, path).not.toContain(`"entityId":"${b.id}"`)
  }
  for (const { owner, record } of [
    { owner: ownerA, record: a },
    { owner: ownerB, record: b },
  ]) {
    expect((await owner.request.delete(recordsPath('projects', record.id))).status()).toBe(204)
  }
  const trash = await readText(memberA.request, '/api/tables/projects/trash?limit=100')
  expect(trash).toContain(a.word)
  expect(trash).not.toContain(b.word)

  const { activities } = await readJson<{
    readonly activities: readonly { readonly recordId: string }[]
  }>(memberA.request, '/api/activity?tableName=projects')
  const touched = activities.map(({ recordId }) => String(recordId))
  expect(touched).toContain(a.id)
  expect(touched).not.toContain(b.id)
}

/** 010. The CSV is downloaded; the workbook is the one a list is emailed as. */
const expectExportsHoldHerRecords = async (scene: TenantScene): Promise<void> => {
  const { memberA, admin } = scene.people
  const { a, b } = await fileTwins(scene, 'meetings.title', 'Kickoff')
  const exported = {
    csv: ({ request }: ScenePerson) => readText(request, '/api/tables/meetings/export'),
    xlsx: async ({ request, name }: ScenePerson) => {
      const to = scene.address(`${name.replaceAll(' ', '-')}-workbook`)
      const sent = await request.post('/api/tables/meetings/export/email', {
        data: { to: [to], format: 'xlsx' },
      })
      expect(sent.status(), await sent.text()).toBe(200)
      const [workbook] = await attachmentsOf(await scene.waitForMail(to))
      return JSON.stringify(readXlsx(workbook!))
    },
  }
  for (const [format, read] of Object.entries(exported)) {
    const hers = await read(memberA)
    expect(hers, format).toContain(a.word)
    expect(hers, format).not.toContain(b.word)
    const all = await read(admin)
    expect(all, format).toContain(a.word)
    expect(all, format).toContain(b.word)
  }
}

/** 011 */
const expectFilesStayInside = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.name', 'Pavilion')
  const attach = async (request: APIRequestContext, id: string, name: string) => {
    const uploaded = await request.post('/api/buckets/briefs/files', {
      multipart: { file: { name, mimeType: 'image/png', buffer: PIXEL } },
    })
    expect(uploaded.status(), await uploaded.text()).toBeLessThan(300)
    const { key } = (await uploaded.json()) as { readonly key: string }
    const kept = await request.patch(recordsPath('projects', id), {
      data: { fields: { brief: key } },
    })
    expect(kept.status(), await kept.text()).toBe(200)
    return key
  }
  const hers = await attach(memberA.request, a.id, 'pavilion-first.png')
  const theirs = await attach(memberB.request, b.id, 'pavilion-second.png')

  const { request } = memberA
  const doors: Readonly<Record<string, (key: string) => ReturnType<typeof request.get>>> = {
    file: (key) => request.get(fileAt(key)),
    'its smaller copy': (key) => request.get(`${fileAt(key)}?width=64`),
    'a signed address': (key) =>
      request.post('/api/buckets/briefs/sign', { data: { path: key, operation: 'download' } }),
  }
  for (const [door, ask] of Object.entries(doors)) {
    // The first organisation's file fills whatever keeps a smaller copy.
    expect((await ask(hers)).status(), `${door}, hers`).toBe(200)
    const missing = await ask('0000-no-such-brief.png')
    expect(missing.status(), `${door}, a file nobody holds`).toBe(404)
    const other = await ask(theirs)
    expect(
      { status: other.status(), body: await other.text() },
      `${door}, the other organisation's`
    ).toEqual({ status: 404, body: await missing.text() })
  }
  const list = await readText(request, '/api/buckets/briefs/files')
  expect(list).toContain(hers)
  expect(list).not.toContain(theirs)
}

/** 012 */
const expectSearchStaysInside = async (scene: TenantScene): Promise<void> => {
  const { memberA, admin } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.name', 'Observatory')
  const roads = {
    'command search': (word: string) => `/api/command-search?q=${word}`,
    'record search': (word: string) => `/api/search/records?q=${word}&tables=projects`,
  }
  // What was found: one road answers a list, the other also repeats the words
  // typed beside its groups.
  const found = async ({ request }: ScenePerson, path: string): Promise<string> => {
    const answer = await readJson<{ readonly groups?: unknown }>(request, path)
    return JSON.stringify(Array.isArray(answer) ? answer : answer.groups)
  }
  for (const [road, path] of Object.entries(roads)) {
    // A whole word, then its first letters, the way suggestions are asked for.
    for (const typed of [b.word, b.word.slice(0, 10)]) {
      expect(await found(memberA, path(typed)), `${road}: ${typed}`).not.toContain(b.word)
      expect(await found(admin, path(typed)), `${road}: ${typed}`).toContain(b.word)
    }
    expect(await found(memberA, path(a.word)), road).toContain(a.word)
  }
}

/** Wait until a live connection has carried a text. */
const expectCarried = (stream: HeldStream, words: string, label: string): Promise<void> =>
  expect.poll(() => stream.carried(), { message: label, timeout: 15_000 }).toContain(words)

/** 013 */
const expectLiveUpdatesStayInside = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, ownerB, admin } = scene.people
  const { b } = await fileTwins(scene, 'projects.name', 'Marina')
  const watchers = await Promise.all(
    [memberA, ownerB, admin].map((person) =>
      openStream(scene, person, '/api/tables/projects/subscribe/sse')
    )
  )
  const [hers, theirs, staff] = watchers as [HeldStream, HeldStream, HeldStream]
  try {
    for (const stream of watchers) await expectCarried(stream, 'subscribed', 'subscription')

    // One person of the first organisation creates, changes and deletes a project.
    const created = await ownerA.request.post(recordsPath('projects'), {
      data: { fields: { name: 'QuartziteSlipway' } },
    })
    expect(created.status(), await created.text()).toBe(201)
    const { id } = (await created.json()) as { readonly id: string }
    const changed = await ownerA.request.patch(recordsPath('projects', id), {
      data: { fields: { name: 'QuartziteSlipway II' } },
    })
    expect(changed.status()).toBe(200)
    expect((await ownerA.request.delete(recordsPath('projects', id))).status()).toBe(204)
    for (const [name, stream] of Object.entries({ hers, staff })) {
      for (const event of ['insert', 'update', 'delete']) {
        await expectCarried(stream, `"event":"${event}"`, `${name}: ${event}`)
      }
    }

    // Then one of the second renames hers: the first message her pages receive.
    const own = await ownerB.request.patch(recordsPath('projects', b.id), {
      data: { fields: { name: `${b.word} II` } },
    })
    expect(own.status(), await own.text()).toBe(200)
    await expectCarried(theirs, '"event":"update"', "the second organisation's own change")
    const messages = theirs.carried().match(/"type":"(change|resync)"/g) ?? []
    expect(messages, theirs.carried()).toHaveLength(1)
    expect(theirs.carried()).not.toContain('Slipway')
  } finally {
    for (const stream of watchers) stream.close()
  }
}

/** 014 */
const expectPagesStayInside = async (scene: TenantScene, page: Page): Promise<void> => {
  const { memberA, ownerB, both } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.name', 'Lighthouse', { status: 'open' })

  // The record page of the other organisation is the page of a record nobody holds.
  const detail = (id: string) => memberA.request.get(`/projects/${id}`)
  expect((await detail(b.id)).status(), 'record page, theirs').toBe(404)
  expect((await detail(MISSING_ID)).status(), 'record page, no record').toBe(404)
  expect(await readText(memberA.request, `/projects/${a.id}`)).toContain(a.word)

  // A form offers her own projects to choose from.
  const form = await readText(memberA.request, '/forms/new-task')
  expect(form).toContain(a.word)
  expect(form).not.toContain(b.word)

  // The same address, opened in turn by both and by one person changing sides.
  for (const round of ['first', 'second']) {
    for (const [person, own, other, key] of [
      [ownerB, b, a, 'b'],
      [memberA, a, b, 'a'],
      [both, a, b, 'a'],
      [both, b, a, 'b'],
    ] as const) {
      if (person === both) await scene.workIn(both, scene.organizations[key])
      await expectPageShows(
        { scene, page },
        { person, path: '/projects' },
        { shown: [own.word], absent: [other.word] }
      )
      const answered = await readText(person.request, `${recordsPath('projects')}?limit=100`)
      expect(answered, `${round} list, ${person.name} in ${key}`).toContain(own.word)
      expect(answered, `${round} list, ${person.name} in ${key}`).not.toContain(other.word)
    }
  }
}

/** The text of a tool's answer, an error included. */
const toolText = async (client: McpTestHelper, tool: string, args: Record<string, unknown>) =>
  JSON.stringify(await client.callToolRaw(tool, args))

/** 015 */
const expectToolsStayInside = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA, ownerA, both } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.name', 'Granary', { status: 'open' })
  const { key } = await scene.underTest.mintKey(ownerA)
  const callers = {
    key: asApiKey(key),
    'connected client': asBearer(await connectClientOf(scene, ownerA)),
  }
  for (const [caller, credential] of Object.entries(callers)) {
    const client = new McpTestHelper(scene.visitor)
    await client.connect('http', credential)
    const { tools } = await client.listTools()
    const tool = (act: string): string =>
      tools.find(({ name }) => name.endsWith(`_projects_${act}`))?.name ?? `no ${act} tool`

    const list = await toolText(client, tool('list'), { limit: 100 })
    expect(list, `${caller}: list`).toContain(a.word)
    expect(list, `${caller}: list`).not.toContain(b.word)
    const read = await toolText(client, tool('read'), { id: Number(b.id) })
    expect(read, `${caller}: read`).not.toContain(b.word)
    await toolText(client, tool('update'), { id: Number(b.id), code: 'TAKEN' })
    expect((await storedRecord(scene, 'projects', b.id))?.['code'], caller).not.toBe('TAKEN')
    await toolText(client, tool('update'), { id: Number(a.id), code: `BY-${caller.length}` })
    expect((await storedRecord(scene, 'projects', a.id))?.['code'], caller).toBe(
      `BY-${caller.length}`
    )
  }

  // The app's own assistant reads as the person who asks it.
  await ai.seedToolCallResponse('sum the projects up', [
    { name: 'query_projects', arguments: { select: ['name'] } },
    { name: 'count_projects', arguments: {} },
  ])
  const asked = await memberA.request.post('/api/ai/chat', {
    data: { message: 'Please sum the projects up', agent: 'assistant', sessionId: 'granary' },
  })
  expect(asked.status(), await asked.text()).toBe(200)
  const found = (await ai.getChatRequests())
    .flatMap(({ messages }) => messages ?? [])
    .flatMap(({ role, content }) => (role === 'tool' ? [String(content ?? '')] : []))
    .join(' | ')
  expect(found, 'assistant: list').toContain(a.word)
  expect(found, 'assistant: list').not.toContain(b.word)
  // Every project of hers, and none of the other's, which has some too.
  const [hers, theirs] = [
    await storedRecords(scene, 'projects', 'a'),
    await storedRecords(scene, 'projects', 'b'),
  ]
  expect(theirs.length).toBeGreaterThan(0)
  expect(found, 'assistant: count').toMatch(new RegExp(`"count"\\s*:\\s*${hers.length}\\b`))

  // What it learns of a person in one organisation stays in that one.
  await ai.seedResponse('Remember the crane', 'Stored: the crane arrives on Tuesday')
  const recalled = async () => {
    const answer = await both.request.post('/api/ai/agents/assistant/recall', {
      data: { query: 'crane' },
    })
    expect(answer.status(), await answer.text()).toBe(200)
    return answer.text()
  }
  await scene.workIn(both, scene.organizations.a)
  const told = await both.request.post('/api/ai/agents/assistant/chat', {
    data: { message: 'Remember the crane: it arrives on Tuesday.' },
  })
  expect(told.status(), await told.text()).toBe(200)
  await expect.poll(recalled, { message: 'recalled where it was told' }).toContain('Tuesday')
  await scene.workIn(both, scene.organizations.b)
  expect(await recalled(), 'recalled in the other organisation').not.toContain('Tuesday')
}

/** Ask for a link to a stored file. */
const linkToFile = ({ request }: ScenePerson, path: string) =>
  request.post('/api/buckets/briefs/sign', { data: { path, operation: 'download' } })

/** 016 */
const expectSharedOutwardsStaysInside = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, ownerB, both } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.name', 'Aqueduct')
  const meetings = await fileTwins(scene, 'meetings.title', 'Survey', {
    starts_at: new Date(Date.now() + 86_400_000).toISOString(),
  })
  const share = (id: string, email: string) =>
    ownerA.request.post(`${recordsPath('projects', id)}/shares`, {
      data: { email, level: 'view', notify: false },
    })

  // A record share: of her own record, never of the other organisation's.
  await expectAnsweredAsMissing((id) => share(id, memberA.email), b.id, 'a share made')
  expect((await share(a.id, both.email)).ok()).toBe(true)
  const received = () => readText(both.request, '/api/shares')
  await scene.workIn(both, scene.organizations.a)
  expect(await received(), 'shared with her, working there').toContain(`"${a.id}"`)
  await scene.workIn(both, scene.organizations.b)
  expect(await received(), 'shared with her, working elsewhere').not.toContain(`"${a.id}"`)

  // A calendar feed answers whoever holds its address, with its organisation's dates.
  const feedOf = async ({ request }: ScenePerson) => {
    const made = await request.post('/api/tables/meetings/calendar-feed/token')
    expect(made.status(), await made.text()).toBe(201)
    const { url } = (await made.json()) as { readonly url: string }
    return readText(scene.visitor, new URL(url, scene.server.url).pathname)
  }
  const feed = await feedOf(memberA)
  expect(feed).toContain(meetings.a.word)
  expect(feed).not.toContain(meetings.b.word)

  // A link to a file, opened with no account.
  const uploaded = await ownerB.request.post('/api/buckets/briefs/files', {
    multipart: { file: { name: 'aqueduct.png', mimeType: 'image/png', buffer: PIXEL } },
  })
  const { key } = (await uploaded.json()) as { readonly key: string }
  const made = await linkToFile(ownerB, key)
  expect(made.status(), await made.text()).toBe(200)
  const { signedUrl } = (await made.json()) as { readonly signedUrl: string }
  const { pathname, search } = new URL(signedUrl, scene.server.url)
  expect((await scene.visitor.get(`${pathname}${search}`)).status()).toBe(200)
  expect((await linkToFile(memberA, key)).status(), "a link to the other's file").toBe(404)
}

/** 017 */
const expectDecisionsStayInside = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, ownerB, admin } = scene.people

  // An approval, asked of the members by one of the first organisation.
  const asked = await start(memberA, 'ask-approval', { name: 'QuartziteCulvert' })
  expect(asked.status(), await asked.text()).toBeLessThan(300)
  interface Pending {
    readonly approvals: readonly { readonly runId: string; readonly approvalId: string }[]
  }
  const path = '/api/automations/approvals?status=pending'
  await expect
    .poll(() => readText(ownerA.request, path), { message: 'her own list' })
    .toContain('QuartziteCulvert')
  expect(await readText(ownerB.request, path)).not.toContain('QuartziteCulvert')
  const [approval] = (await readJson<Pending>(ownerA.request, path)).approvals
  const approve = ({ request }: ScenePerson) =>
    request.post(
      `/api/automations/runs/${approval!.runId}/approvals/${approval!.approvalId}/approve`,
      { data: {} }
    )
  expect((await approve(ownerB)).status(), 'approved from the other organisation').toBe(404)
  expect((await approve(ownerA)).status(), 'approved by a colleague').toBe(200)

  // An agreement sent to be signed, by the person of its organisation only.
  const warranty = await fileAgreement(scene, ownerA, 'QuartziteWarranty')
  await start(ownerB, 'send-agreement', { agreement: warranty })
  expect(await scene.rows('system.signature_requests'), 'sent by a stranger').toEqual([])
  const requestId = await sendAgreement(scene, ownerA, 'QuartziteMaintenance')
  const signing = ({ request }: ScenePerson) => request.get(`/api/signatures/requests/${requestId}`)
  expect((await signing(ownerA)).status(), 'her request').toBe(200)
  expect((await signing(ownerB)).status(), "the other's request").toBe(404)

  // What was answered to a form.
  for (const [person, title] of [
    [memberA, 'Quartzite handrail'],
    [ownerB, 'Feldspar handrail'],
  ] as const) {
    const answered = await person.request.post('/api/forms/new-task/submissions', {
      data: { title },
    })
    expect(answered.status(), await answered.text()).toBe(201)
  }
  const results = await readText(memberA.request, '/forms/new-task/results')
  expect(results).toContain('Quartzite handrail')
  expect(results).not.toContain('Feldspar handrail')
  expect(await scene.rows('system.form_submissions')).toHaveLength(2)
  expect(await readText(admin.request, '/api/automations/runs?limit=50')).toContain('ask-approval')
}

/** Make a waiting run due, then run the sweep that takes it up again. */
const takeUpAgain = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<void> => {
  const { sys, pastErasure: yesterday } = sqlFor(scene.dialect)
  await executeQuery(
    `UPDATE ${sys('automation_runs')} SET resume_at = ${yesterday} WHERE id = '${runId}'`
  )
  const swept = await scene.visitor.post('/api/internal/automations/resume-delayed-runs', {
    headers: purgeTriggerHeaders,
  })
  expect(swept.status(), await swept.text()).toBe(200)
}

/** 018 */
const expectRunsKeepTheirOrganization = async (
  scene: TenantScene,
  { executeQuery, mockServer }: Pick<ServerFixtures, 'executeQuery' | 'mockServer'>
): Promise<void> => {
  const { memberA, memberB, ownerB } = scene.people
  const { a, b } = scene.organizations

  // The message sent out for a new record says whose record it is.
  const created = await memberA.request.post(recordsPath('projects'), {
    data: { fields: { name: 'QuartziteBeacon' } },
  })
  expect(created.status()).toBe(201)
  const message = await mockServer.waitForApiRequest((sent) =>
    JSON.stringify(sent).includes('QuartziteBeacon')
  )
  expect(JSON.stringify(message)).toContain(`"organization":"${a.id}"`)

  // A follow-up fails once, waits a day, and is finished by another automation.
  const { request: withKey } = await scene.underTest.mintKey(ownerB)
  const starts = {
    QuartziteFollowUp: () => start(memberA, 'follow-up', { title: 'QuartziteFollowUp' }),
    FeldsparFollowUp: () =>
      withKey.post('/api/automations/follow-up/webhook', { data: { title: 'FeldsparFollowUp' } }),
  }
  for (const [title, begin] of Object.entries(starts)) {
    const begun = await begin()
    expect(begun.status(), `${title}: ${await begun.text()}`).toBeLessThan(300)
  }
  const waiting = () => scene.rows('system.automation_runs', { status: 'waiting-delay' })
  await expect.poll(async () => (await waiting()).length, { timeout: 20_000 }).toBe(2)
  for (const run of await waiting()) await takeUpAgain(scene, executeQuery, String(run['id']))
  const followUps = async () =>
    (await scene.rows('tasks')).filter(({ title }) => String(title).endsWith('FollowUp'))
  await expect.poll(async () => (await followUps()).length, { timeout: 20_000 }).toBe(2)
  const filed = await followUps()
  const ownerOf = (title: string) =>
    filed.find((row) => row['title'] === title)?.['organization_id']
  expect(ownerOf('QuartziteFollowUp'), 'started by a person').toBe(a.id)
  expect(ownerOf('FeldsparFollowUp'), 'started by a key').toBe(b.id)
  const path = `${recordsPath('tasks')}?limit=100`
  expect(await readText(memberA.request, path)).not.toContain('FeldsparFollowUp')
  expect(await readText(memberB.request, path)).toContain('FeldsparFollowUp')
}

/** Register the same order, under a title of its own. */
const register = (person: ScenePerson, title: string) =>
  start(person, 'register-order', { reference: 'ORD-2026-118', title })

/** 019 */
const expectKeptValuesStayApart = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  const keep = async (person: ScenePerson, note: string) => {
    const answer = await start(person, 'keep-note', { note })
    expect(answer.status(), await answer.text()).toBe(200)
    return answer.text()
  }
  await keep(memberA, 'Quartzite first note')
  expect(await keep(memberB, 'Feldspar first note'), 'read by the other').not.toContain('Quartzite')
  expect(await keep(memberA, 'Quartzite second note'), 'read by hers').toContain(
    'Quartzite first note'
  )

  for (const [person, item] of [
    [memberA, 'Quartzite item'],
    [memberB, 'Feldspar item'],
    [memberA, 'Quartzite other item'],
  ] as const) {
    const gathered = await start(person, 'gather', { item })
    expect(gathered.status(), await gathered.text()).toBeLessThan(300)
  }
  const items = await scene.rows('system.automation_digest_items')
  const bucketsOf = (word: string) =>
    new Set(
      items
        .filter((row) => JSON.stringify(row).includes(word))
        .map((row) => String(row['bucket_id']))
    )
  expect(items).toHaveLength(3)
  expect(bucketsOf('Quartzite').size, 'the items of one organisation').toBe(1)
  expect([...bucketsOf('Feldspar')]).not.toEqual([...bucketsOf('Quartzite')])

  await register(memberA, 'Quartzite order')
  await register(memberB, 'Feldspar order')
  await register(memberA, 'Quartzite order sent twice')
  const titles = () =>
    scene.rows('tasks').then((rows) =>
      rows
        .map((row) => String(row['title']))
        .filter((title) => title.includes(' order'))
        .sort()
    )
  await expect
    .poll(titles, { message: 'one order in each', timeout: 15_000 })
    .toEqual(['Feldspar order', 'Quartzite order'])
}

/** 020 */
const expectGrantsStayInside = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { memberA, admin } = scene.people
  const projects = await fileTwins(scene, 'projects.name', 'Basilica')
  const meetings = await fileTwins(scene, 'meetings.title', 'Budget')
  const tenders = await fileTwins(scene, 'tenders.title', 'Parapet', { stage: 'published' })
  const drafts = await fileTwins(scene, 'tenders.title', 'Draft', { stage: 'draft' })

  // One grant naming a project of each, and one group reading the meetings.
  await executeQuery(
    userAccessInsert(scene.dialect, {
      userId: memberA.userId,
      tableSlug: 'projects',
      recordIds: [projects.a.id, projects.b.id],
      role: 'reviewer',
    })
  )
  const joined = await admin.request.put(`/api/admin/users/${memberA.userId}/groups`, {
    data: { groups: ['finance'] },
  })
  expect(joined.status(), await joined.text()).toBe(200)

  for (const [road, table, twins] of [
    ['a grant', 'projects', projects],
    ['a group', 'meetings', meetings],
    ['a row rule', 'tenders', tenders],
  ] as const) {
    const list = await readText(memberA.request, `${recordsPath(table)}?limit=100`)
    expect(list, `${road}, hers`).toContain(twins.a.word)
    expect(list, `${road}, the other's`).not.toContain(twins.b.word)
    const one = (id: string) => memberA.request.get(recordsPath(table, id))
    expect((await one(twins.a.id)).status(), `${road}, her record`).toBe(200)
    expect((await one(twins.b.id)).status(), `${road}, the other's record`).toBe(404)
  }
  // Inside her organisation the rule still narrows.
  expect((await memberA.request.get(recordsPath('tenders', drafts.a.id))).status()).toBe(404)
}

/** 029 */
const expectCodeComputesOnly = async (scene: TenantScene): Promise<void> => {
  const { memberA } = scene.people
  const priced = await start(memberA, 'price-project', { name: 'QuartziteColonnade' })
  expect(priced.status(), await priced.text()).toBe(200)
  expect(await priced.json()).toMatchObject({ held: 'undefined' })
  const [task] = await scene.rows('tasks', { title: 'QuartziteColonnade priced' })
  expect(task?.['organization_id']).toBe(scene.organizations.a.id)
}

// ─── The doors onto a record ───────────────────────────────────────────────

eachDialect('US-TABLES-PERMISSIONS-ORGANIZATION-ISOLATION: Records', (dialect) => {
  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-001: lists, searches, filters and totals hold the records of her organisation only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: two organisations each following a warehouse project
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'admin'],
      })
      // WHEN: a member of each and a staff member list, search and filter the projects
      // THEN: each member gets her organisation's one, with a total of one, and staff get both
      await expectListsHoldHerRecords(scene)
    }
  )

  test(
    "APP-TABLES-ORGANIZATION-ISOLATION-002: the other organisation's record is missing to a read, an update and a delete",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: two organisations each following a harbour project
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA'],
      })
      // WHEN: a member of the first reads, renames and deletes the second's project, then her own
      // THEN: the second's answers as an id no record holds and is unchanged; hers is renamed and deleted
      await expectForeignRecordMissing(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-003: a created record belongs to the organisation its author works in',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a member of the first organisation, and a key of the second one's owner
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerB'],
      })
      // WHEN: each creates a project, then the member names an organisation in hers
      // THEN: each project belongs to its author's organisation, and naming one is refused with 400
      await expectCreatedRecordBelongs(scene)
    }
  )

  test(
    "APP-TABLES-ORGANIZATION-ISOLATION-004: batches, upserts, restores and imports leave the other organisation's records untouched",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: two organisations each following a library project under the same code
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a member of the first writes both in bulk, by id and by code
      // THEN: hers change, the second's answers as a missing record and stays as it was
      await expectBulkWritesStayInside(scene)
    }
  )

  test(
    "APP-TABLES-ORGANIZATION-ISOLATION-005: counts, sums, views, charts and read models compute on her organisation's records",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: two bridge projects in the first organisation, one in the second
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'admin'],
      })
      // WHEN: a member of the first and a staff member read every figure over the projects
      // THEN: hers count and add up two projects, staff's all three
      await expectFiguresOverHerRecords(scene, page)
    }
  )

  test(
    "APP-TABLES-ORGANIZATION-ISOLATION-006: a link to the other organisation's record is refused and never proposed",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: two organisations each following a museum project
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA'],
      })
      // WHEN: a member of the first links a task to each, by the API, a form and an import
      // THEN: the second's is refused as a missing record, hers is linked, and the picker offers hers only
      await expectLinksStayInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-007: lookups, rollups, formulas and counts never include the other organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: site visits of each organisation, and two whose stored link points at the other one's site
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a member of each reads the figures of her site and of her visits
      // THEN: they cover her organisation's visits only, and the stored link brings nothing in
      await expectLinkedFiguresStayInside(scene)
    }
  )

  test(
    "APP-TABLES-ORGANIZATION-ISOLATION-008: what surrounds the other organisation's record is missing",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: two organisations each following a lighthouse project, the second's with a comment
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a member of the first asks for the history, comments, read mark, sheet and presence of each
      // THEN: the second's answer as missing and nothing is written there; hers answer
      await expectRecordCompanionsMissing(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-009: the trash, the activity and the personal lists hold nothing of the other organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person of both organisations following a project and mentioned in each
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['both', 'ownerA', 'ownerB', 'memberA'],
      })
      // WHEN: she works in the first and reads her lists, and a member reads the trash and the activity
      // THEN: each holds the first organisation's project and nothing of the second's
      await expectPersonalListsStayInside(scene)
    }
  )

  test(
    "APP-TABLES-ORGANIZATION-ISOLATION-010: CSV and XLSX exports hold her organisation's records only",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a kickoff meeting in each organisation
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'admin'],
      })
      // WHEN: a member of the first and a staff member export the meetings
      // THEN: her files hold hers only, staff's hold both
      await expectExportsHoldHerRecords(scene)
    }
  )

  test(
    "APP-TABLES-ORGANIZATION-ISOLATION-011: the other organisation's file is missing, its signed address and its smaller copy too",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a brief attached to a project of each organisation
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a member of the first asks for each file by every road
      // THEN: the second's answers as a file nobody holds, and hers downloads
      await expectFilesStayInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-012: searches and their suggestions return nothing of the other organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an observatory project in each organisation, each under a word of its own
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'admin'],
      })
      // WHEN: a member of the first and a staff member search the second's word, whole and half typed
      // THEN: she finds nothing of it and finds her own; staff find it
      await expectSearchStaysInside(scene)
    }
  )
})

// ─── The doors that carry records elsewhere ────────────────────────────────

eachDialect('US-TABLES-PERMISSIONS-ORGANIZATION-ISOLATION: Pages, tools and runs', (dialect) => {
  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-013: a change reaches the open pages of its organisation and of staff only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a member of each organisation and staff, each with the projects open
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'ownerB', 'admin'],
      })
      // WHEN: a project of the first is created, renamed and deleted, then one of the second renamed
      // THEN: the first's member and staff receive each change; the second's receives her own alone
      await expectLiveUpdatesStayInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-014: a page, a detail page and a form draw nothing of the other organisation, the person switching between them included',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: a lighthouse project in each organisation, and a person belonging to both
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerB', 'both'],
      })
      // WHEN: the record page, the list page and a form are opened, twice, from each side
      // THEN: the other's record page is missing, and no page shows the other's record
      await expectPagesStayInside(scene, page)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-015: the tools of a key, of a connected client and of an agent stay in one organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: a portal with an assistant, an owner's key and a client the owner connected
      const scene = await startTenantApp(customerPortal(ASSISTED), {
        databaseEngine: dialect,
        env: { MCP_ENABLED: 'true' },
        people: ['memberA', 'ownerA', 'both', 'admin'],
      })
      // WHEN: each lists, reads and changes projects, and the assistant is told a fact
      // THEN: the other's project is neither read nor changed, and the fact stays where it was told
      await expectToolsStayInside(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-016: a share, a calendar feed and a file link open the records of one organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an aqueduct project and a survey meeting in each organisation
      const scene = await startTenantApp(customerPortal(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'both'],
      })
      // WHEN: each is shared, subscribed to or linked from the first organisation
      // THEN: they open its own; one naming the second's answers as a missing record
      await expectSharedOutwardsStaysInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-017: an approval, a signature request and an answer are for the people of their organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, mockServer }) => {
      // GIVEN: the portal with approvals, agreements to sign and a form whose results members read
      const scene = await startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'ownerB', 'admin'],
      })
      // WHEN: the first organisation asks, sends and answers, and the second tries to follow
      // THEN: its people list and decide them; the second gets a missing one
      await expectDecisionsStayInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-018: an outgoing message names its organisation, and a run keeps the one it began in',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery, mockServer }) => {
      // GIVEN: projects announced to another service, and a follow-up that fails, waits and calls
      const scene = await startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
        databaseEngine: dialect,
        env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
        people: ['memberA', 'memberB', 'ownerB'],
      })
      // WHEN: a project is created, and a person of one and a key of the other start the follow-up
      // THEN: the message names the organisation, and each run ends in the one it began in
      await expectRunsKeepTheirOrganization(scene, { executeQuery, mockServer })
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-019: a kept value, a digest and a start sent twice are separate in each organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, mockServer }) => {
      // GIVEN: automations keeping a note, gathering a digest and registering an order once
      const scene = await startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a member of each uses them under the same keys
      // THEN: neither finds the other's note, items or order under them
      await expectKeptValuesStayApart(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-020: a row rule, a group and a grant open nothing of another organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a member granted a project of each, in the group that reads the meetings
      const scene = await startTenantApp(grantedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'admin'],
      })
      // WHEN: she lists and reads the projects, the meetings and the published tenders
      // THEN: each road opens her organisation's record, and the other's is missing
      await expectGrantsStayInside(scene, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-029: the code of a run of one organisation computes and is given no actions',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, mockServer }) => {
      // GIVEN: a step computing a title, whose code looks for actions by a name it puts together
      const scene = await startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
        databaseEngine: dialect,
        people: ['memberA'],
      })
      // WHEN: a member starts it
      // THEN: it finds no actions, and the next step files the computed title in her organisation
      await expectCodeComputesOnly(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-045: a restore repeating a unique value of the organisation is refused, naming the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a deleted project whose code a newer one of the organisation took, and one of the other organisation too
      const scene = await startTenantApp(withUniqueCodes(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a member restores it, then again once the newer one has another code
      // THEN: 409 naming the field, then the restore goes through
      await expectRefusedRestoreNamesTheField(scene)
    }
  )
})

// ─── Links, people, files and assistants, on the portal with inspections ──

/** Wait until the latest run of an automation has failed. */
const expectRunFailed = async (scene: TenantScene, automation: string): Promise<void> => {
  const { request } = scene.people.admin
  const outcome = async () => {
    const runId = await latestRunIdOf(request, automation)
    return readText(request, `/api/automations/runs/${runId}`)
  }
  await expect.poll(outcome, { message: automation, timeout: 15_000 }).toContain('"failed"')
}

/** Start one of the operator's own jobs, as an administrator. */
const startJob = async (
  scene: TenantScene,
  automation: string,
  data: Readonly<Record<string, unknown>>
): Promise<void> => {
  const { request } = scene.people.admin
  const started = await request.post(`/api/automations/${automation}/trigger`, { data })
  expect(started.status(), await started.text()).toBeLessThan(300)
}

const inspectionsTitled = (scene: TenantScene, title: string) =>
  scene.rows('inspections', { title })

/** 034 */
const expectPlainLinksStayInside = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const sites = await fileTwins(scene, 'sites.name', 'Quay')
  const path = recordsPath('inspections')
  const planned = await scene.seedRecord(
    'inspections',
    { title: 'Planned before' },
    scene.organizations.a
  )
  const roads: Readonly<Record<string, (title: string, site: string) => Promise<APIResponse>>> = {
    'a create': (title, site) => request.post(path, { data: { fields: { title, site } } }),
    'a change': (title, site) =>
      request.patch(`${path}/${planned}`, { data: { fields: { title, site } } }),
    'a batch': (title, site) =>
      request.post(`${path}/batch`, { data: { records: [{ fields: { title, site } }] } }),
    'an upsert': (title, site) =>
      request.post(`${path}/upsert`, {
        data: { records: [{ fields: { title, site } }], fieldsToMergeOn: ['title'] },
      }),
    'an import': (title, site) =>
      request.post(`${path}/import`, {
        data: { records: [{ fields: { title, site: Number(site) } }], strategy: 'create' },
      }),
  }
  for (const [road, link] of Object.entries(roads)) {
    const refused = `Refused by ${road}`
    await expectAnsweredAsMissing((id) => link(refused, id), sites.b.id, road, 400)
    expect(await inspectionsTitled(scene, refused), road).toEqual([])

    const kept = `Kept by ${road}`
    const answer = await link(kept, sites.a.id)
    expect(answer.ok(), `${road}: ${await answer.text()}`).toBe(true)
    const [inspection] = await inspectionsTitled(scene, kept)
    expect(String(inspection?.['site']), road).toBe(sites.a.id)
  }

  // A spreadsheet writes a text: a site by its name, or an id. The row lands, and an
  // id she may not link to is told as one no record holds, before and at the import.
  const inAFile = (door: string, title: string) => (site: string) =>
    request.post(`${path}/${door}`, {
      data: { records: [{ fields: { title, site } }], strategy: 'create' },
    })
  const sitesBefore = (await scene.rows('sites', {})).length
  for (const door of ['import/check', 'import']) {
    await expectAnsweredAsMissing(inAFile(door, 'From a file'), sites.b.id, door, 200)
    const told = await inAFile(door, 'From a file')(sites.b.id)
    expect(await told.text(), door).toContain('"not-tied"')
  }
  const landed = await inspectionsTitled(scene, 'From a file')
  expect(landed.map((row) => row['site'] ?? 'no site')).toEqual(['no site', 'no site', 'no site'])
  expect(await scene.rows('sites', {}), 'no site is called by an id').toHaveLength(sitesBefore)
  expect((await inAFile('import', 'From a file, hers')(sites.a.id)).status()).toBe(200)
  const [hers] = await inspectionsTitled(scene, 'From a file, hers')
  expect(String(hers?.['site'])).toBe(sites.a.id)

  // One inspection per project is a link like another.
  const projects = await fileTwins(scene, 'projects.name', 'Quay', { status: 'open' })
  const inspect = (project: string) =>
    request.post(path, { data: { fields: { title: 'The one inspection', project } } })
  await expectAnsweredAsMissing(inspect, projects.b.id, 'one-to-one', 400)
  expect(await inspectionsTitled(scene, 'The one inspection')).toEqual([])
  expect((await inspect(projects.a.id)).status(), 'one-to-one, hers').toBe(201)

  // What every organisation shares is linked to from any of them.
  const plan = String(await scene.seedRecord('plans', { name: 'Quarterly visits' }))
  const shared = await request.post(path, { data: { fields: { title: 'On a plan', plan } } })
  expect(shared.status(), await shared.text()).toBe(201)
}

/** 035 */
const expectDeclaredKeysStayInside = async (scene: TenantScene): Promise<void> => {
  const { request } = scene.people.memberA
  const meetings = await fileTwins(scene, 'meetings.title', 'Handover')
  const path = recordsPath('inspections')
  const planned = await scene.seedRecord(
    'inspections',
    { title: 'Before the meeting' },
    scene.organizations.a
  )
  const roads: Readonly<Record<string, (meeting: string) => Promise<APIResponse>>> = {
    'a create': (meeting) =>
      request.post(path, { data: { fields: { title: 'At a meeting', meeting: Number(meeting) } } }),
    'a change': (meeting) =>
      request.patch(`${path}/${planned}`, { data: { fields: { meeting: Number(meeting) } } }),
  }
  for (const [road, name] of Object.entries(roads)) {
    await expectAnsweredAsMissing(name, meetings.b.id, road, 400)
  }
  expect(await scene.rows('inspections', { meeting: Number(meetings.b.id) })).toEqual([])
  for (const [road, name] of Object.entries(roads)) {
    const answer = await name(meetings.a.id)
    expect(answer.ok(), `${road}, hers: ${await answer.text()}`).toBe(true)
  }
  expect(await scene.rows('inspections', { meeting: Number(meetings.a.id) })).toHaveLength(2)
}

/** 036 */
const expectRunsLinkInside = async (scene: TenantScene): Promise<void> => {
  const { memberA } = scene.people
  const { a: hers } = scene.organizations
  const sites = await fileTwins(scene, 'sites.name', 'Wharf')

  // A run she starts.
  const kept = await start(memberA, 'file-inspection', { title: 'Filed for her', site: sites.a.id })
  expect(kept.status(), await kept.text()).toBe(200)
  expect(String((await inspectionsTitled(scene, 'Filed for her'))[0]?.['site'])).toBe(sites.a.id)
  const refused = await start(memberA, 'file-inspection', {
    title: 'Filed across',
    site: sites.b.id,
  })
  expect(await inspectionsTitled(scene, 'Filed across'), await refused.text()).toEqual([])
  await expectRunFailed(scene, 'file-inspection')

  // A job of the operator, which reads every organisation and writes for one.
  const plan = (title: string, site: string) =>
    startJob(scene, 'plan-inspection', { organization: hers.id, title, site })
  await plan('Planned for her', sites.a.id)
  await expect
    .poll(async () => String((await inspectionsTitled(scene, 'Planned for her'))[0]?.['site']), {
      timeout: 15_000,
    })
    .toBe(sites.a.id)
  await plan('Planned across', sites.b.id)
  await expectRunFailed(scene, 'plan-inspection')
  expect(await inspectionsTitled(scene, 'Planned across')).toEqual([])

  await startJob(scene, 'move-inspection', {
    organization: hers.id,
    title: 'Planned for her',
    site: sites.b.id,
  })
  await expectRunFailed(scene, 'move-inspection')
  expect(String((await inspectionsTitled(scene, 'Planned for her'))[0]?.['site'])).toBe(sites.a.id)
}

/** 037. The list page names no record, so its people are told apart by nothing else. */
const expectPresenceStaysInside = async (scene: TenantScene): Promise<void> => {
  const { admin, memberA, ownerA, memberB, ownerB } = scene.people
  const arrivals = [admin, memberB, memberA, ownerA, ownerB]
  const streams: { readonly person: ScenePerson; readonly stream: HeldStream }[] = []
  try {
    for (const person of arrivals) {
      const stream = await openStream(scene, person, '/api/realtime/presence?pagePath=%2Fprojects')
      expect(stream.status, person.name).toBe(200)
      streams.push({ person, stream })
      await expectCarried(stream, 'presence-sync', person.name)
    }
    const heardBy = (person: ScenePerson) =>
      streams.find((entry) => entry.person === person)!.stream.carried()
    const seenBy = (person: ScenePerson) =>
      arrivals.filter(({ userId }) => heardBy(person).includes(userId)).map(({ name }) => name)
    // Staff hear the last arrival after every other, so nothing is still on its way.
    await expect.poll(() => seenBy(admin)).toHaveLength(arrivals.length)
    for (const [person, other, strangers] of [
      [memberA, ownerA, [admin, memberB, ownerB]],
      [memberB, ownerB, [admin, memberA, ownerA]],
    ] as const) {
      await expect.poll(() => seenBy(person), { message: person.name }).toContain(other.name)
      for (const stranger of strangers) {
        expect(seenBy(person), `${stranger.name}, to ${person.name}`).not.toContain(stranger.name)
      }
    }
  } finally {
    for (const { stream } of streams) stream.close()
  }
}

/** The messages a person has received holding a word. */
const mailsHolding = async (mailpit: MailpitHelper, { email }: ScenePerson, word: string) =>
  (await mailpit.searchMessages(`to:"${email}" "${word}"`)).length

/** 038 */
const expectNotificationsStayInside = async (
  scene: TenantScene,
  mailpit: MailpitHelper
): Promise<void> => {
  const { memberA, ownerA, memberB, admin } = scene.people
  const { a } = await fileTwins(scene, 'projects.name', 'Belvedere')
  const told = async (person: ScenePerson, title: string) =>
    (await scene.rows('system.notifications', { recipient_id: person.userId, title })).length

  // A run of hers, naming a colleague, a person of the other organisation and staff.
  const visit = 'QuartziteVisit on Monday'
  const people = [ownerA.userId, memberB.userId, admin.userId]
  const sent = await start(memberA, 'tell-people', { title: visit, people })
  expect(sent.status(), await sent.text()).toBe(200)
  for (const person of [ownerA, admin]) {
    await scene.waitForMail(person.email, ({ Subject }) => Subject === visit)
    expect(await readText(person.request, '/api/notifications'), person.name).toContain(visit)
  }
  expect(await told(memberB, visit), 'in her list').toBe(0)
  expect(await mailsHolding(mailpit, memberB, 'QuartziteVisit'), 'by mail').toBe(0)
  expect(await sent.json()).toMatchObject({ notified: 2, emailed: 2 })

  // A job about a record of hers.
  const news = 'QuartziteNews about the terrace'
  await startJob(scene, 'tell-about-project', {
    project: a.id,
    title: news,
    people: [memberB.userId, ownerA.userId],
  })
  await scene.waitForMail(ownerA.email, ({ Subject }) => Subject === news)
  expect(
    await scene.rows('system.notifications', { recipient_id: ownerA.userId, title: news })
  ).toMatchObject([{ organization_id: scene.organizations.a.id }])
  expect(await told(memberB, news), 'in her list, by a job').toBe(0)
  expect(await mailsHolding(mailpit, memberB, 'QuartziteNews'), 'by mail, by a job').toBe(0)
}

/** 039 */
const expectApprovalsAskedInside = async (
  scene: TenantScene,
  mailpit: MailpitHelper
): Promise<void> => {
  const { memberA, ownerA, memberB, ownerB, admin } = scene.people
  const asked = await start(memberA, 'ask-for-visit', {
    name: 'QuartziteTerrace',
    listed: memberB.email,
  })
  expect(asked.status(), await asked.text()).toBeLessThan(300)
  for (const person of [ownerA, admin]) {
    await expect
      .poll(() => mailsHolding(mailpit, person, 'QuartziteTerrace'), {
        message: person.name,
        timeout: 15_000,
      })
      .toBe(1)
  }
  for (const person of [memberB, ownerB]) {
    expect(await mailsHolding(mailpit, person, 'QuartziteTerrace'), person.name).toBe(0)
  }
}

/** 040 */
const expectCommentTellsOfHerPeople = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB } = scene.people
  const { a } = await fileTwins(scene, 'projects.name', 'Pergola')
  const leaver = await scene.addPerson('leaver')
  await scene.addMember(scene.organizations.a, leaver, 'member')
  await scene.workIn(leaver, scene.organizations.a)
  const say = async ({ request }: ScenePerson, content: string, mentions: readonly string[]) => {
    const said = await request.post(companionPath(a.id, 'comments'), {
      data: { content, mentions },
    })
    expect(said.status(), await said.text()).toBe(201)
    // The automation writes down whom it was told of.
    const noted = () => scene.rows('comment_notes', { said: content })
    await expect.poll(async () => (await noted()).length, { timeout: 15_000 }).toBe(1)
    return (await noted())[0]!
  }
  await say(leaver, 'The oak is ordered', [])
  await say(ownerA, 'The slabs are laid', [])
  await removeFrom(ownerA, scene.organizations.a, leaver)

  const note = await say(memberA, 'Who comes on Friday?', [
    ownerA.userId,
    memberB.userId,
    leaver.userId,
  ])
  expect(note['mentioned']).toBe(ownerA.userId)
  expect(note['addresses']).toBe(ownerA.email)
  expect(note['taking_part']).toBe(ownerA.email)
}

/** 041. The inspector was chosen before the two companies were told apart. */
const expectStoredPersonStays = async (scene: TenantScene, page: Page): Promise<void> => {
  const { memberA, ownerA, memberB } = scene.people
  const { a } = scene.organizations
  const path = recordsPath('inspections')
  const id = await scene.seedRecord(
    'inspections',
    { title: 'Inspected long ago', inspector: memberB.userId },
    a
  )
  await scene.showPageAs(memberA)
  await page.goto('/inspections')
  const row = page.getByRole('row').filter({ hasText: 'Inspected long ago' })
  await expect(row).toContainText(memberB.name)
  await expect(row).not.toContainText(memberB.userId)

  const change = (fields: Readonly<Record<string, unknown>>) =>
    memberA.request.patch(`${path}/${id}`, { data: { fields } })
  const renamed = await change({ title: 'Inspected in 2024', inspector: memberB.userId })
  expect(renamed.status(), await renamed.text()).toBe(200)
  expect(await inspectionsTitled(scene, 'Inspected in 2024')).toMatchObject([
    { inspector: memberB.userId },
  ])

  const name = (inspector: string) =>
    memberA.request.post(path, { data: { fields: { title: 'Named today', inspector } } })
  await expectAnsweredAsMissing(name, memberB.userId, 'naming her anew', 400)
  expect(await inspectionsTitled(scene, 'Named today')).toEqual([])
  expect((await name(ownerA.userId)).status(), 'naming a colleague').toBe(201)
  expect(await scene.rows('system.notifications', { recipient_id: memberB.userId })).toEqual([])
}

/** The keys of every stored file, as the catalogue holds them. */
const storedKeys = async (scene: TenantScene): Promise<readonly string[]> =>
  (await scene.rows('system.file_storage_metadata')).map(({ key }) => String(key))

/** 042 */
const expectFilesOfNobodyKeptByStaff = async (scene: TenantScene): Promise<void> => {
  const { admin, memberA, memberB } = scene.people
  const { a } = await fileTwins(scene, 'projects.name', 'Gatehouse')
  const byStaff = await uploadBrief(admin, 'price-grid.txt')
  const before = new Set(await storedKeys(scene))
  const sent = await scene.visitor.post('/api/forms/withdraw/submissions', {
    multipart: {
      order_reference: 'QUAY-2026-0518',
      email: 'ines.moreau@quayside.example',
      proof: { name: 'letter.txt', mimeType: 'text/plain', buffer: Buffer.from('I withdraw') },
    },
  })
  expect(sent.status(), await sent.text()).toBe(201)
  const [byVisitor = 'no file stored'] = (await storedKeys(scene)).filter((key) => !before.has(key))

  const attach = (key: string) =>
    memberA.request.patch(recordsPath('projects', a.id), { data: { fields: { brief: key } } })
  const unknown = await attach('0000-no-such-brief.txt')
  expect(unknown.status(), await unknown.text()).toBe(400)
  for (const [whose, key] of [
    ['a file of staff', byStaff],
    ['a file of a visitor', byVisitor],
  ] as const) {
    expect((await admin.request.get(fileAt(key))).status(), `${whose}, to staff`).toBe(200)
    expect(await readText(admin.request, '/api/buckets/briefs/files'), whose).toContain(key)
    for (const { name, request } of [memberA, memberB]) {
      const missing = await request.get(fileAt('0000-no-such-brief.txt'))
      const answer = await request.get(fileAt(key))
      expect({ status: answer.status(), body: await answer.text() }, `${whose}, ${name}`).toEqual({
        status: 404,
        body: await missing.text(),
      })
      expect(await readText(request, '/api/buckets/briefs/files'), whose).not.toContain(key)
    }
    const attached = await attach(key)
    expect(
      { status: attached.status(), body: await attached.text() },
      `${whose}, attached`
    ).toEqual({ status: 400, body: await unknown.text() })
  }

  // A file every organisation is shown, because a plan they all read names it.
  const leaflet = await uploadBrief(admin, 'leaflet.txt')
  const plan = await admin.request.post(recordsPath('plans'), {
    data: { fields: { name: 'Yearly visits', leaflet } },
  })
  expect(plan.status(), await plan.text()).toBe(201)
  for (const { name, request } of [memberA, memberB]) {
    expect((await request.get(fileAt(leaflet))).status(), `the leaflet, ${name}`).toBe(200)
  }
}

/** 043 */
const expectFactsCountedApart = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA, memberB, admin } = scene.people
  const { a, b } = scene.organizations
  const tell = async ({ request }: ScenePerson, word: string): Promise<void> => {
    await ai.seedResponse(`Remember ${word}`, `Stored: ${word} arrives by barge`)
    const told = await request.post('/api/ai/agents/assistant/chat', {
      data: { message: `Remember ${word}: it arrives by barge.` },
    })
    expect(told.status(), await told.text()).toBe(200)
    await expect
      .poll(async () => (await kept()).some(({ fact }) => fact.includes(word)), { message: word })
      .toBe(true)
  }
  const kept = async () =>
    (await scene.rows('system.ai_facts')).map((row) => ({
      organization: row['organization_id'] ?? null,
      fact: String(row['fact']),
    }))
  const wordsOf = async (organization: string | null) =>
    (await kept())
      .filter((row) => row.organization === organization)
      .map(({ fact }) => /(Quartzite|Feldspar|Basalt)\d/.exec(fact)?.[0])
      .toSorted()

  for (const word of ['Quartzite1', 'Quartzite2', 'Quartzite3']) await tell(memberA, word)
  for (const word of ['Feldspar1', 'Feldspar2', 'Feldspar3']) await tell(memberB, word)
  await tell(admin, 'Basalt1')
  expect(await wordsOf(a.id), 'the first, after staff').toEqual([
    'Quartzite1',
    'Quartzite2',
    'Quartzite3',
  ])
  expect(await wordsOf(b.id), 'the second, after staff').toEqual([
    'Feldspar1',
    'Feldspar2',
    'Feldspar3',
  ])

  // Past the number the app states, the oldest of her own organisation goes.
  await tell(memberA, 'Quartzite4')
  expect(await wordsOf(a.id), 'the first').toEqual(['Quartzite2', 'Quartzite3', 'Quartzite4'])
  expect(await wordsOf(b.id), 'the second').toHaveLength(3)
  expect(await wordsOf(null), 'what staff told').toEqual(['Basalt1'])
}

/** 044 */
const expectQuestionWaitsWhereAsked = async (
  scene: TenantScene,
  ai: AiTestHelper
): Promise<void> => {
  const { both } = scene.people
  const { a, b } = scene.organizations
  await scene.workIn(both, a)
  await ai.seedToolCallResponse(
    'book a visit',
    [
      {
        name: 'ask_user',
        arguments: {
          message: 'Which day suits you?',
          requestedSchema: {
            type: 'object',
            properties: { day: { type: 'string', title: 'Day', enum: ['Monday', 'Thursday'] } },
            required: ['day'],
          },
        },
      },
    ],
    { once: true }
  )
  await ai.seedStreamResponse('Thursday', ['Booked for Thursday.'])
  const paused = await both.request.post('/api/ai/chat/stream', {
    data: { message: 'Please book a visit', agent: 'concierge', sessionId: 'barge-visit' },
  })
  const [question] = eventsOfType(parseChatStream(await paused.text()), 'elicit')
  expect(question, 'the assistant asks').toBeDefined()
  const answer = (id: string) =>
    both.request.post(`/api/ai/chat/elicitations/${id}`, {
      data: { action: 'accept', content: { day: 'Thursday' } },
    })
  const id = String(question?.['elicitationId'])
  const heard = (await ai.getChatRequests()).length

  await scene.workIn(both, b)
  await expectAnsweredAsMissing(answer, id, 'answered from the other organisation')
  expect(await ai.getChatRequests(), 'the assistant heard nothing').toHaveLength(heard)

  await scene.workIn(both, a)
  const resumed = await answer(id)
  expect(resumed.status()).toBe(200)
  expect(streamedText(parseChatStream(await resumed.text()))).toBe('Booked for Thursday.')
}

/** 033 */
const expectHeldCallsStayInside = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA, ownerA, memberB, admin } = scene.people
  const { a } = await fileTwins(scene, 'projects.name', 'Causeway', { code: 'draft' })
  await ai.seedResponse('update', 'Updating the project.')
  const held = await memberA.request.post('/api/agents/assistant/execute', {
    data: {
      action: 'record.update',
      table: 'projects',
      recordId: Number(a.id),
      fields: { code: 'approved' },
    },
  })
  expect(held.status(), await held.text()).toBe(202)
  const { approvalId } = (await held.json()) as { readonly approvalId: string }
  const approvals = '/api/agents/assistant/approvals'
  const waiting = ({ request }: ScenePerson) => readText(request, `${approvals}?status=pending`)

  expect(await waiting(ownerA), 'her colleague').toContain(approvalId)
  expect(await waiting(admin), 'staff').toContain(approvalId)
  expect(await waiting(memberB), 'the other organisation').not.toContain(approvalId)
  const doors: Readonly<Record<string, (id: string) => Promise<APIResponse>>> = {
    read: (id) => memberB.request.get(`${approvals}/${id}`),
    approve: (id) => memberB.request.post(`${approvals}/${id}/approve`),
    reject: (id) => memberB.request.post(`${approvals}/${id}/reject`),
  }
  for (const [door, ask] of Object.entries(doors)) {
    await expectAnsweredAsMissing(ask, approvalId, door)
  }
  expect((await storedRecord(scene, 'projects', a.id))?.['code']).toBe('draft')

  const approved = await ownerA.request.post(`${approvals}/${approvalId}/approve`)
  expect(approved.status(), await approved.text()).toBe(200)
  expect(await approved.json()).toMatchObject({ actionExecuted: true })
  await expect
    .poll(async () => (await storedRecord(scene, 'projects', a.id))?.['code'])
    .toBe('approved')

  // The line it leaves in the feed: read by who approved it and by staff.
  for (const reader of [ownerA, admin]) {
    const feed = await readText(reader.request, '/api/activity')
    expect(feed, reader.name).toContain('approval.approved')
    expect(feed, reader.name).toContain(approvalId)
  }
  const feedOfTheOther = await readText(memberB.request, '/api/activity')
  expect(feedOfTheOther).not.toContain(approvalId)
  expect(feedOfTheOther).not.toContain(ownerA.userId)
}

/** 057 */
const expectHeldCallsErasedWithIt = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA, ownerA, memberB, admin } = scene.people
  const projects = await fileTwins(scene, 'projects.name', 'Viaduct', { code: 'draft' })
  await ai.seedResponse('update', 'Updating the project.')
  const approvals = '/api/agents/assistant/approvals'
  const askToChange = async ({ request }: ScenePerson, project: string): Promise<string> => {
    const held = await request.post('/api/agents/assistant/execute', {
      data: {
        action: 'record.update',
        table: 'projects',
        recordId: Number(project),
        fields: { code: 'approved' },
      },
    })
    expect(held.status(), await held.text()).toBe(202)
    return ((await held.json()) as { readonly approvalId: string }).approvalId
  }
  const waiting = await askToChange(memberA, projects.a.id)
  const answered = await askToChange(memberA, projects.a.id)
  const refused = await ownerA.request.post(`${approvals}/${answered}/reject`)
  expect(refused.status(), await refused.text()).toBe(200)
  const kept = await askToChange(memberB, projects.b.id)
  const readByStaff = async () =>
    `${await readText(admin.request, approvals)}${await readText(admin.request, '/api/activity')}`
  const before = await readByStaff()
  for (const id of [waiting, answered, kept]) expect(before, 'before').toContain(id)

  await scene.underTest.close(ownerA, scene.organizations.a)
  await scene.underTest.erase(scene.organizations.a)

  // The same server, never started again in between.
  const after = await readByStaff()
  expect(after, 'the call of the other organisation').toContain(kept)
  for (const id of [waiting, answered]) {
    expect(after, 'a call of the erased one').not.toContain(id)
    expect((await admin.request.get(`${approvals}/${id}`)).status()).toBe(404)
  }
  expect((await admin.request.post(`${approvals}/${waiting}/approve`)).status()).toBe(404)
}

eachDialect('US-TABLES-PERMISSIONS-ORGANIZATION-ISOLATION: Links and people', (dialect) => {
  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-033: a call an assistant holds is listed to, and decided by, the people of the organisation it was asked in and staff',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: an assistant that waits for an approval before it changes a project
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'admin'],
      })
      // WHEN: a member of the first organisation asks it to change one, and each looks at what waits
      // THEN: the second's member finds and decides nothing, and a colleague's approval runs the call
      await expectHeldCallsStayInside(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-057: once an organisation is erased, the calls an assistant held for it are read by nobody, the server still running',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: a call waiting and a call refused in one organisation, and one waiting in the other
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'admin'],
      })
      // WHEN: the first is closed and erased, and staff read what waits and what was done
      // THEN: they find the call of the other alone, and get 404 for those of the erased one
      await expectHeldCallsErasedWithIt(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-034: a link with no selection names a record of her organisation or a shared one, on every road',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a site and a project in each organisation, and a plan they share
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA'],
      })
      // WHEN: a member links an inspection to the other's site, then to hers, by each road
      // THEN: the other's is refused as an id no record holds, a file's row landing without it, and hers and the plan are stored
      await expectPlainLinksStayInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-035: a field a foreign key declares takes the key of a record of her organisation only',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a meeting in each organisation, and inspections holding the key of one
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA'],
      })
      // WHEN: a member writes the key of the other's meeting, then of hers
      // THEN: the other's is refused as a key no record holds, and hers is stored
      await expectDeclaredKeysStayInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-036: a record step links inside the organisation it writes for, in her run and in a job',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a site in each organisation, and automations filing and moving inspections
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'admin'],
      })
      // WHEN: her run, then a job writing for her organisation, links to a site of each
      // THEN: the link to hers is stored, and the run linking to the other's fails and stores nothing
      await expectRunsLinkInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-037: a page naming no record says who is there among the people of one organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a list page that shows who is on it
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'ownerB', 'admin'],
      })
      // WHEN: two people of each organisation and an administrator open it
      // THEN: each sees her colleague and nobody else, and the administrator sees them all
      await expectPresenceStaysInside(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-038: a notification reaches the people of the organisation it concerns, and staff',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, mailpit }) => {
      // GIVEN: a run of hers and a job about her project, each naming a person of the other organisation too
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'admin'],
      })
      // WHEN: each sends its notification
      // THEN: her colleague and staff receive it, and the other's member nothing, in the app or by mail
      await expectNotificationsStayInside(scene, mailpit)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-039: an approval is asked by mail of the people of its organisation, and of staff',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, mailpit }) => {
      // GIVEN: an approval any member or administrator decides, listing a member of the other organisation too
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'ownerB', 'admin'],
      })
      // WHEN: a member of the first asks for it
      // THEN: her colleague and staff are mailed, and nobody of the second is
      await expectApprovalsAskedInside(scene, mailpit)
    }
  )

  test(
    "APP-TABLES-ORGANIZATION-ISOLATION-040: a comment hands an automation the people of its record's organisation only",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a project commented on by an owner and by somebody who has left since
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB'],
      })
      // WHEN: a member comments, naming the owner, the one who left and a member of the other organisation
      // THEN: the automation is told of the owner alone, by id and by address
      await expectCommentTellsOfHerPeople(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-041: a person of the other organisation already named in a record stays named there, and is chosen no more',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: an inspection of the first organisation naming a member of the second
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB'],
      })
      // WHEN: a member of the first reads it, renames it, then names her on a new one
      // THEN: her name shows and is kept, the new one is refused as for an unknown account, and she hears nothing
      await expectStoredPersonStays(scene, page)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-042: a file of no organisation is read by staff, or by who reads the shared record naming it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a file staff uploaded, one a visitor joined to her withdrawal, and the leaflet of a plan
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'admin'],
      })
      // WHEN: a member of each organisation reads, lists and attaches them
      // THEN: the first two are missing to both and found by staff, and the leaflet opens for both
      await expectFilesOfNobodyKeptByStaff(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-043: what an assistant remembers is counted in each organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: an assistant remembering three things, told three by each organisation
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'admin'],
      })
      // WHEN: staff tell it one more, then a member of the first does
      // THEN: staff's removes nothing, and hers removes the oldest of her organisation alone
      await expectFactsCountedApart(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-044: a question an assistant asked is answered in the organisation it was asked in',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: a person of both, asked by the assistant which day suits her while she works in the first
      const scene = await startTenantApp(inspectedPortal(), {
        databaseEngine: dialect,
        people: ['both'],
      })
      // WHEN: she answers from the second, then from the first
      // THEN: the first answer is told the question is unknown, and the second books the visit
      await expectQuestionWaitsWhereAsked(scene, ai)
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

eachDialect('APP-TABLES-ORGANIZATION-ISOLATION-REGRESSION', (dialect) => {
  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-REGRESSION: two organisations share an app and meet at no door',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startTenantApp, executeQuery, mockServer, page, ai, mailpit }) => {
      test.setTimeout(600_000)
      const databaseEngine = dialect

      const portal = await test.step('Setup: the portal, its two organisations and everyone', () =>
        startTenantApp(customerPortal(ASSISTED), {
          databaseEngine,
          env: { MCP_ENABLED: 'true' },
        }))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-014: pages of one organisation', async () => {
        await expectPagesStayInside(portal, page)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-001: lists, filters, order and totals', async () => {
        await expectListsHoldHerRecords(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-002: a record of the other organisation is missing', async () => {
        await expectForeignRecordMissing(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-003: a created record belongs to its organisation', async () => {
        await expectCreatedRecordBelongs(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-004: bulk writes, merges and restores', async () => {
        await expectBulkWritesStayInside(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-005: aggregates, views, read models and charts', async () => {
        await expectFiguresOverHerRecords(portal, page)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-006: links to a record and what a picker offers', async () => {
        await expectLinksStayInside(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-007: figures over linked records', async () => {
        await expectLinkedFiguresStayInside(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-008: history, comments, sheets and presence', async () => {
        await expectRecordCompanionsMissing(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-009: favourites, notifications, trash and activity', async () => {
        await expectPersonalListsStayInside(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-010: a CSV and a workbook', async () => {
        await expectExportsHoldHerRecords(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-011: files and their addresses', async () => {
        await expectFilesStayInside(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-012: searches', async () => {
        await expectSearchStaysInside(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-013: live updates', async () => {
        await expectLiveUpdatesStayInside(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-015: the tools of a key, a client and an agent', async () => {
        await expectToolsStayInside(portal, ai)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-016: shares, calendar feeds and file links', async () => {
        await expectSharedOutwardsStaysInside(portal)
      })

      const work = await test.step('Setup: the portal with its automations and signatures', () =>
        startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
          databaseEngine,
          freshDatabase: true,
          env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
        }))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-017: approvals, signatures and answers', async () => {
        await expectDecisionsStayInside(work)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-018: messages sent out and runs that wait', async () => {
        await expectRunsKeepTheirOrganization(work, { executeQuery, mockServer })
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-019: kept values, digests and starts sent twice', async () => {
        await expectKeptValuesStayApart(work)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-029: code that computes only', async () => {
        await expectCodeComputesOnly(work)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-020: grants, groups and row rules', async () => {
        const granted = await startTenantApp(grantedPortal(), {
          databaseEngine,
          freshDatabase: true,
          people: ['memberA', 'admin'],
        })
        await expectGrantsStayInside(granted, executeQuery)
      })

      const inspected = await test.step('Setup: the portal with its inspections', () =>
        startTenantApp(withUniqueCodes(inspectedPortal()), {
          databaseEngine,
          freshDatabase: true,
          people: ['memberA', 'ownerA', 'memberB', 'ownerB', 'both', 'admin'],
        }))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-034: a link with no selection', async () => {
        await expectPlainLinksStayInside(inspected)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-035: a declared key', async () => {
        await expectDeclaredKeysStayInside(inspected)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-036: the links of a run', async () => {
        await expectRunsLinkInside(inspected)
      })

      // Before the steps that write to people: she must have heard of nothing.
      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-041: a person named before', async () => {
        await expectStoredPersonStays(inspected, page)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-045: a restore repeating a unique value', async () => {
        await expectRefusedRestoreNamesTheField(inspected)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-037: who is on a page', async () => {
        await expectPresenceStaysInside(inspected)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-038: notifications of a step', async () => {
        await expectNotificationsStayInside(inspected, mailpit)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-039: an approval asked by mail', async () => {
        await expectApprovalsAskedInside(inspected, mailpit)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-040: whom a comment tells of', async () => {
        await expectCommentTellsOfHerPeople(inspected)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-042: files of no organisation', async () => {
        await expectFilesOfNobodyKeptByStaff(inspected)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-043: what an assistant remembers', async () => {
        await expectFactsCountedApart(inspected, ai)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-044: a question waiting for its answer', async () => {
        await expectQuestionWaitsWhereAsked(inspected, ai)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-033: a call waiting for a word', async () => {
        await expectHeldCallsStayInside(inspected, ai)
      })

      const erased = await test.step('Setup: the portal again, before one is erased', () =>
        startTenantApp(inspectedPortal(), {
          databaseEngine,
          freshDatabase: true,
          people: ['memberA', 'ownerA', 'memberB', 'admin'],
        }))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-057: the calls of an erased one', async () => {
        await expectHeldCallsErasedWithIt(erased, ai)
      })
    }
  )
})
