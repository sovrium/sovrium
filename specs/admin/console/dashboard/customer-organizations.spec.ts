/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { refuseByteDelete } from '@/specs/account/_local-store'
import { items, itemTitled, itemTitles, listNamed, openTargetOf } from '@/specs/admin/_items'
import {
  attachPlan,
  CONFIRMATION_MINUTES,
  datedAt,
  joinersOffice,
  officeAskingForPasskeys,
  officeOfOneCompany,
  officeOnAFolder,
  openedMinutesAgo,
  seatMany,
  standingOf,
} from '@/specs/admin/organizations/_joiners-office'
import { expect, test } from '@/specs/fixtures'
import {
  PASSKEY_SERVER_ENV,
  registerPasskeyFromAccountPage,
  signInWithPasskey,
} from '@/specs/fixtures/passkeys'
import { addVirtualAuthenticator } from '@/specs/fixtures/webauthn'
import { settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import { recordAnswers } from '@/specs/helpers/first-answers'
import { readJson } from '@/specs/helpers/two-organizations'
import {
  anyDialog,
  cellUnder,
  countDocumentLoads,
  dialogNamed,
  expectAllTranslated,
  expectWithinScreen,
  factOf,
  onDay,
  openConsole,
  PHONE,
  readIn,
  speakFrenchTo,
  statementsOf,
  surface,
  wordsOf,
} from './_customer-organizations'
import type { OfficeOnAFolder } from '@/specs/admin/organizations/_joiners-office'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the customers of an app, on their page of the console
 *
 * User Story: US-ADMIN-CONSOLE-DASHBOARD-CUSTOMER-ORGANIZATIONS
 * Source: docs/user-stories/as-business-admin/admin/console/dashboard/customer-organizations.md
 * Decision: DEC-2065 (points 21 to 23, 25, 27)
 *
 * In two steps: the list, the facts of one and the opening (001 to 009, 017, 020), then its
 * people, closing, erasing and naming an owner (010 to 016, 021), with 018 and
 * 019, which read all of it.
 *
 * What the routes answer is `specs/admin/organizations/customer-organizations.spec.ts`; here is
 * what the operator sees and does.
 *
 * In process: one engine, and no second one to compare with.
 *
 * Every helper opens customers of its own, by names of its own, so the
 * regression plays them all in one office.
 */

test.use({ serverMode: 'inprocess' })

const LIST = '/_admin/organizations'
/** How many the list holds at once, as every list of the console does. */
const PER_PAGE = 25
/** The page that draws who reaches what. */
const ACCESS = '/_admin/organisation'

interface Office {
  readonly scene: TenantScene
  readonly page: Page
  readonly executeQuery: ExecuteQueryFn
}

interface Customer extends SceneOrganization {
  readonly owners: readonly ScenePerson[]
  readonly members: readonly ScenePerson[]
}

/** Write a customer, its people each at work in it, and the record that describes it. */
const aCustomer = async (
  scene: TenantScene,
  name: string,
  { owners, members = [] }: { owners: readonly string[]; members?: readonly string[] }
): Promise<Customer> => {
  const signUp = (labels: readonly string[]) =>
    Promise.all(labels.map((label) => scene.addPerson(label)))
  const people = { owners: await signUp(owners), members: await signUp(members) }
  const organization = await scene.createOrganization(name, [
    ...people.owners.map((person) => [person, 'owner'] as const),
    ...people.members.map((person) => [person, 'member'] as const),
  ])
  const record = { legal_name: `${name} Limited`, town: 'Brindle' }
  await scene.seedRecord('customers', record, organization)
  for (const person of [...people.owners, ...people.members]) {
    await scene.workIn(person, organization)
  }
  return { ...organization, ...people }
}

const addressOf = ({ id }: Pick<SceneOrganization, 'id'>): string => `${LIST}/${id}`

const customers = (page: Page): Locator => listNamed(surface(page), 'Organisations')
const lineOf = (page: Page, name: string): Locator => itemTitled(customers(page), name)

/** The number of organisations the page says it has, all of them on one page. */
const saysHowMany = (page: Page, count: number): Promise<void> =>
  expect(
    surface(page).getByText(count === 1 ? '1 organisation' : `${count} organisations`, {
      exact: true,
    })
  ).toBeVisible()

const pagerOf = (page: Page): Locator =>
  surface(page).locator('[data-slot="data-table-pagination"]')

/** The first page of more than one: how far it goes, and out of how many. */
const saysItsFirstPage = async (page: Page, count: number): Promise<void> => {
  expect(count, 'more than one page').toBeGreaterThan(PER_PAGE)
  await expect(items(customers(page))).toHaveCount(PER_PAGE)
  const range = `1\u2013${PER_PAGE} of ${count}`
  await expect(pagerOf(page).getByText(range, { exact: true })).toBeVisible()
  await expect(pagerOf(page).getByRole('button', { name: 'Next page' })).toBeEnabled()
}

/** The number the database has, by the list staff already read. */
const howMany = async (request: APIRequestContext, query = ''): Promise<number> =>
  (await readJson<{ readonly total: number }>(request, `/api/admin/organizations?limit=1${query}`))
    .total

const openList = async ({ scene, page }: Office): Promise<void> => {
  await scene.showPageAs(scene.people.admin)
  await openConsole(page, LIST)
  await expect(items(customers(page)).first()).toBeVisible()
}

const openPageOf = async ({ scene, page }: Office, organization: SceneOrganization) => {
  await scene.showPageAs(scene.people.admin)
  await openConsole(page, addressOf(organization))
  await expect(factOf(page, 'State')).toBeVisible()
}

const act = (page: Page, name: 'Close' | 'Erase'): Locator =>
  surface(page).getByRole('button', { name, exact: true })

/** The dialog of an act, its organisation named and typed. */
const typeItsName = async (page: Page, title: string, name: string): Promise<Locator> => {
  const dialog = dialogNamed(page, title)
  await dialog.getByRole('textbox', { name: `Type ${name} to confirm` }).fill(name)
  return dialog
}

const closeFromPage = async (page: Page, { name }: SceneOrganization): Promise<void> => {
  await act(page, 'Close').click()
  const dialog = await typeItsName(page, `Close ${name}?`, name)
  await dialog.getByRole('button', { name: 'Close it' }).click()
}

const eraseFromPage = async (page: Page, { name }: SceneOrganization): Promise<void> => {
  await act(page, 'Erase').click()
  const dialog = await typeItsName(page, `Erase ${name} for good?`, name)
  await dialog.getByRole('button', { name: 'Erase it' }).click()
}

const closedByItsOwner = (scene: TenantScene, customer: Customer): Promise<string> =>
  scene.underTest.close(customer.owners[0]!, customer)

// ─── First step: the list, the facts of one, opening one ────────────────────

/** 001 */
const expectListed = async (office: Office): Promise<void> => {
  const { scene, page, executeQuery } = office
  const { request } = scene.people.admin
  const brindle = await aCustomer(scene, 'Brindle Joinery', {
    owners: ['nora-brindle', 'ines-brindle'],
    members: ['otto-brindle'],
  })
  const sable = await aCustomer(scene, 'Sable Interiors', { owners: ['iris-sable'] })
  await closedByItsOwner(scene, sable)
  await datedAt(scene, executeQuery, brindle, { opened: '2026-03-12T12:00:00Z' })
  await datedAt(scene, executeQuery, sable, {
    opened: '2026-04-02T12:00:00Z',
    closed: '2026-12-08T12:00:00Z',
  })
  const { organizations } = await readJson<{
    readonly organizations: readonly { readonly id: string; readonly owners: readonly string[] }[]
  }>(request, '/api/admin/organizations')
  const [first, second] = organizations.find(({ id }) => id === brindle.id)!.owners

  await openList(office)

  const open = lineOf(page, 'Brindle Joinery')
  await expect(await cellUnder(open, 'State')).toHaveText('Open')
  await expect(await cellUnder(open, 'People')).toHaveText('3')
  await expect(await cellUnder(open, 'Owners')).toHaveText(`${first}, 1 more`)
  await expect(await cellUnder(open, 'Owners')).not.toContainText(second!)
  await expect(await cellUnder(open, 'Opened')).toHaveText(onDay(12, 'Mar', 2026))
  await expect(await cellUnder(open, 'Closed')).not.toHaveText(/\d/)
  const closed = lineOf(page, 'Sable Interiors')
  await expect(await cellUnder(closed, 'State')).toHaveText('Closed')
  await expect(await cellUnder(closed, 'Owners')).toHaveText(sable.owners[0]!.email)
  await expect(await cellUnder(closed, 'Opened')).toHaveText(onDay(2, 'Apr', 2026))
  await expect(await cellUnder(closed, 'Closed')).toHaveText(onDay(8, 'Dec', 2026))
  await saysHowMany(page, await howMany(request))
}

/** 002 */
const expectMarked = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const larch = await aCustomer(scene, 'Larch Cabinets', { owners: ['lena-larch'] })
  await closedByItsOwner(scene, larch)
  await scene.underTest.erase(larch)
  const ruston = await scene.createOrganization('Ruston Glass', [])

  await openList(office)

  await expect(await cellUnder(lineOf(page, ruston.name), 'Owners')).toHaveText('No owner')
  const erased = lineOf(page, 'Name erased').first()
  await expect(await cellUnder(erased, 'State')).toHaveText('Erased')
  await expect(await cellUnder(erased, 'Owners'), 'nobody owns it any more').not.toContainText('@')
  await expect(await cellUnder(erased, 'Owners')).not.toContainText('No owner')
  await expect(page.locator('body')).not.toContainText('Larch Cabinets')
}

/** 003 */
const expectNarrowed = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const { request } = scene.people.admin
  await scene.createOrganization('Copperhill Roofing', [])
  const slates = await aCustomer(scene, 'Copperhill Slates', { owners: ['felix-copperhill'] })
  await closedByItsOwner(scene, slates)
  await openList(office)
  const search = surface(page).getByRole('searchbox', { name: 'Find an organisation' })
  const state = surface(page).getByRole('combobox', { name: /state/i })
  const titles = itemTitles(customers(page))

  // By its name.
  await search.fill('copperhill')
  await saysHowMany(page, 2)
  await expect(titles).toHaveCount(2)
  await expect(titles.filter({ hasNotText: 'Copperhill' })).toHaveCount(0)

  // By its state, alone.
  await search.fill('')
  await expect(state.locator('option')).toHaveText(['All states', 'Open', 'Closed', 'Erased'])
  await state.selectOption({ label: 'Closed' })
  await saysHowMany(page, await howMany(request, '&status=closed'))
  await expect(lineOf(page, 'Copperhill Slates')).toBeVisible()
  await expect(lineOf(page, 'Copperhill Roofing')).toHaveCount(0)

  // Both, and the address says so to whoever opens it.
  await search.fill('copperhill')
  await saysHowMany(page, 1)
  await expect(titles).toHaveText(['Copperhill Slates'])
  await expect.poll(() => new URL(page.url()).search).toMatch(/copperhill/i)
  await openConsole(page, page.url())
  await expect(search).toHaveValue('copperhill')
  await expect(state.locator('option:checked')).toHaveText('Closed')
  await expect(titles).toHaveText(['Copperhill Slates'])
  await saysHowMany(page, 1)
}

/** 004 */
const expectOneOpened = async (office: Office): Promise<void> => {
  const { scene, page, executeQuery } = office
  const penrose = await aCustomer(scene, 'Penrose Gardens', {
    owners: ['ada-penrose', 'ivo-penrose'],
    members: ['ruth-penrose'],
  })
  await datedAt(scene, executeQuery, penrose, { opened: '2026-05-05T12:00:00Z' })
  const [record] = await scene.rows('customers', { legal_name: 'Penrose Gardens Limited' })
  await openList(office)

  await openTargetOf(lineOf(page, 'Penrose Gardens')).click()

  await expect(page).toHaveURL(new RegExp(`${addressOf(penrose)}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Penrose Gardens' })).toBeVisible()
  await expect(factOf(page, 'State')).toHaveText('Open')
  await expect(factOf(page, 'People')).toHaveText('3')
  await expect(factOf(page, 'Owners')).toHaveText('2')
  await expect(factOf(page, 'Opened')).toHaveText(onDay(5, 'May', 2026))
  const describing = surface(page).getByRole('link', { name: 'Penrose Gardens Limited' })
  await expect(describing).toHaveAttribute('href', `/_admin/records/customers/${record!['id']}`)
}

/** 005, in an app whose organisations have no table. */
const expectNoDescribingLink = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const harrow = await scene.createOrganization('Harrow Shopfitting', [])
  await openPageOf(office, harrow)
  await expect(factOf(page, 'State')).toHaveText('Open')
  await expect(factOf(page, 'Customer record')).toHaveCount(0)
  await expect(surface(page).locator('a[href*="/_admin/records"]')).toHaveCount(0)
}

/** The same office, naming no table for its customers. */
const officeWithoutATable = () => {
  const office = joinersOffice()
  return {
    ...office,
    auth: {
      ...office.auth!,
      organizations: { creation: 'staff' as const, sharedTables: ['price_list'] },
    },
  }
}

const openingForm = async (page: Page): Promise<Locator> => {
  await surface(page).getByRole('button', { name: 'Open an organisation' }).click()
  return dialogNamed(page, 'Open an organisation')
}

const NAME_OF_IT = 'Organisation name'
const ITS_OWNER = /^Owner.s email address/
/** The one field `customers` requires. */
const LEGAL_NAME = /legal.?name/i

/** 006 */
const expectOneOpenedForSomebody = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const hugo = await scene.addPerson('hugo-garstang')
  await openList(office)
  const before = await howMany(scene.people.admin.request)
  const documents = countDocumentLoads(page)

  const form = await openingForm(page)
  await form.getByRole('textbox', { name: NAME_OF_IT }).fill('Garstang Glass')
  await form.getByRole('textbox', { name: ITS_OWNER }).fill(hugo.email)
  await form.getByRole('textbox', { name: LEGAL_NAME }).fill('Garstang Glass Limited')
  await form.getByRole('button', { name: 'Open it' }).click()

  await expect(form).toHaveCount(0)
  await expect(lineOf(page, 'Garstang Glass')).toBeVisible()
  await expect(await cellUnder(lineOf(page, 'Garstang Glass'), 'Owners')).toHaveText(hugo.email)
  await saysHowMany(page, before + 1)
  expect(documents.loads(), 'documents loaded').toBe(0)
  expect(await scene.rows('customers', { legal_name: 'Garstang Glass Limited' })).toHaveLength(1)
  // Her session is the one she had before: she is at work without choosing anything.
  const title = 'Shop window, Garstang'
  const written = await hugo.request.post('/api/tables/jobs/records', {
    data: { fields: { title } },
  })
  expect(written.status(), await written.text()).toBe(201)
}

/** 007 */
const expectRefusedUnderItsField = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const petra = await scene.addPerson('petra-leyland')
  const { request } = scene.people.admin
  await openList(office)
  const before = [await howMany(request), (await scene.rows('customers')).length]

  const form = await openingForm(page)
  const field = (name: string | RegExp) => form.getByRole('textbox', { name })
  await field(NAME_OF_IT).fill('Leyland Doors')
  await field(ITS_OWNER).fill(scene.address('nobody-yet'))
  await field(LEGAL_NAME).fill('Leyland Doors Limited')
  await form.getByRole('button', { name: 'Open it' }).click()
  await expect(field(ITS_OWNER), 'nobody has this address').toHaveAttribute('aria-invalid', 'true')
  await expect(field(ITS_OWNER)).toHaveAccessibleDescription(/account/i)
  await expect(field(LEGAL_NAME)).not.toHaveAttribute('aria-invalid', 'true')

  await field(ITS_OWNER).fill(petra.email)
  await field(LEGAL_NAME).fill('')
  await form.getByRole('button', { name: 'Open it' }).click()
  await expect(field(LEGAL_NAME), 'it is required').toHaveAttribute('aria-invalid', 'true')
  await expect(field(LEGAL_NAME)).toHaveAccessibleDescription(/\S/)
  await expect(field(ITS_OWNER)).not.toHaveAttribute('aria-invalid', 'true')

  expect([await howMany(request), (await scene.rows('customers')).length], 'opened').toEqual(before)
}

/** 007, a value another customer has: told under its field, in the language she reads. */
const expectTakenToldUnderItsField = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const { admin } = scene.people
  const buckden = await aCustomer(scene, 'Buckden Floors', { owners: ['cleo-buckden'] })
  const opener = await scene.addPerson('jude-buckden')
  const before = await howMany(admin.request)

  const expectTold = async (words: {
    readonly open: string
    readonly name: string
    readonly owner: RegExp
    readonly submit: string
    readonly taken: string
  }): Promise<void> => {
    await openList(office)
    await surface(page).getByRole('button', { name: words.open }).click()
    const form = dialogNamed(page, words.open)
    const field = (name: string | RegExp) => form.getByRole('textbox', { name })
    await field(words.name).fill('Buckden Carpets')
    await field(words.owner).fill(opener.email)
    await field(LEGAL_NAME).fill('Buckden Floors Limited')
    await form.getByRole('button', { name: words.submit }).click()
    await expect(field(LEGAL_NAME)).toHaveAttribute('aria-invalid', 'true')
    await expect(field(LEGAL_NAME)).toHaveAccessibleDescription(words.taken)
    await expect(form.getByText(words.taken), 'said once').toHaveCount(1)
    await expect(field(words.owner)).not.toHaveAttribute('aria-invalid', 'true')
    await expect(form, 'not whose it is').not.toContainText(buckden.owners[0]!.email)
    expect(await howMany(admin.request), 'opened').toBe(before)
  }

  await expectTold({
    open: 'Open an organisation',
    name: NAME_OF_IT,
    owner: ITS_OWNER,
    submit: 'Open it',
    taken: 'Legal Name is already in use',
  })
  await speakFrenchTo(admin)
  try {
    await expectTold({
      open: 'Ouvrir une organisation',
      name: 'Nom de l\u2019organisation',
      owner: /^Adresse e-mail du propri\u00e9taire/,
      submit: 'L\u2019ouvrir',
      taken: 'Le champ Legal Name contient une valeur d\u00e9j\u00e0 utilis\u00e9e',
    })
  } finally {
    await readIn(admin, 'en-US')
  }
}

const menuLine = (page: Page, address: string): Locator =>
  page.getByTestId('admin-sidebar').locator(`a[href="${address}"]`)

/** 008, in an app that has organisations. */
const expectItsLineInTheMenu = async ({ scene, page }: Office): Promise<void> => {
  await scene.showPageAs(scene.people.admin)
  await openConsole(page, LIST)
  await expect(menuLine(page, LIST)).toHaveText('Organisations')
}

/** 008, in an app that serves one company. */
const expectNoPageNoLine = async (page: Page): Promise<void> => {
  await openConsole(page, '/_admin')
  await expect(menuLine(page, '/_admin/users'), 'the menu is drawn').toHaveCount(1)
  await expect(menuLine(page, LIST)).toHaveCount(0)
  const answer = await page.goto(LIST)
  expect(answer?.status(), 'the page').toBe(404)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
}

/** 009 */
const expectCalledAccess = async (page: Page): Promise<void> => {
  await openConsole(page, ACCESS)
  await expect(menuLine(page, ACCESS)).toHaveText('Access')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Access')
  await expect(page).toHaveTitle(/Access/)
  await expect(page).not.toHaveTitle(/Organisation/)
}

// ─── Second step: its people, closing it, erasing it ────────────────────────

/** 010 */
const expectItsPeople = async (office: Office): Promise<void> => {
  const { scene, page, executeQuery } = office
  const crowded = await aCustomer(scene, 'Abbey Scaffolding', {
    owners: ['zara-abbey', 'yann-abbey'],
  })
  await seatMany(scene, executeQuery, crowded, 60)
  await openPageOf(office, crowded)
  await expect(factOf(page, 'People')).toHaveText('62')

  const people = listNamed(surface(page), 'People')
  const lines = items(people)
  await expect(lines.first()).toBeVisible()
  // Owners first, though every other name comes before theirs.
  for (const at of [0, 1]) {
    await expect(await cellUnder(lines.nth(at), 'Role')).toHaveText('Owner')
  }
  await expect(await cellUnder(lines.nth(2), 'Role')).toHaveText('Member')
  const zara = lines.filter({ hasText: crowded.owners[0]!.email })
  await expect(await cellUnder(zara, 'Name')).toHaveText(crowded.owners[0]!.name)
  await expect(await cellUnder(zara, 'Email')).toHaveText(crowded.owners[0]!.email)
  await expect(await cellUnder(zara, 'Joined')).toHaveText(/\b20\d\d\b/)

  await expect(lines, 'one page of them').toHaveCount(PER_PAGE)
  await expect(people).not.toContainText('crew-59@example.com')
  const next = pagerOf(page).getByRole('button', { name: 'Next page' })
  for (const range of ['1\u201325 of 62', '26\u201350 of 62', '51\u201362 of 62']) {
    await expect(pagerOf(page).getByText(range, { exact: true })).toBeVisible()
    if (await next.isEnabled()) await next.click()
  }
  await expect(lines).toHaveCount(12)
  await expect(people).toContainText('crew-59@example.com')
}

/** 011 */
const expectClosedInPlace = async (office: Office): Promise<void> => {
  const { scene, page, executeQuery } = office
  const kiln = await aCustomer(scene, 'Kiln Street Doors', {
    owners: ['mona-kiln'],
    members: ['theo-kiln'],
  })
  await datedAt(scene, executeQuery, kiln, { opened: '2026-03-12T12:00:00Z' })
  await openPageOf(office, kiln)
  const documents = countDocumentLoads(page)

  await act(page, 'Close').click()
  const dialog = dialogNamed(page, 'Close Kiln Street Doors?')
  await expect(dialog).toContainText('Access ends at once for 2 people, ')
  const confirm = dialog.getByRole('button', { name: 'Close it' })
  await expect(confirm, 'nothing typed').toBeDisabled()
  const typed = dialog.getByRole('textbox', { name: 'Type Kiln Street Doors to confirm' })
  await typed.fill('Kiln Street')
  await expect(confirm, 'half its name').toBeDisabled()
  await typed.fill('Kiln Street Doors')
  await confirm.click()

  await expect(dialog).toHaveCount(0)
  await expect(factOf(page, 'State')).toHaveText('Closed')
  await expect(factOf(page, 'Closed')).toHaveText(/\b20\d\d\b/)
  await expect(act(page, 'Close')).toHaveCount(0)
  await expect(act(page, 'Erase')).toBeEnabled()
  expect(documents.loads(), 'documents loaded').toBe(0)
  expect(await standingOf(scene, kiln)).toBe('closed')

  // Renamed since her page was drawn: the name she types is no longer its own.
  const tarn = await aCustomer(scene, 'Tarn Cabinets', { owners: ['iris-tarn'] })
  await openPageOf(office, tarn)
  const renamed = await tarn.owners[0]!.request.patch(`/api/organizations/${tarn.id}`, {
    data: { name: 'Tarn Kitchens' },
  })
  expect(renamed.status(), await renamed.text()).toBe(200)
  await closeFromPage(page, tarn)
  await expect(told(page)).toHaveText(
    'That is not the name this organisation has now. Check it, then ask again.'
  )
  expect(await standingOf(scene, tarn), 'by its former name').toBe('open')

  // One person is one person.
  const roofing = await aCustomer(scene, 'Bramall Roofing', { owners: ['abel-bramall'] })
  await openPageOf(office, roofing)
  await act(page, 'Close').click()
  await expect(dialogNamed(page, 'Close Bramall Roofing?')).toContainText(
    'Access ends at once for 1 person, '
  )
}

/** 012 */
const expectEraseOffWhileOpen = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const abbot = await scene.createOrganization('Abbot Fencing', [])
  await openPageOf(office, abbot)
  await expect(act(page, 'Close')).toBeEnabled()
  await expect(act(page, 'Erase')).toBeDisabled()
  await expect(surface(page)).toContainText('Possible once it is closed.')
}

/** Keep an erasure from reaching the server until told, and count those asked for. */
const holdErasing = async (
  page: Page
): Promise<{ readonly asked: () => number; readonly letGo: () => void }> => {
  const gate = Promise.withResolvers<void>()
  const seen = { asked: 0 }
  await page.route('**/api/admin/organizations/*/erase', async (route) => {
    seen.asked += 1
    await gate.promise
    await route.fallback()
  })
  return { asked: () => seen.asked, letGo: () => gate.resolve() }
}

/** 013 */
const expectErasedInPlace = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const mill = await aCustomer(scene, 'Mill Lane Stairs', { owners: ['gwen-mill'] })
  const job = await scene.seedRecord('jobs', { title: 'Oak staircase, Mill Lane' }, mill)
  await closedByItsOwner(scene, mill)
  await openPageOf(office, mill)
  const documents = countDocumentLoads(page)

  await act(page, 'Erase').click()
  const dialog = dialogNamed(page, 'Erase Mill Lane Stairs for good?')
  await expect(dialog, 'what goes').toContainText(/records, files/i)
  await expect(dialog, 'what stays').toContainText(/\blaw\b/i)
  const confirm = dialog.getByRole('button', { name: 'Erase it' })
  await expect(confirm, 'nothing typed').toBeDisabled()
  await dialog.getByRole('textbox', { name: /^Type / }).fill('Mill Lane Stairs')
  const { asked, letGo } = await holdErasing(page)
  await confirm.click()

  // On its way: the button says so and takes no second press, and the page stays readable.
  // It keeps the keyboard, so a press does reach it: two frames leave a question time to open.
  const busy = surface(page).getByRole('button', { name: 'Erasing\u2026' })
  await expect(busy).toBeDisabled()
  await busy.press('Enter')
  await expect(busy, 'the press reached it').toBeFocused()
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )
  await expect(anyDialog(page)).toHaveCount(0)
  await expect(factOf(page, 'State')).toHaveText('Closed')
  letGo()

  await expect(page.getByRole('heading', { level: 1, name: 'Name erased' })).toBeVisible()
  await expect(factOf(page, 'State')).toHaveText('Erased')
  await expect(act(page, 'Close')).toHaveCount(0)
  await expect(act(page, 'Erase')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('Mill Lane Stairs')
  await expect(page.locator('body'), 'nor who belonged to it').not.toContainText(
    mill.owners[0]!.email
  )
  expect(asked(), 'asked once').toBe(1)
  expect(documents.loads(), 'documents loaded').toBe(0)
  expect(await scene.rows('jobs', { id: Number(job) })).toEqual([])
}

/** What the page itself says when an erasure stops: a line that stays, no passing message. */
const told = (page: Page): Locator => surface(page).getByRole('alert')

/** 014, held by the records of another, then by files the store keeps. */
const expectHeldThenFinished = async (
  office: Office,
  { folder }: Pick<OfficeOnAFolder, 'folder'>
): Promise<void> => {
  const { scene, page } = office
  const chorley = await aCustomer(scene, 'Chorley Beams', { owners: ['dora-chorley'] })
  const job = await scene.seedRecord('jobs', { title: 'Oak beams, Chorley' }, chorley)
  for (const reference of ['Q-2026-08', 'Q-2026-09']) {
    await scene.seedRecord('quotes', { reference, job: Number(job) }, scene.organizations.b)
  }
  await closedByItsOwner(scene, chorley)
  await openPageOf(office, chorley)
  await eraseFromPage(page, chorley)
  await expect(told(page), 'what holds it').toHaveText(
    'Not erased. 2 records of quotes (job) belong to other organisations but are linked to records of this one. Link them to a record of their own organisation, then erase again. Nothing was deleted.'
  )
  // It is still there while she reads the rest of the page, and she may ask again from it.
  await expect(act(page, 'Erase'), 'to ask again').toBeEnabled()
  await act(page, 'Erase').click()
  await expect(dialogNamed(page, 'Erase Chorley Beams for good?')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(told(page)).toContainText('quotes')
  expect(await scene.rows('jobs', { id: Number(job) }), 'nothing is deleted').toHaveLength(1)

  const preston = await aCustomer(scene, 'Preston Sashes', { owners: ['nell-preston'] })
  const sashes = await scene.seedRecord('jobs', { title: 'Sash windows, Preston' }, preston)
  const key = await attachPlan(preston.owners[0]!, sashes, 'Four sashes, box frames')
  await closedByItsOwner(scene, preston)
  const storeAnswers = await refuseByteDelete(folder, key)
  await openPageOf(office, preston)
  await eraseFromPage(page, preston)
  await expect(told(page), 'what is left').toHaveText(
    'Almost done: 1 file is left. The storage did not delete it, or a server is still storing or replacing it. Its records are gone. Erase again later to finish.'
  )
  await storeAnswers()
  // From the same page: it is not opened again.
  await eraseFromPage(page, preston)
  await expect(page.getByRole('heading', { level: 1, name: 'Name erased' })).toBeVisible()
  await expect(told(page), 'nothing holds it any more').toHaveCount(0)
  expect(await standingOf(scene, preston)).toBe('erased')
}

/** 014, held by a store the settings do not reach. */
const expectHeldByAStore = async (
  office: Office,
  { keepFilesIn }: Pick<OfficeOnAFolder, 'keepFilesIn'>
): Promise<void> => {
  const { scene, page } = office
  const lytham = await aCustomer(scene, 'Lytham Counters', { owners: ['saul-lytham'] })
  const job = await scene.seedRecord('jobs', { title: 'Counter, Lytham' }, lytham)
  const key = await attachPlan(lytham.owners[0]!, job, 'Three metres, beech top')
  const [stored] = await scene.rows('system.file_storage_metadata', { key })
  await closedByItsOwner(scene, lytham)
  await keepFilesIn('an empty one')

  await openPageOf(office, lytham)
  await eraseFromPage(page, lytham)
  await expect(told(page)).toHaveText(
    `Not erased. Its files are kept in \u201c${String(stored!['store'])}\u201d, which the storage settings in force do not reach. Use the settings those files were stored with, then erase again. Nothing was deleted.`
  )
  await keepFilesIn('the folder')
  await openPageOf(office, lytham)
  await expect(act(page, 'Erase'), 'to ask again').toBeEnabled()
  expect(await standingOf(scene, lytham), 'nothing is deleted').toBe('closed')
}

/** An administrator who opened the console with the passkey her computer holds. */
const signInByPasskey = async ({ scene, page }: Office): Promise<void> => {
  await scene.showPageAs(scene.people.admin)
  await addVirtualAuthenticator(page)
  await registerPasskeyFromAccountPage(page)
  await page.context().clearCookies()
  await signInWithPasskey(page)
}

/** Have her device answer the next request for a passkey as one that could not confirm her. */
const failThePasskeyOnce = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const { credentials } = navigator
    Object.defineProperty(credentials, 'get', {
      configurable: true,
      value: () => {
        Reflect.deleteProperty(credentials, 'get')
        return Promise.reject(new DOMException('Not confirmed', 'NotAllowedError'))
      },
    })
  })

/** What a test reads of a device made to wait, and tells it. */
interface HeldDevice {
  answered: boolean
  signal: AbortSignal | undefined
  confirm: () => void
}

/**
 * Have her device confirm the next request for a passkey only when told: her
 * own passkey answers it, and the page is not given the answer before.
 */
const holdThePasskeyOnce = async (page: Page) => {
  await page.evaluate(() => {
    const { credentials } = navigator
    const gate = Promise.withResolvers<void>()
    const device: HeldDevice = { answered: false, signal: undefined, confirm: gate.resolve }
    Object.assign(window, { heldDevice: device })
    Object.defineProperty(credentials, 'get', {
      configurable: true,
      value: async ({ publicKey, signal }: CredentialRequestOptions) => {
        Reflect.deleteProperty(credentials, 'get')
        device.signal = signal
        const answer = await credentials.get({ publicKey })
        device.answered = true
        await gate.promise
        return answer
      },
    })
  })
  const read = <Value>(from: (device: HeldDevice) => Value): Promise<Value> =>
    page
      .evaluateHandle(() => (window as unknown as { heldDevice: HeldDevice }).heldDevice)
      .then((device) => device.evaluate(from as (device: HeldDevice) => unknown) as Promise<Value>)
  return {
    waits: () => expect.poll(() => read(({ answered }) => answered), 'her device').toBe(true),
    withdrawn: () => read(({ signal }) => signal?.aborted === true),
    confirms: () => read(({ confirm }) => confirm()),
  }
}

/** The writes the page sends from now on to an address ending so. */
const countSent = (page: Page, ending: string): { readonly sent: () => number } => {
  const seen = { sent: 0 }
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith(ending)) {
      seen.sent += 1
    }
  })
  return { sent: () => seen.sent }
}

/** 015, the page left while the question stands. */
const expectQuestionGoneWithItsPage = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const { a } = scene.organizations
  await openConsole(page, LIST)
  const documents = countDocumentLoads(page)
  const closing = countSent(page, `${a.id}/close`)
  await openTargetOf(lineOf(page, a.name)).click()
  await expect(factOf(page, 'State')).toHaveText('Open')
  await closeFromPage(page, a)
  await expect(dialogNamed(page, 'Confirm it is you')).toBeVisible()

  await page.goBack()

  await expect(page).toHaveURL(new RegExp(`${LIST}$`))
  await expect(anyDialog(page), 'the question goes with its page').toHaveCount(0)
  await expect(lineOf(page, a.name)).toBeVisible()
  expect(documents.loads(), 'the same document all along').toBe(0)
  expect(closing.sent(), 'the refused one, and no other').toBe(1)
  expect(await standingOf(scene, a), 'left').toBe('open')
}

/** 015 */
const expectPasskeyAfterTheName = async (office: Office): Promise<void> => {
  const { scene, page, executeQuery } = office
  const { a } = scene.organizations
  await openedMinutesAgo(scene, executeQuery, scene.people.admin, CONFIRMATION_MINUTES + 1)
  await expectQuestionGoneWithItsPage(office)
  await openConsole(page, addressOf(a))
  const asked = dialogNamed(page, 'Confirm it is you')

  // Declined: the page is where it was.
  await closeFromPage(page, a)
  await expect(asked).toBeVisible()
  await asked.getByRole('button', { name: 'Cancel' }).click()
  await expect(asked).toHaveCount(0)
  await expect(factOf(page, 'State')).toHaveText('Open')
  expect(await standingOf(scene, a), 'declined').toBe('open')
  await page.reload()

  // Declined while her device asks: it is told so, and what it confirms after that counts for
  // nothing, so the next act asks her again.
  const proving = countSent(page, '/passkey/verify-authentication')
  await closeFromPage(page, a)
  await expect(asked).toBeVisible()
  const device = await holdThePasskeyOnce(page)
  await asked.getByRole('button', { name: 'Use my passkey' }).click()
  await device.waits()
  await asked.getByRole('button', { name: 'Cancel' }).click()
  await expect(asked).toHaveCount(0)
  expect(await device.withdrawn(), 'her device is no longer asked').toBe(true)
  await device.confirms()
  await closeFromPage(page, a)
  await expect(asked, 'asked again').toBeVisible()
  expect(proving.sent(), 'nothing proved she was there').toBe(0)
  expect(await standingOf(scene, a), 'declined while her device asked').toBe('open')

  // Not confirmed by her device: the question stays, and says so.
  await failThePasskeyOnce(page)
  await asked.getByRole('button', { name: 'Use my passkey' }).click()
  await expect(asked.getByRole('alert')).toContainText(
    'Your passkey was not confirmed. Nothing changed.'
  )
  expect(await standingOf(scene, a), 'not confirmed').toBe('open')

  // Given, from there: nothing is typed a second time.
  await asked.getByRole('button', { name: 'Use my passkey' }).click()
  await expect(factOf(page, 'State')).toHaveText('Closed')
  await expect(anyDialog(page)).toHaveCount(0)
  expect(await standingOf(scene, a), 'given').toBe('closed')
}

/** 016 */
const expectReadOnlyStaffOfferedNothing = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const station = await aCustomer(scene, 'Station Road Signs', { owners: ['bea-station'] })
  await openPageOf(office, station)
  await expect(act(page, 'Close'), 'an administrator').toBeVisible()
  await expect(act(page, 'Erase'), 'an administrator').toBeVisible()

  await scene.showPageAs(await scene.addPerson('auditor', { appRole: 'admin-viewer' }))
  await openConsole(page, LIST)
  await surface(page).getByRole('searchbox', { name: 'Find an organisation' }).fill(station.name)
  await expect(lineOf(page, station.name), 'the list').toBeVisible()
  await openConsole(page, addressOf(station))
  await expect(factOf(page, 'State')).toHaveText('Open')
  await expect(listNamed(surface(page), 'People')).toContainText(station.owners[0]!.email)
  await expect(act(page, 'Close')).toHaveCount(0)
  await expect(act(page, 'Erase')).toHaveCount(0)
}

const makeOwner = (page: Page): Locator =>
  surface(page).getByRole('button', { name: 'Make owner', exact: true })

const peopleOf = (page: Page): Locator => listNamed(surface(page), 'People')

/** Name one of its people its owner, by the button on her line. */
const nameOwner = async (page: Page, person: ScenePerson): Promise<void> => {
  await items(peopleOf(page))
    .filter({ hasText: person.email })
    .getByRole('button', { name: 'Make owner', exact: true })
    .click()
  const dialog = dialogNamed(page, `Make ${person.name} the owner?`)
  await expect(dialog).toContainText(person.email)
  await expect(dialog.getByRole('textbox'), 'nothing to type').toHaveCount(0)
  await dialog.getByRole('button', { name: 'Make owner' }).click()
  await expect(dialog).toHaveCount(0)
}

/** 021 */
const expectAnOwnerNamed = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const { admin } = scene.people
  const CHOOSE = 'Choose one of its people below.'
  const ruston = await aCustomer(scene, 'Ruston Joinery Works', {
    owners: [],
    members: ['amy-ruston', 'hugo-ruston', 'lena-ruston'],
  })
  const [amy, hugo] = ruston.members as [ScenePerson, ScenePerson]
  await openPageOf(office, ruston)
  await expect(surface(page)).toContainText(CHOOSE)
  await expect(factOf(page, 'Owners')).toHaveText('0')
  await expect(makeOwner(page), 'one on each line').toHaveCount(3)
  const documents = countDocumentLoads(page)

  // Left at the question: nothing changes.
  await makeOwner(page).first().click()
  await anyDialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(factOf(page, 'Owners')).toHaveText('0')

  await nameOwner(page, hugo)
  await expect(makeOwner(page)).toHaveCount(0)
  await expect(surface(page)).not.toContainText(CHOOSE)
  await expect(factOf(page, 'Owners')).toHaveText('1')
  await expect(factOf(page, 'People'), 'nobody came or left').toHaveText('3')
  await expect(factOf(page, 'State')).toHaveText('Open')
  const first = items(peopleOf(page)).first()
  await expect(first, 'an owner comes first').toContainText(hugo.email)
  await expect(await cellUnder(first, 'Role')).toHaveText('Owner')
  expect(documents.loads(), 'documents loaded').toBe(0)
  const roles = async (organization: SceneOrganization) =>
    (await scene.rows('auth.member', { organization_id: organization.id }))
      .filter(({ role }) => role === 'owner')
      .map((row) => row['user_id'])
      .toSorted()
  expect(await roles(ruston)).toEqual([hugo.userId])

  // Somebody else on the staff named an owner while the page was open: the two of them
  // own it, and the page says who does.
  const wharf = await aCustomer(scene, 'Wharf Lane Glazing', {
    owners: [],
    members: ['ruth-wharf', 'seth-wharf'],
  })
  const [ruth, seth] = wharf.members as [ScenePerson, ScenePerson]
  await openPageOf(office, wharf)
  await expect(makeOwner(page)).toHaveCount(2)
  const [hers] = await scene.rows('auth.member', {
    organization_id: wharf.id,
    user_id: ruth.userId,
  })
  const named = await admin.request.patch(
    `/api/organizations/${wharf.id}/members/${String(hers!['id'])}`,
    { data: { role: 'owner' } }
  )
  expect(named.status(), await named.text()).toBe(200)
  await nameOwner(page, seth)
  await expect(factOf(page, 'Owners')).toHaveText('2')
  await expect(makeOwner(page)).toHaveCount(0)
  for (const person of [ruth, seth]) {
    const line = items(peopleOf(page)).filter({ hasText: person.email })
    await expect(await cellUnder(line, 'Role'), person.name).toHaveText('Owner')
  }
  expect(await roles(wharf)).toEqual([ruth.userId, seth.userId].toSorted())

  // Nobody left: there is nobody to name.
  const abandoned = await scene.createOrganization('Tarn Side Fencing', [])
  await openPageOf(office, abandoned)
  await expect(surface(page).getByText('Nobody belongs to it', { exact: true })).toBeVisible()
  await expect(surface(page)).toContainText('nobody to make its owner')
  await expect(surface(page)).not.toContainText(CHOOSE)
  await expect(makeOwner(page)).toHaveCount(0)

  // Closed with nobody owning it: too late to name one.
  const shut = await scene.createOrganization('Old Quay Signs', [[amy, 'member']])
  const closed = await admin.request.post(`/api/admin/organizations/${shut.id}/close`, {
    data: { name: shut.name },
  })
  expect(closed.status(), await closed.text()).toBe(200)
  await openPageOf(office, shut)
  await expect(peopleOf(page)).toContainText(amy.email)
  await expect(makeOwner(page)).toHaveCount(0)
  await expect(surface(page)).not.toContainText(CHOOSE)

  // Read-only staff read that nobody owns it, and name nobody.
  const pier = await aCustomer(scene, 'Pier Road Decking', { owners: [], members: ['noel-pier'] })
  await openPageOf(office, pier)
  await expect(makeOwner(page), 'an administrator').toHaveCount(1)
  await scene.showPageAs(await scene.addPerson('auditor-owners', { appRole: 'admin-viewer' }))
  await openConsole(page, addressOf(pier))
  await expect(peopleOf(page)).toContainText(pier.members[0]!.email)
  await expect(factOf(page, 'Owners')).toHaveText('0')
  await expect(makeOwner(page)).toHaveCount(0)
}

// ─── Whoever reads it, in her language, on her screen ───────────────────────

/** 017 */
const expectMissingToOthers = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const abbots = await aCustomer(scene, 'Abbots Lane Floors', { owners: ['cleo-abbots'] })
  await openPageOf(office, abbots)
  await expect(page.locator('body'), 'an administrator').toContainText('Abbots Lane Floors')

  // Its own owner is as much a stranger to the console as a visitor.
  for (const person of [abbots.owners[0]!, undefined]) {
    const whose = person === undefined ? 'a visitor' : 'a member'
    await scene.showPageAs(person)
    await page.goto('/_admin/never-declared')
    const missing = await page.locator('body').innerText()
    for (const address of [LIST, addressOf(abbots)]) {
      const answer = await page.goto(address)
      expect(answer?.status(), `${whose}, ${address}`).toBe(404)
      await expect(page.locator('body'), whose).not.toContainText('Abbots Lane Floors')
      await expect(page.locator('body'), `${whose}, ${address}`).toHaveText(missing, {
        useInnerText: true,
      })
    }
  }
}

/** 018 */
const expectAllInFrench = async (office: Office): Promise<void> => {
  const { scene, page, executeQuery } = office
  const { admin } = scene.people
  const open = await aCustomer(scene, 'Fylde Ironwork', {
    owners: ['remy-fylde'],
    members: ['tess-fylde'],
  })
  const closed = await aCustomer(scene, 'Ribble Joists', { owners: ['otis-ribble'] })
  // Quotes of another must name its job, so erasing it is refused.
  const job = await scene.seedRecord('jobs', { title: 'Joists, Ribchester' }, closed)
  for (const reference of ['Q-2026-31', 'Q-2026-32']) {
    await scene.seedRecord('quotes', { reference, job: Number(job) }, open)
  }
  await closedByItsOwner(scene, closed)
  const ownerless = await aCustomer(scene, 'Calder Glass', { owners: [], members: ['iona-calder'] })
  const gone = await aCustomer(scene, 'Wyre Panels', { owners: ['ezra-wyre'] })
  await closedByItsOwner(scene, gone)
  await scene.underTest.erase(gone)
  // A day whose month is not written alike in the two languages.
  for (const one of [open, closed, ownerless]) {
    await datedAt(scene, executeQuery, one, { opened: '2026-02-12T12:00:00Z' })
  }

  // A button is found in French where it stood in English.
  const places = new Map<string, number>()
  const press = async (scope: Locator, name: string) => {
    const buttons = scope.getByRole('button')
    await expect(buttons.first()).toBeVisible()
    if (!places.has(name)) {
      const names = await buttons.allInnerTexts()
      places.set(
        name,
        names.findIndex((each) => each.trim() === name)
      )
    }
    const at = places.get(name)!
    expect(at, `the button ${name}`).toBeGreaterThanOrEqual(0)
    await buttons.nth(at).click()
  }
  const leave = async () => {
    await page.keyboard.press('Escape')
    await expect(anyDialog(page)).toHaveCount(0)
  }
  const everyWord = async (lang: 'en' | 'fr'): Promise<readonly string[]> => {
    const read: string[] = []
    const readPage = async (address: string) => {
      await openConsole(page, address)
      await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${lang}`))
      await expect(items(surface(page)).first()).toBeVisible()
      read.push(...(await wordsOf(surface(page))))
    }
    const readDialog = async () => {
      await expect(anyDialog(page)).toBeVisible()
      read.push(...(await wordsOf(anyDialog(page))))
    }
    await readPage(LIST)
    await press(surface(page), 'Open an organisation')
    await readDialog()
    await leave()
    await readPage(addressOf(open))
    await press(surface(page), 'Close')
    await readDialog()
    const typed = anyDialog(page).getByRole('textbox')
    await typed.fill(open.name)
    await press(anyDialog(page), 'Close it')
    await expect(typed, 'the passkey is asked next').toHaveCount(0)
    await readDialog()
    await leave()
    await readPage(addressOf(ownerless))
    await press(surface(page), 'Make owner')
    await readDialog()
    await leave()
    // Her passkey was just used, so the refusal comes right after the name.
    await openedMinutesAgo(scene, executeQuery, admin, CONFIRMATION_MINUTES - 1)
    await readPage(addressOf(closed))
    await press(surface(page), 'Erase')
    await readDialog()
    await anyDialog(page).getByRole('textbox').fill(closed.name)
    await press(anyDialog(page), 'Erase it')
    await expect(told(page)).toBeVisible()
    read.push(await told(page).innerText())
    await openedMinutesAgo(scene, executeQuery, admin, CONFIRMATION_MINUTES + 1)
    await openConsole(page, addressOf(gone))
    read.push(...(await wordsOf(surface(page))))
    return read
  }

  await openedMinutesAgo(scene, executeQuery, admin, CONFIRMATION_MINUTES + 1)
  const english = await everyWord('en')
  await speakFrenchTo(admin)
  const french = await everyWord('fr')

  const said = french.join(' ')
  expect(said).toMatch(/12 f\u00e9vr/)
  expect(said, 'how many lose access').toContain('pour 2 personnes')
  expect(said, 'what holds an erasure').toContain('2 enregistrements de quotes (job)')
  const people = [open, closed, ownerless].flatMap(({ owners, members }) => [...owners, ...members])
  const held = (await scene.rows('auth.organization')).map((row) => String(row['name']))
  expectAllTranslated(english, french, [
    'Organisations',
    'Organisation',
    'joiners-office',
    ...held,
    ...held.map((name) => `${name} Limited`),
    // The count reads alike in the two languages, and the app names its own field.
    ...english.filter((line) => /^\d+ organisations$/.test(line)),
    'Legal Name',
    ...people.flatMap(({ name, email }) => [name, email]),
  ])
}

/** 019 */
const expectOnAPhone = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const long = await aCustomer(scene, 'Hollis and Daughters Staircases of Bury', {
    owners: ['wilhelmina-hollis-daughters', 'anna-hollis-daughters'],
  })
  const { organizations } = await readJson<{
    readonly organizations: readonly { readonly id: string; readonly owners: readonly string[] }[]
  }>(scene.people.admin.request, '/api/admin/organizations?search=hollis')
  const [first] = organizations.find(({ id }) => id === long.id)!.owners
  const desk = page.viewportSize()
  await page.setViewportSize(PHONE)
  try {
    await openList(office)
    const line = lineOf(page, long.name)
    await line.scrollIntoViewIfNeeded()
    for (const shown of [long.name, 'Open', `${first}, 1 more`]) {
      await expect(line, `on its line: ${shown}`).toContainText(shown)
    }
    await expectWithinScreen(surface(page), 'on the list')
    const form = await openingForm(page)
    // The form the server drew gives way, once, to the one that runs: it is measured after.
    await expect(form.locator('[data-island="crud-form"]')).toHaveAttribute(
      'data-island-ready',
      'true'
    )
    await expectWithinScreen(form, 'in the opening form')
    await form.getByRole('button', { name: 'Open it' }).scrollIntoViewIfNeeded()
    await expect(form.getByRole('button', { name: 'Open it' })).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')

    await openPageOf(office, long)
    for (const fact of ['State', 'People', 'Owners', 'Opened', 'Customer record']) {
      await factOf(page, fact).scrollIntoViewIfNeeded()
      await expect(factOf(page, fact), fact).toBeInViewport({ ratio: 0.9 })
    }
    // The number of its people has its name here, where the list leaves it out.
    await expect(factOf(page, 'People')).toHaveText('2')
    await expect(listNamed(surface(page), 'People')).toContainText(long.owners[0]!.email)
    await expectWithinScreen(surface(page), 'on its page')
    await act(page, 'Close').click()
    const dialog = dialogNamed(page, `Close ${long.name}?`)
    await expect(dialog.getByRole('button', { name: 'Close it' })).toBeInViewport({ ratio: 1 })
    await expectWithinScreen(dialog, 'in the closing dialog')
  } finally {
    if (desk !== null) await page.setViewportSize(desk)
  }
}

const isTheList = (path: string): boolean => path === '/api/admin/organizations'

/** 020, in an app that reports its statements. */
const expectDrawnInOneRead = async (office: Office): Promise<void> => {
  const { scene, page } = office
  const { request } = scene.people.admin
  const few = await statementsOf(request, LIST)
  for (let one = 1; one <= 60; one += 1) {
    await scene.createOrganization(`Terrace ${String(one).padStart(2, '0')}`, [])
  }
  expect(await statementsOf(request, LIST), 'whatever the number of organisations').toBe(few)

  const drawn = await (await request.get(LIST)).text()
  expect(drawn, 'the first page of the list, in the page itself').toMatch(/Terrace \d\d/)
  const reads = recordAnswers(page, isTheList)
  const asked = async () => (await reads.answers()).filter(({ door }) => door !== 'block')
  await openList(office)
  await settleWidgetReads(page)
  await saysItsFirstPage(page, await howMany(request))
  expect(await asked(), 'asked again after the page').toEqual([])

  // She acts: now it asks.
  await surface(page).getByRole('searchbox', { name: 'Find an organisation' }).fill('terrace 07')
  await expect(items(customers(page))).toHaveCount(1)
  // A list seen on several pages keeps its pager once narrowed.
  await expect(pagerOf(page).getByText('1\u20131 of 1', { exact: true })).toBeVisible()
  await expect.poll(async () => (await asked()).length, 'asked for her search').toBeGreaterThan(0)
}

// ─── The specs ──────────────────────────────────────────────────────────────

const ADMIN_ONLY = { people: ['admin'] } as const
const REPORTS_STATEMENTS = { SOVRIUM_DB_QUERY_HEADER: 'on' } as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-CUSTOMER-ORGANIZATIONS: Her customers, listed and opened', () => {
  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-001: the list shows each organisation with its state, people, first owner and how many more, its dates, and the true number',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an open organisation of three, two of them owners, and a closed one
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens the list
      // THEN: each line says how it stands, who owns it and when it opened and closed
      await expectListed({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-002: an open organisation with no owner is marked "No owner", and an erased one reads "Name erased"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an organisation nobody owns, and one that was erased
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens the list
      // THEN: the first is marked, and the second has lost its name
      await expectMarked({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-003: searching by name and filtering by state each narrow the list and its number, and the address keeps both',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: two organisations named alike, one of them closed
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator searches, filters, then does both and opens the address again
      // THEN: the list and its number follow, and the address says the same
      await expectNarrowed({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-004: a line opens the page of that organisation, with its facts and a link to the record describing it by its title',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an organisation of three, opened in May, described by a customer record
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator presses its line
      // THEN: its page says how it stands and links to that record
      await expectOneOpened({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-005: an app that names no table for its organisations shows no such link',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: the same office, its organisations described by no table
      const scene = await startTenantApp(officeWithoutATable(), ADMIN_ONLY)
      // WHEN: the operator opens the page of one
      // THEN: its facts are there, and no record is
      await expectNoDescribingLink({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-006: she opens an organisation by a name, the address of its owner and the required fields; it is in the list without a page load and its owner works in it at once',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: a person with an account who works in no organisation
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens an organisation for her
      // THEN: the list has it in place, and she writes a record in it
      await expectOneOpenedForSomebody({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-007: an address with no account, a missing required field and a value another customer has are each refused under their field; nothing is opened',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: the opening form
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator names an address nobody has, then leaves the legal name out
      // THEN: each is refused where it was typed, and no organisation is there
      await expectRefusedUnderItsField({ scene, page, executeQuery })
      // WHEN: she gives the legal name of another customer, in English then in French
      // THEN: its field says that it is in use, in her language, and not whose it is
      await expectTakenToldUnderItsField({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-008: in an app without organisations the page is missing and the menu has no line for it',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startTenantApp,
      startServerWithSchema,
      createAuthenticatedAdmin,
      page,
      executeQuery,
    }) => {
      // GIVEN: an app with organisations, whose menu names their page
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      await expectItsLineInTheMenu({ scene, page, executeQuery })
      // WHEN: the operator of an app serving one company opens her console
      await startServerWithSchema(officeOfOneCompany(), { freshDatabase: true })
      await createAuthenticatedAdmin()
      // THEN: neither the line nor the page is there
      await expectNoPageNoLine(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-009: the page that draws who reaches what is called "Access" in the menu and in its title, in every app, at the address it had',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: an app with organisations, then one without
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      await scene.showPageAs(scene.people.admin)
      // WHEN: the operator opens the page
      // THEN: it is called "Access" in both
      await expectCalledAccess(page)
      await startServerWithSchema(officeOfOneCompany(), { freshDatabase: true })
      await createAuthenticatedAdmin()
      await expectCalledAccess(page)
    }
  )
})

test.describe('US-ADMIN-CONSOLE-DASHBOARD-CUSTOMER-ORGANIZATIONS: One of them, ended', () => {
  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-010: the page lists the people of the organisation with name, address, role and joining date, owners first, a page at a time',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an organisation of sixty-two people, two of them owners
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens its page and turns the pages of its people
      // THEN: the owners come first, and the last person is reached
      await expectItsPeople({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-011: "Close it" says how many people lose access and asks for the name; typed, the state, the closing date and the acts offered change without a page load',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: the page of an open organisation of two
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator types half its name, then all of it, and closes it
      // THEN: the page says it is closed, since when, and what is left to do
      await expectClosedInPlace({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-012: "Erase it" is off while the organisation is open, with a line saying why',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an open organisation
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens its page
      // THEN: it can be closed and not erased, and the page says why
      await expectEraseOffWhileOpen({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-013: erasing a closed one asks for its name and says what goes and what the law keeps; on its way the button says so and takes no second press; done, the page reads "Name erased" and offers nothing more',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: a closed organisation with a job
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator types its name and erases it
      // THEN: its page has no name and no act, and the job is gone
      await expectErasedInPlace({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-014: an erasure held by a link, a store out of reach or files left is told on the page, in a line that stays, with what holds it, and may be asked again from there',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: three closed organisations: one linked to, one whose store keeps a file,
      // one whose files these settings do not reach
      const folder = await officeOnAFolder(startTenantApp, undefined, ADMIN_ONLY)
      const office = { scene: folder.scene, page, executeQuery }
      try {
        // WHEN: the operator erases each
        // THEN: the page names what holds it, and she may ask again
        await expectHeldThenFinished(office, folder)
        await expectHeldByAStore(office, folder)
      } finally {
        await folder.clean()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-015: where administrators need a passkey, closing asks for it after the name; given, the name is not typed again; declined, nothing changes; not confirmed by the device, the question stays, says so and may be answered again',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an administrator who used her passkey more than five minutes ago
      const scene = await startTenantApp(officeAskingForPasskeys(), {
        ...ADMIN_ONLY,
        env: PASSKEY_SERVER_ENV,
      })
      const office = { scene, page, executeQuery }
      await signInByPasskey(office)
      // WHEN: she closes an organisation and declines, then closes it with a passkey her
      // device does not confirm, then one it does
      // THEN: it stays open twice, then it is closed by the one name she typed
      await expectPasskeyAfterTheName(office)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-016: read-only staff read the list and the page of one, and are offered neither closing nor erasing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an open organisation, and staff who only read
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: an administrator, then the reader, open its page
      // THEN: both read it and its people, and only the first may end it
      await expectReadOnlyStaffOfferedNothing({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-021: where nobody owns an open organisation, staff make one of its people its owner from her line, in one question; the notice and the buttons go in place, and nothing else changes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an open organisation of three people, none of them its owner
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator makes one of them its owner
      // THEN: the page says so without a page load; it is offered nowhere else: not where
      // somebody owns it, nobody is left, or it is closed, nor to staff who only read
      await expectAnOwnerNamed({ scene, page, executeQuery })
    }
  )
})

test.describe('US-ADMIN-CONSOLE-DASHBOARD-CUSTOMER-ORGANIZATIONS: Whoever reads it', () => {
  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-017: a member of the app and a visitor who type the address get the missing page of the console, with no name in it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an organisation an administrator reads in her console
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: its owner, then a visitor, type the two addresses
      // THEN: each gets the page of an address that does not exist
      await expectMissingToOthers({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-018: in French every word of the pages and the dialogs is French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: an open, a closed and an erased organisation, and administrators with passkeys
      const scene = await startTenantApp(officeAskingForPasskeys(), {
        ...ADMIN_ONLY,
        env: PASSKEY_SERVER_ENV,
      })
      const office = { scene, page, executeQuery }
      await signInByPasskey(office)
      // WHEN: she reads every page and dialog in English, then in French
      // THEN: no English line is left
      await expectAllInFrench(office)
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-019: on a phone each line shows the name, the state and who owns it, the number of people is on its page, and the list, the page and the dialogs stay within the screen',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: an organisation with a long name and long addresses
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator reads it on a phone
      // THEN: its line says its name, its state and who owns it, its page the rest;
      // nothing is cut, and nothing moves sideways
      await expectOnAPhone({ scene, page, executeQuery })
    }
  )

  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-020: the first page of the list, 25 at a time with the pager of every console list, is drawn with the page, in one read whatever the number of organisations, and no request follows until she acts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page, executeQuery }) => {
      // GIVEN: two organisations, then sixty more
      const scene = await startTenantApp(joinersOffice(), {
        ...ADMIN_ONLY,
        env: REPORTS_STATEMENTS,
      })
      // WHEN: the operator opens the list, waits, then searches
      // THEN: the page costs the same and asks for nothing before the search
      await expectDrawnInOneRead({ scene, page, executeQuery })
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

test.describe('ADMIN-DASHBOARD-ORGANIZATIONS-REGRESSION', () => {
  test(
    'ADMIN-DASHBOARD-ORGANIZATIONS-REGRESSION: an operator finds a customer, opens its page, closes it, erases it, and opens a new one',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      startTenantApp,
      startServerWithSchema,
      createAuthenticatedAdmin,
      page,
      executeQuery,
    }) => {
      test.setTimeout(480_000)

      // Each step signs its own people up: more in a minute than the ceiling lets one address.
      const folder = await test.step('Setup: the office, its files in a folder', () =>
        officeOnAFolder(startTenantApp, undefined, {
          ...ADMIN_ONLY,
          env: { ...REPORTS_STATEMENTS, RATE_LIMIT_WINDOW_SECONDS: '1' },
        }))

      const { scene } = folder
      const office: Office = { scene, page, executeQuery }

      try {
        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-001: the list', () => expectListed(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-002: no owner, no name', () =>
          expectMarked(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-003: search and state', () =>
          expectNarrowed(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-004: the page of one', () =>
          expectOneOpened(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-006: opened for somebody', () =>
          expectOneOpenedForSomebody(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-007: refused under its field', async () => {
          await expectRefusedUnderItsField(office)
          await expectTakenToldUnderItsField(office)
        })

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-008: its line in the menu', () =>
          expectItsLineInTheMenu(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-009: the page called Access', () =>
          expectCalledAccess(page))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-010: its people', () =>
          expectItsPeople(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-011: closed in place', () =>
          expectClosedInPlace(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-012: erasing is off while open', () =>
          expectEraseOffWhileOpen(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-013: erased in place', () =>
          expectErasedInPlace(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-016: read-only staff', () =>
          expectReadOnlyStaffOfferedNothing(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-021: an owner named', () =>
          expectAnOwnerNamed(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-017: nobody else', () =>
          expectMissingToOthers(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-019: on a phone', () =>
          expectOnAPhone(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-014: what holds an erasure', async () => {
          await expectHeldThenFinished(office, folder)
          await expectHeldByAStore(office, folder)
        })

        // Last to need the list on one page: it opens sixty more.
        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-020: one read', () =>
          expectDrawnInOneRead(office))

        await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-005: no table, no link', async () => {
          await scene.restart({ app: officeWithoutATable() })
          await expectNoDescribingLink(office)
        })
      } finally {
        await folder.clean()
      }

      const asking = await test.step('Setup: administrators with a passkey', async () => {
        const passkeyScene = await startTenantApp(officeAskingForPasskeys(), {
          ...ADMIN_ONLY,
          freshDatabase: true,
          env: PASSKEY_SERVER_ENV,
        })
        const other: Office = { scene: passkeyScene, page, executeQuery }
        await signInByPasskey(other)
        return other
      })

      await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-015: her passkey, after the name', () =>
        expectPasskeyAfterTheName(asking))

      await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-018: in French', () =>
        expectAllInFrench(asking))

      await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-008: one company, no page and no line', async () => {
        await startServerWithSchema(officeOfOneCompany(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        await expectNoPageNoLine(page)
      })

      await test.step('ADMIN-DASHBOARD-ORGANIZATIONS-009: one company, the page called Access', () =>
        expectCalledAccess(page))
    }
  )
})
