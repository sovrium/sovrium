/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  agree,
  detail,
  fill,
  isoDay,
  longToday,
  OMAR,
  opened,
  part,
  press,
  rows,
  saveSheet,
  say,
  sendEnquiry,
  TOM,
  unique,
  useTemplate,
  type Visit,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: the duties about people
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-010)
 */

const app = useTemplate()

/** What the public form keeps as the origin of a request, in every language. */
const WEBSITE = 'Web'

/** The page of a contact opens on the refusal, and the day it was made. */
async function expectRefusedToday(page: Page): Promise<void> {
  const refusal = page.getByRole('main').getByRole('alert')
  await expect(refusal).toContainText(say('contact.refused-title'))
  await expect(refusal).toContainText(say('contact.refused-since'))
  await expect(refusal).toContainText(longToday())
}

/** Note, from the page of a contact, that this person asked not to be contacted. */
async function refuse({ page, open }: Visit, contactId: string): Promise<void> {
  await open(`/contacts/${contactId}`)
  await press(page, say('action.refused'))
  await agree(page)
  await expectRefusedToday(page)
}

async function expectSilentPeopleListed(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const forgotten = unique('Hester Vane')
  const neverCalled = unique('Silas Vane')
  const recent = unique('Tobias Vane')
  await tom.bringIn('contacts', [
    { name: forgotten, earlier_contact: isoDay(-1500) },
    { name: neverCalled, known_since: isoDay(-1420) },
    { name: recent, earlier_contact: isoDay(-30) },
  ])
  await tom.open('/today')
  await press(part(page, say('today.silent')), say('today.silent-open'))
  await expect(page).toHaveURL(/\/contacts\?tab=silent/)
  for (const name of [forgotten, neverCalled]) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1)
  }
  await expect(rows(page).filter({ hasText: recent })).toHaveCount(0)
}

async function expectRefusalNoted(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId, person } = await tom.customer()
  await refuse(tom, contactId)
  await tom.open(`/contacts/${contactId}`)
  await expectRefusedToday(page)
  const refusal = part(page, say('activities.many'))
    .getByRole('listitem')
    .filter({ hasText: say('kind.refusal') })
  await expect(refusal).toContainText(String(new Date().getDate()))
  await expect(refusal).toContainText('Tom Marsh')

  const other = await tom.customer()
  const omar = await app.as(page, OMAR)
  await refuse(omar, other.contactId)
  await omar.open('/contacts?tab=refused')
  for (const name of [person, other.person]) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1)
  }
}

async function expectRefusalSurvivesAFile(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const name = unique('Agnes Corr')
  const email = `${crypto.randomUUID().slice(0, 8)}@corr.example`
  const contactId = await tom.add('contacts', { name, email })
  await refuse(tom, contactId)
  await tom.bringIn('contacts', [{ name, email, role: 'Shepherd' }])
  await tom.open(`/contacts/${contactId}`)
  await expect(detail(page, say('field.job-title'))).toHaveText('Shepherd')
  await expectRefusedToday(page)
}

async function expectOriginKept(page: Page): Promise<void> {
  const typed = unique('Lorcan Doyle')
  const visitor = unique('Mabel Quince')
  await sendEnquiry(await app.anyone(page), { name: visitor })

  const tom = await app.as(page, TOM)
  const origin = detail(page, say('field.person-source'))
  const contact = `/contacts/${await tom.add('contacts', { name: typed })}`
  await tom.open(contact)
  await press(page, say('action.edit'))
  await fill(opened(page), say('field.person-source'), 'Met at the county show')
  await saveSheet(page)
  await tom.open(contact)
  await expect(origin).toHaveText('Met at the county show')

  await tom.open('/enquiries')
  await press(rows(page).filter({ hasText: visitor }), say('enquiry.follow'))
  await expect(page.getByText(say('enquiry.follow-done'))).toBeVisible()
  await tom.open(`/contacts/${await tom.idOf('contacts', visitor)}`)
  await expect(origin).toHaveText(WEBSITE)
  await tom.open(`/deals/${await tom.idOf('deals', visitor)}`)
  await expect(detail(page, say('field.deal-source'))).toHaveText(WEBSITE)
}

test(
  'APP-TEMPLATE-CRM-189: people without news for three years are listed apart, and Today points to them',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a file with someone last contacted four years ago, someone known for as long and
    //        never contacted, and someone contacted last month
    // WHEN: Today is opened, and its notice followed
    // THEN: the first two are listed, and the third is not
    await expectSilentPeopleListed(page)
  }
)

test(
  'APP-TEMPLATE-CRM-190: a salesperson or an assistant notes that someone asked not to be contacted, and the page of that person says since when, as does a list apart',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: two contacts who ask on the phone not to be called again
    // WHEN: a salesperson, then an assistant, notes it from the page of the contact
    // THEN: the page says so, with the day and who noted it, and the list apart holds them
    await expectRefusalNoted(page)
  }
)

test(
  'APP-TEMPLATE-CRM-191: a file brought in later with the same person does not undo what they asked',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a contact who asked not to be contacted
    // WHEN: a file with the same person is brought in
    // THEN: the file fills what was empty, and the refusal stands
    await expectRefusalSurvivesAFile(page)
  }
)

test(
  'APP-TEMPLATE-CRM-192: where a person comes from is written by hand, or kept from the public form on the contact and the deal made from their request',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a contact typed by hand, and a visitor who used the public form
    // WHEN: the origin of the first is written, and the request of the second followed up
    // THEN: both pages say where the person comes from, and so does the deal of the second
    await expectOriginKept(page)
  }
)

test(
  'APP-TEMPLATE-CRM-LOOK-AFTER-PERSONAL-DETAILS-REGRESSION: a salesperson respects what people asked',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-189: three years without news', () =>
      expectSilentPeopleListed(page))

    await test.step('APP-TEMPLATE-CRM-190: a refusal noted', () => expectRefusalNoted(page))

    await test.step('APP-TEMPLATE-CRM-191: a refusal kept after a file', () =>
      expectRefusalSurvivesAFile(page))

    await test.step('APP-TEMPLATE-CRM-192: where a person comes from', () => expectOriginKept(page))
  }
)
