/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { items, itemTitled, itemTitles, listNamed } from '@/specs/admin/_items'
import { joinersOffice, officeOfOneCompany } from '@/specs/admin/organizations/_joiners-office'
import { eachDialect, expect, test } from '@/specs/fixtures'
import { readJson } from '@/specs/helpers/two-organizations'
import {
  cellUnder,
  columnsOf,
  openConsole,
  speakFrenchTo,
  statementsOf,
  surface,
  wordsOf,
} from './_customer-organizations'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the organisation of each record, in the console
 *
 * User Story: US-ADMIN-CONSOLE-DASHBOARD-RECORDS-ORGANIZATION
 * Source: docs/user-stories/as-business-admin/admin/console/dashboard/records-organization.md
 * Decision: DEC-2065 (points 24 and 27)
 * Contract: `recordOrganizationNamesSchema` in
 * src/domain/models/api/auth/organization-surfaces/staff-organizations.ts
 *
 * The records page has specs of its own; every scene here is an app that serves several
 * customers.
 *
 * In process, but for the criteria read on the two databases: a worker keeps
 * one engine in process, so those spawn a server each.
 */

test.use({ serverMode: 'inprocess' })

const RECORDS = '/_admin/records'
const ON_A_DATABASE = { mode: 'spawn', env: { SOVRIUM_DB_QUERY_HEADER: 'on' } } as const

interface Desk {
  readonly scene: TenantScene
  readonly page: Page
}

interface RecordsAnswer {
  readonly records: readonly {
    readonly id: string
    readonly fields: Readonly<Record<string, unknown>>
  }[]
  readonly organizations?: Readonly<Record<string, string | null>>
}

const recordsApi = (table: string): string => `/api/tables/${table}/records`
const trashApi = (table: string): string => `${recordsApi(table)}?deleted=true`
const exportApi = (table: string): string => `/api/tables/${table}/export`
const recordPage = (table: string, id: string | number): string => `${RECORDS}/${table}/${id}`

const records = (page: Page): Locator => listNamed(surface(page), /^(Records|Enregistrements) /)
const titles = (page: Page): Locator => itemTitles(records(page))

const openRecords = async ({ scene, page }: Desk, table: string, person?: ScenePerson) => {
  await scene.showPageAs(person ?? scene.people.admin)
  await openConsole(page, `${RECORDS}/${table}`)
  await expect(items(records(page)).first()).toBeVisible()
}

/** The number under the list: a narrowed one is also said to a screen reader, out of sight. */
const saysHowMany = (page: Page, count: number): Promise<void> =>
  expect(
    surface(page)
      .locator('[data-slot="data-table-pagination"]')
      .getByText(count === 1 ? '1 record' : `${count} records`, { exact: true })
  ).toBeVisible()

/** The filter that keeps one organisation. It names the one it keeps. */
const filter = (page: Page): Locator =>
  surface(page).getByRole('combobox', { name: /organisation/i })

/** Keep one organisation, typing a part of its name to find it. */
const keepTo = async (page: Page, name: string, typed = name): Promise<void> => {
  await filter(page).click()
  await page.keyboard.type(typed)
  await page.getByRole('option', { name, exact: true }).click()
  await expect(filter(page)).toContainText(name)
}

/** A customer with nobody in it: these specs are about records, not people. */
const aCustomerWith = async (
  scene: TenantScene,
  name: string,
  jobs: readonly string[]
): Promise<SceneOrganization & { readonly jobs: readonly (string | number)[] }> => {
  const organization = await scene.createOrganization(name, [])
  const ids: (string | number)[] = []
  for (const title of jobs) ids.push(await scene.seedRecord('jobs', { title }, organization))
  return { ...organization, jobs: ids }
}

/** An invoice of `organization` that one of its people put in the trash. */
const aDroppedInvoice = async (
  scene: TenantScene,
  number: string,
  [organization, person]: readonly [SceneOrganization, ScenePerson]
): Promise<void> => {
  const id = await scene.seedRecord('invoices', { number, issued_on: '2026-06-02' }, organization)
  const dropped = await person.request.delete(`${recordsApi('invoices')}/${id}`)
  expect(dropped.status(), await dropped.text()).toBe(204)
}

/** A customer erased for good, with the invoices its table keeps ten years. */
const anErasedOne = async (
  scene: TenantScene,
  {
    name,
    owner,
    invoice,
    dropped,
  }: { name: string; owner: string; invoice: string; dropped?: string }
): Promise<SceneOrganization> => {
  const person = await scene.addPerson(owner)
  const organization = await scene.createOrganization(name, [[person, 'owner']])
  await scene.seedRecord('invoices', { number: invoice, issued_on: '2026-06-01' }, organization)
  if (dropped !== undefined) {
    // She signed in before it existed, so she works in none yet.
    await scene.workIn(person, organization)
    await aDroppedInvoice(scene, dropped, [organization, person])
  }
  await scene.underTest.close(person, organization)
  await scene.underTest.erase(organization)
  return organization
}

/** The lines of a file under its header. */
const linesOf = (file: string): readonly string[] => file.trim().split('\n').slice(1)

/** The lines of the file the menu above the list hands over. */
const downloadedLines = async (page: Page): Promise<readonly string[]> => {
  await surface(page).getByRole('button', { name: 'More' }).click()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Download a copy' }).click(),
  ])
  return linesOf(await readFile(await file.path(), 'utf8'))
}

/** What a request answers, word for word. */
const textOf = async (request: APIRequestContext, path: string): Promise<string> => {
  const response = await request.get(path)
  const text = await response.text()
  expect(response.status(), `${path}: ${text}`).toBe(200)
  return text
}

/** The invoices staff read when they keep to `organization`, by number: the live ones, or the trash. */
const invoicesOf = async (
  scene: TenantScene,
  organization: string,
  list: 'live' | 'trash' = 'live'
): Promise<readonly unknown[]> => {
  const trash = list === 'trash' ? '&deleted=true' : ''
  const path = `${recordsApi('invoices')}?organization=${organization}${trash}`
  const { records: kept } = await readJson<RecordsAnswer>(scene.people.admin.request, path)
  return kept.map(({ fields }) => fields['number']).toSorted()
}

/** What an operator can do with the record in front of her, by the names of its controls. */
const controlsThatChange = async (page: Page): Promise<readonly string[]> => {
  const more = surface(page).getByRole('button', { name: 'More' })
  await more.click()
  await expect(page.getByRole('menuitem').first()).toBeVisible()
  const offered = await page.getByRole('menuitem').allInnerTexts()
  await page.keyboard.press('Escape')
  const buttons = await surface(page).getByRole('button').allInnerTexts()
  return [...offered, ...buttons].filter((name) => /edit|change|delete|save|remove/i.test(name))
}

// ─── One helper per criterion ───────────────────────────────────────────────

/** 001 */
const expectToldApart = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  await aCustomerWith(scene, 'Brindle Joinery', ['Garden doors, Mill Lane'])
  await aCustomerWith(scene, 'Copperhill Roofing', ['Garden doors, Mill Lane'])
  await openRecords(desk, 'jobs')

  expect(await columnsOf(records(page))).toContain('Organisation')
  const alike = itemTitled(records(page), 'Garden doors, Mill Lane')
  await expect(alike).toHaveCount(2)
  const whose = await Promise.all(
    [0, 1].map(async (at) => (await cellUnder(alike.nth(at), 'Organisation')).innerText())
  )
  expect(whose.map((name) => name.trim()).toSorted()).toEqual([
    'Brindle Joinery',
    'Copperhill Roofing',
  ])
}

/** 002 */
const expectKeptToOne = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  const hers = Array.from({ length: 3 }, (_, at) => `Hedge line ${at + 1}, Abbey Road`)
  await aCustomerWith(scene, 'Penrose Gardens', hers)
  await aCustomerWith(scene, 'Ruston Glass', ['Shop front, Station Road'])
  const every = (await scene.rows('jobs')).length
  await openRecords(desk, 'jobs')
  await expect(filter(page)).toContainText('All organisations')
  await saysHowMany(page, every)

  await keepTo(page, 'Penrose Gardens')
  await saysHowMany(page, 3)
  await expect(titles(page).filter({ hasNotText: 'Hedge line' })).toHaveCount(0)
  await expect(titles(page)).toHaveCount(3)

  // The address says so to whoever opens it.
  await expect.poll(() => new URL(page.url()).search).not.toBe('')
  await openConsole(page, page.url())
  await expect(filter(page)).toContainText('Penrose Gardens')
  await expect(titles(page)).toHaveCount(3)
  await saysHowMany(page, 3)

  await keepTo(page, 'All organisations', '')
  await saysHowMany(page, every)
}

/** 003 */
const expectFoundAmongHundreds = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  for (let one = 1; one <= 300; one += 1) {
    await scene.createOrganization(`Terrace ${String(one).padStart(3, '0')}`, [])
  }
  await aCustomerWith(scene, 'Walmsley Weathervanes', ['Weathervane, Tockholes'])
  await openRecords(desk, 'jobs')

  await expect(filter(page), 'the filter on an organisation').toBeVisible()
  await filter(page).click()
  await expect(page.getByRole('option').first()).toBeVisible()
  const named = (await page.content()).match(/Terrace \d{3}/g) ?? []
  expect(new Set(named).size, 'organisations listed in the page').toBeLessThan(100)
  await page.keyboard.press('Escape')

  await keepTo(page, 'Walmsley Weathervanes', 'weatherv')
  await expect(titles(page)).toHaveText(['Weathervane, Tockholes'])
  await saysHowMany(page, 1)
}

/** 004 */
const expectReadAndNotChanged = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  const { jobs } = await aCustomerWith(scene, 'Hollis Staircases', ['Oak staircase, Chorley'])
  await scene.showPageAs(scene.people.admin)
  await openConsole(page, recordPage('jobs', jobs[0]!))

  const title = page.getByRole('heading', { level: 1, name: 'Oak staircase, Chorley' })
  await expect(title).toBeVisible()
  await expect(
    surface(page).locator('header').filter({ has: title }),
    'beside its title'
  ).toContainText('Hollis Staircases')
  await expect(surface(page)).toContainText('Its people change it in the app.')
  await expect(
    surface(page).locator('input, textarea, select, [contenteditable="true"], [role="combobox"]')
  ).toHaveCount(0)
  expect(await controlsThatChange(page), 'what would change it').toEqual([])
}

/** 005 */
const expectKeptOnesFound = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  await anErasedOne(scene, { name: 'Larch Cabinets', owner: 'lena-larch', invoice: 'F-2026-014' })
  const other = await scene.createOrganization('Sable Interiors', [])
  await scene.seedRecord('invoices', { number: 'F-2026-015', issued_on: '2026-06-02' }, other)

  await openRecords(desk, 'invoices')
  const kept = itemTitled(records(page), 'F-2026-014')
  await expect(await cellUnder(kept, 'Organisation')).toHaveText('Name erased')
  await expect(page.locator('body')).not.toContainText('Larch Cabinets')
  await keepTo(page, 'Name erased')
  await expect(titles(page)).toHaveText(['F-2026-014'])
  await saysHowMany(page, 1)
}

/** 006 */
const expectNewNameRead = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  const mona = await scene.addPerson('mona-kiln')
  const kiln = await scene.createOrganization('Kiln Street Doors', [[mona, 'owner']])
  await scene.workIn(mona, kiln)
  for (const at of [1, 2]) {
    await scene.seedRecord('jobs', { title: `Kiln door ${at}, Darwen` }, kiln)
  }
  await openRecords(desk, 'jobs')
  const hers = itemTitled(records(page), 'Kiln door')
  await expect(hers).toHaveCount(2)
  await expect(await cellUnder(hers.first(), 'Organisation')).toHaveText('Kiln Street Doors')

  const renamed = await mona.request.patch(`/api/organizations/${kiln.id}`, {
    data: { name: 'Kiln Street Joinery' },
  })
  expect(renamed.status(), await renamed.text()).toBe(200)

  await openRecords(desk, 'jobs')
  for (const at of [0, 1]) {
    await expect(await cellUnder(hers.nth(at), 'Organisation')).toHaveText('Kiln Street Joinery')
  }
}

/** 007 */
const expectNothingOnASharedOne = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  await aCustomerWith(scene, 'Fylde Ironwork', ['Railings, Lytham'])
  const price = await scene.seedRecord('price_list', { label: 'Oak, per metre' })
  // The same console names them on a table of customers, or this would say nothing.
  await openRecords(desk, 'jobs')
  expect(await columnsOf(records(page))).toContain('Organisation')
  await expect(filter(page)).toBeVisible()

  await openRecords(desk, 'price_list')
  expect(await columnsOf(records(page))).not.toContain('Organisation')
  await expect(filter(page)).toHaveCount(0)
  await openConsole(page, recordPage('price_list', price))
  await expect(page.getByRole('heading', { level: 1, name: 'Oak, per metre' })).toBeVisible()
  await expect(surface(page)).not.toContainText(/organisation|its people/i)
  const answer = await readJson<RecordsAnswer>(scene.people.admin.request, recordsApi('price_list'))
  expect(answer).not.toHaveProperty('organizations')
}

/** 008 */
const expectEveryOneWhereverSheWorks = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  const { adminOwner } = scene.people
  const { a, b } = scene.organizations
  expect(await scene.worksIn(adminOwner), 'she works in the second').toBe(b.id)
  await scene.seedRecord('jobs', { title: 'Skylight, Preston' }, a)
  await scene.seedRecord('jobs', { title: 'Reception desk, Garstang' }, b)

  await openRecords(desk, 'jobs', adminOwner)

  const whose = async (title: string) => cellUnder(itemTitled(records(page), title), 'Organisation')
  await expect(await whose('Skylight, Preston')).toHaveText(a.name)
  await expect(await whose('Reception desk, Garstang')).toHaveText(b.name)
}

/** 009 */
const expectNamesBesideTheRecords = async (scene: TenantScene): Promise<void> => {
  const { admin, memberA } = scene.people
  const { a, b } = scene.organizations
  const erased = await anErasedOne(scene, {
    name: 'Wyre Panels',
    owner: 'ezra-wyre',
    invoice: 'F-2026-013',
    dropped: 'F-2026-015',
  })
  const jobs: (string | number)[] = []
  for (const title of ['Sash windows, Preston', 'Oak staircase, Chorley']) {
    jobs.push(await scene.seedRecord('jobs', { title }, a))
  }
  await scene.seedRecord('jobs', { title: 'Counter, Garstang' }, b)

  const asked = await readJson<RecordsAnswer>(admin.request, recordsApi('jobs'))
  expect(asked.organizations, 'one for each organisation of the answer').toEqual({
    [a.id]: a.name,
    [b.id]: b.name,
  })
  expect(
    asked.records.map(({ fields }) => asked.organizations![String(fields['organization'])]),
    'each record finds its own'
  ).not.toContain(undefined)
  const one = await readJson<RecordsAnswer>(admin.request, `${recordsApi('jobs')}/${jobs[0]}`)
  expect(one.organizations, 'on one record').toEqual({ [a.id]: a.name })
  const kept = await readJson<RecordsAnswer>(admin.request, recordsApi('invoices'))
  expect(kept.organizations, 'an erased one').toEqual({ [erased.id]: null })

  // Of all the invoices, staff keep to one organisation, or to every erased one.
  const gone = await anErasedOne(scene, {
    name: 'Bowland Gates',
    owner: 'gail-bowland',
    invoice: 'F-2026-011',
    dropped: 'F-2026-016',
  })
  await scene.seedRecord('invoices', { number: 'F-2026-012', issued_on: '2026-06-03' }, a)
  expect(await invoicesOf(scene, 'erased')).toEqual(['F-2026-011', 'F-2026-013'])
  expect(await invoicesOf(scene, gone.id)).toEqual(['F-2026-011'])
  expect(await invoicesOf(scene, a.id)).toEqual(['F-2026-012'])
  // The deleted ones are kept to them the same way.
  await aDroppedInvoice(scene, 'F-2026-014', [a, memberA])
  const { records: trash } = await readJson<RecordsAnswer>(admin.request, trashApi('invoices'))
  expect(trash.map(({ fields }) => fields['number']).toSorted(), 'every deleted one').toEqual([
    'F-2026-014',
    'F-2026-015',
    'F-2026-016',
  ])
  expect(await invoicesOf(scene, a.id, 'trash'), 'deleted, of one').toEqual(['F-2026-014'])
  expect(await invoicesOf(scene, gone.id, 'trash'), 'deleted, of an erased one').toEqual([
    'F-2026-016',
  ])
  expect(await invoicesOf(scene, 'erased', 'trash'), 'deleted, of every erased one').toEqual([
    'F-2026-015',
    'F-2026-016',
  ])

  for (const path of [recordsApi('jobs'), `${recordsApi('jobs')}/${jobs[0]}`]) {
    const hers = await memberA.request.get(path)
    const text = await hers.text()
    expect(hers.status(), text).toBe(200)
    expect(text, 'a member reads her records').toContain('Sash windows, Preston')
    expect(text, 'without the id').not.toContain(a.id)
    expect(text, 'nor the name').not.toContain(a.name)
    expect(JSON.parse(text)).not.toHaveProperty('organizations')
  }
  // Naming one changes nothing of what she reads, her own included.
  for (const path of [recordsApi('jobs'), exportApi('jobs')]) {
    const hers = await textOf(memberA.request, path)
    expect(hers).toContain('Sash windows, Preston')
    for (const named of ['erased', a.id, b.id]) {
      const asked = await textOf(memberA.request, `${path}?organization=${named}`)
      expect(asked, `${path} as without it`).toBe(hers)
    }
  }
  const herTrash = await textOf(memberA.request, trashApi('invoices'))
  expect(herTrash).toContain('F-2026-014')
  for (const named of ['erased', a.id, b.id]) {
    const asked = await textOf(memberA.request, `${trashApi('invoices')}&organization=${named}`)
    expect(asked, 'her deleted ones as without it').toBe(herTrash)
  }
}

/** 014 */
const expectNamesBesideTheTrash = async (scene: TenantScene): Promise<void> => {
  const { admin, memberA } = scene.people
  const { a } = scene.organizations
  const erased = await anErasedOne(scene, {
    name: 'Lune Valley Doors',
    owner: 'ada-lune',
    invoice: 'F-2026-021',
    dropped: 'F-2026-022',
  })
  await aDroppedInvoice(scene, 'F-2026-023', [a, memberA])

  const byItsList = await readJson<RecordsAnswer>(admin.request, trashApi('invoices'))
  const byItsRoute = await readJson<RecordsAnswer>(admin.request, '/api/tables/invoices/trash')

  expect(byItsList.organizations).toMatchObject({ [a.id]: a.name, [erased.id]: null })
  expect(byItsRoute.organizations, 'the same names at both addresses').toEqual(
    byItsList.organizations
  )
  const hers = await textOf(memberA.request, '/api/tables/invoices/trash')
  expect(hers, 'a member reads her deleted ones').toContain('F-2026-023')
  expect(hers, 'without the id').not.toContain(a.id)
  expect(JSON.parse(hers)).not.toHaveProperty('organizations')
}

/** 010 */
const expectNamedInTheFile = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  const wyre = await aCustomerWith(scene, 'Station Road Signs', ['Panelling, Fleetwood'])
  const ribble = await aCustomerWith(scene, 'Ribble Joists', ['Joists, Clitheroe'])
  await openRecords(desk, 'jobs')

  const lines = await downloadedLines(page)
  expect(lines, 'every record').toHaveLength((await scene.rows('jobs')).length)
  const lineOf = (title: string) => lines.find((line) => line.includes(title))
  expect(lineOf('Panelling, Fleetwood')).toContain(wyre.name)
  expect(lineOf('Joists, Clitheroe')).toContain(ribble.name)

  // The file staff ask a program for keeps to one organisation, or to the erased ones.
  for (const [name, owner, invoice] of [
    ['Calder Shutters', 'cass-calder', 'F-2026-021'],
    ['Hodder Fencing', 'hal-hodder', 'F-2026-022'],
  ] as const) {
    await anErasedOne(scene, { name, owner, invoice })
  }
  const asked = (table: string, organization: string) =>
    textOf(scene.people.admin.request, `${exportApi(table)}?organization=${organization}`)
  const ofOne = linesOf(await asked('jobs', wyre.id))
  expect(ofOne).toHaveLength(1)
  expect(ofOne[0]).toContain('Panelling, Fleetwood')
  await scene.seedRecord('invoices', { number: 'F-2026-023', issued_on: '2026-06-04' }, ribble)
  const ofTheErased = await asked('invoices', 'erased')
  expect(linesOf(ofTheErased), 'as many as the list').toHaveLength(
    (await invoicesOf(scene, 'erased')).length
  )
  expect(ofTheErased).toContain('F-2026-021')
  expect(ofTheErased).toContain('F-2026-022')
  expect(ofTheErased).not.toMatch(/F-2026-023|Calder|Hodder/)

  // What she keeps above the list is what the copy holds.
  await keepTo(page, 'Station Road Signs')
  await expect(titles(page)).toHaveText(['Panelling, Fleetwood'])
  const copied = await downloadedLines(page)
  expect(copied, 'the copy of what she keeps').toHaveLength(1)
  expect(copied[0]).toContain('Panelling, Fleetwood')
}

/** 011, in an app that serves one company. */
const expectAsItWas = async (page: Page): Promise<void> => {
  const { request } = page
  const written = await request.post(recordsApi('jobs'), {
    data: { fields: { title: 'Oak staircase, Chorley', stage: 'Planned' } },
  })
  expect(written.status(), await written.text()).toBe(201)
  const { id } = (await written.json()) as { readonly id: string }

  await openConsole(page, `${RECORDS}/jobs`)
  expect(await columnsOf(records(page))).toEqual(['Title', 'Stage'])
  await expect(filter(page)).toHaveCount(0)
  await openConsole(page, recordPage('jobs', id))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oak staircase, Chorley')
  await expect(surface(page)).not.toContainText(/organisation|its people/i)

  const list = await readJson<RecordsAnswer>(request, recordsApi('jobs'))
  expect(Object.keys(list).toSorted()).toEqual(['appliedQuery', 'pagination', 'records'])
  const fields = { title: 'Oak staircase, Chorley', stage: 'Planned' }
  expect(list.records.map((record) => record.fields)).toEqual([fields])
  const one = await readJson<object>(request, `${recordsApi('jobs')}/${id}`)
  expect(Object.keys(one).toSorted()).toEqual([
    'createdAt',
    'fields',
    'id',
    'stage',
    'title',
    'updatedAt',
  ])
}

/** 012 */
const expectNamedInOneStatement = async (scene: TenantScene): Promise<void> => {
  const { admin, memberA } = scene.people
  const { a } = scene.organizations
  const wholePage = `${recordsApi('jobs')}?limit=100`
  const namesIn = async (request: APIRequestContext): Promise<number> =>
    Object.keys((await readJson<RecordsAnswer>(request, wholePage)).organizations ?? {}).length
  await scene.seedRecord('jobs', { title: 'Sash windows, Preston' }, a)
  expect(await namesIn(admin.request), 'one record, one organisation named').toBe(1)
  const ofOne = await statementsOf(admin.request, wholePage)

  for (let one = 1; one <= 20; one += 1) {
    const organization = await scene.createOrganization(`Terrace ${one}`, [])
    for (const title of [`Gutter ${one}`, `Slates ${one}`]) {
      await scene.seedRecord('jobs', { title }, organization)
    }
  }
  expect(await namesIn(admin.request), 'forty-one records, twenty-one named').toBe(21)
  expect(await statementsOf(admin.request, wholePage), 'whatever the number').toBe(ofOne)
  // The same list, unnamed, is what one of its people reads.
  const unnamed = await statementsOf(memberA.request, wholePage)
  expect(ofOne - unnamed, 'what the names cost').toBeLessThanOrEqual(1)
}

/** 013 */
const expectNamedInFrench = async (desk: Desk): Promise<void> => {
  const { scene, page } = desk
  const { admin } = scene.people
  const { jobs } = await aCustomerWith(scene, 'Abbey Scaffolding', ['Scaffold, Whalley'])
  await anErasedOne(scene, { name: 'Abbot Fencing', owner: 'cole-abbot', invoice: 'F-2026-016' })

  const wordsAboutIt = async (): Promise<readonly string[]> => {
    await openRecords(desk, 'jobs')
    expect(await columnsOf(records(page))).toContain('Organisation')
    await filter(page).click()
    await expect(page.getByRole('option').first()).toBeVisible()
    const said = [...(await wordsOf(page.getByRole('listbox')))]
    await page.keyboard.press('Escape')
    said.push(...(await wordsOf(filter(page))))
    await openRecords(desk, 'invoices')
    const kept = itemTitled(records(page), 'F-2026-016')
    said.push(await (await cellUnder(kept, 'Organisation')).innerText())
    await openConsole(page, recordPage('jobs', jobs[0]!))
    await expect(surface(page)).toContainText('Abbey Scaffolding')
    said.push(...(await wordsOf(surface(page))))
    return said
  }

  const ENGLISH = /all organisations|name erased|its people change it/i
  const english = (await wordsAboutIt()).filter((line) => ENGLISH.test(line))
  for (const said of ['All organisations', 'Name erased', 'Its people change it']) {
    expect(english.join('\n'), 'the English says it').toContain(said)
  }
  await speakFrenchTo(admin)
  const french = await wordsAboutIt()
  await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
  expect(french.filter((line) => ENGLISH.test(line))).toEqual([])
  expect(french.join('\n'), 'every organisation').toMatch(/toutes les organisations/i)
}

// ─── The specs ──────────────────────────────────────────────────────────────

const ADMIN_ONLY = { people: ['admin'] } as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-RECORDS-ORGANIZATION: Whose each record is', () => {
  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-001: the list of a customer table names the organisation of each record, and two records alike are told apart by it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: two customers with a job of the same title
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens the list of jobs
      // THEN: a column says whose each of the two is
      await expectToldApart({ scene, page })
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-002: filtering on one organisation shows its records only with their true number, the address keeps it, and "All organisations" shows them all',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: a customer with three jobs and another with one
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator keeps the first, opens the address again, then keeps them all
      // THEN: the list and its number follow each time
      await expectKeptToOne({ scene, page })
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-003: the filter finds an organisation by a part of its name in an app of hundreds, without listing them all in the page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: three hundred and one customers
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens the filter and types a part of one name
      // THEN: the page never held them all, and the one she meant is kept
      await expectFoundAmongHundreds({ scene, page })
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-004: the page of a record shows the organisation beside its title, says its people change it in the app, and offers no edit, no deletion and no field',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: a job of a customer
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens its page
      // THEN: she reads whose it is, and finds nothing to change
      await expectReadAndNotChanged({ scene, page })
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-005: the records kept by law of an erased organisation read "Name erased" and are found by that filter',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: an erased customer whose invoice the law keeps, and another's invoice
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens the invoices and keeps the erased one
      // THEN: its invoice has no name on it, and is the only one left
      await expectKeptOnesFound({ scene, page })
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-006: a renamed organisation reads its new name on every one of its records at the next page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: a customer with two jobs, read once under its first name
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: its owner renames it and the operator opens the list again
      // THEN: both jobs read the new name
      await expectNewNameRead({ scene, page })
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-007: the list and the record of a shared table have no such column, filter nor name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: the price list every customer reads
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator opens it, and one of its lines
      // THEN: nothing says whose it is, as it is nobody's
      await expectNothingOnASharedOne({ scene, page })
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-008: an administrator who works in one organisation still reads the records of every one in the console, each named',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: an administrator who is also the owner of the second customer
      const scene = await startTenantApp(joinersOffice(), { people: ['admin', 'adminOwner'] })
      // WHEN: she opens the jobs in the console
      // THEN: she reads those of the first too, each with its name
      await expectEveryOneWhereverSheWorks({ scene, page })
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-010: a file exported from the list carries the name of the organisation on each line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: the jobs of two customers
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator downloads a copy
      // THEN: each line says whose the job is
      await expectNamedInTheFile({ scene, page })
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-011: an app without organisations has the list, the record and the answers it had',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: the office of one company, with a job
      await startServerWithSchema(officeOfOneCompany())
      await createAuthenticatedAdmin()
      // WHEN: the operator opens the list and the job
      // THEN: neither they nor the answers mention an organisation
      await expectAsItWas(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-013: in French the column, the filter and the line are French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp, page }) => {
      // GIVEN: a job of a customer, and an invoice of an erased one
      const scene = await startTenantApp(joinersOffice(), ADMIN_ONLY)
      // WHEN: the operator reads them in English, then in French
      // THEN: no English word about the organisation is left
      await expectNamedInFrench({ scene, page })
    }
  )
})

eachDialect('US-ADMIN-CONSOLE-DASHBOARD-RECORDS-ORGANIZATION: Read by a program', (dialect) => {
  test(
    "ADMIN-DASHBOARD-RECORDS-ORGANIZATION-009: the records API gives staff the names beside the records, one per organisation of the answer, and keeps a list, the deleted records' too, to one organisation or to the erased ones; a member gets neither id nor name, and naming one changes nothing for her",
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: jobs of two customers, and an invoice of an erased one
      const scene = await startTenantApp(joinersOffice(), {
        ...ON_A_DATABASE,
        databaseEngine: dialect,
        people: ['admin', 'memberA'],
      })
      // WHEN: staff, then a member of the first, ask for the records
      // THEN: staff read each name once, and the member none
      await expectNamesBesideTheRecords(scene)
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-014: both addresses of the deleted records give staff the names beside them, and a member neither id nor name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: a deleted invoice of a customer, and one of an erased one
      const scene = await startTenantApp(joinersOffice(), {
        ...ON_A_DATABASE,
        databaseEngine: dialect,
        people: ['admin', 'memberA'],
      })
      // WHEN: staff, then a member of the first, read the trash of the table
      // THEN: staff read the names the list of deleted records gives, and the member none
      await expectNamesBesideTheTrash(scene)
    }
  )

  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-012: naming the organisations of a page costs one statement whatever the number of records',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startTenantApp }) => {
      // GIVEN: a page of one record, then of forty-one from twenty-one customers
      const scene = await startTenantApp(joinersOffice(), {
        ...ON_A_DATABASE,
        databaseEngine: dialect,
        people: ['admin', 'memberA'],
      })
      // WHEN: staff ask for each, and a member for hers
      // THEN: the two cost the same, one statement more than hers at most
      await expectNamedInOneStatement(scene)
    }
  )
})

// ============================================================================
// REGRESSION TEST (exactly one)
// ============================================================================

test.describe('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-REGRESSION', () => {
  test(
    'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-REGRESSION: an operator reads two records alike, tells them apart, keeps to one customer, opens its record and finds nothing to change',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startTenantApp, startServerWithSchema, createAuthenticatedAdmin, page }) => {
      test.setTimeout(300_000)
      const office = { databaseEngine: 'postgres', ...ON_A_DATABASE } as const

      const desk = await test.step('Setup: the office and its customers', async () => ({
        scene: await startTenantApp(joinersOffice(), {
          ...office,
          people: ['admin', 'adminOwner', 'memberA'],
        }),
        page,
      }))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-009: the names beside the records', () =>
        expectNamesBesideTheRecords(desk.scene))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-001: told apart', () =>
        expectToldApart(desk))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-002: kept to one', () =>
        expectKeptToOne(desk))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-004: read and not changed', () =>
        expectReadAndNotChanged(desk))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-006: renamed', () =>
        expectNewNameRead(desk))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-007: a shared table', () =>
        expectNothingOnASharedOne(desk))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-008: wherever she works', () =>
        expectEveryOneWhereverSheWorks(desk))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-010: in the file', () =>
        expectNamedInTheFile(desk))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-003: among hundreds', () =>
        expectFoundAmongHundreds(desk))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-014: beside the deleted records too', () =>
        expectNamesBesideTheTrash(desk.scene))

      // An office with no erased customer yet: the filter offers "Name erased" once.
      const second = await test.step('Setup: the office again', async () => ({
        scene: await startTenantApp(joinersOffice(), {
          ...office,
          freshDatabase: true,
          people: ['admin', 'memberA'],
        }),
        page,
      }))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-012: one statement', () =>
        expectNamedInOneStatement(second.scene))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-005: kept by law', () =>
        expectKeptOnesFound(second))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-013: in French', () =>
        expectNamedInFrench(second))

      await test.step('ADMIN-DASHBOARD-RECORDS-ORGANIZATION-011: one company', async () => {
        await startServerWithSchema(officeOfOneCompany(), {
          ...office,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        await expectAsItWas(page)
      })
    }
  )
})
