/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * The message a field names last in its `aria-describedby` (its error, after
 * any rule and description), located by that relation rather than by an id.
 */
const describingMessage = async (field: Locator): Promise<Locator> => {
  const ids = ((await field.getAttribute('aria-describedby')) ?? '').split(/\s+/).filter(Boolean)
  expect(ids.length).toBeGreaterThan(0)
  return field.page().locator(`[id="${ids[ids.length - 1]}"]`)
}

/**
 * E2E Tests for validation feedback
 *
 */

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-006: validation feedback', () => {
  const validationSchema = {
    name: 'form-validation-test-app',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
    },
    tables: [
      {
        name: 'users',
        fields: [
          { name: 'email', type: 'email', required: true },
          { name: 'password', type: 'single-line-text', required: true },
          { name: 'confirm_password', type: 'single-line-text', required: true },
        ],
      },
    ],
    pages: [
      {
        id: '7',
        name: 'signup',
        path: '/signup',
        components: [
          {
            type: 'form',
            dataSource: { table: 'users' },
            fields: [
              { field: 'email', label: 'Email Address', placeholder: 'you@example.com' },
              { field: 'password', label: 'Password' },
              { field: 'confirm_password', label: 'Confirm Password' },
            ],
            action: {
              type: 'auth',
              method: 'signup',
              strategy: 'email',
              onSuccess: {
                toast: { message: 'Account created!', variant: 'success' },
                navigate: '/dashboard',
              },
              onError: { toast: { message: 'Registration failed.', variant: 'error' } },
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-024: inline field-level error messages on blur and submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a form with required email, password, and confirmPassword fields
      await startServerWithSchema(validationSchema)

      // WHEN: user navigates to the signup form and clicks submit without filling fields
      await page.goto('/signup')
      await page.getByRole('button', { name: /submit|sign up/i }).click()

      // THEN: each required field shows an inline validation error
      await expect(page.getByLabel('Email Address')).toHaveAttribute('aria-invalid', 'true')
      await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute(
        'aria-invalid',
        'true'
      )
      await expect(page.getByLabel('Confirm Password')).toHaveAttribute('aria-invalid', 'true')

      // THEN: the email field's message is shown and is what describes the
      // field: found through the field's own `aria-describedby`, never by an
      // id the page may scope per form
      const email = page.getByLabel('Email Address')
      await expect(email).toHaveAccessibleDescription(/required/i)
      const emailError = await describingMessage(email)
      await expect(emailError).toBeVisible()
      await expect(emailError).toHaveText(/required/i)

      // WHEN: user fills in email with an invalid format and tabs away (blur)
      await page.getByLabel('Email Address').fill('not-an-email')
      await page.getByLabel('Password', { exact: true }).focus() // trigger blur on email

      // THEN: email field shows format validation error
      await expect(page.getByLabel('Email Address')).toHaveAttribute('aria-invalid', 'true')
    }
  )

  test(
    'APP-PAGES-FORM-025: summary error banner at form top listing all errors',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a form with 3 required fields
      await startServerWithSchema(validationSchema)

      // WHEN: user submits an empty form
      await page.goto('/signup')
      await page.getByRole('button', { name: /submit|sign up/i }).click()

      // THEN: a summary error banner appears at the top of the form
      const errorSummary = page.locator('[role="alert"], [data-testid="error-summary"]')
      await expect(errorSummary).toBeVisible()

      // THEN: the banner lists all field errors
      const summaryText = await errorSummary.textContent()
      expect(summaryText).toMatch(/email/i)
      expect(summaryText).toMatch(/password/i)

      // THEN: the error count matches the number of invalid fields
      const errorItems = errorSummary.locator('li, [data-error-item]')
      await expect(errorItems).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-FORM-026: onSuccess toast and navigate triggered after successful submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a form with auth signup action and onSuccess config
      await startServerWithSchema(validationSchema)

      // WHEN: user fills in valid data and submits
      await page.goto('/signup')
      await page.getByLabel('Email Address').fill('newuser@example.com')
      await page.getByLabel('Password', { exact: true }).fill('SecurePass123!')
      await page.getByLabel('Confirm Password').fill('SecurePass123!')
      await page.getByRole('button', { name: /submit|sign up/i }).click()

      // THEN: the success toast appears
      await expect(page.getByText('Account created!')).toBeVisible()

      // THEN: user is navigated to the dashboard
      await expect(page).toHaveURL('/dashboard')

      // THEN: no error messages are visible
      await expect(page.locator('[role="alert"], [data-testid="error-summary"]')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-FORM-096: a field shorter than its minLength is refused in the page language, in French on a French page and in English on an English one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a bilingual client book whose edit form asks for a company name
      // of at least five characters, labelled « Company » and « Société »
      await startServerWithSchema(bilingualClientBookSchema)
      await executeQuery(["INSERT INTO clients (company) VALUES ('Maison Verlaine')"])

      // WHEN: an English reader shortens the company name to two letters and saves
      await page.goto('/clients/1/edit')
      const englishForm = page.locator('form#client-form')
      await englishForm.getByLabel('Company').fill('MV')
      await englishForm.locator('button[type="submit"]').click()

      // THEN (control): the refusal reads as it always has, in English
      await expect(englishForm.locator('[data-error="company"]')).toHaveText(
        'Company must be at least 5 characters'
      )

      // WHEN: a French reader does the same at the French address
      await page.goto('/fr/clients/1/edit')
      const frenchForm = page.locator('form#client-form')
      await frenchForm.getByLabel('Société').fill('MV')
      await frenchForm.locator('button[type="submit"]').click()

      // THEN: the refusal is in French, naming the field by its French label
      await expect(frenchForm.locator('[data-error="company"]')).toHaveText(
        'Le champ Société doit contenir au moins 5 caractères'
      )
      await expect(frenchForm).not.toContainText('must be at least')
    }
  )

  test(
    'APP-PAGES-FORM-VALIDATION-REGRESSION: user can complete full validation feedback workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: consolidated configuration from all @spec tests
      await startServerWithSchema(validationSchema)

      await test.step('APP-PAGES-FORM-024: inline errors shown on empty submit', async () => {
        await page.goto('/signup')
        await page.getByRole('button', { name: /submit|sign up/i }).click()

        // All required fields marked invalid
        await expect(page.getByLabel('Email Address')).toHaveAttribute('aria-invalid', 'true')
        await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute(
          'aria-invalid',
          'true'
        )
        await expect(page.getByLabel('Confirm Password')).toHaveAttribute('aria-invalid', 'true')

        // The email's message is shown and describes the field
        const email = page.getByLabel('Email Address')
        await expect(email).toHaveAccessibleDescription(/required/i)
        await expect(await describingMessage(email)).toBeVisible()
      })

      await test.step('APP-PAGES-FORM-025: summary error banner lists all errors', async () => {
        const errorSummary = page.locator('[role="alert"], [data-testid="error-summary"]')
        await expect(errorSummary).toBeVisible()
        const errorItems = errorSummary.locator('li, [data-error-item]')
        await expect(errorItems).toHaveCount(3)
      })

      await test.step('APP-PAGES-FORM-026: successful submit shows toast and navigates', async () => {
        // Fix the invalid fields. A distinct email is used here (vs the
        // APP-PAGES-FORM-026 @spec test) because `startServerWithSchema`
        // reuses the same database across server restarts — a shared email
        // would collide with the already-registered user and fail signup.
        await page.getByLabel('Email Address').fill('regression-user@example.com')
        await page.getByLabel('Password', { exact: true }).fill('SecurePass123!')
        await page.getByLabel('Confirm Password').fill('SecurePass123!')
        await page.getByRole('button', { name: /submit|sign up/i }).click()

        await expect(page.getByText('Account created!')).toBeVisible()
        await expect(page).toHaveURL('/dashboard')
      })

      await test.step('APP-PAGES-FORM-096: a field shorter than its minLength is refused in the page language', async () => {
        await startServerWithSchema(bilingualClientBookSchema, { freshDatabase: true })
        await executeQuery(["INSERT INTO clients (company) VALUES ('Maison Verlaine')"])
        await page.goto('/clients/1/edit')
        const englishForm = page.locator('form#client-form')
        await englishForm.getByLabel('Company').fill('MV')
        await englishForm.locator('button[type="submit"]').click()
        await expect(englishForm.locator('[data-error="company"]')).toHaveText(
          'Company must be at least 5 characters'
        )
        await page.goto('/fr/clients/1/edit')
        const frenchForm = page.locator('form#client-form')
        await frenchForm.getByLabel('Société').fill('MV')
        await frenchForm.locator('button[type="submit"]').click()
        await expect(frenchForm.locator('[data-error="company"]')).toHaveText(
          'Le champ Société doit contenir au moins 5 caractères'
        )
        await expect(frenchForm).not.toContainText('must be at least')
      })
    }
  )
})

/** A client book in English and French, its edit form asking for a company of five characters or more. */
const bilingualClientBookSchema = {
  name: 'client-book',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { 'clients.company': 'Company' },
      fr: { 'clients.company': 'Société' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      fields: [
        {
          id: 1,
          name: 'company',
          type: 'single-line-text' as const,
          label: '$t:clients.company',
          required: true,
        },
      ],
    },
  ],
  pages: [
    {
      name: 'edit-client',
      path: '/clients/:id/edit',
      meta: { title: 'Edit client', description: 'Correct a client' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'client-form' },
          dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
          action: { type: 'crud' as const, operation: 'update' as const, table: 'clients' },
          fields: [{ field: 'company', minLength: 5 }],
        },
      ],
    },
  ],
}
