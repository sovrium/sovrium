/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { Browser, Locator, Page, Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

// ── The design system's Select, driven as a reader drives it ──
//
// A choice field is the Select: a combobox trigger (`data-name` = the field)
// opening a listbox whose options carry their stored value in `data-value`,
// and a hidden input carrying the field's `name`, its value and its
// `required` — the value the form submits and the browser validates.

/** The value a choice field submits: the hidden input carrying the field's name. */
const choiceValue = (scope: Page | Locator, name: string): Locator =>
  scope.locator(`input[name="${name}"]`)

/** The listbox a Select trigger opened. */
const openListbox = (trigger: Locator): Locator => trigger.page().getByRole('listbox')

/** Open a Select and read its options in order — stored value and label — then close it again. */
async function optionsOf(
  trigger: Locator
): Promise<{ readonly value: string; readonly label: string }[]> {
  await trigger.click()
  const listbox = openListbox(trigger)
  await expect(listbox).toBeVisible()
  // The list loads on demand: read it once its options are drawn
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const options = await listbox.getByRole('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: element.getAttribute('data-value') ?? '',
      label: (element.textContent ?? '').trim(),
    }))
  )
  await trigger.page().keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return options
}

/** Choose a Select's option by its label. */
async function pickLabel(trigger: Locator, label: string): Promise<void> {
  await trigger.click()
  await openListbox(trigger).getByRole('option', { name: label, exact: true }).click()
}

const DEAL_OWNER = {
  name: 'Dana Reyes',
  email: 'dana.reyes@example.com',
  password: 'SecurePass123!',
} as const

/**
 * Whether a response answers a write to record 1 of `table`: any request to
 * its address that is not a read, by script (`PATCH …/records/1`) or posted
 * natively (`POST …/records/1/update`). It names the record written rather
 * than the verb a save happens to use.
 */
const isWriteToRecord =
  (table: string) =>
  (response: Response): boolean =>
    response.request().method() !== 'GET' &&
    new RegExp(`^/api/tables/${table}/records/1(/update)?$`).test(new URL(response.url()).pathname)

/** The deal every typed-control case edits. */
const SEED_DEAL = "INSERT INTO deals (title) VALUES ('Seed deal')"

/**
 * Save the edit form and read the record back through the records API.
 *
 * Named `expect*` because it asserts: the save is accepted and the read
 * answers 200. It returns the fields the API returns for the record, so each
 * criterion asserts the value is stored typed, not only that an input looked
 * right. (Whatever road the save takes, by script or natively posted, the
 * typed value is checked where it lands: in the stored record.)
 */
const expectDealSaved = async (page: Page): Promise<{ stored: Record<string, unknown> }> => {
  const [response] = await Promise.all([
    page.waitForResponse(isWriteToRecord('deals')),
    page.getByRole('button', { name: 'Save deal' }).click(),
  ])
  expect(response.status()).toBeLessThan(400)
  const read = await page.request.get('/api/tables/deals/records/1')
  expect(read.status()).toBe(200)
  const stored = ((await read.json()) as { fields: Record<string, unknown> }).fields
  return { stored }
}

/**
 * Save the post's edit form and read the record back. Named `expect*`
 * because it asserts the save is accepted and the read answers 200.
 */
const expectPostSaved = async (page: Page): Promise<{ stored: Record<string, unknown> }> => {
  const [response] = await Promise.all([
    page.waitForResponse(isWriteToRecord('posts')),
    page.getByRole('button', { name: 'Enregistrer' }).click(),
  ])
  expect(response.status()).toBeLessThan(400)
  const read = await page.request.get('/api/tables/posts/records/1')
  expect(read.status()).toBe(200)
  const stored = ((await read.json()) as { fields: Record<string, unknown> }).fields
  return { stored }
}

/**
 * The `type` attribute the SERVER-RENDERED skeleton gives a named input, read
 * from the served bytes before any script runs — or `null` when no such input
 * was served. The skeleton and the hydrated island are two dispatch sites;
 * a page whose SSR says `text` and whose island says `number` changes shape
 * under the reader's cursor.
 */
const servedInputType = async (page: Page, name: string): Promise<string | null> => {
  const html = await (await page.request.get('/deals/1/edit')).text()
  const tag = html.match(new RegExp(`<input[^>]*\\bname="${name}"[^>]*>`))?.[0]
  return tag?.match(/\btype="([^"]+)"/)?.[1] ?? null
}

/**
 * E2E Tests for field configuration
 *
 */

/**
 * A talk review page whose status field offers two of the column's three
 * options: "Programmée" belongs to a workflow button elsewhere.
 */
const talkReviewApp = {
  name: 'talk-review',
  tables: [
    {
      id: 1,
      name: 'posts',
      permissions: { read: 'all', update: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: [
            { value: 'submitted', label: 'À relire' },
            { value: 'scheduled', label: 'Programmée' },
            { value: 'rejected', label: 'Non retenue' },
          ],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'review',
      path: '/p/:id',
      meta: { lang: 'fr-FR', title: 'Relecture', description: 'Relecture' },
      components: [
        {
          type: 'form',
          dataSource: { table: 'posts', mode: 'single', param: 'id' },
          action: { type: 'crud', operation: 'update', table: 'posts' },
          props: { label: 'Enregistrer' },
          fields: [
            { field: 'title', label: 'Titre' },
            {
              field: 'status',
              label: 'Statut',
              options: [
                { value: 'submitted', label: 'À relire' },
                { value: 'rejected', label: 'Non retenue' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const TALK_REVIEW_POST = "INSERT INTO posts (title, status) VALUES ('Atelier', 'submitted')"

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-002: field configuration', () => {
  const fieldConfigSchema = {
    name: 'form-field-config-test-app',
    tables: [
      {
        name: 'contacts',
        fields: [
          { name: 'first_name', type: 'single-line-text' },
          { name: 'last_name', type: 'single-line-text' },
          { name: 'email', type: 'email' },
          { name: 'source', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '2',
        name: 'edit-contact',
        path: '/contacts/:id/edit',
        components: [
          {
            type: 'form',
            dataSource: { table: 'contacts', mode: 'single', param: 'id' },
            fields: [
              { field: 'first_name', label: 'First Name', placeholder: 'Enter first name...' },
              { field: 'last_name', label: 'Last Name' },
              { field: 'email', readOnly: true },
              { field: 'source', defaultValue: 'website', hidden: true },
            ],
            action: { type: 'crud', operation: 'update', table: 'contacts' },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-007: per-field label overrides default field name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form with custom label "First Name" for the firstName field
      await startServerWithSchema(fieldConfigSchema)
      await executeQuery(
        "INSERT INTO contacts (first_name, last_name, email, source) VALUES ('Alice', 'Johnson', 'alice@example.com', 'referral')"
      )

      // WHEN: user navigates to the edit form
      await page.goto('/contacts/1/edit')

      // THEN: the label "First Name" is rendered instead of "firstName"
      await expect(page.getByLabel('First Name')).toBeVisible()
      await expect(page.getByLabel('Last Name')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FORM-008: per-field placeholder shows hint text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form with placeholder "Enter first name..." on firstName
      await startServerWithSchema(fieldConfigSchema)
      await executeQuery(
        "INSERT INTO contacts (first_name, last_name, email, source) VALUES ('', '', 'new@example.com', 'website')"
      )

      // WHEN: user navigates to the edit form
      await page.goto('/contacts/1/edit')

      // THEN: the placeholder hint text is rendered on the firstName field
      await expect(page.getByPlaceholder('Enter first name...')).toBeVisible()
      // AND: the placeholder attribute is correctly set
      await expect(page.getByLabel('First Name')).toHaveAttribute(
        'placeholder',
        'Enter first name...'
      )
    }
  )

  test(
    'APP-PAGES-FORM-009: per-field readOnly true renders non-editable display',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form where email field is configured as readOnly
      await startServerWithSchema(fieldConfigSchema)
      await executeQuery(
        "INSERT INTO contacts (first_name, last_name, email, source) VALUES ('Alice', 'Johnson', 'alice@example.com', 'referral')"
      )

      // WHEN: user navigates to the edit form
      await page.goto('/contacts/1/edit')

      // THEN: the email field is rendered as non-editable
      const emailField = page.getByLabel(/email/i)
      await expect(emailField).toHaveAttribute('readonly', '')
      // AND: the email field displays the current value
      await expect(emailField).toHaveValue('alice@example.com')
      // AND: the field is not editable (typing should not change value)
      await emailField.focus()
      await expect(emailField).toHaveAttribute('readonly', '')
    }
  )

  test(
    'APP-PAGES-FORM-011: should hide field when hidden is true',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form where the source field is configured as hidden
      await startServerWithSchema(fieldConfigSchema)
      await executeQuery(
        "INSERT INTO contacts (first_name, last_name, email, source) VALUES ('Alice', 'Johnson', 'alice@example.com', 'referral')"
      )

      // WHEN: user navigates to the edit form
      await page.goto('/contacts/1/edit')

      // THEN: visible fields are present
      await expect(page.getByLabel('First Name')).toBeVisible()
      await expect(page.getByLabel('Last Name')).toBeVisible()

      // THEN: the source field is not visible in the form
      await expect(page.getByLabel(/source/i)).toBeHidden()

      // THEN: the hidden field's value is still present in the form (for submission)
      // The hidden input should exist in the DOM even though it's not visible
      await expect(page.locator('input[name="source"]')).toBeAttached()
    }
  )

  // ==========================================================================
  // Per-field `description` override (APP-PAGES-FORM-065).
  //
  // The field-level `description` (US-TABLES-FIELD-TYPES-COMMON-DESCRIPTION)
  // covers a TABLE-bound form. It has nowhere to resolve from on an
  // endpoint-bound form (`form.endpoint`, no table), which is why the per-field
  // override exists — the same reason the sibling `label` above does.
  //
  // It has its own regression, beside FIELDCONFIG-REGRESSION below.
  // ==========================================================================
  const descriptionOverrideSchema = {
    name: 'form-field-description-app',
    tables: [
      {
        name: 'invoices',
        fields: [
          // The FIELD declares one description; the form entry below declares
          // another. Only one may reach the control.
          { name: 'unit_price', type: 'decimal', description: 'Excluding VAT, in euros.' },
          { name: 'client_ref', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: 'edit-invoice',
        name: 'edit-invoice',
        path: '/factures/:id/modifier',
        components: [
          {
            type: 'form',
            dataSource: { table: 'invoices', mode: 'single', param: 'id' },
            // `client_ref` is listed with NO overrides because a form's `fields[]` both ORDERS and
            // FILTERS its controls — an established, separately asserted behaviour. Naming only
            // `unit_price` here would drop `client_ref` from the form entirely, leaving the "stays
            // bare" control below with no control to assert against.
            fields: [
              { field: 'unit_price', description: 'TTC, arrondi au centime.' },
              { field: 'client_ref' },
            ],
            action: { type: 'crud', operation: 'update', table: 'invoices' },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-065: per-field description renders help text linked by aria-describedby, overriding the field description',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form entry declaring a description over a field that declares
      // a different one
      await startServerWithSchema(descriptionOverrideSchema)
      await executeQuery("INSERT INTO invoices (client_ref) VALUES ('ACME-042')")

      // WHEN: a user opens the invoice's edit form
      await page.goto('/factures/1/modifier')
      const control = page.getByLabel('Unit Price')
      await expect(control).toBeVisible()

      // THEN: the ENTRY's description is what the control is described by.
      // Resolving through the accessible description (rather than asserting the
      // attribute exists) fails both when the link is missing and when it points
      // at the wrong node.
      await expect(control).toHaveAccessibleDescription('TTC, arrondi au centime.')

      // AND: the field's own description is not also rendered — an override that
      // leaves both on screen is not an override.
      await expect(page.getByText('Excluding VAT, in euros.')).toHaveCount(0)

      // AND: a field with neither override nor field description stays bare, so
      // the assertion above is a real override rather than a global default.
      await expect(page.getByLabel('Client Ref')).toHaveAccessibleDescription('')
    }
  )

  test(
    'APP-PAGES-FORM-DESCRIPTION-REGRESSION: a per-field description overrides the bound field description and leaves undescribed controls bare',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser, executeQuery, createAuthenticatedUser }) => {
      await startServerWithSchema(descriptionOverrideSchema)

      await test.step('APP-PAGES-FORM-065: the entry description overrides the field description and is linked by aria-describedby', async () => {
        await executeQuery("INSERT INTO invoices (client_ref) VALUES ('ACME-042')")
        await page.goto('/factures/1/modifier')
        const control = page.getByLabel('Unit Price')
        await expect(control).toBeVisible()
        await expect(control).toHaveAccessibleDescription('TTC, arrondi au centime.')
        await expect(page.getByText('Excluding VAT, in euros.')).toHaveCount(0)
        await expect(page.getByLabel('Client Ref')).toHaveAccessibleDescription('')
      })

      {
        await test.step('APP-PAGES-FORM-FIELDCONFIG-REGRESSION: user can complete full field configuration workflow', async () => {
          // GIVEN: consolidated configuration from all @spec tests
          await startServerWithSchema(fieldConfigSchema, { freshDatabase: true })

          // Seed a contact record for edit mode tests
          await executeQuery(
            "INSERT INTO contacts (first_name, last_name, email, source) VALUES ('Alice', 'Johnson', 'alice@example.com', 'referral')"
          )
        })

        await test.step('APP-PAGES-FORM-007: per-field label overrides default field name', async () => {
          await page.goto('/contacts/1/edit')
          await expect(page.getByLabel('First Name')).toBeVisible()
          await expect(page.getByLabel('Last Name')).toBeVisible()
          // The label "First Name" should override the raw field name "firstName"
          await expect(page.getByLabel('First Name')).toHaveValue('Alice')
        })

        await test.step('APP-PAGES-FORM-008: per-field placeholder shows hint text', async () => {
          await expect(page.getByLabel('First Name')).toHaveAttribute(
            'placeholder',
            'Enter first name...'
          )
        })

        await test.step('APP-PAGES-FORM-009: per-field readOnly true renders non-editable display', async () => {
          const emailField = page.getByLabel(/email/i)
          await expect(emailField).toHaveAttribute('readonly', '')
          await expect(emailField).toHaveValue('alice@example.com')
        })

        await test.step('APP-PAGES-FORM-011: should hide field when hidden is true', async () => {
          await expect(page.getByLabel(/source/i)).toBeHidden()
          await expect(page.locator('input[name="source"]')).toBeAttached()
        })
      }

      {
        await test.step('APP-PAGES-FORM-TYPED-REGRESSION: every typed column of a table-bound form renders its own control and round-trips a typed value', async () => {
          // GIVEN: the typed-controls app, a signed-in account, and the deal to edit
          await startServerWithSchema(typedControlsSchema, { freshDatabase: true })
          await createAuthenticatedUser(DEAL_OWNER)
          await executeQuery(SEED_DEAL)
          await page.goto('/deals/1/edit')
        })

        await test.step('APP-PAGES-FORM-069: the decimal column is a number input stepped by its precision', async () => {
          const amount = page.getByLabel('Amount', { exact: true })
          await expect(amount).toHaveAttribute('type', 'number')
          await expect(amount).toHaveAttribute('step', '0.01')
          expect(await servedInputType(page, 'amount')).toBe('number')
        })

        await test.step('APP-PAGES-FORM-070: the date column is the date picker', async () => {
          await expect(
            page.getByRole('textbox', { name: 'Close date', exact: true })
          ).toHaveAttribute('data-component-type', 'date-picker')
          expect(await servedInputType(page, 'close_date')).not.toBe('date')
        })

        await test.step('APP-PAGES-FORM-071: the datetime column is a datetime-local input', async () => {
          await expect(page.getByLabel('Kick-off', { exact: true })).toHaveAttribute(
            'type',
            'datetime-local'
          )
          expect(await servedInputType(page, 'kickoff_at')).toBe('datetime-local')
        })

        await test.step('APP-PAGES-FORM-072: the currency column is a number input with the euro sign', async () => {
          const budget = page.getByLabel('Budget', { exact: true })
          await expect(budget).toHaveAttribute('type', 'number')
          await expect(budget).toHaveAttribute('step', '0.01')
          await expect(page.locator('div', { has: budget, hasText: '€' }).first()).toBeVisible()
        })

        await test.step('APP-PAGES-FORM-073: the percentage column is a number input with a percent sign', async () => {
          const probability = page.getByLabel('Win probability', { exact: true })
          await expect(probability).toHaveAttribute('type', 'number')
          await expect(probability).toHaveAttribute('step', '0.1')
          await expect(
            page.locator('div', { has: probability, hasText: '%' }).first()
          ).toBeVisible()
        })

        await test.step('APP-PAGES-FORM-074: the rating column is a radio group of five ranks', async () => {
          const score = page.getByRole('radiogroup', { name: 'Score' })
          await expect(score.getByRole('radio')).toHaveCount(5)
        })

        await test.step('APP-PAGES-FORM-075: the multi-select column is one checkbox per option', async () => {
          await expect(page.getByRole('group', { name: 'Tags' }).getByRole('checkbox')).toHaveCount(
            3
          )
        })

        await test.step('APP-PAGES-FORM-076: the user column is a people picker', async () => {
          await expect(page.getByRole('combobox', { name: 'Owner' })).toBeVisible()
        })

        await test.step('APP-PAGES-FORM-069..076: one filled form posts and stores every value typed', async () => {
          await page.getByLabel('Deal', { exact: true }).fill('Acme renewal')
          await page.getByLabel('Amount', { exact: true }).fill('1234.5')
          await page.getByLabel('Close date', { exact: true }).fill('2026-10-12')
          await page.getByLabel('Kick-off', { exact: true }).fill('2026-10-12T14:30')
          await page.getByLabel('Budget', { exact: true }).fill('12500.5')
          await page.getByLabel('Win probability', { exact: true }).fill('37.5')
          await page
            .getByRole('radiogroup', { name: 'Score' })
            .getByRole('radio', { name: '4 of 5' })
            .click()
          const tags = page.getByRole('group', { name: 'Tags' })
          await tags.getByRole('checkbox', { name: 'Enterprise' }).check()
          await tags.getByRole('checkbox', { name: 'Renewal' }).check()

          const { stored } = await expectDealSaved(page)

          expect(Number(stored.amount)).toBe(1234.5)
          expect(String(stored.close_date)).toMatch(/^2026-10-12($|T)/)
          expect(instantOf(stored.kickoff_at).toISOString()).toBe('2026-10-12T14:30:00.000Z')
          expect(Number(stored.budget)).toBe(12_500.5)
          expect(Number(stored.win_probability)).toBe(37.5)
          expect(Number(stored.score)).toBe(4)
          expect(stored.tags).toEqual(expect.arrayContaining(['Enterprise', 'Renewal']))
        })
      }

      {
        await test.step('APP-PAGES-FORM-DESCRIPTION-REGRESSION-2: an editor chooses options by their labels on a table-bound form and the record keeps the values', async () => {
          await startServerWithSchema(optionLabelsFormSchema, { freshDatabase: true })
          await createAuthenticatedUser(POST_EDITOR)
          await executeQuery(SEED_POST)
          await page.goto('/articles/1/modifier')
        })

        await test.step('APP-PAGES-FORM-083: a single-select offers its translated labels', async () => {
          const status = page.getByRole('combobox', { name: 'Statut', exact: true })
          expect(await optionsOf(status)).toContainEqual({ value: 'published', label: 'Publié' })
          await pickLabel(status, 'Publié')
        })

        await test.step('APP-PAGES-FORM-084: a multi-select names its checkboxes by label, and both save values', async () => {
          const categories = page.getByRole('group', { name: 'Catégories' })
          await categories.getByRole('checkbox', { name: 'Coding Club' }).check()
          const { stored } = await expectPostSaved(page)
          expect(stored.status).toBe('published')
          expect(stored.categories).toEqual(expect.arrayContaining(['actualites', 'coding-club']))
        })
      }

      {
        await test.step('APP-PAGES-FORM-AUTOCOMPLETE-REGRESSION + APP-PAGES-FORM-085: the contact card form derives, names and turns off hints', async () => {
          await startServerWithSchema(contactCardApp, { freshDatabase: true })
          await executeQuery(SEED_CONTACT_CARD)
          await page.goto('/cards/1/edit')
          await expect(page.getByLabel('Email', { exact: true })).toHaveValue(
            'nadia@harbor.example'
          )
          expect(await autofillHintOf(page, 'Email')).toBe('email')
          expect(await autofillHintOf(page, 'Phone')).toBe('tel')
          expect(await autofillHintOf(page, 'Company')).toBe('organization')
          expect(await autofillHintOf(page, "Assistant's email")).toBe('off')
          expect(await autofillHintOf(page, 'Display name')).toBeNull()
        })

        await test.step('APP-PAGES-FORM-086: the security form leaves an unnamed password control alone', async () => {
          await page.goto('/account/security')
          expect(await autofillHintOf(page, 'Sign-in email')).toBe('email')
          expect(await autofillHintOf(page, 'Current password')).toBeNull()
          expect(await autofillHintOf(page, 'New password')).toBe('new-password')
        })
      }

      {
        // ── Story: a table-bound form honours control (-089 .. -091)
        await test.step('APP-PAGES-FORM-091: a password over an integer column is refused at config read', async () => {
          const withPasswordReplicas = {
            ...releaseSettingsApp,
            pages: [
              {
                ...releaseSettingsApp.pages[0]!,
                components: [
                  {
                    ...releaseSettingsApp.pages[0]!.components[0]!,
                    fields: [
                      ...releaseSettingsApp.pages[0]!.components[0]!.fields,
                      { field: 'replicas', label: 'Replicas', control: 'password' as const },
                    ],
                  },
                ],
              },
            ],
          }
          await expect(startServerWithSchema(withPasswordReplicas)).rejects.toThrow(
            /replicas[\s\S]*integer|integer[\s\S]*replicas/
          )
        })

        await test.step('APP-PAGES-FORM-089: a password control masks a text column and saves it', async () => {
          await startServerWithSchema(releaseSettingsApp, { freshDatabase: true })
          await executeQuery(SEED_RELEASE)
          await page.goto('/releases/1/settings')
          const password = page.getByLabel('Admin password', { exact: true })
          await expect(password).toHaveAttribute('type', 'password')
          await expect(password).toHaveAttribute('autocomplete', 'new-password')
          await expect(page.getByLabel('App', { exact: true })).toHaveAttribute('type', 'text')
          await password.fill('n3w-Release-Secret')
        })

        await test.step('APP-PAGES-FORM-090: a textarea control draws a text column multi-line and saves its lines', async () => {
          const notes = page.getByRole('textbox', { name: 'Release notes', exact: true })
          expect(await notes.evaluate((node) => node.tagName)).toBe('TEXTAREA')
          await notes.fill('Faster checkout\nNew invoice layout')
          const { stored } = await expectReleaseSaved(page)
          expect(stored.admin_password).toBe('n3w-Release-Secret')
          expect(stored.release_notes).toBe('Faster checkout\nNew invoice layout')
        })
      }

      await test.step('APP-PAGES-FORM-FIELD-OPTIONS-001: a select field offers only its own options list and saves the one picked', async () => {
        await startServerWithSchema(talkReviewApp, { freshDatabase: true })
        await executeQuery(TALK_REVIEW_POST)
        await page.goto('/p/1')
        const status = page.getByRole('combobox', { name: 'Statut', exact: true })
        const offered = (await optionsOf(status)).filter((option) => option.value !== '')
        expect(offered).toEqual([
          { value: 'submitted', label: 'À relire' },
          { value: 'rejected', label: 'Non retenue' },
        ])
        await pickLabel(status, 'Non retenue')
        const { stored } = await expectPostSaved(page)
        expect(stored.status).toBe('rejected')
      })

      await test.step('APP-PAGES-FORM-092: a datetime column with no zone of its own is shown and saved on the operator zone clock, and a save that leaves it alone stores the same instant', async () => {
        await startServerWithSchema(parisRoomDeskApp('manual'), {
          ...PARIS_DESK_ENV,
          freshDatabase: true,
        })
        await executeQuery(SEED_BOARD_MEETING)
        await page.goto('/bookings/1')
        const startsAt = page.getByLabel('Starts at', { exact: true })
        await expect(startsAt).toHaveValue('2026-02-02T15:00')
        const served = await (await page.request.get('/bookings/1')).text()
        expect(served).toMatch(/<input[^>]*name="starts_at"[^>]*value="2026-02-02T15:00"/)
        await page.getByLabel('Title', { exact: true }).fill('Board meeting (Q1)')
        const untouched = await expectBookingSaved(page)
        expect(untouched['title']).toBe('Board meeting (Q1)')
        expect(instantOf(untouched['starts_at']).toISOString()).toBe('2026-02-02T14:00:00.000Z')
        expect(instantOf(untouched['ends_at']).toISOString()).toBe('2026-02-02T16:00:00.000Z')
        await startsAt.fill('2026-12-10T10:00')
        const winter = await expectBookingSaved(page)
        expect(instantOf(winter['starts_at']).toISOString()).toBe('2026-12-10T09:00:00.000Z')
      })

      await test.step('APP-PAGES-FORM-093: an edit form that saves as it is edited sends nothing while nothing is typed, and a change to another field keeps its datetime instants', async () => {
        await startServerWithSchema(parisRoomDeskApp('auto'), {
          ...PARIS_DESK_ENV,
          freshDatabase: true,
        })
        await executeQuery(SEED_BOARD_MEETING)
        const writes: string[] = []
        const countWrite = (request: { method(): string; url(): string }) => {
          if (
            request.method() !== 'GET' &&
            request.url().includes('/api/tables/bookings/records/1')
          )
            writes.push(request.url())
        }
        page.on('request', countWrite)
        await page.goto('/bookings/1')
        await waitForIslandReady(page, '[data-island="crud-form"]')
        await page
          .waitForRequest(
            (request) =>
              request.method() !== 'GET' &&
              request.url().includes('/api/tables/bookings/records/1'),
            { timeout: 2000 }
          )
          .catch(() => undefined)
        expect(writes).toEqual([])
        page.off('request', countWrite)
        const saved = page.waitForResponse(isWriteToRecord('bookings'))
        await page.getByLabel('Title', { exact: true }).fill('Board meeting (Q1)')
        expect((await saved).status()).toBeLessThan(400)
        await expect
          .poll(async () => (await storedBooking(page))['title'])
          .toBe('Board meeting (Q1)')
        const renamed = await storedBooking(page)
        expect(instantOf(renamed['starts_at']).toISOString()).toBe('2026-02-02T14:00:00.000Z')
        expect(instantOf(renamed['ends_at']).toISOString()).toBe('2026-02-02T16:00:00.000Z')
      })

      await test.step('APP-PAGES-FORM-094: without JavaScript, an edit form saves a datetime at the instant its reading names in the field timeZone, else the operator zone', async () => {
        await startServerWithSchema(parisRoomDeskApp('manual', 'Australia/Sydney'), {
          ...PARIS_DESK_ENV,
          freshDatabase: true,
        })
        await executeQuery(SEED_BOARD_MEETING)
        await page.goto('/bookings/1')
        const plain = await openBookingWithoutScripts(page, browser)
        await expect(plain.getByLabel('Starts at', { exact: true })).toHaveValue('2026-02-02T15:00')
        await expect(plain.getByLabel('Ends at', { exact: true })).toHaveValue('2026-02-03T03:00')
        await plain.locator('input[name="title"]').fill('Board meeting (Q1)')
        const untouched = await expectBookingSaved(plain)
        expect(untouched['title']).toBe('Board meeting (Q1)')
        expect(instantOf(untouched['starts_at']).toISOString()).toBe('2026-02-02T14:00:00.000Z')
        expect(instantOf(untouched['ends_at']).toISOString()).toBe('2026-02-02T16:00:00.000Z')
        await plain.goto('/bookings/1')
        await plain.getByLabel('Starts at', { exact: true }).fill('2026-07-10T10:00')
        await plain.getByLabel('Ends at', { exact: true }).fill('2026-07-10T20:00')
        const moved = await expectBookingSaved(plain)
        await plain.context().close()
        expect(instantOf(moved['starts_at']).toISOString()).toBe('2026-07-10T08:00:00.000Z')
        expect(instantOf(moved['ends_at']).toISOString()).toBe('2026-07-10T10:00:00.000Z')
      })

      await test.step('APP-PAGES-FORM-095: a datetime reading on a clock-change day is stored at the offset in force; a skipped reading moves forward, a repeated one is the earlier instant', async () => {
        for (const [label, column, reading, instant, readBack] of [
          [
            'Starts at',
            'starts_at',
            '2026-03-29T01:30',
            '2026-03-29T00:30:00.000Z',
            '2026-03-29T01:30',
          ],
          [
            'Starts at',
            'starts_at',
            '2026-03-29T02:30',
            '2026-03-29T01:30:00.000Z',
            '2026-03-29T03:30',
          ],
          [
            'Starts at',
            'starts_at',
            '2026-10-25T01:30',
            '2026-10-24T23:30:00.000Z',
            '2026-10-25T01:30',
          ],
          [
            'Starts at',
            'starts_at',
            '2026-10-25T02:30',
            '2026-10-25T00:30:00.000Z',
            '2026-10-25T02:30',
          ],
          [
            'Ends at',
            'ends_at',
            '2026-10-04T01:30',
            '2026-10-03T15:30:00.000Z',
            '2026-10-04T01:30',
          ],
          [
            'Ends at',
            'ends_at',
            '2026-10-04T02:30',
            '2026-10-03T16:30:00.000Z',
            '2026-10-04T03:30',
          ],
          [
            'Ends at',
            'ends_at',
            '2026-04-05T02:30',
            '2026-04-04T15:30:00.000Z',
            '2026-04-05T02:30',
          ],
        ] as const) {
          await page.goto('/bookings/1')
          await waitForIslandReady(page, '[data-island="crud-form"]')
          await page.getByLabel(label, { exact: true }).fill(reading)
          const saved = await expectBookingSaved(page)
          expect(instantOf(saved[column]).toISOString(), reading).toBe(instant)
          await page.goto('/bookings/1')
          await expect(page.getByLabel(label, { exact: true }), reading).toHaveValue(readBack)
        }
      })
    }
  )

  // ==========================================================================
  // Every bound column renders its own control (APP-PAGES-FORM-069..076).
  //
  // Eight column types take a control of their own: decimal, date, datetime, currency, percentage,
  // rating, multi-select and user. A text box in their place would LOOK editable and then post a
  // string — or an empty string — into a numeric, temporal or foreign-key column. So every test
  // below asserts BOTH halves: the control the browser shows, and the typed value the save request
  // carries and the record stores. A spec that only looked at `type=` would pass on a control that
  // still posts "1234.5".
  //
  // One shared app, one edit form over one seeded deal, one column per
  // criterion. (A page form creates no records; adding a deal is a
  // `forms[]` entry placed with `formRef`.)
  //
  // Covered by its own regression, beside FIELDCONFIG-REGRESSION above.
  // ==========================================================================
  const typedControlsSchema = {
    name: 'form-typed-controls-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'amount', type: 'decimal', precision: 2 },
          { id: 3, name: 'close_date', type: 'date' },
          { id: 4, name: 'kickoff_at', type: 'datetime', timeZone: 'UTC' },
          { id: 5, name: 'budget', type: 'currency', currency: 'EUR', precision: 2 },
          { id: 6, name: 'win_probability', type: 'percentage', precision: 1 },
          { id: 7, name: 'score', type: 'rating', max: 5 },
          {
            id: 8,
            name: 'tags',
            type: 'multi-select',
            options: ['New business', 'Enterprise', 'Renewal'],
          },
          { id: 9, name: 'owner', type: 'user' },
        ],
      },
    ],
    pages: [
      {
        id: 'edit-deal',
        name: 'edit-deal',
        path: '/deals/:id/edit',
        components: [
          {
            type: 'form',
            dataSource: { table: 'deals', mode: 'single', param: 'id' },
            fields: [
              { field: 'title', label: 'Deal' },
              { field: 'amount', label: 'Amount' },
              { field: 'close_date', label: 'Close date' },
              { field: 'kickoff_at', label: 'Kick-off' },
              { field: 'budget', label: 'Budget' },
              { field: 'win_probability', label: 'Win probability' },
              { field: 'score', label: 'Score' },
              { field: 'tags', label: 'Tags' },
              { field: 'owner', label: 'Owner' },
            ],
            action: { type: 'crud', operation: 'update', table: 'deals' },
            props: { label: 'Save deal' },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-069: a decimal column renders a number input stepped by its precision and submits a number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form bound to a table with a `decimal` column, precision 2
      await startServerWithSchema(typedControlsSchema)
      await createAuthenticatedUser(DEAL_OWNER)

      // WHEN: a signed-in user opens the form
      await executeQuery(SEED_DEAL)
      await page.goto('/deals/1/edit')

      // THEN: the column is a number input whose step is one hundredth
      const amount = page.getByLabel('Amount', { exact: true })
      await expect(amount).toHaveAttribute('type', 'number')
      await expect(amount).toHaveAttribute('step', '0.01')

      // AND: the server-rendered skeleton names the same control
      expect(await servedInputType(page, 'amount')).toBe('number')

      // WHEN: they enter an amount and save the deal
      await page.getByLabel('Deal', { exact: true }).fill('Acme renewal')
      await amount.fill('1234.5')
      const { stored } = await expectDealSaved(page)

      // AND: the stored record holds that amount
      expect(Number(stored.amount)).toBe(1234.5)
      expect(stored.title).toBe('Acme renewal')
    }
  )

  test(
    'APP-PAGES-FORM-070: a date column renders a date input and submits an ISO calendar date',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form bound to a table with a `date` column
      await startServerWithSchema(typedControlsSchema)
      await createAuthenticatedUser(DEAL_OWNER)

      // WHEN: a signed-in user opens the form
      await executeQuery(SEED_DEAL)
      await page.goto('/deals/1/edit')

      // THEN: the column is the date picker — a box typed in the page's date
      // format — and neither the island nor the skeleton draws the browser's
      // own date input
      const closeDate = page.getByRole('textbox', { name: 'Close date', exact: true })
      await expect(closeDate).toHaveAttribute('data-component-type', 'date-picker')
      expect(await servedInputType(page, 'close_date')).not.toBe('date')

      // WHEN: they pick 12 October 2026 and save the deal
      await page.getByLabel('Deal', { exact: true }).fill('Globex pilot')
      await closeDate.fill('2026-10-12')
      const { stored } = await expectDealSaved(page)

      // AND: the stored record holds that same calendar day
      expect(String(stored.close_date)).toMatch(/^2026-10-12($|T)/)
    }
  )

  test(
    'APP-PAGES-FORM-071: a datetime column renders a datetime-local input read in the column time zone and submits an ISO timestamp',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form bound to a `datetime` column declared in UTC
      await startServerWithSchema(typedControlsSchema)
      await createAuthenticatedUser(DEAL_OWNER)

      // WHEN: a signed-in user opens the form
      await executeQuery(SEED_DEAL)
      await page.goto('/deals/1/edit')

      // THEN: the column is a date-and-time input, in the island and in the skeleton
      const kickoff = page.getByLabel('Kick-off', { exact: true })
      await expect(kickoff).toHaveAttribute('type', 'datetime-local')
      expect(await servedInputType(page, 'kickoff_at')).toBe('datetime-local')

      // WHEN: they enter 12 October 2026, 14:30 and save the deal
      await page.getByLabel('Deal', { exact: true }).fill('Initech onboarding')
      await kickoff.fill('2026-10-12T14:30')
      const { stored } = await expectDealSaved(page)

      // AND: the stored record holds the same instant
      expect(instantOf(stored.kickoff_at).toISOString()).toBe('2026-10-12T14:30:00.000Z')
    }
  )

  test(
    'APP-PAGES-FORM-072: a currency column renders a number input with its currency symbol and submits a number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form bound to an EUR `currency` column, precision 2
      await startServerWithSchema(typedControlsSchema)
      await createAuthenticatedUser(DEAL_OWNER)

      // WHEN: a signed-in user opens the form
      await executeQuery(SEED_DEAL)
      await page.goto('/deals/1/edit')

      // THEN: the column is a number input stepped by the currency's precision
      const budget = page.getByLabel('Budget', { exact: true })
      await expect(budget).toHaveAttribute('type', 'number')
      await expect(budget).toHaveAttribute('step', '0.01')
      expect(await servedInputType(page, 'budget')).toBe('number')

      // AND: the euro sign is shown beside it. Nothing else on this page carries
      // a "€", so an element holding both the control and the sign is the
      // adornment and nothing else.
      await expect(page.locator('div', { has: budget, hasText: '€' }).first()).toBeVisible()

      // WHEN: they enter a budget and save the deal
      await page.getByLabel('Deal', { exact: true }).fill('Umbrella expansion')
      await budget.fill('12500.5')
      const { stored } = await expectDealSaved(page)

      // AND: the stored record holds that amount
      expect(Number(stored.budget)).toBe(12_500.5)
    }
  )

  test(
    'APP-PAGES-FORM-073: a percentage column renders a number input with a percent sign and submits a number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form bound to a `percentage` column, precision 1
      await startServerWithSchema(typedControlsSchema)
      await createAuthenticatedUser(DEAL_OWNER)

      // WHEN: a signed-in user opens the form
      await executeQuery(SEED_DEAL)
      await page.goto('/deals/1/edit')

      // THEN: the column is a number input stepped by one tenth
      const probability = page.getByLabel('Win probability', { exact: true })
      await expect(probability).toHaveAttribute('type', 'number')
      await expect(probability).toHaveAttribute('step', '0.1')
      expect(await servedInputType(page, 'win_probability')).toBe('number')

      // AND: a percent sign is shown beside it (no label on this page has one)
      await expect(page.locator('div', { has: probability, hasText: '%' }).first()).toBeVisible()

      // WHEN: they enter 37.5 and save the deal
      await page.getByLabel('Deal', { exact: true }).fill('Stark retrofit')
      await probability.fill('37.5')
      const { stored } = await expectDealSaved(page)

      // AND: the stored record holds it
      expect(Number(stored.win_probability)).toBe(37.5)
    }
  )

  test(
    'APP-PAGES-FORM-074: a rating column renders a radio group of max choices and submits the chosen rank as a number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form bound to a `rating` column on a scale of 5
      await startServerWithSchema(typedControlsSchema)
      await createAuthenticatedUser(DEAL_OWNER)

      // WHEN: a signed-in user opens the form
      await executeQuery(SEED_DEAL)
      await page.goto('/deals/1/edit')

      // THEN: the column is a radio group named by its label, one radio per rank —
      // the same control the data table's cell uses
      const score = page.getByRole('radiogroup', { name: 'Score' })
      await expect(score).toBeVisible()
      await expect(score.getByRole('radio')).toHaveCount(5)

      // WHEN: they choose the fourth rank and save the deal
      await page.getByLabel('Deal', { exact: true }).fill('Wayne logistics')
      await score.getByRole('radio', { name: '4 of 5' }).click()
      const { stored } = await expectDealSaved(page)

      // AND: the stored record holds it
      expect(Number(stored.score)).toBe(4)
    }
  )

  test(
    'APP-PAGES-FORM-075: a multi-select column renders one checkbox per option and submits the ticked options as a list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form bound to a `multi-select` column with three options
      await startServerWithSchema(typedControlsSchema)
      await createAuthenticatedUser(DEAL_OWNER)

      // WHEN: a signed-in user opens the form
      await executeQuery(SEED_DEAL)
      await page.goto('/deals/1/edit')

      // THEN: the column is a group named by its label holding one checkbox per option
      const tags = page.getByRole('group', { name: 'Tags' })
      await expect(tags).toBeVisible()
      await expect(tags.getByRole('checkbox')).toHaveCount(3)

      // WHEN: they tick two options and save the deal
      await page.getByLabel('Deal', { exact: true }).fill('Cyberdyne upgrade')
      await tags.getByRole('checkbox', { name: 'Enterprise' }).check()
      await tags.getByRole('checkbox', { name: 'Renewal' }).check()
      const { stored } = await expectDealSaved(page)

      // THEN: the stored record holds a list of exactly those two options — never a joined string
      expect(Array.isArray(stored.tags)).toBe(true)
      expect(stored.tags).toHaveLength(2)
      expect(stored.tags).toEqual(expect.arrayContaining(['Enterprise', 'Renewal']))
    }
  )

  test(
    'APP-PAGES-FORM-076: a user column renders a people picker offering accounts by name and submits the account id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form bound to a `user` column, and a signed-in account
      await startServerWithSchema(typedControlsSchema)
      const dana = await createAuthenticatedUser(DEAL_OWNER)

      // WHEN: she opens the form
      await executeQuery(SEED_DEAL)
      await page.goto('/deals/1/edit')

      // THEN: the column is a combobox named by its label — a picker, not a text
      // box asking for an account id nobody knows
      const owner = page.getByRole('combobox', { name: 'Owner' })
      await expect(owner).toBeVisible()

      // WHEN: she searches by name, picks herself, and creates the deal
      await page.getByLabel('Deal', { exact: true }).fill('Tyrell audit')
      await owner.fill('Dana')
      await page.getByRole('option', { name: 'Dana Reyes' }).click()
      const { stored } = await expectDealSaved(page)

      // AND: the stored record holds that id
      expect(stored.owner).toBe(dana.user.id)
    }
  )

  // ==========================================================================
  // OPTION LABELS — a choice control offers each option by its `label`.
  //
  // A table-bound form offers each option by the label its field declares, as a `formRef` form and
  // the record drawer do. -083 pins a single-select whose labels are `$t:` keys (translated in the
  // page language), -084 a multi-select with plain labels; both save the stored VALUE, never the
  // label.
  // ==========================================================================
  const POST_EDITOR = {
    name: 'Camille Martin',
    email: 'camille.martin@example.com',
    password: 'SecurePass123!',
  } as const

  const optionLabelsFormSchema = {
    name: 'form-option-labels-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: {
      default: 'fr',
      fallback: 'en',
      supported: [
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      ],
      translations: {
        fr: { 'posts.status.draft': 'Brouillon', 'posts.status.published': 'Publié' },
        en: { 'posts.status.draft': 'Draft', 'posts.status.published': 'Published' },
      },
    },
    tables: [
      {
        id: 1,
        name: 'posts',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          {
            id: 7,
            name: 'status',
            type: 'single-select',
            options: [
              { value: 'draft', label: '$t:posts.status.draft', color: '#C9CED7' },
              { value: 'published', label: '$t:posts.status.published', color: '#92AA58' },
            ],
          },
          {
            id: 9,
            name: 'categories',
            type: 'multi-select',
            options: [
              { value: 'actualites', label: 'Actualités' },
              { value: 'coding-club', label: 'Coding Club' },
            ],
          },
        ],
      },
    ],
    pages: [
      {
        id: 'edit-post',
        name: 'edit-post',
        path: '/articles/:id/modifier',
        meta: { lang: 'fr-FR', title: 'Modifier un article', description: 'Édition' },
        components: [
          {
            type: 'form',
            dataSource: { table: 'posts', mode: 'single', param: 'id' },
            fields: [
              { field: 'title', label: 'Titre' },
              { field: 'status', label: 'Statut' },
              { field: 'categories', label: 'Catégories' },
            ],
            action: { type: 'crud', operation: 'update', table: 'posts' },
            props: { label: 'Enregistrer' },
          },
        ],
      },
    ],
  } as const

  const SEED_POST =
    "INSERT INTO posts (title, status, categories) VALUES ('Atelier robotique', 'draft', ARRAY['actualites'])"

  test(
    'APP-PAGES-FORM-083: a single-select column offers each option by its label, translated from a $t: key, and saves the option value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form over a post whose status options are labelled with
      // translation keys, on a French page, and a draft post to edit
      await startServerWithSchema(optionLabelsFormSchema)
      await createAuthenticatedUser(POST_EDITOR)
      await executeQuery(SEED_POST)

      // WHEN: the editor opens the post
      await page.goto('/articles/1/modifier')
      const status = page.getByRole('combobox', { name: 'Statut', exact: true })
      await expect(status).toBeVisible()

      // THEN: each option reads its French label, and the current one is selected
      const options = await optionsOf(status)
      expect(options).toContainEqual({ value: 'draft', label: 'Brouillon' })
      expect(options).toContainEqual({ value: 'published', label: 'Publié' })
      await expect(choiceValue(page, 'status')).toHaveValue('draft')
      await expect(status).toHaveText(/Brouillon/)

      // AND: neither a stored value nor a raw key is offered as text
      const offered = options.map((option) => option.label)
      expect(offered).not.toContain('draft')
      expect(offered).not.toContain('published')
      expect(offered.join(' ')).not.toContain('posts.status')

      // WHEN: she picks "Publié" and saves
      await pickLabel(status, 'Publié')
      const { stored } = await expectPostSaved(page)

      // THEN: the record stores the option's value, never its label
      expect(stored.status).toBe('published')
    }
  )

  test(
    'APP-PAGES-FORM-084: a multi-select column names each checkbox by its option label and saves the option values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an edit form over a post filed under "Actualités", whose category
      // options declare labels
      await startServerWithSchema(optionLabelsFormSchema)
      await createAuthenticatedUser(POST_EDITOR)
      await executeQuery(SEED_POST)

      // WHEN: the editor opens the post
      await page.goto('/articles/1/modifier')
      const categories = page.getByRole('group', { name: 'Catégories' })
      await expect(categories).toBeVisible()

      // THEN: one checkbox per option, each named by its label, the stored one ticked
      await expect(categories.getByRole('checkbox')).toHaveCount(2)
      await expect(categories.getByRole('checkbox', { name: 'Actualités' })).toBeChecked()
      await expect(categories.getByRole('checkbox', { name: 'Coding Club' })).not.toBeChecked()

      // AND: no stored slug is shown as a checkbox's text
      await expect(categories).not.toContainText('coding-club')
      await expect(categories).not.toContainText('actualites')

      // WHEN: she ticks "Coding Club" and saves
      await categories.getByRole('checkbox', { name: 'Coding Club' }).check()
      const { stored } = await expectPostSaved(page)

      // THEN: the record stores both option values as a list
      expect(Array.isArray(stored.categories)).toBe(true)
      expect(stored.categories).toEqual(expect.arrayContaining(['actualites', 'coding-club']))
      expect(stored.categories).toHaveLength(2)
    }
  )

  // A field entry bound to a select column may carry an `options` list: it is the subset of the
  // column's options this form offers.
  test(
    'APP-PAGES-FORM-FIELD-OPTIONS-001: a field bound to a single-select column offers only the options its own options list names, with their labels, and saves the one picked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a talk review page whose status field offers "À relire" and
      // "Non retenue" only — "Programmée" belongs to a workflow button elsewhere
      await startServerWithSchema(talkReviewApp)
      await executeQuery(TALK_REVIEW_POST)

      // WHEN: the reviewer opens the talk
      await page.goto('/p/1')
      const status = page.getByRole('combobox', { name: 'Statut', exact: true })
      await expect(status).toBeVisible()

      // THEN: the select offers exactly the two options the field names, with
      // their labels, and the current one is selected
      const offered = (await optionsOf(status)).filter((option) => option.value !== '')
      expect(offered).toEqual([
        { value: 'submitted', label: 'À relire' },
        { value: 'rejected', label: 'Non retenue' },
      ])
      await expect(choiceValue(page, 'status')).toHaveValue('submitted')

      // WHEN: she picks "Non retenue" and saves
      await pickLabel(status, 'Non retenue')
      const { stored } = await expectPostSaved(page)

      // THEN: the record stores that option's value
      expect(stored.status).toBe('rejected')
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// Browser autofill hints on a page form (APP-PAGES-FORM-085, -086, DEC-411)
//
// A field of a page form carries the hint its column type or control implies, the author may name
// another or turn it off, and a `password` control implies nothing: only the author knows whether
// it asks for the current password or a new one.
// ─────────────────────────────────────────────────────────────────────────────

/** A member's contact card, edited in place. */
const contactCardApp = {
  name: 'contact-card-app',
  tables: [
    {
      name: 'contact_cards',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'email', type: 'email' as const },
        { name: 'phone', type: 'phone-number' as const },
        { name: 'website', type: 'url' as const },
        { name: 'company', type: 'single-line-text' as const },
        { name: 'assistant_email', type: 'email' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'edit-card',
      path: '/cards/:id/edit',
      meta: { lang: 'en-US', title: 'Contact card', description: 'Edit a contact card' },
      components: [
        {
          type: 'form' as const,
          dataSource: { table: 'contact_cards', mode: 'single' as const, param: 'id' },
          fields: [
            { field: 'name', label: 'Display name' },
            { field: 'email', label: 'Email' },
            { field: 'phone', label: 'Phone' },
            { field: 'website', label: 'Website' },
            { field: 'company', label: 'Company', autocomplete: 'organization' },
            { field: 'assistant_email', label: "Assistant's email", autocomplete: 'off' },
          ],
          action: { type: 'crud' as const, operation: 'update' as const, table: 'contact_cards' },
        },
      ],
    },
    {
      name: 'security',
      path: '/account/security',
      meta: { lang: 'en-US', title: 'Security', description: 'Sign-in details' },
      components: [
        {
          type: 'form' as const,
          endpoint: { url: '/api/mock/account', method: 'POST' as const, submitLabel: 'Save' },
          fields: [
            { field: 'email', control: 'email' as const, label: 'Sign-in email' },
            { field: 'phone', control: 'tel' as const, label: 'Recovery phone' },
            { field: 'homepage', control: 'url' as const, label: 'Homepage' },
            { field: 'currentPassword', control: 'password' as const, label: 'Current password' },
            {
              field: 'newPassword',
              control: 'password' as const,
              label: 'New password',
              autocomplete: 'new-password',
            },
            { field: 'note', control: 'text' as const, label: 'Note to the team' },
          ],
        },
      ],
    },
  ],
}

const SEED_CONTACT_CARD =
  "INSERT INTO contact_cards (name, email, phone, website, company) VALUES ('Nadia Benali', 'nadia@harbor.example', '+33 6 39 98 56 78', 'https://harbor.example', 'Harbor Studio')"

/** The `autocomplete` attribute of the control labelled `label`, or null. */
const autofillHintOf = (page: Page, label: string): Promise<string | null> =>
  page.getByLabel(label, { exact: true }).getAttribute('autocomplete')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-002: browser autofill hints', () => {
  test(
    'APP-PAGES-FORM-085: a table-bound form gives its email, phone-number and url columns their autofill hint, a field autocomplete names another or turns it off, and a text column gets none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Nadia's contact card, edited on its page
      await startServerWithSchema(contactCardApp)
      await executeQuery(SEED_CONTACT_CARD)

      // WHEN: she opens the edit form
      await page.goto('/cards/1/edit')
      await expect(page.getByLabel('Email', { exact: true })).toHaveValue('nadia@harbor.example')

      // THEN: the typed columns carry the hint their type implies
      expect(await autofillHintOf(page, 'Email')).toBe('email')
      expect(await autofillHintOf(page, 'Phone')).toBe('tel')
      expect(await autofillHintOf(page, 'Website')).toBe('url')

      // AND: the author's named hint and her off switch are written as declared
      expect(await autofillHintOf(page, 'Company')).toBe('organization')
      expect(await autofillHintOf(page, "Assistant's email")).toBe('off')

      // AND: a text column called `name` gets no hint from its name
      expect(await autofillHintOf(page, 'Display name')).toBeNull()
    }
  )

  test(
    'APP-PAGES-FORM-086: an endpoint form gives its email, tel and url controls their hint, and a password control none unless the author names current-password or new-password',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an account security page whose form posts to an endpoint
      await startServerWithSchema(contactCardApp)

      // WHEN: a member opens it
      await page.goto('/account/security')
      await expect(page.getByLabel('Sign-in email', { exact: true })).toBeVisible()

      // THEN: the email, tel and url controls carry the hint their control implies
      expect(await autofillHintOf(page, 'Sign-in email')).toBe('email')
      expect(await autofillHintOf(page, 'Recovery phone')).toBe('tel')
      expect(await autofillHintOf(page, 'Homepage')).toBe('url')

      // AND: the password control the author left alone gets no guess
      expect(await autofillHintOf(page, 'Current password')).toBeNull()

      // AND: the one she named carries her hint
      expect(await autofillHintOf(page, 'New password')).toBe('new-password')

      // AND: a text control gets none
      expect(await autofillHintOf(page, 'Note to the team')).toBeNull()
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A table-bound form's `control` (APP-PAGES-FORM-089, -090, -091)
//
// A table-bound form honours a `control` its column can hold — a text column drawn as a password or
// a textarea, the value saved as the column type — and refuses, when the config is read, a control
// that cannot hold the column's values.
// ─────────────────────────────────────────────────────────────────────────────

/** A deployed app's release settings, edited in place. */
const releaseSettingsApp = {
  name: 'release-settings-app',
  tables: [
    {
      name: 'release_settings',
      fields: [
        { name: 'app_name', type: 'single-line-text' as const },
        { name: 'admin_password', type: 'single-line-text' as const },
        { name: 'release_notes', type: 'single-line-text' as const },
        { name: 'replicas', type: 'integer' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'release-settings',
      path: '/releases/:id/settings',
      meta: { lang: 'en-US', title: 'Release settings', description: 'One app, its release' },
      components: [
        {
          type: 'form' as const,
          dataSource: { table: 'release_settings', mode: 'single' as const, param: 'id' },
          fields: [
            { field: 'app_name', label: 'App' },
            {
              field: 'admin_password',
              label: 'Admin password',
              control: 'password' as const,
              autocomplete: 'new-password' as const,
            },
            { field: 'release_notes', label: 'Release notes', control: 'textarea' as const },
          ],
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'release_settings',
          },
          props: { label: 'Save settings' },
        },
      ],
    },
  ],
}

const SEED_RELEASE =
  "INSERT INTO release_settings (app_name, admin_password, release_notes, replicas) VALUES ('shop', 'old-Secret-1', 'First release', 2)"

/**
 * Save the release-settings form and read the record back. Named `expect*`
 * because it asserts the save is accepted and the read answers 200.
 */
const expectReleaseSaved = async (page: Page): Promise<{ stored: Record<string, unknown> }> => {
  const [response] = await Promise.all([
    page.waitForResponse(isWriteToRecord('release_settings')),
    page.getByRole('button', { name: 'Save settings' }).click(),
  ])
  expect(response.status()).toBeLessThan(400)
  const read = await page.request.get('/api/tables/release_settings/records/1')
  expect(read.status()).toBe(200)
  const stored = ((await read.json()) as { fields: Record<string, unknown> }).fields
  return { stored }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-002: a table-bound form honours control', () => {
  test(
    'APP-PAGES-FORM-089: a table-bound form draws a text column with control password as a masked input carrying its password hint, and saves the value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the release settings of the shop app, its admin password a
      // text column the form draws as a password
      await startServerWithSchema(releaseSettingsApp)
      await executeQuery(SEED_RELEASE)

      // WHEN: the operator opens the settings
      await page.goto('/releases/1/settings')
      const password = page.getByLabel('Admin password', { exact: true })
      await expect(password).toBeVisible()

      // THEN (control): the column without a control stays a text input
      await expect(page.getByLabel('App', { exact: true })).toHaveAttribute('type', 'text')

      // THEN: the password is a masked input carrying the author's hint
      await expect(password).toHaveAttribute('type', 'password')
      await expect(password).toHaveAttribute('autocomplete', 'new-password')

      // AND: the server-rendered form already masks it — the secret is never
      // drawn as text, not even before the scripts run
      const html = await (await page.request.get('/releases/1/settings')).text()
      const tag = html.match(/<input[^>]*\bname="admin_password"[^>]*>/)?.[0] ?? ''
      expect(tag).toMatch(/\btype="password"/)

      // WHEN: the operator types a new password and saves
      await password.fill('n3w-Release-Secret')
      const { stored } = await expectReleaseSaved(page)

      // THEN: the new value is stored, as the column's text
      expect(stored.admin_password).toBe('n3w-Release-Secret')
    }
  )

  test(
    'APP-PAGES-FORM-090: a table-bound form draws a text column with control textarea as a multi-line box, and saves its lines',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same settings, the release notes a single-line text column
      // the form draws as a textarea
      await startServerWithSchema(releaseSettingsApp)
      await executeQuery(SEED_RELEASE)

      // WHEN: the operator opens the settings
      await page.goto('/releases/1/settings')
      const notes = page.getByRole('textbox', { name: 'Release notes', exact: true })

      // THEN: the notes are a multi-line box holding the stored text
      await expect(notes).toHaveValue('First release')
      expect(await notes.evaluate((node) => node.tagName)).toBe('TEXTAREA')

      // WHEN: the operator writes two lines and saves
      await notes.fill('Faster checkout\nNew invoice layout')
      const { stored } = await expectReleaseSaved(page)

      // THEN: both lines are stored
      expect(stored.release_notes).toBe('Faster checkout\nNew invoice layout')
    }
  )

  test(
    'APP-PAGES-FORM-091: a control that cannot hold its column values is refused when the config is read, naming the field and the column type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the same form, its replica count — an integer column — given a
      // password control
      const withPasswordReplicas = {
        ...releaseSettingsApp,
        pages: [
          {
            ...releaseSettingsApp.pages[0]!,
            components: [
              {
                ...releaseSettingsApp.pages[0]!.components[0]!,
                fields: [
                  ...releaseSettingsApp.pages[0]!.components[0]!.fields,
                  { field: 'replicas', label: 'Replicas', control: 'password' as const },
                ],
              },
            ],
          },
        ],
      }

      // WHEN: the app starts
      // THEN: it is refused, naming the field and its column type
      await expect(startServerWithSchema(withPasswordReplicas)).rejects.toThrow(
        /replicas[\s\S]*integer|integer[\s\S]*replicas/
      )

      // AND (control): the form with only the controls its columns can hold starts
      await startServerWithSchema(releaseSettingsApp)
    }
  )
})

/**
 * A meeting-room desk run from Paris (`SOVRIUM_TIMEZONE=Europe/Paris`), whose
 * `datetime` columns name no zone of their own, read by an assistant whose
 * browser is in New York (APP-PAGES-FORM-092, -093).
 *
 * A date-and-time control on an edit form reads and writes in the field's `timeZone`, else in the
 * operator zone the page carries, as every other surface prints it (the grid's cells, the declared
 * forms, the console): never the reader's browser zone by accident, and never the server machine's.
 * A reading sent back with no zone would be read as UTC, and every save would move the instant by
 * the offset.
 */
const parisRoomDeskApp = (saveMode: 'manual' | 'auto', endsZone?: string) =>
  ({
    name: 'paris-room-desk',
    tables: [
      {
        id: 1,
        name: 'bookings',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'starts_at', type: 'datetime' },
          { id: 3, name: 'ends_at', type: 'datetime', ...(endsZone && { timeZone: endsZone }) },
        ],
        permissions: { read: 'all', create: 'all', update: 'all' },
      },
    ],
    pages: [
      {
        name: 'booking',
        path: '/bookings/:id',
        meta: { lang: 'en-GB', title: 'Booking' },
        components: [
          {
            type: 'form',
            dataSource: { table: 'bookings', mode: 'single', param: 'id' },
            ...(saveMode === 'auto' && { autoSave: { saveMode } }),
            action: { type: 'crud', operation: 'update', table: 'bookings' },
            fields: [
              { field: 'title', label: 'Title' },
              { field: 'starts_at', label: 'Starts at' },
              { field: 'ends_at', label: 'Ends at' },
            ],
            props: { label: 'Save booking' },
          },
        ],
      },
    ],
  }) as const

/** The operator zone of the desk, set on the server, never in the browser. */
const PARIS_DESK_ENV = { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } } as const

/** The board meeting: 2 February 2026, 14:00 to 16:00 UTC (15:00 to 17:00 in Paris). */
const SEED_BOARD_MEETING =
  "INSERT INTO bookings (title, starts_at, ends_at) VALUES ('Board meeting', '2026-02-02T14:00:00.000Z', '2026-02-02T16:00:00.000Z')"

/** The booking's fields as the records API reads them. */
const storedBooking = async (page: Page): Promise<Record<string, unknown>> => {
  const read = await page.request.get('/api/tables/bookings/records/1')
  expect(read.status()).toBe(200)
  return ((await read.json()) as { fields: Record<string, unknown> }).fields
}

/** Save the booking's edit form and read the record back. Asserts the save is accepted. */
const expectBookingSaved = async (page: Page): Promise<Record<string, unknown>> => {
  const [response] = await Promise.all([
    page.waitForResponse(isWriteToRecord('bookings')),
    page.getByRole('button', { name: 'Save booking' }).click(),
  ])
  expect(response.status()).toBeLessThan(400)
  return storedBooking(page)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-002: a date-and-time control reads and writes in its zone', () => {
  test.use({ timezoneId: 'America/New_York' })

  test(
    'APP-PAGES-FORM-092: a datetime column with no zone of its own is shown and saved on the operator zone clock, whatever the browser zone, so a save that leaves it alone stores the same instant and a typed time is stored at the offset in force on its day',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the Paris desk and its board meeting, 14:00 UTC on 2 February,
      // opened by an assistant whose browser is in New York
      await startServerWithSchema(parisRoomDeskApp('manual'), PARIS_DESK_ENV)
      await executeQuery(SEED_BOARD_MEETING)
      await page.goto('/bookings/1')
      await expect(page.locator('html')).toHaveAttribute('data-timezone', 'Europe/Paris')
      const startsAt = page.getByLabel('Starts at', { exact: true })

      // THEN: the start reads 15:00, Paris time, in the island and in the
      // page the server drew
      await expect(startsAt).toHaveValue('2026-02-02T15:00')
      const served = await (await page.request.get('/bookings/1')).text()
      expect(served).toMatch(/<input[^>]*name="starts_at"[^>]*value="2026-02-02T15:00"/)

      // WHEN: she renames the meeting, leaving its times alone, and saves
      await page.getByLabel('Title', { exact: true }).fill('Board meeting (Q1)')
      const untouched = await expectBookingSaved(page)

      // THEN: the new title is stored, and both times are the same instants
      expect(untouched['title']).toBe('Board meeting (Q1)')
      expect(instantOf(untouched['starts_at']).toISOString()).toBe('2026-02-02T14:00:00.000Z')
      expect(instantOf(untouched['ends_at']).toISOString()).toBe('2026-02-02T16:00:00.000Z')

      // WHEN: she saves again without touching anything
      const twice = await expectBookingSaved(page)

      // THEN: the times still have not moved
      expect(instantOf(twice['starts_at']).toISOString()).toBe('2026-02-02T14:00:00.000Z')

      // WHEN: she moves the meeting to 10 December, 10:00 on the Paris clock
      await startsAt.fill('2026-12-10T10:00')
      const winter = await expectBookingSaved(page)

      // THEN: it is stored as 09:00 UTC, Paris being one hour ahead in winter
      expect(instantOf(winter['starts_at']).toISOString()).toBe('2026-12-10T09:00:00.000Z')

      // WHEN: she moves it to 10 July, 10:00 on the Paris clock
      await startsAt.fill('2026-07-10T10:00')
      const summer = await expectBookingSaved(page)

      // THEN: it is stored as 08:00 UTC, Paris being two hours ahead in summer
      expect(instantOf(summer['starts_at']).toISOString()).toBe('2026-07-10T08:00:00.000Z')
    }
  )

  test(
    'APP-PAGES-FORM-093: an edit form that saves as it is edited sends nothing while nothing is typed, and a change to another field leaves its datetime columns at the same instants',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the Paris desk saving as it is edited, and its board meeting,
      // opened by the assistant in New York
      await startServerWithSchema(parisRoomDeskApp('auto'), PARIS_DESK_ENV)
      await executeQuery(SEED_BOARD_MEETING)
      const writes: string[] = []
      page.on('request', (request) => {
        if (
          request.method() !== 'GET' &&
          request.url().includes('/api/tables/bookings/records/1')
        ) {
          writes.push(request.postData() ?? '')
        }
      })
      await page.goto('/bookings/1')
      await waitForIslandReady(page, '[data-island="crud-form"]')

      // WHEN: she reads the booking and types nothing, for four times the
      // form's save delay
      await page
        .waitForRequest(
          (request) =>
            request.method() !== 'GET' && request.url().includes('/api/tables/bookings/records/1'),
          { timeout: 2000 }
        )
        .catch(() => undefined)

      // THEN: no save was sent, and the record is as it was
      expect(writes).toEqual([])
      const unread = await storedBooking(page)
      expect(instantOf(unread['starts_at']).toISOString()).toBe('2026-02-02T14:00:00.000Z')

      // WHEN (control): she renames the meeting
      const saved = page.waitForResponse(isWriteToRecord('bookings'))
      await page.getByLabel('Title', { exact: true }).fill('Board meeting (Q1)')
      expect((await saved).status()).toBeLessThan(400)

      // THEN: the new title is saved, and the times are the same instants
      await expect.poll(async () => (await storedBooking(page))['title']).toBe('Board meeting (Q1)')
      const renamed = await storedBooking(page)
      expect(instantOf(renamed['starts_at']).toISOString()).toBe('2026-02-02T14:00:00.000Z')
      expect(instantOf(renamed['ends_at']).toISOString()).toBe('2026-02-02T16:00:00.000Z')
    }
  )

  test(
    'APP-PAGES-FORM-094: without JavaScript, an edit form saves a datetime column at the instant its reading names in the field timeZone, else the operator zone, so a save that leaves it alone keeps the same instant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the Paris desk, whose end column is kept on the Sydney clock,
      // and its board meeting, 14:00 to 16:00 UTC on 2 February, opened by the
      // assistant in New York in a browser that runs no script
      await startServerWithSchema(parisRoomDeskApp('manual', 'Australia/Sydney'), PARIS_DESK_ENV)
      await executeQuery(SEED_BOARD_MEETING)
      await page.goto('/bookings/1')
      const plain = await openBookingWithoutScripts(page, browser)
      const startsAt = plain.getByLabel('Starts at', { exact: true })
      const endsAt = plain.getByLabel('Ends at', { exact: true })

      // THEN (control): the start reads 15:00 in Paris, and the end 03:00 the
      // next day in Sydney
      await expect(startsAt).toHaveValue('2026-02-02T15:00')
      await expect(endsAt).toHaveValue('2026-02-03T03:00')

      // WHEN: she renames the meeting, leaving its times alone, and saves
      await plain.locator('input[name="title"]').fill('Board meeting (Q1)')
      const untouched = await expectBookingSaved(plain)

      // THEN: the new title is stored, and both times are the same instants
      expect(untouched['title']).toBe('Board meeting (Q1)')
      expect(instantOf(untouched['starts_at']).toISOString()).toBe('2026-02-02T14:00:00.000Z')
      expect(instantOf(untouched['ends_at']).toISOString()).toBe('2026-02-02T16:00:00.000Z')

      // WHEN: she moves the meeting to 10 July, 10:00 in Paris to 20:00 in Sydney
      await plain.goto('/bookings/1')
      await plain.getByLabel('Starts at', { exact: true }).fill('2026-07-10T10:00')
      await plain.getByLabel('Ends at', { exact: true }).fill('2026-07-10T20:00')
      const moved = await expectBookingSaved(plain)
      await plain.context().close()

      // THEN: the start is stored as 08:00 UTC (Paris two hours ahead in
      // summer), and the end as 10:00 UTC (Sydney ten hours ahead in winter)
      expect(instantOf(moved['starts_at']).toISOString()).toBe('2026-07-10T08:00:00.000Z')
      expect(instantOf(moved['ends_at']).toISOString()).toBe('2026-07-10T10:00:00.000Z')
    }
  )

  test(
    'APP-PAGES-FORM-095: a datetime reading typed on the day the clocks change is stored at the offset in force at that reading; a reading the change skips moves forward by the skipped hour, and a reading it repeats is the earlier of its two instants',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the Paris desk, whose end column is kept on the Sydney clock,
      // and its board meeting, opened by the assistant in New York
      await startServerWithSchema(parisRoomDeskApp('manual', 'Australia/Sydney'), PARIS_DESK_ENV)
      await executeQuery(SEED_BOARD_MEETING)

      for (const [label, column, reading, instant, readBack] of [
        // Paris, 29 March: 01:30 is still winter time, one hour ahead
        [
          'Starts at',
          'starts_at',
          '2026-03-29T01:30',
          '2026-03-29T00:30:00.000Z',
          '2026-03-29T01:30',
        ],
        // Paris, 29 March: the clocks skip from 02:00 to 03:00
        [
          'Starts at',
          'starts_at',
          '2026-03-29T02:30',
          '2026-03-29T01:30:00.000Z',
          '2026-03-29T03:30',
        ],
        // Paris, 25 October: 01:30 is still summer time, two hours ahead
        [
          'Starts at',
          'starts_at',
          '2026-10-25T01:30',
          '2026-10-24T23:30:00.000Z',
          '2026-10-25T01:30',
        ],
        // Paris, 25 October: the clocks repeat 02:00 to 03:00
        [
          'Starts at',
          'starts_at',
          '2026-10-25T02:30',
          '2026-10-25T00:30:00.000Z',
          '2026-10-25T02:30',
        ],
        // Sydney, 4 October: 01:30 is still standard time, ten hours ahead
        ['Ends at', 'ends_at', '2026-10-04T01:30', '2026-10-03T15:30:00.000Z', '2026-10-04T01:30'],
        // Sydney, 4 October: the clocks skip from 02:00 to 03:00
        ['Ends at', 'ends_at', '2026-10-04T02:30', '2026-10-03T16:30:00.000Z', '2026-10-04T03:30'],
        // Sydney, 5 April: the clocks repeat 02:00 to 03:00
        ['Ends at', 'ends_at', '2026-04-05T02:30', '2026-04-04T15:30:00.000Z', '2026-04-05T02:30'],
      ] as const) {
        // WHEN: she types the reading and saves
        await page.goto('/bookings/1')
        await waitForIslandReady(page, '[data-island="crud-form"]')
        await page.getByLabel(label, { exact: true }).fill(reading)
        const saved = await expectBookingSaved(page)

        // THEN: it is stored as the instant the reading names
        expect(instantOf(saved[column]).toISOString(), reading).toBe(instant)

        // AND: the form reads that instant back on the same clock
        await page.goto('/bookings/1')
        await expect(page.getByLabel(label, { exact: true }), reading).toHaveValue(readBack)
      }
    }
  )
})

/** The booking's page, opened in a browser that runs no script. */
async function openBookingWithoutScripts(page: Page, browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    javaScriptEnabled: false,
    timezoneId: 'America/New_York',
  })
  const plain = await context.newPage()
  await plain.goto('/bookings/1')
  return plain
}
