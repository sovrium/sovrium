/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, expect, test } from '@/specs/fixtures'
import { sqlFor } from '@/specs/helpers/account-erasure'
import {
  larkfield,
  onePage,
  openAs,
  person,
  workshop,
  type Desk,
  type LarkfieldChange,
} from '@/specs/pages/organizations/_larkfield'
import {
  countNamed,
  expectAcceptedByValidate,
  expectRefusedByValidate,
  membershipPath,
  myOrganizations,
  observed,
} from './_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the two pages of a person who works in no organisation
 *
 * Source story: docs/user-stories/as-developer/authentication/organization-pages.md
 * Decision: DEC-2065 (points 7, 9, 11 to 14, 26, 27)
 *
 * The planner of `_larkfield.ts`, less its own two pages, so that the engine's
 * are met. What opening an organisation gives, and every refusal of the route,
 * is proved by `tenant-organizations.spec.ts`; here a person is sent, reads,
 * types and presses.
 *
 * Each criterion casts its own people, so the regression runs them on one
 * server and boots again for an app open to sign-up (-012, -014), one where
 * staff open organisations, a visitor may start as a guest and a sign-in lands
 * on the choosing page (-015, -016, -025, -026), one whose root is that landing
 * (-032), one with its own two pages (-018, -019), one in French (-023), one whose record holds a value for staff
 * alone (-030) and, on the database of that one, one without organisations
 * (-020, -024): eight boots. What the config is refused for (-027) needs none.
 *
 * Spawned servers: the regression runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

const LARKFIELD = 'Larkfield Joinery'
const MOORSIDE = 'Moorside Cabinets'
const HARROW = 'Harrow Timber'

const CHOOSE = '/choose-organization'
const OPEN = '/open-organization'
const JOIN = '/join-organization'
const CHOOSE_TITLE = 'Choose where to work'
const OPEN_TITLE = 'Open your organisation'

// ─── The app ────────────────────────────────────────────────────────────────

interface PlannerChange extends Omit<LarkfieldChange, 'without'> {
  /** Organisations are described by a record of `workshops`, a plain table otherwise. */
  readonly described?: boolean
  /** The app draws the two pages itself, each needing an organisation. */
  readonly ownPages?: boolean
  /** A sign-in lands on the choosing page: the landing sends every member of the app there. */
  readonly landsOnTheChoice?: boolean
  /** The root is the landing, and sends every role to one of the two pages, each its own way. */
  readonly rootSendsOn?: boolean
  /** The record of a workshop requires its `standing`, which only staff may write. */
  readonly staffFillsOne?: boolean
  /** No two workshops of one trade are billed at the same address. */
  readonly billedOnce?: boolean
  /** Administrators are asked for a passkey, and are no staff without it. */
  readonly passkeyForAdmin?: boolean
}

const signedInPage = (name: string, components: readonly unknown[]) => ({
  name,
  path: `/${name}`,
  access: 'authenticated',
  meta: { lang: 'en-GB', title: name, description: `The ${name} page of the planner` },
  components,
})

const heading = (content: string) => ({ type: 'text', element: 'h1', content })

const listOf = (table: string, field: string) => ({
  type: 'list',
  props: { 'data-testid': table },
  dataSource: { table },
  listDisplay: { itemTemplate: { title: `$record.${field}` } },
})

/** The record describing a workshop: what its owner must say, may say, and may not. */
const WORKSHOPS = {
  id: 3,
  name: 'workshops',
  // A company has one workshop in the app, whoever opens it.
  unique: [{ fields: ['legal_name'], across: 'all-organizations' }],
  fields: [
    { id: 1, name: 'legal_name', type: 'single-line-text', required: true },
    { id: 2, name: 'billing_email', type: 'email', required: true },
    {
      id: 3,
      name: 'trade',
      type: 'single-select',
      options: ['Joinery', 'Cabinets'],
      required: true,
    },
    { id: 4, name: 'motto', type: 'single-line-text' },
    { id: 5, name: 'standing', type: 'single-select', options: ['pending', 'active'] },
  ],
  permissions: {
    read: ['admin', 'organization:member'],
    update: ['admin', 'organization:owner'],
    fields: [{ field: 'standing', read: ['admin'], write: ['admin'] }],
  },
}

const RATE_CARDS = {
  id: 4,
  name: 'rate_cards',
  fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
  permissions: { read: 'authenticated', create: ['admin'] },
}

/** The app's own two pages: each reads a customer table, so each needs an organisation itself. */
const OWN_PAGES = [
  signedInPage('choose-organization', [
    heading('Pick a workshop'),
    { type: 'organization-switcher' },
    listOf('jobs', 'title'),
  ]),
  signedInPage('open-organization', [
    heading('Name your workshop'),
    {
      type: 'form',
      fields: [{ field: 'name', control: 'text', label: 'Workshop name', required: true }],
      endpoint: {
        url: '/api/organizations',
        method: 'POST',
        submitLabel: 'Open the workshop',
        onSuccess: { type: 'toast', message: 'Your workshop is open' },
      },
    },
    listOf('jobs', 'title'),
  ]),
]

/** The same, its `standing` required: a value whoever opens a workshop may not give. */
const WORKSHOPS_STAFF_COMPLETE = {
  ...WORKSHOPS,
  fields: WORKSHOPS.fields.map((field) =>
    field.name === 'standing' ? { ...field, required: true } : field
  ),
}

/** The same, a second rule holding over two of its fields together. */
const WORKSHOPS_BILLED_ONCE = {
  ...WORKSHOPS,
  unique: [
    ...WORKSHOPS.unique,
    { fields: ['trade', 'billing_email'], across: 'all-organizations' },
  ],
}

/** Two roles whose landing names a page of organisations, and one that has none. */
const SENT_FROM_THE_ROOT = {
  landingPath: '/',
  noAccessPath: CHOOSE,
  roles: [
    { name: 'member', defaultLanding: CHOOSE },
    { name: 'foreman', level: 30, defaultLanding: OPEN },
    { name: 'estimator', level: 20 },
  ],
}

const planner = (change: PlannerChange = {}): AppEncoded => {
  const {
    described = false,
    ownPages = false,
    landsOnTheChoice = false,
    rootSendsOn = false,
    staffFillsOne = false,
    billedOnce = false,
    passkeyForAdmin = false,
    ...rest
  } = change
  const app = larkfield(rest) as unknown as {
    readonly auth: { readonly organizations: object; readonly roles?: readonly object[] }
    readonly tables: readonly unknown[]
    readonly pages: readonly { readonly name: string }[]
  }
  return {
    ...app,
    auth: {
      ...app.auth,
      ...(landsOnTheChoice
        ? {
            landingPath: '/me',
            roles: [...(app.auth.roles ?? []), { name: 'member', defaultLanding: CHOOSE }],
          }
        : {}),
      ...(rootSendsOn ? SENT_FROM_THE_ROOT : {}),
      ...(passkeyForAdmin ? { passkeys: { requireForAdmin: true } } : {}),
      organizations: {
        ...app.auth.organizations,
        sharedTables: ['rate_cards'],
        ...(described ? { table: 'workshops' } : {}),
      },
    },
    tables: [
      ...app.tables,
      RATE_CARDS,
      staffFillsOne ? WORKSHOPS_STAFF_COMPLETE : billedOnce ? WORKSHOPS_BILLED_ONCE : WORKSHOPS,
    ],
    pages: [
      ...app.pages
        .filter(({ name }) => !name.endsWith('-organization'))
        // A visitor is asked to sign in there; without `redirectTo` she gets a missing page.
        .map((page) =>
          page.name === 'jobs'
            ? { ...page, access: { require: 'authenticated', redirectTo: '/login' } }
            : page
        ),
      signedInPage('team', [heading('The team'), { type: 'organization-people' }]),
      signedInPage('price-list', [heading('Price list'), listOf('rate_cards', 'label')]),
      signedInPage('me', [
        heading('About me'),
        {
          type: 'button',
          content: 'Sign out',
          action: { type: 'auth', method: 'logout' },
        },
      ]),
      // The same page twice: one needs an organisation, by its access, the other does not.
      {
        ...signedInPage('notice', [heading('Notice')]),
        access: { require: ['organization:member'] },
      },
      signedInPage('board', [heading('Notice')]),
      ...(ownPages ? OWN_PAGES : []),
    ],
  } as unknown as AppEncoded
}

// ─── What the criteria share ────────────────────────────────────────────────

/** The page she is on, once it is settled there. */
const expectOn = (page: Page, path: string): Promise<void> =>
  expect.poll(() => new URL(page.url()).pathname, { message: `she is on ${path}` }).toBe(path)

const titled = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })

const press = (page: Page, name: string | RegExp): Promise<void> =>
  page.getByRole('button', { name }).click()

/** She signs in on the page of the app a visitor was sent to. */
const signIn = async (page: Page, { email, password }: ScenePerson): Promise<void> => {
  // The page draws a sign-up form too, with an Email and a Password of its own.
  const button = page.getByRole('button', { name: /^sign in$/i })
  const form = page.locator('form').filter({ has: button })
  await form.getByLabel('Email', { exact: true }).fill(email)
  await form.getByLabel('Password', { exact: true }).fill(password)
  await button.click()
}

interface Cast {
  readonly priya: ScenePerson
  readonly first: SceneOrganization
  readonly moorside: SceneOrganization
}

/** A person of two workshops who works in none, a job filed in each. */
const priyaOfNeither = async (desk: Desk, tag: string, appRole?: string): Promise<Cast> => {
  const { scene } = desk
  const priya = await person(
    desk,
    `priya-${tag}`,
    'Priya Nair',
    appRole === undefined ? {} : { appRole }
  )
  const first = await workshop(desk, LARKFIELD, [[priya, 'owner']])
  const moorside = await workshop(desk, MOORSIDE, [[priya, 'member']])
  await scene.seedRecord('jobs', { title: 'Oak staircase' }, first)
  await scene.seedRecord('jobs', { title: 'Glazed cabinet' }, moorside)
  await scene.workIn(priya, undefined)
  return { priya, first, moorside }
}

/** What the engine asks of the record describing a workshop. */
const describeWorkshop = async (
  page: Page,
  name: string,
  nameLabel = 'Organisation name'
): Promise<void> => {
  await page.getByLabel(nameLabel).fill(name)
  await page.getByLabel(/legal.name/i).fill(`${name} Ltd`)
  await page.getByLabel(/billing.email/i).fill('accounts@larkfield.example')
  await page.getByRole('combobox', { name: /trade/i }).click()
  await page.getByRole('option', { name: 'Joinery' }).click()
}

// ─── The criteria ───────────────────────────────────────────────────────────

/** -001 */
const expectBackWithTheRecords = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, moorside } = await priyaOfNeither(desk, 'back')
  await openAs(desk, page, priya, '/jobs?view=week')
  await expectOn(page, CHOOSE)
  await expect(titled(page, CHOOSE_TITLE)).toBeVisible()
  await expect(
    page.getByText(
      'You are not working in any organisation. Your other ones are still open to you.'
    )
  ).toBeVisible()

  await press(page, new RegExp(MOORSIDE))

  await expectOn(page, '/jobs')
  expect(new URL(page.url()).search).toBe('?view=week')
  await expect(page.getByTestId('jobs')).toContainText('Glazed cabinet')
  await expect(page.getByTestId('jobs')).not.toContainText('Oak staircase')
  expect(await desk.scene.worksIn(priya)).toBe(moorside.id)
}

/** -002 */
const expectSentFromTheOthers = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await priyaOfNeither(desk, 'others')
  for (const [path, title] of [
    ['/rates', 'What we charge'],
    ['/team', 'The team'],
  ] as const) {
    await desk.scene.workIn(priya, undefined)
    await openAs(desk, page, priya, path)
    await expectOn(page, CHOOSE)
    await press(page, new RegExp(LARKFIELD))
    await expectOn(page, path)
    await expect(titled(page, title)).toBeVisible()
  }
}

/** -003 */
const expectTheRestOpen = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await priyaOfNeither(desk, 'rest')
  await desk.scene.seedRecord('rate_cards', { label: 'Day rate' })
  for (const [path, title] of [
    ['/help', 'How the planner works'],
    ['/price-list', 'Price list'],
    ['/me', 'About me'],
  ] as const) {
    await openAs(desk, page, priya, path)
    await expect(titled(page, title)).toBeVisible()
    await expectOn(page, path)
  }
  await press(page, 'Sign out')
  await expect.poll(async () => (await page.request.get('/api/organizations')).status()).toBe(401)
}

/** -004 */
const expectNeitherSent = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await priyaOfNeither(desk, 'beside')
  const ruth = await person(desk, 'ruth-reads', 'Ruth Adeyemi', { appRole: 'admin' })
  await openAs(desk, page, priya, '/jobs')
  await expectOn(page, CHOOSE)

  await openAs(desk, page, undefined, '/jobs')
  await expectOn(page, '/login')

  await openAs(desk, page, ruth, '/jobs')
  await expect(titled(page, 'Every job')).toBeVisible()
  await expectOn(page, '/jobs')
}

/** -025. In an app that takes guests. */
const expectGuestNotSent = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, first } = await priyaOfNeither(desk, 'beside-guest')
  await desk.scene.workIn(priya, first)
  await openAs(desk, page, priya, '/jobs')
  await expect(page.getByTestId('jobs')).toContainText('Oak staircase')

  await desk.scene.showPageAs(undefined)
  const started = await page.request.post('/api/auth/sign-in/anonymous')
  expect(started.status(), await started.text()).toBe(200)

  // Open to anybody signed in, she included: the page, and no record of a workshop.
  await page.goto('/jobs')
  await expectOn(page, '/jobs')
  await expect(titled(page, 'Every job')).toBeVisible()
  expect(await page.content()).not.toContain('Oak staircase')
  // Open to a role she does not hold: missing, as to anybody else without it.
  expect((await page.goto('/rates'))?.status(), 'a guest opens /rates').toBe(404)
  await expectOn(page, '/rates')

  const askedToSignIn = async (path: string): Promise<string> => {
    await page.goto(path)
    await expectOn(page, '/login')
    await expect(page.getByRole('button', { name: /^sign in$/i })).toBeVisible()
    const { search } = new URL(page.url())
    expect(search, 'the way back').toContain(encodeURIComponent(path))
    return search
  }
  const guest = [await askedToSignIn(CHOOSE), await askedToSignIn(OPEN)]
  await desk.scene.showPageAs(undefined)
  expect(guest).toEqual([await askedToSignIn(CHOOSE), await askedToSignIn(OPEN)])
}

/** -005 */
const expectHersListed = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await priyaOfNeither(desk, 'listed')
  const tom = await person(desk, 'tom-other', 'Tom Harrow')
  await workshop(desk, HARROW, [[tom, 'owner']])

  await openAs(desk, page, priya, CHOOSE)
  await expect(page.getByRole('button', { name: /Larkfield Joinery.*Owner/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Moorside Cabinets.*Member/ })).toBeVisible()
  await expect(page.getByText(`Signed in as ${priya.email}.`)).toBeVisible()
  expect(await page.content()).not.toContain(HARROW)
  // The app's menu is on its other pages, and not here.
  await expect(page.getByRole('link', { name: 'Jobs' })).toHaveCount(0)
  await expect(page.getByTestId('sidebar')).toHaveCount(0)

  await press(page, 'Sign out')
  await expect.poll(async () => (await page.request.get('/api/organizations')).status()).toBe(401)
}

/** -006 */
const expectSentOn = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, first } = await priyaOfNeither(desk, 'on')
  await desk.scene.workIn(priya, first)
  await openAs(desk, page, priya, `${CHOOSE}?callbackURL=${encodeURIComponent('/jobs')}`)
  await expectOn(page, '/jobs')
  await openAs(desk, page, priya, CHOOSE)
  await expectOn(page, '/')
}

/** -007 */
const expectNoOtherSite = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await priyaOfNeither(desk, 'elsewhere')
  for (const next of [
    'https://elsewhere.example/jobs',
    '//elsewhere.example',
    '/\\elsewhere.example',
  ]) {
    await desk.scene.workIn(priya, undefined)
    await openAs(desk, page, priya, `${CHOOSE}?callbackURL=${encodeURIComponent(next)}`)
    const { origin } = new URL(page.url())
    await press(page, new RegExp(LARKFIELD))
    await expectOn(page, '/')
    expect(new URL(page.url()).origin, next).toBe(origin)
  }
}

/** -008 */
const expectClosedOneNamed = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, first, moorside } = await priyaOfNeither(desk, 'closed')
  const tom = await person(desk, 'tom-closed', 'Tom Harrow')
  const harrow = await workshop(desk, HARROW, [[tom, 'owner']])
  await desk.scene.underTest.close(tom, harrow)
  await desk.scene.underTest.close(priya, first)

  await openAs(desk, page, priya, `${CHOOSE}?closed=${first.id}`)
  await expect(titled(page, `${LARKFIELD} is closed`)).toBeVisible()
  await expect(
    page.getByText('Nobody can open it any more. Choose where to work, or sign out.')
  ).toBeVisible()
  await expect(page.getByRole('button', { name: new RegExp(MOORSIDE) })).toBeVisible()

  for (const [why, id] of [
    ['one she never belonged to', harrow.id],
    ['one still open', moorside.id],
    ['one nobody opened', 'org-that-never-was'],
    ['a sentence', 'Harrow Timber is closed'],
  ] as const) {
    await openAs(desk, page, priya, `${CHOOSE}?closed=${encodeURIComponent(id)}`)
    await expect(titled(page, CHOOSE_TITLE), why).toBeVisible()
    await expect(page.locator('main'), why).not.toContainText('is closed')
    await expect(page.locator('main'), why).not.toContainText(HARROW)
  }
}

/** -009. In this app a person may open another. */
const expectOnlyOneClosed = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await person(desk, 'owen-closes', 'Owen Price')
  const only = await workshop(desk, LARKFIELD, [[owen, 'owner']])
  await desk.scene.underTest.close(owen, only)
  await openAs(desk, page, owen, `${CHOOSE}?closed=${only.id}`)
  await expect(titled(page, `${LARKFIELD} is closed`)).toBeVisible()
  await expect(page.getByRole('button', { name: new RegExp(LARKFIELD) })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await page.getByRole('link', { name: 'Open an organisation' }).click()
  await expectOn(page, OPEN)
}

/** -010 */
const expectOpenedAndBack = async (desk: Desk, page: Page): Promise<void> => {
  const nia = await person(desk, 'nia-opens', 'Nia Okafor')
  await openAs(desk, page, nia, '/jobs?view=week')
  await expectOn(page, OPEN)
  await expect(titled(page, OPEN_TITLE)).toBeVisible()
  await describeWorkshop(page, 'Okafor Stairs')
  await press(page, 'Open Okafor Stairs')

  await expectOn(page, '/jobs')
  expect(new URL(page.url()).search).toBe('?view=week')
  const [opened] = await desk.scene.rows('auth.organization', { name: 'Okafor Stairs' })
  expect(await desk.scene.worksIn(nia)).toBe(opened?.['id'])
  expect(await desk.scene.rows('workshops', { legal_name: 'Okafor Stairs Ltd' })).toHaveLength(1)
}

/** -011 */
const expectRequiredFieldsAsked = async (desk: Desk, page: Page): Promise<void> => {
  const nia = await person(desk, 'nia-fields', 'Nia Okafor')
  await openAs(desk, page, nia, OPEN)
  await expect(page.getByLabel('Organisation name')).toBeVisible()
  await expect(page.getByText('Everyone you invite sees this name.')).toBeVisible()
  await expect(page.getByLabel(/legal.name/i)).toBeVisible()
  await expect(page.getByLabel(/billing.email/i)).toHaveAttribute('type', 'email')
  await page.getByRole('combobox', { name: /trade/i }).click()
  await expect(page.getByRole('option')).toHaveText(['Joinery', 'Cabinets'])
  await page.keyboard.press('Escape')
  // One she may leave for later, and one that is not hers to set.
  await expect(page.getByLabel(/motto/i)).toHaveCount(0)
  await expect(page.getByLabel(/standing/i)).toHaveCount(0)
  expect(await page.content()).not.toContain('standing')

  await page.getByLabel('Organisation name').fill('Okafor Joinery')
  await expect(page.getByRole('button', { name: 'Open Okafor Joinery', exact: true })).toBeVisible()
}

/** -012. In an app that names no table for them. */
const expectNameAlone = async (desk: Desk, page: Page): Promise<void> => {
  const nia = await person(desk, 'nia-name', 'Nia Okafor')
  await openAs(desk, page, nia, OPEN)
  await expect(page.getByLabel('Organisation name')).toBeVisible()
  await expect(page.locator('main').getByRole('textbox')).toHaveCount(1)
  await expect(page.locator('main').getByRole('combobox')).toHaveCount(0)
  await page.getByLabel('Organisation name').fill('Okafor Doors')
  await press(page, 'Open Okafor Doors')
  await expectOn(page, '/')
  expect(await countNamed(desk.scene, 'Okafor Doors')).toBe(1)
}

/** -013 */
const expectMistakesToldInPlace = async (desk: Desk, page: Page): Promise<void> => {
  const nia = await person(desk, 'nia-mistakes', 'Nia Okafor')
  const name = 'Okafor Windows'
  await openAs(desk, page, nia, OPEN)
  await describeWorkshop(page, name)
  const legalName = page.getByLabel(/legal.name/i)
  const billing = page.getByLabel(/billing.email/i)

  const expectToldUnder = async (field: typeof legalName, other: typeof legalName) => {
    await press(page, `Open ${name}`)
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveAccessibleDescription(/\S/)
    await expect(other).not.toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByLabel('Organisation name')).toHaveValue(name)
    expect(await countNamed(desk.scene, name)).toBe(0)
    expect(await desk.scene.rows('workshops', { legal_name: `${name} Ltd` })).toHaveLength(0)
  }

  await legalName.fill('')
  await expectToldUnder(legalName, billing)
  await expect(billing).toHaveValue('accounts@larkfield.example')

  await legalName.fill(`${name} Ltd`)
  await billing.fill('accounts at larkfield')
  await expectToldUnder(billing, legalName)
  await expect(legalName).toHaveValue(`${name} Ltd`)

  // The company of a workshop she does not belong to: she is told it is taken, not that she has too many.
  const tom = await person(desk, 'tom-mistakes', 'Tom Harrow')
  const harrow = await workshop(desk, HARROW, [[tom, 'owner']])
  const taken = 'Harrow Timber Ltd'
  const theirs = { legal_name: taken, billing_email: 'tom@harrow.example', trade: 'Joinery' }
  await desk.scene.seedRecord('workshops', theirs, harrow)
  await billing.fill('accounts@larkfield.example')
  await legalName.fill(taken)
  await press(page, `Open ${name}`)
  await expect(page.locator('main')).toContainText('already')
  await expect(page.locator('main')).not.toContainText('as many organisations')
  await expect(page.getByLabel('Organisation name')).toHaveValue(name)
  await expect(legalName).toHaveValue(taken)
  expect(await countNamed(desk.scene, name)).toBe(0)
  expect(await desk.scene.rows('workshops', { legal_name: taken })).toHaveLength(1)
}

/**
 * -013, the words of a taken value: under the one field that holds it, or above
 * the button when no single field does, and never whose it is. In an app where
 * no two workshops of one trade are billed at the same address.
 */
const expectTakenToldInPlace = async (
  desk: Desk,
  page: Page,
  words: {
    readonly tag: string
    readonly nameLabel: string
    readonly press: string
    readonly underTheField: string
    readonly aboveTheButton: string
  }
): Promise<void> => {
  const nia = await person(desk, `nia-taken-${words.tag}`, 'Nia Okafor')
  const tom = await person(desk, `tom-taken-${words.tag}`, 'Tom Harrow')
  const harrow = await workshop(desk, HARROW, [[tom, 'owner']])
  const theirs = {
    legal_name: `Tom & Sons ${words.tag} Ltd`,
    billing_email: `bills-${words.tag}@tomandsons.example`,
    trade: 'Joinery',
  }
  await desk.scene.seedRecord('workshops', theirs, harrow)
  const name = `Okafor Gates ${words.tag}`
  await openAs(desk, page, nia, OPEN)
  await describeWorkshop(page, name, words.nameLabel)
  const main = page.locator('main')
  const legalName = page.getByLabel(/legal.name/i)
  const billing = page.getByLabel(/billing.email/i)

  await legalName.fill(theirs.legal_name)
  await press(page, `${words.press} ${name}`)
  await expect(legalName, 'the field that holds it').toHaveAttribute('aria-invalid', 'true')
  await expect(legalName).toHaveAccessibleDescription(words.underTheField)
  await expect(main.getByText(words.underTheField), 'said once').toHaveCount(1)
  await expect(billing).not.toHaveAttribute('aria-invalid', 'true')
  await expect(main, 'not whose it is').not.toContainText(HARROW)

  // Each of the two may be taken; together they are, so neither is at fault alone.
  await legalName.fill(`${name} Ltd`)
  await billing.fill(theirs.billing_email)
  await press(page, `${words.press} ${name}`)
  await expect(main.getByText(words.aboveTheButton)).toBeVisible()
  await expect(main.locator('[aria-invalid="true"]')).toHaveCount(0)
  await expect(main, 'not whose they are').not.toContainText(HARROW)
  await expect(billing).toHaveValue(theirs.billing_email)
  expect(await countNamed(desk.scene, name), 'nothing is opened').toBe(0)
}

const TAKEN_IN_ENGLISH = {
  tag: 'english',
  nameLabel: 'Organisation name',
  press: 'Open',
  underTheField: 'Legal Name is already in use',
  aboveTheButton:
    'This combination of values is already in use. Change one of them, then try again.',
} as const

const TAKEN_IN_FRENCH = {
  tag: 'french',
  nameLabel: 'Nom de l’organisation',
  press: 'Ouvrir',
  underTheField: 'Le champ Legal Name contient une valeur déjà utilisée',
  aboveTheButton:
    'Cette combinaison de valeurs est déjà utilisée. Modifiez l’une d’elles, puis réessayez.',
} as const

/** -014. In an app where signing up opens one. */
const expectAddressConfirmedFirst = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const lou = await person(desk, 'lou-unproved', 'Lou Barton', { verified: false })
  await openAs(desk, page, lou, '/jobs')
  await expectOn(page, OPEN)
  await expect(titled(page, 'Confirm your address first')).toBeVisible()
  await expect(
    page.getByText(`Open the link we send to ${lou.email}, and you can open your organisation.`)
  ).toBeVisible()
  await expect(page.getByLabel('Organisation name')).toHaveCount(0)

  // Nothing was sent when she signed up: the first message is the one she asks for.
  const send = page.getByRole('button', { name: 'Send the link', exact: true })
  await send.click()
  await expect(page.getByText('Sent. It can take a minute to arrive.')).toBeVisible()
  await expect(send).toBeVisible()
  const message = await scene.waitForMail(lou.email)
  const link = /https?:\/\/[^\s)>\]"]+/.exec(message.Text)?.[0] ?? ''
  const { pathname, search } = new URL(link)
  await page.goto(`${pathname}${search}`)

  await openAs(desk, page, lou, OPEN)
  await expect(titled(page, OPEN_TITLE)).toBeVisible()
  await expect(page.getByLabel('Organisation name')).toBeVisible()
}

/** -015. In an app where staff open them. */
const expectToldWhomToAsk = async (desk: Desk, page: Page): Promise<void> => {
  const nia = await person(desk, 'nia-asks', 'Nia Okafor')
  await openAs(desk, page, nia, '/jobs')
  await expectOn(page, OPEN)
  await expect(titled(page, 'You do not belong to an organisation yet')).toBeVisible()
  await expect(
    page.getByText(
      `Ask the owner of yours to invite ${nia.email}. The email they send lets you in.`
    )
  ).toBeVisible()
  await expect(
    page.getByText(
      'Is your company new here? The team behind larkfield-jobs opens its organisation for you.'
    )
  ).toBeVisible()
  await expect(page.locator('main').getByRole('textbox')).toHaveCount(0)
}

/** -016. In an app where staff open them. */
const expectSentToChoose = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, first } = await priyaOfNeither(desk, 'may-not')
  await openAs(desk, page, priya, OPEN)
  await expectOn(page, CHOOSE)
  await expect(page.getByRole('button', { name: new RegExp(LARKFIELD) })).toBeVisible()

  // She who works in one is sent on from there, to where a sign-in lands.
  await desk.scene.workIn(priya, first)
  await openAs(desk, page, priya, OPEN)
  await expectOn(page, '/')
}

/** -026. In an app whose sign-in lands on the choosing page. */
const expectLandingOnTheChoice = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, first } = await priyaOfNeither(desk, 'lands')
  await desk.scene.workIn(priya, first)
  await openAs(desk, page, undefined, '/login')
  await signIn(page, priya)
  await expect(titled(page, 'Today at Larkfield')).toBeVisible()
  await expectOn(page, '/')

  await desk.scene.workIn(priya, undefined)
  await page.goto(CHOOSE)
  await expect(titled(page, CHOOSE_TITLE)).toBeVisible()
  await expectOn(page, CHOOSE)
  await press(page, new RegExp(MOORSIDE))
  await expect(titled(page, 'Today at Larkfield')).toBeVisible()
  await expectOn(page, '/')
}

/** -032. In an app whose root is the landing, and sends every role to one of the two pages. */
const expectRootIsNoCircle = async (desk: Desk, page: Page): Promise<void> => {
  for (const [appRole, sentBy] of [
    ['member', 'a landing on the choosing page'],
    ['foreman', 'a landing on the opening page'],
    ['estimator', 'no landing of her own'],
  ] as const) {
    const { priya, first } = await priyaOfNeither(desk, `root-${appRole}`, appRole)
    await desk.scene.workIn(priya, first)
    await openAs(desk, page, priya, '/')
    await expect(titled(page, 'Today at Larkfield'), sentBy).toBeVisible()
    await expectOn(page, '/')

    await desk.scene.workIn(priya, undefined)
    await page.goto('/')
    await expect(titled(page, CHOOSE_TITLE), sentBy).toBeVisible()
    await expectOn(page, CHOOSE)
    await press(page, new RegExp(MOORSIDE))
    await expect(titled(page, 'Today at Larkfield'), sentBy).toBeVisible()
    await expectOn(page, '/')
  }
}

/** What the form says of a person who belongs to as many as the server allows. */
const PAST_THE_NUMBER = 'You already belong to as many organisations as this app allows.'

/** Sent past the number per person, the form says so, keeps what was typed and opens nothing. */
const expectPastTheNumber = async ({ scene }: Desk, page: Page, name: string): Promise<void> => {
  await press(page, `Open ${name}`)
  await expect(page.getByRole('alert'), name).toHaveText(PAST_THE_NUMBER)
  await expectOn(page, OPEN)
  await expect(page.getByLabel('Organisation name')).toHaveValue(name)
  expect(await countNamed(scene, name), name).toBe(0)
  expect(await scene.rows('workshops', { legal_name: `${name} Ltd` }), name).toHaveLength(0)
}

/** -017. Two per person, in this app. */
const expectAnotherOpened = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const theo = await person(desk, 'theo-another', 'Theo Marsh')
  await workshop(desk, LARKFIELD, [[theo, 'member']])
  const line = page.getByRole('menuitem', { name: 'Open an organisation' })
  const openSwitcher = async (): Promise<void> => {
    await openAs(desk, page, theo, '/jobs')
    await page
      .getByTestId('sidebar')
      .locator('[data-component-type="organization-switcher"]')
      .getByRole('button')
      .click()
    await expect(page.getByRole('menuitemradio', { name: new RegExp(LARKFIELD) })).toBeVisible()
  }

  await openSwitcher()
  await line.click()
  await expectOn(page, OPEN)
  // The same form, filled in and left in another tab while this one opens the last he may have.
  const kept = await page.context().newPage()
  await kept.goto(OPEN)
  await describeWorkshop(kept, 'Marsh Doors')
  await describeWorkshop(page, 'Marsh Panels')
  await press(page, 'Open Marsh Panels')
  await expect.poll(() => countNamed(scene, 'Marsh Panels')).toBe(1)
  await expect(page.getByTestId('sidebar')).toContainText('Marsh Panels')
  const [opened] = await scene.rows('auth.organization', { name: 'Marsh Panels' })
  expect(await scene.worksIn(theo)).toBe(opened?.['id'])

  // Two is the number: the switcher offers no third, and the address of the page opens none.
  await openSwitcher()
  await expect(line).toHaveCount(0)
  await page.goto(OPEN)
  await describeWorkshop(page, 'Marsh Floors')
  await expectPastTheNumber(desk, page, 'Marsh Floors')
  await expectPastTheNumber(desk, kept, 'Marsh Doors')
  await kept.close()
  expect(await scene.worksIn(theo)).toBe(opened?.['id'])

  // The number reached while her form was open, by a workshop that took her in.
  const ada = await person(desk, 'ada-another', 'Ada Marsh')
  await workshop(desk, LARKFIELD, [[ada, 'member']])
  await openAs(desk, page, ada, OPEN)
  await describeWorkshop(page, 'Marsh Gates')
  await workshop(desk, MOORSIDE, [[ada, 'member']])
  const before = await scene.worksIn(ada)
  await expectPastTheNumber(desk, page, 'Marsh Gates')
  expect(await scene.worksIn(ada)).toBe(before)
}

/** -018. In an app with its own two pages. */
const expectOwnPagesUsed = async (desk: Desk, page: Page): Promise<void> => {
  const { priya, moorside } = await priyaOfNeither(desk, 'own')
  await openAs(desk, page, priya, '/jobs')
  await expectOn(page, CHOOSE)
  await expect(titled(page, 'Pick a workshop')).toBeVisible()
  expect(new URL(page.url()).searchParams.get('callbackURL')).toBe('/jobs')
  await page.locator('[data-component-type="organization-switcher"]').getByRole('button').click()
  await page.getByRole('menuitemradio', { name: new RegExp(MOORSIDE) }).click()
  await expect.poll(() => desk.scene.worksIn(priya)).toBe(moorside.id)

  const nia = await person(desk, 'nia-own', 'Nia Okafor')
  await openAs(desk, page, nia, '/jobs')
  await expectOn(page, OPEN)
  await page.getByLabel('Workshop name').fill('Okafor Shutters')
  await press(page, 'Open the workshop')
  await expect(page.getByText('Your workshop is open')).toBeVisible()
  expect(await countNamed(desk.scene, 'Okafor Shutters')).toBe(1)
}

/** -019. In an app whose own two pages each read a customer table. */
const expectNeverSentToItself = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await priyaOfNeither(desk, 'itself')
  const nia = await person(desk, 'nia-itself', 'Nia Okafor')
  await openAs(desk, page, priya, CHOOSE)
  await expect(titled(page, 'Pick a workshop')).toBeVisible()
  await expectOn(page, CHOOSE)
  await openAs(desk, page, nia, OPEN)
  await expect(titled(page, 'Name your workshop')).toBeVisible()
  await expectOn(page, OPEN)
}

/** -020. In an app without organisations. */
const expectBothMissing = async (desk: Desk): Promise<void> => {
  const owen = await person(desk, 'owen-missing', 'Owen Price')
  for (const reader of [desk.scene.visitor, owen.request]) {
    expect((await reader.get('/')).status(), 'a page of the app').toBe(200)
    for (const path of [CHOOSE, OPEN]) expect((await reader.get(path)).status(), path).toBe(404)
  }
}

/** -021 */
const expectSentOnceRemoved = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const olive = await person(desk, 'olive-removes', 'Olive Hart')
  const theo = await person(desk, 'theo-removed', 'Theo Marsh')
  const ben = await person(desk, 'ben-removed', 'Ben Ashby')
  const first = await workshop(desk, LARKFIELD, [
    [olive, 'owner'],
    [theo, 'member'],
    [ben, 'member'],
  ])
  // Ben has another one to go to, Theo has none.
  await scene.createOrganization(MOORSIDE, [[ben, 'member']])
  const nobody = await person(desk, 'nobody', 'Nia Okafor')
  const asNone = await observed(await nobody.request.get('/api/tables/jobs/records'))

  for (const [leaver, landing] of [
    [theo, OPEN],
    [ben, CHOOSE],
  ] as const) {
    await openAs(desk, page, leaver, '/jobs')
    await expectOn(page, '/jobs')
    const membership = await membershipPath(olive, first, leaver)
    expect((await olive.request.delete(membership)).ok()).toBe(true)

    await page.goto('/jobs')

    await expectOn(page, landing)
    expect(await observed(await leaver.request.get('/api/tables/jobs/records'))).toEqual(asNone)
  }
}

/** -022 */
const expectReadingChangesNothing = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, first } = await priyaOfNeither(desk, 'reads')
  const nia = await person(desk, 'nia-reads', 'Nia Okafor')
  for (const [reader, path] of [
    [priya, CHOOSE],
    [nia, OPEN],
  ] as const) {
    const answer = await reader.request.get(path)
    const html = await answer.text()
    expect(answer.status(), path).toBe(200)
    expect(new URL(answer.url()).pathname).toBe(path)
    const headers = answer.headers()
    expect(headers['cache-control'], path).toMatch(/no-store|private/)
    expect(headers['cache-control'], path).not.toMatch(/public|s-maxage/)
    expect(`${headers['x-robots-tag'] ?? ''} ${html}`, path).toMatch(/noindex/)
  }

  await openAs(desk, page, priya, `${CHOOSE}?organization=${first.id}&organizationId=${first.id}`)
  await expect(titled(page, CHOOSE_TITLE)).toBeVisible()
  expect(await scene.worksIn(priya)).toBeUndefined()
  await openAs(desk, page, nia, `${OPEN}?name=Okafor%20Blinds`)
  await expect(titled(page, OPEN_TITLE)).toBeVisible()
  expect(await countNamed(scene, 'Okafor Blinds')).toBe(0)
}

/** The app's own words for the title of the choosing page. */
const WORKSHOP_WORDS = {
  'sovrium.organizations.choose.title': 'Dans quel atelier travaillez-vous ?',
}

/** -023. In French. */
const expectFrench = async (desk: Desk, page: Page): Promise<void> => {
  const { priya } = await priyaOfNeither(desk, 'french')
  const nia = await person(desk, 'nia-french', 'Nia Okafor')
  const English = /\b(Choose|Open|Owner|Member|Signed|Sign out|You|Your|Everyone|Ask|name)\b/

  await openAs(desk, page, priya, '/jobs')
  await expect(titled(page, 'Dans quel atelier travaillez-vous ?')).toBeVisible()
  await expect(page.getByRole('button', { name: /Larkfield Joinery.*Propriétaire/ })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
  expect(await page.locator('main').innerText()).not.toMatch(English)

  await openAs(desk, page, nia, '/jobs')
  await expectOn(page, OPEN)
  await expect(page.locator('main').getByRole('textbox')).toHaveCount(1)
  await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
  expect(await page.locator('main').innerText()).not.toMatch(English)
}

/** The statements a page costs a reader the server already knows. */
const costOf = async (request: APIRequestContext, path: string): Promise<number> => {
  await request.get(path)
  await request.get(path)
  const answer = await request.get(path)
  expect(answer.status(), path).toBe(200)
  const counted = answer.headers()['x-sovrium-db-queries']
  expect(counted, `${path} says what it cost`).toMatch(/^\d+$/)
  return Number(counted)
}

/** -024, for a person who works in one. Gives what the page costs her. */
const expectNoStatementToDecide = async (desk: Desk): Promise<number> => {
  const owen = await person(desk, 'owen-counts', 'Owen Price')
  await workshop(desk, LARKFIELD, [[owen, 'owner']])
  const needing = await costOf(owen.request, '/notice')
  const free = await costOf(owen.request, '/board')
  // cost-compare: again -- each page is asked three times with nothing written, and the third is counted
  expect(needing, 'the page that needs an organisation').toBe(free)
  return free
}

/** -024, in an app without organisations. */
const expectNothingWithoutThem = async (desk: Desk, withThem: number): Promise<void> => {
  const owen = await person(desk, 'owen-plain', 'Owen Price')
  expect(await costOf(owen.request, '/board')).toBeLessThanOrEqual(withThem)
}

/** The page compared, in an app that serves no organisation. */
const PLAIN = (() => {
  const app = onePage({ allowSignUp: true }, [heading('Today')]) as unknown as {
    readonly pages: readonly unknown[]
  }
  return { ...app, pages: [...app.pages, signedInPage('board', [heading('Notice')])] }
})() as unknown as AppEncoded

/** -027. Read in the config, so on no server. */
const expectNoLandingOnThem = async (): Promise<void> => {
  const landingOn = (landingPath: string, app: AppEncoded = planner(), extra: object = {}) => ({
    ...app,
    auth: { ...app.auth, landingPath, ...extra },
  })
  // A role that lands on the choosing page is well served, and so is an app
  // without organisations whose own page happens to have that address.
  await expectAcceptedByValidate(planner({ landsOnTheChoice: true }), 'the landing of a role')
  const pages = [...PLAIN.pages!, signedInPage('choose-organization', [heading('Pick a charity')])]
  await expectAcceptedByValidate(
    landingOn(CHOOSE, { ...PLAIN, pages } as unknown as AppEncoded),
    'an app without organisations'
  )

  for (const [app, path, label] of [
    [landingOn(CHOOSE), CHOOSE, 'the choosing page'],
    [landingOn(OPEN), OPEN, 'the opening page'],
    [landingOn(JOIN), JOIN, 'the page of an invitation'],
    [
      landingOn('/device', planner(), { deviceAuthorization: true }),
      '/device',
      'the page that signs the command line in',
    ],
    [landingOn(CHOOSE, planner({ ownPages: true })), CHOOSE, 'a choosing page of the app'],
    [landingOn(OPEN, planner({ ownPages: true })), OPEN, 'an opening page of the app'],
  ] as const) {
    await expectRefusedByValidate(app, ['auth.landingPath', path, 'defaultLanding'], label)
  }
}

/** -028 */
const expectToldNoLongerOpen = async (desk: Desk, page: Page): Promise<void> => {
  const { scene } = desk
  const { priya, moorside } = await priyaOfNeither(desk, 'too-late')
  const olive = await person(desk, 'olive-too-late', 'Olive Hart')
  await scene.addMember(moorside, olive, 'owner')
  await openAs(desk, page, priya, `${CHOOSE}?callbackURL=${encodeURIComponent('/jobs')}`)
  await expect(page.getByRole('button', { name: new RegExp(MOORSIDE) })).toBeVisible()
  const membership = await membershipPath(olive, moorside, priya)
  expect((await olive.request.delete(membership)).ok()).toBe(true)

  await press(page, new RegExp(MOORSIDE))

  await expect(page.getByText(`${MOORSIDE} is no longer open to you.`)).toBeVisible()
  await expectOn(page, CHOOSE)
  await press(page, new RegExp(LARKFIELD))
  await expectOn(page, '/jobs')
  await expect(page.getByTestId('jobs')).toContainText('Oak staircase')
}

/** -029 */
const expectWayBackThroughSignIn = async (desk: Desk, page: Page): Promise<void> => {
  const owen = await person(desk, 'owen-way-back', 'Owen Price')
  await workshop(desk, LARKFIELD, [[owen, 'owner']])
  const nia = await person(desk, 'nia-way-back', 'Nia Okafor')
  const signsInFrom = async (reader: ScenePerson, path: string, next: string) => {
    await openAs(desk, page, undefined, `${path}?callbackURL=${encodeURIComponent(next)}`)
    await expectOn(page, '/login')
    await signIn(page, reader)
  }

  // Another site is still dropped, whatever she went through on the way.
  await signsInFrom(owen, CHOOSE, 'https://elsewhere.example/jobs')
  await expect(titled(page, 'Today at Larkfield')).toBeVisible()
  await expectOn(page, '/')

  await signsInFrom(owen, CHOOSE, '/jobs?view=week')
  await expect(titled(page, 'Every job')).toBeVisible()
  await expectOn(page, '/jobs')
  expect(new URL(page.url()).search).toBe('?view=week')

  await signsInFrom(nia, OPEN, '/jobs?view=week')
  await expect(titled(page, OPEN_TITLE)).toBeVisible()
  await describeWorkshop(page, 'Okafor Ladders')
  await press(page, 'Open Okafor Ladders')
  await expectOn(page, '/jobs')
  expect(new URL(page.url()).search).toBe('?view=week')
}

/** -030. In an app whose people may open one, its record requiring what only staff may write. */
const expectStaffAloneOpens = async (desk: Desk, page: Page): Promise<void> => {
  const nia = await person(desk, 'nia-incomplete', 'Nia Okafor')
  const ruth = await person(desk, 'ruth-completes', 'Ruth Adeyemi', { appRole: 'admin' })
  // Staff may write it: they are asked for it, as for the others.
  await openAs(desk, page, ruth, OPEN)
  await expect(page.getByLabel('Organisation name')).toBeVisible()
  await expect(page.getByRole('combobox', { name: /standing/i })).toBeVisible()

  await openAs(desk, page, nia, '/jobs')
  await expectOn(page, OPEN)
  await expect(titled(page, 'You do not belong to an organisation yet')).toBeVisible()
  await expect(
    page.getByText(
      'Is your company new here? The team behind larkfield-jobs opens its organisation for you.'
    )
  ).toBeVisible()
  await expect(page.locator('main').getByRole('textbox')).toHaveCount(0)
  expect(await page.content()).not.toContain('standing')

  expect((await myOrganizations(nia)).canCreate, 'she is offered to open one').toBe(false)
  // The API answers as where only staff open one, whatever she sends with the name.
  const hers = { legal_name: 'Okafor Gates Ltd', billing_email: nia.email, trade: 'Joinery' }
  for (const [record, label] of [
    [undefined, 'the name alone'],
    [hers, 'every value she may give'],
    [{ ...hers, standing: 'active' }, 'the value she may not give'],
  ] as const) {
    const asked = await nia.request.post('/api/organizations', {
      data: { name: 'Okafor Gates', ...(record === undefined ? {} : { record }) },
    })
    expect(asked.status(), `${label}: ${await asked.text()}`).toBe(404)
  }
  expect(await countNamed(desk.scene, 'Okafor Gates')).toBe(0)
  expect(await desk.scene.rows('workshops', { legal_name: hers.legal_name })).toHaveLength(0)
}

/** What an administrator without her passkey is told, in the two languages. */
const PASSKEY_IN_ENGLISH = {
  tag: 'english',
  title: 'Sign in with your passkey',
  intro:
    'larkfield-jobs asks its administrators for a passkey, and this session was opened without one.',
  none: 'No passkey yet? Add one from your account first.',
  how: (email: string) => `Sign out, then sign in as ${email} with your passkey.`,
  signOut: 'Sign out',
  askedOfAnybody: 'You do not belong to an organisation yet',
  beside: 'Are you here as an administrator? Sign out, then sign in with your passkey.',
} as const

const PASSKEY_IN_FRENCH = {
  tag: 'french',
  title: 'Connectez-vous avec votre clé d’accès',
  intro:
    'larkfield-jobs demande une clé d’accès à ses administrateurs, et cette session a été ouverte sans elle.',
  none: 'Pas encore de clé d’accès ? Ajoutez-en une depuis votre compte.',
  how: (email: string) =>
    `Déconnectez-vous, puis reconnectez-vous en tant que ${email} avec votre clé d’accès.`,
  signOut: 'Se déconnecter',
  askedOfAnybody: 'Vous n’appartenez pas encore à une organisation',
  beside:
    'Vous venez en tant qu’administrateur ? Déconnectez-vous, puis reconnectez-vous avec votre clé d’accès.',
} as const

type PasskeyWords = typeof PASSKEY_IN_ENGLISH | typeof PASSKEY_IN_FRENCH

/** -033. In an app where staff open them, an administrator being asked for a passkey. */
const expectPasskeyAskedFor = async (
  desk: Desk,
  page: Page,
  words: PasskeyWords
): Promise<void> => {
  const { scene, executeQuery } = desk
  const main = page.locator('main')
  const nia = await person(desk, `nia-asked-${words.tag}`, 'Nia Okafor')
  const ruth = await person(desk, `ruth-asked-${words.tag}`, 'Ruth Adeyemi', {
    appRole: 'admin',
  })
  await openAs(desk, page, nia, '/jobs')
  await expectOn(page, OPEN)
  await expect(titled(page, words.askedOfAnybody)).toBeVisible()
  await expect(main, 'to anybody else').not.toContainText(/passkey|clé d’accès/)

  await openAs(desk, page, ruth, '/jobs')
  await expectOn(page, OPEN)
  await expect(titled(page, words.title)).toBeVisible()
  for (const said of [words.intro, words.none, words.how(ruth.email)]) {
    await expect(main.getByText(said)).toBeVisible()
  }
  await expect(titled(page, words.askedOfAnybody)).toHaveCount(0)
  await expect(main.getByRole('button'), 'the way out, and nothing else').toHaveText([
    words.signOut,
  ])
  await press(page, words.signOut)
  await expectOn(page, '/login')

  // Signing out ended that session; one a passkey opened is staff, and is sent nowhere.
  const vera = await person(desk, `vera-asked-${words.tag}`, 'Vera Lind', { appRole: 'admin' })
  await executeQuery(
    `UPDATE ${sqlFor(scene.dialect).auth('session')} SET sign_in_method = 'passkey' WHERE user_id = '${vera.userId}'`
  )
  await openAs(desk, page, vera, '/jobs')
  await expect(titled(page, 'Every job')).toBeVisible()
  await expectOn(page, '/jobs')
}

/** -033. The same in an app where signing up opens one. */
const expectPasskeySaidBeside = async (
  desk: Desk,
  page: Page,
  words: PasskeyWords
): Promise<void> => {
  const tag = `beside-${words.tag}`
  const main = page.locator('main')
  const admin = { appRole: 'admin' } as const
  const ruth = await person(desk, `ruth-${tag}`, 'Ruth Adeyemi', admin)
  const ines = await person(desk, `ines-${tag}`, 'Ines Roca', { ...admin, verified: false })
  const nia = await person(desk, `nia-${tag}`, 'Nia Okafor')
  const owner = await person(desk, `owner-${tag}`, 'Olive Hart', admin)
  await workshop(desk, HARROW, [[owner, 'owner']])
  for (const [reader, fields, told] of [
    [ruth, 1, 1],
    // Her address is to confirm first: no form yet.
    [ines, 0, 1],
    [nia, 1, 0],
  ] as const) {
    await openAs(desk, page, reader, '/jobs')
    await expectOn(page, OPEN)
    await expect(main.getByRole('textbox'), reader.email).toHaveCount(fields)
    await expect(main.getByText(words.beside), reader.email).toHaveCount(told)
    await expect(titled(page, words.title), reader.email).toHaveCount(0)
  }

  // She belongs to one: her own records open to her, and no page says a word of it.
  await openAs(desk, page, owner, '/jobs')
  await expectOn(page, '/jobs')
  await expect(page.getByText(words.beside)).toHaveCount(0)
}

/** What an address answers, its redirect not followed. */
const answered = async (request: APIRequestContext, path: string) => {
  const answer = await request.get(path, { maxRedirects: 0 })
  return {
    status: answer.status(),
    location: answer.headers()['location'],
    body: await answer.text(),
  }
}

/** -031. In an app whose people may open one. */
const expectKeyIsNobody = async (desk: Desk): Promise<void> => {
  const { scene } = desk
  const { priya, first, moorside } = await priyaOfNeither(desk, 'by-key')
  const harrow = await workshop(desk, HARROW, [[priya, 'owner']])
  await scene.underTest.close(priya, harrow)
  await scene.workIn(priya, first)
  const closed = `${CHOOSE}?closed=${harrow.id}`
  // She reads both pages herself.
  expect(await (await priya.request.get(closed)).text()).toContain(`${HARROW} is closed`)
  expect(await (await priya.request.get(OPEN)).text()).toContain(OPEN_TITLE)

  const { mintKey } = scene.underTest
  for (const [key, limits] of [
    [await mintKey(priya), 'a key without limits'],
    [await mintKey(priya, { access: 'read' }), 'a key that only reads'],
    [await mintKey(priya, { organization: moorside.id }), 'a key of one workshop'],
  ] as const) {
    for (const path of [CHOOSE, closed, `${CHOOSE}?callbackURL=%2Fjobs`, OPEN]) {
      const label = `${limits}, ${path}`
      const visitor = await answered(scene.visitor, path)
      expect(visitor.status, `a visitor, ${path}`).toBe(302)
      expect(visitor.location, `a visitor, ${path}`).toMatch(/\/login\?redirect=/)

      const { body, ...sent } = await answered(key.request, path)
      expect(sent, label).toEqual({ status: visitor.status, location: visitor.location })
      for (const name of [LARKFIELD, MOORSIDE, HARROW, priya.email]) {
        expect(body, label).not.toContain(name)
      }
    }
  }
}

const COUNTED = { SOVRIUM_DB_QUERY_HEADER: 'on' }
const TWO_EACH = { AUTH_ORGANIZATIONS_PER_PERSON: '2' }

/** The app of most criteria: any signed-in person opens one, described by a record. */
const MEMBERS_APP = { creation: 'members', described: true } as const

/** The same, its record holding a value that only staff may give. */
const STAFF_COMPLETE_APP = { ...MEMBERS_APP, staffFillsOne: true } as const

const SQLITE = { databaseEngine: 'sqlite', people: [] } as const

test.describe('US-AUTH-ORGANIZATION-PAGES: A person who works in no organisation chooses one, opens one, or learns whom to ask', () => {
  test(
    'APP-AUTH-ORGANIZATION-PAGES-001: a person of two who works in none lands on the choosing page, chooses, and is back on the page she asked for with its records',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person of two workshops who works in neither
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she opens the list of jobs, and chooses one of the two
      // THEN: she is back on that list, with the jobs of the one she chose
      await expectBackWithTheRecords({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-002: the same holds for a page whose access names a role inside an organisation and for one that places the people block',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person of two workshops who works in neither
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she opens a page for owners, then the one listing the team
      // THEN: she chooses first, and is back on each
      await expectSentFromTheOthers({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-003: a page open to everyone, one reading a shared table and one of her own account open, and so does the way to sign out',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person of two workshops who works in neither
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she opens each of the three, then signs out
      // THEN: she is sent nowhere, and is signed out
      await expectTheRestOpen({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-004: a visitor meets the sign-in page and an administrator of no organisation reads the page, neither being sent to choose',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a page that sends a person who works in none
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: a visitor and an administrator open it
      // THEN: the first is asked to sign in, the second reads it
      await expectNeitherSent({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-005: the choosing page lists each organisation she belongs to with her role, says who is signed in, signs her out, and shows none of the menus of the app',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person who owns one workshop and is a member of another
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she opens the choosing page, then signs out from it
      // THEN: her two are there, no other, and nothing of the app around them
      await expectHersListed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-006: a person who already works in one is sent on from the choosing page to where its address leads, or to where a sign-in lands',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person who works in a workshop
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she opens the choosing page, with a page to go to and without
      // THEN: she is on that page, then on the first page of the app
      await expectSentOn({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-007: an address of another site in the choosing page is dropped, and she lands where a sign-in lands',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a choosing page whose address leads to another site, written three ways
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she chooses
      // THEN: she is on the first page of the app
      await expectNoOtherSite({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-008: after a closing the page names the organisation closed to a person who belonged to it, and any other id gives the usual heading and no name',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a workshop she closed, one closed by somebody else, one still open
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she opens the choosing page with the id of each, and with no id at all
      // THEN: hers alone is named
      await expectClosedOneNamed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-009: after closing her only organisation she reads which one was closed, has nothing to choose, and may sign out or open another',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person who closed the one workshop she had
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she is on the choosing page
      // THEN: the closed one is named, and the way to open another is there
      await expectOnlyOneClosed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-010: a person who belongs to none is sent to the opening page, and once hers is open is on the page she had asked for',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person who belongs to no workshop
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she opens the list of jobs, and opens hers
      // THEN: it exists with its record, she works in it, and she is on the list
      await expectOpenedAndBack({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-011: the opening page asks for the name and each required field of the describing table she may set, and its button repeats the name she typed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a table with three required fields, one to fill later and one for staff
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she opens the page and types a name
      // THEN: the three are drawn as in a form, the two others are not there
      await expectRequiredFieldsAsked({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-012: in an app that names no such table, the opening page asks for the name alone',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app that describes its workshops nowhere
      const scene = await startTenantApp(planner({ creation: 'members' }), SQLITE)

      // WHEN: she opens the page and gives a name
      // THEN: nothing else was asked, and the workshop exists
      await expectNameAlone({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-013: a required field left empty, a value the table refuses and one another organisation holds are each told under their field in the language of the page, what she typed stays, and nothing is opened',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a form whose every field is filled
      const app = { ...MEMBERS_APP, billedOnce: true }
      const scene = await startTenantApp(planner(app), SQLITE)
      const desk = { scene, executeQuery }

      // WHEN: she empties one and presses, then fills it and spoils another
      // THEN: the one at fault says so each time, and neither the workshop nor its record exists
      await expectMistakesToldInPlace(desk, page)

      // WHEN: she gives a value another workshop holds, then two that only together are taken
      // THEN: the first is told under its field, the two above the button, whose it is never
      await expectTakenToldInPlace(desk, page, TAKEN_IN_ENGLISH)

      // AND: the same in French, in the words the page is written in
      await scene.restart({ app: planner({ ...app, french: {} }) })
      await expectTakenToldInPlace(desk, page, TAKEN_IN_FRENCH)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-014: with creation at sign-up, a person whose address is not confirmed is told to confirm it, has the message sent, and then finds the form',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person who has just signed up, her address not confirmed
      const scene = await startTenantApp(planner({ creation: 'sign-up' }), SQLITE)

      // WHEN: she asks for the message and opens its link
      // THEN: the page that told her to confirm shows the form
      await expectAddressConfirmedFirst({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-015: with creation by staff, a person who belongs to none is told to ask the owner of hers, with the address to invite, and what a new company does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app where staff alone open a workshop
      const scene = await startTenantApp(planner(), SQLITE)

      // WHEN: a person who belongs to none opens the list of jobs
      // THEN: she reads whom to ask, and is given nothing to fill in
      await expectToldWhomToAsk({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-016: a person who belongs to one or more and may not open another is sent from the opening page to the choosing one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app where staff alone open a workshop, and a person of two
      const scene = await startTenantApp(planner(), SQLITE)

      // WHEN: she opens the opening page, working in none and then in one
      // THEN: she chooses, and the second time is sent on
      await expectSentToChoose({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-017: with creation by members, a person who works in one opens another from the switcher and works in it; past the number per person the switcher offers none, and the opening page says so when sent and opens nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person of one workshop, on a server that allows two
      const scene = await startTenantApp(planner(MEMBERS_APP), { ...SQLITE, env: TWO_EACH })

      // WHEN: he opens a second from the switcher, then asks for a third
      // THEN: he works in the second and the switcher offers no other; the opening page, reached by
      // its address or left open since before, says he has as many as he may, and opens none
      await expectAnotherOpened({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-018: a page the app declares at /choose-organization with the switcher takes the place of the engine, and one at /open-organization posting a name opens an organisation',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app that draws both pages itself
      const scene = await startTenantApp(planner({ creation: 'members', ownPages: true }), SQLITE)

      // WHEN: a person of two workshops chooses there, and one of none opens hers
      // THEN: the app's pages are used, the first with the page she asked for in its address
      await expectOwnPagesUsed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-019: a choosing or opening page of the app that needs an organisation itself is shown, and never sends to itself',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app whose two pages each list the jobs of a workshop
      const scene = await startTenantApp(planner({ creation: 'members', ownPages: true }), SQLITE)

      // WHEN: a person who works in none opens each
      // THEN: each is drawn, at its own address
      await expectNeverSentToItself({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-020: without auth.organizations both addresses are missing pages',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an app that serves no organisation
      const scene = await startTenantApp(planner(), SQLITE)
      await scene.restart({ app: PLAIN })

      // WHEN: a visitor and a person open both addresses
      // THEN: each is a missing page
      await expectBothMissing({ scene, executeQuery })
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-021: a person removed from the only organisation she worked in lands on the choosing or the opening page at her next page, and the API answers her as one who works in none',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: two members of one workshop, one of whom belongs to another
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: the owner removes each, and each opens a page again
      // THEN: one opens hers, the other chooses, and the API says no more than to anybody of none
      await expectSentOnceRemoved({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-022: neither page is kept by a shared cache nor offered to search engines, and opening one changes nothing before a button is pressed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person to choose, and one to open hers
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: each page is answered, then opened with a choice or a name in its address
      // THEN: the answers say both, she works in none and nothing was opened
      await expectReadingChangesNothing({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-023: in an app in French every word of both pages is French, and the app rewords one under sovrium.organizations',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: the app in French, with its own title for the choosing page
      const scene = await startTenantApp(
        planner({ creation: 'members', french: WORKSHOP_WORDS }),
        SQLITE
      )

      // WHEN: a person of two workshops, then one of none, open the list of jobs
      // THEN: her title is the app's, and no word of either page is English
      await expectFrench({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-024: deciding whether a page needs an organisation costs a person who works in one no statement, and an app without organisations nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: one same page, once open to members only and once to anybody signed in
      const scene = await startTenantApp(planner(MEMBERS_APP), { ...SQLITE, env: COUNTED })

      // WHEN: a person who works in a workshop reads both, each already warm
      // THEN: they cost the same, and no more than in an app without organisations
      const free = await expectNoStatementToDecide({ scene, executeQuery })
      const plain = await startTenantApp(planner(), {
        ...SQLITE,
        env: COUNTED,
        freshDatabase: true,
        stopPreviousFirst: true,
      })
      await plain.restart({ app: PLAIN })
      await expectNothingWithoutThem({ scene: plain, executeQuery }, free)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-025: a guest is never sent from a page that needs an organisation, and is asked to sign in at both addresses as a visitor is',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app that takes guests, and a workshop with a job in it
      const scene = await startTenantApp(planner({ guests: true }), SQLITE)

      // WHEN: a guest opens the list of jobs, a page for owners, then the two addresses
      // THEN: she reads the list empty, misses the second, and is asked to sign in at the others
      await expectGuestNotSent({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-026: where a sign-in lands on the choosing page, a person who works in none chooses there, and one who works in one is on the first page of the app',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app whose sign-in lands on the choosing page
      const scene = await startTenantApp(planner({ landsOnTheChoice: true }), SQLITE)

      // WHEN: a person who works in a workshop signs in, then comes back working in none
      // THEN: she is on the first page of the app, and the second time once she has chosen
      await expectLandingOnTheChoice({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-032: where the first page of the app is the landing and sends her role to the choosing or the opening page, a person who works in an organisation stays on it, and one who works in none is back on it once she has chosen',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app whose landing is its root: one role goes on to the choosing page,
      // one to the opening page, and one without a landing where `noAccessPath` says, to choose
      const scene = await startTenantApp(planner({ rootSendsOn: true }), SQLITE)

      // WHEN: a person of each role opens the root, working in a workshop, then in none
      // THEN: the first time she reads it, the second she chooses and reads it
      await expectRootIsNoCircle({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-027: an app whose landingPath is a page of an organisation is refused when its config is read, one of its own at that address included',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: an app whose sign-in lands on each of these pages in turn
      // WHEN: it is validated
      // THEN: it is refused and told to name the page as the landing of a role, which is accepted
      await expectNoLandingOnThem()
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-028: choosing an organisation she was removed from since the page was drawn says that it is no longer open to her, and the others still are',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person on the choosing page, removed meanwhile from one of her two workshops
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: she presses that one, then the other
      // THEN: a sentence names the first, and the second leads to the page she asked for
      await expectToldNoLongerOpen({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-029: a visitor asked to sign in at the choosing or the opening page keeps the page its address leads to, and never another site',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: a person of one workshop and one of none, both signed out
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: each signs in from the page she opened, its address leading to the jobs
      // THEN: the first is on the jobs, and so is the second once hers is open
      await expectWayBackThroughSignIn({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-030: where the record of an organisation requires a value she may not give, the opening page says that the team of the app opens it for her',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app open to its people, whose record of a workshop has a field for staff alone
      const scene = await startTenantApp(planner(STAFF_COMPLETE_APP), SQLITE)

      // WHEN: a member of staff and a person of no workshop open the page
      // THEN: the first gets the form, the second reads whom to ask, nothing names the field,
      // and the API answers the second 404
      await expectStaffAloneOpens({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-031: an API key is sent from both pages to the sign-in page, as a visitor is, and reads nothing of its holder',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person of two workshops who closed a third, and three keys of hers
      const scene = await startTenantApp(planner(MEMBERS_APP), SQLITE)

      // WHEN: each key asks for the choosing page, the closed one named or not, and the opening page
      // THEN: it is answered what a visitor is, and no workshop is named
      await expectKeyIsNobody({ scene, executeQuery })
    }
  )

  test(
    'APP-AUTH-ORGANIZATION-PAGES-033: an administrator who signed in without the passkey the app asks for, and belongs to no organisation, is told to sign in with it instead of whom to ask, and beside the form where she may open one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      // GIVEN: an app asking its administrators for a passkey, where staff alone open a workshop
      const app = { passkeyForAdmin: true } as const
      const scene = await startTenantApp(planner(app), SQLITE)
      const desk = { scene, executeQuery }

      // WHEN: an administrator signed in by password opens the list of jobs
      // THEN: she reads that a passkey is asked for and how to sign in again; a person of the app reads
      // whom to ask, and an administrator who used her passkey reads the jobs
      await expectPasskeyAskedFor(desk, page, PASSKEY_IN_ENGLISH)

      // WHEN: signing up opens a workshop there
      // THEN: she keeps the form, or the address to confirm, and reads the sentence beside it
      await scene.restart({ app: planner({ ...app, creation: 'sign-up' }) })
      await expectPasskeySaidBeside(desk, page, PASSKEY_IN_ENGLISH)

      // AND: the same in French
      await scene.restart({ app: planner({ ...app, french: {} }) })
      await expectPasskeyAskedFor(desk, page, PASSKEY_IN_FRENCH)
      await scene.restart({ app: planner({ ...app, creation: 'sign-up', french: {} }) })
      await expectPasskeySaidBeside(desk, page, PASSKEY_IN_FRENCH)
    }
  )
})

eachDialect('Regression', (dialect) => {
  test(
    'APP-AUTH-ORGANIZATION-PAGES-REGRESSION: a person signs up, opens her organisation, is removed, chooses another, and an app with its own two pages sees them used',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startTenantApp, executeQuery }) => {
      test.setTimeout(600_000)
      const env = { ...COUNTED, ...TWO_EACH, RATE_LIMIT_WINDOW_SECONDS: '1' }
      const scene = await startTenantApp(planner(MEMBERS_APP), {
        databaseEngine: dialect,
        people: [],
        env,
      })
      const desk = { scene, executeQuery }

      await test.step('APP-AUTH-ORGANIZATION-PAGES-027: no landing on them', async () => {
        await expectNoLandingOnThem()
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-010: one of none', async () => {
        await expectOpenedAndBack(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-011: what is asked', async () => {
        await expectRequiredFieldsAsked(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-013: mistakes', async () => {
        await expectMistakesToldInPlace(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-021: removed', async () => {
        await expectSentOnceRemoved(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-031: an API key', async () => {
        await expectKeyIsNobody(desk)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-001: chosen, and back', async () => {
        await expectBackWithTheRecords(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-002: the other pages that need one', async () => {
        await expectSentFromTheOthers(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-003: the pages that need none', async () => {
        await expectTheRestOpen(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-004: a visitor and staff', async () => {
        await expectNeitherSent(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-005: what the page lists', async () => {
        await expectHersListed(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-006: sent on', async () => {
        await expectSentOn(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-007: another site', async () => {
        await expectNoOtherSite(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-028: no longer open', async () => {
        await expectToldNoLongerOpen(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-029: signing in on the way', async () => {
        await expectWayBackThroughSignIn(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-008: the closed one', async () => {
        await expectClosedOneNamed(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-009: the only one closed', async () => {
        await expectOnlyOneClosed(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-017: another one', async () => {
        await expectAnotherOpened(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-022: reading alone', async () => {
        await expectReadingChangesNothing(desk, page)
      })

      const free = await test.step('Setup: what a page costs her', () =>
        expectNoStatementToDecide(desk))

      await test.step('Setup: the app open to sign-up, no table named', async () => {
        await scene.restart({ app: planner({ creation: 'sign-up', passkeyForAdmin: true }) })
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-012: the name alone', async () => {
        await expectNameAlone(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-014: an address to confirm', async () => {
        await expectAddressConfirmedFirst(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-033: a passkey, said beside', async () => {
        await expectPasskeySaidBeside(desk, page, PASSKEY_IN_ENGLISH)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-015: whom to ask', async () => {
        await scene.restart({
          app: planner({ guests: true, landsOnTheChoice: true, passkeyForAdmin: true }),
        })
        await expectToldWhomToAsk(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-033: a passkey, instead of whom to ask', async () => {
        await expectPasskeyAskedFor(desk, page, PASSKEY_IN_ENGLISH)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-016: sent to choose', async () => {
        await expectSentToChoose(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-025: a guest', async () => {
        await expectGuestNotSent(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-026: where a sign-in lands', async () => {
        await expectLandingOnTheChoice(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-032: the root as the landing', async () => {
        await scene.restart({ app: planner({ rootSendsOn: true }) })
        await expectRootIsNoCircle(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-018: pages of the app', async () => {
        await scene.restart({ app: planner({ creation: 'members', ownPages: true }) })
        await expectOwnPagesUsed(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-019: never to itself', async () => {
        await expectNeverSentToItself(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-023: in French', async () => {
        await scene.restart({ app: planner({ creation: 'members', french: WORKSHOP_WORDS }) })
        await expectFrench(desk, page)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-033: a passkey, in French', async () => {
        const app = { passkeyForAdmin: true, french: {} } as const
        await scene.restart({ app: planner(app) })
        await expectPasskeyAskedFor(desk, page, PASSKEY_IN_FRENCH)
        await scene.restart({ app: planner({ ...app, creation: 'sign-up' }) })
        await expectPasskeySaidBeside(desk, page, PASSKEY_IN_FRENCH)
      })

      const ofItsOwn = {
        databaseEngine: dialect,
        people: [],
        env,
        freshDatabase: true,
        stopPreviousFirst: true,
      } as const

      await test.step('APP-AUTH-ORGANIZATION-PAGES-013: a taken value, in English and in French', async () => {
        const app = { ...MEMBERS_APP, billedOnce: true }
        const other = await startTenantApp(planner(app), ofItsOwn)
        await expectTakenToldInPlace({ scene: other, executeQuery }, page, TAKEN_IN_ENGLISH)
        await other.restart({ app: planner({ ...app, french: {} }) })
        await expectTakenToldInPlace({ scene: other, executeQuery }, page, TAKEN_IN_FRENCH)
      })

      const plain = await test.step('Setup: a database of its own', async () => {
        const other = await startTenantApp(planner(STAFF_COMPLETE_APP), ofItsOwn)
        return { scene: other, executeQuery }
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-030: staff alone', async () => {
        await expectStaffAloneOpens(plain, page)
      })

      await test.step('Setup: the same without organisations', async () => {
        await plain.scene.restart({ app: PLAIN })
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-020: missing pages', async () => {
        await expectBothMissing(plain)
      })

      await test.step('APP-AUTH-ORGANIZATION-PAGES-024: nothing to decide', async () => {
        await expectNothingWithoutThem(plain, free)
      })
    }
  )
})
