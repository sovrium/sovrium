/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  LENA,
  SAM,
  SEED_DAY,
  dataGrid,
  listRecords,
  openedDrawer,
  recordRows,
  signIn,
  useSeededTemplate,
} from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: forms and intake (area FRM)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-005)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, FRM-01 to FRM-06
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

const FORM = '/forms/record-delivery'

/** Pick `option` in the form's select labelled `label` (a listbox opened from its trigger). */
async function choose(page: Page, label: RegExp, option: string): Promise<void> {
  const trigger = page.getByLabel(label)
  await expect(trigger).toBeEnabled({ timeout: 15_000 })
  await trigger.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(trigger).toContainText(option)
}

/** Remove every movement whose note is `note`, so the ledger is the seed again. */
async function removeMovements(page: Page, url: string, note: string): Promise<void> {
  for (const row of (await listRecords(page.request, url, 'movements')).filter(
    (r) => r.fields['note'] === note
  )) {
    await page.request.delete(`${url}/api/tables/movements/records/${row.id}`)
  }
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-043 — FRM-01 */
async function expectFormAsksSixQuestions(page: Page, url: string): Promise<void> {
  // The form asks for the six fields of a movement
  await page.goto(`${url}${FORM}`)
  for (const label of [/^Product/, /^Kind/, /^Quantity/, /^Warehouse/, /^Date/, /^Note/]) {
    await expect(page.getByLabel(label).first(), String(label)).toBeVisible()
  }

  // An answer without its quantity is refused and writes nothing
  const before = (await listRecords(page.request, url, 'movements')).length
  const products = await listRecords(page.request, url, 'products')
  const warehouses = await listRecords(page.request, url, 'warehouses')
  const refused = await page.request.post(`${url}/api/forms/record-delivery/submissions`, {
    data: {
      product: products[0]?.id,
      kind: 'Received',
      warehouse: warehouses[0]?.id,
      moved_at: SEED_DAY,
      note: 'No quantity given',
    },
  })
  expect(refused.status()).toBeGreaterThanOrEqual(400)
  expect(await listRecords(page.request, url, 'movements')).toHaveLength(before)
}

/** APP-TEMPLATE-INVENTORY-044 — FRM-04 */
async function expectFormReturnsToLedger(page: Page, url: string): Promise<void> {
  // The form carries its own title and the line that tells the clerk what happens
  await signIn(page, url, LENA)
  await page.goto(`${url}${FORM}`)
  await expect(page.getByText('Record a delivery').first()).toBeVisible()
  await expect(
    page.getByText("Log what arrived. The product's stock on hand updates as soon as you send it.")
  ).toBeVisible()

  // Once sent, it takes the clerk back to the ledger
  await choose(page, /^Product/, 'Jasmine pearls 100 g')
  await choose(page, /^Kind/, 'Received')
  await page.getByLabel(/^Quantity/).fill('6')
  await choose(page, /^Warehouse/, 'Bristol')
  await page.getByLabel(/^Date/).fill(SEED_DAY)
  await page.getByLabel(/^Note/).fill('Kettlebrook note 5102')
  await page.getByRole('button', { name: 'Record delivery', exact: true }).click()
  try {
    await expect(page).toHaveURL(`${url}/movements`)
    await expect(recordRows(dataGrid(page)).first()).toContainText('Jasmine pearls 100 g')
  } finally {
    await signIn(page, url, SAM)
    await removeMovements(page, url, 'Kettlebrook note 5102')
  }
}

/** APP-TEMPLATE-INVENTORY-045 — FRM-02 */
async function expectNoteNumberOnlyForDeliveries(page: Page, url: string): Promise<void> {
  await page.goto(`${url}${FORM}`)
  // A dispatch has no delivery note number to give
  await choose(page, /^Kind/, 'Dispatched')
  await expect(page.getByLabel(/^Delivery note number/)).toBeHidden()
  // A delivery asks for it
  await choose(page, /^Kind/, 'Received')
  await expect(page.getByLabel(/^Delivery note number/)).toBeVisible()
}

/** APP-TEMPLATE-INVENTORY-046 — FRM-03 */
async function expectPrefilledFromTheLink(page: Page, url: string): Promise<void> {
  // A link printed on the loading bay's shelf label fills the product and the warehouse
  await page.goto(`${url}${FORM}?product=TEA-ASM-250&warehouse=Leeds`)
  await expect(page.getByLabel(/^Product/)).toContainText('Assam breakfast tea 250 g', {
    timeout: 15_000,
  })
  await expect(page.getByLabel(/^Warehouse/)).toContainText('Leeds')
}

/** APP-TEMPLATE-INVENTORY-047 — FRM-05 */
async function expectStockCountOneQuestionAPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/forms/stock-count`)
  await expect(page.getByText('Count the stock').first()).toBeVisible()
  // One question on the screen, then Next brings the following one
  await expect(page.getByLabel(/^Warehouse/)).toBeVisible()
  await expect(page.getByLabel(/^Product/)).toBeHidden()
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByLabel(/^Product/)).toBeVisible()
}

/** APP-TEMPLATE-INVENTORY-048 — FRM-06 */
async function expectMovementCorrectedInAForm(page: Page, url: string): Promise<void> {
  const movement = (await listRecords(page.request, url, 'movements'))[0]
  if (movement === undefined) throw new Error('the ledger is empty')
  await page.goto(`${url}/movements?record=${movement.id}`)
  // The movement's sheet offers to correct it in a form, which opens on its answers
  await openedDrawer(page).getByRole('link', { name: 'Correct in a form' }).click()
  await expect(page).toHaveURL(new RegExp(`/forms/`))
  await expect(page.getByLabel(/^Quantity/)).toHaveValue(String(movement.fields['quantity']))
}

test.describe('US-TEMPLATE-INVENTORY-005: Forms and intake', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-043: FRM-01 · the delivery form asks the six questions of a movement and refuses an answer without its quantity',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on /forms/record-delivery
      // WHEN: he reads the form, then sends an answer without a quantity
      // THEN: six questions, and the answer is refused with nothing written
      await expectFormAsksSixQuestions(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-044: FRM-04 · the delivery form shows its own title and promise, and takes the clerk back to the ledger once sent',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lena, a member, on the form
      // WHEN: she records six jasmine pearls received into Bristol
      // THEN: the form names itself and what it does, then opens the ledger with her delivery first
      await expectFormReturnsToLedger(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-045: FRM-02 · the template asks for the delivery note number only when the kind is Received',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the form shows a delivery note number on a Received kind
      // WHEN: Sam picks Dispatched, then Received
      // THEN: the question is hidden, then shown
      await expectNoteNumberOnlyForDeliveries(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-INVENTORY-046: FRM-03 · the template lets a link prefill the delivery form, the product and the warehouse read from the address',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the form reads product and warehouse from its query string
      // WHEN: Sam opens the form from a shelf link
      // THEN: the Assam tea and Leeds are already picked
      await expectPrefilledFromTheLink(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-047: FRM-05 · the template adds a Stock count form that asks one question per page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /forms/stock-count is declared in steps
      // WHEN: Sam opens it
      // THEN: one question at a time, Next bringing the following one
      await expectStockCountOneQuestionAPage(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-INVENTORY-048: FRM-06 · the template adds Correct in a form to a movement sheet, opening the movement in a form on its answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a movement's sheet links to a form opened on that movement
      // WHEN: Sam follows Correct in a form
      // THEN: the form opens with the movement's quantity already in it
      await expectMovementCorrectedInAForm(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-FRM-REGRESSION: the delivery form asks, refuses and returns as the template wires it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-043: six questions, a refusal', async () => {
        await expectFormAsksSixQuestions(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-044: the form returns to the ledger', async () => {
        await expectFormReturnsToLedger(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-045: the delivery note number for deliveries only', async () => {
        await expectNoteNumberOnlyForDeliveries(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-047: the stock count one question a step', async () => {
        await expectStockCountOneQuestionAPage(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-INVENTORY-046 and 048
    }
  )
})
