/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  add,
  bringIn,
  expectRecord,
  messagesOf,
  newPerson,
  newSequence,
  nextNumber,
  openPage,
  putIn,
  useWorkshop,
  where,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: bring in who to write to
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-002),
 * the first core job: the people, and those who must not be written to.
 */

/** APP-TEMPLATE-PROSPECTING-006 */
async function expectPeopleBroughtIn(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const number = nextNumber()
  const company = `Marlpit ${number}`
  const rows = ['ada', 'ben'].map((name) => ({
    first_name: name,
    last_name: 'Marl',
    email: `${name}.${number}@marlpit.example`,
    company,
  }))
  expect(await bringIn(workshop, 'contacts', rows)).toMatchObject({ created: 2 })

  const [made, ...others] = await where(nell, 'companies', ['name', company])
  expect(others).toEqual([])
  const people = await where(nell, 'contacts', ['company', made!.id])
  expect(people.map(({ fields }) => fields['name'])).toEqual(['ada Marl', 'ben Marl'])
  for (const { id, fields } of people) {
    expect(fields['state']).toBe('To contact')
    expect(await messagesOf(workshop, id)).toEqual([])
  }
}

/** APP-TEMPLATE-PROSPECTING-007 */
async function expectSameFileTwice(workshop: Workshop): Promise<void> {
  const number = nextNumber()
  const rows = [
    {
      first_name: 'Cass',
      last_name: `Rowe ${number}`,
      email: `cass.${number}@rowe.example`,
      company: `Rowe ${number}`,
    },
  ]
  expect(await bringIn(workshop, 'contacts', rows)).toMatchObject({ created: 1 })
  expect(await bringIn(workshop, 'contacts', rows)).toMatchObject({ created: 0, skipped: 1 })
  expect(await where(workshop.nell, 'contacts', ['email', rows[0]!.email])).toHaveLength(1)
  expect(await where(workshop.nell, 'companies', ['name', `Rowe ${number}`])).toHaveLength(1)
}

/** APP-TEMPLATE-PROSPECTING-008 */
async function expectRefusalsBroughtIn(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const person = await newPerson(workshop)
  const message = await putIn(workshop, person.id, (await newSequence(workshop)).id)
  await bringIn(workshop, 'do_not_contact', [
    { address: person.email.toUpperCase(), how: 'Previous tool' },
  ])
  await expectRecord(nell, ['contacts', person.id], { refused: true, state: 'Not interested' })
  await expectRecord(nell, ['messages', message], { state: 'Cancelled' })
}

/** APP-TEMPLATE-PROSPECTING-009 */
async function expectKnownRefusal(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const emails = [`sol.${nextNumber()}@hartfield.example`, `sue.${nextNumber()}@hartfield.example`]
  for (const address of emails) await add(nell, 'do_not_contact', { address, how: 'Previous tool' })
  await bringIn(workshop, 'contacts', [{ first_name: 'Sol', last_name: 'Hart', email: emails[0] }])
  await newPerson(workshop, { first_name: 'Sue', email: emails[1] })
  for (const email of emails) {
    const [person] = await where(nell, 'contacts', ['email', email])
    await expectRecord(nell, ['contacts', person!.id], { refused: true, state: 'Not interested' })
  }
}

/** APP-TEMPLATE-PROSPECTING-010 */
async function expectNothingRestarts(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const email = `tam.${nextNumber()}@brookend.example`
  await bringIn(workshop, 'contacts', [
    { first_name: 'Tam', last_name: 'Brook', email, state: 'In progress' },
  ])
  const [person] = await where(nell, 'contacts', ['email', email])
  await expectRecord(nell, ['contacts', person!.id], { state: 'To contact' })
  expect(await messagesOf(workshop, person!.id)).toEqual([])
}

/** APP-TEMPLATE-PROSPECTING-011 */
async function expectOnePerAddress(workshop: Workshop): Promise<void> {
  const { nell, tomas } = workshop
  const first = await newPerson(workshop, { first_name: 'Orla' })
  const namesake = `orla.${nextNumber()}@ridgeholt.example`
  const rows = [{ first_name: 'Orla', last_name: 'Hallam', email: namesake }]
  expect(await bringIn(workshop, 'contacts', rows)).toMatchObject({ created: 1 })
  expect(await where(nell, 'contacts', ['email', namesake])).toHaveLength(1)
  const again = await tomas.post('/api/tables/contacts/records', {
    data: { fields: { first_name: 'O.', last_name: 'Hallam', email: first.email } },
  })
  expect(again.ok()).toBe(false)
  expect(await where(nell, 'contacts', ['email', first.email])).toHaveLength(1)
}

/** APP-TEMPLATE-PROSPECTING-012 */
async function expectImportButtons(workshop: Workshop, page: Page): Promise<void> {
  for (const path of ['/people', '/do-not-contact']) {
    await openPage(page, workshop, path)
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    const wizard = page.getByRole('dialog')
    await expect(wizard, path).toBeVisible()
    await expect(wizard.locator('input[type="file"]'), path).toBeAttached()
  }

  // A file headed as another tool heads it is read by the app's own words
  await openPage(page, workshop, '/people')
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  const wizard = page.getByRole('dialog')
  await wizard.locator('input[type="file"]').setInputFiles({
    name: 'leads.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Forename,Surname,Work email,Employer,Icebreaker\nAda,Marl,ada@marlpit.example,Marlpit,Your oak gates'
    ),
  })
  await wizard.getByRole('button', { name: /^(next|continue)/i }).click()
  for (const [column, field] of [
    ['Forename', 'first_name'],
    ['Surname', 'last_name'],
    ['Work email', 'email'],
    ['Employer', 'company'],
    ['Icebreaker', 'personal_line'],
  ] as const) {
    await expect(
      wizard.locator(`[data-column="${column}"]`).getByRole('combobox'),
      column
    ).toHaveValue(field)
  }
}

test.describe('US-TEMPLATE-PROSPECTING-002: Bring in who to write to', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-006: people come in from a spreadsheet, each tied to the company it names, and nobody is written to',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a file with two people of the same company, one of them with no address of where it was found
      // WHEN: Nell brings it in
      // THEN: both are there to contact, tied to one new company, and no message is prepared
      await expectPeopleBroughtIn(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-007: bringing the same file in again adds nobody',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a file of one person, brought in once
      // WHEN: Nell brings it in a second time
      // THEN: the person is there once, with her one company
      await expectSameFileTwice(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-008: a list of people not to write to comes in the same way, and stops what is planned for those already here',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: somebody in the middle of a sequence, and a file from the tool used before that names her address in capitals
      // WHEN: Nell brings the file in as people not to contact
      // THEN: she is marked, and her next message is cancelled
      await expectRefusalsBroughtIn(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-009: somebody on that list is recognised when she is brought in or added later',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two addresses on the list of people not to contact
      // WHEN: a file brings one of the two in, and Tomas adds the other by hand
      // THEN: both are marked from the start
      await expectKnownRefusal(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-010: somebody the file says is in the middle of a sequence comes in as somebody to contact, with nothing planned',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a file from the tool used before, where a person reads In progress
      // WHEN: Nell brings it in
      // THEN: the person is to contact, and no message waits
      await expectNothingRestarts(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-011: two people who share a name both come in, and an address already here is never added twice',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: somebody already in the app
      // WHEN: a file brings in her namesake at another company, and Tomas types the first one again
      // THEN: the namesake is added, and the second address is refused
      await expectOnePerAddress(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-012: people and refusals each come in from a button on their own page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nell on the page of the people, then on the page of those not to contact
      // WHEN: she presses Import
      // THEN: each asks for a file, and one headed in another tool's words is read as it is
      await expectImportButtons(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-BRING-IN-WHO-TO-WRITE-TO-REGRESSION: Bring in who to write to',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-006: people come in from a spreadsheet, each tied to the company it names, and nobody is written to', async () => {
        await expectPeopleBroughtIn(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-007: bringing the same file in again adds nobody', async () => {
        await expectSameFileTwice(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-008: a list of people not to write to comes in the same way, and stops what is planned for those already here', async () => {
        await expectRefusalsBroughtIn(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-009: somebody on that list is recognised when she is brought in or added later', async () => {
        await expectKnownRefusal(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-010: somebody the file says is in the middle of a sequence comes in as somebody to contact, with nothing planned', async () => {
        await expectNothingRestarts(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-011: two people who share a name both come in, and an address already here is never added twice', async () => {
        await expectOnePerAddress(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-012: people and refusals each come in from a button on their own page', async () => {
        await expectImportButtons(workshop(), page)
      })
    }
  )
})
