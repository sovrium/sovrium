/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  answered,
  day,
  expectRecord,
  fieldsOf,
  newCompany,
  newPerson,
  newSequence,
  nextNumber,
  openPage,
  putIn,
  recordRows,
  useWorkshop,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: review, and hand people over
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-011),
 * people kept too long, people deleted, and people who become clients.
 */

/** APP-TEMPLATE-PROSPECTING-046 */
async function expectOldPeopleListed(workshop: Workshop, page: Page): Promise<void> {
  const lastHeard = `Knott ${nextNumber()}`
  const neverHeard = `Boyd ${nextNumber()}`
  const recent = `Amory ${nextNumber()}`
  const silent = [
    await newPerson(workshop, { last_name: lastHeard, last_heard_on: day(-1200) }),
    await newPerson(workshop, { last_name: neverHeard, known_since: day(-1300) }),
  ]
  await newPerson(workshop, {
    last_name: recent,
    known_since: day(-1300),
    last_heard_on: day(-30),
  })
  await openPage(page, workshop, '/people/to-review')
  for (const name of [lastHeard, neverHeard]) {
    await expect(recordRows(page).filter({ hasText: name })).toHaveCount(1)
  }
  await expect(recordRows(page).filter({ hasText: recent })).toHaveCount(0)
  for (const { id, email } of silent) {
    expect(await fieldsOf(workshop.nell, 'contacts', id)).toMatchObject({ email })
  }
}

/** APP-TEMPLATE-PROSPECTING-047 */
async function expectDeletedWhole(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const person = await newPerson(workshop)
  const message = await putIn(workshop, person.id, (await newSequence(workshop)).id)
  const answer = await answered(workshop, person.id, 'Not interested')
  await expectRecord(nell, ['messages', message], { state: 'Cancelled' })
  expect((await nell.delete(`/api/tables/contacts/records/${person.id}`)).ok()).toBe(true)
  for (const [table, id] of [
    ['messages', message],
    ['answers', answer],
  ] as const) {
    expect((await nell.get(`/api/tables/${table}/records/${id}`)).status(), table).toBe(404)
  }
}

/** APP-TEMPLATE-PROSPECTING-048 */
async function expectHandedOver(workshop: Workshop): Promise<void> {
  // The file names the company, as API-TABLES-RECORDS-FORMAT-030 asks of every export.
  const { nell } = workshop
  const company = await newCompany(workshop)
  const person = await newPerson(workshop, { company: company.id, phone: '+44 1632 960260' })
  await answered(workshop, person.id, 'Interested')
  await expectRecord(nell, ['contacts', person.id], { state: 'Interested' })
  const file = await nell.get(
    `/api/tables/contacts/export?format=csv&fields=name,email,phone,company&recordIds=${person.id}`
  )
  expect(file.status()).toBe(200)
  const [columns, row] = (await file.text()).trim().split(/\r?\n/)
  expect(columns).toBe('name,email,phone,company')
  expect(row).toContain(person.email)
  expect(row?.endsWith(`,${company.name}`), row).toBe(true)
}

test.describe('US-TEMPLATE-PROSPECTING-011: Review, and hand people over', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-046: people not heard from for three years are listed, and nobody is deleted by the app',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: somebody last heard from more than three years ago, somebody known for longer who
      //        never answered, and somebody known for as long who wrote last month
      // WHEN: Nell opens the people to review
      // THEN: the first two are listed and still in the app, and the third is not listed
      await expectOldPeopleListed(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-047: somebody she deletes leaves with the messages and the answers',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: somebody with a message and an answer
      // WHEN: Nell deletes that person
      // THEN: neither the message nor the answer can be opened any more
      await expectDeletedWhole(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-048: the interested people leave in one file that names each company, ready for the app that follows clients',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: somebody interested, of a company
      // WHEN: Nell exports that person
      // THEN: the file gives the name, the address, the phone number and the name of the company
      await expectHandedOver(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-REVIEW-AND-HAND-PEOPLE-OVER-REGRESSION: Review, and hand people over',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-046: people not heard from for three years are listed, and nobody is deleted by the app', async () => {
        await expectOldPeopleListed(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-047: somebody she deletes leaves with the messages and the answers', async () => {
        await expectDeletedWhole(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-048: the interested people leave in one file that names each company, ready for the app that follows clients', async () => {
        await expectHandedOver(workshop())
      })
    }
  )
})
