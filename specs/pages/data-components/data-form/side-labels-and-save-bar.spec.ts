/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for side labels and the sticky save bar of a form
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-FORM-SIDE-LABELS-AND-SAVE-BAR
 * Source: src/domain/models/app/pages/components/component-types/data/form/fields.ts
 *         → labelPlacement, stickyActions
 *
 * A client edit form, long enough to scroll. Side labels are asserted by
 * GEOMETRY — the label sits left of its control on the same row at desktop
 * width, above it on a phone — because that is the only observable meaning
 * of "side". The save bar is asserted by what it says and by staying in view.
 */

const clientsApp = (form: Record<string, unknown>) => ({
  name: 'client-book',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'email', type: 'email' as const },
        { id: 3, name: 'phone', type: 'phone-number' as const },
        { id: 4, name: 'address', type: 'long-text' as const },
        { id: 5, name: 'notes', type: 'long-text' as const },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'client',
      path: '/clients/:id/edit',
      meta: { lang: 'en-GB', title: 'Edit client', description: 'Edit one client' },
      components: [
        {
          type: 'form',
          dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
          action: { type: 'crud', operation: 'update', table: 'clients', submitLabel: 'Save' },
          ...form,
        },
      ],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-SIDE-LABELS-AND-SAVE-BAR: Side labels and save bar', () => {
  test(
    'APP-PAGES-DATA-FORM-SIDE-LABELS-001: should put each label to the left of its control on a wide screen and above it on a phone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: a client edited through a form with side labels
      await startServerWithSchema(clientsApp({ labelPlacement: 'side' }))
      await executeQuery(
        "INSERT INTO clients (id, name, email) VALUES (100, 'Atelier Rousseau', 'contact@rousseau.example')"
      )
      await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })

      // WHEN: the form is read at desktop width
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/clients/100/edit')
      const label = page.locator('label', { hasText: 'Email' }).first()
      const control = page.getByLabel('Email')
      const labelBox = await label.boundingBox()
      const controlBox = await control.boundingBox()

      // THEN: the label is left of the control, on the same row
      expect(labelBox !== null && controlBox !== null).toBe(true)
      expect((labelBox?.x ?? 0) + (labelBox?.width ?? 0)).toBeLessThanOrEqual(controlBox?.x ?? 0)
      expect(Math.abs((labelBox?.y ?? 0) - (controlBox?.y ?? 0))).toBeLessThan(24)

      // WHEN: the same form is read on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      const phoneLabel = await label.boundingBox()
      const phoneControl = await control.boundingBox()

      // THEN: the label sits above its control
      expect((phoneLabel?.y ?? 0) + (phoneLabel?.height ?? 0)).toBeLessThanOrEqual(
        phoneControl?.y ?? 0
      )
    }
  )

  test(
    'APP-PAGES-DATA-FORM-SAVE-BAR-002: should keep a save bar in view that counts unsaved changes, enables Save only after a change, and discards on request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the client form with a sticky save bar, on a short screen
      await startServerWithSchema(clientsApp({ stickyActions: true }))
      await executeQuery(
        "INSERT INTO clients (id, name, email) VALUES (100, 'Atelier Rousseau', 'contact@rousseau.example')"
      )
      await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await page.setViewportSize({ width: 1280, height: 500 })
      await page.goto('/clients/100/edit')
      const save = page.getByRole('button', { name: 'Save' })

      // THEN: nothing changed yet, so Save is disabled
      await expect(save).toBeDisabled()

      // WHEN: two fields change and the page scrolls to the top
      await page.getByLabel('Name').fill('Atelier Rousseau & fils')
      await page.getByLabel('Notes').fill('Prefers delivery on Tuesdays')
      await page.evaluate(() => window.scrollTo(0, 0))

      // THEN: the bar counts two changes and stays in view with Save enabled
      await expect(page.getByText('2 unsaved changes')).toBeInViewport()
      await expect(save).toBeEnabled()

      // WHEN: the reader discards
      await page.getByRole('button', { name: 'Discard' }).click()

      // THEN: the fields are back to their saved values
      await expect(page.getByLabel('Name')).toHaveValue('Atelier Rousseau')
      await expect(save).toBeDisabled()
    }
  )

  test(
    'APP-PAGES-DATA-FORM-SIDE-LABELS-REGRESSION: a reader edits a long settings-style form and saves from the pinned bar',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      await test.step('APP-PAGES-DATA-FORM-SIDE-LABELS-001: labels beside their controls', async () => {
        await startServerWithSchema(clientsApp({ labelPlacement: 'side', stickyActions: true }))
        await executeQuery(
          "INSERT INTO clients (id, name, email) VALUES (100, 'Atelier Rousseau', 'contact@rousseau.example')"
        )
        await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })
        await page.setViewportSize({ width: 1280, height: 500 })
        await page.goto('/clients/100/edit')
        const labelBox = await page.locator('label', { hasText: 'Email' }).first().boundingBox()
        const controlBox = await page.getByLabel('Email').boundingBox()
        expect((labelBox?.x ?? 0) + (labelBox?.width ?? 0)).toBeLessThanOrEqual(controlBox?.x ?? 0)
      })

      await test.step('APP-PAGES-DATA-FORM-SAVE-BAR-002: the bar counts changes and saves', async () => {
        await page.getByLabel('Name').fill('Atelier Rousseau & fils')
        await expect(page.getByText('1 unsaved change')).toBeInViewport()
        await page.getByRole('button', { name: 'Save' }).click()
        await expect
          .poll(async () => {
            const record = await page.request.get('/api/tables/clients/records/100')
            return ((await record.json()) as { fields: { name?: string } }).fields.name
          })
          .toBe('Atelier Rousseau & fils')
      })
    }
  )
})
