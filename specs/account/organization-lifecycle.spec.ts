/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readZipEntries } from '@/application/use-cases/automations/action-handlers/file/zip-read'
import { eachDialect, expect, test } from '@/specs/fixtures'
import { latestRunIdOf } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { makeTestPng } from '@/specs/fixtures/image'
import { installEnvOf } from '@/specs/fixtures/install-env'
import { holds, tableReference, tablesHolding } from '@/specs/fixtures/organizations-core'
import { purgeTriggerHeaders, sqlFor } from '@/specs/helpers/account-erasure'
import { stopWritesOn } from '@/specs/helpers/held-database-writes'
import {
  beginSendingAnswers,
  openHeldService,
  openHeldStoreDeletes,
  type HeldDoor,
} from '@/specs/helpers/held-doors'
import {
  connectClientOf,
  expectAccepted,
  expectRefused,
  fileTwins,
  openStream,
  readJson,
  readText,
} from '@/specs/helpers/two-organizations'
import { refuseByteDelete } from './_local-store'
import {
  type Automation,
  DELIVERIES,
  hersOf,
  holdWrites,
  LEGAL_KEEP,
  MEMBERS,
  type Organization,
  recast,
  recordsPath,
  rowText,
  studio,
} from './_studio'
import { studioJobs } from './_studio-jobs'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson, TenantAppOptions, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the life of an organisation: exported, closed, erased
 *
 * Source: docs/user-stories/as-developer/account/organization-lifecycle.md
 *
 * A design studio runs one app for its customers. A customer leaves with her
 * data, closes her organisation, and a daily automation erases it thirty days
 * later: only the invoices stay, read by staff until the date the law gives.
 *
 * Three apps: `studio()`, in `_studio.ts`, says nothing about closing, so its organisations are
 * closed by their owner and erased from the command line; `studioWithJobs()`
 * adds the automations that close and erase with nobody at the keyboard. `studioAtWork()` adds the
 * jobs of `_studio-jobs.ts`, which write while an organisation is being erased: a door of the
 * test's own (`held-doors.ts`) stops the erasure inside, so nothing there rests on a delay.
 *
 * What was under way in an organisation as it closed is
 * `organization-closing.spec.ts`.
 *
 * The criteria run on both databases, each on a server of its own.
 */

const STUDIO_SECRET = 'studio-back-office-2026'

const step = (name: string, operator: string, props: Readonly<Record<string, unknown>>) => ({
  name,
  type: 'auth',
  operator,
  props,
})

/** One step on the organisation a call of the back office names. */
const onRequest = (name: string, operator: string) => ({
  name,
  organizations: 'all',
  trigger: {
    type: 'webhook',
    method: 'POST',
    auth: { type: 'bearer', token: STUDIO_SECRET },
  },
  actions: [
    step('act', operator, { organization: '{{trigger.data.organization}}' }),
    { name: 'answer', type: 'webhook', operator: 'response', props: { status: 200 } },
  ],
})

const ERASE_EACH = {
  name: 'each',
  type: 'loop',
  operator: 'each',
  props: {
    items: '{{steps.closed.organizations}}',
    actions: [step('erase', 'eraseOrganization', { organization: '{{loop.item.id}}' })],
  },
}

const ERASE_CLOSED = {
  name: 'erase-closed-customers',
  organizations: 'all',
  trigger: { type: 'cron', expression: '0 4 * * *' },
  actions: [
    step('closed', 'listOrganizations', { status: 'closed', closedForDays: 30 }),
    ERASE_EACH,
  ],
}

/** The same app, closing and erasing with nobody at the keyboard. */
const studioWithJobs = (): AppEncoded =>
  studio({
    automations: [
      ...studio().automations!,
      onRequest('close-customer', 'closeOrganization'),
      onRequest('erase-customer', 'eraseOrganization'),
      ERASE_CLOSED,
    ] as unknown as readonly Automation[],
  })

// ─── What the criteria share ───────────────────────────────────────────────

const MISSING_ORGANIZATION = '00000000-0000-4000-8000-000000000000'

const close = ({ request }: ScenePerson, id: string, name: string) =>
  request.post(`/api/organizations/${id}/close`, { data: { name } })

const askExport = ({ request }: ScenePerson, id: string) =>
  request.get(`/api/organizations/${id}/export`)

/** Call one of the back office's automations about an organisation. */
const backOffice = (scene: TenantScene, automation: string, organization: string) =>
  scene.visitor.post(`/api/automations/${automation}/webhook`, {
    data: { organization },
    headers: { Authorization: `Bearer ${STUDIO_SECRET}` },
  })

const runDailyErasure = async (scene: TenantScene): Promise<void> => {
  const run = await scene.people.admin.request.post(
    '/api/automations/erase-closed-customers/trigger',
    { data: {} }
  )
  expect(run.status(), await run.text()).toBeLessThan(300)
}

interface StaffOrganization {
  readonly id: string
  readonly name: string | null
  readonly status: 'open' | 'closed' | 'erased'
  readonly closedAt: string | null
}

/** One organisation as staff see it in their list. */
const asStaffSee = async (
  scene: TenantScene,
  { id }: Organization
): Promise<StaffOrganization | undefined> => {
  const { organizations } = await readJson<{
    readonly organizations: readonly StaffOrganization[]
  }>(scene.people.admin.request, '/api/admin/organizations?limit=100')
  return organizations.find((organization) => organization.id === id)
}

/** Put a file on a record, as a person who may change it; answers its key. */
const attachFile = async (
  { request }: ScenePerson,
  target: { readonly table: string; readonly id: string; readonly field: string },
  name: string,
  text: string
): Promise<string> => {
  const uploaded = await request.post('/api/buckets/documents/files', {
    multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.from(text) } },
  })
  expect(uploaded.status(), await uploaded.text()).toBeLessThan(300)
  const { key } = (await uploaded.json()) as { readonly key: string }
  const kept = await request.patch(recordsPath(target.table, target.id), {
    data: { fields: { [target.field]: key } },
  })
  expect(kept.status(), await kept.text()).toBe(200)
  return key
}

const filePath = (key: string) => `/api/buckets/documents/files/${encodeURIComponent(key)}`

const comment = async ({ request }: ScenePerson, table: string, id: string, content: string) => {
  const said = await request.post(`${recordsPath(table, id)}/comments`, { data: { content } })
  expect(said.status(), await said.text()).toBe(201)
}

/** Every table of the app and of the engine, as a statement spells it. */
const allTables = async (
  { dialect }: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<readonly string[]> => {
  const { rows } = await executeQuery(
    dialect === 'sqlite'
      ? `SELECT name AS "table" FROM sqlite_master WHERE type = 'table'`
      : `SELECT CASE WHEN table_schema = 'public' THEN table_name
           ELSE table_schema || '.' || table_name END AS "table"
         FROM information_schema.tables WHERE table_type = 'BASE TABLE'
         AND table_schema NOT IN ('information_schema', 'pg_catalog')`
  )
  return rows.map((row) => String(row.table))
}

/** How many rows of each table hold a word, wherever in the row it stands. */
const rowsHolding = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  word: string
): Promise<Readonly<Record<string, number>>> => {
  const counts: Record<string, number> = {}
  for (const table of await allTables(scene, executeQuery)) {
    const { rows } = await executeQuery(`SELECT * FROM ${tableReference(scene.dialect, table)}`)
    const found = rows.filter((row) => rowText(row).includes(word)).length
    if (found > 0) counts[table] = found
  }
  return counts
}

/** The day `years` years before today, moved by some days. */
const yearsAgo = (years: number, days: number): string => {
  const now = new Date()
  return new Date(
    Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate() + days)
  )
    .toISOString()
    .slice(0, 10)
}

/** Everything each organisation leaves behind it: records, files, comments, history, runs. */
const fillBoth = async (scene: TenantScene, subject: string) => {
  const { memberA, memberB } = scene.people
  const projects = await fileTwins(scene, 'projects.name', subject, { stage: 'draft' })
  const invoices = await fileTwins(scene, 'invoices.number', `${subject}Invoice`, {
    issued_on: yearsAgo(1, 0),
  })
  const files: Record<'a' | 'b', { brief: string; document: string }> = {
    a: { brief: '', document: '' },
    b: { brief: '', document: '' },
  }
  for (const [key, person] of [
    ['a', memberA],
    ['b', memberB],
  ] as const) {
    const { id, word } = projects[key]
    const invoice = invoices[key]
    files[key] = {
      brief: await attachFile(
        person,
        { table: 'projects', id, field: 'brief' },
        `${word}-brief.txt`,
        `${word} brief: a sign above the door`
      ),
      document: await attachFile(
        person,
        { table: 'invoices', id: invoice.id, field: 'document' },
        `${invoice.word}.txt`,
        `${invoice.word}: 1,200 euros`
      ),
    }
    const linked = await person.request.patch(recordsPath('invoices', invoice.id), {
      data: { fields: { project: id } },
    })
    expect(linked.status(), await linked.text()).toBe(200)
    await comment(person, 'projects', id, `${word} is waiting for a colour`)
    await comment(person, 'invoices', invoice.id, `${word} was sent by post`)
    const ordered = await person.request.post('/api/automations/order-print/webhook', {
      data: { title: `${word} poster` },
    })
    expect(ordered.status(), await ordered.text()).toBe(200)
  }
  return { projects, invoices, files }
}

// ─── One helper per criterion ──────────────────────────────────────────────

/** 001 */
const expectOneDownloadOfHers = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, ownerB, memberB } = scene.people
  const { projects, files } = await fillBoth(scene, 'Export')
  const { id } = scene.organizations.a
  const missing = await askExport(ownerA, MISSING_ORGANIZATION)
  expect(missing.status()).toBe(404)
  for (const person of [memberA, ownerB]) {
    const refused = await askExport(person, id)
    expect(refused.status(), person.name).toBe(404)
    expect(await refused.text(), person.name).toBe(await missing.text())
  }

  const answer = await askExport(ownerA, id)
  expect(answer.status(), (await answer.text()).slice(0, 300)).toBe(200)
  expect(answer.headers()['content-disposition']).toContain('attachment')
  const entries = readZipEntries(new Uint8Array(await answer.body()))
  expect(entries, 'the download is a ZIP').toBeDefined()
  const told = entries!
    .map(({ name, bytes }) => `${name}\n${Buffer.from(bytes).toString('utf8')}`)
    .join('\n')
  for (const [what, words] of Object.entries({
    record: projects.a.word,
    file: `${projects.a.word} brief: a sign above the door`,
    member: memberA.email,
    comment: `${projects.a.word} is waiting for a colour`,
    // What a field held before: only the history says it.
    history: 'draft',
  })) {
    expect(told, what).toContain(words)
  }
  for (const [what, words] of Object.entries({
    'any record of the other': 'Feldspar',
    'a file of the other': files.b.brief,
    'a member of the other': memberB.email,
  })) {
    expect(told, what).not.toContain(words)
  }
}

/** 002 */
const expectClosedByItsName = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, ownerB } = scene.people
  const { a, b } = scene.organizations
  const missing = await close(ownerA, MISSING_ORGANIZATION, a.name)
  expect(missing.status()).toBe(404)
  for (const person of [memberA, ownerB]) {
    const refused = await close(person, a.id, a.name)
    expect(refused.status(), person.name).toBe(404)
    expect(await refused.text(), person.name).toBe(await missing.text())
  }
  expect((await close(ownerA, a.id, b.name)).status(), "another organisation's name").toBe(400)
  expect((await close(ownerA, a.id, '')).status(), 'no name').toBe(400)
  expect((await asStaffSee(scene, a))?.status, 'after the refusals').toBe('open')

  const before = Date.now()
  const closed = await close(ownerA, a.id, a.name)
  expect(closed.status(), await closed.text()).toBe(200)
  const { closedAt } = (await closed.json()) as { readonly closedAt: string }
  expect(Math.abs(Date.parse(closedAt) - before)).toBeLessThan(60_000)
  expect((await asStaffSee(scene, a))?.status).toBe('closed')
  expect((await asStaffSee(scene, b))?.status).toBe('open')
}

/** Her requests from another device: the same account, signed in once more. */
const onAnotherDevice = async (
  scene: TenantScene,
  page: Page,
  { email, password }: ScenePerson
): Promise<APIRequestContext> => {
  await scene.showPageAs(undefined)
  const { url } = scene.server
  const signedIn = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password },
    headers: { origin: new URL(url).origin },
  })
  expect(signedIn.status(), await signedIn.text()).toBe(200)
  return page.request
}

/** 003 */
const expectAccessEndsAtOnce = async (scene: TenantScene, page: Page): Promise<void> => {
  const { ownerA, memberA, ownerB, memberB } = scene.people
  const projects = await fileTwins(scene, 'projects.name', 'Closing', {
    starts_at: new Date(Date.now() + 86_400_000).toISOString(),
  })
  const phone = await onAnotherDevice(scene, page, memberA)
  const list = recordsPath('projects')

  /** What a person holds before the closure, each read the way its holder reads it. */
  const heldBy = async (person: ScenePerson, id: string, word: string) => {
    const key = await scene.underTest.mintKey(person)
    const token = await connectClientOf(scene, person)
    const feed = await person.request.post('/api/tables/projects/calendar-feed/token')
    expect(feed.status(), await feed.text()).toBe(201)
    const feedPath = new URL(
      ((await feed.json()) as { readonly url: string }).url,
      scene.server.url
    ).pathname
    const brief = await attachFile(
      person,
      { table: 'projects', id, field: 'brief' },
      `${word}-brief.txt`,
      `${word} brief`
    )
    const link = await person.request.post('/api/buckets/documents/sign', {
      data: { path: brief, operation: 'download' },
    })
    expect(link.status(), await link.text()).toBe(200)
    const { signedUrl } = (await link.json()) as { readonly signedUrl: string }
    const signed = new URL(signedUrl, scene.server.url)
    return {
      key: () => key.request.get(list),
      client: () =>
        scene.visitor.post('/mcp', {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json, text/event-stream',
          },
          data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        }),
      feed: () => scene.visitor.get(feedPath),
      link: () => scene.visitor.get(`${signed.pathname}${signed.search}`),
    }
  }
  const hers = await heldBy(memberA, projects.a.id, projects.a.word)
  const theirs = await heldBy(memberB, projects.b.id, projects.b.word)
  const pages = {
    hers: await openStream(scene, memberA, '/api/tables/projects/subscribe/sse'),
    theirs: await openStream(scene, memberB, '/api/tables/projects/subscribe/sse'),
  }
  try {
    for (const stream of Object.values(pages)) {
      await expect.poll(() => stream.carried(), { timeout: 15_000 }).toContain('subscribed')
    }
    for (const [door, ask] of [...Object.entries(hers), ...Object.entries(theirs)]) {
      expect((await ask()).status(), `${door}, before`).toBe(200)
    }
    const phoneList = `${scene.server.url}${list}`
    expect(await readText(phone, phoneList), 'her phone, before').toContain(projects.a.word)

    await scene.underTest.close(ownerA, scene.organizations.a)

    for (const [device, request, path] of [
      ['her computer', memberA.request, list],
      ['her phone', phone, phoneList],
      ['the owner', ownerA.request, list],
    ] as const) {
      expect(await (await request.get(path)).text(), device).not.toContain('Quartzite')
      const record = await request.get(`${path}/${projects.a.id}`)
      expect(record.status(), `${device}, one record`).toBe(404)
    }
    expect((await hers.key()).status(), 'her key').toBe(401)
    expect((await hers.client()).status(), 'her assistant').toBe(401)
    expect((await hers.feed()).status(), 'her calendar feed').toBe(404)
    expect((await hers.link()).status(), 'her link to a file').toBe(404)
    await expect
      .poll(() => pages.hers.ended(), { message: 'her open page', timeout: 15_000 })
      .toBe(true)

    // The other organisation notices nothing.
    for (const [door, ask] of Object.entries(theirs)) {
      expect((await ask()).status(), `${door}, the other organisation`).toBe(200)
    }
    const added = await ownerB.request.post(list, {
      data: { fields: { name: 'FeldsparAfterwards' } },
    })
    expect(added.status(), await added.text()).toBe(201)
    await expect
      .poll(() => pages.theirs.carried(), { timeout: 15_000 })
      .toContain('FeldsparAfterwards')
    expect(pages.theirs.ended()).toBe(false)
  } finally {
    for (const stream of Object.values(pages)) stream.close()
  }
}

/** 004. She works in the first when it closes, and is moved nowhere she did not choose. */
const expectOtherOrganizationStays = async (scene: TenantScene): Promise<void> => {
  const { ownerA, both } = scene.people
  const { a, b } = scene.organizations
  const projects = await fileTwins(scene, 'projects.name', 'Twofold')
  expect((await hersOf(both)).organizations.map(({ id }) => id).sort()).toEqual([a.id, b.id].sort())
  await scene.underTest.close(ownerA, a)
  const { organizations, active } = await hersOf(both)
  expect(organizations.map(({ id }) => id)).toEqual([b.id])
  expect(active, 'before she chooses').toBeNull()

  // What a page still open on the first files next lands in no other customer's projects.
  const late = await both.request.post(recordsPath('projects'), {
    data: { fields: { name: 'QuartziteAfterwards' } },
  })
  expect(late.status(), await late.text()).toBe(404)
  expect(await scene.rows('projects', { name: 'QuartziteAfterwards' })).toEqual([])

  await scene.underTest.chooseOrganization(both, b)
  const read = await readText(both.request, recordsPath('projects'))
  expect(read).toContain(projects.b.word)
  expect(read).not.toContain(projects.a.word)
}

/** 005 */
const expectStaffKeepReading = async (scene: TenantScene): Promise<void> => {
  const { ownerA, admin } = scene.people
  const { a, b } = scene.organizations
  const { projects, files } = await fillBoth(scene, 'Shelved')
  const before = await scene.countRowsOf(a)
  const closedAt = await scene.underTest.close(ownerA, a)

  const record = await admin.request.get(recordsPath('projects', projects.a.id))
  expect(record.status(), await record.text()).toBe(200)
  expect(await record.text()).toContain(projects.a.word)
  expect(await readText(admin.request, filePath(files.a.brief))).toContain('a sign above the door')
  const after = await scene.countRowsOf(a)
  for (const [table, rows] of Object.entries(before)) {
    expect(after[table] ?? 0, table).toBeGreaterThanOrEqual(rows)
  }
  expect(await asStaffSee(scene, a)).toMatchObject({ name: a.name, status: 'closed', closedAt })
  expect(await asStaffSee(scene, b)).toMatchObject({ status: 'open', closedAt: null })
}

/** 006 */
const expectClosedByAnAutomation = async (scene: TenantScene): Promise<void> => {
  const { memberA } = scene.people
  const { a, b } = scene.organizations
  const { a: hers } = await fileTwins(scene, 'projects.name', 'Unattended')
  const record = recordsPath('projects', hers.id)
  expect((await memberA.request.get(record)).status(), 'before').toBe(200)
  const first = await backOffice(scene, 'close-customer', a.id)
  expect(first.status(), await first.text()).toBe(200)
  const closed = await asStaffSee(scene, a)
  expect(closed?.status).toBe('closed')
  expect((await memberA.request.get(record)).status(), 'after').toBe(404)

  await scene.moveClosingDateBack(a, 3)
  const { closedAt } = (await asStaffSee(scene, a))!
  const again = await backOffice(scene, 'close-customer', a.id)
  expect(again.status(), await again.text()).toBe(200)
  expect((await asStaffSee(scene, a))?.closedAt, 'closed twice').toBe(closedAt)
  expect((await asStaffSee(scene, b))?.status).toBe('open')
}

/** 007 */
const expectErasedAfterThirtyDays = async (scene: TenantScene): Promise<void> => {
  const { a, b } = scene.organizations
  const open = await scene.createOrganization('Third Organisation', [
    [scene.people.memberB, 'member'],
  ])
  const projects = await fileTwins(scene, 'projects.name', 'Overdue')
  const third = await scene.seedRecord('projects', { name: 'BasaltOverdue' }, open)
  for (const [organization, days] of [
    [a, 31],
    [b, 29],
  ] as const) {
    const closed = await backOffice(scene, 'close-customer', organization.id)
    expect(closed.status(), await closed.text()).toBe(200)
    await scene.moveClosingDateBack(organization, days)
  }
  await runDailyErasure(scene)

  await expect
    .poll(async () => (await asStaffSee(scene, a))?.status, { timeout: 15_000 })
    .toBe('erased')
  expect(await scene.rows('projects', { id: Number(projects.a.id) })).toEqual([])
  expect((await asStaffSee(scene, b))?.status).toBe('closed')
  expect(await scene.rows('projects', { id: Number(projects.b.id) })).toHaveLength(1)
  expect((await asStaffSee(scene, open))?.status).toBe('open')
  expect(await scene.rows('projects', { id: Number(third) })).toHaveLength(1)
}

/** 008 */
const expectOnlyAClosedOneErased = async (scene: TenantScene): Promise<void> => {
  const { a } = scene.organizations
  const { request } = scene.people.admin
  const { a: hers } = await fileTwins(scene, 'projects.name', 'Standing')
  const before = await scene.countRowsOf(a)
  const failedRun = async () => {
    const runId = await latestRunIdOf(request, 'erase-customer')
    return readText(request, `/api/automations/runs/${runId}`)
  }

  const early = await backOffice(scene, 'erase-customer', a.id)
  expect(early.ok(), 'an open organisation').toBe(false)
  expect(await failedRun()).toMatch(/clos/i)
  expect(await scene.countRowsOf(a)).toMatchObject(before)
  expect((await asStaffSee(scene, a))?.status).toBe('open')

  const unknown = await backOffice(scene, 'erase-customer', MISSING_ORGANIZATION)
  expect(unknown.ok(), 'one that does not exist').toBe(false)
  expect(await failedRun()).toContain('"status":"failed"')

  expect((await backOffice(scene, 'close-customer', a.id)).status()).toBe(200)
  for (const time of ['first', 'second']) {
    const erased = await backOffice(scene, 'erase-customer', a.id)
    expect(erased.status(), `${time}: ${await erased.text()}`).toBe(200)
    expect((await asStaffSee(scene, a))?.status, time).toBe('erased')
  }
  expect(await scene.rows('projects', { id: Number(hers.id) })).toEqual([])
}

/**
 * The tables among these that hold more than the invoices the law keeps: their
 * files stay with them, and so does their own search index, by which staff find
 * them. The index of any other table must be as empty as the table.
 */
const besideKeptInvoices = (tables: readonly string[]): readonly string[] =>
  tables.filter(
    (name) =>
      name !== 'invoices' &&
      !/^fts__invoices(_\w+)?$/.test(name) &&
      !/(^|[._])file_storage_\w+$/.test(name)
  )

/** 009 */
const expectNothingLeftBehind = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { a, b } = scene.organizations
  const { files } = await fillBoth(scene, 'Gone')
  const filled = await rowsHolding(scene, executeQuery, 'QuartziteGone')
  const other = await rowsHolding(scene, executeQuery, 'FeldsparGone')
  const rowsOfOther = await scene.countRowsOf(b)
  // The word is in the records, their history, their comments, a file and a run.
  for (const table of ['projects', 'activity_logs', 'record_comments', 'file_storage_metadata']) {
    expect(
      Object.keys(filled).some((name) => name.endsWith(table)),
      `${table} holds her word before`
    ).toBe(true)
  }

  await scene.underTest.close(scene.people.ownerA, a)
  await scene.underTest.erase(a)

  // Her word is left on the invoice the law keeps and on its file, and nowhere else.
  const left = await rowsHolding(scene, executeQuery, 'QuartziteGone')
  expect(Object.keys(left)).toContain('invoices')
  expect(besideKeptInvoices(Object.keys(left))).toEqual([])
  expect(await rowsHolding(scene, executeQuery, files.a.brief)).toEqual({})
  // No row names the organisation, but that invoice, its file, and what says it was erased.
  const { rows } = await executeQuery(tablesHolding(scene.dialect, 'closed_at').sql, [
    ...tablesHolding(scene.dialect, 'closed_at').params,
  ])
  const saysErased = rows.map((row) => String(row.table))
  const owned = Object.keys(await scene.countRowsOf(a)).filter(
    (name) => !holds(scene.dialect, saysErased, name) && !name.endsWith('file_storage_metadata')
  )
  expect(owned).toEqual(['invoices'])

  expect(await rowsHolding(scene, executeQuery, 'FeldsparGone')).toEqual(other)
  expect(await scene.countRowsOf(b)).toEqual(rowsOfOther)
}

/** 010 */
const expectAccountsRemain = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, both } = scene.people
  const { a, b } = scene.organizations
  await scene.underTest.close(ownerA, a)
  await scene.underTest.erase(a)
  for (const { name, email, password, request } of [memberA, both]) {
    const signedIn = await request.post('/api/auth/sign-in/email', { data: { email, password } })
    expect(signedIn.status(), `${name}: ${await signedIn.text()}`).toBe(200)
  }
  expect(await hersOf(memberA)).toEqual({ organizations: [], active: null, canCreate: true })
  expect((await hersOf(both)).organizations.map(({ id }) => id)).toEqual([b.id])

  const opened = await scene.underTest.openOrganization(memberA, { name: 'Fresh Start' })
  expect(await hersOf(memberA)).toMatchObject({ active: opened.id })
  expect(await readText(memberA.request, recordsPath('projects'))).not.toContain('Quartzite')
}

/** 011 */
const expectInvoiceKeptForStaff = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, ownerB, admin } = scene.people
  const { a } = scene.organizations
  const { projects, invoices, files } = await fillBoth(scene, 'Ledger')
  await scene.underTest.close(ownerA, a)
  await scene.underTest.erase(a)

  const path = recordsPath('invoices', invoices.a.id)
  const read = await admin.request.get(path)
  expect(read.status(), await read.text()).toBe(200)
  expect(await read.text()).toContain(invoices.a.word)
  expect(await readText(admin.request, filePath(files.a.document))).toContain('1,200 euros')
  const found = `${recordsPath('invoices')}?q=${encodeURIComponent(invoices.a.word)}`
  expect(await readText(admin.request, found), 'searched by staff').toContain(invoices.a.word)
  for (const person of [memberA, ownerA, ownerB]) {
    expect((await person.request.get(path)).status(), person.name).toBe(404)
    expect((await person.request.get(filePath(files.a.document))).status(), person.name).toBe(404)
  }

  // Nobody changes or deletes it, staff no more than others.
  const data = { fields: { number: 'Rewritten' } }
  expect((await admin.request.patch(path, { data })).status(), 'changed by staff').toBe(404)
  expect((await admin.request.delete(path)).status(), 'deleted by staff').toBe(404)
  const [stored] = await scene.rows('invoices', { id: Number(invoices.a.id) })
  expect(stored).toMatchObject({ number: invoices.a.word, deleted_at: null })

  // What hung on it is gone, and it links to nothing erased.
  expect(stored?.['project']).toBeNull()
  expect(await scene.rows('projects', { id: Number(projects.a.id) })).toEqual([])
  for (const table of ['system.record_comments', 'system.activity_logs']) {
    const words = (await scene.rows(table)).map(rowText)
    expect(
      words.filter((row) => row.includes('QuartziteLedger')),
      table
    ).toEqual([])
    expect(words.filter((row) => row.includes('FeldsparLedger')).length, table).toBeGreaterThan(0)
  }
}

/** 012 */
const expectKeptUntilItsDate = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { ownerA, memberA, ownerB, admin } = scene.people
  const { a, b } = scene.organizations
  const file = async (number: string, issued: string | null, organization: Organization) =>
    String(await scene.seedRecord('invoices', { number, issued_on: issued }, organization))
  const due = await file('F-2016-0911', yearsAgo(10, -2), a)
  const within = await file('F-2016-0913', yearsAgo(10, 2), a)
  const undated = await file('F-UNDATED-A', null, a)
  const undatedLater = await file('F-UNDATED-B', null, b)
  const document = await attachFile(
    memberA,
    { table: 'invoices', id: due, field: 'document' },
    'F-2016-0911.txt',
    'F-2016-0911: 840 euros'
  )
  for (const [owner, organization, days] of [
    [ownerA, a, 3660],
    [ownerB, b, 40],
  ] as const) {
    await scene.underTest.close(owner, organization)
    await scene.moveClosingDateBack(organization, days)
    await scene.underTest.erase(organization)
  }
  const stands = async (id: string) =>
    (await scene.rows('invoices', { id: Number(id) })).length === 1
  for (const id of [due, within, undated, undatedLater]) {
    expect(await stands(id), `invoice ${id}, before its day`).toBe(true)
  }
  expect((await admin.request.get(filePath(document))).status()).toBe(200)

  // The daily sweep that applies `retention` applies the legal keep too.
  const swept = await scene.visitor.post('/api/internal/tables/retention-due', {
    headers: purgeTriggerHeaders,
  })
  expect(swept.status(), await swept.text()).toBe(200)
  expect(await stands(due), 'ten years and two days after its date').toBe(false)
  expect((await admin.request.get(filePath(document))).status(), 'its file').toBe(404)
  expect(
    await rowsHolding(scene, executeQuery, 'F-2016-0911'),
    'nor in an index, nor the name of its file'
  ).toEqual({})
  expect(await stands(undated), 'no date, closed more than ten years ago').toBe(false)
  expect(await stands(within), 'two days left').toBe(true)
  expect(await stands(undatedLater), 'no date, closed forty days ago').toBe(true)
}

/** 013 */
const expectErasureTakenUpAgain = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { ownerA, memberA } = scene.people
  const { a } = scene.organizations
  const { projects, files } = await fillBoth(scene, 'Halted')
  await scene.underTest.close(ownerA, a)
  const { hold, release } = holdWrites(scene.dialect, 'DELETE', 'projects')
  for (const statement of hold) await executeQuery(statement)
  await expect(scene.underTest.erase(a), 'stopped at the projects').rejects.toThrow()
  expect((await asStaffSee(scene, a))?.status, 'stopped halfway').not.toBe('erased')
  for (const person of [ownerA, memberA]) {
    const door = recordsPath('projects', projects.a.id)
    expect((await person.request.get(door)).status(), person.name).toBe(404)
    expect((await hersOf(person)).organizations, person.name).toEqual([])
  }

  for (const statement of release) await executeQuery(statement)
  await scene.underTest.erase(a)
  expect((await asStaffSee(scene, a))?.status).toBe('erased')
  const left = await rowsHolding(scene, executeQuery, projects.a.word)
  expect(Object.keys(left)).toContain('invoices')
  expect(besideKeptInvoices(Object.keys(left))).toEqual([])
  expect(await rowsHolding(scene, executeQuery, files.a.brief)).toEqual({})
}

/** A nightly automation running these steps. */
const nightly = (actions: readonly unknown[], change: object = {}) =>
  [
    {
      name: 'nightly',
      trigger: { type: 'cron', expression: '0 4 * * *' },
      actions,
      ...change,
    },
  ] as unknown as readonly Automation[]

/** 014 */
const expectStepsReservedToJobs = async (): Promise<void> => {
  const outside = 'runs only in an automation declaring organizations: all'
  const erase = step('erase', 'eraseOrganization', { organization: '{{trigger.data.of}}' })
  for (const [operator, props] of [
    ['listOrganizations', {}],
    ['closeOrganization', { organization: '{{trigger.data.of}}' }],
    ['eraseOrganization', { organization: '{{trigger.data.of}}' }],
  ] as const) {
    await expectRefused(
      studio({ automations: nightly([step('act', operator, props)]) }),
      ['nightly', `auth/${operator} acts on whole organisations`, outside],
      operator
    )
  }
  const loop = {
    name: 'each',
    type: 'loop',
    operator: 'each',
    props: { items: '{{trigger.data.list}}', actions: [erase] },
  }
  await expectRefused(studio({ automations: nightly([loop]) }), ['nightly', outside], 'in a loop')
  const reusable = {
    actions: [{ name: 'erase-one', action: erase }] as unknown as AppEncoded['actions'],
    automations: nightly([{ name: 'go', type: 'ref', $ref: 'erase-one' }]),
  }
  await expectRefused(studio(reusable), ['nightly', outside], 'through a reusable action')
  const early = nightly([step('closed', 'listOrganizations', { closedForDays: 30 })], {
    organizations: 'all',
  })
  await expectRefused(
    studio({ automations: early }),
    ['add status: closed beside it'],
    'closedForDays alone'
  )
  await expectAccepted(studioWithJobs(), 'in jobs serving every organisation')
}

/** 015 */
const expectLegalKeepMakesSense = async (): Promise<void> => {
  const [projects, invoices] = studio().tables!
  const withInvoices = (change: object, app: Partial<AppEncoded> = {}): AppEncoded => {
    const changed = { ...invoices, ...change } as unknown as NonNullable<typeof invoices>
    return studio({ tables: [projects!, changed], ...app })
  }
  await expectRefused(
    withInvoices({ retention: { field: 'issued_on', days: 30 } }),
    ['legalKeep and retention on one table contradict each other'],
    'beside retention'
  )
  await expectRefused(
    withInvoices({ legalKeep: { years: 10, field: 'number' } }),
    ["legalKeep.field 'number' is a single-line-text field"],
    'on a field that is no date'
  )
  const required = invoices!.fields!.map((field) =>
    'name' in field && field.name === 'project' ? { ...field, required: true } : field
  )
  await expectRefused(
    withInvoices({ fields: required }),
    ['"invoices" declares legalKeep', 'requires a record of "projects"'],
    'a required link to a table keeping nothing'
  )
  const alone = invoices!.fields!.filter((field) => !('name' in field && field.name === 'project'))
  const { auth } = studio()
  await expectRefused(
    withInvoices(
      { fields: alone, permissions: { read: ['admin'], create: ['admin'] } },
      { auth: { ...auth!, organizations: { sharedTables: ['invoices'] } } }
    ),
    ['"invoices" is shared by every organisation', 'Remove legalKeep'],
    'on a shared table'
  )
  // Nobody has an account there, so nothing is ever erased with one (DEC-2144).
  const issuedOn = { id: 2, name: 'issued_on', type: 'date' } as const
  const number = { id: 1, name: 'number', type: 'single-line-text' } as const
  await expectRefused(
    {
      name: 'no-accounts',
      tables: [{ id: 1, name: 'invoices', fields: [number, issuedOn], legalKeep: LEGAL_KEEP }],
    },
    ['"invoices" declares legalKeep'],
    'in an app with no accounts'
  )
  await expectAccepted(studio(), 'on the invoices of each organisation')
}

/** `sovrium organizations …`, on the server's own install, its file storage included. */
const organizationsCommand = (
  scene: Pick<TenantScene, 'server'>,
  app: AppEncoded,
  args: readonly string[]
) =>
  captureCliCommand('organizations', [...args], {
    env: { APP_SCHEMA: JSON.stringify(app), ...installEnvOf(scene.server) },
  })

/** 016 */

const expectCommandsDoTheSame = async (scene: TenantScene, folder: string): Promise<void> => {
  const { none, ownerA } = scene.people
  const { a } = scene.organizations
  const { projects } = await fillBoth(scene, 'Shell')
  const run = async (...args: readonly string[]) => {
    const { exitCode, stdout, stderr } = await organizationsCommand(scene, studio(), args)
    return { exitCode, output: `${stdout}\n${stderr}`, stdout }
  }
  const succeeds = async (...args: readonly string[]) => {
    const { exitCode, output, stdout } = await run(...args)
    expect(exitCode, `${args.join(' ')}: ${output}`).toBe(0)
    return stdout
  }

  const listed = await succeeds('list')
  for (const { id, name } of Object.values(scene.organizations)) {
    expect(listed).toContain(id)
    expect(listed).toContain(name)
  }
  await succeeds('create', 'Fourth Organisation', '--owner', none.email)
  expect((await hersOf(none)).organizations).toMatchObject([
    { name: 'Fourth Organisation', role: 'owner' },
  ])

  const archive = `${folder}/first-organisation.zip`
  await succeeds('export', a.id, '--output', archive)
  const entries = readZipEntries(new Uint8Array(await Bun.file(archive).arrayBuffer())) ?? []
  const told = entries.map(({ bytes }) => Buffer.from(bytes).toString('utf8')).join('\n')
  expect(told).toContain(projects.a.word)
  expect(told).not.toContain(projects.b.word)

  await succeeds('close', a.id)
  expect((await hersOf(ownerA)).organizations).toEqual([])
  // A script answers no question: without --yes nothing is erased.
  const asked = await run('erase', a.id)
  expect(asked.exitCode, asked.output).not.toBe(0)
  expect(asked.output).toContain('--yes')
  expect(asked.output).toContain(a.name)
  expect(await scene.rows('projects', { id: Number(projects.a.id) })).toHaveLength(1)
  await succeeds('erase', a.id, '--yes')
  expect(await scene.rows('projects', { id: Number(projects.a.id) })).toEqual([])
  expect(await scene.rows('projects', { id: Number(projects.b.id) })).toHaveLength(1)
}

/** The rest of 016: records filed before the app served organisations are given to one. */
const expectAssignGivesOlderRecords = async (
  dialect: TenantScene['dialect'],
  {
    startServerWithSchema,
    createAuthenticatedUser,
    executeQuery,
    request,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedUser' | 'executeQuery'> & {
    readonly request: APIRequestContext
  }
): Promise<void> => {
  const { organizations: _later, ...auth } = studio().auth!
  const [projects] = studio().tables!
  const before = studio({ auth, tables: [projects!], automations: [] })
  const after = studio({ tables: [projects!], automations: [] })
  const options = { databaseEngine: dialect }
  const server = await startServerWithSchema(before, { ...options, freshDatabase: true })
  const { user } = await createAuthenticatedUser({ email: 'founder@design-studio.example' })
  const filed = await request.post(recordsPath('projects'), {
    data: { fields: { name: 'BasaltBeforeCustomers' } },
  })
  expect(filed.status(), await filed.text()).toBe(201)

  const run = async (...args: readonly string[]) => {
    const { exitCode, stdout, stderr } = await organizationsCommand({ server }, after, args)
    expect(exitCode, `${args.join(' ')}: ${stdout}${stderr}`).toBe(0)
  }
  await run('create', 'Founding Customer', '--owner', user.email)
  const { rows } = await executeQuery(
    `SELECT id FROM ${tableReference(dialect, 'auth.organization')} WHERE name = 'Founding Customer'`
  )
  await run('assign', String(rows[0]?.id))
  await startServerWithSchema(after, options)
  expect(await readText(request, recordsPath('projects'))).toContain('BasaltBeforeCustomers')
}

/** Ask for the deletion of her own account. */
const askDeletion = ({ request }: ScenePerson) =>
  request.post('/api/account/delete', { data: { confirm: true } })

/** 017 */
const expectLastOwnerStays = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, ownerB } = scene.people
  const { a, b } = scene.organizations
  for (const [owner, organization] of [
    [ownerA, a],
    [ownerB, b],
  ] as const) {
    const refused = await askDeletion(owner)
    expect(refused.status(), `${owner.name}: ${await refused.text()}`).toBe(409)
    expect(await refused.text(), owner.name).toContain(organization.name)
  }

  // One names another owner, the other closes hers.
  const people = `/api/organizations/${a.id}/members`
  const { members } = await readJson<{
    readonly members: readonly { readonly id: string; readonly userId: string }[]
  }>(ownerA.request, people)
  const member = members.find(({ userId }) => userId === memberA.userId)
  const promoted = await ownerA.request.patch(`${people}/${member?.id}`, {
    data: { role: 'owner' },
  })
  expect(promoted.status(), await promoted.text()).toBe(200)
  await scene.underTest.close(ownerB, b)
  for (const owner of [ownerA, ownerB]) {
    const accepted = await askDeletion(owner)
    expect(accepted.status(), `${owner.name}: ${await accepted.text()}`).toBe(202)
  }
}

interface AuditEntry {
  readonly action: string
  readonly actor: { readonly type: string; readonly id: string | null; readonly email?: string }
  readonly resource: { readonly type: string; readonly id: string }
}

/** 018 */
const expectLinesInTheAuditLog = async (scene: TenantScene): Promise<void> => {
  const { none, admin } = scene.people
  const opened = await scene.underTest.openOrganization(none, { name: 'Brief Venture' })
  const closed = await backOffice(scene, 'close-customer', opened.id)
  expect(closed.status(), await closed.text()).toBe(200)
  await scene.moveClosingDateBack(opened, 31)
  await runDailyErasure(scene)
  await expect
    .poll(async () => (await asStaffSee(scene, opened))?.status, { timeout: 15_000 })
    .toBe('erased')

  const { items } = await readJson<{ readonly items: readonly AuditEntry[] }>(
    admin.request,
    `/api/admin/audit-log?resourceType=organization&q=${opened.id}`
  )
  const lineOf = (action: string) => items.filter((item) => item.action === action)
  expect(lineOf('organization.created')).toMatchObject([
    { actor: { type: 'user', id: none.userId, email: none.email }, resource: { id: opened.id } },
  ])
  expect(lineOf('organization.closed')).toMatchObject([
    { actor: { type: 'automation', id: 'close-customer' }, resource: { id: opened.id } },
  ])
  expect(lineOf('organization.erased')).toMatchObject([
    { actor: { type: 'automation', id: 'erase-closed-customers' }, resource: { id: opened.id } },
  ])
  const [erased] = lineOf('organization.erased')
  for (const words of [none.email, none.name, none.userId]) {
    expect(JSON.stringify(erased)).not.toContain(words)
  }
}

type StartTenantApp = (app: AppEncoded, options: TenantAppOptions) => Promise<TenantScene>

/**
 * The studio keeping its files in a folder of the operator's, and the command
 * line run with the settings of that folder or with those of an empty one.
 */
const studioOnAFolder = async (
  startTenantApp: StartTenantApp,
  dialect: TenantScene['dialect'],
  {
    app = studio(),
    env,
    ...options
  }: Pick<TenantAppOptions, 'freshDatabase' | 'env'> & { readonly app?: AppEncoded } = {}
) => {
  const files = await mkdtemp(join(tmpdir(), 'sovrium-organisation-files-'))
  const empty = await mkdtemp(join(tmpdir(), 'sovrium-organisation-files-'))
  const scene = await startTenantApp(app, {
    databaseEngine: dialect,
    people: ['ownerA', 'memberA', 'memberB', 'admin'],
    useStorage: false,
    ...options,
    env: { ...env, STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: files },
  })
  const command = async (directory: string, args: readonly string[]) => {
    const { exitCode, stdout, stderr } = await captureCliCommand('organizations', [...args], {
      env: {
        ...installEnvOf(scene.server),
        APP_SCHEMA: JSON.stringify(app),
        STORAGE_LOCAL_DIRECTORY: directory,
      },
    })
    return { exitCode, output: `${stdout}\n${stderr}` }
  }
  /** The name the catalog knows the store of a file by. */
  const storeOf = async (key: string): Promise<string> => {
    const [row] = await scene.rows('system.file_storage_metadata', { key })
    return String(row?.['store'])
  }
  return {
    scene,
    files,
    storeOf,
    run: (...args: readonly string[]) => command(files, args),
    runElsewhere: (...args: readonly string[]) => command(empty, args),
    clean: () =>
      Promise.all([files, empty].map((path) => rm(path, { recursive: true, force: true }))),
  }
}

type StudioOnAFolder = Awaited<ReturnType<typeof studioOnAFolder>>

/** 028 */
const expectErasureNeedsTheStore = async (studioFiles: StudioOnAFolder): Promise<void> => {
  const { scene, files: folder, run, runElsewhere, storeOf } = studioFiles
  const { a } = scene.organizations
  const { projects, files } = await fillBoth(scene, 'Stored')
  const store = await storeOf(files.a.brief)
  await scene.underTest.close(scene.people.ownerA, a)

  const refused = await runElsewhere('erase', a.id, '--yes')
  expect(refused.exitCode, refused.output).not.toBe(0)
  expect(refused.output, 'the store out of reach').toContain(store)
  expect(refused.output).not.toContain('Erased')
  expect((await asStaffSee(scene, a))?.status).toBe('closed')
  expect(await scene.rows('projects', { id: Number(projects.a.id) })).toHaveLength(1)
  expect(await scene.rows('system.file_storage_metadata', { key: files.a.brief })).toHaveLength(1)
  expect(existsSync(join(folder, files.a.brief)), 'the file itself').toBe(true)

  const erased = await run('erase', a.id, '--yes')
  expect(erased.exitCode, erased.output).toBe(0)
  expect(erased.output).toContain(`Erased ${a.id}`)
  expect((await asStaffSee(scene, a))?.status).toBe('erased')
  expect(existsSync(join(folder, files.a.brief)), 'the file, once erased').toBe(false)
  expect(existsSync(join(folder, files.b.brief)), "the other's").toBe(true)
}

/** 029 */
const expectErasureSaysWhatIsLeft = async (studioFiles: StudioOnAFolder): Promise<void> => {
  const { scene, files: folder, run } = studioFiles
  const { a } = scene.organizations
  const { files } = await fillBoth(scene, 'Stuck')
  await scene.underTest.close(scene.people.ownerA, a)
  const storeAnswers = await refuseByteDelete(folder, files.a.brief)

  const stopped = await run('erase', a.id, '--yes')
  expect(stopped.exitCode, stopped.output).not.toBe(0)
  expect(stopped.output, 'how many are left').toMatch(/\b1\b[^\n]*\bfiles?\b/i)
  expect(stopped.output).not.toContain('Erased')
  expect((await asStaffSee(scene, a))?.status, 'to staff').toBe('closed')
  const listed = await run('list')
  const line = listed.output.split('\n').find((text) => text.includes(a.id))
  expect(line, 'on the command line').toContain('closed')

  await storeAnswers()
  const ended = await run('erase', a.id, '--yes')
  expect(ended.exitCode, ended.output).toBe(0)
  expect(ended.output).toContain(`Erased ${a.id}`)
  expect((await asStaffSee(scene, a))?.status).toBe('erased')
  expect(existsSync(join(folder, files.a.brief)), 'the file').toBe(false)
}

/** 038 */
const expectFileLeftNeverForgotten = async (
  studioFiles: StudioOnAFolder,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { scene, files: folder, run, storeOf } = studioFiles
  const { a } = scene.organizations
  const { files } = await fillBoth(scene, 'Halfway')
  const { sys, pastErasure: yesterday } = sqlFor(scene.dialect)
  // What a server leaves when it stops halfway through replacing that very file.
  await executeQuery(
    `INSERT INTO ${sys('replace_holds')} (token, key, store, sent, created_at)
     VALUES ('${crypto.randomUUID()}', '${files.a.brief}', '${await storeOf(files.a.brief)}', true, ${yesterday})`
  )
  await scene.underTest.close(scene.people.ownerA, a)
  const storeAnswers = await refuseByteDelete(folder, files.a.brief)

  const expectOneLeft = async (which: string) => {
    const stopped = await run('erase', a.id, '--yes')
    expect(stopped.exitCode, `${which}: ${stopped.output}`).not.toBe(0)
    expect(stopped.output, `${which}, how many are left`).toMatch(/\b1\b[^\n]*\bfiles?\b/i)
    expect(stopped.output, which).not.toContain('Erased')
    expect((await asStaffSee(scene, a))?.status, `${which}, to staff`).toBe('closed')
  }
  await expectOneLeft('the first run')

  // The daily sweep comes by, and the folder still refuses.
  const swept = await scene.visitor.post('/api/account/purge-due', { headers: purgeTriggerHeaders })
  expect(swept.status(), await swept.text()).toBe(200)
  expect(existsSync(join(folder, files.a.brief)), 'the file after the sweep').toBe(true)
  await expectOneLeft('after the sweep')

  await storeAnswers()
  const ended = await run('erase', a.id, '--yes')
  expect(ended.exitCode, ended.output).toBe(0)
  expect(ended.output).toContain(`Erased ${a.id}`)
  expect(existsSync(join(folder, files.a.brief)), 'the file').toBe(false)
}

/** 039 */
const expectReplacementUnderWayWaitedFor = async (
  studioFiles: StudioOnAFolder,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { scene, files: folder, run, storeOf } = studioFiles
  const { a } = scene.organizations
  const { files } = await fillBoth(scene, 'Underway')
  const { sys, now, pastErasure: yesterday } = sqlFor(scene.dialect)
  // What a server records just before it sends the new bytes of that very file.
  const token = crypto.randomUUID()
  await executeQuery(
    `INSERT INTO ${sys('replace_holds')} (token, key, store, sent, created_at, organization_id)
     VALUES ('${token}', '${files.a.brief}', '${await storeOf(files.a.brief)}', true, ${now}, '${a.id}')`
  )
  await scene.underTest.close(scene.people.ownerA, a)

  const stopped = await run('erase', a.id, '--yes')
  expect(stopped.exitCode, stopped.output).not.toBe(0)
  expect(stopped.output, 'how many are left').toMatch(/\b1\b[^\n]*\bfiles?\b/i)
  expect(stopped.output).not.toContain('Erased')
  expect((await asStaffSee(scene, a))?.status, 'to staff').toBe('closed')

  // The bytes land after all, and the server that sent them never comes back for them.
  await Bun.write(join(folder, files.a.brief), 'Underway brief, second version')
  await executeQuery(
    `UPDATE ${sys('replace_holds')} SET created_at = ${yesterday} WHERE token = '${token}'`
  )
  const ended = await run('erase', a.id, '--yes')
  expect(ended.exitCode, ended.output).toBe(0)
  expect(ended.output).toContain(`Erased ${a.id}`)
  expect(existsSync(join(folder, files.a.brief)), 'the file that landed late').toBe(false)
  expect(existsSync(join(folder, files.b.brief)), "the other's").toBe(true)
}

/** 040 */
const expectFirstUploadWaitedFor = async (
  studioFiles: StudioOnAFolder,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { scene, files: folder, run, storeOf } = studioFiles
  const { a } = scene.organizations
  const { files } = await fillBoth(scene, 'Arriving')
  const { sys, now, pastErasure: yesterday } = sqlFor(scene.dialect)
  // What a server records just before it sends the bytes of a file nobody had stored yet.
  const token = crypto.randomUUID()
  const key = `${token}-arriving-plan.txt`
  await executeQuery(
    `INSERT INTO ${sys('file_storage_metadata')}
       (id, key, filename, mime_type, size, storage_provider, bucket, uploaded_by_id, created_at, store, organization_id)
     VALUES ('${token}', '${key}', 'arriving-plan.txt', 'text/plain', 31, 'claim:local:${token}:sent', 'briefs',
       '${scene.people.memberA.userId}', ${now}, '${await storeOf(files.a.brief)}', '${a.id}')`
  )
  await scene.underTest.close(scene.people.ownerA, a)

  const stopped = await run('erase', a.id, '--yes')
  expect(stopped.exitCode, stopped.output).not.toBe(0)
  expect(stopped.output, 'how many are left').toMatch(/\b1\b[^\n]*\bfiles?\b/i)
  expect(stopped.output).not.toContain('Erased')
  expect((await asStaffSee(scene, a))?.status, 'to staff').toBe('closed')

  // The bytes land after all, and the server that sent them never comes back for them:
  // whichever mark the engine kept of the upload, its time is over.
  await Bun.write(join(folder, key), 'Arriving plan, sent for a while')
  await executeQuery(
    `UPDATE ${sys('file_storage_metadata')} SET created_at = ${yesterday} WHERE key = '${key}'`
  )
  await executeQuery(
    `UPDATE ${sys('owed_object_deletes')} SET not_before = NULL WHERE key = '${key}'`
  )
  const ended = await run('erase', a.id, '--yes')
  expect(ended.exitCode, ended.output).toBe(0)
  expect(ended.output).toContain(`Erased ${a.id}`)
  expect(existsSync(join(folder, key)), 'the file that landed late').toBe(false)
  expect(existsSync(join(folder, files.b.brief)), "the other's").toBe(true)
}

/** 041 */
const expectStoreOfAReplacementNamed = async (
  studioFiles: StudioOnAFolder,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { scene, files: folder, run } = studioFiles
  const { a } = scene.organizations
  const { projects, files } = await fillBoth(scene, 'Moved')
  const { sys, pastErasure: yesterday } = sqlFor(scene.dialect)
  // What a server leaves when it stops halfway through replacing that file on the storage used before.
  const before = `local:${crypto.randomUUID()}`
  await executeQuery(
    `INSERT INTO ${sys('replace_holds')} (token, key, store, sent, created_at, organization_id)
     VALUES ('${crypto.randomUUID()}', '${files.a.brief}', '${before}', true, ${yesterday}, '${a.id}')`
  )
  await scene.underTest.close(scene.people.ownerA, a)

  const refused = await run('erase', a.id, '--yes')
  expect(refused.exitCode, refused.output).not.toBe(0)
  expect(refused.output, 'the store out of reach').toContain(before)
  expect(refused.output).not.toContain('Erased')
  expect((await asStaffSee(scene, a))?.status).toBe('closed')
  expect(await scene.rows('projects', { id: Number(projects.a.id) }), 'its record').toHaveLength(1)
  expect(existsSync(join(folder, files.a.brief)), 'its file').toBe(true)

  // The daily sweep gives up on the replacement; the operator, who emptied that storage, says so.
  const swept = await scene.visitor.post('/api/account/purge-due', { headers: purgeTriggerHeaders })
  expect(swept.status(), await swept.text()).toBe(200)
  const said = await captureCliCommand('storage', ['forget-owed', before, '--yes'], {
    env: { ...installEnvOf(scene.server), STORAGE_LOCAL_DIRECTORY: folder },
  })
  expect(said.exitCode, `${said.stdout}\n${said.stderr}`).toBe(0)
  const ended = await run('erase', a.id, '--yes')
  expect(ended.exitCode, ended.output).toBe(0)
  expect(ended.output).toContain(`Erased ${a.id}`)
  expect(existsSync(join(folder, files.a.brief)), 'its file, once erased').toBe(false)
  expect(existsSync(join(folder, files.b.brief)), "the other's").toBe(true)
}

/** 030 */
const expectExportNeedsTheStore = async (
  studioFiles: StudioOnAFolder,
  output: string
): Promise<void> => {
  const { scene, files: folder, run, runElsewhere, storeOf } = studioFiles
  const { a } = scene.organizations
  const { projects, invoices, files } = await fillBoth(scene, 'Kept')
  const store = await storeOf(files.a.brief)

  const early = join(output, 'early.zip')
  const refused = await runElsewhere('export', a.id, '--output', early)
  expect(refused.exitCode, refused.output).not.toBe(0)
  expect(refused.output, 'the store out of reach').toContain(store)
  expect(existsSync(early), 'an archive without its files').toBe(false)

  // One file is lost from the folder itself: no run will ever find it.
  await rm(join(folder, files.a.brief))
  const archive = join(output, 'organisation.zip')
  const written = await run('export', a.id, '--output', archive)
  expect(written.exitCode, written.output).toBe(0)
  expect(written.output, 'what is missing').toContain(`${projects.a.word}-brief.txt`)
  const entries = readZipEntries(new Uint8Array(await Bun.file(archive).arrayBuffer())) ?? []
  const told = entries.map(({ bytes }) => Buffer.from(bytes).toString('utf8')).join('\n')
  expect(told, 'the record').toContain(projects.a.word)
  expect(told, 'the file still there').toContain(`${invoices.a.word}: 1,200 euros`)
  expect(told, 'the file lost').not.toContain('brief: a sign above the door')
}

/** 033 */
const expectNoMomentWithoutItsLine = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { ownerA, admin } = scene.people
  const { a } = scene.organizations
  const linesOf = async (action: string) => {
    const { items } = await readJson<{ readonly items: readonly AuditEntry[] }>(
      admin.request,
      `/api/admin/audit-log?resourceType=organization&q=${a.id}`
    )
    return items.filter((item) => item.action === action).length
  }
  const statusOf = async () => (await asStaffSee(scene, a))?.status
  const log = holdWrites(scene.dialect, 'INSERT', 'system.audit_log')
  const close = () =>
    ownerA.request.post(`/api/organizations/${a.id}/close`, { data: { name: a.name } })

  for (const statement of log.hold) await executeQuery(statement)
  const unwritten = await close()
  expect.soft(unwritten.status(), await unwritten.text()).toBeGreaterThanOrEqual(500)
  expect(await statusOf(), 'its closing has no line').toBe('open')
  for (const statement of log.release) await executeQuery(statement)
  const closed = await close()
  expect(closed.status(), await closed.text()).toBe(200)
  expect(await statusOf()).toBe('closed')
  expect(await linesOf('organization.closed')).toBe(1)

  for (const statement of log.hold) await executeQuery(statement)
  await expect(scene.underTest.erase(a), 'its erasure has no line').rejects.toThrow()
  expect(await statusOf(), 'nor is it said erased').toBe('closed')
  for (const statement of log.release) await executeQuery(statement)
  await scene.underTest.erase(a)
  expect(await statusOf()).toBe('erased')
  expect(await linesOf('organization.erased')).toBe(1)
}

// ─── The life of an organisation ───────────────────────────────────────────

eachDialect('US-ACCOUNT-ORGANIZATION-LIFECYCLE: From open to erased', (dialect) => {
  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-001: an owner exports her organisation in one download, and nothing of the other',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: records, files, comments, history and runs in each organisation
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'memberB'],
      })
      // WHEN: an owner asks for the export of hers
      // THEN: one ZIP holds her records, files, members and history and nothing of the other; a member and another owner get the answer of a missing one
      await expectOneDownloadOfHers(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-002: an owner closes her organisation by typing its name',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: two open organisations
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'admin'],
      })
      // WHEN: a member, another owner, then the owner under a wrong name and the right one, close the first
      // THEN: the two first get the answer of a missing one, the wrong name is refused, and the right one closes it
      await expectClosedByItsName(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-003: from closure on her keys, connected clients, file links and calendar feeds stop, and an open page receives nothing',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: sessions on two devices, a key, an assistant, a calendar feed, a link and an open page in each organisation
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'memberB', 'admin'],
        env: { MCP_ENABLED: 'true' },
      })
      // WHEN: the owner of the first closes it
      // THEN: each of them stops at once, while the other organisation notices nothing
      await expectAccessEndsAtOnce(scene, page)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-004: a person of two organisations works in the one still open once she chooses it, and nothing she files before lands there',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person of both, working in the first
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'both'],
      })
      // WHEN: the first is closed
      // THEN: it leaves her list, she works in none, and in the second once she chooses it
      await expectOtherOrganizationStays(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-005: staff read all the records of a closed organisation, and see when it closed',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: an organisation holding records and files
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'memberB', 'admin'],
      })
      // WHEN: its owner closes it
      // THEN: staff read every record and file, and their list says it is closed and since when
      await expectStaffKeepReading(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-006: an automation closes an organisation, and closing it again keeps the first date',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: an automation closing the organisation it is told, and nobody signed in
      const scene = await startTenantApp(studioWithJobs(), {
        databaseEngine: dialect,
        people: ['memberA', 'admin'],
      })
      // WHEN: it closes the first organisation twice
      // THEN: a member loses access the first time, and the second changes nothing
      await expectClosedByAnAutomation(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-007: a daily automation erases the organisations closed thirty days ago',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: one organisation closed 31 days ago, one 29 days ago, and one open
      const scene = await startTenantApp(studioWithJobs(), {
        databaseEngine: dialect,
        people: ['memberB', 'admin'],
      })
      // WHEN: the daily automation runs
      // THEN: the first is erased, and the two others keep their records
      await expectErasedAfterThirtyDays(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-008: only a closed organisation is erased, and erasing it twice changes nothing',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: an open organisation
      const scene = await startTenantApp(studioWithJobs(), {
        databaseEngine: dialect,
        people: ['admin'],
      })
      // WHEN: an automation erases it, then one that does not exist, then the first once closed, twice
      // THEN: the two first runs fail and delete nothing, and both last ones succeed
      await expectOnlyAClosedOneErased(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-009: after an erasure no row and no file of the organisation is left but what the law keeps',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: records, files, comments, history and runs in each organisation
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'memberB', 'admin'],
      })
      // WHEN: the first is closed and erased
      // THEN: no table holds a row of it but its invoice, and the other keeps every row it had
      await expectNothingLeftBehind(scene, executeQuery)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-010: the accounts of an erased organisation still sign in',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person who belongs to one organisation, and one who belongs to two
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'both'],
      })
      // WHEN: the one they share is erased
      // THEN: both sign in, one keeps her second organisation, and the other is offered to open one
      await expectAccountsRemain(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-011: an invoice and its file outlive the erasure, for staff alone to read',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: an invoice with a file, a comment and a link to a project
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'memberB', 'admin'],
      })
      // WHEN: its organisation is erased
      // THEN: staff read both, nobody changes or deletes it, and its comment, history and link are gone
      await expectInvoiceKeptForStaff(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-012: a kept invoice is deleted with its file on the first day after its years',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: kept invoices past their ten years and within them, by their date or by the closure
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'admin'],
      })
      // WHEN: the daily sweep runs
      // THEN: those past them are deleted with their files, and the others stay
      await expectKeptUntilItsDate(scene, executeQuery)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-013: an erasure stopped halfway is taken up again and ends complete',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a closed organisation whose projects cannot be deleted for now
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'memberB', 'admin'],
      })
      // WHEN: it is erased, stops there, and is erased again once they can
      // THEN: nobody has access in between, and the second time ends complete
      await expectErasureTakenUpAgain(scene, executeQuery)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-016: organizations list, create, assign, export, close and erase work from the command line',
    { tag: ['@spec', '@domain:account'] },
    async ({
      startTenantApp,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      request,
    }) => {
      // GIVEN: two organisations holding records
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'memberB', 'none'],
      })
      const folder = await mkdtemp(join(tmpdir(), 'sovrium-organisation-export-'))
      // WHEN: the operator runs each command of `sovrium organizations`
      // THEN: each does what the app does, and an erasure asks before it starts
      await expectCommandsDoTheSame(scene, folder)
      // The records filed before the app served organisations
      await expectAssignGivesOlderRecords(dialect, {
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
        request,
      })
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-017: the last owner of an open organisation cannot delete her account',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: the one owner of each organisation
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB'],
      })
      // WHEN: each asks to delete her account, before and after naming another owner or closing it
      // THEN: the first time is refused naming the organisation, and the second is accepted
      await expectLastOwnerStays(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-018: opening, closing and erasing an organisation are written in the audit log',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: an organisation a person opened
      const scene = await startTenantApp(studioWithJobs(), {
        databaseEngine: dialect,
        people: ['none', 'admin'],
      })
      // WHEN: one automation closes it and another erases it
      // THEN: each of the three has its line, saying who did it, and the last names nobody of it
      await expectLinesInTheAuditLog(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-028: erasing is refused while the settings of the command do not reach the files',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a closed organisation whose files are in a folder of the operator
      const studioFiles = await studioOnAFolder(startTenantApp, dialect)
      try {
        // WHEN: it is erased with the settings of another folder, then with the right ones
        // THEN: the first run names the store and deletes nothing, and the second leaves no file
        await expectErasureNeedsTheStore(studioFiles)
      } finally {
        await studioFiles.clean()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-029: an erasure that leaves a file behind says so and is run again',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a closed organisation, and a folder refusing to delete one of its files
      const studioFiles = await studioOnAFolder(startTenantApp, dialect)
      try {
        // WHEN: it is erased, then again once the folder answers
        // THEN: the first run counts the file left and leaves the organisation closed, and the second ends
        await expectErasureSaysWhatIsLeft(studioFiles)
      } finally {
        await studioFiles.clean()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-038: an erasure that left a file says so again after the daily sweep, until the file is gone',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a closed organisation, a file whose replacement a stopped server left halfway, and a
      // folder refusing to delete it
      const studioFiles = await studioOnAFolder(startTenantApp, dialect)
      try {
        // WHEN: it is erased, the daily sweep comes by, and it is erased again
        // THEN: both runs count the file left, and only the one after the folder answers ends
        await expectFileLeftNeverForgotten(studioFiles, executeQuery)
      } finally {
        await studioFiles.clean()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-039: an erasure waits for the replacement of a file that is still under way',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a closed organisation, one of whose files a server is still replacing
      const studioFiles = await studioOnAFolder(startTenantApp, dialect)
      try {
        // WHEN: it is erased, the new bytes land, and it is erased again once that server is given up on
        // THEN: the first run counts one file left, and the second ends with nothing in the folder
        await expectReplacementUnderWayWaitedFor(studioFiles, executeQuery)
      } finally {
        await studioFiles.clean()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-040: an erasure waits for a file that is still being stored for the first time',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a closed organisation, and a new file of its own a server is still sending
      const studioFiles = await studioOnAFolder(startTenantApp, dialect)
      try {
        // WHEN: it is erased, the bytes land, and it is erased again once that server is given up on
        // THEN: the first run counts one file left, and the second ends with nothing in the folder
        await expectFirstUploadWaitedFor(studioFiles, executeQuery)
      } finally {
        await studioFiles.clean()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-041: erasing is refused while a replacement left halfway names a store out of reach',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a closed organisation, one of whose files a stopped server was replacing on another storage
      const studioFiles = await studioOnAFolder(startTenantApp, dialect)
      try {
        // WHEN: it is erased, then again once the operator has said that storage is emptied
        // THEN: the first run names the storage and deletes nothing, and the second ends
        await expectStoreOfAReplacementNamed(studioFiles, executeQuery)
      } finally {
        await studioFiles.clean()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-030: an export is refused for files out of reach, and names a file that is lost',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: an organisation whose files are in a folder of the operator
      const studioFiles = await studioOnAFolder(startTenantApp, dialect)
      try {
        // WHEN: it is exported with the settings of another folder, then with the right ones, one file lost
        // THEN: the first run writes nothing, and the second writes the ZIP and names the lost file
        await expectExportNeedsTheStore(
          studioFiles,
          await mkdtemp(join(tmpdir(), 'sovrium-organisation-export-'))
        )
      } finally {
        await studioFiles.clean()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-033: no organisation is closed, nor said erased, without its line in the audit log',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an app whose audit log takes no line for now
      const scene = await startTenantApp(studio(), {
        databaseEngine: dialect,
        people: ['ownerA', 'admin'],
      })
      // WHEN: the owner closes hers, then it is erased, each once refused its line and once not
      // THEN: refused, it is still open, then still closed; and each ends with one line
      await expectNoMomentWithoutItsLine(scene, executeQuery)
    }
  )
})

// ─── A record of one organisation linked to another's ─────────────────────

const LINK_TO_PROJECT = {
  type: 'relationship',
  relatedTable: 'projects',
  relationType: 'many-to-one',
  displayField: 'name',
} as const

/** The studio's app, with two more tables linking to a project, each its own way. */
const studioWithLinks = (): AppEncoded =>
  studio({
    tables: [
      ...studio().tables!,
      {
        id: 3,
        name: 'site_visits',
        fields: [
          { id: 1, name: 'purpose', type: 'single-line-text', required: true },
          { id: 2, name: 'project', ...LINK_TO_PROJECT, onDelete: 'cascade' },
        ],
        permissions: MEMBERS,
      },
      {
        id: 4,
        name: 'quotes',
        fields: [
          { id: 1, name: 'reference', type: 'single-line-text', required: true },
          { id: 2, name: 'project', ...LINK_TO_PROJECT, required: true },
        ],
        permissions: MEMBERS,
      },
    ],
  })

/** Erase from the command line, whatever it answers. */
const eraseByCommand = async (scene: TenantScene, app: AppEncoded, { id }: Organization) => {
  const { exitCode, stdout, stderr } = await organizationsCommand(scene, app, [
    'erase',
    id,
    '--yes',
  ])
  return { exitCode, output: `${stdout}\n${stderr}` }
}

/** 031 */
const expectLinksToErasedEmptied = async (scene: TenantScene): Promise<void> => {
  const { ownerA } = scene.people
  const { a, b } = scene.organizations
  const { a: hers, b: theirs } = await fileTwins(scene, 'projects.name', 'Signage')
  // Filed for the second organisation, before the app told the two apart.
  const invoice = { number: 'F-2023-0117', issued_on: yearsAgo(1, 0) }
  await scene.seedRecord('invoices', { ...invoice, project: Number(hers.id) }, b)
  await scene.seedRecord('site_visits', { purpose: 'Measure', project: Number(hers.id) }, b)
  await scene.seedRecord('site_visits', { purpose: 'Install', project: Number(theirs.id) }, b)

  await scene.underTest.close(ownerA, a)
  const { exitCode, output } = await eraseByCommand(scene, studioWithLinks(), a)
  expect(exitCode, output).toBe(0)
  expect(await scene.rows('projects', { id: Number(hers.id) })).toEqual([])
  expect(await scene.rows('projects', { id: Number(theirs.id) })).toHaveLength(1)
  expect(await scene.rows('invoices', { number: invoice.number })).toMatchObject([
    { organization_id: b.id, project: null },
  ])
  expect(await scene.rows('site_visits', { purpose: 'Measure' })).toMatchObject([
    { organization_id: b.id, project: null },
  ])
  // The link to a project of its own is left as it was.
  const [install] = await scene.rows('site_visits', { purpose: 'Install' })
  expect(String(install?.['project'])).toBe(theirs.id)
}

/** 032 */
const expectRequiredLinkStopsErasure = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { ownerA, memberB } = scene.people
  const { a, b } = scene.organizations
  const { projects } = await fillBoth(scene, 'Quoted')
  const references = ['Q-2023-08', 'Q-2023-09']
  for (const reference of references) {
    await scene.seedRecord('quotes', { reference, project: Number(projects.a.id) }, b)
  }
  await scene.underTest.close(ownerA, a)
  const before = await rowsHolding(scene, executeQuery, projects.a.word)

  const stopped = await eraseByCommand(scene, studioWithLinks(), a)
  expect(stopped.exitCode, stopped.output).not.toBe(0)
  expect(stopped.output, 'the table').toContain('quotes')
  expect(stopped.output, 'how many records').toMatch(/\b2\b/)
  expect(await rowsHolding(scene, executeQuery, projects.a.word)).toEqual(before)
  expect(await scene.rows('quotes')).toHaveLength(references.length)

  for (const { id } of await scene.rows('quotes')) {
    const moved = await memberB.request.patch(recordsPath('quotes', String(id)), {
      data: { fields: { project: projects.b.id } },
    })
    expect(moved.status(), await moved.text()).toBe(200)
  }
  const { exitCode, output } = await eraseByCommand(scene, studioWithLinks(), a)
  expect(exitCode, output).toBe(0)
  expect(await scene.rows('projects', { id: Number(projects.a.id) })).toEqual([])
  expect(await scene.rows('quotes')).toHaveLength(references.length)
}

eachDialect('US-ACCOUNT-ORGANIZATION-LIFECYCLE: Links across organisations', (dialect) => {
  test(
    "API-ACCOUNT-ORGANIZATION-LIFECYCLE-031: an erasure empties the links another organisation's records hold, and deletes none of them",
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: an invoice and a visit of the second organisation linked to a project of the first
      const scene = await startTenantApp(studioWithLinks(), {
        databaseEngine: dialect,
        people: ['ownerA'],
      })
      // WHEN: the first is closed and erased
      // THEN: the project is gone, and the invoice and the visit stay, linked to nothing
      await expectLinksToErasedEmptied(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-032: a link its table requires stops the erasure before it deletes anything, and says where',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: two quotes of the second organisation that must name a project, naming one of the first
      const scene = await startTenantApp(studioWithLinks(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'memberB'],
      })
      // WHEN: the first is erased, then again once the quotes name a project of their own
      // THEN: the first time names the quotes and deletes nothing, and the second ends complete
      await expectRequiredLinkStopsErasure(scene, executeQuery)
    }
  )
})

// ─── A computed table that could not be read ──────────────────────────────

/** The studio's app, with a computed table that stops on a project without a date. */
const studioWithPlanning = (): AppEncoded =>
  studio({
    readModels: [
      {
        name: 'planning',
        kind: 'code',
        reads: ['projects'],
        code: `async function execute(context) {
  const { records } = await context.actions.record.list({ table: 'projects' })
  throw new Error('No starting date on ' + records.map(({ name }) => name).join(', '))
}`,
      },
    ],
  })

/** 036 */
const expectFailedReadsGoWithTheirOrganisation = async (scene: TenantScene): Promise<void> => {
  const { ownerA, memberA, memberB, admin } = scene.people
  const { a: hers, b: theirs } = await fileTwins(scene, 'projects.name', 'Undated')
  /** Which of the two projects the history of the computed table names, as staff read it. */
  const named = async (): Promise<readonly string[]> => {
    const history = await admin.request.get('/api/admin/automations/runs?automationName=planning')
    const text = await history.text()
    expect(history.status(), text).toBe(200)
    return [hers.word, theirs.word].filter((word) => text.includes(word))
  }

  for (const reader of [memberA, memberB]) {
    expect((await reader.request.get('/api/read-models/planning')).status()).toBe(500)
  }
  await expect
    .poll(named, { message: 'the failure of each is kept' })
    .toEqual([hers.word, theirs.word])

  await scene.underTest.close(ownerA, scene.organizations.a)
  const { exitCode, output } = await eraseByCommand(
    scene,
    studioWithPlanning(),
    scene.organizations.a
  )
  expect(exitCode, output).toBe(0)
  expect(await named(), 'once the first is erased').toEqual([theirs.word])
}

eachDialect('US-ACCOUNT-ORGANIZATION-LIFECYCLE: Computed tables', (dialect) => {
  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-036: what a computed table said when it could not be read goes with the organisation it was read for',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a computed table that stops on an undated project, one in each organisation
      const scene = await startTenantApp(studioWithPlanning(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'memberB', 'admin'],
      })
      // WHEN: a person of each reads it, then the first organisation is erased
      // THEN: staff read both failures, then that of the other organisation alone
      await expectFailedReadsGoWithTheirOrganisation(scene)
    }
  )
})

// ─── Work going on while an organisation is erased ─────────────────────────

/** Nobody listens there: for the scenes whose job asks no other service. */
const NO_SERVICE = 'http://127.0.0.1:9'

/** The studio with its jobs for all its customers, and a form; `service` hears of each new project when told so. */
const studioAtWork = (service = NO_SERVICE, { tellsIt = false } = {}): AppEncoded =>
  studio({
    tables: studioWithLinks().tables!.map((table) =>
      tellsIt && table.name === 'projects'
        ? {
            ...table,
            webhooks: [{ name: 'to-accounts', url: service, events: ['create'], enabled: true }],
          }
        : table
    ),
    forms: [
      {
        id: 1,
        name: 'project-request',
        title: 'Ask for a project',
        access: { require: ['admin', 'member'] },
        submitTo: { table: 'projects' },
        fields: [{ kind: 'table-field', column: 'name', required: true }],
      },
    ],
    automations: [...studioWithJobs().automations!, ...studioJobs(STUDIO_SECRET, service)],
  })

/** Call one of the studio's jobs. */
const callJob = (scene: TenantScene, name: string, data: Readonly<Record<string, unknown>>) =>
  scene.visitor.post(`/api/automations/${name}/webhook`, {
    data,
    headers: { Authorization: `Bearer ${STUDIO_SECRET}` },
  })

/** The last run of a job, as staff read it. */
const lastRunOf = async ({ people }: TenantScene, name: string): Promise<string> => {
  const { request } = people.admin
  return readText(request, `/api/automations/runs/${await latestRunIdOf(request, name)}`)
}

/** What a step answers once the erasure of its organisation has begun. */
const BEING_ERASED = /names an organisation that is being erased\. Nothing was saved\./

const projectsNamed = async (scene: TenantScene, name: string, { id }: Organization) =>
  (await scene.rows('projects', { name })).filter((row) => row['organization_id'] === id).length

/** Everything filed under an organisation, but the line saying when it closed and was erased. */
const filedUnder = async (scene: TenantScene, organization: Organization) =>
  Object.keys(await scene.countRowsOf(organization)).filter(
    (table) => !table.endsWith('organization_closures')
  )

interface ErasureUnderWay {
  /** Let it go on, and wait for its end: it is erased. */
  readonly end: () => Promise<void>
}

/**
 * Begin erasing a closed organisation of which one project holds a file, and
 * stop inside it: its records are deleted, and the store has not answered about
 * the file yet.
 */
const beginErasing = async (
  scene: TenantScene,
  store: HeldDoor,
  organization: Organization
): Promise<ErasureUnderWay> => {
  store.hold()
  const erasing = backOffice(scene, 'erase-customer', organization.id)
  erasing.catch(() => undefined)
  await store.arrived()
  expect((await asStaffSee(scene, organization))?.status, 'while it is erased').toBe('closed')
  return {
    end: async () => {
      store.release()
      const erased = await erasing
      expect(erased.status(), await erased.text()).toBe(200)
      expect((await asStaffSee(scene, organization))?.status).toBe('erased')
    },
  }
}

/** A project of the first organisation holding a file, and that organisation closed. */
const closeWithAFile = async (scene: TenantScene, name: string): Promise<void> => {
  const { memberA, ownerA } = scene.people
  const { a } = scene.organizations
  const id = String(await scene.seedRecord('projects', { name }, a))
  await attachFile(memberA, { table: 'projects', id, field: 'brief' }, `${name}.txt`, name)
  await scene.underTest.close(ownerA, a)
}

/** 042 */
const expectNoJobWritesWhileErased = async (scene: TenantScene, store: HeldDoor): Promise<void> => {
  const { a, b } = scene.organizations
  await closeWithAFile(scene, 'QuartziteSign')
  const erasure = await beginErasing(scene, store, a)
  const both = [a.id, b.id]

  // One goes on to the next organisation, the other stops where it failed: as its author wrote it.
  const renewed = await callJob(scene, 'plan-renewals', { name: 'Renewal', organizations: both })
  expect(renewed.status(), await renewed.text()).toBe(200)
  const inOrder = await callJob(scene, 'plan-in-order', { name: 'Spring', organizations: both })
  const filed: Record<'a' | 'b', number> = { a: 0, b: 0 }
  for (const key of ['a', 'b'] as const) {
    const brief = await callJob(scene, 'file-brief', {
      name: 'Shop window',
      organization: scene.organizations[key].id,
      path: `briefs/window-${key}.txt`,
      content: `data:text/plain;base64,${Buffer.from('Two spots, one shelf').toString('base64')}`,
    })
    filed[key] = brief.status()
  }
  const said = await lastRunOf(scene, 'plan-renewals')
  await erasure.end()

  expect(await filedUnder(scene, a), 'filed under the erased one').toEqual([])
  expect(said, 'what the step answered').toMatch(BEING_ERASED)
  expect(await projectsNamed(scene, 'Renewal', b), 'the next organisation').toBe(1)
  expect(inOrder.ok(), 'the job that stops at a failure').toBe(false)
  expect(await projectsNamed(scene, 'Spring', b), 'after the failure').toBe(0)
  expect(filed.a, 'the file for the erased one').toBeGreaterThanOrEqual(400)
  expect(filed.b, 'the file for the other').toBe(200)
  expect(await projectsNamed(scene, 'Shop window', b)).toBe(1)
}

/** 043 */
const expectRunForgetsTheErased = async (
  scene: TenantScene,
  service: HeldDoor,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { a, b } = scene.organizations
  const { a: hers, b: theirs } = await fileTwins(scene, 'projects.name', 'Review')
  await scene.underTest.close(scene.people.ownerA, a)
  service.hold()
  const reviews = [a, b].map(({ id }) => callJob(scene, 'review-projects', { organization: id }))
  await expect.poll(service.kept, { message: 'both read, and ask' }).toBe(reviews.length)

  const erased = await backOffice(scene, 'erase-customer', a.id)
  expect(erased.status(), await erased.text()).toBe(200)
  service.release()
  for (const review of reviews) expect((await review).ok()).toBe(true)

  const runs = (word: string) => rowsHolding(scene, executeQuery, word)
  await expect
    .poll(async () => Object.keys(await runs(theirs.word)), { message: 'a run keeps what it read' })
    .toEqual(expect.arrayContaining([expect.stringMatching(/automation_run/)]))
  expect(await runs(hers.word), 'what it read of the erased one').toEqual({})
}

/** What the history keeps of each run of a job, the latest first, as staff read it. */
const runsKeptOf = async ({ people }: TenantScene, name: string): Promise<readonly string[]> => {
  const { request } = people.admin
  const { runs } = await readJson<{
    readonly runs: readonly { readonly id: string; readonly startedAt: string | null }[]
  }>(request, `/api/automations/runs?automationName=${name}`)
  const latestFirst = [...runs].sort((x, y) =>
    String(y.startedAt).localeCompare(String(x.startedAt))
  )
  return Promise.all(latestFirst.map(({ id }) => readText(request, `/api/automations/runs/${id}`)))
}

/** 052 */
const expectCountOverAllForgotten = async (
  scene: TenantScene,
  service: HeldDoor,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { memberB, ownerA } = scene.people
  const { a, b } = scene.organizations
  const { a: hers, b: theirs } = await fileTwins(scene, 'projects.name', 'Tally')
  // One run of each has ended before the erasure: every history holds what it counted.
  expect((await callJob(scene, 'count-projects', {})).ok()).toBe(true)
  expect((await callJob(scene, 'count-of-one', { organization: b.id })).ok()).toBe(true)
  const ours = await memberB.request.post('/api/automations/count-ours/trigger', { data: {} })
  expect(ours.ok(), await ours.text()).toBe(true)
  for (const name of ['count-projects', 'count-of-one', 'count-ours']) {
    await expect
      .poll(async () => (await runsKeptOf(scene, name)).join(), { message: name })
      .toContain(theirs.word)
  }
  expect((await runsKeptOf(scene, 'count-projects')).join()).toContain(hers.word)

  // Another of each job has counted, and waits for the service while the first is erased.
  await scene.underTest.close(ownerA, a)
  service.hold()
  const late = [
    callJob(scene, 'count-projects', {}),
    callJob(scene, 'count-of-one', { organization: b.id }),
  ]
  await expect.poll(service.kept, { message: 'both counted, and ask' }).toBe(late.length)
  const erased = await backOffice(scene, 'erase-customer', a.id)
  expect(erased.status(), await erased.text()).toBe(200)
  service.release()
  for (const run of late) expect((await run).ok()).toBe(true)

  const holding = async (name: string) =>
    (await runsKeptOf(scene, name)).map((run) => run.includes(theirs.word))
  expect(await holding('count-of-one'), 'of the other alone').toEqual([true, true])
  expect(await holding('count-ours'), "the other's own run").toEqual([true])
  expect(await holding('count-projects'), 'over every organisation').toEqual([false, false])
  expect(await rowsHolding(scene, executeQuery, hers.word)).toEqual({})
}

/** 053 */
const expectPauseAfterErasureCancelled = async (
  scene: TenantScene,
  service: HeldDoor
): Promise<void> => {
  const { admin, ownerA } = scene.people
  const { a, b } = scene.organizations
  await fileTwins(scene, 'projects.name', 'Agreed')
  const statusOfLast = async () =>
    (JSON.parse(await lastRunOf(scene, 'agree-review')) as { readonly status: string }).status
  const pending = async () =>
    (
      await readJson<{ readonly approvals: readonly { readonly runId: string }[] }>(
        admin.request,
        '/api/automations/approvals?status=pending'
      )
    ).approvals.length

  await scene.underTest.close(ownerA, a)
  service.hold()
  const reviewing = callJob(scene, 'agree-review', { organization: a.id })
  await service.arrived()
  const erased = await backOffice(scene, 'erase-customer', a.id)
  expect(erased.status(), await erased.text()).toBe(200)
  service.release()
  await reviewing

  await expect.poll(statusOfLast, { message: 'it asks nobody' }).toBe('cancelled')
  expect(await pending(), 'waiting for an answer').toBe(0)

  // The same job for the other organisation waits for its answer.
  await callJob(scene, 'agree-review', { organization: b.id })
  await expect.poll(statusOfLast).toBe('waiting-approval')
  expect(await pending()).toBe(1)
}

/** 044 */
const expectDeliveryUnderWayForgotten = async (
  scene: TenantScene,
  accounts: HeldDoor,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { memberA, memberB, ownerA } = scene.people
  const { a } = scene.organizations
  const file = async ({ request }: ScenePerson, name: string) => {
    const filed = await request.post(recordsPath('projects'), { data: { fields: { name } } })
    expect(filed.status(), await filed.text()).toBe(201)
  }
  accounts.hold()
  await file(memberA, 'QuartziteParcel')
  await accounts.arrived()
  await scene.underTest.close(ownerA, a)
  const erased = await backOffice(scene, 'erase-customer', a.id)
  expect(erased.status(), await erased.text()).toBe(200)

  // Its receiver answers now, then one of the other organisation is sent, whole.
  accounts.release()
  await file(memberB, 'FeldsparParcel')
  const log = '_webhook_deliveries'
  await expect
    .poll(async () => Object.keys(await rowsHolding(scene, executeQuery, 'FeldsparParcel')))
    .toContain(log)
  expect(await rowsHolding(scene, executeQuery, 'QuartziteParcel')).toEqual({})
  expect(await filedUnder(scene, a)).toEqual([])
}

/** 045 */
const expectNothingResentWhileErased = async (
  scene: TenantScene,
  { store, accounts }: { readonly store: HeldDoor; readonly accounts: HeldDoor },
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { a } = scene.organizations
  const { memberA, admin } = scene.people
  const filed = await memberA.request.post(recordsPath('projects'), {
    data: { fields: { name: 'QuartziteBanner' } },
  })
  expect(filed.status(), await filed.text()).toBe(201)
  const delivered = async () => {
    const { deliveries } = await readJson<{
      readonly deliveries: readonly {
        readonly id: number
        readonly status: string
        readonly payload: unknown
      }[]
    }>(admin.request, DELIVERIES)
    return deliveries.find(
      ({ status, payload }) =>
        status === 'success' && JSON.stringify(payload).includes('QuartziteBanner')
    )?.id
  }
  await expect.poll(delivered, { timeout: 20_000 }).toBeDefined()
  const id = await delivered()
  const resend = () => admin.request.post(`${DELIVERIES}/${id}/retry`)
  await closeWithAFile(scene, 'QuartziteSign')
  expect((await resend()).status(), 'closed').toBe(200)

  const erasure = await beginErasing(scene, store, a)
  const sent = accounts.asked()
  const refused = await resend()
  const sentSince = accounts.asked() - sent
  await erasure.end()

  expect(refused.status(), 'while it is erased').toBe(404)
  expect(sentSince, 'messages sent').toBe(0)
  expect(await rowsHolding(scene, executeQuery, 'QuartziteBanner')).toEqual({})
}

const formsBegun = (output: string): number =>
  output.split('POST /api/forms/:name/submissions').length - 1

/** 046 */
const expectLateWriteKeepsNothing = async (
  scene: TenantScene,
  serverOutput: ServerFixtures['serverOutput'],
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { memberA, ownerA } = scene.people
  const { a, b } = scene.organizations

  // A member's answers begin to arrive while the organisation is open, and end once it is erased.
  const { cookies } = await memberA.request.storageState()
  const before = formsBegun(serverOutput())
  const sending = beginSendingAnswers(
    new URL('/api/forms/project-request/submissions', scene.server.url).href,
    { name: 'QuartziteLateRequest' },
    cookies.map(({ name, value }) => `${name}=${value}`).join('; ')
  )
  await expect.poll(() => formsBegun(serverOutput())).toBeGreaterThan(before)
  await scene.underTest.close(ownerA, a)
  const erased = await backOffice(scene, 'erase-customer', a.id)
  expect(erased.status(), await erased.text()).toBe(200)
  const { status, body } = await sending.finish()

  expect(await filedUnder(scene, a), 'filed under the erased one').toEqual([])
  expect(await rowsHolding(scene, executeQuery, 'QuartziteLateRequest')).toEqual({})
  expect(status, body).toBe(404)

  // Two connections writing at once: SQLite writes one transaction at a time.
  if (scene.dialect !== 'postgres') return
  await closeOver(scene, b)
}

/** 046, on PostgreSQL: the job's row is on its way to the database when the erasure is asked for. */
const closeOver = async (scene: TenantScene, organization: Organization): Promise<void> => {
  const closed = await backOffice(scene, 'close-customer', organization.id)
  expect(closed.status(), await closed.text()).toBe(200)
  const writing = await stopWritesOn(scene.server.databaseUrl!, 'INSERT', 'public.projects')
  const job = callJob(scene, 'plan-renewals', {
    name: 'Halfway written',
    organizations: [organization.id],
  })
  await writing.reached()
  const erasing = backOffice(scene, 'erase-customer', organization.id)
  await writing.answeredOrWaits(erasing)
  await writing.release()
  expect((await job).status()).toBe(200)
  const erased = await erasing
  expect(erased.status(), await erased.text()).toBe(200)
  expect(await filedUnder(scene, organization), 'written across the erasure').toEqual([])
}

/** 047 */
const expectUnfinishedStaysShut = async (studioFiles: StudioOnAFolder): Promise<void> => {
  const { scene, files: folder, run } = studioFiles
  const { a, b } = scene.organizations
  const { files } = await fillBoth(scene, 'Unended')
  await scene.underTest.close(scene.people.ownerA, a)
  const storeAnswers = await refuseByteDelete(folder, files.a.brief)
  const stopped = await run('erase', a.id, '--yes')
  expect(stopped.exitCode, stopped.output).not.toBe(0)
  expect((await asStaffSee(scene, a))?.status, 'to staff').toBe('closed')

  const renewed = await callJob(scene, 'plan-renewals', {
    name: 'After a stop',
    organizations: [a.id, b.id],
  })
  expect(renewed.status(), await renewed.text()).toBe(200)
  const said = await lastRunOf(scene, 'plan-renewals')
  await storeAnswers()

  expect(await projectsNamed(scene, 'After a stop', a), 'in the one half erased').toBe(0)
  expect(said, 'what the step answered').toMatch(BEING_ERASED)
  expect(await projectsNamed(scene, 'After a stop', b), 'in the other').toBe(1)
  const ended = await run('erase', a.id, '--yes')
  expect(ended.exitCode, ended.output).toBe(0)
  expect((await asStaffSee(scene, a))?.status).toBe('erased')
}

/** 048 */
const expectRefusedErasureShutsNothing = async (studioFiles: StudioOnAFolder): Promise<void> => {
  const { scene, run, runElsewhere } = studioFiles
  const { a, b } = scene.organizations
  const { projects } = await fillBoth(scene, 'Refused')
  await scene.underTest.close(scene.people.ownerA, a)
  const expectStillWritten = async (name: string) => {
    const made = await callJob(scene, 'plan-in-order', { name, organizations: [a.id, b.id] })
    expect(made.status(), `${name}: ${await made.text()}`).toBe(200)
    for (const one of [a, b]) expect(await projectsNamed(scene, name, one), name).toBe(1)
  }

  const outOfReach = await runElsewhere('erase', a.id, '--yes')
  expect(outOfReach.exitCode, outOfReach.output).not.toBe(0)
  await expectStillWritten('After the store was missed')

  const quote = await scene.seedRecord(
    'quotes',
    { reference: 'Q-2025-31', project: Number(projects.a.id) },
    b
  )
  const linked = await run('erase', a.id, '--yes')
  expect(linked.exitCode, linked.output).not.toBe(0)
  expect(linked.output).toContain('quotes')
  await expectStillWritten('After the quote was found')

  const { memberB } = scene.people
  const moved = await memberB.request.patch(recordsPath('quotes', String(quote)), {
    data: { fields: { project: projects.b.id } },
  })
  expect(moved.status(), await moved.text()).toBe(200)
  const ended = await run('erase', a.id, '--yes')
  expect(ended.exitCode, ended.output).toBe(0)
}

/** 049 */
const expectJobErasesWhatItWroteIn = async (scene: TenantScene): Promise<void> => {
  const { a, b } = scene.organizations
  await fileTwins(scene, 'projects.name', 'Books')
  const closed = await backOffice(scene, 'close-customer', a.id)
  expect(closed.status(), await closed.text()).toBe(200)
  const ended = await callJob(scene, 'close-the-books', {
    name: 'Last project',
    organization: a.id,
    next: b.id,
  })
  expect(ended.status(), await ended.text()).toBe(200)
  expect((await asStaffSee(scene, a))?.status).toBe('erased')
  expect(await scene.rows('projects', { organization_id: a.id })).toEqual([])
  expect(await projectsNamed(scene, 'Last project', b), 'the step after the erasure').toBe(1)
}

eachDialect('US-ACCOUNT-ORGANIZATION-LIFECYCLE: Work during an erasure', (dialect) => {
  const ON_THE_DOORS = {
    databaseEngine: dialect,
    mode: 'spawn',
    people: ['ownerA', 'memberA', 'memberB', 'admin'],
  } as const satisfies TenantAppOptions
  const REACHES_THE_DOORS = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' }

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-042: a job that writes in an organisation being erased is refused there, writes in the others, and leaves nothing',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, storage }) => {
      const store = await openHeldStoreDeletes(storage.getEnv().STORAGE_S3_ENDPOINT!)
      try {
        // GIVEN: a closed organisation whose erasure has begun and waits for its file store
        const scene = await startTenantApp(studioAtWork(), {
          ...ON_THE_DOORS,
          useStorage: true,
          env: { STORAGE_S3_ENDPOINT: store.url },
        })
        // WHEN: jobs file a project and a file in it and in the other, then the erasure ends
        // THEN: nothing is filed under it, each step said why, and the other has its own
        await expectNoJobWritesWhileErased(scene, store)
      } finally {
        await store.close()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-043: a run that read an organisation before its erasure and ends after it keeps nothing it read',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      const service = await openHeldService()
      try {
        // GIVEN: two runs that read the projects of an organisation each, and wait for a service
        const scene = await startTenantApp(studioAtWork(service.url), {
          ...ON_THE_DOORS,
          env: REACHES_THE_DOORS,
        })
        // WHEN: the first organisation is erased, and the service answers
        // THEN: the run history holds the projects of the second, and no word of the first
        await expectRunForgetsTheErased(scene, service, executeQuery)
      } finally {
        await service.close()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-044: a delivery already sent when its organisation is erased is kept nowhere',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      const accounts = await openHeldService()
      try {
        // GIVEN: a message about a project, which its receiver has and has not answered
        const scene = await startTenantApp(studioAtWork(accounts.url, { tellsIt: true }), {
          ...ON_THE_DOORS,
          env: REACHES_THE_DOORS,
        })
        // WHEN: the organisation is closed and erased, and the receiver answers
        // THEN: no log keeps that message, and that of the other organisation is there
        await expectDeliveryUnderWayForgotten(scene, accounts, executeQuery)
      } finally {
        await accounts.close()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-045: an administrator resends nothing of an organisation being erased',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery, storage }) => {
      const store = await openHeldStoreDeletes(storage.getEnv().STORAGE_S3_ENDPOINT!)
      const accounts = await openHeldService()
      try {
        // GIVEN: a message delivered, resent once its organisation is closed
        const scene = await startTenantApp(studioAtWork(accounts.url, { tellsIt: true }), {
          ...ON_THE_DOORS,
          useStorage: true,
          env: { ...REACHES_THE_DOORS, STORAGE_S3_ENDPOINT: store.url },
        })
        // WHEN: she asks again while the organisation is being erased
        // THEN: it answers 404, nothing is sent, and nothing of it is kept
        await expectNothingResentWhileErased(scene, { store, accounts }, executeQuery)
      } finally {
        await store.close()
        await accounts.close()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-046: a write begun before an erasure and ending after it is refused or removed',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery, serverOutput }) => {
      // GIVEN: a member sending a form while her organisation is open
      const scene = await startTenantApp(studioAtWork(), ON_THE_DOORS)
      // WHEN: the organisation is closed and erased before the rest of her answers arrives
      // THEN: they are refused and nothing is kept, nor of a job writing as the erasure begins
      await expectLateWriteKeepsNothing(scene, serverOutput, executeQuery)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-047: an organisation whose erasure stopped before its end is written in no more',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      const studioFiles = await studioOnAFolder(startTenantApp, dialect, { app: studioAtWork() })
      try {
        // GIVEN: an erasure that ended with a file still in the store
        // WHEN: a job files a project in each organisation
        // THEN: the half erased one refuses it, the other has it, and the next erasure ends
        await expectUnfinishedStaysShut(studioFiles)
      } finally {
        await studioFiles.clean()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-048: an erasure refused before it deletes anything leaves the jobs writing in the closed organisation',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      const studioFiles = await studioOnAFolder(startTenantApp, dialect, { app: studioAtWork() })
      try {
        // GIVEN: a closed organisation
        // WHEN: its erasure is refused for a store out of reach, then for a link another requires
        // THEN: after each refusal a job still files a project there, and in the other
        await expectRefusedErasureShutsNothing(studioFiles)
      } finally {
        await studioFiles.clean()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-049: a job erases an organisation it wrote in just before, and goes on with the next one',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a closed organisation, and a job filing its last project before erasing it
      const scene = await startTenantApp(studioAtWork(), {
        databaseEngine: dialect,
        people: ['admin'],
      })
      // WHEN: the job runs
      // THEN: it ends, the organisation is erased with that project, and the next one has its own
      await expectJobErasesWhatItWroteIn(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-052: a run that counted across every organisation keeps nothing once one is erased, and one that counted in another keeps it',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp, executeQuery }) => {
      const service = await openHeldService()
      try {
        // GIVEN: a job counting the projects of all, one those of the second, and a run of its own
        const scene = await startTenantApp(studioAtWork(service.url), {
          ...ON_THE_DOORS,
          env: REACHES_THE_DOORS,
        })
        // WHEN: the first organisation is erased, before the end of some and after that of others
        // THEN: the count over all is kept nowhere, and those of the second alone are all there
        await expectCountOverAllForgotten(scene, service, executeQuery)
      } finally {
        await service.close()
      }
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-053: a run that read an organisation and pauses after its erasure is cancelled',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      const service = await openHeldService()
      try {
        // GIVEN: a run that read the projects of an organisation, and will ask for an approval
        const scene = await startTenantApp(studioAtWork(service.url), {
          ...ON_THE_DOORS,
          env: REACHES_THE_DOORS,
        })
        // WHEN: the organisation is erased before the run asks
        // THEN: the run is cancelled and asks nobody, and the same job for another one waits
        await expectPauseAfterErasureCancelled(scene, service)
      } finally {
        await service.close()
      }
    }
  )
})

// ─── Files of a public bucket ─────────────────────────────────────────────

const posterField = (id: number) =>
  ({ id, name: 'poster', type: 'single-attachment', bucket: 'posters' }) as const

/** The studio's app, whose projects and shared catalogue take pictures from a public bucket. */
const studioWithPosters = (): AppEncoded => {
  const { auth, buckets, tables } = studio()
  return studio({
    auth: { ...auth!, organizations: { creation: 'members', sharedTables: ['catalogue'] } },
    buckets: [
      ...buckets!,
      { name: 'posters', public: true, permissions: { upload: 'authenticated' } },
    ],
    tables: [
      ...tables!.map((table) =>
        table.name === 'projects' ? { ...table, fields: [...table.fields, posterField(5)] } : table
      ),
      {
        id: 3,
        name: 'catalogue',
        fields: [
          { id: 1, name: 'model', type: 'single-line-text', required: true },
          posterField(2),
        ],
        permissions: {
          read: 'authenticated',
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        },
      },
    ],
  })
}

/** 050 */
const expectOnlyItsOwnFilesNamed = async (scene: TenantScene): Promise<void> => {
  const { ownerA, admin } = scene.people
  const { a } = scene.organizations
  const hang = async ({ request }: ScenePerson, name: string): Promise<string> => {
    const hung = await request.post('/api/buckets/posters/files', {
      multipart: { file: { name, mimeType: 'image/png', buffer: makeTestPng(40, 20) } },
    })
    expect(hung.status(), await hung.text()).toBe(201)
    return ((await hung.json()) as { readonly key: string }).key
  }
  const served = async (key: string) => {
    const path = `/api/buckets/posters/files/${encodeURIComponent(key)}`
    return {
      visitor: (await scene.visitor.get(path)).status(),
      staff: (await admin.request.get(path)).status(),
    }
  }
  const open = { visitor: 200, staff: 200 }

  const newcomer = await scene.addPerson('newcomer')
  const sentBefore = await hang(newcomer, 'shop-front.png')
  const ofStaff = await hang(admin, 'opening-hours.png')
  const shown = await hang(admin, 'enamel-sign.png')
  const listed = await admin.request.post(recordsPath('catalogue'), {
    data: { fields: { model: 'Enamel sign', poster: shown } },
  })
  expect(listed.status(), await listed.text()).toBe(201)

  await scene.addMember(a, newcomer, 'member')
  await scene.workIn(newcomer, a)
  const file = (name: string, poster: string) =>
    newcomer.request.post(recordsPath('projects'), { data: { fields: { name, poster } } })
  const sentAgain = await hang(newcomer, 'shop-front.png')
  for (const [name, key] of [
    ['Shop front', sentAgain],
    ['Sign above the door', shown],
  ] as const) {
    const accepted = await file(name, key)
    expect(accepted.status(), `${name}: ${await accepted.text()}`).toBe(201)
  }

  const unknown = await file('Unknown', '0000-no-such-poster.png')
  expect(unknown.status()).toBe(400)
  const refusal = await unknown.text()
  for (const [whose, key] of Object.entries({ sentBefore, ofStaff })) {
    expect(await served(key), `${whose}, read`).toEqual(open)
    const refused = await file(whose, key)
    expect({ status: refused.status(), body: await refused.text() }, whose).toEqual({
      status: 400,
      body: refusal,
    })
  }

  await scene.underTest.close(ownerA, a)
  await scene.underTest.erase(a)
  expect(await served(sentAgain), 'of the erased one').toEqual({ visitor: 404, staff: 404 })
  expect(await served(shown), 'of the catalogue').toEqual(open)
}

/** The studio's app, with the clean-up its office runs from the command line. */
const studioClearingPosters = (): AppEncoded => ({
  ...studioWithPosters(),
  automations: [
    {
      name: 'clear-poster',
      organizations: 'all',
      trigger: { type: 'manual', requiredRole: 'admin' },
      actions: [
        {
          name: 'clear',
          type: 'file',
          operator: 'delete',
          props: { key: '{{trigger.data.poster}}' },
        },
      ],
    },
  ],
})

/** 051 */
const expectDeletedPicturesGoneAtOnce = async (scene: TenantScene): Promise<void> => {
  const { ownerA, ownerB, admin } = scene.people
  const { a } = scene.organizations
  const hang = async ({ request }: ScenePerson, name: string) => {
    const hung = await request.post('/api/buckets/posters/files', {
      multipart: { file: { name, mimeType: 'image/png', buffer: makeTestPng(40, 20) } },
    })
    expect(hung.status(), await hung.text()).toBe(201)
    return ((await hung.json()) as { readonly key: string }).key
  }
  /** Whole and in a smaller size, to somebody with no account and to staff. */
  const statuses = async (key: string) => {
    const path = `/api/buckets/posters/files/${encodeURIComponent(key)}`
    const [visitor, staff] = [scene.visitor, admin.request]
    return {
      visitor: [
        (await visitor.get(path)).status(),
        (await visitor.get(`${path}?width=10&format=png`)).status(),
      ],
      staff: [
        (await staff.get(path)).status(),
        (await staff.get(`${path}?width=10&format=png`)).status(),
      ],
    }
  }
  const stored = (key: string) => scene.rows('system.file_storage_metadata', { key })
  const open = { visitor: [200, 200], staff: [200, 200] }
  const gone = { visitor: [404, 404], staff: [404, 404] }

  const hers = await hang(ownerA, 'quartzite.png')
  const cleared = await hang(ownerB, 'feldspar.png')
  const theirs = await hang(ownerB, 'basalt.png')
  const nobodys = await hang(admin, 'opening-hours.png')
  for (const [whose, key] of Object.entries({ hers, cleared, theirs, nobodys })) {
    expect(await statuses(key), `${whose}, at first`).toEqual(open)
  }

  const folder = await mkdtemp(join(tmpdir(), 'sovrium-clear-poster-'))
  try {
    const config = join(folder, 'app.json')
    const input = join(folder, 'input.json')
    await writeFile(config, JSON.stringify(studioClearingPosters()))
    await writeFile(input, JSON.stringify({ trigger: { poster: cleared } }))
    const { exitCode, stdout, stderr } = await captureCliCommand(
      'automations',
      ['test', 'clear-poster', config, '--input', input],
      { env: installEnvOf(scene.server), timeout: 90_000 }
    )
    expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
  expect(await stored(cleared), 'the file cleared').toEqual([])
  expect(await statuses(cleared), 'cleared by a command').toEqual(gone)

  // Closed, its picture is refused already, but to staff.
  await scene.underTest.close(ownerA, a)
  expect(await statuses(hers), 'of the closed one').toEqual({ ...open, visitor: gone.visitor })
  await scene.underTest.erase(a)
  expect(await stored(hers), 'the file of the erased one').toEqual([])
  expect(await statuses(hers), 'of the erased one').toEqual(gone)

  for (const [whose, key] of Object.entries({ theirs, nobodys })) {
    expect(await statuses(key), `${whose}, at the end`).toEqual(open)
  }
}

eachDialect('US-ACCOUNT-ORGANIZATION-LIFECYCLE: Files of a public bucket', (dialect) => {
  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-050: a record of an organisation names only its own files, or one a shared record shows',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: a public bucket with a picture sent by a person before she joined, one of staff, and one of the shared catalogue
      const scene = await startTenantApp(studioWithPosters(), {
        databaseEngine: dialect,
        people: ['ownerA', 'admin'],
      })
      // WHEN: once in the organisation she names each in a project, sends hers again, and the organisation is erased
      // THEN: the first two are refused as an unknown file, hers goes with the organisation, and the catalogue keeps its own
      await expectOnlyItsOwnFilesNamed(scene)
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-051: a public picture deleted by a command, alone or with its erased organisation, answers 404 at once on the running server',
    { tag: ['@spec', '@domain:account'] },
    async ({ startTenantApp }) => {
      // GIVEN: pictures of two organisations and of staff in a public bucket, each already served, whole and in a smaller size
      const scene = await startTenantApp(studioClearingPosters(), {
        databaseEngine: dialect,
        people: ['ownerA', 'ownerB', 'admin'],
      })
      // WHEN: a command deletes one of the second organisation, then the first is closed and erased from the command line
      // THEN: both answer 404 to everybody at once, and the others are served as before
      await expectDeletedPicturesGoneAtOnce(scene)
    }
  )
})

test.describe('US-ACCOUNT-ORGANIZATION-LIFECYCLE: What an app may not declare', () => {
  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-014: validate refuses the close, erase and list steps in an automation serving one organisation',
    { tag: ['@spec', '@domain:account'] },
    async () => {
      // GIVEN: automations listing, closing and erasing organisations
      // WHEN: none declares that it serves every organisation, directly, in a loop or through a reusable action
      // THEN: each is refused, and those declaring it are accepted
      await expectStepsReservedToJobs()
    }
  )

  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-015: validate refuses a legal keep beside a retention, on a shared table, or on a field that is no date',
    { tag: ['@spec', '@domain:account'] },
    async () => {
      // GIVEN: a table keeping its invoices ten years
      // WHEN: it also declares a retention, counts from a text, requires a link to a table keeping nothing, is shared, or serves no organisations
      // THEN: each is refused, saying why; on the invoices of each organisation it is accepted
      await expectLegalKeepMakesSense()
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

eachDialect('API-ACCOUNT-ORGANIZATION-LIFECYCLE-REGRESSION', (dialect) => {
  test(
    'API-ACCOUNT-ORGANIZATION-LIFECYCLE-REGRESSION: customers export, close and are erased while the others work on, and an invoice stays for staff until its date',
    { tag: ['@regression', '@domain:account'] },
    async ({
      startTenantApp,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      request,
      page,
      storage,
      serverOutput,
    }) => {
      test.setTimeout(720_000)

      const scene =
        await test.step('Setup: the app of a design studio, closing and erasing by itself', () =>
          startTenantApp(studioWithJobs(), {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['admin'],
            // Each step signs its own people up: more in a minute than the ceiling lets one address.
            env: { MCP_ENABLED: 'true', RATE_LIMIT_WINDOW_SECONDS: '1' },
          }))

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-001: an export', async () => {
        await expectOneDownloadOfHers(await recast(scene, 'export'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-002: a closure by its name', async () => {
        await expectClosedByItsName(await recast(scene, 'name'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-003: every way in', async () => {
        await expectAccessEndsAtOnce(await recast(scene, 'access'), page)
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-004: a person of two', async () => {
        await expectOtherOrganizationStays(await recast(scene, 'two'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-005: staff after a closure', async () => {
        await expectStaffKeepReading(await recast(scene, 'staff'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-006: a closure by an automation', async () => {
        await expectClosedByAnAutomation(await recast(scene, 'unattended'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-007: a daily erasure', async () => {
        await expectErasedAfterThirtyDays(await recast(scene, 'daily'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-008: an open one, and one erased twice', async () => {
        await expectOnlyAClosedOneErased(await recast(scene, 'early'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-009: what is left', async () => {
        await expectNothingLeftBehind(await recast(scene, 'gone'), executeQuery)
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-010: accounts', async () => {
        await expectAccountsRemain(await recast(scene, 'accounts'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-011: an invoice the law keeps', async () => {
        await expectInvoiceKeptForStaff(await recast(scene, 'ledger'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-013: an erasure stopped halfway', async () => {
        await expectErasureTakenUpAgain(await recast(scene, 'halted'), executeQuery)
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-017: a last owner', async () => {
        await expectLastOwnerStays(await recast(scene, 'owner', { oneOwner: true }))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-018: the audit log', async () => {
        await expectLinesInTheAuditLog(await recast(scene, 'audit'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-012: a kept invoice on its day', async () => {
        await expectKeptUntilItsDate(await recast(scene, 'date'), executeQuery)
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-033: no moment without its line', async () => {
        await expectNoMomentWithoutItsLine(await recast(scene, 'unwritten'), executeQuery)
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-016: the command line', async () => {
        const folder = await mkdtemp(join(tmpdir(), 'sovrium-organisation-export-'))
        await expectCommandsDoTheSame(await recast(scene, 'shell'), folder)
        await expectAssignGivesOlderRecords(dialect, {
          startServerWithSchema,
          createAuthenticatedUser,
          executeQuery,
          request,
        })
      })

      const linked = await test.step('Setup: the studio linking across organisations', () =>
        startTenantApp(studioWithLinks(), {
          databaseEngine: dialect,
          freshDatabase: true,
          people: ['admin'],
          env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
        }))

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-031: links to the erased one', async () => {
        await expectLinksToErasedEmptied(await recast(linked, 'linked'))
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-032: a link its table requires', async () => {
        await expectRequiredLinkStopsErasure(await recast(linked, 'quoted'), executeQuery)
      })

      const planned = await test.step('Setup: the studio with a planning it cannot draw', () =>
        startTenantApp(studioWithPlanning(), {
          databaseEngine: dialect,
          freshDatabase: true,
          people: ['ownerA', 'memberA', 'memberB', 'admin'],
          env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
        }))

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-036: what a computed table said', async () => {
        await expectFailedReadsGoWithTheirOrganisation(planned)
      })

      const pictures =
        await test.step('Setup: the studio hanging its pictures in a public bucket', () =>
          startTenantApp(studioClearingPosters(), {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['ownerA', 'admin'],
            env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
          }))

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-050: files of a public bucket', async () => {
        await expectOnlyItsOwnFilesNamed(pictures)
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-051: a picture deleted by a command', async () => {
        await expectDeletedPicturesGoneAtOnce(await recast(pictures, 'pictures'))
      })

      const onAFolder =
        await test.step('Setup: the studio with its jobs, keeping its files in a folder', () =>
          studioOnAFolder(startTenantApp, dialect, {
            app: studioAtWork(),
            freshDatabase: true,
            env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
          }))

      const castOnAFolder = async (subject: string): Promise<StudioOnAFolder> => ({
        ...onAFolder,
        scene: await recast(onAFolder.scene, subject),
      })
      const archives = await mkdtemp(join(tmpdir(), 'sovrium-organisation-archives-'))
      try {
        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-028: an erasure without the store', async () => {
          await expectErasureNeedsTheStore(await castOnAFolder('stored'))
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-029: a file that stays', async () => {
          await expectErasureSaysWhatIsLeft(await castOnAFolder('stuck'))
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-038: a file that stays past the sweep', async () => {
          await expectFileLeftNeverForgotten(await castOnAFolder('halfway'), executeQuery)
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-039: a file still being replaced', async () => {
          await expectReplacementUnderWayWaitedFor(await castOnAFolder('replacing'), executeQuery)
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-040: a file still being stored', async () => {
          await expectFirstUploadWaitedFor(await castOnAFolder('arriving'), executeQuery)
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-041: a replacement on a store out of reach', async () => {
          await expectStoreOfAReplacementNamed(await castOnAFolder('moved'), executeQuery)
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-047: an erasure that stopped', async () => {
          await expectUnfinishedStaysShut(await castOnAFolder('unended'))
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-048: an erasure refused at its start', async () => {
          await expectRefusedErasureShutsNothing(await castOnAFolder('refused'))
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-049: a job erasing what it wrote in', async () => {
          await expectJobErasesWhatItWroteIn((await castOnAFolder('books')).scene)
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-030: an export without the store', async () => {
          await expectExportNeedsTheStore(await castOnAFolder('exported'), archives)
        })
      } finally {
        await rm(archives, { recursive: true, force: true })
        await onAFolder.clean()
      }

      const store = await openHeldStoreDeletes(storage.getEnv().STORAGE_S3_ENDPOINT!)
      const service = await openHeldService()
      try {
        const inFrontOfDoors = (app: AppEncoded) =>
          startTenantApp(app, {
            databaseEngine: dialect,
            freshDatabase: true,
            mode: 'spawn',
            people: ['admin'],
            useStorage: true,
            env: {
              STORAGE_S3_ENDPOINT: store.url,
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
              RATE_LIMIT_WINDOW_SECONDS: '1',
            },
          })

        const onTheDoors =
          await test.step('Setup: the studio with its jobs, in front of a store and a service that can be held', () =>
            inFrontOfDoors(studioAtWork(service.url)))

        // First on this app: a count begun within seconds of another's erasure is forgotten too.
        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-052: a count over every one', async () => {
          await expectCountOverAllForgotten(
            await recast(onTheDoors, 'counted'),
            service,
            executeQuery
          )
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-042: jobs writing as it is erased', async () => {
          await expectNoJobWritesWhileErased(await recast(onTheDoors, 'erasing'), store)
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-046: a write ending after it', async () => {
          const late = await recast(onTheDoors, 'overtaken')
          await expectLateWriteKeepsNothing(late, serverOutput, executeQuery)
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-043: a run that read it and ends after', async () => {
          const reviewed = await recast(onTheDoors, 'reviewed')
          await expectRunForgetsTheErased(reviewed, service, executeQuery)
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-053: a run that pauses after it', async () => {
          await expectPauseAfterErasureCancelled(await recast(onTheDoors, 'agreed'), service)
        })

        const telling =
          await test.step('Setup: the same studio, telling its accounts of each project', () =>
            inFrontOfDoors(studioAtWork(service.url, { tellsIt: true })))

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-044: a message already sent', async () => {
          await expectDeliveryUnderWayForgotten(
            await recast(telling, 'told'),
            service,
            executeQuery
          )
        })

        await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-045: a message sent once more', async () => {
          await expectNothingResentWhileErased(
            await recast(telling, 'resent'),
            { store, accounts: service },
            executeQuery
          )
        })
      } finally {
        await service.close()
        await store.close()
      }

      // What `sovrium validate` says does not depend on the database: asked once.
      if (dialect === 'postgres') return

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-014: who may close and erase', async () => {
        await expectStepsReservedToJobs()
      })

      await test.step('API-ACCOUNT-ORGANIZATION-LIFECYCLE-015: what may be kept', async () => {
        await expectLegalKeepMakesSense()
      })
    }
  )
})
