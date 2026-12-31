/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for auto generated form from table
 *
 * The page `form` edits the record a page shows; it creates none (adding one is a `forms[]` entry
 * placed with `formRef`). So every case here draws an EDIT form generated from the table's fields.
 */

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-001: auto generated form from table', () => {
  const formSchema = {
    name: 'form-test-app',
    tables: [
      {
        name: 'contacts',
        fields: [
          { name: 'first_name', type: 'single-line-text', required: true },
          { name: 'last_name', type: 'single-line-text', required: true },
          { name: 'email', type: 'email', required: true },
          { name: 'phone', type: 'single-line-text' },
          { name: 'notes', type: 'rich-text' },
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
            action: {
              type: 'crud',
              operation: 'update',
              table: 'contacts',
              onSuccess: {
                navigate: '/contacts',
                toast: { message: 'Contact saved!', variant: 'success' },
              },
            },
          },
        ],
      },
    ],
  } as const

  const seedContact =
    "INSERT INTO contacts (first_name, last_name, email, phone) VALUES ('Alice', 'Johnson', 'alice@example.com', '555-0100')"

  /** The destructive ink, shadcn's name first and the legacy alias as fallback. */
  const DESTRUCTIVE = ['--color-destructive', '--sv-error-fg'] as const

  test(
    'APP-PAGES-FORM-087: should draw the form in the field anatomy — a field group of fields, each label naming its control — with its submit as a button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form bound to the contacts table, and a contact
      await startServerWithSchema(formSchema)
      await executeQuery(seedContact)

      // WHEN: user opens the contact's edit form
      await page.goto('/contacts/1/edit')
      await expect(page.getByLabel(/first name/i)).toHaveValue('Alice')

      // THEN: the inputs sit in one field group, one field each
      const group = page.locator('[data-slot="field-group"]')
      await expect(group).toHaveCount(1)
      const fields = group.locator('[data-slot="field"]')
      await expect.poll(() => fields.count()).toBeGreaterThanOrEqual(4)

      // AND: each field's label is its field-label, and it names its control
      for (const label of [/first name/i, /last name/i, /email/i, /phone/i]) {
        const field = fields.filter({ has: page.getByLabel(label) })
        await expect(field).toHaveCount(1)
        await expect(field.locator('[data-slot="field-label"]')).toContainText(label)
      }

      // AND: the submit is a button of the button anatomy
      await expect(page.getByRole('button', { name: /submit|update|save/i })).toHaveAttribute(
        'data-slot',
        'button'
      )
    }
  )

  test(
    'APP-PAGES-FORM-088: should mark a field that fails validation as invalid and write its error in the destructive colour, leaving a valid field unmarked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the contact's edit form
      await startServerWithSchema(formSchema)
      await executeQuery(seedContact)
      await page.goto('/contacts/1/edit')
      await expect(page.getByLabel(/first name/i)).toHaveValue('Alice')

      // WHEN: the user empties the required first name and submits
      await page.getByLabel(/first name/i).fill('')
      await page.getByRole('button', { name: /submit|update|save/i }).click()

      // THEN: the first-name field is invalid, its control says so, and its
      // error is a field error in the destructive colour
      const firstName = page.locator('[data-slot="field"]').filter({
        has: page.getByLabel(/first name/i),
      })
      await expect(page.getByLabel(/first name/i)).toHaveAttribute('aria-invalid', 'true')
      await expect(firstName).toHaveAttribute('data-invalid', /.*/)
      const error = firstName.locator('[data-slot="field-error"]')
      await expect(error).toBeVisible()
      await expectTokenBound(error, 'color', DESTRUCTIVE)

      // AND: the last-name field, still filled, is not marked
      const lastName = page.locator('[data-slot="field"]').filter({
        has: page.getByLabel(/last name/i),
      })
      await expect(lastName).not.toHaveAttribute('data-invalid', /.*/)
      await expect(lastName.locator('[data-slot="field-error"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-FORM-001: form with dataSource.table auto-generates fields from table schema',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form bound to a contacts table with 5 fields, and a contact
      await startServerWithSchema(formSchema)
      await executeQuery(seedContact)

      // WHEN: user opens the contact's edit form
      await page.goto('/contacts/1/edit')

      // THEN: the form auto-generates labeled inputs for each table field
      await expect(page.getByLabel(/first name/i)).toBeVisible()
      await expect(page.getByLabel(/last name/i)).toBeVisible()
      await expect(page.getByLabel(/email/i)).toBeVisible()
      await expect(page.getByLabel(/phone/i)).toBeVisible()
      await expect(page.getByLabel(/notes/i)).toBeVisible()
      // All 5 fields should be rendered (excluding hidden inputs used for
      // form-submission shadowing of contenteditable rich-text editors,
      // and excluding the rich-text editor's hidden file picker for image
      // uploads).
      await expect(
        page
          .locator('form')
          .locator('input:not([type="hidden"]):not([type="file"]), textarea, [contenteditable]')
      ).toHaveCount(5)
    }
  )

  test(
    'APP-PAGES-FORM-002: each table field type maps to appropriate input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form with text, email, and richtext fields
      await startServerWithSchema(formSchema)
      await executeQuery(seedContact)

      // WHEN: user opens the form
      await page.goto('/contacts/1/edit')

      // THEN: single-line-text fields render as text inputs
      await expect(page.getByLabel(/first name/i)).toHaveAttribute('type', 'text')

      // THEN: email field renders as email input
      await expect(page.getByLabel(/email/i)).toHaveAttribute('type', 'email')

      // THEN: rich-text field renders as a rich text editor (textarea or contenteditable)
      await expect(page.getByLabel(/notes/i)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FORM-003: fields array includes/excludes/reorders specific fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form with an explicit fields array: email first, then first name, then last name
      await startServerWithSchema({
        ...formSchema,
        pages: [
          {
            id: '2',
            name: 'edit-contact',
            path: '/contacts/:id/edit',
            components: [
              {
                type: 'form',
                dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                fields: [{ field: 'email' }, { field: 'first_name' }, { field: 'last_name' }],
                action: { type: 'crud', operation: 'update', table: 'contacts' },
              },
            ],
          },
        ],
      })
      await executeQuery(seedContact)

      // WHEN: user opens the form
      await page.goto('/contacts/1/edit')

      // THEN: only the 3 specified fields appear (phone and notes are excluded)
      await expect(page.getByLabel(/email/i)).toBeVisible()
      await expect(page.getByLabel(/first name/i)).toBeVisible()
      await expect(page.getByLabel(/last name/i)).toBeVisible()
      await expect(page.getByLabel(/phone/i)).toBeHidden()
      await expect(page.getByLabel(/notes/i)).toBeHidden()

      // THEN: fields appear in the configured order (email, first name, last name)
      const labels = await page.locator('form').locator('label').allTextContents()
      const emailIdx = labels.findIndex((l) => /email/i.test(l))
      const firstNameIdx = labels.findIndex((l) => /first name/i.test(l))
      const lastNameIdx = labels.findIndex((l) => /last name/i.test(l))
      expect(emailIdx).toBeLessThan(firstNameIdx)
      expect(firstNameIdx).toBeLessThan(lastNameIdx)
    }
  )

  test(
    'APP-PAGES-FORM-004: required table fields show required indicator and validate before submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form where first name, last name, and email are required
      await startServerWithSchema(formSchema)
      await executeQuery(seedContact)

      // WHEN: user opens the form
      await page.goto('/contacts/1/edit')

      // THEN: required fields have the required attribute
      await expect(page.getByLabel(/first name/i)).toHaveAttribute('required', '')
      await expect(page.getByLabel(/last name/i)).toHaveAttribute('required', '')
      await expect(page.getByLabel(/email/i)).toHaveAttribute('required', '')

      // THEN: optional fields do not have required attribute
      await expect(page.getByLabel(/phone/i)).not.toHaveAttribute('required', '')

      // WHEN: user empties two required fields and submits
      await page.getByLabel(/first name/i).fill('')
      await page.getByLabel(/email/i).fill('')
      await page.getByRole('button', { name: /submit|update|save/i }).click()

      // THEN: the emptied required fields show validation errors (aria-invalid)
      await expect(page.getByLabel(/first name/i)).toHaveAttribute('aria-invalid', 'true')
      await expect(page.getByLabel(/email/i)).toHaveAttribute('aria-invalid', 'true')

      // AND: nothing was written
      const stored = await executeQuery('SELECT first_name, email FROM contacts WHERE id = 1')
      expect(stored.rows[0]).toMatchObject({ first_name: 'Alice', email: 'alice@example.com' })
    }
  )

  test(
    'APP-PAGES-FORM-005: dataSource.mode single pre-fills form with existing record (edit mode)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form in edit mode bound to an existing contact
      await startServerWithSchema(formSchema)
      await executeQuery(seedContact)

      // WHEN: the user navigates to edit the existing contact
      await page.goto('/contacts/1/edit')

      // THEN: form fields are pre-filled with the existing record's values
      await expect(page.getByLabel(/first name/i)).toHaveValue('Alice')
      await expect(page.getByLabel(/last name/i)).toHaveValue('Johnson')
      await expect(page.getByLabel(/email/i)).toHaveValue('alice@example.com')
      await expect(page.getByLabel(/phone/i)).toHaveValue('555-0100')
    }
  )

  test(
    'APP-PAGES-FORM-006: action.type crud with operation update writes the changed record back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an edit form with action.type crud and operation update
      await startServerWithSchema(formSchema)
      await executeQuery(seedContact)

      // WHEN: user changes the last name and submits
      await page.goto('/contacts/1/edit')
      await page.getByLabel(/last name/i).fill('Smith')
      await page.getByRole('button', { name: /submit|update|save/i }).click()

      // THEN: the success toast is shown and the user is navigated away
      await expect(page.getByText('Contact saved!')).toBeVisible()
      await expect(page).toHaveURL('/contacts')

      // THEN: the record is updated in place, not duplicated
      const result = await executeQuery('SELECT first_name, last_name FROM contacts')
      expect(result.rowCount).toBe(1)
      expect(result.rows[0]).toMatchObject({ first_name: 'Alice', last_name: 'Smith' })
    }
  )

  test(
    'APP-PAGES-FORM-AUTOGEN-REGRESSION: user can complete full auto-generated form workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: consolidated configuration from all @spec tests
      await startServerWithSchema(formSchema)
      await executeQuery(seedContact)
      await page.goto('/contacts/1/edit')

      await test.step('APP-PAGES-FORM-001: form with dataSource.table auto-generates fields from table schema', async () => {
        await expect(page.getByLabel(/first name/i)).toBeVisible()
        await expect(page.getByLabel(/last name/i)).toBeVisible()
        await expect(page.getByLabel(/email/i)).toBeVisible()
        await expect(page.getByLabel(/phone/i)).toBeVisible()
        await expect(page.getByLabel(/notes/i)).toBeVisible()
      })

      await test.step('APP-PAGES-FORM-002: each table field type maps to appropriate input', async () => {
        await expect(page.getByLabel(/first name/i)).toHaveAttribute('type', 'text')
        await expect(page.getByLabel(/email/i)).toHaveAttribute('type', 'email')
      })

      await test.step('APP-PAGES-FORM-003: fields array includes/excludes/reorders specific fields', async () => {
        // With no fields array every table field is drawn; the explicit array
        // is exercised by its own spec.
        await expect(page.getByLabel(/phone/i)).toBeVisible()
        await expect(page.getByLabel(/notes/i)).toBeVisible()
      })

      await test.step('APP-PAGES-FORM-005: dataSource.mode single pre-fills form with existing record (edit mode)', async () => {
        await expect(page.getByLabel(/first name/i)).toHaveValue('Alice')
        await expect(page.getByLabel(/email/i)).toHaveValue('alice@example.com')
      })

      await test.step('APP-PAGES-FORM-004: required table fields show required indicator and validate before submit', async () => {
        await page.getByLabel(/first name/i).fill('')
        await page.getByRole('button', { name: /submit|update|save/i }).click()
        await expect(page.getByLabel(/first name/i)).toHaveAttribute('aria-invalid', 'true')
      })

      await test.step('APP-PAGES-FORM-087: the form is drawn in the field anatomy', async () => {
        const firstName = page.locator('[data-slot="field"]').filter({
          has: page.getByLabel(/first name/i),
        })
        await expect(firstName.locator('[data-slot="field-label"]')).toContainText(/first name/i)
        await expect(
          page.locator('[data-slot="field-group"] [data-slot="field"]').first()
        ).toBeVisible()
      })

      await test.step('APP-PAGES-FORM-088: an invalid field is marked and its error is destructive', async () => {
        const firstName = page.locator('[data-slot="field"]').filter({
          has: page.getByLabel(/first name/i),
        })
        await expect(firstName).toHaveAttribute('data-invalid', /.*/)
        await expectTokenBound(firstName.locator('[data-slot="field-error"]'), 'color', DESTRUCTIVE)
      })

      await test.step('APP-PAGES-FORM-006: action.type crud with operation update writes the changed record back', async () => {
        await page.getByLabel(/first name/i).fill('Alice')
        await page.getByLabel(/last name/i).fill('Smith')
        await page.getByRole('button', { name: /submit|update|save/i }).click()
        await expect(page).toHaveURL('/contacts')
        const result = await executeQuery('SELECT last_name FROM contacts')
        expect(result.rowCount).toBe(1)
        expect(result.rows[0].last_name).toBe('Smith')
      })
    }
  )
})
