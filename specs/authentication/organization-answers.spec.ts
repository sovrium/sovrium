/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import {
  larkfield,
  person,
  setRow,
  workshop,
  type Desk,
} from '@/specs/pages/organizations/_larkfield'
import {
  closeInDatabase,
  connectClient,
  fileRecord,
  membershipPath,
  myOrganizations,
  readJson,
} from './_organizations'
import type { ScenePerson } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for what the organisation routes answer a page
 *
 * Source story: docs/user-stories/as-developer/authentication/organization-answers.md
 * Schemas: src/domain/models/api/auth/organization-surfaces/
 *
 * The routes exist and `organization-members.spec.ts` proves who they answer.
 * Here is only what a page has to say: a count, a name, where to go next, and the word telling two
 * refusals of one status apart.
 *
 * The app is the one of the four blocks (`specs/pages/organizations/`), which
 * read these answers. Each criterion casts its own people, so the regression
 * runs them on one server; three of them restart it, for a mail server that
 * refuses (-013), a number of people and a long window (-005) and an app of one
 * domain (-014): five boots.
 *
 * Spawned servers: the regression runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

const LARKFIELD = 'Larkfield Joinery'
const MOORSIDE = 'Moorside Cabinets'
const DAY = 86_400_000

// ─── What the criteria share ────────────────────────────────────────────────

const at = ({ id }: SceneOrganization, path = '') => `/api/organizations/${id}${path}`

type Body = Readonly<Record<string, unknown>>

/** The body of an answer whose status is the one expected. */
const bodyOf = async (response: APIResponse, status: number, label: string): Promise<Body> => {
  const text = await response.text()
  expect(response.status(), `${label}: ${text.slice(0, 300)}`).toBe(status)
  return JSON.parse(text) as Body
}

const inviteTo = (
  owner: ScenePerson,
  organization: SceneOrganization,
  email: string
): Promise<APIResponse> =>
  owner.request.post(at(organization, '/invitations'), { data: { email, role: 'member' } })

const chooseFrom = (
  who: ScenePerson,
  { id }: SceneOrganization,
  page?: string
): Promise<APIResponse> =>
  who.request.post('/api/organizations/active', {
    data: { organization: id, ...(page === undefined ? {} : { page }) },
  })

interface Joinery {
  /** Owner of Larkfield, member of Moorside. */
  readonly priya: ScenePerson
  /** Member of Larkfield. */
  readonly theo: ScenePerson
  /** Owner of Moorside. */
  readonly tom: ScenePerson
  readonly larkfield: SceneOrganization
  readonly moorside: SceneOrganization
}

/** Two workshops, one person in both, working in the first. */
const joinery = async (desk: Desk, tag: string): Promise<Joinery> => {
  const priya = await person(desk, `priya-${tag}`, 'Priya Nair')
  const theo = await person(desk, `theo-${tag}`, 'Theo Marsh')
  const tom = await person(desk, `tom-${tag}`, 'Tom Harrow')
  const moorside = await workshop(desk, MOORSIDE, [
    [tom, 'owner'],
    [priya, 'member'],
  ])
  const first = await workshop(desk, LARKFIELD, [
    [priya, 'owner'],
    [theo, 'member'],
  ])
  return { priya, theo, tom, larkfield: first, moorside }
}

/** Invite an address, its invitation running out this long from now. */
const invitedUntil = async (
  desk: Desk,
  { priya, larkfield: organization }: Joinery,
  label: string,
  fromNow: number
): Promise<string> => {
  const email = desk.scene.address(label)
  const id = await desk.scene.underTest.invite(priya, organization, { email, role: 'member' })
  await setRow(desk, 'auth.invitation', id, { expires_at: new Date(Date.now() + fromNow) })
  return email
}

// ─── The two lists ──────────────────────────────────────────────────────────

/** -001 */
const expectWaitingCounted = async (desk: Desk): Promise<void> => {
  const cast = await joinery(desk, 'counted')
  const { priya, theo, larkfield: organization } = cast
  await invitedUntil(desk, cast, 'soon-counted', DAY)
  await invitedUntil(desk, cast, 'later-counted', 3 * DAY)
  await invitedUntil(desk, cast, 'past-counted', -DAY)

  const read = await readJson<Body>(priya.request, at(organization, '/members'))
  expect(read['members']).toHaveLength(2)
  expect(read['waitingInvitations'], 'the two that still work').toBe(2)

  const hers = await readJson<Body>(theo.request, at(organization, '/members'))
  expect(hers['members']).toHaveLength(2)
  expect(Object.keys(hers), 'a member is told of none').not.toContain('waitingInvitations')
}

/** -002 */
const expectInvitationsByPage = async (desk: Desk): Promise<void> => {
  const cast = await joinery(desk, 'paged')
  const { priya, larkfield: organization } = cast
  const third = await invitedUntil(desk, cast, 'third-paged', 6 * DAY)
  const first = await invitedUntil(desk, cast, 'first-paged', DAY)
  const second = await invitedUntil(desk, cast, 'second-paged', 3 * DAY)
  await invitedUntil(desk, cast, 'past-paged', -DAY)

  const page = async (offset: number) => {
    const read = await readJson<{
      readonly invitations: readonly { readonly email: string }[]
      readonly total: number
    }>(priya.request, at(organization, `/invitations?limit=2&offset=${offset}`))
    return { emails: read.invitations.map(({ email }) => email), total: read.total }
  }
  expect(await page(0)).toEqual({ emails: [first, second], total: 3 })
  expect(await page(2)).toEqual({ emails: [third], total: 3 })
}

// ─── Choosing from a page ───────────────────────────────────────────────────

/** -003 */
const expectNextPageSaid = async (desk: Desk): Promise<void> => {
  const { priya, larkfield: first, moorside } = await joinery(desk, 'next')
  const record = await fileRecord(priya.request, 'jobs', { title: 'Oak staircase' })
  const opens = async (organization: SceneOrganization, page: string) => {
    const chosen = await bodyOf(await chooseFrom(priya, organization, page), 200, `from ${page}`)
    expect(chosen).toMatchObject({
      organization: { id: organization.id, name: organization.name },
    })
    return chosen['opens']
  }

  expect(await opens(moorside, '/jobs'), 'the same page').toBe('/jobs')
  expect(await opens(first, `/jobs/${record.split('/').at(-1)}`), 'a record').toBe('/')
  // She owns Larkfield, whose rates she reads, and is a member of Moorside.
  expect(await opens(moorside, '/rates'), 'a page for owners').toBe('/')
  expect(await opens(first, '/rates'), 'the same page, for its owner').toBe('/rates')
}

/** -004 */
const expectProgramAnsweredAsToday = async (desk: Desk): Promise<void> => {
  const { priya, larkfield: first, moorside } = await joinery(desk, 'program')

  const chosen = await bodyOf(await chooseFrom(priya, moorside), 200, 'without a page')
  expect(chosen).toEqual({ organization: { id: moorside.id, name: MOORSIDE, role: 'member' } })

  for (const page of ['https://elsewhere.example/jobs', '//elsewhere.example/jobs']) {
    await bodyOf(await chooseFrom(priya, first, page), 400, page)
    expect((await myOrganizations(priya)).active, `after ${page}`).toBe(moorside.id)
  }
}

/** What she is answered when she chooses one she may not work in. */
const refused = async (who: ScenePerson, { id }: Pick<SceneOrganization, 'id'>, label: string) =>
  bodyOf(
    await who.request.post('/api/organizations/active', { data: { organization: id } }),
    404,
    label
  )

/** -015 */
const expectClosedToldApart = async (desk: Desk): Promise<void> => {
  const { priya, theo, tom, larkfield: first, moorside } = await joinery(desk, 'ended')
  const ashdown = await workshop(desk, 'Ashdown Interiors', [
    [tom, 'owner'],
    [priya, 'member'],
  ])
  await desk.scene.workIn(priya, first)
  const unknown = await refused(priya, { id: 'org_nobody_has' }, 'one that never existed')
  expect(Object.keys(unknown)).not.toContain('reason')

  const removed = await tom.request.delete(await membershipPath(tom, ashdown, priya))
  expect(removed.ok(), await removed.text()).toBe(true)
  await closeInDatabase(desk.executeQuery, desk.scene.dialect, moorside)

  expect(await refused(priya, moorside, 'one closed while she belonged')).toMatchObject({
    ...unknown,
    reason: 'closed',
  })
  expect(await refused(priya, ashdown, 'one she was removed from')).toEqual(unknown)
  expect(await refused(theo, moorside, 'a closed one he never belonged to')).toEqual(unknown)
  // Closed after she left it, it is still one she was removed from.
  await closeInDatabase(desk.executeQuery, desk.scene.dialect, ashdown)
  expect(await refused(priya, ashdown, 'removed, then closed')).toEqual(unknown)
  expect((await myOrganizations(priya)).active, 'she stays where she was').toBe(first.id)

  const described = await apiDescribed(desk, 'ended')
  expect(described('post', '/active', 404)).toContain('"closed"')
}

// ─── Two refusals of one status ─────────────────────────────────────────────

/** -005, the two refusals of status 409. The operator allows two people. */
const expectConflictsToldApart = async (desk: Desk): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'conflicts')

  const already = await inviteTo(priya, organization, theo.email)
  expect(await bodyOf(already, 409, 'who belongs already')).toMatchObject({
    reason: 'already-member',
  })
  const full = await inviteTo(priya, organization, desk.scene.address('third-conflicts'))
  expect(await bodyOf(full, 409, 'one too many')).toMatchObject({ reason: 'full' })
}

/** -013. The app sends its email through the mail server of the tests. */
const expectMailedSaid = async (desk: Desk): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield: organization } = await joinery(desk, 'mailed')
  const mara = scene.address('mara-mailed')
  const sent = await bodyOf(await inviteTo(priya, organization, mara), 201, 'one that leaves')
  expect(sent).toMatchObject({ email: mara, role: 'member', mailed: true })
  expect((await scene.waitForMail(mara)).Text).toContain(LARKFIELD)

  // Nothing listens at the first port: the mail server refuses.
  await scene.restart({ env: { SMTP_PORT: '1' } })
  const nia = scene.address('nia-mailed')
  const unsent = await bodyOf(await inviteTo(priya, organization, nia), 201, 'one that does not')
  expect(unsent).toMatchObject({ email: nia, role: 'member', mailed: false })
  const { invitations } = await readJson<{
    readonly invitations: readonly { readonly email: string }[]
  }>(priya.request, at(organization, '/invitations'))
  expect(invitations.map(({ email }) => email).toSorted(), 'both wait').toEqual([mara, nia])

  const described = await apiDescribed(desk, 'mailed')
  expect(described('post', '/{}/invitations', 201)).toContain('"mailed"')
}

/** -014. The app accepts the addresses of `test.local` alone. */
const expectDomainToldApart = async (desk: Desk): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'domain')

  const elsewhere = await inviteTo(priya, organization, 'lena@moorside-cabinets.example')
  expect(await bodyOf(elsewhere, 400, 'another domain')).toMatchObject({ reason: 'domain' })
  const broken = await bodyOf(await inviteTo(priya, organization, 'lena@'), 400, 'not whole')
  expect(Object.keys(broken), 'not an address: no word').not.toContain('reason')
  expect(await desk.scene.rows('auth.invitation', { organization_id: organization.id })).toEqual([])

  const described = await apiDescribed(desk, 'domain')
  expect(described('post', '/{}/invitations', 400)).toContain('"domain"')
}

/** Send invitations until one is refused, and give that refusal back. */
const refusedAtLast = async (
  owner: ScenePerson,
  organization: SceneOrganization,
  addressOf: (n: number) => string
): Promise<APIResponse> => {
  for (let n = 1; n <= 40; n += 1) {
    const sent = await inviteTo(owner, organization, addressOf(n))
    if (sent.status() === 429) return sent
    expect(sent.ok(), `invitation ${n}: ${sent.status()} ${await sent.text()}`).toBe(true)
  }
  throw new Error('forty invitations were sent and none was refused')
}

/** The window of the two waits, in seconds: ten minutes. */
const SLOW = { RATE_LIMIT_WINDOW_SECONDS: '600' }

const expectSecondsToWait = (response: APIResponse): void => {
  const seconds = Number(response.headers()['retry-after'])
  expect(seconds).toBeGreaterThan(300)
  expect(seconds).toBeLessThanOrEqual(600)
}

/** -005, the two refusals of status 429. */
const expectWaitsToldApart = async (desk: Desk): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield: organization } = await joinery(desk, 'waits')

  const mara = scene.address('mara-waits')
  const address = await refusedAtLast(priya, organization, () => mara)
  expect(await bodyOf(address, 429, 'one address')).toMatchObject({ reason: 'address' })
  expectSecondsToWait(address)

  const inviter = await refusedAtLast(priya, organization, (n) => scene.address(`hand-${n}-waits`))
  expect(await bodyOf(inviter, 429, 'one inviter')).toMatchObject({ reason: 'inviter' })
  expectSecondsToWait(inviter)
}

/** -006 */
const expectLastOwnerSaid = async (desk: Desk): Promise<void> => {
  const { priya, tom, larkfield: first } = await joinery(desk, 'last')
  const second = await workshop(desk, 'Ashdown Interiors', [[priya, 'owner']])
  await workshop(desk, 'Shared Yard', [
    [priya, 'owner'],
    [tom, 'owner'],
  ])
  const hers = await membershipPath(priya, first, priya)

  const acts = {
    leaving: await priya.request.post(at(first, '/leave')),
    'becoming a member': await priya.request.patch(hers, { data: { role: 'member' } }),
    'removing herself': await priya.request.delete(hers),
  }
  for (const [act, answer] of Object.entries(acts)) {
    expect(await bodyOf(answer, 409, act), act).toMatchObject({ reason: 'last-owner' })
  }

  const owned = [
    { id: second.id, name: 'Ashdown Interiors' },
    { id: first.id, name: LARKFIELD },
  ]
  for (const door of ['/api/account/delete', '/api/auth/delete-user']) {
    const answer = await priya.request.post(door, { data: { confirm: true } })
    const refusal = await bodyOf(answer, 409, door)
    expect(refusal['reason'], door).toBe('last-owner')
    // By name, and without the one another person owns too.
    expect(refusal['organizations'], door).toEqual(owned)
  }
  expect(await desk.scene.rows('auth.user', { id: priya.userId })).toHaveLength(1)
}

// ─── Keys ───────────────────────────────────────────────────────────────────

/** Make a key that works in one organisation, under a name. */
const mint = async (
  holder: ScenePerson,
  name: string,
  { id }: SceneOrganization
): Promise<void> => {
  const made = await holder.request.post('/api/auth/api-key/create', {
    data: { name, scope: { organization: id } },
  })
  expect(made.status(), await made.text()).toBe(200)
}

interface HeldKey {
  readonly name: string
  readonly holderName?: string | null
}

const keysRead = async (request: APIRequestContext, path: string): Promise<readonly HeldKey[]> =>
  (await readJson<{ readonly apiKeys: readonly HeldKey[] }>(request, path)).apiKeys

/** -007 */
const expectHerOwnKeysRead = async (desk: Desk): Promise<void> => {
  const { priya, theo, larkfield: organization, moorside } = await joinery(desk, 'hers')
  await desk.scene.addMember(moorside, theo, 'member')
  await mint(theo, 'Cutting list', organization)
  await mint(theo, 'Elsewhere', moorside)
  await mint(priya, 'Accounts export', organization)

  const mine = await keysRead(theo.request, at(organization, '/api-keys?holder=me'))
  expect(mine.map(({ name }) => name)).toEqual(['Cutting list'])
  // An owner asking for hers reads hers alone; asking for nobody's, every one.
  const owners = await keysRead(priya.request, at(organization, '/api-keys?holder=me'))
  expect(owners.map(({ name }) => name)).toEqual(['Accounts export'])
  expect(await keysRead(priya.request, at(organization, '/api-keys'))).toHaveLength(2)

  expect((await theo.request.get(at(organization, '/api-keys'))).status()).toBe(404)
  const other = await workshop(desk, 'Ashdown Interiors', [[priya, 'owner']])
  expect((await theo.request.get(at(other, '/api-keys?holder=me'))).status()).toBe(404)
}

/** -008 */
const expectHolderNamed = async (desk: Desk): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'holder')
  const nia = await person(desk, 'nia-holder', 'Nia Okafor')
  await desk.scene.addMember(organization, nia, 'member')
  await desk.scene.workIn(nia, organization)
  await mint(theo, 'Cutting list', organization)
  await mint(nia, 'Night report', organization)
  await setRow(desk, 'auth.user', nia.userId, { name: '' })

  const read = await keysRead(priya.request, at(organization, '/api-keys'))
  expect(Object.fromEntries(read.map(({ name, holderName }) => [name, holderName]))).toEqual({
    'Cutting list': 'Theo Marsh',
    'Night report': null,
  })
  expect(JSON.stringify(read), 'her address is there either way').toContain(nia.email)
}

// ─── A page drawn before she changed ────────────────────────────────────────

/** What a page says it was drawn for, read from the page itself. */
const markOf = async (who: ScenePerson): Promise<string> => {
  const html = await (await who.request.get('/jobs')).text()
  const [, mark] = /data-sovrium-mark="([^"]+)"/.exec(html) ?? []
  expect(mark, 'the page names what it was drawn for').toMatch(/^[^.]+\.[^.]+$/)
  return mark ?? ''
}

/** File a job as a page drawn under this mark does. */
const fileFrom = (who: ScenePerson, mark: string): Promise<APIResponse> =>
  who.request.post('/api/tables/jobs/records', {
    headers: { 'X-Sovrium-Drawn-For': mark },
    data: { fields: { title: 'Pine shelving' } },
  })

/** -009 */
const expectBothNamed = async (desk: Desk): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield: first, moorside } = await joinery(desk, 'both')
  const drawn = await markOf(priya)
  expect((await fileFrom(priya, drawn)).ok(), 'filed while she works there').toBe(true)
  await scene.workIn(priya, moorside)

  const refusal = await bodyOf(await fileFrom(priya, drawn), 409, 'sent after')
  expect(refusal).toMatchObject({
    error: 'organization_changed',
    organization: { id: moorside.id, name: MOORSIDE },
    drawnIn: { id: first.id, name: LARKFIELD },
  })

  // Working in the second, drawn in the second, then taken out of it.
  const fromSecond = await markOf(priya)
  await scene.workIn(priya, first)
  const { executeQuery } = desk
  await closeInDatabase(executeQuery, scene.dialect, moorside)
  const closed = await bodyOf(await fileFrom(priya, fromSecond), 409, 'drawn in one closed since')
  expect(closed).toMatchObject({ organization: { id: first.id, name: LARKFIELD }, drawnIn: null })

  // And in none any more: there is neither.
  await scene.workIn(priya, undefined)
  const none = await bodyOf(await fileFrom(priya, drawn), 409, 'working in none')
  expect(none).toMatchObject({ organization: null, drawnIn: { id: first.id, name: LARKFIELD } })
}

/** -009, for one she left. */
const expectLeftNotNamed = async (desk: Desk): Promise<void> => {
  const { scene } = desk
  const { theo, priya, larkfield: first, moorside } = await joinery(desk, 'left')
  await scene.addMember(moorside, theo, 'member')
  const drawn = await markOf(theo)
  const removed = await priya.request.delete(await membershipPath(priya, first, theo))
  expect(removed.ok(), await removed.text()).toBe(true)
  await scene.workIn(theo, moorside)

  const refusal = await bodyOf(await fileFrom(theo, drawn), 409, 'drawn in one she left')
  expect(refusal).toMatchObject({ organization: { id: moorside.id }, drawnIn: null })
}

/** -010 */
const expectStrangerNeverNamed = async (desk: Desk): Promise<void> => {
  const { priya, theo, tom, larkfield: first, moorside } = await joinery(desk, 'stranger')
  const [session] = (await markOf(theo)).split('.')
  const [, elsewhere] = (await markOf(tom)).split('.')

  // Theo's own session, naming the workshop Tom owns and Theo never belonged to.
  const refusal = await fileFrom(theo, `${session}.${elsewhere}`)
  const body = await bodyOf(refusal, 409, 'a page of a workshop she does not know')
  expect(body).toMatchObject({ organization: { id: first.id, name: LARKFIELD }, drawnIn: null })
  expect(JSON.stringify(body)).not.toContain(MOORSIDE)
  expect(JSON.stringify(body)).not.toContain(moorside.id)

  // The same word from somebody who belongs to both names it.
  const [hers] = (await markOf(priya)).split('.')
  const known = await bodyOf(await fileFrom(priya, `${hers}.${elsewhere}`), 409, 'one she knows')
  expect(known).toMatchObject({ drawnIn: { id: moorside.id, name: MOORSIDE } })
}

// ─── Programs ───────────────────────────────────────────────────────────────

/** Every word this story adds to an answer. */
const ADDED = [
  'waitingInvitations',
  'mailed',
  'total',
  'opens',
  'reason',
  'holderName',
  'organizations',
  'drawnIn',
] as const

/** -011. Needs the MCP endpoint, which a program connects through. */
const expectProgramsToldNothingMore = async (
  desk: Desk,
  connect: (owner: ScenePerson, organization: SceneOrganization) => Promise<string>
): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield: organization } = await joinery(desk, 'programs')
  await scene.underTest.invite(priya, organization, {
    email: scene.address('guest-programs'),
    role: 'member',
  })
  const key = await scene.underTest.mintKey(priya, { organization: organization.id })
  const token = await connect(priya, organization)
  const callers = {
    'an API key': { 'x-api-key': key.key },
    'a connected app': asHeaders(token),
  }

  const routes = [
    ['get', at(organization, '/members'), undefined],
    ['get', at(organization, '/invitations'), undefined],
    ['get', at(organization, '/api-keys'), undefined],
    ['get', at(organization, '/api-keys?holder=me'), undefined],
    ['post', '/api/organizations/active', { organization: organization.id, page: '/jobs' }],
    ['post', at(organization, '/invitations'), { email: priya.email, role: 'member' }],
    ['post', at(organization, '/leave'), {}],
  ] as const
  for (const [caller, headers] of Object.entries(callers)) {
    for (const [method, path, data] of routes) {
      const answer = await scene.visitor[method](path, {
        headers,
        ...(data === undefined ? {} : { data }),
      })
      const label = `${caller}, ${method} ${path}`
      expect([401, 404], label).toContain(answer.status())
      const body = JSON.parse(await answer.text()) as Body
      for (const word of ADDED) expect(Object.keys(body), label).not.toContain(word)
    }
  }
  // The same routes answer the owner herself.
  expect((await priya.request.get(at(organization, '/members'))).status()).toBe(200)
}

const asHeaders = (token: string) => ({ authorization: `Bearer ${token}` })

interface ApiDocument {
  readonly paths: Readonly<
    Record<
      string,
      Readonly<Record<string, { readonly responses: Readonly<Record<string, unknown>> }>>
    >
  >
}

/** What the description of the API says of one answer of the organisation routes. */
const apiDescribed = async (desk: Desk, label: string) => {
  const ruth = await person(desk, `ruth-${label}`, 'Ruth Adeyemi', { appRole: 'admin' })
  const { paths, ...rest } = await readJson<ApiDocument>(ruth.request, '/api/openapi.json')
  return (method: string, path: string, status: number): string => {
    const [address] = Object.keys(paths).filter(
      (one) => one.replaceAll(/\{[^}]+\}/g, '{}') === `/api/organizations${path}`
    )
    const answer = paths[address ?? '']?.[method]?.responses[String(status)]
    expect(answer, `${method} ${path} describes ${status}`).toBeDefined()
    return resolved(answer, rest)
  }
}

/** -012 */
const expectAnswersDescribed = async (desk: Desk): Promise<void> => {
  const described = await apiDescribed(desk, 'described')
  expect(described('get', '/{}/members', 200)).toContain('"waitingInvitations"')
  expect(described('get', '/{}/invitations', 200)).toContain('"total"')
  expect(described('post', '/active', 200)).toContain('"opens"')
  expect(described('get', '/{}/api-keys', 200)).toContain('"holderName"')
  const conflict = described('post', '/{}/invitations', 409)
  for (const word of ['already-member', 'full']) expect(conflict).toContain(`"${word}"`)
  const wait = described('post', '/{}/invitations', 429)
  for (const word of ['address', 'inviter']) expect(wait).toContain(`"${word}"`)
  expect(described('post', '/{}/leave', 409)).toContain('"last-owner"')
}

/** One answer of the document as text, the schemas it points at written out. */
const resolved = (part: unknown, document: Readonly<Record<string, unknown>>): string => {
  const text = JSON.stringify(part)
  const named = [...text.matchAll(/"\$ref":"#\/([^"]+)"/g)].map(([, pointer]) =>
    (pointer ?? '')
      .split('/')
      .reduce<unknown>((at_, key) => (at_ as Body | undefined)?.[key], document)
  )
  return [text, ...named.map((one) => resolved(one ?? null, document))].join('\n')
}

// ─── The criteria ───────────────────────────────────────────────────────────

const SQLITE = { databaseEngine: 'sqlite', people: [] } as const
const TWO_PEOPLE = { AUTH_PEOPLE_PER_ORGANIZATION: '2' }
const MCP_ON = { MCP_ENABLED: 'true' }

test.describe('US-AUTH-ORGANIZATION-ANSWERS: The organisation routes answer what a page has to say', () => {
  test(
    'API-AUTH-ORGANIZATION-ANSWERS-001: the list of people counts, for an owner, the invitations that wait',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a workshop with three invitations, one past its date
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: its owner, then a member, reads the people
      // THEN: the owner reads that two wait, and the member is told of none
      await expectWaitingCounted({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-002: the list of invitations answers a page at a time with the true total',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: three invitations that wait and one past its date
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: the owner reads two, then the rest
      // THEN: those running out first come first, and each answer says three
      await expectInvitationsByPage({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-003: working in another organisation from a named page answers the page to open',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person who owns one workshop and is a member of another
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: she changes from a list, from the page of a record and from a page for owners
      // THEN: the first is opened again, the others lead where a sign-in lands
      await expectNextPageSaid({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-004: sent without a page the answer carries no member for a page, and another site is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person of two workshops
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: a program changes for her without a page, then with the address of another site
      // THEN: the first answer has no member more, and the second changes nothing
      await expectProgramAnsweredAsToday({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-005: an invitation refused says already-member or full, address or inviter',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a workshop as full as the operator allows
      const scene = await startTenantApp(larkfield(), { ...SQLITE, env: TWO_PEOPLE })

      // WHEN: its owner invites somebody who belongs already, then one person too many
      // THEN: each refusal says which it is
      await expectConflictsToldApart({ scene, executeQuery })

      // GIVEN: no such number, and a window of ten minutes. A restart keeps the
      // environment of the first boot: the number is lifted by a blank value.
      await scene.restart({ env: { ...SLOW, AUTH_PEOPLE_PER_ORGANIZATION: '' } })

      // WHEN: one address, then many, are invited until the engine asks to wait
      // THEN: each says which it is and for how many seconds
      await expectWaitsToldApart({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-006: the acts refused to an only owner say last-owner, and her account names each organisation',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person who owns two workshops alone and a third with somebody
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: she leaves, steps down, removes herself, then deletes her account by each way
      // THEN: every refusal says last-owner, and the last two name the two workshops
      await expectLastOwnerSaid({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-007: asking for hers, a member reads her keys of this organisation and nobody else’s',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a member with a key in each of two workshops, and an owner with one
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: the member asks for hers, for every one, and for hers where she does not belong
      // THEN: she reads the one that works here, and gets 404 for the two others
      await expectHerOwnKeysRead({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-008: the owner’s list names the holder of each key, or nothing without a name',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: two members with a key each, one whose account has no name
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: the owner reads the keys
      // THEN: one holder is named, and the other is not
      await expectHolderNamed({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-009: a write refused because she changed organisation names both by id and name',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a page drawn in one workshop, whose reader works in another since
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: the page files a record
      // THEN: the refusal names both, and only the one she works in once the other is closed
      await expectBothNamed({ scene, executeQuery })

      // AND: nor the one she no longer belongs to
      await expectLeftNotNamed({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-010: that refusal never names an organisation she does not belong to',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person of one workshop, and the word a page of another carries
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: she files a record as if from a page of that other one
      // THEN: the refusal names hers alone
      await expectStrangerNeverNamed({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-011: an API key and a connected app get none of these counts or names on any of these routes',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery, oauthClient }) => {
      // GIVEN: an owner's key and a program she connected
      const scene = await startTenantApp(larkfield(), { ...SQLITE, env: MCP_ON })

      // WHEN: each calls the routes
      // THEN: each is refused as before, with none of the words added
      await expectProgramsToldNothingMore(
        { scene, executeQuery },
        async (owner, organization) =>
          (await connectClient(oauthClient, owner, organization)).accessToken
      )
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-012: the description of the API lists every member and every word added',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the app, and somebody who may read the description of its API
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: she reads it
      // THEN: each answer lists what this story adds to it
      await expectAnswersDescribed({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-013: an invitation says whether its message left',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an owner, in an app that sends its email, then one whose mail server refuses
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: she invites an address in each
      // THEN: both are made and wait, the first mailed and the second not
      await expectMailedSaid({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-014: an address of a domain the app does not accept is refused with the word domain',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an app that accepts the addresses of one domain
      const scene = await startTenantApp(larkfield({ accepts: ['test.local'] }), SQLITE)

      // WHEN: an owner invites an address of another, then something that is no address
      // THEN: both are refused with 400, the first alone with a word
      await expectDomainToldApart({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-ORGANIZATION-ANSWERS-015: only who belonged to a closed organisation is told that it closed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a workshop that closed, and one a person was removed from
      const scene = await startTenantApp(larkfield(), SQLITE)

      // WHEN: she chooses each, and somebody else chooses the closed one
      // THEN: she reads closed for the first; every other answer is the one of a workshop that does not exist
      await expectClosedToldApart({ scene, executeQuery })
    }
  )
})

eachDialect('Regression', (dialect) => {
  test(
    'API-AUTH-ORGANIZATION-ANSWERS-REGRESSION: a page is told enough to say what happened',
    { tag: ['@regression', '@domain:auth'] },
    async ({ startTenantApp, executeQuery, oauthClient }) => {
      test.setTimeout(300_000)
      const scene = await startTenantApp(larkfield(), {
        databaseEngine: dialect,
        people: [],
        env: MCP_ON,
      })
      const desk = { scene, executeQuery }

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-001: how many wait', async () => {
        await expectWaitingCounted(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-002: a page at a time', async () => {
        await expectInvitationsByPage(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-003: the page to open', async () => {
        await expectNextPageSaid(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-004: a program', async () => {
        await expectProgramAnsweredAsToday(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-006: the last owner', async () => {
        await expectLastOwnerSaid(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-007: her own keys', async () => {
        await expectHerOwnKeysRead(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-008: the holder', async () => {
        await expectHolderNamed(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-009: both named', async () => {
        await expectBothNamed(desk)
        await expectLeftNotNamed(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-010: never one she does not know', async () => {
        await expectStrangerNeverNamed(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-011: programs', async () => {
        await expectProgramsToldNothingMore(
          desk,
          async (owner, organization) =>
            (await connectClient(oauthClient, owner, organization)).accessToken
        )
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-012: the description', async () => {
        await expectAnswersDescribed(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-015: closed, or removed from', async () => {
        await expectClosedToldApart(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-013: whether its message left', async () => {
        await expectMailedSaid(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-005: two refusals of one status', async () => {
        await scene.restart({ env: TWO_PEOPLE })
        await expectConflictsToldApart(desk)
        await scene.restart({ env: SLOW })
        await expectWaitsToldApart(desk)
      })

      await test.step('API-AUTH-ORGANIZATION-ANSWERS-014: a domain not accepted', async () => {
        await scene.restart({ app: larkfield({ accepts: ['test.local'] }) })
        await expectDomainToldApart(desk)
      })
    }
  )
})
