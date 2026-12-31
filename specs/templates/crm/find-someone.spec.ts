/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { part, rows, say, search, TOM, unique, uniquePhone, useTemplate } from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: finding someone
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-003)
 */

const app = useTemplate()

async function expectFoundByAFewLetters(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const byName = unique('Moira Kelso')
  const byEmail = unique('Edmund Voss')
  const byPhone = unique('Gwen Banks')
  const mailbox = `ed-${crypto.randomUUID().slice(0, 6)}`
  const phone = uniquePhone()
  await tom.add('contacts', { name: byName })
  await tom.add('contacts', { name: byEmail, email: `${mailbox}@sluice.example` })
  await tom.add('contacts', { name: byPhone, phone })
  await tom.open('/contacts')
  const found = [
    { typed: 'kels', person: byName, others: [byEmail, byPhone] },
    { typed: `${mailbox}@slu`, person: byEmail, others: [byName, byPhone] },
    { typed: phone.slice(-6), person: byPhone, others: [byName, byEmail] },
  ]
  for (const { typed, person, others } of found) {
    await search(page, 'contacts.search', typed)
    await expect(rows(page).filter({ hasText: person })).toHaveCount(1)
    for (const other of others) {
      await expect(rows(page).filter({ hasText: other })).toHaveCount(0)
    }
  }
}

async function expectFoundFromAnywhere(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  await tom.open('/today')
  const palette = page.getByRole('dialog')
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+k')
    await expect(palette).toBeVisible({ timeout: 1000 })
  }).toPass()
  await palette.getByRole('combobox').fill('Halden')
  await expect(palette.getByRole('option', { name: 'Halden Farm, barn roof 36 kWp' })).toBeVisible()
  await expect(palette.getByRole('option', { name: 'Halden Farm' }).first()).toBeVisible()
  await palette.getByRole('option', { name: 'Ingrid Halden' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ingrid Halden' })).toBeVisible()
}

async function expectFoundThroughTheCompany(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { company, person } = await tom.customer()
  await tom.open('/contacts')
  await search(page, 'contacts.search', company)
  await expect(page.getByRole('main').getByText(say('contacts.none'))).toBeVisible()
  await tom.open('/companies')
  await search(page, 'companies.search', company)
  await rows(page).getByRole('link', { name: company }).click()
  await expect(part(page, say('contacts.many'))).toContainText(person)
}

async function expectImportedPersonFound(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const person = unique('Ottoline Brack')
  await tom.bringIn('contacts', [{ name: person }])
  await tom.open('/contacts')
  await search(page, 'contacts.search', person.toLowerCase())
  await expect(rows(page)).toHaveCount(1)
  await rows(page).getByRole('link', { name: person }).click()
  await expect(page.getByRole('heading', { level: 1, name: person })).toBeVisible()
}

test(
  'APP-TEMPLATE-CRM-160: a few letters of a name or of an email, or a few figures of a phone number, find the person among the contacts',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: three contacts, one known by name, one by email and one by phone
    // WHEN: a few letters of a name, of an email, then the end of a phone number are typed
    // THEN: each time the right person is listed, and the others are not
    await expectFoundByAFewLetters(page)
  }
)

test(
  'APP-TEMPLATE-CRM-161: the search of the whole app finds a person, their company and their deal from one word',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a salesperson on Today
    // WHEN: she opens the search of the app and types one name
    // THEN: the person, the company and the deal are offered, and the person opens
    await expectFoundFromAnywhere(page)
  }
)

test(
  'APP-TEMPLATE-CRM-162: someone known only by their company is found on the page of that company, and the contacts list says to look there',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a person of whom only the company is known
    // WHEN: the company is typed among the contacts, then among the companies
    // THEN: the contacts say where to look, and the page of the company lists the person
    await expectFoundThroughTheCompany(page)
  }
)

test(
  'APP-TEMPLATE-CRM-163: a person brought in from a file with neither email nor phone is found by name',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a file with a name and nothing else
    // WHEN: it is brought in and the name is typed in small letters
    // THEN: the person is listed alone, and the page opens
    await expectImportedPersonFound(page)
  }
)

test(
  'APP-TEMPLATE-CRM-FIND-SOMEONE-REGRESSION: a salesperson finds a customer from whatever she knows',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-160: by a few letters or figures', () =>
      expectFoundByAFewLetters(page))

    await test.step('APP-TEMPLATE-CRM-161: from the search of the app', () =>
      expectFoundFromAnywhere(page))

    await test.step('APP-TEMPLATE-CRM-162: through the company', () =>
      expectFoundThroughTheCompany(page))

    await test.step('APP-TEMPLATE-CRM-163: someone brought in from a file', () =>
      expectImportedPersonFound(page))
  }
)
