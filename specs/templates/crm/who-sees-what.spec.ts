/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  card,
  detail,
  fill,
  logCall,
  NORA,
  OMAR,
  opened,
  part,
  press,
  rows,
  RUTH,
  saveSheet,
  say,
  TOM,
  unique,
  useTemplate,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: the four roles
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-012)
 */

const app = useTemplate()

/** Every button that adds, logs or changes something. */
const CHANGES = new Set(
  [
    'action.add-contact',
    'action.add-company',
    'action.add-task',
    'action.add-enquiry',
    'action.log-call',
    'action.plan',
    'action.new-deal',
    'action.edit',
    'action.refused',
    'action.erase',
    'deal.move',
    'stage.won',
    'stage.lost',
    'task.tick',
    'enquiry.follow',
    'ui.delete',
  ].map((key) => say(key))
)

async function buttonsThatChange(page: Page): Promise<readonly string[]> {
  await waitForIslandReady(page)
  const names = await page.getByRole('main').getByRole('button').allInnerTexts()
  return names.map((name) => name.trim()).filter((name) => CHANGES.has(name))
}

const LISTS = [
  { path: '/today', heading: 'today.title' },
  { path: '/tasks', heading: 'tasks.many' },
  { path: '/calls', heading: 'activities.many' },
  { path: '/contacts', heading: 'contacts.many' },
  { path: '/companies', heading: 'companies.many' },
  { path: '/deals', heading: 'deals.many' },
  { path: '/deals/list', heading: 'deals.all' },
  { path: '/enquiries', heading: 'enquiries.many' },
]

async function expectReaderOnlyReads(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId, companyId, dealId, person, company, deal } = await tom.customer()
  await tom.open(`/contacts/${contactId}`)
  expect(await buttonsThatChange(page)).not.toEqual([])

  const ruth = await app.as(page, RUTH)
  const pages = [
    ...LISTS.map(({ path, heading }) => ({ path, title: say(heading) })),
    { path: `/contacts/${contactId}`, title: person },
    { path: `/companies/${companyId}`, title: company },
    { path: `/deals/${dealId}`, title: deal },
  ]
  for (const { path, title } of pages) {
    await ruth.open(path)
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    expect(await buttonsThatChange(page), path).toEqual([])
  }
  expect(await ruth.open('/calls/new')).toBe(404)
  expect(await ruth.open('/bin')).toBe(404)
}

async function expectSheetsOfferAReaderNoDelete(page: Page): Promise<void> {
  const ruth = await app.as(page, RUTH)
  for (const path of ['/tasks', '/calls', '/enquiries']) {
    await ruth.open(path)
    await rows(page).first().locator('td').first().click()
    await expect(opened(page)).toBeVisible()
    await expect(page.getByRole('button', { name: say('ui.delete') })).toHaveCount(0)
  }
}

async function expectAssistantStopsAtDeals(page: Page): Promise<void> {
  const omar = await app.as(page, OMAR)
  const person = unique('Phoebe Larkin')
  const said = unique('Will ring again after lunch')
  await omar.open('/contacts')
  await press(page, say('action.add-contact'))
  await fill(opened(page), say('field.name'), person)
  await saveSheet(page)
  const contact = `/contacts/${await omar.idOf('contacts', person)}`
  await omar.open(contact)
  await press(page, say('action.log-call'))
  await logCall(opened(page), { said })
  await omar.openUntil(contact, () =>
    expect(part(page, say('activities.many'))).toContainText(said, { timeout: 2000 })
  )

  await omar.open('/deals')
  const halden = card(page, 'Quote sent', 'Halden Farm, barn roof 36 kWp')
  await expect(halden).toBeVisible()
  await expect(halden).not.toContainText('EUR')
  await expect(page.getByRole('button', { name: say('action.new-deal') })).toHaveCount(0)
  await omar.open(`/deals/${await omar.idOf('deals', 'Halden Farm, barn roof 36 kWp')}`)
  await expect(detail(page, say('field.owner'))).toHaveText('Tom Marsh')
  await expect(page.getByRole('term').filter({ hasText: say('field.amount') })).toHaveCount(0)
  for (const change of ['action.edit', 'deal.move', 'stage.won', 'stage.lost']) {
    await expect(page.getByRole('button', { name: say(change), exact: true })).toHaveCount(0)
  }
  await omar.open('/figures')
  await expect(page.getByRole('main').getByText(say('figures.assistant'))).toBeVisible()
  await expect(page.getByText(say('figures.won'))).toHaveCount(0)
}

async function expectOnlyAnAdminDeletesABusiness(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { companyId, dealId } = await tom.customer()
  const offered = page.getByRole('main').getByRole('button', { name: say('ui.delete') })
  const pages = [`/companies/${companyId}`, `/deals/${dealId}`]
  for (const path of pages) {
    await tom.open(path)
    await expect(page.getByRole('button', { name: say('action.edit') })).toBeVisible()
    await expect(offered).toHaveCount(0)
  }
  expect(await tom.open('/bin')).toBe(404)

  const nora = await app.as(page, NORA)
  for (const path of pages) {
    await nora.open(path)
    await expect(offered).toBeVisible()
  }
  await nora.open('/bin')
  await expect(page.getByRole('heading', { level: 1, name: say('bin.title') })).toBeVisible()
}

async function expectAppClosedToStrangers(page: Page): Promise<void> {
  const stranger = await app.anyone(page)
  for (const path of ['/', '/today', '/contacts', '/deals/1', '/figures', '/bin']) {
    await stranger.open(path)
    await expect(page).toHaveURL(/\/sign-in/)
  }
  await stranger.open('/forms/enquiry')
  await expect(page.getByRole('heading', { name: say('form.enquiry.title') })).toBeVisible()
  const joined = await page.request.post(new URL('/api/auth/sign-up/email', page.url()).href, {
    data: { name: 'A Stranger', email: 'stranger@post.example', password: 'Let-Me-In-2026' },
  })
  expect(joined.ok()).toBe(false)
}

test(
  'APP-TEMPLATE-CRM-197: a reader opens the lists and the pages and finds nothing to add, to log or to change, and the call form and the bin are not found',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a page that offers a member several changes
    // WHEN: a reader opens it, and every list
    // THEN: she reads them all, no button changes anything, and two pages are not found
    await expectReaderOnlyReads(page)
  }
)

test(
  'APP-TEMPLATE-CRM-198: the sheet of a task, a call or an enquiry offers a reader no way to delete it',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a reader on the tasks, the calls and the enquiries
    // WHEN: she opens the sheet of the first of each
    // THEN: she reads it, and no button deletes it
    await expectSheetsOfferAReaderNoDelete(page)
  }
)

test(
  'APP-TEMPLATE-CRM-199: an assistant adds contacts and logs calls, sees the deals without their amounts, the page of a deal leaving out that line, and cannot change them',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: an assistant who answers the phone
    // WHEN: she adds a contact, logs a call, then opens the deals and the figures
    // THEN: both are kept, the deals name no amount, a deal's page leaves out the line on it,
    // and nothing offers to change them
    await expectAssistantStopsAtDeals(page)
  }
)

test(
  'APP-TEMPLATE-CRM-200: only an admin is offered to delete a company or a deal, and to open the bin',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a company and a deal
    // WHEN: a member, then an admin, opens their pages and the bin
    // THEN: only the admin is offered to delete them, and only she opens the bin
    await expectOnlyAnAdminDeletesABusiness(page)
  }
)

test(
  'APP-TEMPLATE-CRM-201: someone who is not signed in reaches only the sign-in page and the public form, and cannot open an account',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: someone with no account
    // WHEN: he opens pages of the app, then tries to open an account
    // THEN: he is sent to sign in, reads the public form, and gets no account
    await expectAppClosedToStrangers(page)
  }
)

test(
  'APP-TEMPLATE-CRM-WHO-SEES-WHAT-REGRESSION: each account sees and does what its role needs',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-197: a reader reads', () => expectReaderOnlyReads(page))

    await test.step('APP-TEMPLATE-CRM-198: a reader is offered no delete', () =>
      expectSheetsOfferAReaderNoDelete(page))

    await test.step('APP-TEMPLATE-CRM-199: an assistant stops at the deals', () =>
      expectAssistantStopsAtDeals(page))

    await test.step('APP-TEMPLATE-CRM-200: only an admin deletes a business', () =>
      expectOnlyAnAdminDeletesABusiness(page))

    await test.step('APP-TEMPLATE-CRM-201: a stranger stays outside', () =>
      expectAppClosedToStrangers(page))
  }
)
