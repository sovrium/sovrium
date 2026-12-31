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
  drop,
  fill,
  isoDay,
  longToday,
  opened,
  part,
  press,
  rows,
  saveSheet,
  say,
  TOM,
  unique,
  useTemplate,
  type Visit,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: closing a deal
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-008)
 */

const app = useTemplate()

/** Answer why a deal was lost, in the form that has just opened. */
async function sayWhy({ page }: Visit, note: string): Promise<void> {
  const form = opened(page)
  await expect(form).toContainText(say('lost.title'))
  await choose(form, say('field.why-lost'), say('why.price'))
  await fill(form, say('field.lost-note'), note)
  await saveSheet(page)
}

/** The lost deals show one with its reason, what happened and the stage it had reached. */
async function expectAmongTheLost(visit: Visit, deal: string, note: string): Promise<void> {
  const row = rows(visit.page).filter({ hasText: deal })
  await visit.openUntil('/deals/list?tab=lost', () =>
    expect(row).toContainText(say('stage.quote'), { timeout: 2000 })
  )
  await expect(row).toContainText(say('why.price'))
  await expect(row).toContainText(note)
}

async function expectWon(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId, companyId, dealId, deal } = await tom.customer()
  await tom.open(`/deals/${dealId}`)
  await press(page, say('stage.won'))
  await tom.openUntil(`/deals/${dealId}`, () =>
    expect(part(page, say('field.stage'))).toContainText(longToday(), { timeout: 2000 })
  )
  const status = detail(page, say('field.status'))
  for (const customer of [`/contacts/${contactId}`, `/companies/${companyId}`]) {
    await tom.openUntil(customer, () =>
      expect(status).toHaveText(say('status.customer'), { timeout: 2000 })
    )
  }
  await tom.open('/deals/list?tab=won')
  await expect(rows(page).filter({ hasText: deal })).toHaveCount(1)
}

async function expectLostWithItsReason(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { dealId, deal } = await tom.customer()
  const note = unique('Their neighbour lends them his roof')
  await tom.open(`/deals/${dealId}`)
  await press(page, say('stage.lost'))
  await sayWhy(tom, note)
  await expectAmongTheLost(tom, deal, note)
}

async function expectAskedWhenDropped(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { deal } = await tom.customer()
  const note = unique('They keep the old boiler')
  await tom.open('/deals')
  await drop(page, deal, 'Quote sent', 'Lost')
  await sayWhy(tom, note)
  await expectAmongTheLost(tom, deal, note)
}

async function expectBackInPlay(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const note = unique('A cousin does it for less')
  const { dealId } = await tom.customer({
    stage: 'Lost',
    why_lost: 'Price',
    lost_note: note,
    closed_on: isoDay(0),
  })
  const stage = part(page, say('field.stage'))
  await tom.open(`/deals/${dealId}`)
  await expect(stage).toContainText(say('why.price'))
  await press(page, say('deal.reopen'))
  await tom.openUntil(`/deals/${dealId}`, () =>
    expect(stage).not.toContainText(say('why.price'), { timeout: 2000 })
  )
  await expect(stage).toContainText(say('stage.negotiating'))
  await expect(stage).not.toContainText(longToday())
  expect((await tom.fields('deals', dealId))['lost_note'] ?? '').toBe('')
}

test(
  'APP-TEMPLATE-CRM-181: a won deal is dated today, and its contact and its company become customers',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a deal in play, with a prospect and her company
    // WHEN: a salesperson presses Won on its page
    // THEN: it is won as of today, and both read as customers
    await expectWon(page)
  }
)

test(
  'APP-TEMPLATE-CRM-182: a deal marked as lost asks why, and the lost deals show the reason, what happened and the stage it had reached',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a deal whose quote is sent
    // WHEN: it is marked as lost, and the question that opens is answered
    // THEN: the lost deals say why, what happened, and that a quote had been sent
    await expectLostWithItsReason(page)
  }
)

test(
  'APP-TEMPLATE-CRM-183: a card dropped on Lost asks why it was lost',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a card on the board
    // WHEN: it is dropped on Lost
    // THEN: the same question opens, and its answer is kept
    await expectAskedWhenDropped(page)
  }
)

test(
  'APP-TEMPLATE-CRM-184: a closed deal put back in play loses its closing day, its reason and the note on why it was lost',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a deal lost today for its price, with a note
    // WHEN: it is put back in play
    // THEN: it is negotiating again, with no closing day, no reason and no note
    await expectBackInPlay(page)
  }
)

test(
  'APP-TEMPLATE-CRM-CLOSE-A-DEAL-REGRESSION: a salesperson closes her deals and says why the lost ones were lost',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-181: win one', () => expectWon(page))

    await test.step('APP-TEMPLATE-CRM-182: lose one and say why', () =>
      expectLostWithItsReason(page))

    await test.step('APP-TEMPLATE-CRM-183: lose one on the board', () =>
      expectAskedWhenDropped(page))

    await test.step('APP-TEMPLATE-CRM-184: put one back in play', () => expectBackInPlay(page))
  }
)
