/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { asBearer } from '@/specs/fixtures/mcp'
import { updateRows, type SceneOrganization } from '@/specs/fixtures/organizations-core'
import {
  callMcp,
  connectClient,
  fileRecord,
  listed,
  membersOf,
  membershipPath,
  myOrganizations,
  observed,
  readJson,
} from './_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the people of an organisation: who invites, joins, changes a
 * role, leaves and is removed, in an app declaring `auth.organizations`.
 *
 * Source story: docs/user-stories/as-developer/authentication/organization-members.md
 *   → US-AUTH-ORGANIZATION-MEMBERS
 * Decision: DEC-2028 (ADR-185)
 * Wire contract: src/domain/models/api/auth/organizations/organizations.ts
 *
 * No criterion asserts a 404 before the same act succeeded for the person allowed to do it.
 *
 * Each criterion sets its own organisation and people beside the two of the
 * scene (`startTenantApp`), so the regression runs them all on one server; it
 * boots again only for an app closed to sign-up (-007) and for the operator's
 * number of people (-018): three boots.
 *
 * Spawned servers: -014 and the regression run on SQLite and on PostgreSQL,
 * and one worker keeps one engine in process.
 */

// ─── The app ────────────────────────────────────────────────────────────────

const OWNER = 'organization:owner'

/** A property agency's desk: visits anyone of the agency files, mandates for its owner. */
const agencyDesk = (allowSignUp = true) =>
  ({
    name: 'agency-desk',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      allowSignUp,
      apiKeys: true,
      organizations: {},
    },
    tables: [
      {
        id: 1,
        name: 'visits',
        fields: [{ id: 1, name: 'address', type: 'single-line-text' }],
        permissions: {
          read: 'authenticated',
          create: 'authenticated',
          update: 'authenticated',
          delete: 'authenticated',
        },
      },
      {
        id: 2,
        name: 'mandates',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: [OWNER], create: [OWNER] },
      },
    ],
    pages: [
      {
        id: 'agenda',
        name: 'agenda',
        path: '/agenda',
        meta: { lang: 'en-GB', title: 'Agenda', description: 'The visits of the agency' },
        components: [
          {
            type: 'list',
            props: { 'data-testid': 'visits' },
            dataSource: { table: 'visits' },
            listDisplay: { itemTemplate: { title: '$record.address' } },
          },
        ],
      },
    ],
  }) as const satisfies AppEncoded

const MCP_ON = { MCP_ENABLED: 'true' }

// ─── What the criteria share ────────────────────────────────────────────────

interface Desk {
  readonly scene: TenantScene
  readonly executeQuery: ExecuteQueryFn
}

/** An agency of its own for one criterion, its people working in it. */
const openAgency = async (
  scene: TenantScene,
  name: string,
  people: readonly (readonly [string, 'owner' | 'member'])[]
): Promise<{
  readonly agency: SceneOrganization
  readonly people: readonly ScenePerson[]
}> => {
  const cast: (readonly [ScenePerson, 'owner' | 'member'])[] = []
  for (const [label, role] of people) cast.push([await scene.addPerson(label), role])
  const agency = await scene.createOrganization(name, cast)
  for (const [person] of cast) await scene.workIn(person, agency)
  return { agency, people: cast.map(([person]) => person) }
}

const at = ({ id }: SceneOrganization, path = '') => `/api/organizations/${id}${path}`

/** The people of an organisation as the database holds them: who, and with which role. */
const storedRoles = async (
  scene: TenantScene,
  { id }: SceneOrganization
): Promise<Readonly<Record<string, unknown>>> =>
  Object.fromEntries(
    (await scene.rows('auth.member', { organization_id: id })).map((row) => [
      String(row['user_id']),
      row['role'],
    ])
  )

/** The invitations of an organisation still waiting, by address. */
const waitingFor = async (
  owner: ScenePerson,
  organization: SceneOrganization
): Promise<readonly string[]> =>
  (
    await readJson<{ readonly invitations: readonly { readonly email: string }[] }>(
      owner.request,
      at(organization, '/invitations')
    )
  ).invitations
    .map(({ email }) => email)
    .toSorted()

const acceptPath = (invitationId: string) => `/api/organizations/invitations/${invitationId}/accept`

/** The path of the link an invitation's message carries. */
const linkIn = (text: string): string => {
  const link = /https?:\/\/[^\s)>\]"]+/.exec(text)?.[0]
  expect(link, `the message carries a link: ${text.slice(0, 300)}`).toBeDefined()
  const { pathname, search } = new URL(link ?? '')
  return `${pathname}${search}`
}

// ─── The criteria, one helper each, shared by the @spec tests and the regression ──

/** -001: the people of an organisation, read by its people. */
async function expectPeopleListedToThemselves({ scene }: Desk): Promise<void> {
  const { ownerB } = scene.people
  const { agency, people } = await openAgency(scene, 'Agence du Port', [
    ['port-owner', 'owner'],
    ['port-alix', 'member'],
    ['port-basile', 'member'],
  ])
  const [owner, alix, basile] = people as [ScenePerson, ScenePerson, ScenePerson]
  interface People {
    readonly members: readonly Readonly<Record<string, unknown>>[]
    readonly total: number
  }

  // WHEN: the owner and a member each read the list
  for (const reader of [owner, alix]) {
    const list = await readJson<People>(reader.request, at(agency, '/members'))

    // THEN: everyone is there with name, address, role and joining date, the owner first
    expect(list.total).toBe(3)
    expect(list.members).toEqual(
      (
        [
          [owner, 'owner'],
          [alix, 'member'],
          [basile, 'member'],
        ] as const
      ).map(([{ userId, name, email }, role]) => ({
        id: expect.any(String),
        userId,
        name,
        email,
        role,
        joinedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      }))
    )
  }

  // AND: a page holds what was asked for, with the true total
  const page = await readJson<People>(alix.request, at(agency, '/members?limit=1&offset=1'))
  expect(page).toMatchObject({ members: [{ userId: alix.userId }], total: 3 })

  // AND: the owner of another organisation gets the answer of an unknown one
  const foreign = await observed(await ownerB.request.get(at(agency, '/members')))
  const unknown = await observed(
    await ownerB.request.get(`/api/organizations/${crypto.randomUUID()}/members`)
  )
  expect(unknown.status).toBe(404)
  expect(foreign).toEqual(unknown)
}

/** -002: an invited address joins, with the role chosen. */
async function expectInvitedAddressJoins({ scene }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence des Halles', [
    ['halles-owner', 'owner'],
  ])
  const [owner] = people as [ScenePerson]
  await fileRecord(owner.request, 'visits', { address: '4 rue des Halles Rêveuses' })
  const email = scene.address('halles-guest')

  // WHEN: the owner invites an address as an owner
  const invitation = await scene.underTest.invite(owner, agency, { email, role: 'owner' })

  // THEN: a message reaches it, naming the organisation and who invites
  const message = await scene.waitForMail(email)
  expect(`${message.Subject}\n${message.Text}`).toContain('Agence des Halles')
  expect(message.Text).toContain(owner.name)

  // WHEN: she signs in with that address and accepts
  const guest = await scene.addPerson('halles-guest')
  expect(guest.email).toBe(email)
  await scene.underTest.accept(guest, invitation)

  // THEN: she belongs to it with that role, works in it and reads its records
  expect(await myOrganizations(guest)).toMatchObject({
    organizations: [{ id: agency.id, name: 'Agence des Halles', role: 'owner' }],
    active: agency.id,
  })
  expect(await listed(guest.request, 'visits', 'address')).toEqual(['4 rue des Halles Rêveuses'])
}

/** -003: what only the owner does. */
async function expectMemberChangesNothing({ scene }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Carnot', [
    ['carnot-owner', 'owner'],
    ['carnot-member', 'member'],
    ['carnot-colleague', 'member'],
  ])
  const [owner, member, colleague] = people as [ScenePerson, ScenePerson, ScenePerson]
  const waiting = scene.address('carnot-waiting')
  const invitation = await scene.underTest.invite(owner, agency, { email: waiting, role: 'member' })
  const membership = await membershipPath(owner, agency, colleague)
  const acts = ({ request }: ScenePerson, email: string) => ({
    invite: () => request.post(at(agency, '/invitations'), { data: { email, role: 'member' } }),
    list: () => request.get(at(agency, '/invitations')),
    cancel: () => request.delete(at(agency, `/invitations/${invitation}`)),
    promote: () => request.patch(membership, { data: { role: 'owner' } }),
    remove: () => request.delete(membership),
  })
  const before = await storedRoles(scene, agency)

  // WHEN: a member tries each of them
  for (const [act, send] of Object.entries(acts(member, scene.address('carnot-friend')))) {
    // THEN: each answers 404
    expect((await send()).status(), `a member: ${act}`).toBe(404)
  }

  // AND: nothing changed
  expect(await storedRoles(scene, agency)).toEqual(before)
  expect(await waitingFor(owner, agency)).toEqual([waiting])

  // AND: the owner's own succeed
  for (const [act, send] of Object.entries(acts(owner, scene.address('carnot-recruit')))) {
    const answer = await send()
    expect(answer.ok(), `the owner: ${act}: ${answer.status()} ${await answer.text()}`).toBe(true)
  }
  expect(await waitingFor(owner, agency)).toEqual([scene.address('carnot-recruit')])
  expect(Object.keys(await storedRoles(scene, agency))).not.toContain(colleague.userId)
}

/** -004: an invitation belongs to its address. */
async function expectInvitationKeptForItsAddress({ scene }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Voltaire', [
    ['voltaire-owner', 'owner'],
  ])
  const [owner] = people as [ScenePerson]
  const guest = await scene.addPerson('voltaire-guest')
  const other = await scene.addPerson('voltaire-other')
  const invitation = await scene.underTest.invite(owner, agency, {
    email: guest.email,
    role: 'member',
  })

  // WHEN: somebody else accepts it
  const refused = await other.request.post(acceptPath(invitation))

  // THEN: she gets 404 and belongs to nothing
  expect(refused.status()).toBe(404)
  expect((await myOrganizations(other)).organizations).toEqual([])

  // AND: it still works for the right one
  await scene.underTest.accept(guest, invitation)
  expect((await myOrganizations(guest)).organizations).toMatchObject([
    { id: agency.id, role: 'member' },
  ])
}

/** -005: an invitation works once, in time, unless cancelled. */
async function expectInvitationWorksOnce({ scene, executeQuery }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Kléber', [['kleber-owner', 'owner']])
  const [owner] = people as [ScenePerson]
  const [once, late, cancelled] = [
    await scene.addPerson('kleber-once'),
    await scene.addPerson('kleber-late'),
    await scene.addPerson('kleber-cancelled'),
  ]
  const inviting = (email: string) =>
    scene.underTest.invite(owner, agency, { email, role: 'member' })

  // GIVEN: one accepted then left, one past its date, one cancelled
  const used = await inviting(once.email)
  await scene.underTest.accept(once, used)
  expect((await once.request.post(at(agency, '/leave'))).ok(), 'she leaves').toBe(true)

  const expired = await inviting(late.email)
  const { sql, params } = updateRows(
    scene.dialect,
    'auth.invitation',
    { expires_at: new Date(Date.now() - 60_000) },
    { id: expired }
  )
  expect((await executeQuery(sql, [...params])).rowCount).toBe(1)

  const withdrawn = await inviting(cancelled.email)
  const cancel = await owner.request.delete(at(agency, `/invitations/${withdrawn}`))
  expect(cancel.ok(), await cancel.text()).toBe(true)

  // WHEN: each is accepted by the person it was sent to
  // THEN: each answers 404, and nobody joins
  for (const [person, invitation] of [
    [once, used],
    [late, expired],
    [cancelled, withdrawn],
  ] as const) {
    const answer = await person.request.post(acceptPath(invitation))
    expect(answer.status(), person.name).toBe(404)
  }
  expect(await storedRoles(scene, agency)).toEqual({ [owner.userId]: 'owner' })
}

/** -006: a person of one joins another, with a role of its own in each. */
async function expectPersonBelongsToBoth({ scene }: Desk): Promise<void> {
  const first = await openAgency(scene, 'Agence Ampère', [['ampere-owner', 'owner']])
  const second = await openAgency(scene, 'Agence Branly', [['branly-owner', 'owner']])
  const [ampere] = first.people as [ScenePerson]
  const [branly] = second.people as [ScenePerson]

  // WHEN: the owner of the first is invited to the second as a member, and accepts
  const invitation = await scene.underTest.invite(branly, second.agency, {
    email: ampere.email,
    role: 'member',
  })
  await scene.underTest.accept(ampere, invitation)

  // THEN: she belongs to both, with a role of its own in each
  expect((await myOrganizations(ampere)).organizations).toEqual([
    { id: first.agency.id, name: 'Agence Ampère', role: 'owner' },
    { id: second.agency.id, name: 'Agence Branly', role: 'member' },
  ])
}

/** -007: an app closed to sign-up opens to the addresses its owners invite. */
async function expectInvitationOpensAnAccount({ scene }: Desk, page: Page): Promise<void> {
  const { a } = scene.organizations
  const { ownerA } = scene.people
  const email = scene.address('closed-guest')

  // GIVEN: an app nobody signs up to, where an owner invited an address with no account
  const signUp = (address: string) =>
    scene.visitor.post('/api/auth/sign-up/email', {
      data: { email: address, password: 'AgencyGuest2026!', name: 'Romane Petit' },
    })
  expect((await signUp(scene.address('nobody-invited'))).ok()).toBe(false)
  const invitation = await scene.underTest.invite(ownerA, a, { email, role: 'member' })
  const message = await scene.waitForMail(email)

  // WHEN: she opens the link of the message and chooses a password
  await scene.showPageAs(undefined)
  const link = linkIn(message.Text)
  await page.goto(link)
  await page.getByLabel('Password', { exact: true }).fill('AgencyGuest2026!')
  await page.getByLabel('Confirm password').fill('AgencyGuest2026!')
  await page.getByRole('button', { name: 'Accept invitation' }).click()
  await expect(page).not.toHaveURL((url) => `${url.pathname}${url.search}` === link)

  // THEN: she has an account and belongs to the organisation
  const mine = await page.request.get('/api/organizations')
  expect(mine.status(), await mine.text()).toBe(200)
  expect(await mine.json()).toMatchObject({
    organizations: [{ id: a.id, role: 'member' }],
    active: a.id,
  })

  // AND: an address nobody invited is still refused an account
  expect((await signUp(scene.address('nobody-invited'))).ok()).toBe(false)

  // AND: the id the owner was given opens no account by itself
  const second = scene.address('closed-second')
  const known = await scene.underTest.invite(ownerA, a, { email: second, role: 'member' })
  expect(known).not.toBe(invitation)
  const taken = await scene.visitor.post(acceptPath(known), {
    data: { name: 'Romane Petit', password: 'AgencyGuest2026!' },
  })
  expect(taken.ok()).toBe(false)
  expect(await scene.rows('auth.user', { email: second })).toHaveLength(0)
}

/** -008: joining changes no app role. */
async function expectNoAppRoleGiven({ scene }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Pasteur', [['pasteur-owner', 'owner']])
  const [owner] = people as [ScenePerson]
  const newcomer = await scene.addPerson('pasteur-new')
  const viewer = await scene.addPerson('pasteur-viewer', { appRole: 'viewer' })
  const appRole = async ({ userId }: ScenePerson) =>
    (await scene.rows('auth.user', { id: userId }))[0]?.['role']
  const defaultRole = await appRole(newcomer)
  expect(defaultRole).not.toBe('admin')

  // WHEN: an owner names an app role beside the invitation, or in place of the role
  const named = await owner.request.post(at(agency, '/invitations'), {
    data: { email: newcomer.email, role: 'member', appRole: 'admin', userRole: 'admin' },
  })
  const inPlace = await owner.request.post(at(agency, '/invitations'), {
    data: { email: newcomer.email, role: 'admin' },
  })

  // THEN: the second is no invitation, and the first gives nothing more than one that names none
  expect(inPlace.status()).toBe(400)
  const invitation = named.ok()
    ? ((await named.json()) as { readonly id: string }).id
    : await scene.underTest.invite(owner, agency, { email: newcomer.email, role: 'member' })
  await scene.underTest.accept(newcomer, invitation)
  expect((await storedRoles(scene, agency))[newcomer.userId]).toBe('member')
  expect(await appRole(newcomer)).toBe(defaultRole)

  // AND: an existing account keeps its own, even joining as an owner
  const second = await scene.underTest.invite(owner, agency, { email: viewer.email, role: 'owner' })
  await scene.underTest.accept(viewer, second)
  expect((await storedRoles(scene, agency))[viewer.userId]).toBe('owner')
  expect(await appRole(viewer)).toBe('viewer')
}

/** -009: inviting tells an owner nothing about the accounts of the app. */
async function expectInvitingTellsNothing({ scene }: Desk): Promise<void> {
  const { memberB } = scene.people
  const { agency, people } = await openAgency(scene, 'Agence Diderot', [
    ['diderot-owner', 'owner'],
    ['diderot-member', 'member'],
  ])
  const [owner, member] = people as [ScenePerson, ScenePerson]
  const invite = (email: string) =>
    owner.request.post(at(agency, '/invitations'), { data: { email, role: 'member' } })
  const shapeOf = async (email: string) => {
    const response = await invite(email)
    const text = await response.text()
    expect(response.ok(), `inviting ${email}: ${response.status()} ${text}`).toBe(true)
    const body = JSON.parse(text) as Readonly<Record<string, unknown>>
    return { status: response.status(), keys: Object.keys(body).toSorted(), role: body['role'] }
  }

  // WHEN: the owner invites somebody of another organisation, and an address nobody has
  const known = await shapeOf(memberB.email)
  const unknown = await shapeOf(scene.address('diderot-unknown'))

  // THEN: the two answers are the same
  expect(known).toEqual(unknown)

  // AND: an address that already belongs answers 409
  expect((await invite(member.email)).status()).toBe(409)
}

/** -010: a removal reaches every device, key and client at once, for that organisation only. */
async function expectRemovalReachesEverything(
  { scene }: Desk,
  oauthClient: OAuthTestHelper
): Promise<void> {
  const left = await openAgency(scene, 'Agence Monge', [['monge-owner', 'owner']])
  const kept = await openAgency(scene, 'Agence Lavoisier', [['lavoisier-owner', 'owner']])
  const [monge] = left.people as [ScenePerson]
  const [lavoisier] = kept.people as [ScenePerson]
  const salome = await scene.addPerson('salome')
  await scene.addMember(left.agency, salome, 'member')
  await scene.addMember(kept.agency, salome, 'member')
  await scene.workIn(salome, left.agency)
  const visit = await fileRecord(monge.request, 'visits', { address: '9 rue du Théorème Perdu' })
  await fileRecord(lavoisier.request, 'visits', { address: '2 rue de la Cornue Bleue' })

  // GIVEN: a second device, a key and a connected client, all working in that organisation
  const device = await playwrightRequest.newContext({ baseURL: scene.server.url })
  try {
    const { email, password } = salome
    const signedIn = await device.post('/api/auth/sign-in/email', { data: { email, password } })
    expect(signedIn.status(), await signedIn.text()).toBe(200)
    await scene.workIn(salome, left.agency)
    const key = await scene.underTest.mintKey(salome, { organization: left.agency.id })
    const client = await connectClient(oauthClient, salome, left.agency)
    const tools = () => callMcp(scene.visitor, asBearer(client.accessToken), 'tools/list')
    expect((await device.get(visit)).status(), 'her second device').toBe(200)
    expect((await key.request.get(visit)).status(), 'her key').toBe(200)
    expect((await tools()).status(), 'her client').toBe(200)

    // WHEN: the owner removes her
    const removed = await monge.request.delete(await membershipPath(monge, left.agency, salome))
    expect(removed.ok(), await removed.text()).toBe(true)

    // THEN: the next request of each is refused
    expect((await device.get(visit)).status(), 'her second device').toBe(404)
    expect((await key.request.get(visit)).status(), 'her key').toBe(401)
    expect((await tools()).status(), 'her client').toBe(401)

    // AND: she keeps the other one, and works in it once she chooses it, not before: what a page
    // still open on the first files next must not land among another customer's records
    expect(await myOrganizations(salome)).toMatchObject({
      organizations: [{ id: kept.agency.id }],
      active: null,
    })
    const late = await salome.request.post('/api/tables/visits/records', {
      data: { fields: { address: '9 bis rue du Théorème Perdu' } },
    })
    expect(late.status(), await late.text()).toBe(404)
    expect(await listed(salome.request, 'visits', 'address')).toEqual([])
    await scene.underTest.chooseOrganization(salome, kept.agency)
    expect(await listed(salome.request, 'visits', 'address')).toEqual(['2 rue de la Cornue Bleue'])
  } finally {
    await device.dispose()
  }
}

/** -011: the live updates of an organisation stop with the membership. */
async function expectLiveUpdatesStop(
  { scene }: Desk,
  { page, browser }: { readonly page: Page; readonly browser: Browser }
): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Condé', [
    ['conde-owner', 'owner'],
    ['conde-member', 'member'],
  ])
  const [owner, member] = people as [ScenePerson, ScenePerson]
  const received: string[] = []
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => received.push(String(payload)))
  )

  // GIVEN: the agenda open on the member's screen and on the owner's
  await scene.showPageAs(member)
  await page.goto('/agenda')
  await waitForIslandReady(page)
  const desk = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: await owner.request.storageState(),
  })
  try {
    const ownerPage = await desk.newPage()
    await ownerPage.goto('/agenda')
    await waitForIslandReady(ownerPage)

    // AND: a visit filed by the owner reaching both
    await fileRecord(owner.request, 'visits', { address: '1 quai du Canard Boiteux' })
    await expect(ownerPage.getByTestId('visits')).toContainText('1 quai du Canard Boiteux')
    await expect(page.getByTestId('visits')).toContainText('1 quai du Canard Boiteux')
    expect(received.join('\n'), 'the update came by the connection').toContain('visits')

    // WHEN: the member is removed, and the owner files another
    const removed = await owner.request.delete(await membershipPath(owner, agency, member))
    expect(removed.ok(), await removed.text()).toBe(true)
    const before = received.length
    await fileRecord(owner.request, 'visits', { address: '23 quai du Canard Boiteux' })

    // THEN: the owner's screen shows it, and nothing about the table reaches the member's
    await expect(ownerPage.getByTestId('visits')).toContainText('23 quai du Canard Boiteux')
    expect(received.slice(before).join('\n')).not.toContain('visits')
    await expect(page.locator('body')).not.toContainText('23 quai du Canard Boiteux')
  } finally {
    await desk.close()
  }
}

/** -012: a role changes, and what it opens follows. */
async function expectRoleChangeFollowed({ scene }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Hugo', [
    ['hugo-owner', 'owner'],
    ['hugo-member', 'member'],
  ])
  const [owner, member] = people as [ScenePerson, ScenePerson]
  const path = await membershipPath(owner, agency, member)
  const mandates = async () => (await member.request.get('/api/tables/mandates/records')).status()
  const change = async (role: string) => {
    const changed = await owner.request.patch(path, { data: { role } })
    expect(changed.ok(), await changed.text()).toBe(true)
  }
  expect(await mandates(), 'a member reads no mandate').toBe(404)

  // WHEN: the owner makes her an owner
  await change('owner')

  // THEN: her next request reads the mandates
  expect(await mandates()).toBe(200)
  expect((await myOrganizations(member)).organizations).toMatchObject([{ role: 'owner' }])

  // AND: the reverse holds too
  await change('member')
  expect(await mandates()).toBe(404)
}

/** -013: an organisation keeps an owner. */
async function expectLastOwnerKept({ scene }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Sévigné', [
    ['sevigne-owner', 'owner'],
    ['sevigne-second', 'member'],
  ])
  const [owner, second] = people as [ScenePerson, ScenePerson]
  const hers = await membershipPath(owner, agency, owner)
  const leave = () => owner.request.post(at(agency, '/leave'))
  const remove = () => owner.request.delete(hers)
  const stepDown = () => owner.request.patch(hers, { data: { role: 'member' } })

  // WHEN: the only owner leaves, removes herself, or becomes a member
  // THEN: each is refused with 409, and she is still the owner
  expect((await leave()).status(), 'leaving').toBe(409)
  expect((await remove()).status(), 'removing herself').toBe(409)
  expect((await stepDown()).status(), 'becoming a member').toBe(409)
  expect((await storedRoles(scene, agency))[owner.userId]).toBe('owner')

  // WHEN: she names a second owner
  const named = await owner.request.patch(await membershipPath(owner, agency, second), {
    data: { role: 'owner' },
  })
  expect(named.ok(), await named.text()).toBe(true)

  // THEN: she may become a member, and leave
  expect((await stepDown()).ok(), 'becoming a member beside an owner').toBe(true)
  expect((await storedRoles(scene, agency))[owner.userId]).toBe('member')
  expect((await leave()).ok(), 'leaving').toBe(true)

  // AND: an owner beside another may be removed
  await scene.addMember(agency, owner, 'owner')
  const removed = await second.request.delete(await membershipPath(second, agency, owner))
  expect(removed.ok(), await removed.text()).toBe(true)
  expect(await storedRoles(scene, agency)).toEqual({ [second.userId]: 'owner' })
}

/** -014: two owners leaving together cannot leave it without one. */
async function expectOneOwnerLeftOfTwo({ scene }: Desk): Promise<void> {
  const first = await scene.addPerson('twin-first')
  const second = await scene.addPerson('twin-second')

  // WHEN: two owners leave at the same moment, in five organisations one after the other
  for (const round of [1, 2, 3, 4, 5]) {
    const agency = await scene.createOrganization(`Agence Jumelle ${round}`, [
      [first, 'owner'],
      [second, 'owner'],
    ])
    const answers = await Promise.all(
      [first, second].map(({ request }) => request.post(at(agency, '/leave')))
    )

    // THEN: one leaves, the other is refused with 409 and stays its owner
    expect(
      answers.filter((answer) => answer.ok()),
      `round ${round}`
    ).toHaveLength(1)
    expect(
      answers.filter((answer) => answer.status() === 409),
      `round ${round}`
    ).toHaveLength(1)
    expect(Object.values(await storedRoles(scene, agency)), `round ${round}`).toEqual(['owner'])
  }
}

/** -015: leaving takes nothing away from the organisation. */
async function expectRecordsStayAfterLeaving({ scene }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Prévert', [
    ['prevert-owner', 'owner'],
    ['prevert-member', 'member'],
  ])
  const [owner, member] = people as [ScenePerson, ScenePerson]
  const visit = await fileRecord(member.request, 'visits', { address: '6 cité Véron' })
  expect((await member.request.get(visit)).status()).toBe(200)

  // WHEN: she leaves
  const left = await member.request.post(at(agency, '/leave'))
  expect(left.ok(), await left.text()).toBe(true)

  // THEN: she reads nothing of it
  expect((await member.request.get(visit)).status()).toBe(404)
  expect(await listed(member.request, 'visits', 'address')).toEqual([])
  expect((await myOrganizations(member)).organizations).toEqual([])

  // AND: what she filed is still there
  expect(await listed(owner.request, 'visits', 'address')).toEqual(['6 cité Véron'])
}

/** -016: the owner sees and ends the keys that work in her organisation. */
async function expectOwnerEndsKeys({ scene }: Desk): Promise<void> {
  const { ownerB } = scene.people
  const { agency, people } = await openAgency(scene, 'Agence Curie', [
    ['curie-owner', 'owner'],
    ['curie-member', 'member'],
  ])
  const [owner, member] = people as [ScenePerson, ScenePerson]
  const visit = await fileRecord(member.request, 'visits', { address: '11 rue du Phare Rieur' })
  const hers = await scene.underTest.mintKey(member, { access: 'read', organization: agency.id })
  const elsewhere = await scene.underTest.mintKey(ownerB, {
    organization: scene.organizations.b.id,
  })
  expect((await hers.request.get(visit)).status()).toBe(200)

  // WHEN: the owner lists the keys
  const listing = await owner.request.get(at(agency, '/api-keys'))
  const text = await listing.text()

  // THEN: the member's is there with its holder and limits, and neither key's text
  expect(listing.status(), text).toBe(200)
  const { apiKeys } = JSON.parse(text) as {
    readonly apiKeys: readonly Readonly<Record<string, unknown>>[]
  }
  expect(apiKeys).toHaveLength(1)
  expect(apiKeys[0]).toMatchObject({
    id: hers.id,
    holder: member.email,
    scope: { access: 'read', organization: agency.id },
  })
  expect(text).not.toContain(hers.key)
  expect(text).not.toContain(elsewhere.id)

  // AND: a member gets 404 on both
  const revoke = ({ request }: ScenePerson) => request.delete(at(agency, `/api-keys/${hers.id}`))
  expect((await member.request.get(at(agency, '/api-keys'))).status()).toBe(404)
  expect((await revoke(member)).status()).toBe(404)
  expect((await hers.request.get(visit)).status(), 'still working').toBe(200)

  // WHEN: the owner revokes it
  const revoked = await revoke(owner)
  expect(revoked.ok(), await revoked.text()).toBe(true)

  // THEN: it answers 401 at once
  expect((await hers.request.get(visit)).status()).toBe(401)
}

/** -017: a key reads records and manages nobody. */
async function expectKeyManagesNobody({ scene }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Rodin', [
    ['rodin-owner', 'owner'],
    ['rodin-second', 'owner'],
    ['rodin-member', 'member'],
  ])
  const [owner, , member] = people as [ScenePerson, ScenePerson, ScenePerson]
  await fileRecord(owner.request, 'mandates', { title: 'Villa des Brillants' })
  const membership = await membershipPath(owner, agency, member)
  const key = await scene.underTest.mintKey(owner, { organization: agency.id })
  const before = await storedRoles(scene, agency)

  // WHEN: the owner's key does what the owner may
  const email = scene.address('rodin-guest')
  const invitation = { data: { email, role: 'member' } }
  const refused = {
    invite: await key.request.post(at(agency, '/invitations'), invitation),
    promote: await key.request.patch(membership, { data: { role: 'owner' } }),
    remove: await key.request.delete(membership),
    leave: await key.request.post(at(agency, '/leave')),
    close: await key.request.post(at(agency, '/close'), { data: { name: agency.name } }),
  }

  // THEN: each answers 404 and changes nothing
  for (const [act, answer] of Object.entries(refused)) {
    expect(answer.status(), `a key: ${act}`).toBe(404)
  }
  expect(await storedRoles(scene, agency)).toEqual(before)
  expect(await waitingFor(owner, agency)).toEqual([])

  // AND: it reads the records she may read, the owner's included
  expect(await listed(key.request, 'mandates', 'title')).toEqual(['Villa des Brillants'])
}

/** The operator's number of people one organisation may have. */
const TWO_PER_ORGANISATION = { AUTH_PEOPLE_PER_ORGANIZATION: '2' }

/** -018: past the operator's number, nobody else joins. */
async function expectNumberOfPeopleHeld({ scene }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence Mermoz', [['mermoz-owner', 'owner']])
  const [owner] = people as [ScenePerson]
  const second = await scene.addPerson('mermoz-second')
  const third = await scene.addPerson('mermoz-third')
  const inviting = (email: string) =>
    scene.underTest.invite(owner, agency, { email, role: 'member' })

  // GIVEN: two people invited while there was room for one, the first of whom joined
  const forSecond = await inviting(second.email)
  const forThird = await inviting(third.email)
  await scene.underTest.accept(second, forSecond)
  const full = await storedRoles(scene, agency)
  expect(Object.keys(full)).toHaveLength(2)

  // WHEN: the owner invites one more, and the other accepts her earlier invitation
  const invited = await owner.request.post(at(agency, '/invitations'), {
    data: { email: scene.address('mermoz-fourth'), role: 'member' },
  })
  const accepted = await third.request.post(acceptPath(forThird))

  // THEN: the owner is told it is full, the invitation no longer works, and nobody joins
  expect(invited.status()).toBe(409)
  expect(accepted.status()).toBe(404)
  expect(await storedRoles(scene, agency)).toEqual(full)
}

/** -019: staff name an owner when nobody of the organisation can. */
async function expectStaffNameAnOwner({ scene }: Desk): Promise<void> {
  const { admin, ownerB } = scene.people
  const { agency, people } = await openAgency(scene, 'Agence Orpheline', [
    ['orphan-member', 'member'],
  ])
  const [member] = people as [ScenePerson]
  const [membership] = await scene.rows('auth.member', { organization_id: agency.id })
  const path = at(agency, `/members/${String(membership?.['id'])}`)
  const nameOwner = ({ request }: ScenePerson) => request.patch(path, { data: { role: 'owner' } })

  // WHEN: an administrator makes the member its owner
  const named = await nameOwner(admin)

  // THEN: she is, and reads what is the owner's
  expect(named.ok(), `${named.status()} ${await named.text()}`).toBe(true)
  expect((await myOrganizations(member)).organizations).toMatchObject([
    { id: agency.id, role: 'owner' },
  ])
  expect((await member.request.get('/api/tables/mandates/records')).status()).toBe(200)

  // AND: the audit log says who did it, to whom and where
  const { items } = await readJson<{ readonly items: readonly unknown[] }>(
    admin.request,
    '/api/admin/audit-log?limit=50'
  )
  const entry = items
    .map((item) => JSON.stringify(item))
    .find((item) => item.includes(agency.id) && item.includes(member.userId))
  expect(entry, 'an entry names the organisation and the person').toBeDefined()
  expect(entry).toContain(admin.userId)

  // AND: the owner of another organisation is no staff
  expect((await nameOwner(ownerB)).status()).toBe(404)
  expect(await membersOf(member, agency)).toHaveLength(1)
}

/** How long the spec holds what a closing and an invitation both wait for. */
const HELD_SECONDS = 6

/**
 * -020: an invitation that reaches the engine while the closing is being
 * written. The spec holds the lock the engine takes to change the people of an
 * organisation, so the closing waits first and the invitation behind it, in
 * that order on every machine.
 */
async function expectNoInvitationInAClosing({ scene, executeQuery }: Desk): Promise<void> {
  const { agency, people } = await openAgency(scene, 'Agence des Quais', [
    ['quais-owner', 'owner'],
    ['quais-partner', 'owner'],
  ])
  const [owner, partner] = people as [ScenePerson, ScenePerson]
  const invite = (email: string) =>
    partner.request.post(at(agency, '/invitations'), { data: { email, role: 'member' } })
  // GIVEN (control): the second owner invites while it is open
  const early = await invite('early.guest@quais.example')
  expect(early.status(), await early.text()).toBe(201)
  const invited = async () =>
    (await scene.rows('auth.invitation', { organization_id: agency.id })).map(({ email }) => email)
  expect(await invited()).toEqual(['early.guest@quais.example'])
  const close = () => owner.request.post(at(agency, '/close'), { data: { name: agency.name } })

  // SQLite writes one transaction at a time and has no lock to hold, so nothing can put the
  // invitation behind the closing there: whichever is written first, it opens nothing.
  if (scene.dialect === 'sqlite') {
    const guest = await scene.addPerson('quais-late')

    // WHEN: the first owner closes it while the second invites
    const [closed, late] = await Promise.all([close(), invite(guest.email)])

    // THEN: the closing succeeds, the invitation was sent before it or answers 404, and none is left
    expect(closed.status(), await closed.text()).toBe(200)
    expect([201, 404], await late.text()).toContain(late.status())
    expect(await invited()).toEqual([])
    if (late.status() === 404) return

    // AND: the one sent before stopped with it: the person invited joins nothing
    const { id } = (await late.json()) as { readonly id: string }
    const accepted = await guest.request.post(acceptPath(id))
    expect(accepted.status(), await accepted.text()).toBe(404)
    expect((await myOrganizations(guest)).organizations).toEqual([])
    return
  }

  const waiting = async () => {
    const { rows } = await executeQuery(
      `SELECT count(*)::int AS "waiting" FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
       AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`
    )
    return Number(rows[0]?.['waiting'])
  }
  const held = executeQuery(
    `SELECT pg_advisory_xact_lock(hashtextextended($1, 0)), pg_sleep(${HELD_SECONDS})`,
    [JSON.stringify(['organization.people', agency.id])]
  )

  // WHEN: the first owner closes it, and the second invites before the closing is written
  const closing = close()
  await expect.poll(waiting, { message: 'the closing waits' }).toBe(1)
  const inviting = invite('late.guest@quais.example')
  await expect.poll(waiting, { message: 'the invitation waits behind it' }).toBe(2)
  await held

  // THEN: the closing succeeds, the invitation answers 404, and none is left: the late one is
  // stored nowhere, and the early one went with the closing
  const closed = await closing
  expect(closed.status(), await closed.text()).toBe(200)
  const refused = await inviting
  expect(refused.status(), await refused.text()).toBe(404)
  expect(await invited()).toEqual([])
}

// ─── The specs ──────────────────────────────────────────────────────────────

test.describe('US-AUTH-ORGANIZATION-MEMBERS: The owner decides who belongs to her organisation', () => {
  test(
    'API-AUTH-ORGANIZATION-MEMBERS-001: should list the people of an organisation to its own people, a page at a time, and answer the owner of another as for an unknown one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an organisation of three, and the owner of another
      const scene = await startTenantApp(agencyDesk(), {
        databaseEngine: 'sqlite',
        people: ['ownerB'],
      })

      // WHEN: its owner, a member and the other owner read the list
      // THEN: the first two read the three, the last gets 404
      await expectPeopleListedToThemselves({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-002: should send an invitation naming the organisation and who invites, and let its address join with the role chosen',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an organisation with its owner and one visit
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: she invites an address, whose person signs in and accepts
      // THEN: the message says who and where, and the person works there
      await expectInvitedAddressJoins({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-003: should answer 404 to a member who invites, cancels, lists invitations, changes a role or removes, and do each for the owner',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an owner, two members and one invitation waiting
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: a member tries each act, then the owner
      // THEN: 404 and nothing changed, then each succeeds
      await expectMemberChangesNothing({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-004: should keep an invitation for the account of its address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an invitation sent to one of two signed-in people
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: the other accepts it, then the right one
      // THEN: 404 and she belongs to nothing, then the right one joins
      await expectInvitationKeptForItsAddress({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-005: should refuse an invitation already used, past its date or cancelled',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: three invitations, one of each kind
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: the person each was sent to accepts it
      // THEN: 404 each time, and nobody joins
      await expectInvitationWorksOnce({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-006: should let a person of one organisation join another and hold a role of its own in each',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: two organisations, each with its owner
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: the owner of the first accepts an invitation to the second as a member
      // THEN: she owns the first and is a member of the second
      await expectPersonBelongsToBoth({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-007: should let an invited address create its account from the invitation in an app closed to sign-up, and nobody else',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the desk closed to sign-up once its owner has her account
      const scene = await startTenantApp(agencyDesk(), {
        databaseEngine: 'sqlite',
        people: ['ownerA'],
      })
      await scene.restart({ app: agencyDesk(false) })

      // WHEN: the invited person follows the link of her message
      // THEN: she has an account and belongs; an address nobody invited is refused one
      await expectInvitationOpensAnAccount({ scene, executeQuery }, page)
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-008: should give no app role with an invitation, whatever its body names, and leave the one of an existing account as it was',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an owner, a person with the default role and one with the viewer role
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: each joins, the first by an invitation that also names the admin role
      // THEN: both keep their app role
      await expectNoAppRoleGiven({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-009: should answer 409 for an address that already belongs, and the same for one with an account elsewhere as for one with none',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an organisation of two, and a person of another
      const scene = await startTenantApp(agencyDesk(), {
        databaseEngine: 'sqlite',
        people: ['memberB'],
      })

      // WHEN: its owner invites that person, an unknown address and her own member
      // THEN: the first two answers are alike, the third is 409
      await expectInvitingTellsNothing({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-010: should refuse a removed person on every device, key and connected client at once, and leave her other organisation',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery, oauthClient }) => {
      // GIVEN: a person of two organisations with two devices, a key and a connected client
      const scene = await startTenantApp(agencyDesk(), {
        databaseEngine: 'sqlite',
        people: [],
        env: MCP_ON,
      })

      // WHEN: the owner of one removes her
      // THEN: each is refused on its next request, and she reads the other one once she chooses it
      await expectRemovalReachesEverything({ scene, executeQuery }, oauthClient)
    }
  )

  eachDialect('A page left open', (dialect) => {
    test(
      'API-AUTH-ORGANIZATION-MEMBERS-011: should stop the live updates of an organisation on the page of a person removed from it, and keep those of the owner',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery, page, browser }) => {
        // GIVEN: a list open on the screens of an owner and of a member
        const scene = await startTenantApp(agencyDesk(), { databaseEngine: dialect, people: [] })

        // WHEN: the member is removed and a record is filed
        // THEN: it reaches the owner's screen only
        await expectLiveUpdatesStop({ scene, executeQuery }, { page, browser })
      }
    )
  })

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-012: should open to a member made an owner what is the owner’s, and close it again, on her next request',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a table opened to organization:owner, an owner and a member
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: the owner makes her an owner, then a member again
      // THEN: her next request reads the table, then does not
      await expectRoleChangeFollowed({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-013: should refuse with 409 that the last owner leaves, is removed or becomes a member, and allow each beside a second owner',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an organisation with one owner and one member
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: the owner tries each, then names a second owner and tries again
      // THEN: 409 and she is still the owner, then each succeeds
      await expectLastOwnerKept({ scene, executeQuery })
    }
  )

  eachDialect('Two owners at once', (dialect) => {
    test(
      'API-AUTH-ORGANIZATION-MEMBERS-014: should keep exactly one owner when two leave at the same moment',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: organisations with two owners each
        const scene = await startTenantApp(agencyDesk(), { databaseEngine: dialect, people: [] })

        // WHEN: the two leave together
        // THEN: one has left, the other got 409 and is its owner
        await expectOneOwnerLeftOfTwo({ scene, executeQuery })
      }
    )
  })

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-015: should show nothing of an organisation to a person who left it, and keep the records she created there',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a member who filed a visit
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: she leaves
      // THEN: she no longer reads it, and the owner does
      await expectRecordsStayAfterLeaving({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-016: should list to the owner the keys working in her organisation, never their text, and end one at once',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a member's key in this organisation, and a key of another
      const scene = await startTenantApp(agencyDesk(), {
        databaseEngine: 'sqlite',
        people: ['ownerB'],
      })

      // WHEN: a member then the owner list and revoke it
      // THEN: 404 for the member; the owner sees that one alone, and it answers 401 once revoked
      await expectOwnerEndsKeys({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-017: should let no API key invite, change a role, remove, leave or close, while it reads records',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the key of an owner, and a mandate only owners read
      const scene = await startTenantApp(agencyDesk(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: the key does each, then reads the mandates
      // THEN: 404 and nothing changed, then the mandate
      await expectKeyManagesNobody({ scene, executeQuery })
    }
  )

  test(
    "API-AUTH-ORGANIZATION-MEMBERS-018: should let nobody join past the operator's number of people per organisation",
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: two people at most per organisation, and two invitations sent while there was room
      const scene = await startTenantApp(agencyDesk(), {
        databaseEngine: 'sqlite',
        people: [],
        env: TWO_PER_ORGANISATION,
      })

      // WHEN: one joined, then the other accepts and the owner invites again
      // THEN: neither works, and nobody joins
      await expectNumberOfPeopleHeld({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-019: should let an administrator name the owner of an organisation that has none, and record it in the audit log',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an organisation whose only person is a member, and an administrator of none
      const scene = await startTenantApp(agencyDesk(), {
        databaseEngine: 'sqlite',
        people: ['admin', 'ownerB'],
      })

      // WHEN: she makes the member its owner
      // THEN: the member is its owner, the audit log says so, and another owner gets 404
      await expectStaffNameAnOwner({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-MEMBERS-020: should leave no invitation sent while its organisation closes: either it was sent before and stops with it, or it answers 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an agency with two owners
      const scene = await startTenantApp(agencyDesk(), { people: ['ownerB'] })

      // WHEN: one closes it while the other invites
      // THEN: it is closed, and no invitation is left (each database's order is in the helper)
      await expectNoInvitationInAClosing({ scene, executeQuery })
    }
  )

  eachDialect('Regression', (dialect) => {
    test(
      'API-AUTH-ORGANIZATION-MEMBERS-REGRESSION: an owner invites, names another owner, leaves and removes, and each loses or gains access at once',
      { tag: ['@regression', '@domain:auth'] },
      async ({ startTenantApp, executeQuery, oauthClient, page, browser }) => {
        test.slow()

        const desk = await test.step('Setup: the desk and its two organisations', async () => ({
          scene: await startTenantApp(agencyDesk(), {
            databaseEngine: dialect,
            people: ['ownerA', 'ownerB', 'memberB', 'admin'],
            env: { ...MCP_ON, RATE_LIMIT_WINDOW_SECONDS: '1' },
          }),
          executeQuery,
        }))

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-001: its people read its people', async () => {
          await expectPeopleListedToThemselves(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-002: an invited address joins', async () => {
          await expectInvitedAddressJoins(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-003: a member changes nothing', async () => {
          await expectMemberChangesNothing(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-004: kept for its address', async () => {
          await expectInvitationKeptForItsAddress(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-005: an invitation works once', async () => {
          await expectInvitationWorksOnce(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-006: she belongs to both', async () => {
          await expectPersonBelongsToBoth(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-008: no app role is given', async () => {
          await expectNoAppRoleGiven(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-009: inviting tells nothing', async () => {
          await expectInvitingTellsNothing(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-010: a removal reaches everything', async () => {
          await expectRemovalReachesEverything(desk, oauthClient)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-011: live updates stop', async () => {
          await expectLiveUpdatesStop(desk, { page, browser })
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-012: a role change is followed', async () => {
          await expectRoleChangeFollowed(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-013: the last owner stays', async () => {
          await expectLastOwnerKept(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-014: one owner left of two', async () => {
          await expectOneOwnerLeftOfTwo(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-015: records stay after leaving', async () => {
          await expectRecordsStayAfterLeaving(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-016: the owner ends keys', async () => {
          await expectOwnerEndsKeys(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-017: a key manages nobody', async () => {
          await expectKeyManagesNobody(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-019: staff name an owner', async () => {
          await expectStaffNameAnOwner(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-020: no invitation into a closing', async () => {
          await expectNoInvitationInAClosing(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-018: the number of people is held', async () => {
          await desk.scene.restart({ env: TWO_PER_ORGANISATION })
          await expectNumberOfPeopleHeld(desk)
        })

        await test.step('API-AUTH-ORGANIZATION-MEMBERS-007: an invitation opens an account', async () => {
          await desk.scene.restart({ app: agencyDesk(false) })
          await expectInvitationOpensAnAccount(desk, page)
        })
      }
    )
  })
})
