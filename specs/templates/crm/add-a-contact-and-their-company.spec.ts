/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  choose,
  detail,
  fill,
  opened,
  part,
  press,
  rows,
  saveSheet,
  say,
  TOM,
  unique,
  uniquePhone,
  useTemplate,
  type Visit,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: adding people and businesses
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-002)
 */

const app = useTemplate()

interface Person {
  readonly name: string
  readonly company?: string
  readonly jobTitle?: string
}

/** Add a contact as a person would, from the list. */
async function addContact({ page, open }: Visit, person: Person): Promise<void> {
  await open('/contacts')
  await press(page, say('action.add-contact'))
  const form = opened(page)
  await fill(form, say('field.name'), person.name)
  if (person.jobTitle !== undefined) await fill(form, say('field.job-title'), person.jobTitle)
  if (person.company !== undefined) {
    await choose(form, say('companies.one'), new RegExp(person.company), person.company)
  }
  await saveSheet(page)
}

/** The page of each names the other. */
async function expectTied(visit: Visit, person: string, company: string): Promise<void> {
  await visit.open(`/contacts/${await visit.idOf('contacts', person)}`)
  await expect(visit.page.getByRole('main').getByRole('link', { name: company })).toBeVisible()
  await visit.open(`/companies/${await visit.idOf('companies', company)}`)
  await expect(part(visit.page, say('contacts.many'))).toContainText(person)
}

async function expectContactAddedWithCompany(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const person = unique('Maude Ferrier')
  const company = unique('Ferrier Orchards')
  await tom.add('companies', { name: company })
  await addContact(tom, { name: person, company })
  await expectTied(tom, person, company)
}

async function expectMissingCompanyAdded(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const person = unique('Zeb Harkness')
  const company = unique('Harkness Barns')
  await addContact(tom, { name: person, company })
  await expectTied(tom, person, company)
}

async function expectNameIsEnough(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const bare = unique('Odile')
  await addContact(tom, { name: bare })
  await tom.open(`/contacts/${await tom.idOf('contacts', bare)}`)
  await expect(page.getByRole('heading', { level: 1, name: bare })).toBeVisible()

  const shepherd = unique('Bram Tully')
  await addContact(tom, { name: shepherd, jobTitle: 'Keeper of the north barn' })
  await tom.open(`/contacts/${await tom.idOf('contacts', shepherd)}`)
  await expect(detail(page, say('field.job-title'))).toHaveText('Keeper of the north barn')

  const company = unique('Tully and Daughters')
  await tom.open('/companies')
  await press(page, say('action.add-company'))
  await fill(opened(page), say('field.name'), company)
  await fill(opened(page), say('field.industry'), 'Seaweed and salt')
  await saveSheet(page)
  await tom.open(`/companies/${await tom.idOf('companies', company)}`)
  await expect(detail(page, say('field.industry'))).toHaveText('Seaweed and salt')
}

async function expectWebsiteTakenAsTyped(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const company = unique('Quarrymead Dairy')
  const website = `quarrymead-${crypto.randomUUID().slice(0, 6)}.example`
  await tom.open('/companies')
  await press(page, say('action.add-company'))
  await fill(opened(page), say('field.name'), company)
  await fill(opened(page), say('field.website'), website)
  await saveSheet(page)

  await tom.open(`/companies/${await tom.idOf('companies', company)}`)
  // Named as typed, and leading to the https address as the browser resolves it
  await expect(
    page.getByRole('main').getByRole('link', { name: website, exact: true })
  ).toHaveJSProperty('href', `https://${website}/`)
}

async function expectDuplicateKeptAndPointedOut(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const phone = uniquePhone()
  const known = unique('Nell Garvey')
  const again = unique('N. Garvey')
  await tom.add('contacts', { name: known, phone })
  await tom.open('/contacts')
  await press(page, say('action.add-contact'))
  await fill(opened(page), say('field.name'), again)
  await fill(opened(page), say('field.phone'), phone)
  await saveSheet(page)

  const address = `/contacts/${await tom.idOf('contacts', again)}`
  const warning = page.getByRole('main').getByText(say('contact.twice-title'))
  await tom.openUntil(address, () => expect(warning).toBeVisible({ timeout: 2000 }))
  await expect(page.getByRole('main')).toContainText(known)
  await tom.open('/contacts?tab=twice')
  await expect(rows(page).filter({ hasText: again })).toHaveCount(1)

  await tom.open(address)
  await press(page, say('contact.twice-no'))
  await expect(warning).toHaveCount(0)
  await tom.open(address)
  await expect(page.getByRole('heading', { level: 1, name: again })).toBeVisible()
  await expect(warning).toHaveCount(0)
}

test(
  'APP-TEMPLATE-CRM-156: a contact added with the company they work for shows it on their page, and the company page lists them',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a salesperson, and a company already on file
    // WHEN: she adds a contact and picks that company
    // THEN: the contact names the company, and the company lists the contact
    await expectContactAddedWithCompany(page)
  }
)

test(
  'APP-TEMPLATE-CRM-157: a company that is not there yet is added from the contact form, and the new contact is tied to it',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a contact form, and a company nobody has added yet
    // WHEN: its name is typed in the form and the form is saved
    // THEN: the company exists, and the two pages name each other
    await expectMissingCompanyAdded(page)
  }
)

test(
  'APP-TEMPLATE-CRM-158: a name is enough to add a contact or a company, and a job title and an industry take any words',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a person known only by her first name, and a trade no list would hold
    // WHEN: they are added with nothing more
    // THEN: each has its page, with the words that were typed
    await expectNameIsEnough(page)
  }
)

test(
  'APP-TEMPLATE-CRM-159: someone added twice by hand is kept and pointed out, and one press says they are not the same person',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: someone already on file under another spelling, with the same phone number
    // WHEN: she is added again by hand, then said not to be the same person
    // THEN: she is kept and pointed out, and the warning goes for good
    await expectDuplicateKeptAndPointedOut(page)
  }
)

test(
  'APP-TEMPLATE-CRM-208: a website typed without https:// is kept as it was typed, and the company page links to its https address',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a company whose website a salesperson says the way everyone does
    // WHEN: she adds the company and types the website with no https:// in front
    // THEN: it is saved, and the company page shows it as typed and links to the https address
    await expectWebsiteTakenAsTyped(page)
  }
)

test(
  'APP-TEMPLATE-CRM-ADD-A-CONTACT-REGRESSION: a salesperson adds the people and the businesses she meets',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-156: add a contact with her company', () =>
      expectContactAddedWithCompany(page))

    await test.step('APP-TEMPLATE-CRM-157: add a company from the contact form', () =>
      expectMissingCompanyAdded(page))

    await test.step('APP-TEMPLATE-CRM-158: add with a name and nothing more', () =>
      expectNameIsEnough(page))

    await test.step('APP-TEMPLATE-CRM-159: keep and point out a duplicate', () =>
      expectDuplicateKeptAndPointedOut(page))

    await test.step('APP-TEMPLATE-CRM-208: type a website without https://', () =>
      expectWebsiteTakenAsTyped(page))
  }
)
