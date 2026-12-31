/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { insertRow, memberRow } from '@/specs/fixtures/organizations-core'
import { settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import { readJson } from '@/specs/helpers/two-organizations'
import {
  blockOn,
  dialogOn,
  larkfield,
  linesOf,
  openAs,
  person,
  pick,
  recordAsked,
  setRow,
  workshop,
  type Desk,
} from './_larkfield'
import type { ScenePerson, SceneOrganization } from '@/specs/fixtures/organizations'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the `organization-people` block: the people of the organisation
 * its reader works in, whom an owner invites, promotes and removes, and how
 * anybody leaves.
 *
 * Source story: docs/user-stories/as-developer/pages/organizations/people.md
 *   → US-PAGES-ORGANIZATIONS-PEOPLE
 * Decision: DEC-2065 (points 1 to 6, 16, 18, 19)
 * Wire contract: src/domain/models/api/auth/organization-surfaces/organization-blocks.ts
 *
 * What each act does behind the page is proved by
 * `specs/authentication/organization-members.spec.ts` and is not proved again:
 * here a person does it from the page.
 *
 * What a spec presses: a line's `Actions for {name}` button opens a `menu`; a
 * question and a form are a `dialog` or an `alertdialog`; a field offering a
 * list is a `combobox` with `option`s; the two lists are `tab`s.
 *
 * Each criterion casts its own people, so the regression runs most of them on
 * one server. It boots again for the number of people the operator allows
 * (-006), for the waits of an invitation (-007, -008), for an app in French
 * (-024), for one that places no such block (-022) and for one that sends no
 * email and accepts one domain (-026, -027): six boots.
 *
 * Spawned servers: the regression runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

const PEOPLE = 'organization-people'
const LARKFIELD = 'Larkfield Joinery'
const MOORSIDE = 'Moorside Cabinets'
const DAY = 86_400_000
const HOUR = 3_600_000
const MINUTE = 60_000

// ─── What the criteria share ────────────────────────────────────────────────

const peopleOn = (page: Page): Locator => blockOn(page, PEOPLE)

const lineOf = (page: Page, whom: string): Locator =>
  linesOf(peopleOn(page)).filter({ hasText: whom })

/** One act from the menu of a person's line. */
const act = async (page: Page, whom: string, action: string): Promise<void> => {
  await peopleOn(page)
    .getByRole('button', { name: `Actions for ${whom}` })
    .click()
  await page.getByRole('menuitem', { name: action, exact: true }).click()
}

/** Press a button of the question or the form that is open. */
const answer = (page: Page, button: string): Promise<void> =>
  dialogOn(page).getByRole('button', { name: button, exact: true }).click()

/** The tab of the invitations, by the number it shows. */
const invitationsTab = (page: Page, waiting: number): Locator =>
  peopleOn(page).getByRole('tab', { name: `Invitations · ${waiting}` })

/** Fill the form of an invitation and send it. */
const inviteFromPage = async (page: Page, email: string, role?: string): Promise<void> => {
  await peopleOn(page).getByRole('button', { name: 'Invite', exact: true }).click()
  await dialogOn(page).getByLabel('Email address').fill(email)
  if (role !== undefined) await pick(page, 'Role', role)
  await answer(page, 'Send the invitation')
}

interface Joinery {
  readonly priya: ScenePerson
  readonly theo: ScenePerson
  readonly larkfield: SceneOrganization
}

/** Larkfield, owned by Priya, with Theo a member of it. */
const joinery = async (
  desk: Desk,
  label: string,
  theoRole: 'owner' | 'member' = 'member'
): Promise<Joinery> => {
  const priya = await person(desk, `priya-${label}`, 'Priya Nair')
  const theo = await person(desk, `theo-${label}`, 'Theo Marsh')
  const organization = await workshop(desk, LARKFIELD, [
    [priya, 'owner'],
    [theo, theoRole],
  ])
  return { priya, theo, larkfield: organization }
}

/** Who belongs to an organisation in the database, with which role. */
const rolesIn = async (
  { scene }: Desk,
  { id }: SceneOrganization
): Promise<Readonly<Record<string, unknown>>> =>
  Object.fromEntries(
    (await scene.rows('auth.member', { organization_id: id })).map((row) => [
      String(row['user_id']),
      row['role'],
    ])
  )

const invitationsOf = ({ scene }: Desk, { id }: SceneOrganization) =>
  scene.rows('auth.invitation', { organization_id: id })

const invitationsPath = ({ id }: SceneOrganization) => `/api/organizations/${id}/invitations`

/** What the link of a message carries. */
const linkOf = (text: string): { readonly invitation: string; readonly token: string } => {
  const link = /https?:\/\/[^\s)>\]"]+/.exec(text)?.[0]
  expect(link, `the message carries a link: ${text.slice(0, 200)}`).toBeDefined()
  const { searchParams } = new URL(link ?? '')
  return {
    invitation: searchParams.get('invitation') ?? '',
    token: searchParams.get('token') ?? '',
  }
}

/**
 * Whether a link lets the address it was sent to join, with an account made on
 * the spot. Each link is followed from a browser of its own: the one that joins
 * leaves its browser signed in, and somebody else signed in is refused any link.
 */
const joins = async (page: Page, text: string): Promise<boolean> => {
  const { invitation, token } = linkOf(text)
  const browser = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
  try {
    const joined = await browser.post(`/api/organizations/invitations/${invitation}/accept`, {
      data: { token, name: 'Mara Quill', password: 'LarkfieldGuest2026!' },
    })
    return joined.ok()
  } finally {
    await browser.dispose()
  }
}

// ─── The list ───────────────────────────────────────────────────────────────

/** -001 */
const expectPeopleListed = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'list', 'owner')
  const adam = await person(desk, 'adam-list', 'Adam Bell')
  await desk.scene.addMember(organization, adam, 'member')
  const [joined] = await desk.scene.rows('auth.member', {
    organization_id: organization.id,
    user_id: adam.userId,
  })
  await setRow(desk, 'auth.member', String(joined?.['id']), {
    created_at: new Date('2025-03-14T12:00:00Z'),
  })
  const tom = await person(desk, 'tom-list', 'Tom Harrow')
  await workshop(desk, 'Harrow Timber', [[tom, 'owner']])

  await openAs(desk, page, tom, '/people')
  await expect(lineOf(page, 'Tom Harrow')).toBeVisible()

  await openAs(desk, page, priya, '/people')
  for (const column of ['Name', 'Email', 'Role', 'Joined']) {
    await expect(peopleOn(page).getByRole('columnheader', { name: column })).toBeVisible()
  }
  // Owners first, then by name: Adam comes last although his name comes first.
  const lines = linesOf(peopleOn(page))
  await expect(lines).toHaveText([/Priya Nair/, /Theo Marsh/, /Adam Bell/])
  await expect(lineOf(page, 'Priya Nair')).toContainText('(you)')
  await expect(lineOf(page, 'Priya Nair')).toContainText('Owner')
  await expect(lineOf(page, 'Theo Marsh')).not.toContainText('(you)')
  await expect(lineOf(page, 'Adam Bell')).toContainText(adam.email)
  await expect(lineOf(page, 'Adam Bell')).toContainText('Member')
  await expect(lineOf(page, 'Adam Bell').getByRole('cell').nth(3)).toHaveText(/14.*2025/)
  const html = await page.content()
  expect(html).not.toContain('Tom Harrow')
  expect(html).not.toContain(tom.email)
}

/** -002 */
const expectMemberReadsOnly = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'reads')
  await desk.scene.underTest.invite(priya, organization, {
    email: desk.scene.address('waiting-reads'),
    role: 'member',
  })
  const block = peopleOn(page)

  // What an owner is offered, on the same page.
  await openAs(desk, page, priya, '/people')
  await expect(block.getByRole('button', { name: 'Invite', exact: true })).toBeVisible()
  await expect(invitationsTab(page, 1)).toBeVisible()
  await expect(block.getByRole('button', { name: /^Actions for/ })).not.toHaveCount(0)

  await openAs(desk, page, theo, '/people')
  await expect(linesOf(block)).toHaveCount(2)
  await expect(block).toContainText(
    `Everyone who works in ${LARKFIELD}. Its owners manage this list.`
  )
  await expect(block.getByRole('button', { name: 'Leave', exact: true })).toBeVisible()
  await expect(block.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0)
  await expect(block.getByRole('button', { name: /^Actions for/ })).toHaveCount(0)
  await expect(block.getByRole('tab')).toHaveCount(0)
  expect(await page.content()).not.toContain('Invitations')
}

/** -003 */
const expectFiftyAtATime = async (desk: Desk, page: Page): Promise<void> => {
  const { scene, executeQuery } = desk
  const { priya, larkfield: organization } = await joinery(desk, 'crowd')
  for (let n = 1; n <= 60; n += 1) {
    const userId = crypto.randomUUID()
    const name = `Workshop hand ${String(n).padStart(2, '0')}`
    const account = insertRow(scene.dialect, 'auth.user', {
      id: userId,
      name,
      email: `${name.toLowerCase().replaceAll(' ', '.')}.${userId}@larkfield.example`,
      email_verified: true,
      created_at: new Date(),
      updated_at: new Date(),
    })
    const seat = memberRow(scene.dialect, { organization, userId, role: 'member' })
    for (const { sql, params } of [account, seat]) await executeQuery(sql, [...params])
  }
  const asked = recordAsked(page)
  await openAs(desk, page, priya, '/people')

  await expect(linesOf(peopleOn(page))).toHaveCount(50)
  await expect(
    peopleOn(page)
      .getByText(/\b62\b/)
      .first()
  ).toBeVisible()
  await expect(lineOf(page, 'Workshop hand 60')).toHaveCount(0)
  await settleWidgetReads(page)
  expect(asked.api()).toEqual([])

  await peopleOn(page)
    .getByRole('button', { name: /^(Next page|Load more)$/ })
    .click()
  await expect(lineOf(page, 'Workshop hand 60')).toBeVisible()
  // The button went with the last of them: she goes on from the first one added.
  await expect(linesOf(peopleOn(page)).nth(50)).toBeFocused()
  asked.stop()
  expect(asked.documents()).toEqual(['/people'])

  // The same in the question that offers them: she goes on from the choice.
  await openAs(desk, page, priya, '/people')
  await peopleOn(page).getByRole('button', { name: 'Leave', exact: true }).click()
  await dialogOn(page).getByRole('button', { name: 'Load more' }).click()
  await expect(dialogOn(page).getByRole('combobox')).toBeFocused()
}

/** How tall a line is drawn. */
const heightOf = async (line: Locator): Promise<number> =>
  Math.round((await line.boundingBox())?.height ?? 0)

/** -023 */
const expectEachToldApart = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'apart')
  const first = await person(desk, 'sam-one', 'Sam Reed')
  const second = await person(desk, 'sam-two', 'Sam Reed')
  const unnamed = await person(desk, 'no-name', '')
  const long = await person(desk, 'long-address', 'Wilhelmina Featherstonehaugh')
  const longEmail = `${'wilhelmina.featherstonehaugh.of.the.larkfield.workshops'}.${long.userId}@joinery-and-cabinets.example`
  await setRow(desk, 'auth.user', long.userId, { email: longEmail })
  for (const hand of [first, second, unnamed, long]) {
    await desk.scene.addMember(organization, hand, 'member')
  }
  await openAs(desk, page, priya, '/people')

  await expect(lineOf(page, 'Sam Reed')).toHaveCount(2)
  await expect(lineOf(page, first.email)).toHaveCount(1)
  await expect(lineOf(page, second.email)).toHaveCount(1)
  await expect(lineOf(page, longEmail)).toHaveCount(1)
  // With no name on her account, her address stands where a name does.
  await expect(lineOf(page, unnamed.email).getByRole('cell').first()).toContainText(unnamed.email)

  const usual = await heightOf(lineOf(page, 'Theo Marsh'))
  expect(usual).toBeGreaterThan(0)
  expect(await heightOf(lineOf(page, longEmail)), 'the long address keeps one line').toBe(usual)
  expect(await heightOf(lineOf(page, unnamed.email)), 'the unnamed one too').toBe(usual)
}

/** -020 */
const expectNothingDrawn = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo } = await joinery(desk, 'nobody')
  const ruth = await person(desk, 'ruth-nobody', 'Ruth Adeyemi', { appRole: 'admin' })

  // The same page, open to everyone, lists them to one of them.
  await openAs(desk, page, theo, '/desk')
  await expect(lineOf(page, 'Priya Nair')).toBeVisible()

  const expectNobodyNamed = async (reader: string) => {
    await expect(page.getByRole('heading', { name: 'The front desk' }), reader).toBeVisible()
    await expect(peopleOn(page), reader).toHaveCount(0)
    const html = await page.content()
    for (const word of ['Priya Nair', priya.email, 'Theo Marsh', theo.email]) {
      expect(html, `${reader} reads ${word}`).not.toContain(word)
    }
  }
  await openAs(desk, page, undefined, '/desk')
  await expectNobodyNamed('a visitor')

  await openAs(desk, page, ruth, '/desk')
  await expectNobodyNamed('staff working in none')

  await desk.scene.showPageAs(undefined)
  const started = await page.request.post('/api/auth/sign-in/anonymous')
  expect(started.status(), await started.text()).toBe(200)
  await page.goto('/desk')
  await expectNobodyNamed('a guest')
}

// ─── Inviting ───────────────────────────────────────────────────────────────

/** -004 */
const expectInvitedFromThePage = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield: organization } = await joinery(desk, 'invites')
  await scene.underTest.invite(priya, organization, {
    email: scene.address('first-invites'),
    role: 'member',
  })
  const mara = scene.address('mara-invites')
  await openAs(desk, page, priya, '/people')
  await expect(invitationsTab(page, 1)).toBeVisible()
  const asked = recordAsked(page)

  await peopleOn(page).getByRole('button', { name: 'Invite', exact: true }).click()
  await expect(dialogOn(page)).toContainText('Invite somebody')
  await expect(dialogOn(page)).toContainText(`They get an email with a link to join ${LARKFIELD}.`)
  await dialogOn(page).getByLabel('Email address').fill(mara)
  await pick(page, 'Role', 'Owner')
  await answer(page, 'Send the invitation')

  await expect(dialogOn(page)).toHaveCount(0)
  await expect(invitationsTab(page, 2)).toBeVisible()
  expect((await scene.waitForMail(mara)).Text).toContain(LARKFIELD)
  const sent = (await invitationsOf(desk, organization)).find(({ email }) => email === mara)
  expect(sent?.['role']).toBe('owner')
  asked.stop()
  expect(asked.documents()).toEqual([])
}

/** -005 */
const expectAMemberNotInvited = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'already')
  await openAs(desk, page, priya, '/people')

  await inviteFromPage(page, theo.email)

  await expect(dialogOn(page)).toContainText(`This person already belongs to ${LARKFIELD}.`)
  await expect(dialogOn(page).getByLabel('Email address')).toHaveValue(theo.email)
  await expect(dialogOn(page).getByLabel('Email address')).toHaveAttribute('aria-invalid', 'true')
  expect(await invitationsOf(desk, organization)).toHaveLength(0)

  // Corrected in place, it is sent.
  const mara = desk.scene.address('mara-already')
  await dialogOn(page).getByLabel('Email address').fill(mara)
  await answer(page, 'Send the invitation')
  await expect(invitationsTab(page, 1)).toBeVisible()
}

/** -006. The operator allows two people. */
const expectFullSaid = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'full')
  await openAs(desk, page, priya, '/people')

  await inviteFromPage(page, desk.scene.address('third-full'))

  await expect(dialogOn(page)).toContainText(`${LARKFIELD} is full`)
  await expect(dialogOn(page)).toContainText('Remove somebody to make room, then invite again.')
  expect(await invitationsOf(desk, organization)).toHaveLength(0)
}

/** Send invitations from a program until the engine asks to wait. */
const inviteUntilRefused = async (
  owner: ScenePerson,
  organization: SceneOrganization,
  addressOf: (n: number) => string
): Promise<number> => {
  for (let n = 1; n <= 40; n += 1) {
    const { email, role } = { email: addressOf(n), role: 'member' }
    const sent = await owner.request.post(invitationsPath(organization), { data: { email, role } })
    if (sent.status() === 429) return n - 1
    expect(sent.ok(), `invitation ${n}: ${sent.status()} ${await sent.text()}`).toBe(true)
  }
  throw new Error('forty invitations were sent and none was refused')
}

/** The window of the two waits, in seconds: ten minutes. */
const SLOW = { RATE_LIMIT_WINDOW_SECONDS: '600' }

/** -007 */
const expectAddressWaits = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'address')
  const mara = desk.scene.address('mara-address')
  expect(await inviteUntilRefused(priya, organization, () => mara)).toBe(5)
  await openAs(desk, page, priya, '/people')

  await inviteFromPage(page, mara)

  await expect(dialogOn(page)).toContainText(
    'This address has had several emails already. Try again in 10 minutes.'
  )
  await expect(dialogOn(page).getByLabel('Email address')).toHaveValue(mara)
}

/** -008 */
const expectInviterWaits = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'inviter')
  const sent = await inviteUntilRefused(priya, organization, (n) =>
    desk.scene.address(`hand-${n}-inviter`)
  )
  expect(sent).toBe(30)
  await openAs(desk, page, priya, '/people')

  await inviteFromPage(page, desk.scene.address('one-more-inviter'))

  await expect(dialogOn(page)).toContainText('You have sent many invitations')
  await expect(dialogOn(page)).toContainText(
    'Wait 10 minutes before the next one. The ones already sent still work.'
  )
}

/** An app that sends no email. */
const NO_MAIL = { SMTP_HOST: '' }

/** -026. The app has no mail server. */
const expectUnsentSaid = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'unsent')
  const mara = desk.scene.address('mara-unsent')
  const expectSaidUnsent = async () => {
    await expect(
      page.getByText('The invitation is waiting, but its email was not sent')
    ).toBeVisible()
    await expect(
      page.getByText('Ask the person who runs this app to check its email, then press Resend.')
    ).toBeVisible()
    await expect(page.getByText(/^Invitation sent/)).toHaveCount(0)
  }
  await openAs(desk, page, priya, '/people')

  await inviteFromPage(page, mara)

  await expectSaidUnsent()
  await expect(dialogOn(page)).toHaveCount(0)
  await expect(invitationsTab(page, 1)).toBeVisible()
  expect((await invitationsOf(desk, organization)).map(({ email }) => email)).toEqual([mara])

  // Sent again from its line, on a page that says nothing yet.
  await openAs(desk, page, priya, '/people')
  await invitationsTab(page, 1).click()
  await lineOf(page, mara).getByRole('button', { name: 'Resend' }).click()
  await expectSaidUnsent()
  await expect(lineOf(page, mara)).toBeVisible()
}

/** -027. The app accepts the addresses of its own people's domain alone. */
const expectDomainRefused = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'domain')
  const elsewhere = 'lena@moorside-cabinets.example'
  await openAs(desk, page, priya, '/people')

  await inviteFromPage(page, elsewhere)

  await expect(dialogOn(page)).toContainText(
    'This app does not accept addresses at moorside-cabinets.example.'
  )
  const field = dialogOn(page).getByLabel('Email address')
  await expect(field).toHaveValue(elsewhere)
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(dialogOn(page)).not.toContainText('Write a whole email address')
  expect(await invitationsOf(desk, organization)).toHaveLength(0)

  // One of the domain it accepts is sent.
  await field.fill(desk.scene.address('mara-domain'))
  await answer(page, 'Send the invitation')
  await expect(invitationsTab(page, 1)).toBeVisible()
}

/**
 * -028. Refused before the route is reached, as by the number of requests one
 * address may send: the answer names no reason, only how long to wait.
 */
const expectWaitSaidOnce = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await joinery(desk, 'busy')
  const mara = desk.scene.address('mara-busy')
  await openAs(desk, page, priya, '/people')
  await page.route(/\/api\/organizations\/[^/]+\/invitations$/, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 429,
          headers: { 'Retry-After': '30' },
          json: { success: false, message: 'Too many requests', code: 'RATE_LIMITED' },
        })
      : route.continue()
  )

  await inviteFromPage(page, mara)

  await expect(page.getByText(/\b30 ?s/)).toHaveCount(1)
  await expect(
    dialogOn(page).getByRole('button', { name: 'Send the invitation', exact: true })
  ).toBeEnabled()
  // One sentence: not the one of a lost connection beside it.
  await expect(page.getByText('The invitation was not sent')).toHaveCount(0)
  await expect(page.getByText('Check your connection, then try again.')).toHaveCount(0)
  await expect(dialogOn(page).getByLabel('Email address')).toHaveValue(mara)
}

// ─── Invitations waiting ────────────────────────────────────────────────────

/** Invite an address, then make its invitation run out this long from now. */
const invitedUntil = async (
  desk: Desk,
  { priya, larkfield: organization }: Pick<Joinery, 'priya' | 'larkfield'>,
  label: string,
  fromNow: number
): Promise<{ readonly email: string; readonly id: string }> => {
  const email = desk.scene.address(label)
  const id = await desk.scene.underTest.invite(priya, organization, { email, role: 'member' })
  await setRow(desk, 'auth.invitation', id, { expires_at: new Date(Date.now() + fromNow) })
  return { email, id }
}

/** -009 */
const expectReadWhenOpened = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'closed-tab')
  const waiting = await invitedUntil(
    desk,
    { priya, larkfield: organization },
    'waiting-tab',
    2 * DAY
  )
  const asked = recordAsked(page)
  await openAs(desk, page, priya, '/people')
  await expect(invitationsTab(page, 1)).toBeVisible()
  await settleWidgetReads(page)
  expect(asked.api()).toEqual([])
  expect(await page.content()).not.toContain(waiting.email)

  await invitationsTab(page, 1).click()
  await expect(lineOf(page, waiting.email)).toBeVisible()
  asked.stop()
  expect(asked.documents()).toEqual(['/people'])
}

/** -010 */
const expectTimeLeft = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield: organization } = await joinery(desk, 'left')
  const invited = (label: string, fromNow: number) =>
    invitedUntil(desk, { priya, larkfield: organization }, `${label}-left`, fromNow)
  const days = await invited('days', 5 * DAY - 10 * MINUTE)
  const tomorrow = await invited('tomorrow', DAY + 10 * MINUTE)
  const hours = await invited('hours', 5 * HOUR - 2 * MINUTE)
  const past = await invited('past', -HOUR)
  const cancelled = await invited('cancelled', 2 * DAY)
  const ended = await priya.request.delete(`${invitationsPath(organization)}/${cancelled.id}`)
  expect(ended.ok(), await ended.text()).toBe(true)
  const joined = await scene.addPerson('joined-left')
  await scene.underTest.accept(
    joined,
    await scene.underTest.invite(priya, organization, { email: joined.email, role: 'member' })
  )
  await openAs(desk, page, priya, '/people')
  await invitationsTab(page, 3).click()

  await expect(linesOf(peopleOn(page))).toHaveCount(3)
  await expect(lineOf(page, days.email)).toContainText('Member')
  await expect(lineOf(page, days.email)).toContainText('In 5 days')
  await expect(lineOf(page, tomorrow.email)).toContainText('Tomorrow')
  await expect(lineOf(page, hours.email)).toContainText('In 5 hours')
  for (const { email } of [past, cancelled, joined]) {
    await expect(lineOf(page, email)).toHaveCount(0)
  }
}

/** -011 */
const expectSentAgain = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield: organization } = await joinery(desk, 'resend')
  const { email } = await invitedUntil(
    desk,
    { priya, larkfield: organization },
    'mara-resend',
    5 * HOUR
  )
  const earlier = await scene.waitForMail(email)
  await openAs(desk, page, priya, '/people')
  await invitationsTab(page, 1).click()
  await expect(lineOf(page, email)).toContainText('hours')

  await lineOf(page, email).getByRole('button', { name: 'Resend' }).click()

  await expect(page.getByText(`Invitation sent again to ${email}`)).toBeVisible()
  await expect(page.getByText('The link in the earlier email no longer works.')).toBeVisible()
  await expect(lineOf(page, email)).toContainText('In 3 days')
  await expect(linesOf(peopleOn(page))).toHaveCount(1)
  // The line is a new one: she is still on its button, which says whom it is about.
  const again = lineOf(page, email).getByRole('button', { name: 'Resend' })
  await expect(again).toBeFocused()
  await expect(again).toHaveAccessibleDescription(email)
  const later = await scene.waitForMail(email, ({ ID }) => ID !== earlier.ID)
  expect(await joins(page, earlier.Text), 'the earlier link').toBe(false)
  expect(await joins(page, later.Text), 'the new link').toBe(true)
}

/** -012 */
const expectCancelled = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, larkfield: organization } = await joinery(desk, 'cancel')
  const { email } = await invitedUntil(
    desk,
    { priya, larkfield: organization },
    'mara-cancel',
    2 * DAY
  )
  const other = await invitedUntil(
    desk,
    { priya, larkfield: organization },
    'other-cancel',
    2 * DAY
  )
  const message = await scene.waitForMail(email)
  await openAs(desk, page, priya, '/people')
  await invitationsTab(page, 2).click()
  const cancel = lineOf(page, email).getByRole('button', { name: 'Cancel', exact: true })

  await cancel.click()
  await expect(dialogOn(page)).toContainText('Cancel this invitation?')
  await expect(dialogOn(page)).toContainText(
    `The link sent to ${email} stops working. No email is sent about it.`
  )
  await answer(page, 'Keep it')
  await expect(dialogOn(page)).toHaveCount(0)
  await expect(invitationsTab(page, 2)).toBeVisible()
  await expect(lineOf(page, email)).toBeVisible()

  await cancel.click()
  await answer(page, 'Cancel the invitation')
  await expect(lineOf(page, email)).toHaveCount(0)
  await expect(invitationsTab(page, 1)).toBeVisible()
  expect(await joins(page, message.Text), 'the link of the one cancelled').toBe(false)
  expect(
    await joins(page, (await scene.waitForMail(other.email)).Text),
    'the link of the one kept'
  ).toBe(true)
  expect((await scene.waitForMail(email)).ID, 'no message about it').toBe(message.ID)
}

// ─── Roles, removals, leaving ───────────────────────────────────────────────

/** -013 */
const expectMadeAnOwner = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'promote')
  await openAs(desk, page, priya, '/people')
  const asked = recordAsked(page)

  await act(page, 'Theo Marsh', 'Make an owner')
  await expect(dialogOn(page)).toContainText('Make Theo Marsh an owner?')
  await expect(dialogOn(page)).toContainText(
    `They will be able to invite and remove people, end any key, export the data and close ${LARKFIELD}.`
  )
  expect((await rolesIn(desk, organization))[theo.userId], 'before she confirms').toBe('member')
  await answer(page, 'Make Theo an owner')

  await expect(lineOf(page, 'Theo Marsh')).toContainText('Owner')
  expect((await rolesIn(desk, organization))[theo.userId]).toBe('owner')
  asked.stop()
  expect(asked.documents()).toEqual([])
}

/** -014 */
const expectMadeAMember = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'demote', 'owner')
  const asAnOwner = () => theo.request.get(invitationsPath(organization))
  expect((await asAnOwner()).status()).toBe(200)
  await openAs(desk, page, priya, '/people')

  await act(page, 'Theo Marsh', 'Make a member')
  await expect(dialogOn(page)).toContainText('Make Theo Marsh a member?')
  await answer(page, 'Make Theo a member')

  await expect(lineOf(page, 'Theo Marsh')).toContainText('Member')
  expect((await asAnOwner()).status()).toBe(404)
}

/** -015 */
const expectRemoved = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, theo, larkfield: organization } = await joinery(desk, 'remove')
  const otto = await person(desk, 'otto-remove', 'Otto Lind')
  await scene.addMember(organization, otto, 'member')
  const key = await scene.underTest.mintKey(theo, { organization: organization.id })
  const job = await scene.seedRecord('jobs', { title: 'Beech worktop' }, organization)
  const path = `/api/tables/jobs/records/${job}`
  expect((await theo.request.get(path)).status()).toBe(200)
  expect((await key.request.get(path)).status()).toBe(200)
  await openAs(desk, page, priya, '/people')
  await expect(linesOf(peopleOn(page))).toHaveCount(3)

  await act(page, 'Theo Marsh', 'Remove')
  await expect(dialogOn(page)).toContainText('Remove Theo Marsh?')
  await expect(dialogOn(page)).toContainText(
    `They lose access to ${LARKFIELD} at once, and their API keys for it stop working. You can invite them again.`
  )
  await answer(page, 'Remove Theo')

  await expect(linesOf(peopleOn(page))).toHaveCount(2)
  await expect(lineOf(page, 'Theo Marsh')).toHaveCount(0)
  await expect(lineOf(page, 'Otto Lind')).toBeVisible()
  expect((await theo.request.get(path)).ok(), 'his next request').toBe(false)
  expect((await key.request.get(path)).ok(), 'his key').toBe(false)
}

/** -016 */
const expectLeft = async (desk: Desk, page: Page): Promise<void> => {
  const { theo, larkfield: organization } = await joinery(desk, 'leave')
  await workshop(desk, MOORSIDE, [[theo, 'owner']])
  await desk.scene.workIn(theo, organization)
  await openAs(desk, page, theo, '/people')

  await peopleOn(page).getByRole('button', { name: 'Leave', exact: true }).click()
  await expect(dialogOn(page)).toContainText(`Leave ${LARKFIELD}?`)
  await expect(dialogOn(page)).toContainText(
    'You lose access at once, and your API keys for it stop working. An owner has to invite you again to come back.'
  )
  expect((await rolesIn(desk, organization))[theo.userId], 'before he confirms').toBe('member')
  await answer(page, 'Leave')

  await expect(page).toHaveURL(/\/choose-organization(\?|$)/)
  await expect(page.getByRole('heading', { name: 'Pick a workshop' })).toBeVisible()
  expect((await rolesIn(desk, organization))[theo.userId]).toBeUndefined()
  const html = await page.content()
  expect(html).toContain(MOORSIDE)
  expect(html).not.toContain(LARKFIELD)
}

/** The question asked of the only owner, whatever she pressed. */
const expectOnlyOwnerTold = async (page: Page): Promise<void> => {
  await expect(dialogOn(page)).toContainText('You are the only owner')
  await expect(dialogOn(page)).toContainText(
    `An organisation keeps at least one owner. Name another one first, or close ${LARKFIELD}.`
  )
}

/** -017 */
const expectAnotherOwnerNamed = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'last')
  await openAs(desk, page, priya, '/people')
  const leave = peopleOn(page).getByRole('button', { name: 'Leave', exact: true })

  // Whichever way she ceases to be one, she is asked for another first.
  for (const action of ['Make a member', 'Remove']) {
    await act(page, 'Priya Nair', action)
    await expectOnlyOwnerTold(page)
    await answer(page, 'Cancel')
    await expect(dialogOn(page)).toHaveCount(0)
  }
  expect((await rolesIn(desk, organization))[priya.userId]).toBe('owner')

  await leave.click()
  await expectOnlyOwnerTold(page)
  await pick(page, 'New owner', 'Theo Marsh')
  await answer(page, 'Make Theo an owner')
  await expect(lineOf(page, 'Theo Marsh')).toContainText('Owner')
  expect(await rolesIn(desk, organization)).toEqual({
    [priya.userId]: 'owner',
    [theo.userId]: 'owner',
  })

  await leave.click()
  await expect(dialogOn(page)).toContainText(`Leave ${LARKFIELD}?`)
  await answer(page, 'Leave')
  await expect(page).toHaveURL(/\/(choose|open)-organization(\?|$)/)
  expect(await rolesIn(desk, organization)).toEqual({ [theo.userId]: 'owner' })
}

/** -018 */
const expectNobodyToName = async (desk: Desk, page: Page): Promise<void> => {
  const priya = await person(desk, 'priya-alone', 'Priya Nair')
  const organization = await workshop(desk, LARKFIELD, [[priya, 'owner']])
  await openAs(desk, page, priya, '/people')

  await peopleOn(page).getByRole('button', { name: 'Leave', exact: true }).click()

  await expectOnlyOwnerTold(page)
  await expect(dialogOn(page).getByRole('combobox')).toHaveCount(0)
  await expect(dialogOn(page).getByRole('button', { name: /an owner$/ })).toHaveCount(0)
  expect((await rolesIn(desk, organization))[priya.userId]).toBe('owner')
}

/** -019 */
const expectAMemberNow = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'demoted', 'owner')
  const otto = await person(desk, 'otto-demoted', 'Otto Lind')
  await desk.scene.addMember(organization, otto, 'member')
  await openAs(desk, page, priya, '/people')
  await act(page, 'Otto Lind', 'Make an owner')
  await expect(dialogOn(page)).toBeVisible()
  const { members } = await readJson<{
    readonly members: readonly { readonly id: string; readonly userId: string }[]
  }>(theo.request, `/api/organizations/${organization.id}/members`)
  const hers = members.find(({ userId }) => userId === priya.userId)
  const demoted = await theo.request.patch(
    `/api/organizations/${organization.id}/members/${hers?.id}`,
    { data: { role: 'member' } }
  )
  expect(demoted.status(), await demoted.text()).toBe(200)

  await answer(page, 'Make Otto an owner')

  await expect(peopleOn(page)).toContainText('Its owners manage this list.')
  await expect(peopleOn(page).getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0)
  await expect(peopleOn(page).getByRole('button', { name: /^Actions for/ })).toHaveCount(0)
  expect(await rolesIn(desk, organization)).toEqual({
    [priya.userId]: 'member',
    [theo.userId]: 'owner',
    [otto.userId]: 'member',
  })
}

// ─── The deletion of an account ─────────────────────────────────────────────

/** When an account is to be erased, `null` while nothing is scheduled. Scheduling ends its sessions, so its owner cannot be asked. */
const erasureOf = async ({ scene }: Desk, { userId }: ScenePerson): Promise<unknown> => {
  const [account] = await scene.rows('auth.user', { id: userId })
  expect(account, 'the account, with the date of its erasure').toHaveProperty('scheduledErasureAt')
  return account?.['scheduledErasureAt']
}

const askDeletion = (page: Page, button = 'Delete my account'): Promise<void> =>
  page.getByRole('button', { name: button, exact: true }).click()

/** -021 */
const expectDeletionHeldBack = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'deletion')
  for (const button of ['Delete my account', 'Delete my account now']) {
    await openAs(desk, page, priya, '/account')
    await askDeletion(page, button)
    await expect(dialogOn(page)).toContainText('Your account cannot be deleted yet')
    await expect(dialogOn(page)).toContainText(
      `You are the only owner of ${LARKFIELD}. Name another owner, or close it, then delete your account.`
    )
  }
  expect(await erasureOf(desk, priya)).toBeNull()

  // Another owner named, the same button is answered as it always was.
  const [seat] = await desk.scene.rows('auth.member', {
    organization_id: organization.id,
    user_id: theo.userId,
  })
  await setRow(desk, 'auth.member', String(seat?.['id']), { role: 'owner' })
  await openAs(desk, page, priya, '/account')
  await askDeletion(page)
  await expect.poll(() => erasureOf(desk, priya)).not.toBeNull()
  await expect(dialogOn(page)).toHaveCount(0)
}

/** -022. She works in the other when she asks. */
const expectWayToPeople = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, larkfield: organization } = await joinery(desk, 'way')
  const otto = await person(desk, 'otto-way', 'Otto Lind')
  const moorside = await workshop(desk, MOORSIDE, [
    [priya, 'member'],
    [otto, 'owner'],
  ])
  await desk.scene.workIn(priya, moorside)
  await openAs(desk, page, priya, '/account')
  await askDeletion(page)

  await answer(page, 'Go to People')

  await expect(page).toHaveURL(/\/people$/)
  await expect(peopleOn(page)).toContainText(LARKFIELD)
  await expect(lineOf(page, 'Theo Marsh')).toBeVisible()
  expect(await desk.scene.worksIn(priya)).toBe(organization.id)
}

/** -022, in an app that places no such block. */
const expectNoWayToPeople = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await joinery(desk, 'no-way')
  await openAs(desk, page, priya, '/account')

  await askDeletion(page)

  await expect(dialogOn(page)).toContainText('Your account cannot be deleted yet')
  await expect(dialogOn(page).getByRole('button', { name: 'Go to People' })).toHaveCount(0)
  await expect(dialogOn(page).getByRole('link', { name: 'Go to People' })).toHaveCount(0)
}

// ─── Languages and budgets ──────────────────────────────────────────────────

/** English of the block that no French sentence holds. */
const ENGLISH = [
  'People',
  'Everyone',
  'Email address',
  'Role',
  'Joined',
  'Owner',
  'Member',
  '(you)',
  'Leave',
  'Actions for',
  'Send the invitation',
  'Try again',
  'Make an owner',
  'Cancel',
  'Runs out',
  'Tomorrow',
  'Resend',
  'Keep it',
]

const expectNoEnglish = async (place: Locator, where: string): Promise<void> => {
  const text = await place.innerText()
  expect(text.length, `${where} says something`).toBeGreaterThan(10)
  for (const word of ENGLISH) {
    expect(text, `${where} still says "${word}"`).not.toContain(word)
  }
}

/** -024. The app is in French, and its waits are of ten minutes. */
const expectFrench = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, theo, larkfield: organization } = await joinery(desk, 'french')
  const [seat] = await desk.scene.rows('auth.member', {
    organization_id: organization.id,
    user_id: theo.userId,
  })
  await setRow(desk, 'auth.member', String(seat?.['id']), {
    created_at: new Date('2025-03-14T12:00:00Z'),
  })
  const mara = desk.scene.address('mara-french')
  await inviteUntilRefused(priya, organization, () => mara)
  await openAs(desk, page, priya, '/people')
  const block = peopleOn(page)

  await expect(lineOf(page, 'Priya Nair')).toContainText('Propriétaire')
  await expect(lineOf(page, 'Theo Marsh')).toContainText('Membre')
  await expect(lineOf(page, 'Theo Marsh')).toContainText(/14.*mars.*2025/)
  await expectNoEnglish(block, 'the block')

  await block.getByRole('button', { name: 'Inviter', exact: true }).click()
  await expectNoEnglish(dialogOn(page), 'the form')
  await dialogOn(page).getByRole('textbox').fill(mara)
  await answer(page, 'Envoyer l’invitation')
  await expect(dialogOn(page)).toContainText('10 minutes')
  await expectNoEnglish(dialogOn(page), 'the refusal')
  await answer(page, 'Annuler')

  await invitationsTab(page, 1).click()
  await expect(lineOf(page, mara)).toContainText(/Dans \d jours/)
  await expectNoEnglish(block, 'the invitations')
  await lineOf(page, mara).getByRole('button', { name: 'Annuler', exact: true }).click()
  await expect(dialogOn(page)).toContainText('Annuler cette invitation ?')
  await expectNoEnglish(dialogOn(page), 'the question')
}

/** -025 */
const expectNoLoadPerAct = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await joinery(desk, 'budget')
  const asked = recordAsked(page)
  await openAs(desk, page, priya, '/people')
  await expect(lineOf(page, 'Theo Marsh')).toBeVisible()
  await settleWidgetReads(page)
  expect(asked.api()).toEqual([])

  const mara = desk.scene.address('mara-budget')
  await inviteFromPage(page, mara)
  await invitationsTab(page, 1).click()
  await lineOf(page, mara).getByRole('button', { name: 'Cancel', exact: true }).click()
  await answer(page, 'Cancel the invitation')
  await expect(invitationsTab(page, 0)).toBeVisible()
  await peopleOn(page).getByRole('tab', { name: 'People' }).click()
  await act(page, 'Theo Marsh', 'Make an owner')
  await answer(page, 'Make Theo an owner')
  await expect(lineOf(page, 'Theo Marsh')).toContainText('Owner')
  await act(page, 'Theo Marsh', 'Remove')
  await answer(page, 'Remove Theo')
  await expect(lineOf(page, 'Theo Marsh')).toHaveCount(0)
  asked.stop()
  expect(asked.documents()).toEqual(['/people'])
}

// ─── The specs ──────────────────────────────────────────────────────────────

const SQLITE = { databaseEngine: 'sqlite', people: [] } as const

test.describe('US-PAGES-ORGANIZATIONS-PEOPLE: The people of an organisation, on a page', () => {
  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-001: an owner reads who belongs, owners first, and nobody else',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a workshop of two owners and a member who joined on 14 March, and another workshop
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: one of the owners opens the page
      // THEN: she reads the three with address, role and date, "(you)" beside hers, and none of the other
      await expectPeopleListed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-002: a member reads the list and may leave',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a workshop with an invitation waiting
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: its owner, then a member of it, open the page
      // THEN: he reads the same list and "Leave", without a tab, an invitation or an action
      await expectMemberReadsOnly({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-003: fifty at a time, with the true number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a workshop of 62 people
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: its owner opens the page, then asks for the next ones
      // THEN: fifty come with the page beside the number 62, and the others when she asks
      await expectFiftyAtATime({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-004: an owner invites an address with a role',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner whose workshop has one invitation waiting
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she invites an address as an owner
      // THEN: the message reaches it, the form closes and the tab counts two, on the same page
      await expectInvitedFromThePage({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-005: an address that already belongs is refused under the field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner and a member of her workshop
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she invites the address of the member
      // THEN: the field says he belongs, keeps what she typed, and nothing is sent
      await expectAMemberNotInvited({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-006: a full organisation says what to do',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an operator who allows two people, and a workshop of two
      const scene = await startTenantApp(larkfield(), {
        ...SQLITE,
        env: { AUTH_PEOPLE_PER_ORGANIZATION: '2' },
      })
      // WHEN: its owner invites a third
      // THEN: the form says it is full and to remove somebody, and nothing is sent
      await expectFullSaid({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-007: an address invited too often says how long to wait',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an address sent as many invitations as it may be in ten minutes
      const scene = await startTenantApp(larkfield(), { ...SQLITE, env: SLOW })
      // WHEN: the owner invites it once more
      // THEN: the field says to try again in ten minutes
      await expectAddressWaits({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-008: an owner who invited many is told how long to wait',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner who sent as many invitations as she may in ten minutes
      const scene = await startTenantApp(larkfield(), { ...SQLITE, env: SLOW })
      // WHEN: she invites one more address
      // THEN: the form says to wait ten minutes and that those sent still work
      await expectInviterWaits({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-009: the tab shows how many invitations wait and reads them when opened',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: one invitation waiting
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner opens the page, then the tab
      // THEN: the tab says one from the start, and the address is on the page only once it is opened
      await expectReadWhenOpened({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-010: each invitation says the time it has left',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: invitations with five days, a day and five hours left, and one past, cancelled and accepted
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner opens the tab
      // THEN: the first three say it in days, then in hours, and the others are neither listed nor counted
      await expectTimeLeft({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-011: Resend sends a new message and the earlier link stops working',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an invitation with hours left
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner presses "Resend"
      // THEN: the page says so, its time starts again, the new link works and the earlier one does not
      await expectSentAgain({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-012: cancelling an invitation asks first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: two invitations waiting
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner cancels one, keeping it the first time
      // THEN: kept, nothing changes; cancelled, its line, the count and its link are gone, without a message
      await expectCancelled({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-013: making an owner asks first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner and a member
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she makes him an owner and confirms
      // THEN: the question names what he will be able to do, and his line says owner on the same page
      await expectMadeAnOwner({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-014: making a member of an owner takes at once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: two owners
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: one makes the other a member and confirms
      // THEN: his line says so, and his next act of an owner is refused
      await expectMadeAMember({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-015: removing a person asks first, then her line and her key are gone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a member who reads the jobs, by himself and with a key
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner removes him and confirms
      // THEN: his line goes, one fewer is counted, and his next request and his key are refused
      await expectRemoved({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-016: a member leaves, and chooses where to work next',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a member of one workshop who owns another
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: he leaves the first and confirms
      // THEN: he is on the page where he chooses, which names the second alone
      await expectLeft({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-017: the only owner names another before she goes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the only owner of a workshop and a member
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she leaves, and names him in the question she is asked
      // THEN: both are owners and she is still there; pressing Leave again lets her go
      await expectAnotherOwnerNamed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-018: the only person of an organisation is told so',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner alone in her workshop
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she presses Leave
      // THEN: she is told she is the only owner, with no name to choose
      await expectNobodyToName({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-019: an owner made a member meanwhile sees what a member sees',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner about to confirm, whom another owner makes a member
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she confirms
      // THEN: nothing changes and the block is drawn again as for a member
      await expectAMemberNow({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-020: nobody outside reads a name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a page open to everyone that carries the block
      const scene = await startTenantApp(larkfield({ guests: true }), SQLITE)
      // WHEN: a visitor, a guest and an administrator working in no organisation open it
      // THEN: nothing is drawn and no name or address is in the page, which lists them to a member
      await expectNothingDrawn({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-021: the only owner who deletes her account is told what to do first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the only owner of a workshop, on a page of the app with a button for each way to delete an account
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she presses each, then the first again once there is another owner
      // THEN: a dialog names the workshop and nothing is scheduled, until there is another owner
      await expectDeletionHeldBack({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-022: that dialog leads to the people of the organisation it names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the only owner of one workshop, at work in another
      const scene = await startTenantApp(larkfield(), SQLITE)
      const desk = { scene, executeQuery }
      // WHEN: she presses "Go to People" in the dialog
      // THEN: she works in the first, on the page of its people
      await expectWayToPeople(desk, page)
      // AND: an app that places the block nowhere offers no such button
      await scene.restart({ app: larkfield({ without: [PEOPLE] }) })
      await expectNoWayToPeople(desk, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-023: each person reads as one line that tells her apart',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: two people of one name, one without a name and one with a very long address
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: the owner opens the page
      // THEN: each is on one line, known by her address
      await expectEachToldApart({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-024: the block speaks French in a French app',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app in French, and an address invited too often
      const scene = await startTenantApp(larkfield({ french: {} }), { ...SQLITE, env: SLOW })
      // WHEN: the owner reads the list, invites that address again, then opens the invitations
      // THEN: the list, the form, the date, the wait, the time left and the question are French
      await expectFrench({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-025: it asks for nothing until its reader acts, and no act loads the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner on the page of her people
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: it has loaded, and she then invites, cancels, promotes and removes
      // THEN: loading asked nothing more, and the page was loaded once in all
      await expectNoLoadPerAct({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-026: an invitation whose email did not leave says so',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app that sends no email
      const scene = await startTenantApp(larkfield(), { ...SQLITE, env: NO_MAIL })
      // WHEN: an owner invites an address, then sends its invitation again
      // THEN: it is listed, and each time the page says the email was not sent and what to do
      await expectUnsentSaid({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-027: an address of a domain the app does not accept is refused under the field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app that accepts the addresses of one domain
      const scene = await startTenantApp(larkfield({ accepts: ['test.local'] }), SQLITE)
      // WHEN: an owner invites an address of another
      // THEN: the sentence names that domain, what she typed stays, and one of the first is sent
      await expectDomainRefused({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-028: too many requests are told once, with how long to wait',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner whose next request is one too many
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she sends an invitation
      // THEN: one sentence says how long to wait, and what she typed stays
      await expectWaitSaidOnce({ scene, executeQuery }, page)
    }
  )
})

// ─── The regression ─────────────────────────────────────────────────────────

eachDialect('Regression', (dialect) => {
  test(
    'APP-PAGES-ORGANIZATION-PEOPLE-REGRESSION: an owner runs the people of her organisation from a page',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      test.setTimeout(900_000)
      const FAST = { RATE_LIMIT_WINDOW_SECONDS: '1' }
      const scene = await startTenantApp(larkfield({ guests: true }), {
        databaseEngine: dialect,
        people: [],
        env: FAST,
      })
      const desk = { scene, executeQuery }

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-001: the list', async () => {
        await expectPeopleListed(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-002: as a member', async () => {
        await expectMemberReadsOnly(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-003: a crowd', async () => {
        await expectFiftyAtATime(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-023: told apart', async () => {
        await expectEachToldApart(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-020: to nobody outside', async () => {
        await expectNothingDrawn(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-004: an invitation', async () => {
        await expectInvitedFromThePage(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-005: one who already belongs', async () => {
        await expectAMemberNotInvited(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-009: the closed tab', async () => {
        await expectReadWhenOpened(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-010: the time left', async () => {
        await expectTimeLeft(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-011: sent again', async () => {
        await expectSentAgain(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-012: cancelled', async () => {
        await expectCancelled(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-028: one request too many', async () => {
        await expectWaitSaidOnce(desk, page)
        // The invitations of the steps after it are sent.
        await page.unroute(/\/api\/organizations\/[^/]+\/invitations$/)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-013: made an owner', async () => {
        await expectMadeAnOwner(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-014: made a member', async () => {
        await expectMadeAMember(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-015: removed', async () => {
        await expectRemoved(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-016: leaving', async () => {
        await expectLeft(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-017: the only owner', async () => {
        await expectAnotherOwnerNamed(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-018: alone', async () => {
        await expectNobodyToName(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-019: a member meanwhile', async () => {
        await expectAMemberNow(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-021: her account', async () => {
        await expectDeletionHeldBack(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-025: what it asks', async () => {
        await expectNoLoadPerAct(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-022: the way to the people', async () => {
        await expectWayToPeople(desk, page)
        await scene.restart({ app: larkfield({ without: [PEOPLE] }), env: FAST })
        await expectNoWayToPeople(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-026: an email that did not leave', async () => {
        await scene.restart({
          app: larkfield({ accepts: ['test.local'] }),
          env: { ...FAST, ...NO_MAIL },
        })
        await expectUnsentSaid(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-027: a domain not accepted', async () => {
        await expectDomainRefused(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-006: full', async () => {
        await scene.restart({
          app: larkfield(),
          env: { ...FAST, AUTH_PEOPLE_PER_ORGANIZATION: '2' },
        })
        await expectFullSaid(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-007: an address that waits', async () => {
        await scene.restart({ env: SLOW })
        await expectAddressWaits(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-008: an owner who waits', async () => {
        await expectInviterWaits(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-PEOPLE-024: in French', async () => {
        await scene.restart({ app: larkfield({ french: {} }), env: SLOW })
        await expectFrench(desk, page)
      })
    }
  )
})
