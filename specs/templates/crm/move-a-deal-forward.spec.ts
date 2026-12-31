/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  card,
  choose,
  detail,
  drop,
  fill,
  opened,
  part,
  press,
  saveSheet,
  say,
  TOM,
  unique,
  useTemplate,
  type Visit,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: moving a deal
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-007)
 */

const app = useTemplate()

/** Move a deal from its own page, with the button that lists the stages. */
async function moveTo({ page }: Visit, stage: string): Promise<void> {
  await press(page, say('deal.move'))
  await page.getByRole('menuitemradio', { name: stage }).click()
  await expect(part(page, say('field.stage'))).toContainText(stage)
}

async function expectNameIsEnoughForADeal(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const deal = unique('Roof of the village hall')
  await tom.open('/deals')
  await press(page, say('action.new-deal'))
  await fill(opened(page), say('deals.one'), deal)
  await saveSheet(page)
  await tom.open('/deals')
  await expect(card(page, 'New', deal)).toBeVisible()
}

async function expectMovedWithAButton(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { dealId, deal } = await tom.customer()
  await tom.open(`/deals/${dealId}`)
  await moveTo(tom, say('stage.negotiating'))
  await tom.open('/deals')
  await expect(card(page, 'Negotiating', deal)).toBeVisible()
  await expect(card(page, 'Quote sent', deal)).toHaveCount(0)
}

async function expectMovedByHand(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { deal } = await tom.customer()
  await tom.open('/deals')
  await drop(page, deal, 'Quote sent', 'Negotiating')
  await tom.open('/deals')
  await expect(card(page, 'Negotiating', deal)).toBeVisible()
}

async function expectAmountAndCurrencyChanged(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { dealId, deal } = await tom.customer()
  await tom.open(`/deals/${dealId}`)
  await press(page, say('action.edit'))
  await opened(page)
    .getByRole('spinbutton', { name: say('field.amount') })
    .fill('52300')
  await choose(opened(page), say('field.currency'), 'GBP')
  await saveSheet(page)
  await tom.open(`/deals/${dealId}`)
  await expect(detail(page, say('field.amount'))).toHaveText('52 300 GBP')
  await tom.open('/deals')
  await expect(card(page, 'Quote sent', deal)).toContainText('52 300 GBP')
}

async function expectImportedDealTiedAndMoved(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { person, company } = await tom.customer()
  const deal = unique('Second barn, from the old list')
  await tom.bringIn('deals', [{ name: deal, stage: 'Survey booked', company, contact: person }])
  await tom.open(`/deals/${await tom.idOf('deals', deal)}`)
  await expect(page.getByRole('main').getByRole('link', { name: company })).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: person })).toBeVisible()
  await moveTo(tom, say('stage.design'))
  await tom.open('/deals')
  await expect(card(page, 'Design ready', deal)).toContainText(company)
}

test(
  'APP-TEMPLATE-CRM-176: a deal needs only a name, and waits on the board under New',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a deal of which only the name is known
    // WHEN: a salesperson adds it from the board
    // THEN: its card waits under New after a reload
    await expectNameIsEnoughForADeal(page)
  }
)

test(
  'APP-TEMPLATE-CRM-177: a button moves a deal to another stage, and the board shows it there after a reload',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a deal whose quote is sent
    // WHEN: it is moved to Negotiating from its page
    // THEN: the board, opened again, shows it there and nowhere else
    await expectMovedWithAButton(page)
  }
)

test(
  'APP-TEMPLATE-CRM-178: a card dragged to another column of the board keeps its new stage after a reload',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a card on the board
    // WHEN: it is dragged to the next column and the board is opened again
    // THEN: the card is in the column it was dropped on
    await expectMovedByHand(page)
  }
)

test(
  'APP-TEMPLATE-CRM-179: a member changes the amount and the currency of a deal, and both show on its page and on the board',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a deal in euros
    // WHEN: a member gives it another amount, in pounds
    // THEN: its page and its card show the new amount with its currency
    await expectAmountAndCurrencyChanged(page)
  }
)

test(
  'APP-TEMPLATE-CRM-180: a deal brought in from a file is tied to its company and its contact by name, and moves the same way',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a deals file naming a company and a person already on file
    // WHEN: it is brought in and the deal is moved from its page
    // THEN: the deal leads to both, and its card is at the new stage
    await expectImportedDealTiedAndMoved(page)
  }
)

test(
  'APP-TEMPLATE-CRM-MOVE-A-DEAL-FORWARD-REGRESSION: a salesperson keeps her deals moving',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-176: add one with a name only', () =>
      expectNameIsEnoughForADeal(page))

    await test.step('APP-TEMPLATE-CRM-177: move it with a button', () =>
      expectMovedWithAButton(page))

    await test.step('APP-TEMPLATE-CRM-178: move it on the board', () => expectMovedByHand(page))

    await test.step('APP-TEMPLATE-CRM-179: change its amount and currency', () =>
      expectAmountAndCurrencyChanged(page))

    await test.step('APP-TEMPLATE-CRM-180: move one brought in from a file', () =>
      expectImportedDealTiedAndMoved(page))
  }
)
