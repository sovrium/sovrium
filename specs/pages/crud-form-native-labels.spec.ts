/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Native CRUD-Form Label Configuration + Localization (Pages)
 *
 * Source: docs/user-stories/as-developer/pages/crud-form-native-labels.md
 * User Story: US-PAGES-CRUD-FORM-NATIVE-LABELS
 *
 * The auth forms' rule (US-PAGES-AUTH-FORM-NATIVE-STYLING), for CRUD/`crud`-action forms. An edit
 * form `{ type: 'form', dataSource: { table, mode: 'single', param }, action: { type: 'crud',
 * operation: 'update', table, submitLabel, fields[] } }` must render its submit button text from
 * the configured `submitLabel` and its field labels/placeholders from the configured (and
 * `$t:`-localizable) `fields[]` overrides — NOT the hardcoded English "Update" and the
 * table-schema-derived column labels. (A page form creates no records: adding a client is a
 * `forms[]` entry placed with `formRef`, whose submit label is `forms[].display.submitLabel`.)
 *
 * CRUD-LABEL-001 holds the `submitLabel`, CRUD-LABEL-002 the configured field labels and
 * placeholders, and CRUD-LABEL-003 their localization through `meta.lang` and the app's
 * `languages`.
 */

test.describe('US-PAGES-CRUD-FORM-NATIVE-LABELS: Configurable + localizable CRUD form labels', () => {
  test(
    'APP-PAGES-CRUD-LABEL-001: action submitLabel overrides the built-in "Update" submit text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit form bound to a table record, with a custom submit label in the
      // crud action (no app-side CSS ::after hack).
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'clients',
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'new-client',
            path: '/clients/:id/edit',
            meta: { lang: 'en-US', title: 'New Client', description: 'Add a client' },
            components: [
              {
                type: 'form',
                props: { id: 'new-client-form' },
                dataSource: { table: 'clients', mode: 'single', param: 'id' },
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'clients',
                  submitLabel: 'Save client',
                },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the edit page
      await executeQuery(
        "INSERT INTO clients (name, email) VALUES ('Acme', 'billing@acme.example')"
      )
      await page.goto('/clients/1/edit')

      // THEN: the submit button shows the configured label, NOT the built-in
      // hardcoded "Update".
      const submit = page.locator('#new-client-form button[type="submit"]')
      await expect(submit).toHaveText('Save client')
      await expect(submit).not.toHaveText(/^Update$/i)
    }
  )

  test(
    'APP-PAGES-CRUD-LABEL-002: action fields override the table-derived labels and placeholders',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit form that overrides the name + email field labels and
      // placeholders at the action level (string-text fields keep a uniform
      // <label><span>…</span><input name=…/> shell so the assertions are stable).
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'clients',
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'new-client',
            path: '/clients/:id/edit',
            meta: { lang: 'en-US', title: 'New Client', description: 'Add a client' },
            components: [
              {
                type: 'form',
                props: { id: 'new-client-form' },
                dataSource: { table: 'clients', mode: 'single', param: 'id' },
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'clients',
                  fields: [
                    { name: 'name', label: 'Company name', placeholder: 'Acme Inc.' },
                    { name: 'email', label: 'Billing email', placeholder: 'billing@acme.example' },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the edit page
      await executeQuery(
        "INSERT INTO clients (name, email) VALUES ('Acme', 'billing@acme.example')"
      )
      await page.goto('/clients/1/edit')

      // THEN: the visible labels reflect the configured overrides (not the
      // humanized column names "Name"/"Email"). getByLabel matches the visible
      // label→control association regardless of SSR-skeleton vs hydrated-island
      // label DOM.
      const form = page.locator('#new-client-form')
      await expect(form.getByLabel('Company name')).toBeVisible()
      await expect(form.getByLabel('Billing email')).toBeVisible()
      // AND: the table-derived humanized labels are NOT used.
      await expect(form.getByLabel('Name', { exact: true })).toHaveCount(0)
      await expect(form.getByLabel('Email', { exact: true })).toHaveCount(0)

      // AND: the inputs carry the configured placeholders.
      await expect(form.locator('[name="name"]')).toHaveAttribute('placeholder', 'Acme Inc.')
      await expect(form.locator('[name="email"]')).toHaveAttribute(
        'placeholder',
        'billing@acme.example'
      )
    }
  )

  test(
    'APP-PAGES-CRUD-LABEL-003: submitLabel + field labels localize through page meta.lang + app languages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a French edit page whose crud form relies on $t:key references
      // resolved server-side via the app-level centralized translations. The
      // submit label + field labels must come out French.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'clients',
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        languages: {
          default: 'fr',
          supported: [
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
            { code: 'en', locale: 'en-US', label: 'English' },
          ],
          translations: {
            fr: {
              'crud.name.label': 'Nom du client',
              'crud.email.label': 'Adresse e-mail',
              'crud.submit': 'Enregistrer',
            },
            en: {
              'crud.name.label': 'Client name',
              'crud.email.label': 'Email address',
              'crud.submit': 'Save',
            },
          },
        },
        pages: [
          {
            name: 'nouveau-client',
            path: '/clients/:id/modifier',
            meta: { lang: 'fr', title: 'Nouveau client', description: 'Ajouter un client' },
            components: [
              {
                type: 'form',
                props: { id: 'new-client-form' },
                dataSource: { table: 'clients', mode: 'single', param: 'id' },
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'clients',
                  submitLabel: '$t:crud.submit',
                  fields: [
                    { name: 'name', label: '$t:crud.name.label' },
                    { name: 'email', label: '$t:crud.email.label' },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the French edit page
      await executeQuery(
        "INSERT INTO clients (name, email) VALUES ('Acme', 'billing@acme.example')"
      )
      await page.goto('/clients/1/modifier')

      // THEN: the labels and submit button are rendered in French, resolved
      // server-side from the centralized translations.
      const form = page.locator('#new-client-form')
      await expect(form.getByLabel('Nom du client')).toBeVisible()
      await expect(form.getByLabel('Adresse e-mail')).toBeVisible()
      await expect(form.locator('button[type="submit"]')).toHaveText('Enregistrer')
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized test exercising the full configurable + localized CRUD-form
  // label workflow. Consolidates the 3 @spec tests above as test.step()
  // sections against one running French edit form.
  //
  // ==========================================================================
  test(
    'APP-PAGES-CRUD-LABEL-REGRESSION: configurable, localized CRUD form labels end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('Setup: boot a French edit page with submitLabel + localized fields', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'clients',
              fields: [
                { name: 'name', type: 'single-line-text', required: true },
                { name: 'email', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          languages: {
            default: 'fr',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français' },
              { code: 'en', locale: 'en-US', label: 'English' },
            ],
            translations: {
              fr: {
                'crud.name.label': 'Nom du client',
                'crud.email.label': 'Adresse e-mail',
                'crud.submit': 'Enregistrer',
              },
              en: {
                'crud.name.label': 'Client name',
                'crud.email.label': 'Email address',
                'crud.submit': 'Save',
              },
            },
          },
          pages: [
            {
              name: 'nouveau-client',
              path: '/clients/:id/modifier',
              meta: { lang: 'fr', title: 'Nouveau client', description: 'Ajouter un client' },
              components: [
                {
                  type: 'form',
                  props: { id: 'new-client-form' },
                  dataSource: { table: 'clients', mode: 'single', param: 'id' },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'clients',
                    submitLabel: '$t:crud.submit',
                    fields: [
                      { name: 'name', label: '$t:crud.name.label', placeholder: 'Acme SARL' },
                      { name: 'email', label: '$t:crud.email.label' },
                    ],
                  },
                },
              ],
            },
          ],
        })
        await executeQuery(
          "INSERT INTO clients (name, email) VALUES ('Acme', 'billing@acme.example')"
        )
        await page.goto('/clients/1/modifier')
      })

      await test.step('APP-PAGES-CRUD-LABEL-001: configured submitLabel overrides the built-in "Update"', async () => {
        const submit = page.locator('#new-client-form button[type="submit"]')
        await expect(submit).toHaveText('Enregistrer')
        await expect(submit).not.toHaveText(/^Update$/i)
      })

      await test.step('APP-PAGES-CRUD-LABEL-002: configured fields override labels and placeholder', async () => {
        const form = page.locator('#new-client-form')
        await expect(form.getByLabel('Nom du client')).toBeVisible()
        await expect(form.getByLabel('Adresse e-mail')).toBeVisible()
        await expect(form.locator('[name="name"]')).toHaveAttribute('placeholder', 'Acme SARL')
      })

      await test.step('APP-PAGES-CRUD-LABEL-003: built-in strings localize through meta.lang + languages', async () => {
        // The labels + submit are resolved server-side from the centralized fr
        // translations via the page meta.lang — French, not English.
        const form = page.locator('#new-client-form')
        await expect(form.getByLabel('Nom du client')).toBeVisible()
        await expect(form.locator('button[type="submit"]')).toHaveText('Enregistrer')
      })
    }
  )
})
