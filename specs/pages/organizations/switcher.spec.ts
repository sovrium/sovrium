/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { membershipPath, myOrganizations } from '@/specs/authentication/_organizations'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { settleWidgetReads } from '@/specs/helpers/aggregate-reads'
import { expectAccepted, expectRefused } from '@/specs/helpers/two-organizations'
import {
  blockOn,
  larkfield,
  onePage,
  openAs,
  person,
  recordAsked,
  setRow,
  workshop,
  type Desk,
} from './_larkfield'
import type { AppEncoded } from '@/domain/models/app'
import type { SceneOrganization, ScenePerson } from '@/specs/fixtures/organizations'
import type { APIRequestContext, Locator, Page, Request, Route } from '@playwright/test'

/**
 * E2E Tests for the `organization-switcher` block: in which organisation a
 * person works, and how she works in another.
 *
 * Source story: docs/user-stories/as-developer/pages/organizations/switcher.md
 *   → US-PAGES-ORGANIZATIONS-SWITCHER
 * Decision: DEC-2065 (points 1 to 7, 27)
 * Wire contract: src/domain/models/api/auth/organization-surfaces/organization-blocks.ts
 *
 * What a spec finds the block by is in `_larkfield.ts`; the menu is a `menu`, each
 * organisation in it a `menuitemradio`, the one she works in checked, and
 * "Open an organisation" a `menuitem` after them.
 *
 * Each criterion casts its own people and organisations, so the regression runs
 * them on one server and boots again for an app where members open one (-008),
 * for one whose organisations are described by a table (-018), for one in French
 * (-013), for the two apps compared and for one without organisations (-015):
 * seven boots.
 *
 * Spawned servers: the regression runs on SQLite and on PostgreSQL, and one
 * worker keeps one engine in process.
 */

const SWITCHER = 'organization-switcher'
const LARKFIELD = 'Larkfield Joinery'
const MOORSIDE = 'Moorside Cabinets'
const HOME = 'Today at Larkfield'

/** The app's own word for the line that opens an organisation. */
const WORKSHOP_WORDS = { 'sovrium.organizations.switcher.open': 'Ouvrir un atelier' }

// ─── What the criteria share ────────────────────────────────────────────────

/** The switcher at the head of the sidebar. */
const inSidebar = (page: Page): Locator => blockOn(page.getByTestId('sidebar'), SWITCHER)

/** Its button: the only thing it shows until it is pressed. */
const buttonOf = (switcher: Locator): Locator => switcher.getByRole('button')

/** Press the switcher; answers the menu it opens. */
const openMenu = async (page: Page, switcher = inSidebar(page)): Promise<Locator> => {
  await buttonOf(switcher).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

const entry = (menu: Locator, organization: string): Locator =>
  menu.getByRole('menuitemradio', { name: organization })

/** Work in another organisation, from the page she is on. */
const choose = async (page: Page, organization: string, switcher = inSidebar(page)) => {
  await entry(await openMenu(page, switcher), organization).click()
  await expect(buttonOf(switcher)).toContainText(organization)
}

/** The refusal a server gives with no reason of its own. */
const refuse = (route: Route, status: number, code: string): Promise<void> =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ success: false, message: 'The request was refused', code }),
  })

interface TwoWorkshops {
  readonly anna: ScenePerson
  readonly larkfield: SceneOrganization
  readonly moorside: SceneOrganization
}

/** Anna, of two workshops, at work in Larkfield. */
const annaOfTwo = async (
  desk: Desk,
  label: string,
  roles: { readonly larkfield: 'owner' | 'member'; readonly moorside: 'owner' | 'member' } = {
    larkfield: 'member',
    moorside: 'owner',
  }
): Promise<TwoWorkshops> => {
  const anna = await person(desk, `anna-${label}`, 'Anna Keller')
  const moorside = await workshop(desk, MOORSIDE, [[anna, roles.moorside]])
  const first = await workshop(desk, LARKFIELD, [[anna, roles.larkfield]])
  return { anna, larkfield: first, moorside }
}

/** A place that asks a person to press nothing. */
const expectNothingToPress = async (place: Locator): Promise<void> => {
  await expect(place.getByRole('button')).toHaveCount(0)
  await expect(place.getByRole('link')).toHaveCount(0)
}

// ─── The criteria ───────────────────────────────────────────────────────────

/** -001 */
const expectWhereSheWorks = async (desk: Desk, page: Page): Promise<void> => {
  const { anna, moorside } = await annaOfTwo(desk, 'reads')
  await openAs(desk, page, anna, '/jobs')

  const button = buttonOf(inSidebar(page))
  await expect(button).toContainText('LJ')
  await expect(button).toContainText(LARKFIELD)
  await expect(button).toContainText('Member')

  // Her role is the one she has where she works, not the other.
  await desk.scene.workIn(anna, moorside)
  await openAs(desk, page, anna, '/jobs')
  await expect(button).toContainText('MC')
  await expect(button).toContainText(MOORSIDE)
  await expect(button).toContainText('Owner')
}

/** -002 */
const expectHerOrganizationsListed = async (desk: Desk, page: Page): Promise<void> => {
  const { anna } = await annaOfTwo(desk, 'lists')
  const tom = await person(desk, 'tom-lists', 'Tom Harrow')
  await workshop(desk, 'Harrow Timber', [[tom, 'owner']])

  // Its own owner reads that name on the same page.
  await openAs(desk, page, tom, '/jobs')
  await expect(inSidebar(page)).toContainText('Harrow Timber')

  await openAs(desk, page, anna, '/jobs')
  const menu = await openMenu(page)
  await expect(menu).toContainText('Work in')
  await expect(menu.getByRole('menuitemradio')).toHaveCount(2)
  await expect(entry(menu, LARKFIELD)).toContainText('Member')
  await expect(entry(menu, LARKFIELD)).toBeChecked()
  await expect(entry(menu, MOORSIDE)).toContainText('Owner')
  await expect(entry(menu, MOORSIDE)).not.toBeChecked()
  expect(await page.content()).not.toContain('Harrow Timber')
}

/** -003 */
const expectSamePageInTheOther = async (desk: Desk, page: Page): Promise<void> => {
  const { anna, larkfield: first, moorside } = await annaOfTwo(desk, 'jobs')
  await desk.scene.seedRecord('jobs', { title: 'Oak staircase' }, first)
  await desk.scene.seedRecord('jobs', { title: 'Walnut dresser' }, moorside)
  await openAs(desk, page, anna, '/jobs')
  await expect(page.getByTestId('jobs')).toContainText('Oak staircase')

  await choose(page, MOORSIDE)

  await expect(page).toHaveURL(/\/jobs$/)
  await expect(page.getByTestId('jobs')).toContainText('Walnut dresser')
  expect(await page.content()).not.toContain('Oak staircase')
  expect(await desk.scene.worksIn(anna)).toBe(moorside.id)
}

/** -004 */
const expectLandingFromARecord = async (desk: Desk, page: Page): Promise<void> => {
  const { anna, larkfield: first } = await annaOfTwo(desk, 'record')
  const id = await desk.scene.seedRecord('jobs', { title: 'Ash bookcase' }, first)
  await openAs(desk, page, anna, `/jobs/${id}`)
  await expect(page.getByRole('heading', { name: 'Ash bookcase' })).toBeVisible()

  await choose(page, MOORSIDE)

  await expect(page).toHaveURL(/^[^/]+\/\/[^/]+\/$/)
  await expect(page.getByRole('heading', { name: HOME })).toBeVisible()
}

/** -005 */
const expectLandingFromAClosedPage = async (desk: Desk, page: Page): Promise<void> => {
  const { anna } = await annaOfTwo(desk, 'rates', { larkfield: 'owner', moorside: 'member' })
  await openAs(desk, page, anna, '/rates')
  await expect(page.getByRole('heading', { name: 'What we charge' })).toBeVisible()

  await choose(page, MOORSIDE)

  await expect(page).toHaveURL(/^[^/]+\/\/[^/]+\/$/)
  await expect(page.getByRole('heading', { name: HOME })).toBeVisible()
}

/** -006 */
const expectANameAndNothingToPress = async (desk: Desk, page: Page): Promise<void> => {
  const theo = await person(desk, 'theo-one', 'Theo Marsh')
  await workshop(desk, LARKFIELD, [[theo, 'member']])
  await openAs(desk, page, theo, '/jobs')

  await expect(inSidebar(page)).toContainText(LARKFIELD)
  await expect(inSidebar(page)).toContainText('larkfield-jobs')
  await expectNothingToPress(inSidebar(page))
}

/** -007. In this app staff alone open an organisation. */
const expectOpenOffered = async (desk: Desk, page: Page): Promise<void> => {
  const { anna } = await annaOfTwo(desk, 'may-not')
  const ruth = await person(desk, 'ruth-may', 'Ruth Adeyemi', { appRole: 'admin' })
  await workshop(desk, MOORSIDE, [[ruth, 'owner']])
  await workshop(desk, LARKFIELD, [[ruth, 'owner']])

  await openAs(desk, page, anna, '/jobs')
  const hers = await openMenu(page)
  await expect(hers.getByRole('menuitemradio')).toHaveCount(2)
  await expect(hers.getByText('Open an organisation')).toHaveCount(0)

  await openAs(desk, page, ruth, '/jobs')
  const menu = await openMenu(page)
  await expect(menu.getByRole('menuitemradio')).toHaveCount(2)
  const last = menu.locator('[role="menuitem"], [role="menuitemradio"]').last()
  await expect(last).toHaveText('Open an organisation')
  await last.click()
  await expect(page).toHaveURL(/\/open-organization$/)
  await expect(page.getByRole('heading', { name: 'Name your workshop' })).toBeVisible()
}

/** -008. In this app any signed-in person opens one. */
const expectMenuOfOne = async (desk: Desk, page: Page): Promise<void> => {
  const theo = await person(desk, 'theo-opens', 'Theo Marsh')
  await workshop(desk, LARKFIELD, [[theo, 'member']])
  await openAs(desk, page, theo, '/jobs')

  const menu = await openMenu(page)
  await expect(menu.getByRole('menuitemradio')).toHaveCount(1)
  await expect(entry(menu, LARKFIELD)).toBeChecked()
  await expect(menu.getByRole('menuitem', { name: 'Open an organisation' })).toBeVisible()
}

/**
 * The planner whose members open organisations, each described by a record that
 * requires a grade, without a default, which staff alone may write.
 */
const gradedByStaff = (): AppEncoded => {
  const app = larkfield({ creation: 'members' })
  return {
    ...app,
    auth: { ...app.auth!, organizations: { creation: 'members', table: 'workshops' } },
    tables: [
      ...app.tables!,
      {
        id: 3,
        name: 'workshops',
        fields: [
          { id: 1, name: 'trade', type: 'single-line-text' },
          { id: 2, name: 'grade', type: 'single-line-text', required: true },
        ],
        permissions: {
          read: ['admin', 'organization:member'],
          update: ['admin', 'organization:owner'],
          fields: [{ field: 'grade', write: ['admin'] }],
        },
      },
    ],
  } as unknown as AppEncoded
}

/**
 * -018. The app is `gradedByStaff`. Each reader belongs to one organisation, so
 * the page as drawn already tells: there is something to press only for who may
 * open another.
 */
const expectSameAnswerAsTheApi = async (desk: Desk, page: Page): Promise<void> => {
  const theo = await person(desk, 'theo-graded', 'Theo Marsh')
  const ruth = await person(desk, 'ruth-graded', 'Ruth Adeyemi', { appRole: 'admin' })
  await workshop(desk, LARKFIELD, [[theo, 'member']])
  await workshop(desk, MOORSIDE, [[ruth, 'owner']])

  for (const [reader, works] of [
    [theo, LARKFIELD],
    [ruth, MOORSIDE],
  ] as const) {
    const { canCreate } = await myOrganizations(reader)
    await openAs(desk, page, reader, '/jobs')
    await expect(inSidebar(page), reader.name).toContainText(works)
    await expect(buttonOf(inSidebar(page)), reader.name).toHaveCount(canCreate ? 1 : 0)
    if (canCreate) {
      const open = (await openMenu(page)).getByRole('menuitem', { name: 'Open an organisation' })
      await expect(open, reader.name).toBeVisible()
    }
  }
  // Staff may always open one, so the line is offered to somebody here.
  expect((await myOrganizations(ruth)).canCreate).toBe(true)
}

/** -009. The app takes guests. */
const expectNothingDrawn = async (desk: Desk, page: Page): Promise<void> => {
  const { anna } = await annaOfTwo(desk, 'drawn')
  const ruth = await person(desk, 'ruth-none', 'Ruth Adeyemi', { appRole: 'admin' })

  // The same page draws it twice for somebody of an organisation.
  await openAs(desk, page, anna, '/')
  await expect(blockOn(page, SWITCHER).getByRole('button')).toHaveCount(2)

  const expectAPageWithoutIt = async (reader: string) => {
    await expect(page.getByRole('heading', { name: HOME }), reader).toBeVisible()
    await expect(page.getByRole('link', { name: 'Jobs' }), reader).toBeVisible()
    await expect(blockOn(page, SWITCHER), reader).toHaveCount(0)
  }
  await openAs(desk, page, undefined, '/')
  await expectAPageWithoutIt('a visitor')

  await openAs(desk, page, ruth, '/')
  await expectAPageWithoutIt('staff of no organisation')

  await desk.scene.showPageAs(undefined)
  const started = await page.request.post('/api/auth/sign-in/anonymous')
  expect(started.status(), await started.text()).toBe(200)
  await page.goto('/')
  await expectAPageWithoutIt('a guest')
}

/** -010 */
const expectBothPlacesAgree = async (desk: Desk, page: Page): Promise<void> => {
  const { anna } = await annaOfTwo(desk, 'phone')
  const inHeader = blockOn(page.getByTestId('phone-header'), SWITCHER)
  const desktop = page.viewportSize() ?? { width: 1280, height: 720 }
  await openAs(desk, page, anna, '/')
  await expect(buttonOf(inSidebar(page))).toContainText(LARKFIELD)
  await expect(buttonOf(inHeader)).toContainText(LARKFIELD)

  // From the header, on a phone.
  await page.setViewportSize({ width: 390, height: 844 })
  await choose(page, MOORSIDE, inHeader)
  await page.setViewportSize(desktop)
  await expect(buttonOf(inSidebar(page))).toContainText(MOORSIDE)

  // And back, from the sidebar.
  await choose(page, LARKFIELD)
  await expect(buttonOf(inHeader)).toContainText(LARKFIELD)
}

/** -011 */
const expectAClosedOneRefused = async (desk: Desk, page: Page): Promise<void> => {
  const { anna, larkfield: first, moorside } = await annaOfTwo(desk, 'closed')
  await openAs(desk, page, anna, '/jobs')
  const menu = await openMenu(page)
  await expect(entry(menu, MOORSIDE)).toBeVisible()
  await desk.scene.underTest.close(anna, moorside)

  await entry(menu, MOORSIDE).click()

  await expect(
    page.getByText(`${MOORSIDE} is closed. You still work in ${LARKFIELD}.`)
  ).toBeVisible()
  await expect(page).toHaveURL(/\/jobs$/)
  await expect(inSidebar(page)).toContainText(LARKFIELD)
  expect(await desk.scene.worksIn(anna)).toBe(first.id)

  // One organisation is left and she may not open another: a name, no menu.
  await expectNothingToPress(inSidebar(page))
  await expect(inSidebar(page)).not.toContainText(MOORSIDE)
}

/** -017 */
const expectARemovedOneRefused = async (desk: Desk, page: Page): Promise<void> => {
  const tom = await person(desk, 'tom-removed', 'Tom Harrow')
  const anna = await person(desk, 'anna-removed', 'Anna Keller')
  const moorside = await workshop(desk, MOORSIDE, [
    [tom, 'owner'],
    [anna, 'member'],
  ])
  const first = await workshop(desk, LARKFIELD, [[anna, 'member']])
  const removeHer = async () => {
    const removed = await tom.request.delete(await membershipPath(tom, moorside, anna))
    expect(removed.ok(), await removed.text()).toBe(true)
  }
  await openAs(desk, page, anna, '/jobs')
  const menu = await openMenu(page)
  await expect(entry(menu, MOORSIDE)).toBeVisible()
  await removeHer()

  await entry(menu, MOORSIDE).click()

  await expect(
    page.getByText(`You can no longer work in ${MOORSIDE}. You still work in ${LARKFIELD}.`)
  ).toBeVisible()
  await expect(page.getByText('is closed')).toHaveCount(0)
  await expect(page).toHaveURL(/\/jobs$/)
  expect(await desk.scene.worksIn(anna)).toBe(first.id)
  await expectNothingToPress(inSidebar(page))
  await expect(inSidebar(page)).not.toContainText(MOORSIDE)

  // The same, for who works in none: she is told to choose another.
  await desk.scene.addMember(moorside, anna, 'member')
  await desk.scene.workIn(anna, undefined)
  await openAs(desk, page, anna, '/choose-organization')
  const switcher = blockOn(page, SWITCHER)
  const choice = entry(await openMenu(page, switcher), MOORSIDE)
  await expect(choice).toBeVisible()
  await removeHer()
  await choice.click()
  await expect(
    page.getByText(`You can no longer work in ${MOORSIDE}. Choose another one.`)
  ).toBeVisible()
  expect(await desk.scene.worksIn(anna)).toBeUndefined()
}

/** -019 */
const expectAFailureSaid = async (desk: Desk, page: Page): Promise<void> => {
  const { anna, larkfield: first } = await annaOfTwo(desk, 'failed')
  const answers: readonly (readonly [string, (route: Route) => Promise<void>])[] = [
    ['no answer', (route) => route.abort()],
    ['an error of the server', (route) => refuse(route, 500, 'INTERNAL_ERROR')],
    ['a conflict', (route) => refuse(route, 409, 'CONFLICT')],
  ]
  for (const [why, answer] of answers) {
    await openAs(desk, page, anna, '/jobs')
    await page.route('**/api/organizations/active', answer)
    await entry(await openMenu(page), MOORSIDE).click()
    await expect(
      page.getByText(`Could not switch to ${MOORSIDE}. Check your connection, then try again.`),
      why
    ).toBeVisible()
    await expect(page.getByRole('menu'), why).toHaveCount(0)
    await expect(buttonOf(inSidebar(page)), why).toContainText(LARKFIELD)
    await expect(page, why).toHaveURL(/\/jobs$/)
    await page.unroute('**/api/organizations/active')
    expect(await desk.scene.worksIn(anna), why).toBe(first.id)
  }

  // Asked again, it goes through.
  await choose(page, MOORSIDE)
}

/** -012 */
const expectKeyboardAlone = async (desk: Desk, page: Page): Promise<void> => {
  const { anna, moorside } = await annaOfTwo(desk, 'keyboard')
  await openAs(desk, page, anna, '/jobs')
  const button = buttonOf(inSidebar(page))
  await expect(button).toBeEnabled()
  await button.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitemradio', { name: /Larkfield Joinery.*Member/ })).toBeChecked()

  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(button).toBeFocused()

  await page.keyboard.press('Enter')
  await page.keyboard.press('Home')
  await expect(entry(menu, LARKFIELD)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitemradio', { name: /Moorside Cabinets.*Owner/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button).toContainText(MOORSIDE)
  expect(await desk.scene.worksIn(anna)).toBe(moorside.id)
}

/** -013. The app is in French and calls an organisation a workshop. */
const expectFrench = async (desk: Desk, page: Page): Promise<void> => {
  const ruth = await person(desk, 'ruth-french', 'Ruth Adeyemi', { appRole: 'admin' })
  await workshop(desk, MOORSIDE, [[ruth, 'member']])
  await workshop(desk, LARKFIELD, [[ruth, 'owner']])
  await openAs(desk, page, ruth, '/jobs')

  await expect(buttonOf(inSidebar(page))).toContainText('Propriétaire')
  const menu = await openMenu(page)
  await expect(menu).toContainText('Travailler dans')
  await expect(entry(menu, MOORSIDE)).toContainText('Membre')
  await expect(menu.getByRole('menuitem')).toHaveText('Ouvrir un atelier')
  for (const english of ['Work in', 'Owner', 'Member', 'Open an organisation']) {
    await expect(menu, english).not.toContainText(english)
  }
}

/** -014 */
const expectNoRequestUntilOpened = async (desk: Desk, page: Page): Promise<void> => {
  const { anna } = await annaOfTwo(desk, 'budget', { larkfield: 'owner', moorside: 'owner' })
  const asked = recordAsked(page)
  await openAs(desk, page, anna, '/rates')
  await expect(buttonOf(inSidebar(page))).toBeEnabled()
  await settleWidgetReads(page)
  expect(asked.documents()).toEqual(['/rates'])
  expect(asked.api()).toEqual([])

  await choose(page, MOORSIDE)
  await settleWidgetReads(page)
  asked.stop()

  expect(asked.documents()).toEqual(['/rates', '/rates'])
  expect(asked.api().filter((request) => !request.startsWith('GET '))).toEqual([
    'POST /api/organizations/active',
  ])
}

const isBlock = (part: unknown): boolean =>
  String((part as { readonly type?: unknown } | null)?.type ?? '').startsWith('organization-')

/**
 * The same app with its organisation blocks taken out and every page kept: a
 * page lists the others for its reader, so leaving one out would change it.
 */
const withoutBlocks = (app: AppEncoded): AppEncoded => {
  const text = JSON.stringify(app, (_key, value: unknown) =>
    Array.isArray(value) ? value.filter((part) => !isBlock(part)) : value
  )
  expect(text, 'no block is left').not.toContain('"organization-')
  return JSON.parse(text) as AppEncoded
}

/** The server says how many statements each answer cost. */
const COUNTED = { SOVRIUM_DB_QUERY_HEADER: 'on' }

/**
 * The address of the app's stylesheet. An app has one, made of the looks of the
 * component types it places and named after what it holds: the one thing of a
 * page without the block that placing it elsewhere changes. The two names have
 * one length, so the page weighs the same.
 */
const STYLESHEET = /\/assets\/output-[0-9a-f]{8}\.css/g

const stylesheetAside = (text: string): string => text.replaceAll(STYLESHEET, '<the stylesheet>')

/** What one answer of a page holds and costs. */
interface PageCost {
  readonly html: string
  readonly bytes: number
  readonly statements: number
}

const NO_COST: PageCost = { html: '', bytes: 0, statements: 0 }

const costOf = async (request: APIRequestContext, path: string): Promise<PageCost> => {
  const answer = await request.get(path)
  expect(answer.status(), path).toBe(200)
  const statements = answer.headers()['x-sovrium-db-queries']
  expect(statements, 'the answer says how many statements it cost').toMatch(/^\d+$/)
  const html = await answer.text()
  expect(html.match(STYLESHEET), 'the page links the stylesheet of the app').not.toBeNull()
  return {
    html: stylesheetAside(html),
    bytes: Buffer.byteLength(html),
    statements: Number(statements),
  }
}

/**
 * The two costs of a page for one reader. A server remembers who somebody is
 * until a write to what people are (ADR-070), so a page has two costs for her:
 * live, right after her account was written, and asked again, with nothing
 * written since. The write keeps her name as it was, so the page says the same.
 * The round is retried, write included, until the second costs less: a server
 * remembers nobody for a moment after it starts. Nobody is remembered of a
 * visitor, whose second page costs no more than her first.
 */
const liveThenAgain = async (
  desk: Desk,
  reader: ScenePerson | undefined,
  path: string
): Promise<{ readonly live: PageCost; readonly again: PageCost }> => {
  const request = reader?.request ?? desk.scene.visitor
  const round = { live: NO_COST, again: NO_COST }
  await expect(async () => {
    if (reader !== undefined) await setRow(desk, 'auth.user', reader.userId, { name: reader.name })
    round.live = await costOf(request, path)
    round.again = await costOf(request, path)
    const most = round.live.statements - (reader === undefined ? 0 : 1)
    expect(
      round.again.statements,
      `live ${round.live.statements} statements, asked again ${round.again.statements}`
    ).toBeLessThanOrEqual(most)
  }).toPass({ timeout: 15_000 })
  return round
}

/** What the browser asks for once the page of a reader is open, the page included. */
const requestsOf = async (
  desk: Desk,
  page: Page,
  reader: ScenePerson | undefined,
  path: string
): Promise<readonly string[]> => {
  const sent: string[] = []
  const note = (request: Request) => {
    const { pathname, search } = new URL(request.url())
    sent.push(stylesheetAside(`${request.method()} ${pathname}${search}`))
  }
  page.on('request', note)
  await openAs(desk, page, reader, path)
  await settleWidgetReads(page)
  page.off('request', note)
  return sent.toSorted()
}

/** -015. `without` starts the same app again, placing none of the blocks. */
const expectNothingAdded = async (
  desk: Desk,
  page: Page,
  without: () => Promise<void>
): Promise<void> => {
  const { anna } = await annaOfTwo(desk, 'elsewhere')

  const visitorWith = await liveThenAgain(desk, undefined, '/help')
  const annaWith = await liveThenAgain(desk, anna, '/help')
  const visitorAskedWith = await requestsOf(desk, page, undefined, '/help')
  const annaAskedWith = await requestsOf(desk, page, anna, '/help')
  expect(visitorWith.live.html).toContain('How the planner works')
  expect(annaWith.live.html).toContain('How the planner works')

  await without()
  const visitorPlain = await liveThenAgain(desk, undefined, '/help')
  const annaPlain = await liveThenAgain(desk, anna, '/help')
  expect(visitorWith.live, 'a visitor, live').toEqual(visitorPlain.live)
  expect(visitorWith.again, 'a visitor, asked again').toEqual(visitorPlain.again)
  expect(annaWith.live, 'a person signed in, live').toEqual(annaPlain.live)
  expect(annaWith.again, 'a person signed in, asked again').toEqual(annaPlain.again)
  expect(visitorAskedWith).toEqual(await requestsOf(desk, page, undefined, '/help'))
  expect(annaAskedWith).toEqual(await requestsOf(desk, page, anna, '/help'))
}

/** -015. What the page's navigation is answered, in an app that serves no organisation. */
const expectNavigationUnchanged = async (page: Page): Promise<void> => {
  const answer = await page.request.get('/', { headers: { 'X-Sovrium-Partial': 'content' } })
  const body = await answer.text()
  expect(body).toContain('Every job of the week')
  expect(`${JSON.stringify(answer.headers())} ${body}`).not.toMatch(/organi[sz]ation/i)
}

const PLAIN_PAGE = [{ type: 'text', element: 'h1', content: 'Every job of the week' }]

/** -016 */
const expectConfigJudged = async (): Promise<void> => {
  const block = { type: SWITCHER }
  await expectRefused(
    onePage({}, [block]),
    ['"today"', SWITCHER, 'auth.organizations'],
    'the block without organisations'
  )
  await expectAccepted(
    onePage({ organizations: {} }, [block, { type: 'container', children: [block] }]),
    'twice'
  )
}

// ─── The specs ──────────────────────────────────────────────────────────────

const SQLITE = { databaseEngine: 'sqlite', people: [] } as const

test.describe('US-PAGES-ORGANIZATIONS-SWITCHER: The organisation switcher', () => {
  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-001: the button names the organisation she works in and her role there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a person who is a member of one workshop and owns another
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she opens a page while she works in the first, then in the second
      // THEN: the button carries the initials, the name and her role of each in turn
      await expectWhereSheWorks({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-002: the menu lists hers with her roles, and no other',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a person of two workshops, and a third that is not hers
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she opens the menu
      // THEN: it lists her two with her roles, the current one marked, and the page never names the third
      await expectHerOrganizationsListed({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-003: choosing another opens the same page there',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: one job filed in each of her two workshops
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she chooses the second from the list of jobs
      // THEN: the same address lists the job of the second and nothing of the first
      await expectSamePageInTheOther({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-004: chosen from a record, she lands where a sign-in lands',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: the page of one job of the first workshop
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she chooses the second from it
      // THEN: she is on the home page of the app, in the second
      await expectLandingFromARecord({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-005: chosen from a page the second does not open to her, she lands where a sign-in lands',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an owner of the first, a member of the second, on a page for owners
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she chooses the second from it
      // THEN: she is on the home page of the app, never on a missing page
      await expectLandingFromAClosedPage({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-006: with one organisation it is a name and nothing to press',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a member of one workshop who may not open another
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: he opens a page
      // THEN: he reads the name of his workshop over the name of the app, without a button
      await expectANameAndNothingToPress({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-007: the last line opens an organisation, for who may',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app where staff alone open one, a person of two and an administrator of two
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: each opens the menu, and the administrator presses its last line
      // THEN: the person is offered none, and the administrator is asked for a name
      await expectOpenOffered({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-008: with one organisation and the right to open another, there is a menu',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app where any person opens one, and a member of one workshop
      const scene = await startTenantApp(larkfield({ creation: 'members' }), SQLITE)
      // WHEN: he presses the switcher
      // THEN: the menu holds his workshop and the line that opens another
      await expectMenuOfOne({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-009: nothing is drawn for who belongs to none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app that takes guests
      const scene = await startTenantApp(larkfield({ guests: true }), SQLITE)
      // WHEN: a visitor, a guest and an administrator of no organisation open its home page
      // THEN: the page is there without the block, which a person of two reads twice
      await expectNothingDrawn({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-010: placed twice, both name the same one and either changes it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a page with the block in the sidebar and in its header
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she changes from the header on a phone, then back from the sidebar
      // THEN: the other names the new one each time
      await expectBothPlacesAgree({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-011: one closed since the page was opened is refused in a sentence',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an open menu listing a workshop that closes meanwhile
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she chooses it
      // THEN: she stays where she was, a sentence says it is closed, and it is listed no more
      await expectAClosedOneRefused({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-012: it is used with the keyboard alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a person of two workshops with her focus on the button
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she opens the menu, leaves it with Escape, opens it again and chooses with the arrows
      // THEN: focus comes back to the button, each entry says its role, and she works in the second
      await expectKeyboardAlone({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-013: it speaks French in a French app, in the app’s own words',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app in French that rewords the line opening an organisation
      const scene = await startTenantApp(larkfield({ french: WORKSHOP_WORDS }), SQLITE)
      // WHEN: an administrator of two opens the menu
      // THEN: every word is French and the reworded line is the app's
      await expectFrench({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-014: it asks for nothing until it is opened, and choosing is one write and one load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a page with the block and nothing else that reads
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: it loads, and she then chooses the other workshop
      // THEN: loading asked nothing more, and choosing sent one write and loaded one page
      await expectNoRequestUntilOpened({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-015: a page without an organisation block costs what it costs in an app without them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an app that places the four organisation blocks, and a page with none of them
      const scene = await startTenantApp(larkfield(), { ...SQLITE, env: COUNTED })
      // WHEN: a visitor and a person of two workshops read that page, there and in the
      // same app without the blocks
      // THEN: the two answers are the same but for the name of the app's stylesheet, cost
      // as many statements, and have the browser ask for the same things
      await expectNothingAdded({ scene, executeQuery }, page, () =>
        scene.restart({ app: withoutBlocks(larkfield()) })
      )
      // AND: an app without organisations answers a navigation without a word of them
      await startServerWithSchema(onePage({}, PLAIN_PAGE), {
        databaseEngine: 'sqlite',
        freshDatabase: true,
      })
      await expectNavigationUnchanged(page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-016: the config is refused without organisations, and accepts it twice',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: an app without organisations, and one with
      // WHEN: each places the block, the second one twice on a page
      // THEN: the first is refused naming the page and the key to add, and the second is accepted
      await expectConfigJudged()
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-017: one she was removed from is refused in a sentence of its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an open menu listing a workshop whose owner removes her meanwhile
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she chooses it, working in another, then working in none
      // THEN: the page says she can no longer work there, never that it is closed
      await expectARemovedOneRefused({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-018: it offers to open an organisation exactly when the API says she may',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: an app where members open organisations, whose record requires a value only
      // staff may write, a member of one of them and an administrator of another
      const scene = await startTenantApp(gradedByStaff(), SQLITE)
      // WHEN: each asks the API whether she may open one, then reads the switcher
      // THEN: the switcher offers it to who may, and there is nothing to press for who may not
      await expectSameAnswerAsTheApi({ scene, executeQuery }, page)
    }
  )

  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-019: a choice that fails, whatever the answer, is said in a sentence and leaves her where she works',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a person of two workshops, and a choice that is not answered, or refused
      const scene = await startTenantApp(larkfield(), SQLITE)
      // WHEN: she chooses the other workshop
      // THEN: a sentence names it each time, she is still in the first, and may choose again
      await expectAFailureSaid({ scene, executeQuery }, page)
    }
  )
})

// ─── The regression ─────────────────────────────────────────────────────────

eachDialect('Regression', (dialect) => {
  test(
    'APP-PAGES-ORGANIZATION-SWITCHER-REGRESSION: a person of two organisations changes where she works',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startTenantApp, startServerWithSchema, executeQuery, page }) => {
      test.setTimeout(480_000)
      const app = larkfield({ guests: true })
      const scene = await startTenantApp(app, {
        databaseEngine: dialect,
        people: [],
        env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
      })
      const desk = { scene, executeQuery }

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-001: where she works', async () => {
        await expectWhereSheWorks(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-002: the menu', async () => {
        await expectHerOrganizationsListed(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-003: from a list', async () => {
        await expectSamePageInTheOther(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-004: from a record', async () => {
        await expectLandingFromARecord(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-005: from a page for owners', async () => {
        await expectLandingFromAClosedPage(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-006: one organisation', async () => {
        await expectANameAndNothingToPress(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-007: the line that opens one', async () => {
        await expectOpenOffered(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-009: nobody’s organisation', async () => {
        await expectNothingDrawn(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-010: placed twice', async () => {
        await expectBothPlacesAgree(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-011: one closed meanwhile', async () => {
        await expectAClosedOneRefused(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-017: one she was removed from', async () => {
        await expectARemovedOneRefused(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-019: a choice that fails', async () => {
        await expectAFailureSaid(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-012: the keyboard', async () => {
        await expectKeyboardAlone(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-014: what it asks', async () => {
        await expectNoRequestUntilOpened(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-008: a menu of one', async () => {
        await scene.restart({ app: larkfield({ creation: 'members' }) })
        await expectMenuOfOne(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-018: who may open one', async () => {
        await scene.restart({ app: gradedByStaff() })
        await expectSameAnswerAsTheApi(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-013: in French', async () => {
        await scene.restart({ app: larkfield({ french: WORKSHOP_WORDS }) })
        await expectFrench(desk, page)
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-016: the config', async () => {
        await expectConfigJudged()
      })

      await test.step('APP-PAGES-ORGANIZATION-SWITCHER-015: a page without it', async () => {
        await scene.restart({ app: larkfield(), env: COUNTED })
        await expectNothingAdded(desk, page, () =>
          scene.restart({ app: withoutBlocks(larkfield()), env: COUNTED })
        )
        await startServerWithSchema(onePage({}, PLAIN_PAGE), {
          databaseEngine: dialect,
          freshDatabase: true,
          stopPreviousFirst: true,
        })
        await expectNavigationUnchanged(page)
      })
    }
  )
})
