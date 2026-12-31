/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { card, detail, part, press, rows, say, sendEnquiry, TOM, unique, useTemplate } from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: the requests of a website
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-013)
 */

const app = useTemplate()

async function expectEnquiryWaitingWithACall(page: Page): Promise<void> {
  const name = unique('Edwin Marlow')
  await sendEnquiry(await app.anyone(page), { name })
  await expect(page.getByRole('heading', { name: say('thanks.title') })).toBeVisible()

  const tom = await app.as(page, TOM)
  await tom.open('/enquiries')
  await expect(rows(page).filter({ hasText: name })).toHaveCount(1)
  await tom.openUntil('/today', () =>
    expect(part(page, say('today.due'))).toContainText(name, { timeout: 2000 })
  )
}

async function expectEnquiryBecomesADeal(page: Page): Promise<void> {
  const name = unique('Clementine Rudd')
  const company = unique('Rudd Farm Shop')
  const message = 'Forty square metres, facing south'
  const phone = '+44 1632 960 417'
  await sendEnquiry(await app.anyone(page), { name, company, phone, message })

  const tom = await app.as(page, TOM)
  await tom.open('/enquiries')
  await press(rows(page).filter({ hasText: name }), say('enquiry.follow'))
  await expect(page.getByText(say('enquiry.follow-done'))).toBeVisible()
  await tom.open('/enquiries')
  await expect(rows(page).filter({ hasText: 'Lucie Barrow' })).toHaveCount(1)
  await expect(rows(page).filter({ hasText: name })).toHaveCount(0)
  await tom.open('/enquiries?tab=all')
  await expect(rows(page).filter({ hasText: name })).toContainText(say('enquiry.followed'))
  await tom.open(`/contacts/${await tom.idOf('contacts', name)}`)
  await expect(
    page.getByRole('main').getByRole('link', { name: company, exact: true }).first()
  ).toBeVisible()
  await expect(detail(page, say('field.phone'))).toHaveText(phone)
  await expect(detail(page, say('field.owner'))).toHaveText('Tom Marsh')
  await expect(part(page, say('section.next'))).toContainText(`${name} · ${company}`)
  await tom.open('/deals')
  await card(page, 'New', company).click()
  await expect(page.getByRole('main')).toContainText(message)
  await expect(detail(page, say('field.owner'))).toHaveText('Tom Marsh')
}

async function expectFormInFrench(page: Page): Promise<void> {
  const visitor = await app.anyone(page)
  await visitor.open('/forms/enquiry?lang=fr')
  await expect(page.getByRole('heading', { name: say('form.enquiry.title', 'fr') })).toBeVisible()
  const form = page.locator('form')
  for (const label of ['field.name', 'form.enquiry.company', 'field.phone', 'field.city']) {
    await expect(form.getByRole('textbox', { name: say(label, 'fr') }).first()).toBeVisible()
  }
  await expect(form.getByRole('button', { name: say('form.enquiry.send', 'fr') })).toBeVisible()
  await expect(form).toContainText(say('form.enquiry.privacy', 'fr'))
  await expect(form).not.toContainText(say('form.enquiry.message'))
  await sendEnquiry(visitor, { name: unique('Solène Aubry') }, 'fr')
  await expect(page.getByRole('heading', { name: say('thanks.title', 'fr') })).toBeVisible()
  await expect(page.getByText(say('thanks.next', 'fr'))).toBeVisible()
}

test(
  'APP-TEMPLATE-CRM-202: the public form needs only a name, thanks the visitor, and adds a waiting enquiry with a call to make today',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a visitor who gives only his name
    // WHEN: he sends the public form
    // THEN: he is thanked, his request waits, and a call to him is due today
    await expectEnquiryWaitingWithACall(page)
  }
)

test(
  'APP-TEMPLATE-CRM-203: following up an enquiry adds the contact, their company and a new deal for whoever pressed, ties the call to make to the contact, and the enquiry stops waiting',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a request with a business name and a message
    // WHEN: a salesperson follows it up from the list
    // THEN: the person, her company and a new deal with the message are his, with the call to make
    await expectEnquiryBecomesADeal(page)
  }
)

test(
  'APP-TEMPLATE-CRM-204: the form a French website shows reads in French from its title to the page that thanks the visitor',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a French website that links to the form
    // WHEN: a visitor opens it, then sends it
    // THEN: the title, the questions, the promise, the button and the thanks are in French
    await expectFormInFrench(page)
  }
)

test(
  'APP-TEMPLATE-CRM-TAKE-IN-AN-ENQUIRY-REGRESSION: a request from the website becomes a deal',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-202: a request arrives', () =>
      expectEnquiryWaitingWithACall(page))

    await test.step('APP-TEMPLATE-CRM-203: it becomes a deal', () =>
      expectEnquiryBecomesADeal(page))

    await test.step('APP-TEMPLATE-CRM-204: the form in French', () => expectFormInFrench(page))
  }
)
