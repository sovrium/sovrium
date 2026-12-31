/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for marking a form's optional fields
 *
 * User Story: US-FORMS-OPTIONAL-MARK (docs/user-stories/as-developer/forms/optional-mark.md)
 * Decision: DEC-1822 point 5
 * Schema: src/domain/models/app/forms/display.ts (`requiredMark`)
 */

// ── Marking the optional fields instead of the required ones ─────────────────
//
// A form marks each required field with * and a legend, or follows the other
// convention: it says « Optional » after the few optional fields and marks nothing on
// the required ones (DEC-1822).

/** An order: a required amount and an optional note. */
const ordersTable = {
  id: 1,
  name: 'orders',
  fields: [
    { id: 1, name: 'amount', type: 'decimal' as const },
    { id: 2, name: 'note', type: 'single-line-text' as const },
    { id: 3, name: 'delivery', type: 'single-select' as const, options: ['pickup', 'courier'] },
    { id: 4, name: 'address', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The new-order form, with `display` and extra app keys as the test needs. */
const newOrderApp = (
  display: Record<string, unknown>,
  extra: Record<string, unknown> = {},
  fields: readonly Record<string, unknown>[] = [
    { kind: 'table-field', column: 'amount', label: 'Amount', required: true },
    { kind: 'table-field', column: 'note', label: 'Note' },
  ]
) =>
  ({
    name: 'orders-app',
    tables: [ordersTable],
    forms: [
      {
        id: 1,
        name: 'new-order',
        title: 'New order',
        path: '/new-order',
        submitTo: { table: 'orders' },
        display,
        fields,
      },
    ],
    ...extra,
  }) as unknown as AppEncoded

test.describe('US-FORMS-OPTIONAL-MARK: a form says which fields are optional', () => {
  test(
    'APP-FORMS-659: should end each optional field label with Optional, read as part of its name, and mark no required field with *',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a new-order form that marks its optional fields
      await startServerWithSchema(newOrderApp({ requiredMark: 'optional' }))

      // WHEN: a customer opens it
      await page.goto('/new-order')

      // THEN: the optional note's label ends with the word, in an element of
      // its own, and a screen reader hears it with the field's name
      const noteLabel = page.locator('label[for="field-note"]')
      await expect(noteLabel.locator('[data-form-optional-mark]')).toHaveText('Optional')
      await expect(page.getByRole('textbox', { name: 'Note Optional' })).toBeVisible()

      // AND: the required amount carries neither the word nor a *
      const amountLabel = page.locator('label[for="field-amount"]')
      await expect(amountLabel).toBeVisible()
      await expect(amountLabel.locator('[data-form-optional-mark]')).toHaveCount(0)
      await expect(amountLabel).not.toContainText('*')
      await expect(page.locator('form')).not.toContainText('*')
    }
  )

  test(
    'APP-FORMS-660: should draw no legend about * and still announce every required field as required',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same form, marking its optional fields
      await startServerWithSchema(newOrderApp({ requiredMark: 'optional' }))

      // WHEN: a customer opens it
      await page.goto('/new-order')

      // THEN: there is no legend explaining a mark that is not drawn
      await expect(page.locator('form')).toBeVisible()
      await expect(page.locator('[data-form-required-legend]')).toHaveCount(0)
      await expect(page.locator('form')).not.toContainText('are required')

      // AND: the required amount is still announced as required, and the
      // optional note is not
      await expect(page.locator('#field-amount')).toHaveAttribute('aria-required', 'true')
      await expect(page.locator('#field-note')).not.toHaveAttribute('aria-required', 'true')

      // AND: the default is unchanged: without the key the * and the legend
      // are drawn as before, and no field says Optional
      await startServerWithSchema(newOrderApp({}))
      await page.goto('/new-order')
      await expect(page.locator('[data-form-required-legend]')).toHaveText(
        'Fields marked * are required'
      )
      await expect(page.locator('[data-form-optional-mark]')).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-661: should read Facultatif on a French page, and take the name given under sovrium.form.optional',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the new-order form on an app speaking French and English
      const frEn = {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
          { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
        ],
      }
      await startServerWithSchema(newOrderApp({ requiredMark: 'optional' }, { languages: frEn }))

      // WHEN: a customer opens it in French
      await page.goto('/new-order?lang=fr')

      // THEN: the word is French
      await expect(page.locator('[data-form-optional-mark]')).toHaveText('Facultatif')

      // GIVEN: an app that renames the French word
      await startServerWithSchema(
        newOrderApp(
          { requiredMark: 'optional' },
          {
            languages: {
              ...frEn,
              translations: { fr: { 'sovrium.form.optional': 'Si vous le souhaitez' } },
            },
          }
        )
      )

      // WHEN: the customer opens it in French again
      await page.goto('/new-order?lang=fr')

      // THEN: the field carries the app's own word
      await expect(page.locator('[data-form-optional-mark]')).toHaveText('Si vous le souhaitez')
    }
  )

  test(
    'APP-FORMS-662: should style the word through design.components.form.parts.optional and nothing else',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a brand that sets the word in a muted italic
      await startServerWithSchema(
        newOrderApp(
          { requiredMark: 'optional' },
          {
            design: {
              components: { form: { parts: { optional: 'italic text-muted-foreground' } } },
            },
          }
        )
      )

      // WHEN: a customer opens the form
      await page.goto('/new-order')

      // THEN: the word carries the part's classes
      const mark = page.locator('label[for="field-note"] [data-form-optional-mark]')
      await expect(mark).toHaveClass(/(^|\s)italic(\s|$)/)

      // AND: the label around it does not, so the field's name keeps its style
      await expect(page.locator('label[for="field-note"]')).not.toHaveClass(/(^|\s)italic(\s|$)/)
      await expect(page.locator('label[for="field-amount"]')).not.toHaveClass(/(^|\s)italic(\s|$)/)
    }
  )

  test(
    'APP-FORMS-663: should drop the word from a field while a condition makes it required, and show it again after',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a new-order form whose delivery address is required only when
      // the order goes by courier
      await startServerWithSchema(
        newOrderApp({ requiredMark: 'optional' }, {}, [
          { kind: 'table-field', column: 'amount', label: 'Amount', required: true },
          { kind: 'table-field', column: 'delivery', label: 'Delivery' },
          {
            kind: 'table-field',
            column: 'address',
            label: 'Address',
            requiredWhen: { field: 'delivery', operator: 'eq', value: 'courier' },
          },
        ])
      )
      await page.goto('/new-order')
      const addressMark = page.locator('label[for="field-address"] [data-form-optional-mark]')
      const address = page.locator('#field-address')

      // THEN: while pickup is possible, the address says it is optional
      await expect(addressMark).toHaveText('Optional')

      // WHEN: the customer chooses delivery by courier
      await page.locator('#field-delivery').click()
      await page.getByRole('option', { name: /courier/i }).click()

      // THEN: the address is required, announced so, and no longer says Optional
      await expect(address).toHaveAttribute('aria-required', 'true')
      await expect(addressMark).toHaveCount(0)

      // WHEN: they go back to pickup
      await page.locator('#field-delivery').click()
      await page.getByRole('option', { name: /pickup/i }).click()

      // THEN: the word is back
      await expect(addressMark).toHaveText('Optional')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-FORMS-OPTIONAL-MARK-REGRESSION: a customer fills a form that marks its optional fields, in two languages and under a brand',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('APP-FORMS-659: Optional ends each optional label, no *', async () => {
        await startServerWithSchema(
          newOrderApp(
            { requiredMark: 'optional' },
            {
              design: {
                components: { form: { parts: { optional: 'italic text-muted-foreground' } } },
              },
            }
          )
        )
        await page.goto('/new-order')
        await expect(page.locator('label[for="field-note"] [data-form-optional-mark]')).toHaveText(
          'Optional'
        )
        await expect(page.getByRole('textbox', { name: 'Note Optional' })).toBeVisible()
        await expect(page.locator('form')).not.toContainText('*')
      })

      await test.step('APP-FORMS-660: no legend, required still announced', async () => {
        await expect(page.locator('[data-form-required-legend]')).toHaveCount(0)
        await expect(page.locator('#field-amount')).toHaveAttribute('aria-required', 'true')
        await expect(page.locator('#field-note')).not.toHaveAttribute('aria-required', 'true')
      })

      await test.step('APP-FORMS-662: the optional part styles the word only', async () => {
        const mark = page.locator('label[for="field-note"] [data-form-optional-mark]')
        await expect(mark).toHaveClass(/(^|\s)italic(\s|$)/)
        await expect(page.locator('label[for="field-note"]')).not.toHaveClass(/(^|\s)italic(\s|$)/)
      })

      await test.step('APP-FORMS-661: Facultatif in French, renamable', async () => {
        await startServerWithSchema(
          newOrderApp(
            { requiredMark: 'optional' },
            {
              languages: {
                default: 'en',
                supported: [
                  { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
                  { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
                ],
                translations: { fr: { 'sovrium.form.optional': 'Si vous le souhaitez' } },
              },
            }
          )
        )
        await page.goto('/new-order?lang=fr')
        await expect(page.locator('[data-form-optional-mark]')).toHaveText('Si vous le souhaitez')
      })

      await test.step('APP-FORMS-663: a condition that requires a field drops the word', async () => {
        await startServerWithSchema(
          newOrderApp({ requiredMark: 'optional' }, {}, [
            { kind: 'table-field', column: 'amount', label: 'Amount', required: true },
            { kind: 'table-field', column: 'delivery', label: 'Delivery' },
            {
              kind: 'table-field',
              column: 'address',
              label: 'Address',
              requiredWhen: { field: 'delivery', operator: 'eq', value: 'courier' },
            },
          ])
        )
        await page.goto('/new-order')
        const addressMark = page.locator('label[for="field-address"] [data-form-optional-mark]')
        await expect(addressMark).toHaveText('Optional')
        await page.locator('#field-delivery').click()
        await page.getByRole('option', { name: /courier/i }).click()
        await expect(addressMark).toHaveCount(0)
      })
    }
  )
})
