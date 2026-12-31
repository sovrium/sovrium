/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { eachDialect, expect, test } from '@/specs/fixtures'
import { McpTestHelper, asApiKey } from '@/specs/fixtures/mcp'
import { generatePkcePair } from '@/specs/fixtures/oauth'
import { sqlFor } from '@/specs/helpers/account-erasure'
import {
  checkingServerEnv,
  expectInstanceReleaseStatus,
  FAKE_VERSION,
  freshHome,
  SESSION_ADVISORY,
  startReleaseServer,
} from '@/specs/helpers/release-host'
import { readJson, readText } from '@/specs/helpers/two-organizations'
import {
  askConsent,
  connectClient,
  endMembershipInDatabase,
} from '../../authentication/_organizations'
import { workPortal } from './_organization-portal'
import { sendAgreement } from './_organization-portal-acts'
import { PRINTER } from './_organization-printer'
import {
  ASKED_BY_HER,
  EVERY_PASSAGE,
  MCP_ON,
  connectWith,
  fileAs,
  recordsOf,
  uploadDocument,
} from './_organization-printer-acts'
import type { AppEncoded } from '@/domain/models/app'
import type { AiTestHelper } from '@/specs/fixtures/ai'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { SceneKey, ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for a key that names one organisation
 *
 * User Story: US-TABLES-PERMISSIONS-ORGANIZATION-KEY
 * Source: docs/user-stories/as-developer/tables/permissions/organization-key.md
 *
 * An administrator reads the whole console. A key she makes for one
 * organisation reads that one alone, there and in the tools of an assistant,
 * and gets 404 for what cannot be told apart. Each criterion asks the same
 * address signed in too, which still answers with both.
 */

/** 052. One request of hers, then five hundred newer ones of the first organisation. */
const expectListNotFilledByTheOther = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { ownerA, adminOwner } = scene.people
  const hers = await sendAgreement(scene, adminOwner, 'FeldsparWarranty')
  const theirs = await sendAgreement(scene, ownerA, 'QuartziteWarranty')
  const key = await scene.underTest.mintKey(adminOwner, { organization: scene.organizations.b.id })
  const listedRequests = async () => {
    const { requests } = await readJson<{ readonly requests: readonly { readonly id: string }[] }>(
      key.request,
      '/api/admin/signatures'
    )
    return requests.map(({ id }) => id)
  }
  expect(await listedRequests(), 'one of each').toEqual([hers])
  const { sys } = sqlFor(scene.dialect)
  const copied =
    'flow_name, table_name, record_id, status, signing_order, statements, created_at, organization_id'
  const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => `SELECT ${digit} AS n`)
  const ten = `(${digits.join(' UNION ALL ')})`
  await executeQuery(
    `INSERT INTO ${sys('signature_requests')} (id, ${copied})
     SELECT 'sent-' || hundreds.n || '-' || tens.n || '-' || ones.n, ${copied}
     FROM ${sys('signature_requests')} sent
     CROSS JOIN ${ten} hundreds CROSS JOIN ${ten} tens CROSS JOIN ${ten} ones
     WHERE sent.id = '${theirs}' AND hundreds.n < 5`
  )
  expect(await listedRequests(), 'five hundred later').toEqual([hers])
}

/** The answers she sent and the conversations she had, by id. */
const tracesLeftBy = async (scene: TenantScene, { userId }: ScenePerson) =>
  [
    ...(await scene.rows('system.form_submissions', { submitter_user_id: userId })),
    ...(await scene.rows('system.ai_conversations', { user_id: userId })),
  ].map((row) => String(row['id']))

/** Send the bill of a customer and ask the assistant a question, as one of its people. */
const leaveTraces = async (
  scene: TenantScene,
  person: ScenePerson,
  word: string
): Promise<readonly string[]> => {
  const before = await tracesLeftBy(scene, person)
  const sent = await person.request.post('/api/forms/bill/submissions', {
    data: { number: `${word} F-2026-401` },
  })
  expect(sent.status(), await sent.text()).toBeLessThan(300)
  const asked = await person.request.post('/api/ai/agents/front-desk/chat', {
    data: { message: `Is ${word} ready?`, sessionId: crypto.randomUUID() },
  })
  expect(asked.status(), await asked.text()).toBe(200)
  const ids = (await tracesLeftBy(scene, person)).filter((id) => !before.includes(id))
  expect(ids, `an answer and a conversation of ${word}`).toHaveLength(2)
  return ids
}

/** 019 */
const expectConsoleOfOneForItsKey = async (scene: TenantScene, ai: AiTestHelper): Promise<void> => {
  const { memberA, memberB, adminOwner } = scene.people
  await ai.seedResponse('ready', 'It leaves the press on Tuesday')
  const [answerA = '', talkA = ''] = await leaveTraces(scene, memberA, 'Quartzite')
  const [answerB = '', talkB = ''] = await leaveTraces(scene, memberB, 'Feldspar')
  const roads = {
    'the answers of a form': ['/api/admin/forms/bill/submissions?limit=100', answerA, answerB],
    'the search': ['/api/admin/search?q=Quotation&limit=50', answerA, answerB],
    'the conversations': ['/api/admin/agents/front-desk/conversations?limit=100', talkA, talkB],
  } as const
  const key = await scene.underTest.mintKey(adminOwner, { organization: scene.organizations.b.id })
  for (const [road, [path, theirs, hers]] of Object.entries(roads)) {
    // Signed in, she reads the answers of both.
    const seen = async () => (await adminOwner.request.get(path)).text()
    await expect.poll(seen, { message: `${road}, signed in` }).toContain(theirs)
    expect(await seen(), `${road}, signed in`).toContain(hers)
    // Her key names one organisation: it may be refused the road, never answered the other's.
    const answered = await (await key.request.get(path)).text()
    expect(answered, `${road}, by her key`).not.toContain(theirs)
  }
}

/** A key of hers naming no organisation, kept from before the app served several. */
const unnamedKeyOf = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  person: ScenePerson
): Promise<SceneKey> => {
  const key = await scene.underTest.mintKey(person)
  const { rowCount } = await executeQuery(
    `UPDATE ${sqlFor(scene.dialect).auth('api_key')} SET organization_id = NULL, scope = NULL WHERE id = '${key.id}'`
  )
  expect(rowCount, 'the key is as before').toBe(1)
  return key
}

/**
 * An administrator's key that names no organisation. She belongs to none, so
 * she can be given none today: such a key dates from before the app served
 * several. It is written as that one was kept.
 */
const keyFromBefore = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  admin: ScenePerson
): Promise<SceneKey> => {
  const { b } = scene.organizations
  await scene.addMember(b, admin, 'member')
  await scene.workIn(admin, b)
  const key = await unnamedKeyOf(scene, executeQuery, admin)
  await endMembershipInDatabase(executeQuery, scene.dialect, admin)
  await scene.workIn(admin, undefined)
  return key
}

/** 020 */
const expectRawListsOfOneForItsKey = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  ai: AiTestHelper
): Promise<void> => {
  const { memberA, memberB, admin, adminOwner } = scene.people
  await ai.seedResponse('ready', 'It leaves the press on Tuesday')
  const [answerA = '', talkA = ''] = await leaveTraces(scene, memberA, 'Quartzite')
  const [answerB = '', talkB = ''] = await leaveTraces(scene, memberB, 'Feldspar')
  const ofAll = await connectWith(scene, (await keyFromBefore(scene, executeQuery, admin)).key)
  const ofOne = await connectWith(
    scene,
    (await scene.underTest.mintKey(adminOwner, { organization: scene.organizations.b.id })).key
  )
  for (const [list, theirs, hers] of [
    ['_system_form_submissions_list', answerA, answerB],
    ['_system_ai_conversations_list', talkA, talkB],
  ] as const) {
    const all = await ofAll(list, { limit: 100 })
    expect(all, `${list}, a key of every organisation`).toContain(theirs)
    expect(all, `${list}, a key of every organisation`).toContain(hers)
    expect(await ofOne(list, { limit: 100 }), `${list}, a key of one`).not.toContain(theirs)
  }
}

/** 030 */
const expectWhatHasNoOrganizationRefused = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { admin, adminOwner, memberA } = scene.people
  const ofAll = await keyFromBefore(scene, executeQuery, admin)
  const ofOne = await scene.underTest.mintKey(adminOwner, {
    organization: scene.organizations.b.id,
  })
  for (const road of ['/api/admin/audit-log', '/api/admin/users']) {
    expect((await adminOwner.request.get(road)).status(), `${road}, signed in`).toBe(200)
    expect((await ofAll.request.get(road)).status(), `${road}, a key of every one`).toBe(200)
    expect((await ofOne.request.get(road)).status(), `${road}, a key of one`).toBe(404)
  }
  const [everyone, one] = [await connectWith(scene, ofAll.key), await connectWith(scene, ofOne.key)]
  expect(await everyone('_auth_user_list', { limit: 100 })).toContain(memberA.userId)
  expect(await one('_auth_user_list', { limit: 100 })).not.toContain(memberA.userId)
}

/** 044 */
const expectPeopleOfTheAppWithheld = async (scene: TenantScene): Promise<void> => {
  const { adminOwner } = scene.people
  const { a, b } = scene.organizations
  const ofOne = await scene.underTest.mintKey(adminOwner, { organization: b.id })
  for (const road of [
    '/api/admin/users/overview',
    '/api/admin/invitations',
    '/api/admin/roles',
    '/api/admin/groups',
    '/api/admin/organisation/graph',
    '/api/auth/admin/list-users',
  ]) {
    expect((await adminOwner.request.get(road)).status(), `${road}, signed in`).toBe(200)
    expect((await ofOne.request.get(road)).status(), `${road}, a key of one`).toBe(404)
  }

  const customers = '/api/admin/organizations'
  const every = await readText(adminOwner.request, customers)
  expect(every, 'signed in').toContain(a.id)
  expect(every, 'signed in').toContain(b.id)
  const hers = await readText(ofOne.request, customers)
  expect(hers, 'her customer').toContain(b.id)
  expect(hers, 'another customer').not.toContain(a.id)

  const peopleIn = async (request: APIRequestContext): Promise<number> =>
    (await readJson<{ readonly users: { readonly total: number } }>(request, '/api/admin/overview'))
      .users.total
  const members = (await scene.rows('auth.member', { organization_id: b.id })).length
  expect(await peopleIn(adminOwner.request), 'signed in').toBeGreaterThan(members)
  expect(await peopleIn(ofOne.request), 'the people of her organisation').toBe(members)
}

/** 045 */
const expectToolsOfItsReachOffered = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { admin, adminOwner } = scene.people
  const offeredTo = async ({ key }: SceneKey): Promise<string> => {
    const client = new McpTestHelper(scene.visitor)
    await client.connect('http', asApiKey(key))
    return (await client.listTools()).tools.map(({ name }) => name).join(' ')
  }
  const toEvery = await offeredTo(await keyFromBefore(scene, executeQuery, admin))
  const toOne = await offeredTo(
    await scene.underTest.mintKey(adminOwner, { organization: scene.organizations.b.id })
  )
  for (const refused of ['_admin_users_list', '_admin_audit_log_list', '_auth_user_list']) {
    expect(toEvery, 'a key of every one').toContain(refused)
    expect(toOne, 'a key of one').not.toContain(refused)
  }
  expect(toOne, 'what it does read').toContain('_system_form_submissions_list')
}

/** A figure of the console for a key naming the second organisation, beside the same one for staff. */
const figuresOfOne = async (scene: TenantScene) => {
  const { adminOwner } = scene.people
  const { b } = scene.organizations
  const ofOne = await scene.underTest.mintKey(adminOwner, { organization: b.id })
  return async <Body, Figure>(
    path: string,
    pick: (body: Body) => Figure
  ): Promise<{ readonly staff: Figure; readonly one: Figure }> => ({
    staff: pick(await readJson<Body>(adminOwner.request, path)),
    one: pick(await readJson<Body>(ofOne.request, path)),
  })
}

interface Kept {
  readonly files: number
  readonly bytes: number
}

/** 046 */
const expectStorageOfHersCounted = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  const { b } = scene.organizations
  await uploadDocument(memberA, 'Two thousand copies on matt paper, 640 euros', 'quartzite.txt')
  await uploadDocument(memberB, 'Ninety posters, 210 euros', 'feldspar.txt')
  await uploadDocument(memberB, 'Forty flyers, 35 euros', 'feldspar-flyers.txt')
  const rows = await scene.rows('system.file_storage_metadata')
  const kept = (files: readonly Record<string, unknown>[]): Kept => ({
    files: files.length,
    bytes: files.reduce((sum, file) => sum + Number(file['size']), 0),
  })
  const [all, hers] = [kept(rows), kept(rows.filter((row) => row['organization_id'] === b.id))]
  expect(hers.files, 'she sent some of them').toBeGreaterThan(0)
  expect(all.bytes, 'and others the rest').toBeGreaterThan(hers.bytes)

  const figures = await figuresOfOne(scene)
  interface Bucket {
    readonly name: string
    readonly _admin: {
      readonly metadata: { readonly fileCount: number; readonly totalBytes: number }
    }
  }
  const keptIn = ({ _admin }: Bucket): Kept => ({
    files: _admin.metadata.fileCount,
    bytes: _admin.metadata.totalBytes,
  })
  interface StorageOverview {
    readonly totals: { readonly files: number; readonly totalBytes: number }
    readonly series: {
      readonly points: readonly { readonly uploads: number; readonly bytes: number }[]
    }
  }
  const roads: Readonly<Record<string, { readonly staff: Kept; readonly one: Kept }>> = {
    'the bucket': await figures('/api/admin/buckets/documents', keptIn),
    'the storage overview': await figures(
      '/api/admin/buckets/overview',
      ({ totals }: StorageOverview): Kept => ({ files: totals.files, bytes: totals.totalBytes })
    ),
    'what was sent today': await figures(
      '/api/admin/buckets/overview',
      ({ series }: StorageOverview): Kept => ({
        files: series.points.reduce((sum, { uploads }) => sum + uploads, 0),
        bytes: series.points.reduce((sum, { bytes }) => sum + bytes, 0),
      })
    ),
  }
  for (const [road, { staff, one }] of Object.entries(roads)) {
    expect(staff, `${road}, signed in`).toEqual(all)
    expect(one, `${road}, a key of one`).toEqual(hers)
  }
  const bytes = await figures(
    '/api/admin/overview',
    ({ storage }: { readonly storage: { readonly totalBytes: number } }) => storage.totalBytes
  )
  expect(bytes, 'the overview of the console').toEqual({ staff: all.bytes, one: hers.bytes })
}

/** 047 */
const expectAttentionOfHers = async (scene: TenantScene, mailpit: MailpitHelper): Promise<void> => {
  const { admin, memberA, memberB, ownerB } = scene.people
  const { a, b } = scene.organizations
  const waiting = async () =>
    (await figuresOfOne(scene))(
      '/api/admin/attention',
      ({ usersBanned, invitationsPending }: Readonly<Record<string, number>>) => ({
        usersBanned,
        invitationsPending,
      })
    )
  const before = await waiting()
  expect(before.one, 'nothing of hers waits').toEqual({ usersBanned: 0, invitationsPending: 0 })

  // The shop invites an account, and puts out a person of the first organisation.
  const invited = await admin.request.post('/api/auth/admin/invite-user', {
    data: { email: mailpit.email('press-operator'), name: 'Press operator', role: 'member' },
  })
  expect(invited.status(), await invited.text()).toBeLessThan(300)
  const ban = async ({ userId }: ScenePerson): Promise<void> => {
    const banned = await admin.request.post('/api/auth/admin/ban-user', { data: { userId } })
    expect(banned.status(), await banned.text()).toBe(200)
  }
  await ban(memberA)
  const after = await waiting()
  expect(after.staff.usersBanned, 'signed in').toBe((before.staff.usersBanned ?? 0) + 1)
  expect(after.staff.invitationsPending, 'signed in').toBe(
    (before.staff.invitationsPending ?? 0) + 1
  )
  expect(after.one, `of ${a.name} and of the shop`).toEqual(before.one)

  // The second organisation invites two people, and one of its own is put out.
  for (const label of ['first-reader', 'second-reader']) {
    const asked = await ownerB.request.post(`/api/organizations/${b.id}/invitations`, {
      data: { email: mailpit.email(label), role: 'member' },
    })
    expect(asked.status(), await asked.text()).toBeLessThan(300)
  }
  await ban(memberB)
  expect((await waiting()).one, 'of hers').toEqual({ usersBanned: 1, invitationsPending: 2 })

  // What is wrong with the groups of the shop is not hers to read, and she is told it is missing.
  const unread = await (
    await figuresOfOne(scene)
  )('/api/admin/attention', ({ degraded }: { readonly degraded?: string }) => degraded ?? '')
  expect(unread.staff, 'signed in').not.toContain('organisation findings')
  expect(unread.one, 'a key of one').toContain('organisation findings')
}

/** What the console says of the engine's releases: the names it says it under, and what the check found. */
const TOLD_OF_RELEASES = [
  'releaseStatus',
  'releaseCheckedAt',
  'releaseCheckFailedAt',
  'latestVersion',
  'securityAdvisories',
  'securityAlerts',
  'updateAvailable',
  SESSION_ADVISORY.ghsa_id,
  FAKE_VERSION,
]

/** What of {@link TOLD_OF_RELEASES} an answer says. */
const toldIn = (answer: string): readonly string[] =>
  TOLD_OF_RELEASES.filter((word) => answer.includes(word))

/** The figures of the attention report that each count as one item when above zero, releases aside. */
const ITEMS_OF_AN_ORGANIZATION = [
  'failedRuns',
  'variablesUnset',
  'tokensExpired',
  'invitationsPending',
  'recentSubmissions',
  'findingsCount',
] as const

/** 056. The shop runs an engine a published advisory covers, and has checked. */
const expectReleasesToldToStaffAlone = async (scene: TenantScene): Promise<void> => {
  const { adminOwner } = scene.people
  const ofOne = await scene.underTest.mintKey(adminOwner, {
    organization: scene.organizations.b.id,
  })
  const [attention, instance] = ['/api/admin/attention', '/api/admin/instance']

  // Signed in, she is told of the advisory and of the release that fixes it.
  await expectInstanceReleaseStatus(adminOwner.request, 'security-update')
  for (const road of [attention, instance]) {
    const told = toldIn(await readText(adminOwner.request, road))
    expect(told, `${road}, signed in`).toContain(SESSION_ADVISORY.ghsa_id)
    expect(told, `${road}, signed in`).toContain(FAKE_VERSION)
  }

  // Her key still reads both, and neither says a word of it.
  const facts = await readText(ofOne.request, instance)
  expect(facts, 'the facts of the instance, a key of one').toContain('"jobs"')
  expect.soft(toldIn(facts), `${instance}, a key of one`).toEqual([])
  const waiting = await readText(ofOne.request, attention)
  expect.soft(toldIn(waiting), `${attention}, a key of one`).toEqual([])
  const figures = JSON.parse(waiting) as Readonly<Record<string, number>>
  const items = ITEMS_OF_AN_ORGANIZATION.filter((figure) => (figures[figure] ?? 0) > 0)
  expect.soft(figures['attentionItems'], 'nor counts it').toBe(items.length)

  // Nor does an assistant connected with that key, which reads both as well.
  const assistant = await connectWith(scene, ofOne.key)
  for (const [tool, answered] of [
    ['_admin_instance_read', 'jobs'],
    ['_admin_attention_read', 'attentionItems'],
  ] as const) {
    const answer = await assistant(tool, {})
    expect(answer, `${tool}, a key of one`).toContain(answered)
    expect.soft(toldIn(answer), `${tool}, a key of one`).toEqual([])
  }
}

/** The shop, where a price is looked up without a trace in the run history. */
const withLookups = (shop: AppEncoded = PRINTER): AppEncoded => ({
  ...shop,
  automations: [
    ...(shop.automations ?? []),
    {
      name: 'look-up-price',
      trigger: { ...ASKED_BY_HER, history: 'none' },
      actions: [
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { euros: 640 } },
        },
      ],
    },
  ],
})

/** How many jobs there are, how many were deleted, and how often one was written lately. */
const jobsIn = ({
  by_table,
}: {
  readonly by_table: readonly {
    readonly name: string
    readonly rowCount: number
    readonly softDeletedCount: number
    readonly writesInPeriod: number
  }[]
}) => {
  const jobs = by_table.find(({ name }) => name === 'jobs')
  return {
    kept: jobs?.rowCount,
    deleted: jobs?.softDeletedCount,
    written: jobs?.writesInPeriod,
  }
}

/** 048 */
const expectWorkOfHersCounted = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB } = scene.people
  // Three jobs for the first organisation, one of them deleted, and one for the second.
  await fileAs(memberB, 'jobs', { title: 'Feldspar labels' })
  const figures = await figuresOfOne(scene)
  const jobs = () => figures('/api/admin/tables/overview', jobsIn)
  const before = await jobs()
  const cancelled = await fileAs(memberA, 'jobs', { title: 'Quartzite proof, cancelled' })
  await fileAs(memberA, 'jobs', { title: 'Quartzite menus' })
  await fileAs(memberA, 'jobs', { title: 'Quartzite cards' })
  const gone = await memberA.request.delete(recordsOf('jobs', cancelled))
  expect(gone.status()).toBeLessThan(300)
  const after = await jobs()
  expect(after.staff.kept, 'signed in').toBe((before.staff.kept ?? 0) + 2)
  expect(after.staff.deleted, 'signed in').toBe((before.staff.deleted ?? 0) + 1)
  expect(after.staff.written, 'signed in').toBeGreaterThan(before.staff.written ?? 0)
  expect(after.one, 'a key of the second, once the first has worked').toEqual(before.one)
  expect(after.one.kept, 'what the second filed').toBeGreaterThan(0)

  // A lookup leaves no run, so nothing says whose it was: staff alone are told how many.
  const lookups = () =>
    figures(
      '/api/admin/automations/overview',
      ({ totals }: { readonly totals: { readonly routine_runs_24h: number } }) =>
        totals.routine_runs_24h
    )
  const none = await lookups()
  const asked = await memberA.request.post('/api/automations/look-up-price/webhook', { data: {} })
  expect(asked.status(), await asked.text()).toBe(200)
  await expect
    .poll(async () => (await lookups()).staff, { message: 'the lookup of the first, signed in' })
    .toBe(none.staff + 1)
  expect((await lookups()).one, 'the lookup of the first, a key of the second').toBe(none.one)
}

/** A member of each organisation joins the paper mill with her own account. */
const joinPaperMill = async (scene: TenantScene, executeQuery: ExecuteQueryFn): Promise<void> => {
  const { memberA, memberB } = scene.people
  const { sys, now } = sqlFor(scene.dialect)
  await executeQuery(
    `INSERT INTO ${sys('connections')} (id, name, provider, type, credentials, created_at, updated_at)
     SELECT 'paper-mill', 'paper-mill', 'custom', 'oauth2', '{}', ${now}, ${now}
     WHERE NOT EXISTS (SELECT 1 FROM ${sys('connections')} WHERE name = 'paper-mill')`
  )
  for (const { userId } of [memberA, memberB]) {
    await executeQuery(
      `INSERT INTO ${sys('connection_tokens')} (id, connection_id, user_id, access_token, created_at, updated_at)
       SELECT 'mill-${userId}', id, '${userId}', 'sealed', ${now}, ${now}
       FROM ${sys('connections')} WHERE name = 'paper-mill'`
    )
  }
}

/** 049 */
const expectConnectedPeopleOfHers = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { memberA, memberB, adminOwner } = scene.people
  await joinPaperMill(scene, executeQuery)
  const figures = await figuresOfOne(scene)
  const connected = await figures(
    '/api/admin/connections/paper-mill',
    (body: { readonly tokens: readonly { readonly userId: string }[] }) =>
      body.tokens.map(({ userId }) => userId).toSorted()
  )
  expect(connected.staff, 'signed in').toEqual([memberA.userId, memberB.userId].toSorted())
  expect(connected.one, 'a key of one').toEqual([memberB.userId])

  // How much room each table takes cannot be told apart: it is for staff alone.
  const room = '/api/admin/footprint/overview'
  const { b } = scene.organizations
  const ofOne = await scene.underTest.mintKey(adminOwner, { organization: b.id })
  expect((await adminOwner.request.get(room)).status(), 'the room taken, signed in').toBe(200)
  expect((await ofOne.request.get(room)).status(), 'the room taken, a key of one').toBe(404)
}

/** The shop, whose people each join the paper mill with an account of their own. */
const WITH_PAPER_MILL: AppEncoded = {
  ...PRINTER,
  connections: [
    {
      name: 'paper-mill',
      type: 'oauth2',
      props: {
        clientId: 'print-shop',
        clientSecret: 'print-shop-secret',
        authorizationUrl: 'https://mill.example/oauth/authorize',
        tokenUrl: 'https://mill.example/oauth/token',
        scopes: ['orders.read'],
        redirectUri: 'https://shop.example/api/connections/paper-mill/callback',
        scope: 'user',
      },
    },
  ],
}

/** 050. The list of who joined a service, on the address a program asks. */
const expectJoinedPeopleOfHers = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { memberA, memberB } = scene.people
  await joinPaperMill(scene, executeQuery)
  const figures = await figuresOfOne(scene)
  const joined = await figures(
    '/api/connections/paper-mill/users',
    ({ users }: { readonly users: readonly { readonly userId: string }[] }) =>
      users.map(({ userId }) => userId).toSorted()
  )
  expect(joined.staff, 'signed in').toEqual([memberA.userId, memberB.userId].toSorted())
  expect(joined.one, 'a key of one').toEqual([memberB.userId])
}

/** Ask the assistants to learn every record again. */
const learn = (request: APIRequestContext) => request.post('/api/ai/rag/rebuild', { data: {} })

/** 051 */
const expectLearningAskedByStaffAlone = async (scene: TenantScene): Promise<void> => {
  const { adminOwner } = scene.people
  const key = await scene.underTest.mintKey(adminOwner, { organization: scene.organizations.b.id })
  const learnt = await learn(adminOwner.request)
  expect(learnt.status(), await learnt.text()).toBe(200)
  const refused = await learn(key.request)
  expect(refused.status(), await refused.text()).toBe(404)
}

/** 052: her copy of her data */
const expectPersonalCopyForHerself = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { both, memberB } = scene.people
  const { a, b } = scene.organizations
  const road = '/api/account/export'
  await scene.workIn(both, a)
  await fileAs(both, 'remarks', { body: 'Quartzite wants thicker paper' })
  await scene.workIn(both, b)
  await fileAs(both, 'remarks', { body: 'Feldspar wants a matt finish' })

  const before = await unnamedKeyOf(scene, executeQuery, both)
  for (const [who, request] of [
    ['signed in', both.request],
    ['a key naming none', before.request],
  ] as const) {
    const copy = await readText(request, road)
    expect(copy, who).toContain('Quartzite wants thicker paper')
    expect(copy, who).toContain('Feldspar wants a matt finish')
  }
  // The same answer for who belongs to two and who belongs to one.
  for (const person of [both, memberB]) {
    const ofOne = await scene.underTest.mintKey(person, { organization: b.id })
    const asked = await ofOne.request.get(road)
    expect(asked.status(), `${person.name}, a key of one`).toBe(404)
  }
}

interface Connection {
  readonly id: string
  readonly access: string
}

const accessOf = (rows: readonly Connection[]) => rows.map(({ id, access }) => [id, access])

/** 053: the programs she connected */
const expectConnectedProgramsForHerself = async (
  scene: TenantScene,
  oauthClient: OAuthTestHelper,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { both } = scene.people
  const { a, b } = scene.organizations
  const road = '/api/account/connected-apps'
  await connectClient(oauthClient, both, a, 'Quartzite planner')
  await connectClient(oauthClient, both, b, 'Feldspar planner')
  const connected = async (request: APIRequestContext) =>
    (await readJson<{ readonly connections: readonly Connection[] }>(request, road)).connections
  const hers = await connected(both.request)
  expect(hers).toHaveLength(2)
  expect(await connected((await unnamedKeyOf(scene, executeQuery, both)).request)).toHaveLength(2)

  const ofOne = await scene.underTest.mintKey(both, { organization: b.id })
  expect((await ofOne.request.get(road)).status(), 'the list, a key of one').toBe(404)
  for (const { id } of hers) {
    const changed = await ofOne.request.patch(`${road}/${id}`, { data: { access: 'read' } })
    expect(changed.status(), 'a change, a key of one').toBe(404)
    const ended = await ofOne.request.delete(`${road}/${id}`)
    expect(ended.status(), 'an end, a key of one').toBe(404)
  }
  expect(accessOf(await connected(both.request)), 'nothing changed').toEqual(accessOf(hers))
}

/** The status of a page, and where it sends whoever asked. */
const answered = async (request: APIRequestContext, page: string) => {
  const response = await request.get(page, { maxRedirects: 0 })
  return { status: response.status(), sentTo: response.headers()['location'] }
}

/** 054: the two pages about programs */
const expectPagesOfProgramsForHerself = async (
  scene: TenantScene,
  oauthClient: OAuthTestHelper,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { both } = scene.people
  const { a, b } = scene.organizations
  const { clientId, resource } = await connectClient(oauthClient, both, a, 'Quartzite planner')
  const { codeChallenge } = await generatePkcePair()
  // Asked for the other organisation, so the screen is drawn again.
  const query = await askConsent(both.request, { clientId, resource, codeChallenge })
  const keys = {
    'a key of one': await scene.underTest.mintKey(both, { organization: b.id }),
    'a key naming none': await unnamedKeyOf(scene, executeQuery, both),
  }
  for (const page of ['/oauth/connected-apps', `/oauth/consent?${query}`]) {
    expect(await readText(both.request, page), 'signed in').toContain(a.name)
    const toAVisitor = await answered(scene.visitor, page)
    expect(toAVisitor.status, 'a visitor').toBe(302)
    for (const [who, { request }] of Object.entries(keys)) {
      expect(await answered(request, page), who).toEqual(toAVisitor)
    }
  }
}

eachDialect('US-TABLES-PERMISSIONS-ORGANIZATION-KEY: The key of one organisation', (dialect) => {
  test(
    'APP-TABLES-ORGANIZATION-DOOR-019: a key naming one organisation reads that one alone in the console',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, ai }) => {
      // GIVEN: an answer to a form and a conversation in each organisation
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'adminOwner'],
      })
      // WHEN: an administrator reads the console signed in, then with a key naming one
      // THEN: she reads both, and her key nothing of the other
      await expectConsoleOfOneForItsKey(scene, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-020: the lists of the engine’s own tables answer a key naming one organisation with that one alone',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery, ai }) => {
      // GIVEN: an answer to a form and a conversation in each organisation
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'admin', 'adminOwner'],
        env: MCP_ON,
      })
      // WHEN: an assistant reads those tables with a key of all, then with one naming an organisation
      // THEN: the first reads both, and the second nothing of the other
      await expectRawListsOfOneForItsKey(scene, executeQuery, ai)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-030: a key naming one organisation is refused what carries none',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a key naming no organisation, and one naming the second
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'admin', 'adminOwner'],
        env: MCP_ON,
      })
      // WHEN: each asks for the audit log, the accounts, and the raw list of accounts
      // THEN: the first reads them, and the second is refused
      await expectWhatHasNoOrganizationRefused(scene, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-044: a key naming one organisation is told of the people and customers of no other',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an administrator signed in, and her key naming the second organisation
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'ownerB', 'memberB', 'adminOwner'],
      })
      // WHEN: each asks who uses the app, who is invited, and which customers it has
      // THEN: she reads it all; the key is refused it, or told of its own organisation
      await expectPeopleOfTheAppWithheld(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-045: an assistant is not offered what its key would be refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a key naming no organisation, and one naming the second
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['admin', 'adminOwner'],
        env: MCP_ON,
      })
      // WHEN: an assistant asks what it may call with each
      // THEN: the second is not offered the lists of accounts, nor the audit log
      await expectToolsOfItsReachOffered(scene, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-046: a key naming one organisation is told of the files of that organisation, how many and how heavy',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an administrator signed in, and her key naming the second organisation
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'adminOwner'],
      })
      // WHEN: both organisations store documents, and each reads the storage figures of the console
      // THEN: she reads every file, the key those of the second alone
      await expectStorageOfHersCounted(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-047: what waits for attention, for a key naming one organisation, is what waits in it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, mailpit }) => {
      // GIVEN: a shop with an administrator, and a key naming the second organisation
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'ownerB', 'admin', 'adminOwner'],
      })
      // WHEN: accounts are banned and people invited, in the shop and in each organisation
      // THEN: staff are told of the shop, the key of the second organisation alone
      await expectAttentionOfHers(scene, mailpit)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-048: a key naming one organisation counts the records of that organisation, and no work of another',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an administrator signed in, and her key naming the second organisation
      const scene = await startTenantApp(withLookups(), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'adminOwner'],
      })
      // WHEN: the first files jobs, deletes one and looks up a price
      // THEN: the figures move for her, and stay as they were for the key
      await expectWorkOfHersCounted(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-049: a key naming one organisation is told who of it is connected to an outside service, and not how much room the app takes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a member of each organisation connected to the paper mill
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'adminOwner'],
      })
      // WHEN: an administrator, then her key naming the second organisation, open that connection and the room taken
      // THEN: she reads both people and the room, the key its own person and 404
      await expectConnectedPeopleOfHers(scene, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-050: the list of who joined an outside service gives a key naming one organisation its own people',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a member of each organisation who joined the paper mill with her own account
      const scene = await startTenantApp(WITH_PAPER_MILL, {
        databaseEngine: dialect,
        people: ['memberA', 'memberB', 'adminOwner'],
      })
      // WHEN: an administrator, then her key naming the second organisation, asks who joined it
      // THEN: she is told both, the key the one of the second
      await expectJoinedPeopleOfHers(scene, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-051: a key naming one organisation does not make the assistants learn every record again',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: an assistant that knows the proofs of every customer
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['adminOwner'],
        env: EVERY_PASSAGE,
      })
      // WHEN: an administrator, then her key naming the second organisation, asks it to learn again
      // THEN: it does for her, and the key is answered 404
      await expectLearningAskedByStaffAlone(scene)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-052: a key naming one organisation is not given the copy of everything its owner did',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person who left a remark in each of her two organisations
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['both', 'memberB'],
      })
      // WHEN: she asks for the copy of her data, signed in, then with a key naming the second
      // THEN: she gets both remarks, and the key is answered 404
      await expectPersonalCopyForHerself(scene, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-053: a key naming one organisation neither lists, changes nor ends the programs its owner connected',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, oauthClient, executeQuery }) => {
      // GIVEN: a person who connected a program to each of her two organisations
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['both'],
        env: MCP_ON,
      })
      // WHEN: a key naming the second asks for them, changes them and ends them
      // THEN: it is answered 404 each time, and she still has both as they were
      await expectConnectedProgramsForHerself(scene, oauthClient, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-054: the consent screen and the page of connected programs take a key for a visitor',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, oauthClient, executeQuery }) => {
      // GIVEN: a person of two organisations who connected a program
      const scene = await startTenantApp(PRINTER, {
        databaseEngine: dialect,
        people: ['both'],
        env: MCP_ON,
      })
      // WHEN: she opens the two pages signed in, then a key of hers asks for them
      // THEN: she reads her organisations there, and the key is sent to sign in as a visitor is
      await expectPagesOfProgramsForHerself(scene, oauthClient, executeQuery)
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-DOOR-056: a key naming one organisation is told nothing of the releases of the engine',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const home = await freshHome()
      try {
        // GIVEN: a shop whose engine a published advisory covers, and which has checked
        const scene = await startTenantApp(withLookups(), {
          databaseEngine: dialect,
          people: ['adminOwner'],
          mode: 'spawn',
          env: { ...MCP_ON, ...checkingServerEnv(release, home) },
        })
        // WHEN: an administrator asks what waits and what the instance is, signed in, then by a
        // key naming the second organisation and by an assistant connected with it
        // THEN: she is told of the advisory and the newer version, the other two of neither
        await expectReleasesToldToStaffAlone(scene)
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-TABLES-ORGANIZATION-ISOLATION-052: a key naming one organisation lists its signing requests, however many another sent since',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp, executeQuery, mockServer }) => {
      // GIVEN: an agreement of the second organisation, then five hundred of the first
      const scene = await startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
        databaseEngine: dialect,
        people: ['ownerA', 'adminOwner'],
      })
      // WHEN: a key naming the second lists the signing requests of the console
      // THEN: it finds the one of the second, and no other
      await expectListNotFilledByTheOther(scene, executeQuery)
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

eachDialect('APP-TABLES-ORGANIZATION-KEY-REGRESSION', (dialect) => {
  test(
    'APP-TABLES-ORGANIZATION-KEY-REGRESSION: a program given the key of one customer finds nothing of another',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startTenantApp, executeQuery, mockServer, ai, mailpit, oauthClient }) => {
      test.setTimeout(420_000)
      const databaseEngine = dialect

      const shop = await test.step('Setup: the shop, its two customers and staff', () =>
        startTenantApp(WITH_PAPER_MILL, {
          databaseEngine,
          people: ['memberA', 'memberB', 'ownerB', 'both', 'admin', 'adminOwner'],
          env: { ...EVERY_PASSAGE, ...MCP_ON },
        }))

      // First, while every file of the shop is a document.
      await test.step('APP-TABLES-ORGANIZATION-DOOR-046: the files counted', async () => {
        await expectStorageOfHersCounted(shop)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-019: the lists of the console', async () => {
        await expectConsoleOfOneForItsKey(shop, ai)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-020: the raw lists', async () => {
        await expectRawListsOfOneForItsKey(shop, executeQuery, ai)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-030: what carries no organisation', async () => {
        await expectWhatHasNoOrganizationRefused(shop, executeQuery)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-044: the people and customers of the app', async () => {
        await expectPeopleOfTheAppWithheld(shop)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-045: the tools a key is offered', async () => {
        await expectToolsOfItsReachOffered(shop, executeQuery)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-050: who joined a service', async () => {
        await expectJoinedPeopleOfHers(shop, executeQuery)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-051: learning every record again', async () => {
        await expectLearningAskedByStaffAlone(shop)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-052: the copy of everything she did', async () => {
        await expectPersonalCopyForHerself(shop, executeQuery)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-053: the programs she connected', async () => {
        await expectConnectedProgramsForHerself(shop, oauthClient, executeQuery)
      })

      await test.step('APP-TABLES-ORGANIZATION-DOOR-054: the two pages about programs', async () => {
        await expectPagesOfProgramsForHerself(shop, oauthClient, executeQuery)
      })

      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const home = await freshHome()
      try {
        const counted = await test.step('Setup: the shop again, where prices are looked up', () =>
          startTenantApp(withLookups(), {
            databaseEngine,
            freshDatabase: true,
            people: ['memberA', 'memberB', 'ownerB', 'admin', 'adminOwner'],
            mode: 'spawn',
            env: { ...MCP_ON, ...checkingServerEnv(release, home) },
          }))

        await test.step('APP-TABLES-ORGANIZATION-DOOR-048: the records counted', async () => {
          await expectWorkOfHersCounted(counted)
        })

        await test.step('APP-TABLES-ORGANIZATION-DOOR-049: who is connected', async () => {
          await expectConnectedPeopleOfHers(counted, executeQuery)
        })

        await test.step('APP-TABLES-ORGANIZATION-DOOR-056: the releases of the engine', async () => {
          await expectReleasesToldToStaffAlone(counted)
        })

        // Last: it puts out a person of each organisation.
        await test.step('APP-TABLES-ORGANIZATION-DOOR-047: what waits for attention', async () => {
          await expectAttentionOfHers(counted, mailpit)
        })
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }

      const portal = await test.step('Setup: the portal of an agency, with its signatures', () =>
        startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
          databaseEngine,
          freshDatabase: true,
          people: ['ownerA', 'adminOwner'],
        }))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-052: a list no other organisation fills', async () => {
        await expectListNotFilledByTheOther(portal, executeQuery)
      })
    }
  )
})
