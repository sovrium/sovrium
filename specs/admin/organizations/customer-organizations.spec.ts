/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { refuseByteDelete } from '@/specs/account/_local-store'
import { readIn } from '@/specs/admin/console/dashboard/_customer-organizations'
import { countNamed } from '@/specs/authentication/_organizations'
import { eachDialect, expect, test } from '@/specs/fixtures'
import { asBearer, discoverMcpResourceIdentifier, McpTestHelper } from '@/specs/fixtures/mcp'
import { generatePkcePair, OAuthTestHelper } from '@/specs/fixtures/oauth'
import {
  PASSKEY_SERVER_ENV,
  registerPasskeyFromAccountPage,
  signInWithPasskey,
} from '@/specs/fixtures/passkeys'
import { addVirtualAuthenticator } from '@/specs/fixtures/webauthn'
import { sqlFor } from '@/specs/helpers/account-erasure'
import { readJson, readText } from '@/specs/helpers/two-organizations'
import {
  attachPlan,
  auditLinesOf,
  CONFIRMATION_MINUTES,
  joinersOffice,
  officeAskingForPasskeys,
  officeOfOneCompany,
  officeOnAFolder,
  openCustomer,
  openedMinutesAgo,
  readAsStaff,
  recast,
  staffPath,
  standingOf,
} from './_joiners-office'
import type { OfficeOnAFolder } from './_joiners-office'
import type { AppEncoded } from '@/domain/models/app'
import type { SceneKey, ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * E2E Tests for one customer organisation, read and ended by staff
 *
 * User Story: US-ADMIN-ORGANIZATIONS-CUSTOMER-ORGANIZATIONS
 * Source: docs/user-stories/as-business-admin/admin/organizations/customer-organizations.md
 * Decision: DEC-2065 (points 21 to 24)
 * Contracts: src/domain/models/api/auth/organization-surfaces/staff-organizations.ts
 *
 * An address nobody serves answers 404 too, so a 404 is asserted only beside the same
 * address answering the person it is for.
 *
 * What closing and erasing do to the data is `specs/account/organization-lifecycle.spec.ts`;
 * here is who may ask, how, and what is answered.
 *
 * Spawned servers: what is stored runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

type Close = { readonly closedAt: string }
type Refusal = { readonly message: string; readonly reason?: string }

const NOBODY = { id: '00000000-0000-4000-8000-000000000000' }

const jobsPath = (id?: string | number) =>
  `/api/tables/jobs/records${id === undefined ? '' : `/${id}`}`

/** Ask for an act that ends an organisation, by the name typed. */
const askFor = (
  request: APIRequestContext,
  act: 'close' | 'erase',
  organization: Pick<SceneOrganization, 'id' | 'name'>
): Promise<APIResponse> =>
  request.post(staffPath(organization, act), { data: { name: organization.name } })

/** The body of an answer, its status checked first. */
const answered = async <Body>(
  answer: Promise<APIResponse>,
  status: number,
  what: string
): Promise<Body> => {
  const response = await answer
  const text = await response.text()
  expect(response.status(), `${what}: ${text.slice(0, 300)}`).toBe(status)
  return JSON.parse(text) as Body
}

/** The four requests about one organisation, each with its status. */
const statusesOfTheFour = async (
  request: APIRequestContext,
  organization: SceneOrganization
): Promise<readonly number[]> => [
  (await request.get(staffPath(organization))).status(),
  (await request.get(staffPath(organization, 'members'))).status(),
  (await askFor(request, 'close', organization)).status(),
  (await askFor(request, 'erase', organization)).status(),
]

/** Everything the database holds of an organisation, to say that nothing changed. */
const heldFor = async (scene: TenantScene, organization: SceneOrganization) => ({
  standing: await standingOf(scene, organization),
  rows: await scene.countRowsOf(organization),
  people: (await scene.rows('auth.member', { organization_id: organization.id })).length,
})

// ─── One helper per criterion ───────────────────────────────────────────────

/** 001 */
const expectOneRead = async (scene: TenantScene): Promise<void> => {
  const { admin, none, memberA } = scene.people
  const opened = await openCustomer(scene, {
    name: 'Brindle Joinery',
    legalName: 'Brindle Joinery Limited',
    owner: none,
  })
  await scene.addMember(opened, memberA, 'member')
  const [record] = await scene.rows('customers', { organization_id: opened.id })

  const read = await readAsStaff(admin.request, opened)

  expect(read).toMatchObject({
    id: opened.id,
    name: 'Brindle Joinery',
    status: 'open',
    memberCount: 2,
    owners: [none.email],
    closedAt: null,
    record: {
      table: 'customers',
      id: String(record?.['id']),
      title: 'Brindle Joinery Limited',
    },
  })
  expect(Math.abs(Date.parse(read.createdAt) - Date.now()), 'opened just now').toBeLessThan(120_000)

  const closedAt = await scene.underTest.close(none, opened)
  expect(await readAsStaff(admin.request, opened), 'once closed').toMatchObject({
    status: 'closed',
    closedAt,
    memberCount: 2,
    record: { title: 'Brindle Joinery Limited' },
  })
}

/** 002, in an app serving organisations. */
const expectErasedOneHasNoName = async (scene: TenantScene): Promise<void> => {
  const { admin, none } = scene.people
  const opened = await openCustomer(scene, {
    name: 'Sable Interiors',
    legalName: 'Sable Interiors Limited',
    owner: none,
  })
  const closedAt = await scene.underTest.close(none, opened)
  await scene.underTest.erase(opened)

  const text = await readText(admin.request, staffPath(opened))
  expect((JSON.parse(text) as { readonly organization: object }).organization).toMatchObject({
    id: opened.id,
    name: null,
    status: 'erased',
    memberCount: 0,
    owners: [],
    closedAt,
    record: null,
  })
  expect(text, 'nothing says who it was').not.toMatch(/sable/i)
  expect(text).not.toContain(none.email)
  expect((await admin.request.get(staffPath(NOBODY))).status(), 'an unknown id').toBe(404)
}

/** 002, in an app that serves one company. */
const expectNoneToRead = async (request: APIRequestContext): Promise<void> => {
  expect((await request.get('/api/admin/users')).status(), 'the console answers her').toBe(200)
  expect((await request.get(staffPath(NOBODY))).status(), 'an organisation').toBe(404)
}

/** 003 */
const expectItsPeopleRead = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { admin, ownerA, memberA, ownerB, memberB } = scene.people
  const { a } = scene.organizations
  const third = await scene.addPerson('hugo')
  await scene.addMember(a, third, 'member')
  const page = (query: string, organization: SceneOrganization = a) =>
    readJson<{
      readonly members: readonly {
        readonly name: string | null
        readonly email: string
        readonly role: string
        readonly joinedAt: string
        readonly nameLabel: string
        readonly mayBecomeOwner: boolean
      }[]
      readonly total: number
    }>(admin.request, `${staffPath(organization, 'members')}?${query}`)

  const first = await page('limit=2')
  const second = await page('limit=2&offset=2')

  expect([first.total, second.total], 'the true number on each page').toEqual([3, 3])
  expect([first.members.length, second.members.length]).toEqual([2, 1])
  expect(first.members[0], 'owners first').toMatchObject({
    name: ownerA.name,
    email: ownerA.email,
    role: 'owner',
  })
  const everyone = [...first.members, ...second.members]
  expect(everyone.map(({ email }) => email).sort()).toEqual(
    [ownerA.email, memberA.email, third.email].sort()
  )
  for (const { joinedAt, email } of everyone) {
    expect(Number.isNaN(Date.parse(joinedAt)), `${email} joined on a date`).toBe(false)
  }
  for (const { email } of [ownerB, memberB, admin]) {
    expect(JSON.stringify(everyone), 'somebody of another').not.toContain(email)
  }

  // Staff are offered to name an owner only where it is open and nobody owns it.
  const offered = async (organization: SceneOrganization) =>
    (await page('limit=10', organization)).members.map(({ mayBecomeOwner }) => mayBecomeOwner)
  expect(await offered(a), 'an organisation somebody owns').toEqual([false, false, false])
  const ownerless = await scene.createOrganization('Ruston Glass', [
    [memberA, 'member'],
    [third, 'member'],
  ])
  expect(await offered(ownerless), 'nobody owns it').toEqual([true, true])
  // An account without a name is called by its address.
  await executeQuery(
    `UPDATE ${sqlFor(scene.dialect).auth('user')} SET name = '' WHERE id = '${third.userId}'`
  )
  const { members } = await page('limit=10', ownerless)
  expect(members.map(({ nameLabel }) => nameLabel).sort()).toEqual(
    [memberA.name, third.email].sort()
  )
  await answered<Close>(askFor(admin.request, 'close', ownerless), 200, 'closing')
  expect(await offered(ownerless), 'closed').toEqual([false, false])
  // What her colleagues read of one another says nothing of what staff may do.
  const hers = await readText(memberA.request, `/api/organizations/${a.id}/members`)
  expect(hers).toContain(ownerA.email)
  expect(hers).not.toMatch(/mayBecomeOwner|nameLabel/)
}

/** 004 */
const expectNobodyElseAsks = async (scene: TenantScene): Promise<void> => {
  const { admin, ownerA, memberA } = scene.people
  const { a } = scene.organizations
  await scene.seedRecord('jobs', { title: 'Oak staircase, Chorley' }, a)
  // The same addresses answer staff, or a 404 below would say nothing.
  await readAsStaff(admin.request, a)
  await readText(admin.request, staffPath(a, 'members'))
  const before = await heldFor(scene, a)

  const refused = [404, 404, 404, 404]
  expect(await statusesOfTheFour(memberA.request, a), 'a member').toEqual(refused)
  expect(await statusesOfTheFour(ownerA.request, a), 'its owner').toEqual(refused)
  expect(await statusesOfTheFour(scene.visitor, a), 'a visitor').toEqual(refused)
  const guest = await scene.visitor.post('/api/auth/sign-in/anonymous', { data: {} })
  expect(guest.status(), await guest.text()).toBe(200)
  expect(await statusesOfTheFour(scene.visitor, a), 'a guest').toEqual(refused)

  expect(await heldFor(scene, a), 'nothing changed').toEqual(before)
  // The act itself is served: staff who ask for it get an answer about the organisation.
  const early = await askFor(admin.request, 'erase', a)
  expect(early.status(), 'staff, erasing an open one').toBe(409)
}

/** 005 */
const expectClosedByStaff = async (scene: TenantScene): Promise<void> => {
  const { admin, ownerA, memberA } = scene.people
  const { a, b } = scene.organizations
  const job = await scene.seedRecord('jobs', { title: 'Sash windows, Preston' }, a)
  expect((await memberA.request.get(jobsPath(job))).status(), 'before').toBe(200)

  const { closedAt } = await answered<Close>(askFor(admin.request, 'close', a), 200, 'closing')

  expect(Math.abs(Date.parse(closedAt) - Date.now()), 'closed just now').toBeLessThan(60_000)
  for (const person of [ownerA, memberA]) {
    expect((await person.request.get(jobsPath(job))).status(), person.name).toBe(404)
  }
  expect(await readAsStaff(admin.request, a)).toMatchObject({ status: 'closed', closedAt })
  expect((await admin.request.get(jobsPath(job))).status(), 'kept for staff').toBe(200)
  expect(await standingOf(scene, b), 'the other one').toBe('open')
  expect(await auditLinesOf(admin.request, a, 'organization.closed')).toMatchObject([
    {
      actor: { type: 'user', id: admin.userId, email: admin.email },
      resource: { type: 'organization', id: a.id },
    },
  ])
}

/** What she is told, in the language she reads the console in. */
const OTHER_NAME = {
  'en-US': 'That is not the name this organisation has now. Check it, then ask again.',
  'fr-FR':
    'Ce n\u2019est pas le nom actuel de cette organisation. V\u00e9rifie-le, puis recommence.',
} as const
const PASSKEY_FIRST = {
  'en-US': 'Use your passkey, then ask again.',
  'fr-FR': 'Utilise ta cl\u00e9 d\u2019acc\u00e8s, puis recommence.',
} as const
const LANGUAGES = ['fr-FR', 'en-US'] as const

/** 006 */
const expectNameAndFirstDateKept = async (scene: TenantScene): Promise<void> => {
  const { admin, memberA } = scene.people
  const { a, b } = scene.organizations
  for (const name of [b.name, '', 'First']) {
    const refused = await askFor(admin.request, 'close', { ...a, name })
    expect(refused.status(), `"${name}": ${await refused.text()}`).toBe(400)
  }
  for (const language of LANGUAGES) {
    await readIn(admin, language)
    for (const act of ['close', 'erase'] as const) {
      const asked = askFor(admin.request, act, { ...a, name: b.name })
      const { message } = await answered<Refusal>(asked, 400, `${act}, by another name`)
      expect(message, `${act}, ${language}`).toBe(OTHER_NAME[language])
    }
  }
  expect(await standingOf(scene, a), 'after another name').toBe('open')
  expect((await memberA.request.get(jobsPath())).status(), 'its people still work').toBe(200)

  await answered<Close>(askFor(admin.request, 'close', a), 200, 'closing')
  await scene.moveClosingDateBack(a, 3)
  const { closedAt: first } = await readAsStaff(admin.request, a)

  const again = await answered<Close>(askFor(admin.request, 'close', a), 200, 'closing again')

  expect(again.closedAt, 'the first date').toBe(first)
  expect(Date.now() - Date.parse(again.closedAt), 'three days ago').toBeGreaterThan(2 * 86_400_000)
  expect(await auditLinesOf(admin.request, a, 'organization.closed')).toHaveLength(1)
}

/** 007 */
const expectOpenOneNotErased = async (scene: TenantScene): Promise<void> => {
  const { admin, memberA } = scene.people
  const { a } = scene.organizations
  const job = await scene.seedRecord('jobs', { title: 'Oak staircase, Chorley' }, a)
  const before = await heldFor(scene, a)

  const refusal = await answered<Refusal>(askFor(admin.request, 'erase', a), 409, 'erasing it open')

  expect(refusal.reason).toBe('open')
  expect(await heldFor(scene, a), 'nothing of it is touched').toEqual(before)
  expect((await memberA.request.get(jobsPath(job))).status(), 'its people still work').toBe(200)
  expect(await auditLinesOf(admin.request, a, 'organization.erased')).toEqual([])
}

/** 008 */
const expectErasedByStaff = async (scene: TenantScene): Promise<void> => {
  const { admin, memberA } = scene.people
  const { a, b } = scene.organizations
  const job = await scene.seedRecord('jobs', { title: 'Sash windows, Preston' }, a)
  const other = await scene.seedRecord('jobs', { title: 'Shop front, Leyland' }, b)
  const key = await attachPlan(memberA, job, 'Four sashes, box frames')
  await answered<Close>(askFor(admin.request, 'close', a), 200, 'closing')
  const refused = await askFor(admin.request, 'erase', { ...a, name: b.name })
  expect(refused.status(), 'by another name').toBe(400)
  expect(await scene.rows('jobs', { id: Number(job) }), 'by another name').toHaveLength(1)

  const erased = await answered<object>(askFor(admin.request, 'erase', a), 200, 'erasing')

  expect(erased).toEqual({ status: 'erased' })
  expect(await scene.rows('jobs', { organization_id: a.id }), 'its records').toEqual([])
  expect(await scene.rows('system.file_storage_metadata', { key }), 'its files').toEqual([])
  expect(await scene.rows('auth.member', { organization_id: a.id }), 'the places').toEqual([])
  expect(await scene.rows('auth.user', { id: memberA.userId }), 'her account stays').toHaveLength(1)
  expect(await scene.rows('jobs', { id: Number(other) }), 'the other one').toHaveLength(1)
  expect(await standingOf(scene, a)).toBe('erased')

  expect(await answered<object>(askFor(admin.request, 'erase', a), 200, 'asked again')).toEqual({
    status: 'erased',
  })
  expect(await auditLinesOf(admin.request, a, 'organization.erased')).toMatchObject([
    { actor: { type: 'user', id: admin.userId }, resource: { id: a.id } },
  ])
}

/** 009, held by the records of another. */
const expectHeldByALink = async (scene: TenantScene): Promise<void> => {
  const { admin } = scene.people
  const { a, b } = scene.organizations
  const job = await scene.seedRecord('jobs', { title: 'Oak staircase, Chorley' }, a)
  for (const reference of ['Q-2026-08', 'Q-2026-09']) {
    await scene.seedRecord('quotes', { reference, job: Number(job) }, b)
  }
  await answered<Close>(askFor(admin.request, 'close', a), 200, 'closing')
  const before = await heldFor(scene, a)

  const refusal = await answered<Refusal>(askFor(admin.request, 'erase', a), 409, 'erasing')

  expect(refusal.reason).toBe('linked')
  expect(refusal.message, 'the table that holds it, and how many').toContain(
    '2 records of quotes (job)'
  )
  expect(refusal.message).toContain('Nothing was deleted.')
  expect(await heldFor(scene, a), 'nothing is deleted').toEqual(before)

  // An administrator who reads the console in French is refused in French.
  await readIn(admin, 'fr-FR')
  const french = await answered<Refusal>(
    askFor(admin.request, 'erase', a),
    409,
    'erasing, in French'
  )
  expect(french.reason, 'the word for a program is the same').toBe('linked')
  expect(french.message).toContain('2 enregistrements de quotes (job)')
  expect(french.message).toContain('Rien n\u2019a \u00e9t\u00e9 effac\u00e9.')
  await readIn(admin, 'en-US')
}

/** 009, held by a store the settings do not reach. */
const expectHeldByAStore = async (office: OfficeOnAFolder): Promise<void> => {
  const { scene, folder, keepFilesIn } = office
  const { admin, memberA } = scene.people
  const warehouse = await scene.createOrganization('Harrow Shopfitting', [[memberA, 'member']])
  await scene.workIn(memberA, warehouse)
  const job = await scene.seedRecord('jobs', { title: 'Counter, Garstang' }, warehouse)
  const key = await attachPlan(memberA, job, 'Three metres, beech top')
  const [stored] = await scene.rows('system.file_storage_metadata', { key })
  await answered<Close>(askFor(admin.request, 'close', warehouse), 200, 'closing')
  const before = await heldFor(scene, warehouse)

  await keepFilesIn('an empty one')
  const refusal = await answered<Refusal>(
    askFor(admin.request, 'erase', warehouse),
    409,
    'erasing from elsewhere'
  )

  expect(refusal.reason).toBe('store-out-of-reach')
  expect(refusal.message, 'the store that holds it').toContain(String(stored?.['store']))
  expect(refusal.message).toContain('Nothing was deleted.')
  expect(await heldFor(scene, warehouse), 'nothing is deleted').toEqual(before)
  expect(existsSync(join(folder, key)), 'nor the file').toBe(true)
  await keepFilesIn('the folder')
}

/** 010 */
const expectFilesLeftFinished = async (office: OfficeOnAFolder): Promise<void> => {
  const { scene, folder } = office
  const { admin, memberA } = scene.people
  const { a } = scene.organizations
  await scene.workIn(memberA, a)
  const job = await scene.seedRecord('jobs', { title: 'Sash windows, Preston' }, a)
  const key = await attachPlan(memberA, job, 'Four sashes, box frames')
  await answered<Close>(askFor(admin.request, 'close', a), 200, 'closing')
  const storeAnswers = await refuseByteDelete(folder, key)

  const refusal = await answered<Refusal>(askFor(admin.request, 'erase', a), 409, 'erasing')

  expect(refusal.reason).toBe('files-left')
  expect(refusal.message, 'how many are left').toContain('1 file is left.')
  expect(refusal.message, 'its records are gone').not.toContain('Nothing was deleted')
  expect(await standingOf(scene, a), 'not erased yet').toBe('closed')

  await storeAnswers()
  expect(await answered<object>(askFor(admin.request, 'erase', a), 200, 'asked again')).toEqual({
    status: 'erased',
  })
  expect(existsSync(join(folder, key)), 'the file').toBe(false)
  expect(await standingOf(scene, a)).toBe('erased')
}

/** An assistant an administrator connects, reading the console with her consent, for one organisation. */
const connectConsoleAssistant = async (
  scene: TenantScene,
  person: ScenePerson,
  organization: SceneOrganization
): Promise<string> => {
  const redirectUri = 'http://localhost:33418/callback'
  const oauth = new OAuthTestHelper(person.request, async () => scene.people.admin.request)
  const { client_id: clientId } = await oauth.registerClient({
    clientName: 'Office assistant',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const { codeVerifier, codeChallenge } = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(person.request)
  const { code } = await oauth.getAuthorizationCodeWithPkce({
    clientId,
    redirectUri,
    scope: 'openid console',
    codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
    organization: organization.id,
  })
  return (await oauth.exchangeCode({ clientId, code, redirectUri, codeVerifier, resource }))
    .access_token
}

/** A key that names no organisation, as one made before the app served several. */
const keyNamingNone = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  person: ScenePerson
) => {
  const key = await scene.underTest.mintKey(person)
  const { rowCount } = await executeQuery(
    `UPDATE ${sqlFor(scene.dialect).auth('api_key')} SET scope = NULL, organization_id = NULL WHERE id = '${key.id}'`
  )
  expect(rowCount, 'the key exists').toBe(1)
  return key
}

/** What the page of one organisation holds for whoever asks: its people, and the acts that end it. */
const drawnFor = async (request: APIRequestContext, organization: SceneOrganization) => {
  const html = await readText(request, `/_admin/organizations/${organization.id}`)
  return {
    facts: html.includes(organization.name) && html.includes('Opened'),
    people: html.includes('>People</h2>') || html.includes(staffPath(organization, 'members')),
    ending: html.includes('Close or erase'),
    asks: (['close', 'erase'] as const).filter((act) =>
      html.includes(staffPath(organization, act))
    ),
  }
}

/** Whether the page of the list offers to open one: the button, or the form behind it. */
const offersToOpen = async (request: APIRequestContext): Promise<boolean> => {
  const html = await readText(request, '/_admin/organizations')
  expect(html.includes('>Organisations</h1>'), 'the page of the list').toBe(true)
  return html.includes('Open an organisation') || html.includes('"/api/organizations"')
}

/** 011, the two pages: what a route refuses a key, the page does not draw for it. */
const expectPagesOfferNoKeyAnAct = async (
  person: ScenePerson,
  { ofOne, ofNone }: { readonly ofOne: SceneKey; readonly ofNone: SceneKey },
  { open, closed }: { readonly open: SceneOrganization; readonly closed: SceneOrganization }
): Promise<void> => {
  const whole = { facts: true, people: true, ending: true }
  const factsAlone = { facts: true, people: false, ending: false, asks: [] }
  const signedIn = async (when: string) => {
    expect(await drawnFor(person.request, open), when).toEqual({ ...whole, asks: ['close'] })
    expect(await drawnFor(person.request, closed), when).toEqual({ ...whole, asks: ['erase'] })
    expect(await offersToOpen(person.request), when).toBe(true)
  }

  // Before and after each key: a page drawn for one is never the other's.
  await signedIn('signed in, before any key')
  expect.soft(await drawnFor(ofOne.request, open), 'a key of one').toEqual(factsAlone)
  expect.soft(await offersToOpen(ofOne.request), 'a key of one, the list').toBe(false)
  await signedIn('signed in, after the key of one')
  for (const organization of [open, closed]) {
    const drawn = await drawnFor(ofNone.request, organization)
    expect.soft(drawn, `a key of none, ${organization.name}`).toEqual(factsAlone)
  }
  expect.soft(await offersToOpen(ofNone.request), 'a key of none, the list').toBe(false)
  await signedIn('signed in, after the key of none')
}

/** 011 */
const expectNoProgramAsks = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { adminOwner } = scene.people
  const { b } = scene.organizations
  const closedOne = await scene.createOrganization('Sable Interiors', [[adminOwner, 'owner']])
  await scene.underTest.close(adminOwner, closedOne)
  // Both programs are for the organisation she owns: the one they could best claim to end.
  const key = await scene.underTest.mintKey(adminOwner)
  const token = await connectConsoleAssistant(scene, adminOwner, b)
  // Signed in she reads its people, and both programs read what they read today.
  expect(await readText(adminOwner.request, staffPath(b, 'members'))).toContain(adminOwner.email)
  expect(await readText(key.request, '/api/admin/organizations'), 'her key').toContain(b.id)
  const assistant = new McpTestHelper(scene.visitor)
  await assistant.connect('http', asBearer(token))
  const tools = (await assistant.listTools()).tools.map(({ name }) => name)
  expect(tools, 'her assistant').toContain('joiners-office_admin_customer_organizations_list')
  const before = [await heldFor(scene, b), await heldFor(scene, closedOne)]

  const byToken = { headers: { Authorization: `Bearer ${token}` } }
  for (const act of ['close', 'erase'] as const) {
    for (const organization of [b, closedOne]) {
      const data = { name: organization.name }
      const path = staffPath(organization, act)
      expect((await key.request.post(path, { data })).status(), `a key, ${act}`).toBe(404)
      const asked = await scene.visitor.post(path, { data, ...byToken })
      expect(asked.status(), `an assistant, ${act}`).toBe(404)
    }
  }
  const people = staffPath(b, 'members')
  expect((await key.request.get(people)).status(), 'a key, its people').toBe(404)
  expect((await scene.visitor.get(people, byToken)).status(), 'an assistant').toBe(404)
  expect(
    tools.filter((name) => /organi[sz]ations?_(close|erase|members|people)/.test(name)),
    'no tool does it either'
  ).toEqual([])
  expect([await heldFor(scene, b), await heldFor(scene, closedOne)], 'nothing changed').toEqual(
    before
  )
  const keys = { ofOne: key, ofNone: await keyNamingNone(scene, executeQuery, adminOwner) }
  await expectPagesOfferNoKeyAnAct(adminOwner, keys, { open: b, closed: closedOne })
}

/** 012 */
const expectPasskeyAskedAgain = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  page: Page
): Promise<void> => {
  const { admin } = scene.people
  const { a } = scene.organizations
  const job = await scene.seedRecord('jobs', { title: 'Oak staircase, Chorley' }, a)
  await scene.showPageAs(admin)
  await addVirtualAuthenticator(page)
  await registerPasskeyFromAccountPage(page)
  const usesHerPasskey = async () => {
    await page.context().clearCookies()
    await signInWithPasskey(page)
  }
  const ask = (act: 'close' | 'erase') =>
    page.request.post(staffPath(a, act), {
      data: { name: a.name },
      headers: { origin: new URL(page.url()).origin },
    })
  const passkeyUsed = (minutes: number) => openedMinutesAgo(scene, executeQuery, admin, minutes)

  await usesHerPasskey()
  await passkeyUsed(CONFIRMATION_MINUTES + 1)
  for (const language of LANGUAGES) {
    await readIn(admin, language)
    const closing = await answered<Refusal>(ask('close'), 403, 'closing, her passkey used long ago')
    expect(closing.reason, 'the word for a program is the same').toBe('passkey-needed')
    expect(closing.message, language).toBe(PASSKEY_FIRST[language])
  }
  expect(await standingOf(scene, a), 'after the refusal').toBe('open')

  await usesHerPasskey()
  await answered<Close>(ask('close'), 200, 'closing, her passkey just used')
  expect(await standingOf(scene, a)).toBe('closed')

  await passkeyUsed(CONFIRMATION_MINUTES + 1)
  const erasing = await answered<Refusal>(ask('erase'), 403, 'erasing, her passkey used long ago')
  expect(erasing.reason).toBe('passkey-needed')
  expect(await scene.rows('jobs', { id: Number(job) }), 'after the refusal').toHaveLength(1)

  // Once is enough for the minutes that follow.
  await usesHerPasskey()
  await passkeyUsed(CONFIRMATION_MINUTES - 1)
  expect(await answered<object>(ask('erase'), 200, 'erasing within the five minutes')).toEqual({
    status: 'erased',
  })
  expect(await scene.rows('jobs', { id: Number(job) })).toEqual([])
}

/** 013 */
const expectNameEnough = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { admin } = scene.people
  const { b } = scene.organizations
  await openedMinutesAgo(scene, executeQuery, admin, 12 * CONFIRMATION_MINUTES)
  await answered<Close>(askFor(admin.request, 'close', b), 200, 'closing by the name')
  expect(await answered<object>(askFor(admin.request, 'erase', b), 200, 'erasing')).toEqual({
    status: 'erased',
  })
}

/** What staff read, without the record that describes each organisation. */
const withoutRecords = (text: string): unknown =>
  JSON.parse(text, (key, value: unknown) => (key === 'recordId' || key === 'record' ? null : value))

/** 014, the table of the customers naming who reads it, and not them. */
const expectReadOnlyStaffEndNothing = async (scene: TenantScene): Promise<void> => {
  const { admin, ownerA } = scene.people
  const { a } = scene.organizations
  await scene.seedRecord('customers', { legal_name: 'Fylde Orchards Limited' }, a)
  expect((await readAsStaff(admin.request, a)).record, 'an administrator').toMatchObject({
    title: 'Fylde Orchards Limited',
  })
  // `operator` is the older name of the same standing.
  const readers = [
    await scene.addPerson('auditor', { appRole: 'admin-viewer' }),
    await scene.addPerson('desk-operator', { appRole: 'operator' }),
  ]
  const before = await heldFor(scene, a)
  for (const { request, name } of readers) {
    for (const path of ['/api/admin/organizations', staffPath(a), staffPath(a, 'members')]) {
      const hers = await readText(request, path)
      expect(JSON.parse(hers), `${name} reads ${path}`).toEqual(
        withoutRecords(await readText(admin.request, path))
      )
      expect(hers, path).toContain(ownerA.email)
    }
    for (const act of ['close', 'erase'] as const) {
      expect((await askFor(request, act, a)).status(), `${name}: ${act}`).toBe(404)
    }
  }
  expect(await heldFor(scene, a), 'nothing changed').toEqual(before)
  // The same act answers somebody who may ask for it.
  expect((await askFor(admin.request, 'erase', a)).status(), 'staff').toBe(409)
}

/** The office whose customers are read by whoever is signed in. */
const officeOfOpenCustomers = () => {
  const office = joinersOffice()
  return {
    ...office,
    tables: office.tables!.map((table) =>
      table.name === 'customers' ? { ...table, permissions: { read: 'authenticated' } } : table
    ),
  } satisfies AppEncoded
}

/** 014, once that table is open to them. Last on its office: it starts the app again. */
const expectRecordReadWhereOpen = async (scene: TenantScene): Promise<void> => {
  const { admin } = scene.people
  const reader = await scene.addPerson('ledger-auditor', { appRole: 'admin-viewer' })
  const orchard = await scene.createOrganization('Wyre Orchards', [])
  await scene.seedRecord('customers', { legal_name: 'Wyre Orchards Limited' }, orchard)
  expect(await readAsStaff(reader.request, orchard), 'before').toMatchObject({
    name: 'Wyre Orchards',
    record: null,
  })

  await scene.restart({ app: officeOfOpenCustomers() })

  const { record } = await readAsStaff(reader.request, orchard)
  expect(record).toMatchObject({ table: 'customers', title: 'Wyre Orchards Limited' })
  expect(record).toEqual((await readAsStaff(admin.request, orchard)).record)
}

/** 015 */
const expectOwnerWithAnAccount = async (scene: TenantScene): Promise<void> => {
  const { admin } = scene.people
  const customers = (await scene.rows('customers')).length
  const refusal = await answered<Refusal>(
    admin.request.post('/api/organizations', {
      data: {
        name: 'Larch Cabinets',
        owner: scene.address('nobody-yet'),
        record: { legal_name: 'Larch Cabinets Limited' },
      },
    }),
    400,
    'opening for an address with no account'
  )
  expect(refusal.reason).toBe('no-account')
  expect(await countNamed(scene, 'Larch Cabinets'), 'no organisation').toBe(0)
  expect(await scene.rows('customers'), 'no record').toHaveLength(customers)
}

const REFUSED_CHOICE = 'refuse_a_choice'

/** The statements that make every choice of an organisation fail, and stop doing so. */
const refusedChoices = (dialect: TenantScene['dialect']) => {
  const sessions = sqlFor(dialect).auth('session')
  const when = `BEFORE UPDATE OF active_organization_id ON ${sessions}`
  return dialect === 'sqlite'
    ? {
        hold: [
          `CREATE TRIGGER ${REFUSED_CHOICE} ${when}
           BEGIN SELECT RAISE(ABORT, 'refused for now'); END`,
        ],
        release: [`DROP TRIGGER ${REFUSED_CHOICE}`],
      }
    : {
        hold: [
          `CREATE FUNCTION ${REFUSED_CHOICE}() RETURNS trigger LANGUAGE plpgsql AS
           $$ BEGIN RAISE EXCEPTION 'refused for now'; END $$`,
          `CREATE TRIGGER ${REFUSED_CHOICE} ${when}
           FOR EACH ROW EXECUTE FUNCTION ${REFUSED_CHOICE}()`,
        ],
        release: [
          `DROP TRIGGER ${REFUSED_CHOICE} ON ${sessions}`,
          `DROP FUNCTION ${REFUSED_CHOICE}()`,
        ],
      }
}

/** 018 */
const expectOpenedAllTheSame = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const { admin } = scene.people
  const owner = await scene.addPerson('lena-ashdown')
  const { hold, release } = refusedChoices(scene.dialect)
  for (const statement of hold) await executeQuery(statement)
  let opened: SceneOrganization
  try {
    const answer = await answered<{ readonly organization: SceneOrganization }>(
      admin.request.post('/api/organizations', {
        data: {
          name: 'Ashdown Panelling',
          owner: owner.email,
          record: { legal_name: 'Ashdown Panelling Limited' },
        },
      }),
      201,
      'opening while no session can be written'
    )
    opened = answer.organization
  } finally {
    for (const statement of release) await executeQuery(statement)
  }

  expect(opened).toMatchObject({ name: 'Ashdown Panelling' })
  expect(await countNamed(scene, 'Ashdown Panelling'), 'one, and no second').toBe(1)
  expect(await readAsStaff(admin.request, opened)).toMatchObject({
    status: 'open',
    owners: [owner.email],
    record: { title: 'Ashdown Panelling Limited' },
  })
  expect(await auditLinesOf(admin.request, opened, 'organization.created')).toHaveLength(1)
  // She was not put to work in it: she chooses it, as anybody does.
  expect(await scene.worksIn(owner), 'before she chooses').toBeUndefined()
  await scene.underTest.chooseOrganization(owner, opened)
  const job = await owner.request.post('/api/tables/jobs/records', {
    data: { fields: { title: 'Panelling of the great hall' } },
  })
  expect(job.status(), await job.text()).toBe(201)
}

/** 016 */
const expectOneClosingOutOfTwo = async (scene: TenantScene): Promise<void> => {
  const { admin, ownerA } = scene.people
  const secondDevice = await scene.signInAgain(admin)
  for (const name of ['Harrow Shopfitting', 'Moor Lane Kitchens', 'Sable Interiors']) {
    const organization = await scene.createOrganization(name, [[ownerA, 'owner']])
    const [first, second] = await Promise.all([
      answered<Close>(askFor(admin.request, 'close', organization), 200, `${name}, one`),
      answered<Close>(askFor(secondDevice.request, 'close', organization), 200, `${name}, two`),
    ])
    expect(first.closedAt, `${name}, one date`).toBe(second.closedAt)
    expect((await readAsStaff(admin.request, organization)).closedAt).toBe(first.closedAt)
    expect(
      await auditLinesOf(admin.request, organization, 'organization.closed'),
      `${name}, one line`
    ).toHaveLength(1)
  }
}

interface Described {
  readonly paths: Readonly<
    Record<string, Readonly<Record<string, { readonly responses: Record<string, unknown> }>>>
  >
  readonly components?: { readonly schemas?: Readonly<Record<string, unknown>> }
}

/** One answer of the description, every schema it names written out. */
const describedAnswer = (document: Described, node: unknown): string => {
  const text = JSON.stringify(node ?? null)
  const named = [...text.matchAll(/#\/components\/schemas\/([^"]+)/g)].map(([, name]) => name!)
  return [text, ...named.map((name) => JSON.stringify(document.components?.schemas?.[name]))].join(
    ' '
  )
}

/** 017 */
const expectTheFourDescribed = async (scene: TenantScene): Promise<void> => {
  const document = await readJson<Described>(scene.people.admin.request, '/api/openapi.json')
  const one = '/api/admin/organizations/{id}'
  const answersOf = (path: string, method: 'get' | 'post') =>
    document.paths[path]?.[method]?.responses ?? {}
  expect(document.paths['/api/admin/organizations']?.['get'], 'the list of today').toBeDefined()

  for (const [path, method, statuses] of [
    [one, 'get', ['200', '404']],
    [`${one}/members`, 'get', ['200', '404']],
    [`${one}/close`, 'post', ['200', '400', '403', '404']],
    [`${one}/erase`, 'post', ['200', '400', '403', '404', '409']],
  ] as const) {
    expect(Object.keys(answersOf(path, method)), `${method} ${path}`).toEqual(
      expect.arrayContaining([...statuses])
    )
  }
  const held = describedAnswer(document, answersOf(`${one}/erase`, 'post')['409'])
  for (const word of ['open', 'linked', 'store-out-of-reach', 'files-left']) {
    expect(held, 'why an erasure did not finish').toContain(`"${word}"`)
  }
  for (const act of ['close', 'erase']) {
    const asked = describedAnswer(document, answersOf(`${one}/${act}`, 'post')['403'])
    expect(asked, `${act}, the passkey`).toContain('"passkey-needed"')
  }
  const refused = describedAnswer(document, answersOf('/api/organizations', 'post')['400'])
  expect(refused, 'an opening').toContain('"no-account"')
}

// ─── The criteria that change what is stored: on both databases ─────────────

eachDialect('US-ADMIN-ORGANIZATIONS-CUSTOMER-ORGANIZATIONS', (dialect) => {
  test(
    'ADMIN-ORGANIZATIONS-001: an administrator reads one organisation with its people counted, its owners, its dates and the record describing it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: a customer staff opened, with its owner, one more person and its record
      const scene = await startTenantApp(joinersOffice(), {
        databaseEngine: dialect,
        people: ['memberA', 'none', 'admin'],
      })
      // WHEN: an administrator reads it, open then closed
      // THEN: she reads where it stands, and the record by the title it has in its lists
      await expectOneRead(scene)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-003: an administrator reads the people of an organisation she does not belong to, a page at a time, and none of another; each says what to call her and whether staff may make her its owner',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an organisation of three people, and another of two
      const scene = await startTenantApp(joinersOffice(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'ownerB', 'memberB', 'admin'],
      })
      // WHEN: she reads its people two by two
      // THEN: each is there once, the owner first, with the true number and nobody else, and
      // only the people of an open organisation nobody owns may be made its owner
      await expectItsPeopleRead(scene, executeQuery)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-005: an administrator closes an organisation by its name, and the audit log says who did',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: an organisation at work
      const scene = await startTenantApp(joinersOffice(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'admin'],
      })
      // WHEN: an administrator closes it by its name
      // THEN: its people lose access at once, the date is recorded and the audit log names her
      await expectClosedByStaff(scene)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-006: another name closes nothing, and closing twice keeps the first date',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: an open organisation
      const scene = await startTenantApp(joinersOffice(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'admin'],
      })
      // WHEN: she types another name, then its own, then its own again days later
      // THEN: the first is refused with 400, the last answers the first date and writes no line
      await expectNameAndFirstDateKept(scene)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-007: erasing an open organisation is refused with the word open',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: an organisation still open
      const scene = await startTenantApp(joinersOffice(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'admin'],
      })
      // WHEN: an administrator asks to erase it
      // THEN: she is refused with 409 and `open`, and nothing of it is touched
      await expectOpenOneNotErased(scene)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-008: erasing a closed organisation deletes its records, its files and its places, once',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: two organisations with a job each, one with a drawing on it
      const scene = await startTenantApp(joinersOffice(), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'admin'],
      })
      // WHEN: an administrator closes the first and erases it by its name, twice
      // THEN: nothing of it is left, the other is whole, and one line says who erased it
      await expectErasedByStaff(scene)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-009: an erasure held by a link or by a store says what holds it in the language she reads, and deletes nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: two closed organisations, one whose job the quotes of another must name, one whose
      // files are in a folder the settings in force no longer reach
      const office = await officeOnAFolder(startTenantApp, dialect)
      try {
        // WHEN: an administrator asks to erase each
        // THEN: she reads `linked` with the table, in English then in French, and
        // `store-out-of-reach` with the store
        await expectHeldByALink(office.scene)
        await expectHeldByAStore(office)
      } finally {
        await office.clean()
      }
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-010: an erasure that leaves files says how many, and asking again finishes it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: a closed organisation with a drawing its store refuses to delete
      const office = await officeOnAFolder(startTenantApp, dialect)
      try {
        // WHEN: an administrator erases it, then again once the store answers
        // THEN: she reads `files-left` with one file, then that it is erased
        await expectFilesLeftFinished(office)
      } finally {
        await office.clean()
      }
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-016: two closings at the same moment record one date and one line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: an administrator signed in on two devices
      const scene = await startTenantApp(joinersOffice(), {
        databaseEngine: dialect,
        people: ['ownerA', 'admin'],
      })
      // WHEN: both close the same organisation at once
      // THEN: both read one date, and the audit log has one line
      await expectOneClosingOutOfTwo(scene)
    }
  )
})

// ─── Who may ask, and how ───────────────────────────────────────────────────

test.describe('US-ADMIN-ORGANIZATIONS-CUSTOMER-ORGANIZATIONS: Who may ask', () => {
  test(
    'ADMIN-ORGANIZATIONS-002: an erased organisation is read with no name, and an app without organisations has none to read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a customer closed and erased
      const scene = await startTenantApp(joinersOffice(), { people: ['none', 'admin'] })
      // WHEN: an administrator reads it, and an id nothing has
      // THEN: it has no name, no people and no record; the other answers 404
      await expectErasedOneHasNoName(scene)

      // WHEN: the app serves one company only
      await startServerWithSchema(officeOfOneCompany(), { freshDatabase: true })
      await createAuthenticatedAdmin()
      // THEN: the address answers 404, to somebody the console answers
      await expectNoneToRead(request)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-004: a member, an owner, a visitor and a guest get 404 on the four routes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: an organisation staff read
      const scene = await startTenantApp(joinersOffice(), {
        people: ['ownerA', 'memberA', 'admin'],
      })
      // WHEN: its member, its owner, a visitor and a guest ask for each of the four
      // THEN: each gets 404 every time, and nothing changes
      await expectNobodyElseAsks(scene)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-011: an API key and a connected assistant of an administrator get 404 on the people, the closing and the erasing, and the console pages draw none of them for a key',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an administrator with a key and an assistant, an open organisation and a closed one
      const scene = await startTenantApp(joinersOffice(), {
        people: ['adminOwner', 'admin'],
        env: { MCP_ENABLED: 'true' },
      })
      // WHEN: each program asks for the people, the closing and the erasing
      // THEN: each gets 404, the pages of the console offer a key none of it, nor to open an
      // organisation, and nothing changes
      await expectNoProgramAsks(scene, executeQuery)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-012: closing and erasing ask for the passkey again once five minutes have passed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app that asks its administrators for a passkey, and one who has one
      const scene = await startTenantApp(officeAskingForPasskeys(), {
        people: ['ownerA', 'admin'],
        env: PASSKEY_SERVER_ENV,
      })
      // WHEN: she closes then erases, more and less than five minutes after using it
      // THEN: too late she reads `passkey-needed` and nothing changes; used again, it goes through
      await expectPasskeyAskedAgain(scene, executeQuery, page)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-013: where administrators need no passkey, the name is enough',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an administrator who signed in an hour ago with her password
      const scene = await startTenantApp(joinersOffice(), { people: ['ownerB', 'admin'] })
      // WHEN: she closes and erases by the name
      // THEN: both go through
      await expectNameEnough(scene, executeQuery)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-014: read-only staff read the list, an organisation and its people, and end nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: somebody who reads the console and changes nothing in it
      const scene = await startTenantApp(joinersOffice(), { people: ['ownerA', 'admin'] })
      // WHEN: she reads the list, an organisation and its people, then asks to close and to erase it
      // THEN: she reads what staff read but the record describing each, whose table names who
      // reads it, and gets 404 on both acts
      await expectReadOnlyStaffEndNothing(scene)
      // THEN: she reads that record too once its table is open to her
      await expectRecordReadWhereOpen(scene)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-015: opening an organisation for an address with no account is refused with the word no-account',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: an address nobody signed up with
      const scene = await startTenantApp(joinersOffice(), { people: ['admin'] })
      // WHEN: staff open an organisation for it
      // THEN: they read `no-account` with a 400, and nothing is opened
      await expectOwnerWithAnAccount(scene)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-018: an organisation opened for somebody is answered as opened even when she could not be put to work in it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person who works nowhere, and a database refusing to write where anybody works
      const scene = await startTenantApp(joinersOffice(), { people: ['admin'] })
      // WHEN: staff open an organisation for her
      // THEN: they read 201 with it, it is there once with its record and its line in the
      // audit log, and she chooses it herself
      await expectOpenedAllTheSame(scene, executeQuery)
    }
  )

  test(
    'ADMIN-ORGANIZATIONS-017: the description of the API lists the four routes with every answer and every word',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: an app serving organisations
      const scene = await startTenantApp(joinersOffice(), { people: ['admin'] })
      // WHEN: an administrator reads the description of its API
      // THEN: the four routes are there with each status they answer and each reason
      await expectTheFourDescribed(scene)
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

eachDialect('ADMIN-ORGANIZATIONS-REGRESSION', (dialect) => {
  test(
    'ADMIN-ORGANIZATIONS-REGRESSION: an administrator reads a customer and its people, fails to erase it while it is open, closes it, confirms with her passkey, erases it, and reads the two lines in the audit log',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      startTenantApp,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      request,
      page,
    }) => {
      test.setTimeout(480_000)

      // Each step signs its own people up: more in a minute than the ceiling lets one address.
      const office = await test.step('Setup: the office, its files in a folder', () =>
        officeOnAFolder(startTenantApp, dialect, {
          people: ['admin', 'adminOwner'],
          env: { MCP_ENABLED: 'true', RATE_LIMIT_WINDOW_SECONDS: '1' },
        }))

      const { scene } = office

      try {
        await test.step('ADMIN-ORGANIZATIONS-001: one organisation read', async () => {
          await expectOneRead(await recast(scene, 'read', ['none', 'memberA']))
        })

        await test.step('ADMIN-ORGANIZATIONS-002: an erased one has no name', async () => {
          await expectErasedOneHasNoName(await recast(scene, 'nameless', ['none']))
        })

        await test.step('ADMIN-ORGANIZATIONS-003: its people', async () => {
          const people = ['ownerA', 'memberA', 'ownerB', 'memberB'] as const
          await expectItsPeopleRead(await recast(scene, 'people', people), executeQuery)
        })

        await test.step('ADMIN-ORGANIZATIONS-004: nobody else asks', async () => {
          await expectNobodyElseAsks(await recast(scene, 'others', ['ownerA', 'memberA']))
        })

        await test.step('ADMIN-ORGANIZATIONS-005: closed by its name', async () => {
          await expectClosedByStaff(await recast(scene, 'closing', ['ownerA', 'memberA']))
        })

        await test.step('ADMIN-ORGANIZATIONS-006: another name, and a second closing', async () => {
          await expectNameAndFirstDateKept(await recast(scene, 'twice', ['ownerA', 'memberA']))
        })

        await test.step('ADMIN-ORGANIZATIONS-007: an open one is not erased', async () => {
          await expectOpenOneNotErased(await recast(scene, 'early', ['ownerA', 'memberA']))
        })

        await test.step('ADMIN-ORGANIZATIONS-008: a closed one is erased', async () => {
          await expectErasedByStaff(await recast(scene, 'gone', ['ownerA', 'memberA']))
        })

        await test.step('ADMIN-ORGANIZATIONS-010: files left, then finished', async () => {
          const cast = await recast(scene, 'files', ['ownerA', 'memberA'])
          await expectFilesLeftFinished({ ...office, scene: cast })
        })

        await test.step('ADMIN-ORGANIZATIONS-011: no program asks', async () => {
          await expectNoProgramAsks(await recast(scene, 'programs', ['adminOwner']), executeQuery)
        })

        await test.step('ADMIN-ORGANIZATIONS-013: the name is enough', async () => {
          await expectNameEnough(await recast(scene, 'name', ['ownerB']), executeQuery)
        })

        await test.step('ADMIN-ORGANIZATIONS-014: read-only staff', async () => {
          await expectReadOnlyStaffEndNothing(await recast(scene, 'auditor', ['ownerA']))
        })

        await test.step('ADMIN-ORGANIZATIONS-015: an owner with no account', async () => {
          await expectOwnerWithAnAccount(scene)
        })

        await test.step('ADMIN-ORGANIZATIONS-018: opened for somebody all the same', async () => {
          await expectOpenedAllTheSame(scene, executeQuery)
        })

        await test.step('ADMIN-ORGANIZATIONS-016: two closings at once', async () => {
          await expectOneClosingOutOfTwo(await recast(scene, 'race', ['ownerA']))
        })

        await test.step('ADMIN-ORGANIZATIONS-017: the description of the API', async () => {
          await expectTheFourDescribed(scene)
        })

        // Last on this office, with the one after it: they start the app again.
        await test.step('ADMIN-ORGANIZATIONS-009: held by a link, then by a store', async () => {
          const cast = await recast(scene, 'held', ['ownerA', 'memberA'])
          await expectHeldByALink(cast)
          await expectHeldByAStore({ ...office, scene: cast })
        })

        await test.step('ADMIN-ORGANIZATIONS-014: a table open to read-only staff', async () => {
          await expectRecordReadWhereOpen(scene)
        })
      } finally {
        await office.clean()
      }

      await test.step('ADMIN-ORGANIZATIONS-012: her passkey asked again', async () => {
        const asking = await startTenantApp(officeAskingForPasskeys(), {
          databaseEngine: dialect,
          freshDatabase: true,
          people: ['ownerA', 'admin'],
          env: PASSKEY_SERVER_ENV,
        })
        await expectPasskeyAskedAgain(asking, executeQuery, page)
      })

      await test.step('ADMIN-ORGANIZATIONS-002: an app serving one company has none to read', async () => {
        await startServerWithSchema(officeOfOneCompany(), {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        await expectNoneToRead(request)
      })
    }
  )
})
