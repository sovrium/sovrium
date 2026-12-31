/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { detail, part, rows, say, search, TOM, unique, uniquePhone, useTemplate } from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: bringing lists in
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-009)
 *
 * What a file brings is asserted in the app, through the call the Import button
 * makes once the file is read. How its dialog reads a file is the engine's to
 * prove; that it knows the words of THIS app's `import.yaml` is asserted once.
 */

const app = useTemplate()

async function expectFilesAskedInOrder(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  await tom.open('/bring-in')
  const steps = ['one', 'two', 'three', 'four']
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toContainText(
    steps.map((step) => say(`bring.${step}`))
  )
  for (const step of steps) {
    await expect(page.getByRole('button', { name: say(`bring.${step}-button`) })).toBeVisible()
  }
}

async function expectContactsTiedToTheirCompanies(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const known = unique('Overton Stud')
  const missing = unique('Pilgrim Nurseries')
  const people = [
    { name: unique('Greta Lamb'), company: known, source: 'Trade fair' },
    { name: unique('Silas Orme'), company: missing, source: 'A neighbour' },
  ]
  await tom.add('companies', { name: known })
  await tom.bringIn('contacts', people)
  for (const { name, company, source } of people) {
    await tom.open(`/contacts/${await tom.idOf('contacts', name)}`)
    await expect(page.getByRole('main').getByRole('link', { name: company })).toBeVisible()
    await expect(detail(page, say('field.person-source'))).toHaveText(source)
  }
  await tom.open(`/companies/${await tom.idOf('companies', missing)}`)
  await expect(part(page, say('contacts.many'))).toContainText(people[1]!.name)
}

/** The button knows the words other tools use: a person is filed under her whole name. */
async function expectColumnsKnownByOtherWords(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  await tom.open('/bring-in')
  await page.getByRole('button', { name: say('bring.two-button') }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'people.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Last name,First name,Account,Mobile,Shoe size\nLamb,Greta,Overton Stud,+353 20 915 0101,38'
    ),
  })
  await dialog.getByRole('button', { name: /^(next|continue)/i }).click()
  for (const [column, field] of [
    ['Last name', 'name'],
    ['First name', 'name'],
    ['Account', 'company'],
    ['Mobile', 'phone'],
    ['Shoe size', ''],
  ] as const) {
    await expect(
      dialog.locator(`[data-column="${column}"]`).getByRole('combobox'),
      column
    ).toHaveValue(field)
  }
  await expect(dialog.locator('[data-column="Last name"]')).toContainText('First name + Last name')
}

async function expectSameFileTwiceAddsNobody(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const name = unique('Winifred Ashe')
  const email = `${crypto.randomUUID().slice(0, 8)}@ashe.example`
  await tom.add('contacts', { name, email, role: 'Owner' })
  const file = [{ name, email, role: 'Manager' }]
  await tom.bringIn('contacts', file)
  await tom.bringIn('contacts', file)
  await tom.open('/contacts')
  await search(page, 'contacts.search', email)
  await expect(rows(page)).toHaveCount(1)
  await tom.open(`/contacts/${await tom.idOf('contacts', name)}`)
  await expect(detail(page, say('field.job-title'))).toHaveText('Owner')
}

async function expectAFileWakesNothing(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const phone = uniquePhone()
  const knownId = await tom.add('contacts', { name: unique('Ivor Penn'), phone })
  const contact = Number(knownId)
  const fromFile = { person: unique('I. Penn'), step: unique('Bring the samples') }
  const byHand = { person: unique('Ivor P.'), step: unique('Bring the brochure') }
  await tom.bringIn('contacts', [{ name: fromFile.person, phone }])
  await tom.bringIn('activities', [
    { contact, notes: 'From the old notebook', next_step: fromFile.step },
  ])
  await tom.add('contacts', { name: byHand.person, phone })
  await tom.add('activities', { contact, notes: 'He rang back', next_step: byHand.step })

  await tom.openUntil('/contacts?tab=twice', () =>
    expect(rows(page).filter({ hasText: byHand.person })).toHaveCount(1, { timeout: 2000 })
  )
  await expect(rows(page).filter({ hasText: fromFile.person })).toHaveCount(0)
  const next = part(page, say('section.next'))
  await tom.openUntil(`/contacts/${knownId}`, () =>
    expect(next).toContainText(byHand.step, { timeout: 2000 })
  )
  await expect(part(page, say('activities.many'))).toContainText('From the old notebook')
  await expect(next).not.toContainText(fromFile.step)
}

test(
  'APP-TEMPLATE-CRM-185: the page that brings files in asks for the companies, the contacts, the deals and the calls, in that order',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a salesperson with her lists saved from another tool
    // WHEN: she opens the page that brings files in
    // THEN: it asks for four files, in the order that ties them together
    await expectFilesAskedInOrder(page)
  }
)

test(
  'APP-TEMPLATE-CRM-186: a contacts file ties each person to the company it names, adds the company that is missing, and keeps where each person came from',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a contacts file naming one company already on file, and one that is not
    // WHEN: it is brought in
    // THEN: both people lead to their company, and say where they came from
    await expectContactsTiedToTheirCompanies(page)

    // WHEN: a file headed in another tool's words is chosen with the button
    // THEN: each column is already in its place, the two halves of a name together
    await expectColumnsKnownByOtherWords(page)
  }
)

test(
  'APP-TEMPLATE-CRM-187: the same file brought in twice adds nobody and changes nothing already there',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a contact on file, and a file that gives her another job title
    // WHEN: the file is brought in twice
    // THEN: she is there once, with the job title she had
    await expectSameFileTwiceAddsNobody(page)
  }
)

test(
  'APP-TEMPLATE-CRM-188: a file brought in plans no task and points out no duplicate',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a file with someone who shares a phone number, and one with a past next step
    // WHEN: both are brought in, then the same is typed by hand
    // THEN: only what was typed is pointed out and planned, though all of it is kept
    await expectAFileWakesNothing(page)
  }
)

test(
  'APP-TEMPLATE-CRM-BRING-IN-YOUR-FILES-REGRESSION: a salesperson brings in the lists she had',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-185: the files, in order', () =>
      expectFilesAskedInOrder(page))

    await test.step('APP-TEMPLATE-CRM-186: people tied to their companies', async () => {
      await expectContactsTiedToTheirCompanies(page)
      await expectColumnsKnownByOtherWords(page)
    })

    await test.step('APP-TEMPLATE-CRM-187: the same file twice', () =>
      expectSameFileTwiceAddsNobody(page))

    await test.step('APP-TEMPLATE-CRM-188: nothing woken by a file', () =>
      expectAFileWakesNothing(page))
  }
)
