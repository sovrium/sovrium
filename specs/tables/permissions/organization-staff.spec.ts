/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import { sqlFor } from '@/specs/helpers/account-erasure'
import { MISSING_ID, fileTwins, readText } from '@/specs/helpers/two-organizations'
import {
  PORTAL_AUTH,
  cascadingPortal,
  customerPortal,
  inspectedPortal,
  leafletPortal,
  mailedPortal,
  workPortal,
} from './_organization-portal'
import {
  expectPageShows,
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
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for who works in no organisation, and for what belongs to none
 *
 * User Story: US-TABLES-PERMISSIONS-ORGANIZATION-STAFF
 * Source: docs/user-stories/as-developer/tables/permissions/organization-staff.md
 *
 * Staff read every customer and write in none, unless they work in one. A visitor
 * reads no customer. A shared table is written by one side and read by the other.
 */

/** 021 */
const expectStaffReadAndJobsWrite = async (scene: TenantScene): Promise<void> => {
  const { admin } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.name', 'Rampart', { status: 'open' })
  for (const [key, record] of [
    ['a', a],
    ['b', b],
  ] as const) {
    const read = await readText(admin.request, recordsPath('projects', record.id))
    expect(read).toContain(record.word)
    expect(read, 'whose record it is').toContain(`"organization":"${scene.organizations[key].id}"`)
  }

  const closed = await admin.request.post('/api/automations/close-project/trigger', {
    data: { project: b.id, organization: scene.organizations.b.id },
  })
  expect(closed.status(), await closed.text()).toBeLessThan(300)
  await expect
    .poll(async () => (await storedRecord(scene, 'projects', b.id))?.['status'])
    .toBe('done')
  expect((await storedRecord(scene, 'projects', a.id))?.['status']).toBe('open')

  const path = recordsPath('projects', b.id)
  const writes = {
    update: () => admin.request.patch(path, { data: { fields: { name: 'Renamed by staff' } } }),
    delete: () => admin.request.delete(path),
    create: () =>
      admin.request.post(recordsPath('projects'), { data: { fields: { name: 'By staff' } } }),
  }
  for (const [act, write] of Object.entries(writes)) {
    expect((await write()).status(), `${act} by staff`).toBe(404)
  }
  expect((await storedRecord(scene, 'projects', b.id))?.['name']).toBe(b.word)
  expect(await scene.rows('projects', { name: 'By staff' })).toEqual([])
}

/** 022 */
const expectVisitorGetsNothing = async (scene: TenantScene): Promise<void> => {
  const { visitor, people } = scene
  const { a, b } = await fileTwins(scene, 'projects.name', 'Belfry')
  await scene.seedRecord('help_articles', { title: 'How to read a plan' })
  const roads = [
    `${recordsPath('projects')}?limit=100`,
    recordsPath('projects', a.id),
    recordsPath('projects', b.id),
    '/api/tables/projects/aggregate?aggregate=budget:sum',
    '/api/tables/projects/export',
    '/api/tables/projects/views/open-projects/records',
    '/api/read-models/budget-by-status',
    `/api/search/records?q=Quartzite&tables=projects`,
    `/projects/${a.id}`,
    '/projects',
  ]
  for (const road of roads) {
    const answer = await visitor.get(road, { maxRedirects: 0 })
    const said = await answer.text()
    expect(said, road).not.toMatch(/Belfry/)
  }
  // A person of no organisation is given nothing either.
  expect(await listed(people.none.request, `${recordsPath('projects')}?limit=100`)).toEqual(
    listOf()
  )
  expect(await readText(visitor, recordsPath('help_articles'))).toContain('How to read a plan')
}

/** 023 */
const expectWithdrawalReachesStaffOnly = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB, admin } = scene.people
  const reference = 'QUAY-2026-0417'
  const sent = await scene.visitor.post('/api/forms/withdraw/submissions', {
    data: { order_reference: reference, email: 'ines.moreau@quayside.example' },
  })
  expect(sent.status(), await sent.text()).toBe(201)
  const path = recordsPath('withdrawal_requests')
  expect(await readText(admin.request, path), 'read by staff').toContain(reference)
  for (const { request, name } of [memberA, ownerA, memberB]) {
    for (const road of [path, '/api/tables/withdrawal_requests/aggregate?aggregate=id:count']) {
      expect((await request.get(road)).status(), `${name}: ${road}`).toBe(404)
    }
    expect(await readText(request, `/api/command-search?q=${reference}`), name).not.toContain(
      'withdrawal_requests'
    )
  }
}

/** 024 */
const expectSharedTableGoesOneWay = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB, admin } = scene.people
  const published = await admin.request.post(recordsPath('plans'), {
    data: { fields: { name: 'Studio plan', monthly_price: 49 } },
  })
  expect(published.status(), await published.text()).toBe(201)
  const { id } = (await published.json()) as { readonly id: string }
  for (const { request, name } of [memberA, memberB]) {
    expect((await listed(request, recordsPath('plans'))).ids, name).toEqual([id])
    const path = recordsPath('plans', id)
    const refusals = {
      create: request.post(recordsPath('plans'), { data: { fields: { name: 'My own plan' } } }),
      update: request.patch(path, { data: { fields: { monthly_price: 1 } } }),
      delete: request.delete(path),
      comment: request.post(`${path}/comments`, { data: { content: 'Too dear' } }),
    }
    for (const [act, asked] of Object.entries(refusals)) {
      expect((await asked).status(), `${name}: ${act}`).toBe(404)
    }
  }
  const kept = await scene.rows('plans')
  expect(kept.map((row) => [row['name'], Number(row['monthly_price'])])).toEqual([
    ['Studio plan', 49],
  ])
}

/** 032 */
const expectOwningStaffWorkInTheirs = async (scene: TenantScene, page: Page): Promise<void> => {
  const { admin, adminOwner } = scene.people
  const { a, b } = await fileTwins(scene, 'projects.name', 'Cloister')
  // The administrator who owns the second organisation works in it.
  const list = `${recordsPath('projects')}?limit=100`
  const hers = await readText(adminOwner.request, list)
  expect(hers).toContain(b.word)
  expect(hers).not.toContain(a.word)
  const all = await readText(admin.request, list)
  expect(all).toContain(a.word)
  expect(all).toContain(b.word)
  const at = { scene, page }
  const path = '/projects'
  await expectPageShows(at, { person: adminOwner, path }, { shown: [b.word], absent: [a.word] })
  await expectPageShows(at, { person: admin, path }, { shown: [a.word, b.word] })
  const rename = (id: string) =>
    adminOwner.request.patch(recordsPath('projects', id), { data: { fields: { code: 'CLO-1' } } })
  expect((await rename(a.id)).status(), "the other's record").toBe(404)
  expect((await rename(b.id)).status(), 'her own record').toBe(200)

  for (const person of [adminOwner, admin]) {
    await expectPageShows(
      at,
      { person, path: '/_admin/records/projects' },
      { shown: [a.word, b.word] }
    )
  }
}

/** The portal whose signed-in people send their withdrawals from a page too, with a proof. */
const withSignedInWithdrawals = (): AppEncoded => {
  const portal = inspectedPortal()
  return {
    ...portal,
    tables: (portal.tables ?? []).map((table) =>
      table.name === 'withdrawal_requests'
        ? { ...table, permissions: { ...table.permissions, create: 'authenticated' } }
        : table
    ) as AppEncoded['tables'],
  }
}

/** As a form drawn on a page does once her file is uploaded: the record, naming it. */
const withdrawWith = ({ name, request }: ScenePerson, proof?: string) =>
  request.post(recordsPath('withdrawal_requests'), {
    data: {
      fields: { order_reference: `QUAY-2026-${name}`, email: 'ines@quayside.example', proof },
    },
  })

/** The portal asking its administrators for a passkey, with a list anybody signed in may start. */
const passkeyPortal = (): AppEncoded => {
  const portal = customerPortal()
  return {
    ...portal,
    auth: { ...PORTAL_AUTH, passkeys: { requireForAdmin: true } },
    automations: [
      {
        name: 'list-projects',
        trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
        actions: [
          { name: 'all', type: 'record', operator: 'list', props: { table: 'projects' } },
          {
            name: 'answer',
            type: 'webhook',
            operator: 'response',
            props: { status: 200, body: { found: '{{steps.all.records}}' } },
          },
        ],
      },
    ] as unknown as AppEncoded['automations'],
  }
}

/**
 * Every session of a person as if a passkey had opened it. Signing in with a
 * real one is driven by APP-AUTH-PASSKEYS-ADMIN-002.
 */
const openedWithPasskey = async (
  { dialect }: TenantScene,
  executeQuery: ExecuteQueryFn,
  { userId }: ScenePerson
): Promise<void> => {
  await executeQuery(
    `UPDATE ${sqlFor(dialect).auth('session')} SET sign_in_method = 'passkey' WHERE user_id = '${userId}'`
  )
}

/** Which of the two projects somebody finds in the list, asked from a page of the app or of the console. */
const foundBy = async (
  request: APIRequestContext,
  { a, b }: Awaited<ReturnType<typeof fileTwins>>,
  from?: string
): Promise<readonly string[]> => {
  const answer = await request.get(`${recordsPath('projects')}?limit=100`, {
    headers: from === undefined ? {} : { referer: from },
  })
  const text = await answer.text()
  expect(answer.status(), text).toBe(200)
  return [a.word, b.word].filter((word) => text.includes(word))
}

/** 054 */
const expectStaffReadWithPasskey = async (
  scene: TenantScene,
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { admin, adminOwner, memberA } = scene.people
  const twins = await fileTwins(scene, 'projects.name', 'Lantern')
  const { a, b } = twins
  const console = `${scene.server.url}/_admin/records/projects`
  const reads = async () => ({
    'staff, in the app': await foundBy(admin.request, twins),
    'staff, named by the console': await foundBy(admin.request, twins, console),
    'staff, one record': (await admin.request.get(recordsPath('projects', a.id))).status(),
    'an owner, in the app': await foundBy(adminOwner.request, twins),
    'an owner, named by the console': await foundBy(adminOwner.request, twins, console),
    'an owner, a record of the other': (
      await adminOwner.request.get(recordsPath('projects', a.id))
    ).status(),
  })

  // By password, each reads what her membership opens: nothing, and the second organisation.
  expect(await reads(), 'by password').toEqual({
    'staff, in the app': [],
    'staff, named by the console': [],
    'staff, one record': 404,
    'an owner, in the app': [b.word],
    'an owner, named by the console': [b.word],
    'an owner, a record of the other': 404,
  })
  const at = { scene, page }
  const path = '/projects'
  await expectPageShows(
    at,
    { person: admin, path },
    { shown: ['Sign in with your passkey'], absent: [a.word, b.word] }
  )
  expect(await foundBy(memberA.request, twins), 'a member, all along').toEqual([a.word])

  // With a passkey, both read every organisation as staff do.
  for (const person of [admin, adminOwner]) await openedWithPasskey(scene, executeQuery, person)
  expect(await reads(), 'with a passkey').toEqual({
    'staff, in the app': [a.word, b.word],
    'staff, named by the console': [a.word, b.word],
    'staff, one record': 200,
    'an owner, in the app': [b.word],
    'an owner, named by the console': [a.word, b.word],
    'an owner, a record of the other': 404,
  })
  await expectPageShows(at, { person: admin, path }, { shown: [a.word, b.word] })
}

/** The list stops on an internal error, by its environment alone. */
const LISTING_STOPS = { SOVRIUM_FAULT_INJECTION: 'action:list-projects' }

const startList = ({ request }: ScenePerson) =>
  request.post('/api/automations/list-projects/webhook', { data: {} })

/** 055 */
const expectWhatSheLeavesReadsNoMore = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { admin, adminOwner } = scene.people
  const twins = await fileTwins(scene, 'projects.name', 'Beacon')
  const { a, b } = twins
  const listedByRun = async (person: ScenePerson) => {
    const answer = await startList(person)
    const text = await answer.text()
    expect(answer.status(), text).toBe(200)
    return [a.word, b.word].filter((word) => text.includes(word))
  }

  // Staff start it by password, and it stops before it has read anything.
  await startList(admin)
  const [stopped] = await scene.rows('system.automation_runs', {
    triggered_by_user_id: admin.userId,
  })
  expect(stopped?.['status'], 'the run that stopped').toBe('failed')
  await scene.restart({ env: { SOVRIUM_FAULT_INJECTION: '' } })

  // Started by password, it reads what whoever starts it does.
  expect(await listedByRun(admin), 'started by password').toEqual([])
  expect(await listedByRun(adminOwner), 'started by an owner').toEqual([b.word])

  // With a passkey she starts the stopped one again, which reads no more than it would have.
  for (const person of [admin, adminOwner]) await openedWithPasskey(scene, executeQuery, person)
  const answer = await admin.request.post(
    `/api/admin/automations/runs/${String(stopped?.['id'])}/retry`,
    { data: {} }
  )
  expect(answer.status(), await answer.text()).toBe(202)
  const { runId } = (await answer.json()) as { readonly runId: string }
  const retried = () => readText(admin.request, `/api/automations/runs/${runId}`)
  await expect.poll(retried, { timeout: 15_000 }).toContain('"status":"completed"')
  for (const { word } of [a, b]) expect(await retried(), 'started again').not.toContain(word)

  // A key shows no passkey, however its maker was signed in.
  const key = await scene.underTest.mintKey(adminOwner)
  expect(await foundBy(key.request, twins), 'a key of an owner').toEqual([b.word])

  // Started with a passkey, it reads every organisation.
  expect(await listedByRun(admin), 'started with a passkey').toEqual([a.word, b.word])
}

/** 046 */
const expectOwnUploadAttached = async (scene: TenantScene): Promise<void> => {
  const { none, memberA, admin } = scene.people
  const neighbour = await scene.addPerson('neighbour')
  const letter = await uploadBrief(none, 'letter.txt')

  const bare = await withdrawWith(neighbour)
  expect(bare.status(), await bare.text()).toBe(201)

  // She adds to a table she does not read, so a refusal tells her nothing more than 404.
  const unknown = await withdrawWith(neighbour, '0000-no-such-letter.txt')
  expect(unknown.status(), await unknown.text()).toBe(404)
  for (const somebodyElse of [neighbour, memberA]) {
    const refused = await withdrawWith(somebodyElse, letter)
    expect(
      { status: refused.status(), body: await refused.text() },
      `the letter of another, ${somebodyElse.name}`
    ).toEqual({ status: 404, body: await unknown.text() })
  }

  const sent = await withdrawWith(none, letter)
  expect(sent.status(), await sent.text()).toBe(201)
  const naming = (await scene.rows('withdrawal_requests'))
    .filter(({ proof }) => JSON.stringify(proof ?? null).includes(letter))
    .map((row) => row['order_reference'])
  expect(naming, 'the requests naming her letter').toEqual([`QUAY-2026-${none.name}`])
  expect((await admin.request.get(fileAt(letter))).status(), 'the letter, to staff').toBe(200)
}

/** What an administrator asks of a signing request besides its page. */
const askedOfRequest = (request: APIRequestContext, id: string) => ({
  evidence: () => request.get(`/api/signatures/requests/${id}/evidence`),
  export: () => request.get(`/api/signatures/requests/${id}/export`),
  'an erasure': () =>
    request.post(`/api/signatures/requests/${id}/erasures`, { data: { signer: 'customer' } }),
})

/** 048. The first organisation's request, and hers, each with a signer to erase. */
const expectSigningFileOfHersAlone = async (scene: TenantScene): Promise<void> => {
  const { ownerA, admin, adminOwner } = scene.people
  const theirs = await sendAgreement(scene, ownerA, 'QuartziteMaintenance')
  const hers = await sendAgreement(scene, adminOwner, 'FeldsparMaintenance')
  const itsKey = await scene.underTest.mintKey(adminOwner, {
    organization: scene.organizations.b.id,
  })
  const signers = async (id: string) =>
    (await scene.rows('system.signature_subjects', { request_id: id })).length
  expect(await signers(theirs), 'the signer of the first').toBe(1)

  for (const [caller, request] of [
    ['at work in the second', adminOwner.request],
    ['a key naming the second', itsKey.request],
  ] as const) {
    for (const [what, ask] of Object.entries(askedOfRequest(request, hers)).slice(0, 2)) {
      expect((await ask()).status(), `${what} of hers, ${caller}`).toBe(200)
    }
    for (const [what, ask] of Object.entries(askedOfRequest(request, theirs))) {
      expect((await ask()).status(), `${what} of the first, ${caller}`).toBe(404)
    }
  }
  expect(await signers(theirs), 'nothing erased').toBe(1)
  expect(
    (await askedOfRequest(itsKey.request, hers)['an erasure']()).status(),
    'her own signer'
  ).toBe(200)
  expect(await signers(hers), 'her own signer, erased').toBe(0)

  // Staff who work in no organisation answer a signer who asks the operator.
  for (const [what, ask] of Object.entries(askedOfRequest(admin.request, theirs))) {
    expect((await ask()).status(), `${what} of the first, to staff`).toBe(200)
  }
  expect(await signers(theirs), 'erased by staff').toBe(0)
}

/** 049 */
const expectRefusedDeleteForgetsNothing = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB, adminOwner } = scene.people
  const fileWithTask = async ({ request }: ScenePerson, word: string) => {
    const project = await fileProject(request, { name: `${word}Footbridge`, status: 'open' })
    expect(project.status(), await project.text()).toBe(201)
    const { id } = (await project.json()) as { readonly id: string }
    const task = await request.post(recordsPath('tasks'), {
      data: { fields: { title: `${word} piles`, project: Number(id) } },
    })
    expect(task.status(), await task.text()).toBe(201)
    const taskId = String(((await task.json()) as { readonly id: string }).id)
    const renamed = await request.patch(recordsPath('tasks', taskId), {
      data: { fields: { title: `${word} piles, eight metres` } },
    })
    expect(renamed.status(), await renamed.text()).toBe(200)
    return { project: String(id), task: taskId }
  }
  const theirs = await fileWithTask(memberA, 'Quartzite')
  const hers = await fileWithTask(memberB, 'Feldspar')
  const history = () => readText(memberA.request, `${recordsPath('tasks', theirs.task)}/history`)
  const before = await history()
  expect(before).toContain('Quartzite piles')
  const forGood = (id: string) =>
    adminOwner.request.delete(`${recordsPath('projects', id)}?permanent=true`)

  expect((await forGood(hers.project)).status(), 'a project of hers').toBe(200)
  expect(await storedRecord(scene, 'tasks', hers.task), 'its task goes with it').toBeUndefined()

  expect((await forGood(theirs.project)).status(), 'a project of the first').toBe(404)
  expect(await storedRecord(scene, 'tasks', theirs.task)).toMatchObject({
    title: 'Quartzite piles, eight metres',
  })
  expect(await history(), 'what its task was').toBe(before)
}

/** 053 */
const expectStaffDeleteNoneOfSeveral = async (scene: TenantScene): Promise<void> => {
  const { memberA, admin } = scene.people
  const ids: string[] = []
  for (const name of ['Marble quay', 'Marble stair']) {
    const filed = await fileProject(memberA.request, { name, status: 'open' })
    expect(filed.status(), await filed.text()).toBe(201)
    const id = String(((await filed.json()) as { readonly id: string }).id)
    const renamed = await memberA.request.patch(recordsPath('projects', id), {
      data: { fields: { name: `${name}, second draft` } },
    })
    expect(renamed.status(), await renamed.text()).toBe(200)
    ids.push(id)
  }
  const histories = () =>
    Promise.all(
      ids.map((id) => readText(memberA.request, `${recordsPath('projects', id)}/history`))
    )
  const before = await histories()
  expect(before[0], 'what the first was named').toContain('Marble quay')

  const batch = `${recordsPath('projects')}/batch`
  for (const permanent of [false, true]) {
    const deleting = (named: readonly string[]) =>
      admin.request.delete(batch, { data: { ids: named, permanent } })
    const what = permanent ? 'for good' : 'to the trash'
    expect((await deleting(ids)).status(), `staff, ${what}`).toBe(404)
    expect((await deleting([MISSING_ID])).status(), `an id no record holds, ${what}`).toBe(404)
  }
  for (const id of ids) {
    expect(await storedRecord(scene, 'projects', id)).toMatchObject({ status: 'open' })
  }
  expect(await histories(), 'what they were').toEqual(before)

  const hers = await memberA.request.delete(batch, { data: { ids } })
  expect(hers.status(), await hers.text()).toBe(200)
  for (const id of ids) expect(await storedRecord(scene, 'projects', id)).toBeUndefined()
}

/** A task with its project and the three crews at work on it, filed by one person. */
const fileStaffedTask = async ({ request }: ScenePerson, word: string) => {
  const file = async (table: string, fields: Readonly<Record<string, unknown>>) => {
    const filed = await request.post(recordsPath(table), { data: { fields } })
    expect(filed.status(), await filed.text()).toBe(201)
    return String(((await filed.json()) as { readonly id: string | number }).id)
  }
  const project = await file('projects', { name: `${word}Viaduct`, status: 'open' })
  const crews = [
    await file('crews', { name: `${word} masons` }),
    await file('crews', { name: `${word} riggers` }),
    await file('crews', { name: `${word} painters` }),
  ] as const
  const task = await file('tasks', { title: `${word} span`, project: Number(project), crews })
  return { project, crews, task }
}

/** The crews a task names, read by a person of its organisation. */
const crewsOf = async ({ request }: ScenePerson, task: string): Promise<readonly string[]> => {
  const { fields } = JSON.parse(await readText(request, recordsPath('tasks', task))) as {
    readonly fields: { readonly crews?: readonly (string | { readonly id: string })[] }
  }
  return (fields.crews ?? [])
    .map((crew) => String(typeof crew === 'object' ? crew.id : crew))
    .toSorted()
}

/** 058 */
const expectOwnLinksAloneEnd = async (scene: TenantScene): Promise<void> => {
  const { memberA, memberB, adminOwner } = scene.people
  const theirs = await fileStaffedTask(memberA, 'Quartzite')
  const hers = await fileStaffedTask(memberB, 'Feldspar')
  const [first, second, third] = hers.crews
  const all = { theirs: theirs.crews.toSorted(), hers: hers.crews.toSorted() }
  const forGood = async (table: string, id: string) =>
    (await adminOwner.request.delete(`${recordsPath(table, id)}?permanent=true`)).status()
  const severalForGood = async (table: string, ids: readonly string[]) =>
    (
      await adminOwner.request.delete(`${recordsPath(table)}/batch`, {
        data: { ids, permanent: true },
      })
    ).status()
  expect(await crewsOf(memberA, theirs.task), 'the crews of the first').toEqual(all.theirs)

  // Every delete naming a record of the first is refused, and ends no link: not
  // even one of hers, named beside it.
  const refused = {
    'a crew of the first': () => forGood('crews', theirs.crews[0]),
    'a task of the first': () => forGood('tasks', theirs.task),
    'a project of the first, its task with it': () => forGood('projects', theirs.project),
    'several crews of the first': () => severalForGood('crews', theirs.crews),
    'a crew of hers, then one of the first': () =>
      severalForGood('crews', [first, theirs.crews[0]]),
    'a task of the first, then hers': () => severalForGood('tasks', [theirs.task, hers.task]),
  }
  for (const [what, attempt] of Object.entries(refused)) {
    expect(await attempt(), what).toBe(404)
    expect(await crewsOf(memberA, theirs.task), `${what}: the first's links`).toEqual(all.theirs)
    expect(await crewsOf(memberB, hers.task), `${what}: her links`).toEqual(all.hers)
  }

  // Records of hers go, alone, several at once and with their project, each with its own links.
  expect(await forGood('crews', first), 'a crew of hers').toBe(200)
  expect(await crewsOf(memberB, hers.task)).toEqual([second, third].toSorted())
  expect(await severalForGood('crews', [second]), 'another, in a batch').toBe(200)
  expect(await crewsOf(memberB, hers.task)).toEqual([third])
  expect(await forGood('projects', hers.project), 'her project').toBe(200)
  expect(await storedRecord(scene, 'tasks', hers.task), 'its task with it').toBeUndefined()
  expect(await storedRecord(scene, 'crews', third), 'the crew left').toMatchObject({
    name: 'Feldspar painters',
  })
  expect(await crewsOf(memberA, theirs.task), "the first's links, at the end").toEqual(all.theirs)
}

/** The Approve link of the mail a person got about a visit. */
const approveLinkOf = async (
  scene: TenantScene,
  { email }: ScenePerson,
  visit: string
): Promise<string> => {
  // The inbox lists a mail with the start of its text, not its body: read whatever it says.
  const about = (mail: object) => JSON.stringify(mail).includes(visit)
  const { HTML } = await scene.waitForMail(email, about)
  const [, href = 'no Approve link'] =
    HTML.match(/<a\b[^>]*href="([^"]+)"[^>]*>\s*Approve\s*<\/a>/) ?? []
  return href.replaceAll('&amp;', '&')
}

/** 050 */
const expectStaffAnswerFromTheMail = async (
  scene: TenantScene,
  mailpit: MailpitHelper
): Promise<void> => {
  const { memberA, ownerA, memberB, admin } = scene.people
  const { a, b } = scene.organizations
  const leaver = await scene.addPerson('leaver')
  await scene.addMember(a, leaver, 'member')
  const ask = async (person: ScenePerson, name: string) => {
    const asked = await start(person, 'approve-visit', { name })
    expect(asked.status(), await asked.text()).toBeLessThan(300)
  }
  await ask(memberA, 'QuartziteBalcony')
  const open = async (link: string) => {
    const { pathname, search } = new URL(link)
    return scene.visitor.get(`${pathname}${search}`)
  }
  const links = {
    colleague: await approveLinkOf(scene, ownerA, 'QuartziteBalcony'),
    staff: await approveLinkOf(scene, admin, 'QuartziteBalcony'),
    leaver: await approveLinkOf(scene, leaver, 'QuartziteBalcony'),
  }
  await removeFrom(ownerA, a, leaver)

  expect((await open(links.leaver)).status(), 'a person who left').toBe(404)
  // In the other organisation since, she answers what that one asks, and still not the first.
  await scene.addMember(b, leaver, 'member')
  await scene.workIn(leaver, b)
  await ask(memberB, 'FeldsparBalcony')
  const theirs = await open(await approveLinkOf(scene, leaver, 'FeldsparBalcony'))
  expect(theirs.status(), 'what the other asks').toBe(200)
  expect(await theirs.text()).toContain('FeldsparBalcony')
  expect((await open(links.leaver)).status(), 'a person of the other').toBe(404)
  const written = await mailpit.searchMessages(`to:"${memberB.email}" "QuartziteBalcony"`)
  expect(written, 'a mail to the other').toHaveLength(0)

  expect((await open(links.colleague)).status(), 'a colleague').toBe(200)
  const shown = await open(links.staff)
  expect(shown.status(), 'staff').toBe(200)
  expect(await shown.text()).toContain('QuartziteBalcony')

  const token = new URL(links.staff).searchParams.get('token') ?? ''
  const answered = await scene.visitor.post('/api/automations/approvals/email', { form: { token } })
  expect(answered.status(), await answered.text()).toBe(200)
  const requests = await scene.rows('system.automation_approval_requests')
  const decided = requests.filter(({ status }) => status === 'approved')
  expect(decided, 'the one she answered').toHaveLength(1)
  expect(decided[0]).toMatchObject({ approved_by_id: admin.userId, organization_id: a.id })
}

const leafletAt = (key: string) => `/api/buckets/leaflets/files/${encodeURIComponent(key)}`

/** 051 */
const expectPublicFileOfStaffKept = async (scene: TenantScene): Promise<void> => {
  const { admin, memberA } = scene.people
  const upload = async ({ request }: ScenePerson, name: string): Promise<string> => {
    const sent = await request.post('/api/buckets/leaflets/files', {
      multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.from(`${name}, 2026`) } },
    })
    expect(sent.status(), await sent.text()).toBeLessThan(300)
    return ((await sent.json()) as { readonly key: string }).key
  }
  const priceList = await upload(admin, 'price-list.txt')
  const poster = await upload(memberA, 'quartzite-poster.txt')

  expect((await memberA.request.delete(leafletAt(poster))).ok(), 'a file of hers').toBe(true)

  expect((await memberA.request.delete(leafletAt(priceList))).status(), 'a file of staff').toBe(404)
  for (const [who, request] of [
    ['a visitor', scene.visitor],
    ['a member', memberA.request],
  ] as const) {
    expect(await readText(request, leafletAt(priceList)), who).toContain('price-list.txt, 2026')
  }

  expect((await admin.request.delete(leafletAt(priceList))).ok(), 'by staff').toBe(true)
  expect((await scene.visitor.get(leafletAt(priceList))).status(), 'once staff removed it').toBe(
    404
  )
}

eachDialect(
  'US-TABLES-PERMISSIONS-ORGANIZATION-STAFF: Staff, visitors and shared tables',
  (dialect) => {
    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-021: staff read every organisation and write in none, which a declared job does',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp, mockServer }) => {
        // GIVEN: an open project in each organisation, and a job closing the one it is told
        const scene = await startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
          databaseEngine: dialect,
          people: ['admin'],
        })
        // WHEN: staff read both, try to change the second's, then start the job on it
        // THEN: each says whose it is, the three writes answer 404, and the job closes it
        await expectStaffReadAndJobsWrite(scene)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-022: a visitor is given nothing of a customer table and reads an open shared one',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp }) => {
        // GIVEN: a project in each organisation, and a help article open to everyone
        const scene = await startTenantApp(customerPortal(), {
          databaseEngine: dialect,
          people: ['none'],
        })
        // WHEN: a visitor, then a person of no organisation, try every road onto them
        // THEN: no project is shown, counted or found; the article is read
        await expectVisitorGetsNothing(scene)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-023: a withdrawal a visitor files reaches staff and no member',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp }) => {
        // GIVEN: a shared table of withdrawals that only staff read
        const scene = await startTenantApp(customerPortal(), {
          databaseEngine: dialect,
          people: ['memberA', 'ownerA', 'memberB', 'admin'],
        })
        // WHEN: a visitor files one, and members of both organisations look for it
        // THEN: staff read it; no member reads, counts or finds it
        await expectWithdrawalReachesStaffOnly(scene)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-024: a table staff write is read by both organisations and changed by neither',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp }) => {
        // GIVEN: the plans of the agency, shared by every organisation
        const scene = await startTenantApp(customerPortal(), {
          databaseEngine: dialect,
          people: ['memberA', 'memberB', 'admin'],
        })
        // WHEN: staff publish one, and a member of each reads it, then tries to change it
        // THEN: both read the same plan, and every change of theirs is refused
        await expectSharedTableGoesOneWay(scene)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-032: an administrator owning an organisation works in it, and reads all in the console',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp, page }) => {
        // GIVEN: one administrator owning the second organisation, and one belonging to none
        const scene = await startTenantApp(customerPortal(), {
          databaseEngine: dialect,
          people: ['admin', 'adminOwner'],
        })
        // WHEN: each opens the projects on the API, on the page and in the console
        // THEN: the first reads and changes hers alone, but both read everything in the console
        await expectOwningStaffWorkInTheirs(scene, page)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-046: a person working in no organisation attaches the file she just picked',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp }) => {
        // GIVEN: withdrawals any signed-in person sends, and a person who belongs to no organisation yet
        const scene = await startTenantApp(withSignedInWithdrawals(), {
          databaseEngine: dialect,
          people: ['none', 'memberA', 'admin'],
        })
        // WHEN: she picks a letter in the page and sends her withdrawal; others name her letter in theirs
        // THEN: hers is filed with the letter, which staff open; theirs are refused as naming no file
        await expectOwnUploadAttached(scene)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-054: where administrators need a passkey, staff signed in by password read only the organisation they work in',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp, page, executeQuery }) => {
        // GIVEN: an administrator of no organisation and one owning the second, both signed in by password
        const scene = await startTenantApp(passkeyPortal(), {
          databaseEngine: dialect,
          people: ['memberA', 'admin', 'adminOwner'],
        })
        // WHEN: each opens the projects, on the page, through the API and as from the console
        // THEN: the first finds none and the second hers; with a passkey, both find every one
        await expectStaffReadWithPasskey(scene, page, executeQuery)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-055: where administrators need a passkey, an automation staff start by password reads no other organisation, nor does its retry or a key of theirs',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: the same two administrators, and an automation listing the projects for whoever starts it
        const scene = await startTenantApp(passkeyPortal(), {
          databaseEngine: dialect,
          people: ['admin', 'adminOwner'],
          env: LISTING_STOPS,
        })
        // WHEN: each starts it by password, one that stopped is started again, and a key reads the projects
        // THEN: none reads an organisation its starter does not work in; started with a passkey, it lists both
        await expectWhatSheLeavesReadsNoMore(scene, executeQuery)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-048: an administrator at work in one organisation reads, exports and erases nothing of a signing request of another',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp, mockServer }) => {
        // GIVEN: an agreement sent by the first organisation, and one by an administrator owning the second
        const scene = await startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
          databaseEngine: dialect,
          people: ['ownerA', 'admin', 'adminOwner'],
        })
        // WHEN: she, then her key naming the second, asks for the proof, the copy and an erasure of each
        // THEN: the first's answers 404 and keeps its signer, hers answers; staff of none do all three
        await expectSigningFileOfHersAlone(scene)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-049: a permanent delete refused on a record of another organisation leaves the history of what is linked to it',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp }) => {
        // GIVEN: a project in each organisation, with a task that goes when its project does
        const scene = await startTenantApp(cascadingPortal(), {
          databaseEngine: dialect,
          people: ['memberA', 'memberB', 'adminOwner'],
        })
        // WHEN: an administrator at work in the second deletes each project for good
        // THEN: the first's answers 404 and its task keeps its history; hers goes with its task
        await expectRefusedDeleteForgetsNothing(scene)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-050: staff asked by mail for an approval of an organisation answer it from the mail',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp, mailpit }) => {
        // GIVEN: a visit of the first organisation waiting for a word, asked by mail of its people and of staff
        const scene = await startTenantApp(mailedPortal(), {
          databaseEngine: dialect,
          people: ['memberA', 'ownerA', 'memberB', 'admin'],
        })
        // WHEN: a person gone to the other organisation, a colleague and an administrator open their links
        // THEN: the first finds nothing, the others the request, and the administrator approves it
        await expectStaffAnswerFromTheMail(scene, mailpit)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-051: a file staff put in a public bucket is read by everyone and removed by staff alone',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp }) => {
        // GIVEN: a public bucket any signed-in person may remove files from, with one of staff and one of a member
        const scene = await startTenantApp(leafletPortal(), {
          databaseEngine: dialect,
          people: ['memberA', 'admin'],
        })
        // WHEN: the member removes each, then staff remove theirs
        // THEN: that of staff answers her 404 and stays open to all, until staff remove it
        await expectPublicFileOfStaffKept(scene)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-053: staff deleting several records of an organisation at once delete none',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp }) => {
        // GIVEN: two projects of the first organisation, each changed once
        const scene = await startTenantApp(cascadingPortal(), {
          databaseEngine: dialect,
          people: ['memberA', 'admin'],
        })
        // WHEN: staff delete both in one request, to the trash then for good; then a member does
        // THEN: staff are answered as for ids no record holds, and both keep their history; hers go
        await expectStaffDeleteNoneOfSeveral(scene)
      }
    )

    test(
      'APP-TABLES-ORGANIZATION-ISOLATION-058: a permanent delete ends the links to several of its own records, and none of another organisation',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startTenantApp }) => {
        // GIVEN: a task in each organisation, with its project and three crews at work on it
        const scene = await startTenantApp(cascadingPortal(), {
          databaseEngine: dialect,
          people: ['memberA', 'memberB', 'adminOwner'],
        })
        // WHEN: an administrator at work in the second deletes for good what is the first's, then what is hers
        // THEN: the first's answers 404 and every link stays; hers goes, with its own links alone
        await expectOwnLinksAloneEnd(scene)
      }
    )
  }
)

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

eachDialect('APP-TABLES-ORGANIZATION-STAFF-REGRESSION', (dialect) => {
  test(
    'APP-TABLES-ORGANIZATION-STAFF-REGRESSION: staff read every customer and a visitor none, and neither writes there',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startTenantApp, mockServer, page, executeQuery, mailpit }) => {
      test.setTimeout(360_000)
      const databaseEngine = dialect

      // One portal for both: its tasks go with their project, and its visits are approved by mail.
      // First: a later portal writes to the same people, and it reads the one mail each got.
      const mailed =
        await test.step('Setup: the portal with its cascade and its approvals by mail', () =>
          startTenantApp(
            { ...cascadingPortal(), automations: mailedPortal().automations },
            {
              databaseEngine,
              people: ['memberA', 'ownerA', 'memberB', 'admin', 'adminOwner'],
            }
          ))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-049: a delete refused for good', async () => {
        await expectRefusedDeleteForgetsNothing(mailed)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-053: several deleted by staff', async () => {
        await expectStaffDeleteNoneOfSeveral(mailed)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-058: the links a delete for good ends', async () => {
        await expectOwnLinksAloneEnd(mailed)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-050: an approval answered from the mail', async () => {
        await expectStaffAnswerFromTheMail(mailed, mailpit)
      })

      const portal = await test.step('Setup: the portal, its two organisations and everyone', () =>
        startTenantApp(customerPortal(), { databaseEngine, freshDatabase: true }))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-032: an administrator owning an organisation', async () => {
        await expectOwningStaffWorkInTheirs(portal, page)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-022: a visitor', async () => {
        await expectVisitorGetsNothing(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-023: a withdrawal filed by a visitor', async () => {
        await expectWithdrawalReachesStaffOnly(portal)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-024: a table staff write for all', async () => {
        await expectSharedTableGoesOneWay(portal)
      })

      const work = await test.step('Setup: the portal with its jobs and signatures', () =>
        startTenantApp(workPortal(mockServer.getApiUrl('on-project')), {
          databaseEngine,
          freshDatabase: true,
          people: ['ownerA', 'admin', 'adminOwner'],
        }))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-048: the proof of a request, by an administrator', async () => {
        await expectSigningFileOfHersAlone(work)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-021: staff read everywhere and a job writes', async () => {
        await expectStaffReadAndJobsWrite(work)
      })

      const files =
        await test.step('Setup: the portal with its public bucket, whose people send withdrawals from a page', () =>
          startTenantApp(
            { ...withSignedInWithdrawals(), buckets: leafletPortal().buckets },
            { databaseEngine, freshDatabase: true, people: ['none', 'memberA', 'admin'] }
          ))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-051: a public file of staff, removed by staff alone', async () => {
        await expectPublicFileOfStaffKept(files)
      })

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-046: the file she just picked, attached by her alone', async () => {
        await expectOwnUploadAttached(files)
      })

      const passkeys =
        await test.step('Setup: the portal asking its administrators for a passkey', () =>
          startTenantApp(passkeyPortal(), {
            databaseEngine,
            freshDatabase: true,
            people: ['memberA', 'admin', 'adminOwner'],
          }))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-054: staff signed in by password, then with a passkey', async () => {
        await expectStaffReadWithPasskey(passkeys, page, executeQuery)
      })

      const listing = await test.step('Setup: the same portal, its list stopping on an error', () =>
        startTenantApp(passkeyPortal(), {
          databaseEngine,
          freshDatabase: true,
          people: ['admin', 'adminOwner'],
          env: LISTING_STOPS,
        }))

      await test.step('APP-TABLES-ORGANIZATION-ISOLATION-055: what staff start by password, and its retry', async () => {
        await expectWhatSheLeavesReadsNoMore(listing, executeQuery)
      })
    }
  )
})
