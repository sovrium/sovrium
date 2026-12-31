/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { FormSection } from '@/domain/models/app/pages/components/component-types/data/form'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for form sections on the page form
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-form/form-sections.md
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-FORM-FORM-SECTIONS
 *
 * `sections` is LAYOUT ONLY: a titled group of fields with an optional line of
 * guidance. These specs pin the three things that make it layout and nothing
 * more — every section is drawn in order as a named group, a field left out of
 * every section still appears (after the last one), and every field is saved
 * whichever section it sits in — plus the two load-time refusals that keep a
 * section from naming a field the form never draws.
 *
 * A section is asserted as an accessible `group` named by its title (a
 * `fieldset` with its `legend`, or an equivalent role and label), never by
 * class: a screen reader has to announce "Billing, group" before the first
 * billing field for the sectioning to exist for everyone.
 */

/** A small consultancy's client file, edited one client at a time. */
const clientsApp = (sections: ReadonlyArray<FormSection>): AppEncoded => ({
  name: 'cabinet-delorme',
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'company_name', type: 'single-line-text' },
        { id: 2, name: 'siret', type: 'single-line-text' },
        { id: 3, name: 'billing_email', type: 'email' },
        { id: 4, name: 'billing_address', type: 'single-line-text' },
        { id: 5, name: 'notes', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'edit-client',
      path: '/clients/:id/edit',
      components: [
        {
          type: 'form',
          dataSource: { table: 'clients', mode: 'single', param: 'id' },
          action: { type: 'crud', operation: 'update', table: 'clients' },
          sections,
        },
      ],
    },
  ],
})

const TWO_SECTIONS = [
  { title: 'Identity', fields: ['company_name', 'siret'] },
  {
    title: 'Billing',
    description: 'Where invoices are sent.',
    fields: ['billing_email', 'billing_address'],
  },
] as const

const SEED_CLIENT =
  "INSERT INTO clients (company_name, siret, billing_email, billing_address, notes) VALUES ('Atelier Marceau', '12345678900012', 'compta@atelier-marceau.example', '12 rue des Arts Invisibles, Lyon', 'Client since 2024')"

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-FORM-SECTIONS: Form Sections', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-FORM-SECTIONS-001: should draw each section as a group named by its title, in the declared order, with its description and its fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a client edit form with an Identity and a Billing section
      await startServerWithSchema(clientsApp(TWO_SECTIONS))
      await executeQuery(SEED_CLIENT)

      // WHEN: the operator opens the client's edit page
      await page.goto('/clients/1/edit')

      // THEN: each section is a group named by its title, holding its fields
      const identity = page.getByRole('group', { name: 'Identity' })
      const billing = page.getByRole('group', { name: 'Billing' })
      await expect(identity.getByLabel(/company name/i)).toHaveValue('Atelier Marceau')
      await expect(identity.getByLabel(/siret/i)).toHaveValue('12345678900012')
      await expect(billing.getByLabel(/billing email/i)).toHaveValue(
        'compta@atelier-marceau.example'
      )
      await expect(billing.getByLabel(/billing address/i)).toHaveValue(
        '12 rue des Arts Invisibles, Lyon'
      )

      // THEN: a field sits in its own section only
      await expect(identity.getByLabel(/billing email/i)).toHaveCount(0)
      await expect(billing.getByLabel(/company name/i)).toHaveCount(0)

      // THEN: the description is drawn inside its section
      await expect(billing.getByText('Where invoices are sent.')).toBeVisible()
      await expect(identity.getByText('Where invoices are sent.')).toHaveCount(0)

      // THEN: the sections are drawn in the declared order
      const identityBox = await identity.boundingBox()
      const billingBox = await billing.boundingBox()
      expect(identityBox).not.toBeNull()
      expect(billingBox).not.toBeNull()
      expect(billingBox!.y).toBeGreaterThan(identityBox!.y)
    }
  )

  test(
    'APP-PAGES-FORM-SECTIONS-002: should draw a field listed in no section after the last section, outside every group',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same two sections, which leave the `notes` column out
      await startServerWithSchema(clientsApp(TWO_SECTIONS))
      await executeQuery(SEED_CLIENT)

      // WHEN: the operator opens the client's edit page
      await page.goto('/clients/1/edit')

      // THEN: the unlisted field is still drawn, with its value
      const notes = page.getByLabel(/notes/i)
      await expect(notes).toHaveValue('Client since 2024')

      // THEN: it belongs to no section
      await expect(page.getByRole('group', { name: 'Identity' }).getByLabel(/notes/i)).toHaveCount(
        0
      )
      await expect(page.getByRole('group', { name: 'Billing' }).getByLabel(/notes/i)).toHaveCount(0)

      // THEN: it is drawn below the last section
      const billingBox = await page.getByRole('group', { name: 'Billing' }).boundingBox()
      const notesBox = await notes.boundingBox()
      expect(billingBox).not.toBeNull()
      expect(notesBox).not.toBeNull()
      expect(notesBox!.y).toBeGreaterThanOrEqual(billingBox!.y + billingBox!.height)
    }
  )

  test(
    'APP-PAGES-FORM-SECTIONS-003: should save the fields of every section and of no section in one submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a sectioned client edit form on an existing client
      await startServerWithSchema(clientsApp(TWO_SECTIONS))
      await executeQuery(SEED_CLIENT)
      await page.goto('/clients/1/edit')

      // WHEN: the operator changes one field in each section and the unlisted
      // one, then saves
      await page
        .getByRole('group', { name: 'Identity' })
        .getByLabel(/company name/i)
        .fill('Atelier Marceau SARL')
      await page
        .getByRole('group', { name: 'Billing' })
        .getByLabel(/billing email/i)
        .fill('factures@atelier-marceau.example')
      await page.getByLabel(/notes/i).fill('Client since 2024 — annual contract')
      await page.getByRole('button', { name: /save|update|submit/i }).click()

      // THEN: all three changes are stored on the record — a section groups
      // fields, it never scopes what is submitted
      await expect(async () => {
        const result = await executeQuery(
          'SELECT company_name, billing_email, notes FROM clients WHERE id = 1'
        )
        expect(result.rows[0]).toEqual({
          company_name: 'Atelier Marceau SARL',
          billing_email: 'factures@atelier-marceau.example',
          notes: 'Client since 2024 — annual contract',
        })
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'APP-PAGES-FORM-SECTIONS-004: should refuse to start an app whose section names a field the form does not draw, naming the section and the field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a Billing section listing `vat_number`, which the clients table
      // does not have — a typo, or a column the table has lost
      const misnamed = clientsApp([
        { title: 'Identity', fields: ['company_name', 'siret'] },
        { title: 'Billing', fields: ['billing_email', 'vat_number'] },
      ])

      // WHEN / THEN: the config is refused before anything starts, and the
      // message points at the section and the unknown field
      await expect(startServerWithSchema(misnamed)).rejects.toThrow(
        /Billing[\s\S]*vat_number|vat_number[\s\S]*Billing/
      )
    }
  )

  test(
    'APP-PAGES-FORM-SECTIONS-005: should refuse to start an app that lists one field in two sections, naming the field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `billing_email` listed under both Identity and Billing
      const duplicated = clientsApp([
        { title: 'Identity', fields: ['company_name', 'billing_email'] },
        { title: 'Billing', fields: ['billing_email', 'billing_address'] },
      ])

      // WHEN / THEN: refused, naming the field drawn twice
      await expect(startServerWithSchema(duplicated)).rejects.toThrow(/billing_email/)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-FORM-SECTIONS-REGRESSION: an operator edits a client through a form grouped into titled sections',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await test.step('APP-PAGES-FORM-SECTIONS-004: Refuse a section naming a field the form does not draw', async () => {
        await expect(
          startServerWithSchema(
            clientsApp([{ title: 'Billing', fields: ['billing_email', 'vat_number'] }])
          )
        ).rejects.toThrow(/Billing[\s\S]*vat_number|vat_number[\s\S]*Billing/)
      })

      await test.step('APP-PAGES-FORM-SECTIONS-005: Refuse one field listed in two sections', async () => {
        await expect(
          startServerWithSchema(
            clientsApp([
              { title: 'Identity', fields: ['company_name', 'billing_email'] },
              { title: 'Billing', fields: ['billing_email'] },
            ])
          )
        ).rejects.toThrow(/billing_email/)
      })

      await startServerWithSchema(clientsApp(TWO_SECTIONS))
      await executeQuery(SEED_CLIENT)
      await page.goto('/clients/1/edit')

      await test.step('APP-PAGES-FORM-SECTIONS-001: Draw each section as a titled group, in order', async () => {
        const identity = page.getByRole('group', { name: 'Identity' })
        const billing = page.getByRole('group', { name: 'Billing' })
        await expect(identity.getByLabel(/company name/i)).toHaveValue('Atelier Marceau')
        await expect(billing.getByLabel(/billing email/i)).toHaveValue(
          'compta@atelier-marceau.example'
        )
        await expect(billing.getByText('Where invoices are sent.')).toBeVisible()
        const identityBox = await identity.boundingBox()
        const billingBox = await billing.boundingBox()
        expect(billingBox!.y).toBeGreaterThan(identityBox!.y)
      })

      await test.step('APP-PAGES-FORM-SECTIONS-002: Draw an unlisted field after the last section', async () => {
        const notes = page.getByLabel(/notes/i)
        await expect(notes).toHaveValue('Client since 2024')
        const billingBox = await page.getByRole('group', { name: 'Billing' }).boundingBox()
        const notesBox = await notes.boundingBox()
        expect(notesBox!.y).toBeGreaterThanOrEqual(billingBox!.y + billingBox!.height)
      })

      await test.step('APP-PAGES-FORM-SECTIONS-003: Save the fields of every section in one submit', async () => {
        await page
          .getByRole('group', { name: 'Billing' })
          .getByLabel(/billing email/i)
          .fill('factures@atelier-marceau.example')
        await page.getByLabel(/notes/i).fill('Client since 2024 — annual contract')
        await page.getByRole('button', { name: /save|update|submit/i }).click()
        await expect(async () => {
          const result = await executeQuery('SELECT billing_email, notes FROM clients WHERE id = 1')
          expect(result.rows[0]).toEqual({
            billing_email: 'factures@atelier-marceau.example',
            notes: 'Client since 2024 — annual contract',
          })
        }).toPass({ timeout: 10_000 })
      })
    }
  )
})
