/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, getLatestSubmissionByFormName, test } from '@/specs/fixtures'
import type { CalculationField } from '@/domain/models/app/forms'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Calculation Fields
 *
 * User Story: US-FORMS-CALCULATION-FIELDS
 * Schema: src/domain/models/app/forms/fields/calculation.ts
 *
 * A `kind: calculation` field shows a read-only value computed from sibling
 * fields with ONE template expression in the automation `{{...}}` grammar
 * (`{{round (multiply quantity unit_price) 2}}`) — number helpers only, no new
 * language. The browser recomputes it live; the server recomputes it from the
 * submitted inputs, stores it under the field's `name` in the ledger, fills it
 * when the client sent none, and refuses a submission whose value disagrees.
 * A formula naming an unknown field, using a non-number helper, or depending
 * on itself through another calculation is refused at boot.

 */

const ordersTable = {
  id: 1,
  name: 'catering_orders',
  fields: [{ id: 1, name: 'customer', type: 'single-line-text' as const, required: true }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A catering quote: covers × price per cover, plus a chained total with service. */
const quoteForm = (extraFields: readonly CalculationField[] = []) => ({
  id: 1,
  name: 'catering-quote',
  title: 'Catering Quote',
  submitTo: { table: 'catering_orders' },
  fields: [
    { kind: 'table-field' as const, column: 'customer', required: true },
    {
      kind: 'standalone' as const,
      name: 'covers',
      inputType: 'number' as const,
      label: 'Covers',
      required: true,
    },
    {
      kind: 'standalone' as const,
      name: 'price_per_cover',
      inputType: 'number' as const,
      label: 'Price per cover',
      required: true,
    },
    {
      kind: 'calculation' as const,
      name: 'subtotal',
      label: 'Subtotal',
      formula: '{{round (multiply covers price_per_cover) 2}}',
    },
    {
      kind: 'calculation' as const,
      name: 'total_with_service',
      label: 'Total with service',
      formula: '{{round (multiply subtotal 1.1) 2}}',
    },
    ...extraFields,
  ],
})

test.describe('US-FORMS-CALCULATION-FIELDS: a form computes a value from its other answers', () => {
  // ============================================================================
  // @spec tests
  // ============================================================================

  test(
    'APP-FORMS-CALCULATION-001: a calculation shows a read-only value that recomputes in the browser as its inputs change',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The catering quote form
      await startServerWithSchema({
        name: 'calc-live-app',
        tables: [ordersTable],
        forms: [quoteForm()],
      })
      await page.goto('/forms/catering-quote')

      // WHEN: The customer types 24 covers at 18.50
      await page.locator('input[name="covers"]').fill('24')
      await page.locator('input[name="price_per_cover"]').fill('18.50')

      // THEN: The subtotal shows 444 and cannot be typed into
      const subtotal = page.locator('[name="subtotal"]')
      await expect(subtotal).toHaveValue('444')
      await expect(subtotal).not.toBeEditable()

      // WHEN: The customer changes the number of covers
      await page.locator('input[name="covers"]').fill('30')

      // THEN: The subtotal follows without any submit
      await expect(subtotal).toHaveValue('555')
    }
  )

  test(
    'APP-FORMS-CALCULATION-002: a calculation that reads another calculation is computed after it, in the browser and on the server',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The quote form, whose total with service reads the subtotal
      await startServerWithSchema({
        name: 'calc-chain-app',
        tables: [ordersTable],
        forms: [quoteForm()],
      })

      // WHEN: The customer fills the inputs in the page
      await page.goto('/forms/catering-quote')
      await page.locator('input[name="covers"]').fill('20')
      await page.locator('input[name="price_per_cover"]').fill('15')

      // THEN: The chained value is shown from the first one
      await expect(page.locator('[name="subtotal"]')).toHaveValue('300')
      await expect(page.locator('[name="total_with_service"]')).toHaveValue('330')

      // WHEN: A client submits the inputs without any computed value
      const submitted = await request.post('/api/forms/catering-quote/submissions', {
        data: { customer: 'Maison Lemaire', covers: 20, price_per_cover: 15 },
      })

      // THEN: The server computed and stored both, in dependency order
      expect(submitted.status()).toBe(201)
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'catering-quote')
      expect(ledger.data).toMatchObject({ subtotal: 300, total_with_service: 330 })
    }
  )

  test(
    'APP-FORMS-CALCULATION-003: a submitted value that matches the server computation is stored under the field name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The catering quote form
      await startServerWithSchema({
        name: 'calc-store-app',
        tables: [ordersTable],
        forms: [quoteForm()],
      })

      // WHEN: The browser submits the inputs and the values it computed
      const submitted = await request.post('/api/forms/catering-quote/submissions', {
        data: {
          customer: 'Atelier Brunet',
          covers: 12,
          price_per_cover: 22.75,
          subtotal: 273,
          total_with_service: 300.3,
        },
      })

      // THEN: The submission is accepted and the ledger carries the computed values
      expect(submitted.status()).toBe(201)
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'catering-quote')
      expect(ledger.data).toMatchObject({ subtotal: 273, total_with_service: 300.3 })
    }
  )

  test(
    'APP-FORMS-CALCULATION-004: a submission whose computed value was tampered with is refused, naming the field, and nothing is written',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The catering quote form
      await startServerWithSchema({
        name: 'calc-tamper-app',
        tables: [ordersTable],
        forms: [quoteForm()],
      })

      // WHEN: A client posts 40 covers at 25 but claims a subtotal of 1
      const submitted = await request.post('/api/forms/catering-quote/submissions', {
        data: { customer: 'Traiteur Fictif', covers: 40, price_per_cover: 25, subtotal: 1 },
      })

      // THEN: The submission is refused with a field error on the subtotal
      expect(submitted.status()).toBe(400)
      const body = (await submitted.json()) as {
        error: string
        fieldErrors: ReadonlyArray<{ name: string }>
      }
      expect(body.error).toBe('validation_failed')
      expect(body.fieldErrors.map((e) => e.name)).toEqual(['subtotal'])

      // THEN: No record and no ledger row were written
      const records = await executeQuery(`SELECT COUNT(*)::int AS count FROM catering_orders`)
      expect(records.count).toBe(0)
      const ledger = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE form_name = 'catering-quote'`
      )
      expect(ledger.count).toBe(0)
    }
  )

  test(
    'APP-FORMS-CALCULATION-005: a formula naming a field the form does not have is refused at boot, naming the form and the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A quote form whose discount formula names a missing `discount_rate`
      // WHEN: The app boots
      // THEN: Boot fails, naming the form, the calculation and the unknown name
      await expect(
        startServerWithSchema({
          name: 'calc-unknown-ref-app',
          tables: [ordersTable],
          forms: [
            quoteForm([
              {
                kind: 'calculation',
                name: 'discount',
                formula: '{{multiply subtotal discount_rate}}',
              },
            ]),
          ],
        })
      ).rejects.toThrow(/catering-quote[\s\S]*discount[\s\S]*discount_rate/)
    }
  )

  test(
    'APP-FORMS-CALCULATION-006: a formula using a helper outside the number family is refused at boot',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A calculation that tries to upper-case a value
      // WHEN: The app boots
      // THEN: Boot fails, naming the field and the refused helper
      await expect(
        startServerWithSchema({
          name: 'calc-text-helper-app',
          tables: [ordersTable],
          forms: [
            quoteForm([
              { kind: 'calculation', name: 'shouting', formula: '{{uppercase customer}}' },
            ]),
          ],
        })
      ).rejects.toThrow(/shouting[\s\S]*uppercase/)
    }
  )

  test(
    'APP-FORMS-CALCULATION-007: two calculations that depend on each other are refused at boot as a cycle',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A deposit computed from a balance that is computed from the deposit
      // WHEN: The app boots
      // THEN: Boot fails, naming both fields of the cycle
      await expect(
        startServerWithSchema({
          name: 'calc-cycle-app',
          tables: [ordersTable],
          forms: [
            quoteForm([
              { kind: 'calculation', name: 'deposit', formula: '{{subtract subtotal balance}}' },
              { kind: 'calculation', name: 'balance', formula: '{{subtract subtotal deposit}}' },
            ]),
          ],
        })
      ).rejects.toThrow(/cycl[\s\S]*(deposit[\s\S]*balance|balance[\s\S]*deposit)/i)
    }
  )

  // ============================================================================
  // @regression test
  // ============================================================================

  test(
    'APP-FORMS-CALCULATION-REGRESSION: a customer builds a catering quote whose totals follow the inputs, the server agrees with them, and a forged total is refused',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      await test.step('APP-FORMS-CALCULATION-005: an unknown reference is refused at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'calc-regression-bad-ref',
            tables: [ordersTable],
            forms: [
              quoteForm([
                { kind: 'calculation', name: 'discount', formula: '{{multiply subtotal rate}}' },
              ]),
            ],
          })
        ).rejects.toThrow(/discount[\s\S]*rate/)
      })

      await test.step('APP-FORMS-CALCULATION-006: a text helper is refused at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'calc-regression-text-helper',
            tables: [ordersTable],
            forms: [
              quoteForm([{ kind: 'calculation', name: 'loud', formula: '{{uppercase customer}}' }]),
            ],
          })
        ).rejects.toThrow(/loud[\s\S]*uppercase/)
      })

      await test.step('APP-FORMS-CALCULATION-007: a cycle is refused at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'calc-regression-cycle',
            tables: [ordersTable],
            forms: [
              quoteForm([
                { kind: 'calculation', name: 'a_side', formula: '{{add subtotal b_side}}' },
                { kind: 'calculation', name: 'b_side', formula: '{{add subtotal a_side}}' },
              ]),
            ],
          })
        ).rejects.toThrow(/cycl/i)
      })

      await startServerWithSchema({
        name: 'calc-regression-app',
        tables: [ordersTable],
        forms: [quoteForm()],
      })

      await test.step('APP-FORMS-CALCULATION-001: the subtotal follows the inputs live and is read-only', async () => {
        await page.goto('/forms/catering-quote')
        await page.locator('input[name="covers"]').fill('24')
        await page.locator('input[name="price_per_cover"]').fill('18.50')
        await expect(page.locator('[name="subtotal"]')).toHaveValue('444')
        await expect(page.locator('[name="subtotal"]')).not.toBeEditable()
      })

      await test.step('APP-FORMS-CALCULATION-002: the chained total is computed after the subtotal', async () => {
        await expect(page.locator('[name="total_with_service"]')).toHaveValue('488.4')
      })

      await test.step('APP-FORMS-CALCULATION-003: matching values are stored under their names', async () => {
        const submitted = await request.post('/api/forms/catering-quote/submissions', {
          data: {
            customer: 'Atelier Brunet',
            covers: 12,
            price_per_cover: 22.75,
            subtotal: 273,
            total_with_service: 300.3,
          },
        })
        expect(submitted.status()).toBe(201)
        const ledger = await getLatestSubmissionByFormName(executeQuery, 'catering-quote')
        expect(ledger.data).toMatchObject({ subtotal: 273, total_with_service: 300.3 })
      })

      await test.step('APP-FORMS-CALCULATION-004: a forged subtotal is refused', async () => {
        const forged = await request.post('/api/forms/catering-quote/submissions', {
          data: { customer: 'Traiteur Fictif', covers: 40, price_per_cover: 25, subtotal: 1 },
        })
        expect(forged.status()).toBe(400)
        const records = await executeQuery(
          `SELECT COUNT(*)::int AS count FROM catering_orders WHERE customer = 'Traiteur Fictif'`
        )
        expect(records.count).toBe(0)
      })

      await test.step('APP-FORMS-CALCULATION-008: a calculation follows a multi-select as chips are picked and removed, and the order is accepted', async () => {
        await startServerWithSchema(cafeOrderApp, { freshDatabase: true })
        await page.goto('/forms/cafe-order')
        await page.locator('input[name="customer"]').fill('Léa Roux')
        const price = page.locator('[name="price"]')
        await expect(price).toHaveValue('4')
        const extras = page.getByRole('combobox', { name: 'Extras' })
        await extras.click()
        await page.getByRole('option', { name: 'Oat milk' }).click()
        await page.keyboard.press('Escape')
        await expect(price).toHaveValue('6')
        await extras.click()
        await page.keyboard.press('Backspace')
        await page.keyboard.press('Escape')
        await expect(price).toHaveValue('4')
        await extras.click()
        await page.getByRole('option', { name: 'Oat milk' }).click()
        await page.keyboard.press('Escape')
        await expect(price).toHaveValue('6')
        const [sent] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.request().method() === 'POST' &&
              r.url().includes('/api/forms/cafe-order/submissions')
          ),
          page.getByRole('button', { name: /submit/i }).click(),
        ])
        expect([200, 201]).toContain(sent.status())
      })

      await test.step('APP-FORMS-CALCULATION-009: a multi-select keeps its open list in place when an option is picked, so a second option is picked at once', async () => {
        // Same café order app as the step above: no reboot
        await page.goto('/forms/cafe-order')
        const price = page.locator('[name="price"]')
        await expect(price).toHaveValue('4')
        await page.getByRole('combobox', { name: 'Extras' }).click()
        const second = page.getByRole('option', { name: 'Extra shot' })
        await expect(second).toBeVisible()
        await second.evaluate((node) => node.setAttribute('data-kept', 'yes'))
        await page.getByRole('option', { name: 'Oat milk' }).click()
        await expect(price).toHaveValue('6')
        await expect(page.locator('[role="option"][data-kept="yes"]')).toHaveCount(1)
        await second.click({ timeout: 5000 })
        await page.keyboard.press('Escape')
        const chips = page.getByRole('combobox', { name: 'Extras' }).locator('..')
        await expect(chips).toContainText('Oat milk')
        await expect(chips).toContainText('Extra shot')
        await expect(price).toHaveValue('6')
      })
    }
  )
})

// ============================================================================
// A calculation follows a multi-select answer (APP-FORMS-CALCULATION-008)
//
// A multi-select question is drawn as a combobox holding a chip per choice.
// Picking or removing a chip tells the form its value changed, so a calculation reading
// the answer follows it and agrees with the server, which recomputes it.
// ============================================================================

/** A café order: a base price, and two euros more when Oat milk is among the extras. */
const cafeOrderApp = {
  name: 'cafe-order-app',
  tables: [
    {
      id: 1,
      name: 'cafe_orders',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'extras',
          type: 'multi-select' as const,
          options: ['Oat milk', 'Extra shot', 'Vanilla syrup'],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'cafe-order',
      title: 'Café order',
      submitTo: { table: 'cafe_orders' },
      fields: [
        { kind: 'table-field' as const, column: 'customer', required: true },
        { kind: 'table-field' as const, column: 'extras', label: 'Extras' },
        {
          kind: 'calculation' as const,
          name: 'price',
          label: 'Price',
          formula: '{{4}}',
          cases: [
            {
              when: { field: 'extras', operator: 'contains' as const, value: 'Oat milk' },
              formula: '{{6}}',
            },
          ],
        },
      ],
    },
  ],
}

test.describe('US-FORMS-CALCULATION-FIELDS: a calculation follows every kind of answer', () => {
  test(
    'APP-FORMS-CALCULATION-008: a calculation reading a multi-select drawn as a chip combobox recomputes as chips are picked and removed, and the submission is accepted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the café order form, its price at 4 with no extra picked
      await startServerWithSchema(cafeOrderApp)
      await page.goto('/forms/cafe-order')
      await page.locator('input[name="customer"]').fill('Léa Roux')
      const price = page.locator('[name="price"]')
      await expect(price).toHaveValue('4')

      // WHEN: she picks Oat milk among the extras
      const extras = page.getByRole('combobox', { name: 'Extras' })
      await extras.click()
      await page.getByRole('option', { name: 'Oat milk' }).click()
      await page.keyboard.press('Escape')

      // THEN: the price follows at once
      await expect(price).toHaveValue('6')

      // WHEN: she removes it again
      await extras.click()
      await page.keyboard.press('Backspace')
      await page.keyboard.press('Escape')

      // THEN: the price comes back
      await expect(price).toHaveValue('4')

      // WHEN: she picks it once more and sends the order
      await extras.click()
      await page.getByRole('option', { name: 'Oat milk' }).click()
      await page.keyboard.press('Escape')
      await expect(price).toHaveValue('6')
      const [sent] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.request().method() === 'POST' && r.url().includes('/api/forms/cafe-order/submissions')
        ),
        page.getByRole('button', { name: /submit/i }).click(),
      ])

      // THEN: the server agrees with the price and accepts the order
      expect([200, 201]).toContain(sent.status())
    }
  )

  test(
    'APP-FORMS-CALCULATION-009: with a calculation following it, a multi-select keeps its open list in place when an option is picked, so a second option is picked at once',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the café order form, its price following the extras
      await startServerWithSchema(cafeOrderApp)
      await page.goto('/forms/cafe-order')
      const price = page.locator('[name="price"]')
      await expect(price).toHaveValue('4')

      // WHEN: she opens the extras and marks the option she will pick second
      await page.getByRole('combobox', { name: 'Extras' }).click()
      const second = page.getByRole('option', { name: 'Extra shot' })
      await expect(second).toBeVisible()
      await second.evaluate((node) => node.setAttribute('data-kept', 'yes'))

      // AND: she picks Oat milk, the list staying open
      await page.getByRole('option', { name: 'Oat milk' }).click()
      await expect(price).toHaveValue('6')

      // THEN: the list still shows the very option element she marked, not a new one
      await expect(page.locator('[role="option"][data-kept="yes"]')).toHaveCount(1)

      // AND: a second pick lands at once, without the list being redrawn under her
      await second.click({ timeout: 5000 })
      await page.keyboard.press('Escape')
      const chips = page.getByRole('combobox', { name: 'Extras' }).locator('..')
      await expect(chips).toContainText('Oat milk')
      await expect(chips).toContainText('Extra shot')
      await expect(price).toHaveValue('6')
    }
  )
})
