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
 * E2E Tests for the `label` field property (US-TABLES-FIELD-TYPES-COMMON-LABEL)
 *
 * Source: src/domain/models/app/tables/fields/field-types/base-field.ts
 *
 * `name` is an INTERNAL database identifier by its own schema's words. `label` is the external
 * display name; `name` stays the identifier.
 *
 * The fallback table below is what each surface shows for a field without a `label`.
 *
 * THE FALLBACK IS NOT UNIFORM:
 *   - record drawer      -> raw `name`   (record-drawer-content.tsx `{field.name}`)
 *   - column header      -> HUMANIZED    (the generic grid, DEC-620: the console
 *                                         derives its columns with no author to
 *                                         label them, so `client_ref` reads
 *                                         "Client Ref")
 *   - crud-form control  -> HUMANIZED    (crud-form-field-resolver.ts
 *                                         `humanizeFieldName(name)` => "Unit Price")
 * APP-TABLES-FIELD-LABEL-004 pins all three so none drifts unnoticed.
 */

/**
 * One app exercising all three surfaces over ONE table.
 *
 *  - `unit_price` DECLARES a label -> the opt-in case (001/002/003)
 *  - `client_ref` declares NONE    -> the compatibility control (004)
 *
 * The drawer declares `recordFields` explicitly so the entries are FIXED under
 * test — they carry no per-entry `label`, which is what forces the drawer to
 * resolve the FIELD's. `resolveRecordDrawerFields` derives one entry per declared field when the
 * author omits the list; pinning the entries keeps this spec measuring label RESOLUTION rather than
 * derivation.
 */
const labelApp = {
  name: 'field-label-app',
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'unit_price', type: 'decimal', label: 'Prix unitaire' },
        { name: 'client_ref', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'invoices',
      name: 'invoices',
      path: '/factures',
      meta: { lang: 'fr-FR', title: 'Factures' },
      components: [
        // No `columns` -> headers are auto-generated from the table's fields.
        { type: 'table', dataSource: { table: 'invoices' } },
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
    {
      // An EDIT form: the page form auto-generates its controls from the table.
      id: 'edit-invoice',
      name: 'edit-invoice',
      path: '/factures/:id/modifier',
      meta: { lang: 'fr-FR', title: 'Modifier la facture' },
      components: [
        {
          // No `fields` -> controls are auto-generated from the table's schema.
          type: 'form',
          dataSource: { table: 'invoices', mode: 'single', param: 'id' },
          action: { type: 'crud', operation: 'update', table: 'invoices' },
        },
      ],
    },
  ],
} as const

/**
 * A blank invoice for the edit form, so a filled control offers no Clear
 * button to share its label.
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

test.describe('US-TABLES-FIELD-TYPES-COMMON-LABEL: Label Field Property', () => {
  // ==========================================================================
  // @spec tests — one per acceptance criterion
  // ==========================================================================

  test(
    'APP-TABLES-FIELD-LABEL-001: should name a record-drawer panel entry with the field label instead of the raw name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an invoices table whose `unit_price` field declares a label, and a
      // drawer whose entries carry NO per-entry label of their own
      await startServerWithSchema(labelApp)
      const id = await seedInvoice(page)

      // WHEN: the drawer self-opens for that record via the ?record= deep-link
      await page.goto(`/factures?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the reader sees the field's label naming that entry — as the
      // visible panel text AND as the control's accessible name, because a
      // heading nobody can address by name is not a label.
      await expect(drawer.getByText('Prix unitaire')).toBeVisible()
      await expect(drawer.getByLabel('Prix unitaire')).toBeVisible()

      // AND: the internal identifier is nowhere in the drawer. Asserting the
      // label appears is not enough — it would also pass if BOTH were rendered.
      await expect(drawer.getByText('unit_price')).toHaveCount(0)
    }
  )

  test(
    'APP-TABLES-FIELD-LABEL-002: should label an auto-generated form control with the field label instead of the humanized name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form that auto-generates its controls from the same table
      await startServerWithSchema(labelApp)
      await executeQuery(BLANK_INVOICE)

      // WHEN: a user opens the form
      await page.goto('/factures/1/modifier')

      // THEN: the control is addressable by the field's label, and typing into
      // it proves the label is bound to the real input rather than sitting on a
      // decorative node next to it.
      const control = page.getByRole('spinbutton', { name: 'Prix unitaire' })
      await expect(control).toBeVisible()
      await control.fill('19.99')
      await expect(control).toHaveValue('19.99')

      // AND: the label REPLACES the humanized fallback rather than joining it —
      // "Unit Price" is what this control reads without a label.
      await expect(page.getByLabel('Unit Price')).toHaveCount(0)
    }
  )

  test(
    'APP-TABLES-FIELD-LABEL-003: should title an auto-generated table column header with the field label instead of the raw name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a table with NO `columns` — headers are auto-generated
      await startServerWithSchema(labelApp)
      await seedInvoice(page)

      // WHEN: a user opens the directory
      await page.goto('/factures')

      // THEN: the column is titled by the field's label. `columnheader` (not raw
      // text) is the assertion because the header cell is what a screen-reader
      // user navigates by; the `uppercase` CSS on the <th> changes pixels, not
      // the accessible name.
      await expect(page.getByRole('columnheader', { name: 'Prix unitaire' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'unit_price' })).toHaveCount(0)

      // AND: the row still carries the record's value under that column — a
      // renamed header must not have re-keyed the data binding.
      await expect(page.getByRole('cell', { name: 'ACME-001' })).toBeVisible()
    }
  )

  test(
    'APP-TABLES-FIELD-LABEL-004: should fall back to the raw name in the drawer and to the readable name in the grid header and the form control for a field declaring no label',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: `client_ref` declares NO label, on the same app as a field that does
      await startServerWithSchema(labelApp)
      const id = await seedInvoice(page)
      await executeQuery(BLANK_INVOICE)

      // WHEN: a user visits each of the three surfaces in turn
      await page.goto('/factures')

      // THEN: the auto-generated column header reads the name made readable —
      // "Client Ref" — and never the raw identifier a reader cannot read
      await expect(page.getByRole('columnheader', { name: 'Client Ref' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'client_ref' })).toHaveCount(0)

      // WHEN: the drawer opens for the same record
      await page.goto(`/factures?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the drawer panel entry keeps the RAW name verbatim too
      await expect(drawer.getByText('client_ref')).toBeVisible()
      await expect(drawer.getByText('Client Ref')).toHaveCount(0)

      // WHEN: the same field is rendered as an auto-generated form control
      await page.goto('/factures/2/modifier')

      // THEN: it keeps its HUMANIZED fallback. This surface differs from the
      // other two on purpose: `humanizeFieldName` runs here, and a `label` on one field never
      // de-humanizes an unlabelled one.
      await expect(page.getByLabel('Client Ref')).toBeVisible()
      await expect(page.getByLabel('client_ref')).toHaveCount(0)
    }
  )

  // ==========================================================================
  // @regression test — ONE optimized workflow
  // ==========================================================================

  test(
    'APP-TABLES-FIELD-LABEL-REGRESSION: user reads labelled fields across drawer, form and grid while unlabelled fields keep their fallback',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema(labelApp)
      const id = await seedInvoice(page)
      await executeQuery(BLANK_INVOICE)

      await test.step('APP-TABLES-FIELD-LABEL-003: the auto-generated column header reads the field label', async () => {
        await page.goto('/factures')
        await expect(page.getByRole('columnheader', { name: 'Prix unitaire' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'unit_price' })).toHaveCount(0)
        await expect(page.getByRole('cell', { name: 'ACME-001' })).toBeVisible()
      })

      await test.step('APP-TABLES-FIELD-LABEL-004: an unlabelled field reads its name made readable in the grid', async () => {
        await expect(page.getByRole('columnheader', { name: 'Client Ref' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'client_ref' })).toHaveCount(0)
      })

      await test.step('APP-TABLES-FIELD-LABEL-001: the drawer panel entry reads the field label', async () => {
        await page.goto(`/factures?record=${id}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer).toBeVisible()
        await expect(drawer.getByText('Prix unitaire')).toBeVisible()
        await expect(drawer.getByLabel('Prix unitaire')).toBeVisible()
        await expect(drawer.getByText('unit_price')).toHaveCount(0)
        // AND the unlabelled sibling keeps the raw name in the same panel
        await expect(drawer.getByText('client_ref')).toBeVisible()
      })

      await test.step('APP-TABLES-FIELD-LABEL-002: the auto-generated form control reads the field label', async () => {
        await page.goto('/factures/2/modifier')
        const control = page.getByRole('spinbutton', { name: 'Prix unitaire' })
        await expect(control).toBeVisible()
        await control.fill('19.99')
        await expect(control).toHaveValue('19.99')
        await expect(page.getByLabel('Unit Price')).toHaveCount(0)
        // AND the unlabelled sibling keeps the HUMANIZED form fallback
        await expect(page.getByLabel('Client Ref')).toBeVisible()
      })
    }
  )
})
