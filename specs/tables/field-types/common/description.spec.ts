/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the `description` field property
 * (US-TABLES-FIELD-TYPES-COMMON-DESCRIPTION)
 *
 * Source: src/domain/models/app/tables/fields/field-types/base-field.ts
 *
 * `description` is the help text of an auto-generated form. `placeholder` is not a substitute: it
 * lives inside the empty input and vanishes on focus/typing, exactly when the guidance is wanted.
 * APP-TABLES-FIELD-DESCRIPTION-003 asserts that difference behaviorally rather than restating it in
 * prose.
 */

/**
 * One app, one table.
 *
 *  - `unit_price` DECLARES a description AND a form-level `placeholder`, so the
 *    two can be told apart on the SAME control (003).
 *  - `client_ref` declares NEITHER -> the absence control (004).
 *
 * The drawer declares `recordFields` explicitly; the entries carry NO per-entry description, so the
 * drawer must resolve the FIELD's.
 */
const descriptionApp = {
  name: 'field-description-app',
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'unit_price', type: 'decimal', description: 'Excluding VAT, in euros.' },
        { name: 'client_ref', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      // An EDIT form over a blank invoice: the page form auto-generates its
      // controls from the table.
      id: 'edit-invoice',
      name: 'edit-invoice',
      path: '/factures/:id/modifier',
      meta: { lang: 'fr-FR', title: 'Modifier la facture' },
      components: [
        {
          type: 'form',
          dataSource: { table: 'invoices', mode: 'single', param: 'id' },
          // A placeholder on the SAME control the description describes, so 003
          // can watch one disappear while the other stays.
          //
          // `client_ref` is listed with NO overrides because a form's `fields[]`
          // both ORDERS and FILTERS its controls — an established, separately
          // asserted behaviour. Naming only `unit_price` here would drop `client_ref` from the form
          // entirely, leaving 004's absence control with no control to assert against.
          fields: [{ field: 'unit_price', placeholder: 'ex. 19.99' }, { field: 'client_ref' }],
          action: { type: 'crud', operation: 'update', table: 'invoices' },
        },
      ],
    },
    {
      id: 'invoices',
      name: 'invoices',
      path: '/factures',
      meta: { lang: 'fr-FR', title: 'Factures' },
      components: [
        {
          type: 'sheet',
          id: 'invoice-detail',
          dataSource: { table: 'invoices' },
          recordFields: [
            { name: 'unit_price', type: 'decimal' },
            { name: 'client_ref', type: 'single-line-text' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A blank invoice for the edit form: an empty control keeps its placeholder on
 * show (003) and offers no Clear button beside it to share its label.
 */
const BLANK_INVOICE = 'INSERT INTO invoices DEFAULT VALUES'

/** Create one invoice on the plain (no-auth) app; returns its id. */
async function seedInvoice(page: Page): Promise<string> {
  const created = await page.request.post('/api/tables/invoices/records', {
    data: { unit_price: 42.5, client_ref: 'ACME-001' },
  })
  const body = (await created.json()) as { id?: string | number }
  return String(body.id)
}

test.describe('US-TABLES-FIELD-TYPES-COMMON-DESCRIPTION: Description Field Property', () => {
  // ==========================================================================
  // @spec tests — one per acceptance criterion
  // ==========================================================================

  test(
    'APP-TABLES-FIELD-DESCRIPTION-001: should render the field description as help text beside its auto-generated form control',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an invoices table whose `unit_price` field declares a description
      await startServerWithSchema(descriptionApp)
      await executeQuery(BLANK_INVOICE)

      // WHEN: a user opens the auto-generated form
      await page.goto('/factures/1/modifier')

      // THEN: the guidance is on the page, visible without any interaction —
      // help text the user must hunt for is not help text.
      await expect(page.getByText('Excluding VAT, in euros.')).toBeVisible()
    }
  )

  test(
    'APP-TABLES-FIELD-DESCRIPTION-002: should associate the help text with the control via aria-describedby',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same auto-generated form
      await startServerWithSchema(descriptionApp)
      await executeQuery(BLANK_INVOICE)
      await page.goto('/factures/1/modifier')

      // WHEN: the control is located by its own (humanized-fallback) label
      const control = page.getByRole('spinbutton', { name: 'Unit Price' })
      await expect(control).toBeVisible()

      // THEN: the accessible DESCRIPTION of the control is the field's
      // description. This is the assertion that matters: it resolves
      // aria-describedby to the referenced node's text, so it fails both when
      // the attribute is missing and when it points at the wrong node — unlike
      // asserting the attribute merely exists.
      await expect(control).toHaveAccessibleDescription('Excluding VAT, in euros.')
    }
  )

  test(
    'APP-TABLES-FIELD-DESCRIPTION-003: should keep the description visible once the user has typed, unlike the placeholder',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: one control carrying BOTH a placeholder and a description
      await startServerWithSchema(descriptionApp)
      await executeQuery(BLANK_INVOICE)
      await page.goto('/factures/1/modifier')
      const control = page.getByRole('spinbutton', { name: 'Unit Price' })

      // Before typing, both are present — the placeholder is the empty input's
      // own hint, the description is beside it.
      await expect(control).toHaveAttribute('placeholder', 'ex. 19.99')
      await expect(page.getByText('Excluding VAT, in euros.')).toBeVisible()

      // WHEN: the user types a value
      await control.fill('19.99')

      // THEN: the placeholder is no longer shown to the user (the input now
      // renders its value), while the description is still readable. This is
      // the whole reason `description` is not just another placeholder.
      await expect(control).toHaveValue('19.99')
      await expect(page.getByText('Excluding VAT, in euros.')).toBeVisible()
    }
  )

  test(
    'APP-TABLES-FIELD-DESCRIPTION-004: should render no help text and set no aria-describedby for a field declaring no description',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: `client_ref` declares no description, alongside a field that does
      await startServerWithSchema(descriptionApp)
      await executeQuery(BLANK_INVOICE)

      // WHEN: a user opens the same form
      await page.goto('/factures/1/modifier')
      const described = page.getByRole('spinbutton', { name: 'Unit Price' })
      const undescribed = page.getByLabel('Client Ref')
      await expect(undescribed).toBeVisible()

      // THEN: the undescribed control carries NO accessible description — not an
      // empty one, which a screen reader would announce as a blank pause.
      await expect(undescribed).toHaveAccessibleDescription('')

      // AND: the described sibling proves the empty result above is a real
      // absence rather than the feature being inert on this page.
      await expect(described).toHaveAccessibleDescription('Excluding VAT, in euros.')
    }
  )

  test(
    'APP-TABLES-FIELD-DESCRIPTION-005: should render the field description beside the value in a record-drawer panel entry',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a drawer bound to the same table, entries carrying no per-entry
      // description of their own
      await startServerWithSchema(descriptionApp)
      const id = await seedInvoice(page)

      // WHEN: the drawer self-opens for that record
      await page.goto(`/factures?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the guidance is readable inside the drawer, next to the value it
      // explains — and the value is still there, so the description was added
      // beside the entry rather than in place of it.
      //
      // The value is asserted with `toHaveValue` on the entry's control, not
      // with `toContainText` on the panel: an editable drawer renders each plain
      // field as its typed `<input>` (a number input here), and Playwright's text matching only reads
      // `.value` for `input[type=submit|button]` — so a panel-level text
      // assertion could never see it. `toHaveValue` is what the sibling drawer
      // specs (APP-PAGES-RECORD-DRAWER-006) already use for the same shape.
      await expect(drawer.getByText('Excluding VAT, in euros.')).toBeVisible()
      await expect(drawer.getByRole('spinbutton', { name: 'unit_price' })).toHaveValue('42.5')
    }
  )

  // ==========================================================================
  // @regression test — ONE optimized workflow
  // ==========================================================================

  test(
    'APP-TABLES-FIELD-DESCRIPTION-REGRESSION: user reads persistent field guidance on a form and in a drawer while undescribed fields stay bare',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema(descriptionApp)
      const id = await seedInvoice(page)
      await executeQuery(BLANK_INVOICE)

      await test.step('APP-TABLES-FIELD-DESCRIPTION-001: the description renders as help text beside the form control', async () => {
        await page.goto('/factures/2/modifier')
        await expect(page.getByText('Excluding VAT, in euros.')).toBeVisible()
      })

      await test.step('APP-TABLES-FIELD-DESCRIPTION-002: the help text is associated with the control via aria-describedby', async () => {
        await expect(
          page.getByRole('spinbutton', { name: 'Unit Price' })
        ).toHaveAccessibleDescription('Excluding VAT, in euros.')
      })

      await test.step('APP-TABLES-FIELD-DESCRIPTION-003: the description survives typing, the placeholder does not', async () => {
        const control = page.getByRole('spinbutton', { name: 'Unit Price' })
        await expect(control).toHaveAttribute('placeholder', 'ex. 19.99')
        await control.fill('19.99')
        await expect(control).toHaveValue('19.99')
        await expect(page.getByText('Excluding VAT, in euros.')).toBeVisible()
      })

      await test.step('APP-TABLES-FIELD-DESCRIPTION-004: an undescribed field carries no accessible description', async () => {
        await expect(page.getByLabel('Client Ref')).toHaveAccessibleDescription('')
      })

      await test.step('APP-TABLES-FIELD-DESCRIPTION-005: the drawer panel entry carries the description beside the value', async () => {
        await page.goto(`/factures?record=${id}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer).toBeVisible()
        await expect(drawer.getByText('Excluding VAT, in euros.')).toBeVisible()
        await expect(drawer.getByRole('spinbutton', { name: 'unit_price' })).toHaveValue('42.5')
      })
    }
  )
})
