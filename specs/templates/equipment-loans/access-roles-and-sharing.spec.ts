/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync } from 'node:crypto'
import { request } from '@playwright/test'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import {
  ANA,
  BACK_BY,
  JO,
  MARCO,
  SOL,
  apiAs,
  linkedId,
  listRecords,
  loanOf,
  REQUESTED,
  recordBy,
  useSeededTemplate,
} from './fieldnote'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: access, roles and sharing (area ACC)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-008)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, ACC-01 to ACC-09
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 *
 * The app boots with PARTNER_SAML_CERT set: a single sign-on provider whose
 * certificate is unset is off and draws no button, so the partner productions'
 * button is drawn only once the operator sets it.
 */

const PARTNER_IDP_KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PARTNER_SAML_CERT = selfSignedCertificatePem(
  PARTNER_IDP_KEYS.privateKey,
  PARTNER_IDP_KEYS.publicKey,
  'idp.harbourfilms.example'
)

/**
 * One signed-in API context per account, kept for the whole file and handed to every criterion.
 * A run of the regression would otherwise sign the same people in some twenty times, past the
 * server's sign-in rate limit, and be answered 429. Signing each account in once keeps every
 * assertion as it is.
 */
const sessions = new Map<string, APIRequestContext>()

async function sessionOf(url: string, email: string): Promise<APIRequestContext> {
  const key = `${url} ${email}`
  const kept = sessions.get(key)
  if (kept !== undefined) return kept
  const api = await apiAs(url, email)
  sessions.set(key, api)
  return api
}

/** Put the kept session of `email` in the page's cookie jar, in place of whoever was signed in. */
async function signInAs(page: Page, url: string, email: string): Promise<void> {
  const api = await sessionOf(url, email)
  await page.context().clearCookies()
  await page.context().addCookies((await api.storageState()).cookies)
}

/** The id of the account holding `email`, as the admin reads it. */
async function accountId(page: Page, url: string, email: string): Promise<string> {
  const body = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { id: string; email: string }[]
  }
  const user = body.users.find((u) => u.email === email)
  if (user === undefined) throw new Error(`no account for ${email}`)
  return user.id
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-055 — ACC-01 */
async function expectMemberRequestsAdminApproves(page: Page, url: string): Promise<void> {
  const ana = await sessionOf(url, ANA)
  const loan = await loanOf(ana, url, REQUESTED, 'Requested')
  // A member edits a request but cannot approve it
  expect(
    (
      await ana.patch(`/api/tables/loans/records/${loan.id}`, {
        data: { fields: { note: 'Car commercial, exterior shots, day two' } },
      })
    ).status()
  ).toBe(200)
  expect(
    (
      await ana.patch(`/api/tables/loans/records/${loan.id}`, {
        data: { fields: { status: 'Out' } },
      })
    ).status()
  ).toBe(404)
  // The admin can
  expect(
    (
      await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
        data: { fields: { status: 'Declined' } },
      })
    ).status()
  ).toBe(200)
  await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
    data: { fields: { status: 'Requested', note: loan.fields['note'] } },
  })
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-056 — ACC-02 */
async function expectRightsPerTable(page: Page, url: string): Promise<void> {
  const ana = await sessionOf(url, ANA)
  try {
    // On the loans Ana creates; on the equipment and the crew she only reads
    const item = await recordBy(ana, url, 'equipment', ['asset_tag', 'FN-AUD-002'])
    const crew = await recordBy(ana, url, 'crew', ['name', 'Ana Ruiz'])
    const created = await ana.post('/api/tables/loans/records', {
      data: {
        fields: {
          equipment: item.id,
          crew_member: crew.id,
          due_back: BACK_BY,
          note: 'ACC-02 loan',
        },
      },
    })
    expect(created.status()).toBeLessThan(300)
    expect(
      (
        await ana.patch(`/api/tables/equipment/records/${item.id}`, {
          data: { fields: { condition: 'Worn' } },
        })
      ).status()
    ).toBe(404)
    expect(
      (
        await ana.post('/api/tables/crew/records', {
          data: { fields: { name: 'Sol Haddad', email: 'sol@fieldnote.example' } },
        })
      ).status()
    ).toBe(404)
    expect(await listRecords(ana, url, 'equipment')).toHaveLength(6)
  } finally {
    for (const row of (await listRecords(page.request, url, 'loans')).filter(
      (r) => r.fields['note'] === 'ACC-02 loan'
    )) {
      await page.request.delete(`${url}/api/tables/loans/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-057 — ACC-03 */
async function expectMyLoansView(url: string): Promise<void> {
  // The My loans view gives each reader the loans they asked for
  const ana = await sessionOf(url, ANA)
  const session = (await (await ana.get('/api/auth/get-session')).json()) as {
    user: { id: string }
  }
  const mine = await listRecords(ana, url, 'loans', '&view=mine')
  expect(mine).toHaveLength(1)
  expect(mine.every((r) => linkedId(r.fields['requested_by']) === session.user.id)).toBe(true)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-058 — ACC-04 */
async function expectCameraTeamGroup(page: Page, url: string): Promise<void> {
  // The template declares the Camera team, a group the console lists under its label
  const groups = (await (await page.request.get(`${url}/api/admin/groups`)).json()) as {
    groups?: readonly { name: string; label?: string }[]
    items?: readonly { name: string; label?: string }[]
  }
  const team = (groups.groups ?? groups.items ?? []).find((g) => g.name === 'camera-team')
  expect(team?.label).toBe('Camera team')
  // Marco puts Sol in it; Sol then logs the cinema camera's condition, which Ana may not
  const sol = await accountId(page, url, SOL)
  const camera = await recordBy(page.request, url, 'equipment', ['asset_tag', 'FN-CAM-021'])
  const solApi = await sessionOf(url, SOL)
  const ana = await sessionOf(url, ANA)
  try {
    const joined = await page.request.put(`${url}/api/admin/users/${sol}/groups`, {
      data: { groups: ['camera-team'] },
    })
    expect(joined.status()).toBe(200)
    const change = { data: { fields: { condition: 'Good' } } }
    expect((await ana.patch(`/api/tables/equipment/records/${camera.id}`, change)).status()).toBe(
      404
    )
    expect(
      (await solApi.patch(`/api/tables/equipment/records/${camera.id}`, change)).status()
    ).toBe(200)
  } finally {
    await page.request.patch(`${url}/api/tables/equipment/records/${camera.id}`, {
      data: { fields: { condition: camera.fields['condition'] } },
    })
    await page.request.put(`${url}/api/admin/users/${sol}/groups`, { data: { groups: [] } })
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-059 — ACC-06 */
async function expectTeamOnTheAccount(page: Page, url: string): Promise<void> {
  // The crew record linked to Ana's account keeps what the studio knows about her
  const ana = await sessionOf(url, ANA)
  const session = (await (await ana.get('/api/auth/get-session')).json()) as {
    user: { id: string }
  }
  const hers = (await listRecords(ana, url, 'crew')).filter(
    (r) => linkedId(r.fields['account']) === session.user.id
  )
  expect(hers).toHaveLength(1)
  expect(hers[0]?.fields['team']).toBe('Documentary')
  // And My loans shows her, signed in, the team on her record
  await signInAs(page, url, ANA)
  await page.goto(`${url}/my-loans`)
  await expect(page.getByRole('region', { name: 'Ana Ruiz' })).toContainText('Documentary')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-060 — ACC-08 */
async function expectClientAccount(page: Page, url: string): Promise<void> {
  // The producer at Harbour Films has an account of her own, with the client role
  const users = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { email: string; role: string }[]
  }
  expect(users.users.find((u) => u.email === JO)?.role).toBe('client')
  // Signed in, she lands on her own hires, which name what Harbour Films has out
  await signInAs(page, url, JO)
  const landed = await page.goto(`${url}/`)
  expect(landed?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'My hires' })).toBeVisible()
  await expect(page.locator('main')).toContainText('Mirrorless camera body B')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-061 — ACC-09 */
async function expectPartnerSignIn(page: Page, url: string): Promise<void> {
  // The app publishes the metadata of its `partners` provider, and the sign-in page offers it
  const metadata = await page.request.get(
    `${url}/api/auth/sso/saml2/sp/metadata?providerId=partners`
  )
  expect(metadata.status()).toBe(200)
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await expect(
    page.getByRole('button', { name: "Sign in with your production's account" })
  ).toBeVisible()
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-089 — ACC-01 */
async function expectEachRoleLandsOnItsPage(page: Page, url: string): Promise<void> {
  // Each of the three roles lands on a page it can read after signing in
  for (const [email, heading] of [
    [MARCO, 'Overview'],
    [ANA, 'Overview'],
    [JO, 'My hires'],
  ] as const) {
    await page.context().clearCookies()
    await signInAs(page, url, email)
    const landed = await page.goto(`${url}/`)
    expect(landed?.status(), email).toBe(200)
    await expect(page.getByRole('heading', { level: 1, name: heading }), email).toBeVisible()
  }
  // The client's role keeps the crew's pages from her
  const response = await page.goto(`${url}/overview`)
  expect(response?.status()).toBe(404)
}

/** Fields of a record a client must never be handed. */
const keptFrom = (
  rows: readonly { fields: Readonly<Record<string, unknown>> }[],
  hidden: readonly string[]
): readonly string[] => hidden.filter((field) => rows.some((row) => field in row.fields))

/** A client of the studio, signed up on the spot: a second outside production. */
async function secondClient(url: string): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: url })
  const signedUp = await api.post('/api/auth/sign-up/email', {
    data: {
      email: `producer-${Date.now()}@northlight.example`,
      password: 'Northlight-Password-1',
      name: 'Nadia Brandt',
    },
  })
  expect(signedUp.ok()).toBe(true)
  return api
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-090 — ACC-03 */
async function expectClientReadsHerHiresOnly(url: string): Promise<void> {
  // A row rule gives a client the loans she asked for and nothing else
  const jo = await sessionOf(url, JO)
  const ana = await sessionOf(url, ANA)
  const marco = await sessionOf(url, MARCO)
  const other = await secondClient(url)
  const note = 'Harbour Films, a second camera for the pier'
  try {
    const session = (await (await jo.get('/api/auth/get-session')).json()) as {
      user: { id: string }
    }
    const hers = await listRecords(jo, url, 'loans')
    expect(hers).toHaveLength(1)
    expect(hers.every((r) => linkedId(r.fields['requested_by']) === session.user.id)).toBe(true)
    // What the cage keeps about a loan stays with the team
    expect(keptFrom(hers, ['crew_member', 'crew_email', 'return_rating', 'reminded'])).toEqual([])
    // The crew still read every loan, and one of Ana's is not there for Jo at all
    expect((await listRecords(ana, url, 'loans')).length).toBeGreaterThan(hers.length)
    const anas = await loanOf(ana, url, '24–70 mm zoom lens')
    expect((await jo.get(`/api/tables/loans/records/${anas.id}`)).status()).toBe(404)

    // She asks for a hire of an item the studio hires out, and only asks
    const forHire = (await listRecords(jo, url, 'equipment')).find(
      (r) => r.fields['name'] === 'Mirrorless camera body B'
    )
    expect(forHire).toBeDefined()
    const asked = await jo.post('/api/tables/loans/records', {
      data: { fields: { equipment: forHire?.id, due_back: BACK_BY, note, insured: true } },
    })
    expect(asked.status()).toBeLessThan(300)
    const mine = (await listRecords(jo, url, 'loans')).find((r) => r.fields['note'] === note)
    expect(mine?.fields['status']).toBe('Requested')
    // She cannot approve it, price it, hand it to someone else, change it or delete it
    for (const fields of [
      { status: 'Out' },
      { hire_fee: 1 },
      { requested_by: null },
      { note: 'Changed after asking' },
    ]) {
      expect(
        (await jo.patch(`/api/tables/loans/records/${mine?.id}`, { data: { fields } })).status(),
        JSON.stringify(fields)
      ).toBeGreaterThanOrEqual(400)
    }
    expect((await jo.delete(`/api/tables/loans/records/${mine?.id}`)).status()).toBe(404)

    // An item the studio does not hire out cannot be asked for, and nothing is stored
    const cinema = await recordBy(marco, url, 'equipment', ['asset_tag', 'FN-CAM-021'])
    const refused = await jo.post('/api/tables/loans/records', {
      data: { fields: { equipment: cinema.id, due_back: BACK_BY, note: `${note}, refused` } },
    })
    expect(refused.status()).toBeGreaterThanOrEqual(400)
    expect(
      (await listRecords(marco, url, 'loans')).some((r) => r.fields['note'] === `${note}, refused`)
    ).toBe(false)

    // Another production's hire is not there for Jo at all
    const theirs = await other.post('/api/tables/loans/records', {
      data: { fields: { equipment: forHire?.id, due_back: BACK_BY, note: `${note}, Northlight` } },
    })
    expect(theirs.status()).toBeLessThan(300)
    const theirHire = (await listRecords(marco, url, 'loans')).find(
      (r) => r.fields['note'] === `${note}, Northlight`
    )
    expect(theirHire).toBeDefined()
    expect((await jo.get(`/api/tables/loans/records/${theirHire?.id}`)).status()).toBe(404)
  } finally {
    for (const row of (await listRecords(marco, url, 'loans')).filter((r) =>
      String(r.fields['note'] ?? '').startsWith(note)
    )) {
      await marco.delete(`/api/tables/loans/records/${row.id}`)
    }
    await other.dispose()
  }
}

/** The equipment fields the cage keeps for itself, never handed to a client. */
const CAGE_FIELDS = [
  'asset_tag',
  'location',
  'purchase_price',
  'purchased_on',
  'photo',
  'notes',
  'care_notes',
  'accessories',
  'weight_kg',
  'battery_health',
  'charge_time',
  'updated_at',
  'due_back',
] as const

/**
 * What a client reads of an item: the catalogue's fields, plus what its availability is worked
 * out from. `availability` is a formula over `condition` and `out_count`, and a formula is left
 * out for a reader who may not read a field it reads, so she reads those two as well. `loans`
 * lists only her own loans, under the loans row rule.
 */
const CLIENT_ITEM_FIELDS = new Set([
  'name',
  'category',
  'day_rate',
  'listing_blurb',
  'availability',
  'for_hire',
  'condition',
  'out_count',
  'loans',
])

/** The three items the studio hires out. */
const HIRE_ITEMS = ['Field recorder', 'LED panel kit', 'Mirrorless camera body B']

/** APP-TEMPLATE-EQUIPMENT-LOANS-091 — ACC-02 */
async function expectClientReadsTheHireCatalogueOnly(url: string): Promise<void> {
  const jo = await sessionOf(url, JO)
  const marco = await sessionOf(url, MARCO)
  // A client reads the three items for hire, with what the catalogue shows and nothing more
  const items = await listRecords(jo, url, 'equipment')
  expect(items.map((r) => String(r.fields['name'])).sort()).toEqual([...HIRE_ITEMS].sort())
  expect(keptFrom(items, CAGE_FIELDS)).toEqual([])
  const extra = items.flatMap((r) =>
    Object.keys(r.fields).filter((field) => !CLIENT_ITEM_FIELDS.has(field))
  )
  expect([...new Set(extra)]).toEqual([])
  for (const field of ['name', 'category', 'day_rate', 'availability']) {
    expect(
      items.every((r) => field in r.fields),
      field
    ).toBe(true)
  }
  // An item the studio keeps for its crew is not there for her, even by its id
  const cinema = await recordBy(marco, url, 'equipment', ['asset_tag', 'FN-CAM-021'])
  expect((await jo.get(`/api/tables/equipment/records/${cinema.id}`)).status()).toBe(404)
  // She changes no item, adds none and deletes none
  const recorder = items.find((r) => r.fields['name'] === 'Field recorder')
  expect(recorder).toBeDefined()
  expect(
    (
      await jo.patch(`/api/tables/equipment/records/${recorder?.id}`, {
        data: { fields: { day_rate: 1 } },
      })
    ).status()
  ).toBe(404)
  expect((await jo.delete(`/api/tables/equipment/records/${recorder?.id}`)).status()).toBe(404)
  expect(
    (
      await jo.post('/api/tables/equipment/records', {
        data: {
          fields: {
            asset_tag: 'FN-AUD-099',
            name: 'Spare',
            category: 'Audio',
            condition: 'Good',
          },
        },
      })
    ).status()
  ).toBe(404)
  expect(await listRecords(marco, url, 'equipment')).toHaveLength(6)
  expect(
    (await listRecords(marco, url, 'equipment')).find((r) => r.fields['name'] === 'Field recorder')
      ?.fields['day_rate']
  ).toBe(recorder?.fields['day_rate'])
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-092 — ACC-02 */
async function expectClientReachesNoCrewNorLocation(url: string): Promise<void> {
  const jo = await sessionOf(url, JO)
  const marco = await sessionOf(url, MARCO)
  for (const table of ['crew', 'locations'] as const) {
    // The team's own tables answer a client as tables that do not exist
    expect((await jo.get(`/api/tables/${table}/records`)).status(), table).toBe(404)
    const first = (await listRecords(marco, url, table))[0]
    expect(first, table).toBeDefined()
    expect((await jo.get(`/api/tables/${table}/records/${first?.id}`)).status(), table).toBe(404)
    expect(
      (
        await jo.patch(`/api/tables/${table}/records/${first?.id}`, {
          data: { fields: { name: 'Renamed by a client' } },
        })
      ).status(),
      table
    ).toBe(404)
    expect(
      (
        await jo.post(`/api/tables/${table}/records`, {
          data: { fields: { name: 'Added by a client' } },
        })
      ).status(),
      table
    ).toBe(404)
    expect((await jo.delete(`/api/tables/${table}/records/${first?.id}`)).status(), table).toBe(404)
  }
  expect(await listRecords(marco, url, 'crew')).toHaveLength(4)
  expect(await listRecords(marco, url, 'locations')).toHaveLength(3)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-093 — ACC-02 */
async function expectAssistantForTheTeamOnly(url: string): Promise<void> {
  const jo = await sessionOf(url, JO)
  const ana = await sessionOf(url, ANA)
  // A member is offered the kit assistant
  expect(JSON.stringify(await (await ana.get('/api/agents')).json())).toContain('kit-assistant')
  // A client is not: it is answered as an agent that does not exist
  const listed = await jo.get('/api/agents')
  if (listed.ok()) {
    expect(JSON.stringify(await listed.json())).not.toContain('kit-assistant')
  } else {
    expect(listed.status()).toBe(404)
  }
  expect((await jo.get('/api/agents/kit-assistant')).status()).toBe(404)
  expect(
    (
      await jo.post('/api/agents/kit-assistant/chat', {
        data: { message: 'What cameras are out?' },
      })
    ).status()
  ).toBe(404)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-082 — ACC-07 */
async function expectAdminsHeldUntilEnrolled(page: Page, url: string): Promise<void> {
  // Marco, an admin with no second factor yet, signs in
  await signInAs(page, url, MARCO)
  // The API answers her as it answers anyone it does not know
  expect((await page.request.get(`${url}/api/tables/loans/records`)).status()).toBe(404)
  // And every page sends her to the security page to enrol
  await page.goto(`${url}/`)
  await expect(page).toHaveURL(/\/security$/)
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-008: Access, roles and sharing', () => {
  const app = useSeededTemplate({ PARTNER_SAML_CERT })

  test.beforeEach(async ({ page }) => {
    await signInAs(page, app.url(), MARCO)
  })

  test.afterAll(async () => {
    for (const api of sessions.values()) await api.dispose()
    sessions.clear()
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-055: ACC-01 · two roles: a member edits her request but cannot approve it, the admin can',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ana, a member, Marco, the admin, and the camera request
      // WHEN: Ana edits its note and tries to approve it, then Marco declines it
      // THEN: the note goes through, the approval answers 404, Marco's decision goes through
      await expectMemberRequestsAdminApproves(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-056: ACC-02 · each table sets its own rights: a member asks for a loan but cannot change the kit or add a crew member',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ana, a member
      // WHEN: she records a loan, then tries to change an item and add a crew member
      // THEN: the loan is made, the other two answer 404
      await expectRightsPerTable(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-057: ACC-03 · the My loans view gives each reader the loans they asked for, and no other',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Ana, who asked for one of the six loans
      // WHEN: she reads the loans through the My loans view
      // THEN: her loan alone, asked for by her
      await expectMyLoansView(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-058: ACC-04 · the Camera team group lets the crew in it log the condition of the kit: Sol, once Marco puts him in it, changes the cinema camera condition and Ana, outside it, is answered 404',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template's camera-team group, Sol and Ana, two members
      // WHEN: Marco lists the groups and puts Sol in the Camera team, then both change the cinema camera's condition
      // THEN: the group reads Camera team, Ana gets a 404 and Sol's change goes through
      await expectCameraTeamGroup(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-059: ACC-06 · the crew record linked to each account keeps the person team, and My loans shows Ana her own: Documentary',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ana, whose account is linked to one crew record
      // WHEN: she reads the crew, then opens My loans
      // THEN: one record is hers, of the Documentary team, and My loans names her team
      await expectTeamOnTheAccount(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-060: ACC-08 · the producer at Harbour Films has a client account of her own, and signed in she lands on My hires listing what her production has hired',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded client account of Jo Whitfield, Harbour Films
      // WHEN: Marco lists the accounts, then Jo signs in and opens the app
      // THEN: her role is client, and My hires lists the mirrorless camera body B
      await expectClientAccount(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-061: ACC-09 · with PARTNER_SAML_CERT set, outside productions sign in through their own identity provider: the partners metadata answers and the sign-in page offers Sign in with your production account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the app started with the partner productions' signing certificate in PARTNER_SAML_CERT
      // WHEN: the partners provider's metadata is fetched and a visitor opens the sign-in page
      // THEN: the metadata answers 200 and the page offers the production account button
      await expectPartnerSignIn(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-EQUIPMENT-LOANS-082: ACC-07 · the template requires every admin to enrol a second factor: until she does, the API answers her 404 and every page sends her to /security',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth.twoFactor.required names the admin role and a /security page
      // WHEN: Marco, an admin with no second factor, signs in
      // THEN: the records answer 404, and the home page sends her to /security
      await expectAdminsHeldUntilEnrolled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-089: ACC-01 · three roles: the admin and a member land on the Overview, the Harbour Films client on My hires, and the client is answered 404 on the Overview',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco (admin), Ana (member) and Jo (client)
      // WHEN: each signs in and opens the app, then Jo opens /overview
      // THEN: each lands on a page with its heading, and Jo's /overview is a 404
      await expectEachRoleLandsOnItsPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-090: ACC-03 · a row rule gives a client only the loans she asked for, without the crew fields: Jo reads her hire, asks for a hire of an item for hire but cannot approve, price, change or delete it, cannot ask for an item kept for the crew, and is answered 404 on Ana loans and on another production hire',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Jo, a client with a hire; Ana, a member; a second production signed up
      // WHEN: Jo lists the loans, asks for a hire and tries to change it, asks for a crew item, and reads others' loans by id
      // THEN: her hire without the crew fields; her request is Requested and hers alone to read; every change, the crew item and both reads are refused
      await expectClientReadsHerHiresOnly(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-091: ACC-02 · a client reads only the three items the studio hires out, with the catalogue fields and what their availability is worked out from, none the cage keeps, and changes, adds or deletes none',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Jo, a client, and the six items of the kit
      // WHEN: she lists the equipment, reads the cinema camera by its id, and tries to change, add and delete an item
      // THEN: the three items for hire with the catalogue fields, condition and the loan count only; 404 on the cinema camera and on every write; the kit unchanged
      await expectClientReadsTheHireCatalogueOnly(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-092: ACC-02 · a client reaches no crew and no location: the two tables answer her 404 on a list, a read by id and every write',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Jo, a client, and the crew and locations the team keeps
      // WHEN: she lists them, reads one by its id, and tries to change, add and delete one
      // THEN: every answer is a 404, and the four crew and three locations are as they were
      await expectClientReachesNoCrewNorLocation(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-093: ACC-02 · the kit assistant is for the team: a member is offered it, and a client is answered as if it did not exist',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the kit assistant, open to the admin and the members
      // WHEN: Ana lists the agents, and Jo lists them, opens the assistant and writes to it
      // THEN: Ana's list names kit-assistant; Jo's does not, and the assistant and its chat answer her 404
      await expectAssistantForTheTeamOnly(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-ACC-REGRESSION: the roles, the rights per table and the visibility rule the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-058: the Camera team group lets the crew in it log the condition of the kit: Sol, once Marco puts him in it, changes the cinema camera condition and Ana, outside it, is answered 404', async () => {
        await expectCameraTeamGroup(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-090: a row rule gives a client only the loans she asked for, without the crew fields: Jo reads her hire, asks for a hire of an item for hire but cannot approve, price, change or delete it, cannot ask for an item kept for the crew, and is answered 404 on Ana loans and on another production hire', async () => {
        await expectClientReadsHerHiresOnly(url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-055: two roles', async () => {
        await expectMemberRequestsAdminApproves(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-056: rights per table', async () => {
        await expectRightsPerTable(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-057: the My loans view', async () => {
        await expectMyLoansView(url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-091: a client reads only the three items the studio hires out, with the catalogue fields and what their availability is worked out from, none the cage keeps, and changes, adds or deletes none', async () => {
        await expectClientReadsTheHireCatalogueOnly(url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-092: a client reaches no crew and no location: the two tables answer her 404 on a list, a read by id and every write', async () => {
        await expectClientReachesNoCrewNorLocation(url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-093: the kit assistant is for the team: a member is offered it, and a client is answered as if it did not exist', async () => {
        await expectAssistantForTheTeamOnly(url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-EQUIPMENT-LOANS-082

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-060: the producer at Harbour Films has a client account of her own, and signed in she lands on My hires listing what her production has hired', async () => {
        await expectClientAccount(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-059: the crew record linked to each account keeps the person team, and My loans shows Ana her own: Documentary', async () => {
        await expectTeamOnTheAccount(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-061: with PARTNER_SAML_CERT set, outside productions sign in through their own identity provider: the partners metadata answers and the sign-in page offers Sign in with your production account', async () => {
        await expectPartnerSignIn(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-089: three roles: the admin and a member land on the Overview, the Harbour Films client on My hires, and the client is answered 404 on the Overview', async () => {
        await expectEachRoleLandsOnItsPage(page, url)
      })
    }
  )
})
