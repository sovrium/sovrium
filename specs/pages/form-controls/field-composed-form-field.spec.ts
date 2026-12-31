/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/** A field's error message: shadcn/ui's destructive role. */
const DESTRUCTIVE = ['--color-destructive'] as const

/**
 * E2E Tests for Field (Composed Form Field) Component
 *
 * Source: docs/user-stories/as-developer/pages/form-controls.md
 * User Story: US-PAGES-FORM-CONTROLS-009
 */

test.describe('US-PAGES-FORM-CONTROLS-FIELD-COMPOSED-FORM-FIELD: Field (Composed Form Field)', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-FORMCTRL-047: type: field renders label + control + description + error as a composed unit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a composed field component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'registration',
            path: '/register',
            components: [
              {
                type: 'field',
                fieldLabel: 'Full Name',
                fieldDescription: 'Enter your first and last name',
                required: true,
                children: [
                  {
                    type: 'input',
                    props: { id: 'full-name', placeholder: 'Jane Doe' },
                    inputType: 'text',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/register')

      // THEN: the field renders a label, input, and description as a composed unit
      await expect(page.getByLabel('Full Name')).toBeVisible()
      await expect(page.getByText('Enter your first and last name')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FORMCTRL-048: fieldLabel renders a label element associated with the child control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a field component with fieldLabel
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'field',
                fieldLabel: 'Email Address',
                children: [
                  {
                    type: 'input',
                    props: { id: 'email-input', placeholder: 'you@example.com' },
                    inputType: 'email',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the label is rendered and associated with the input
      const label = page.getByText('Email Address')
      await expect(label).toBeVisible()

      // AND: clicking the label focuses the input
      await label.click()
      await expect(page.locator('#email-input')).toBeFocused()
    }
  )

  test(
    'APP-PAGES-FORMCTRL-049: fieldDescription renders help text below the control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a field that has a description
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'field',
                fieldLabel: 'Bio',
                fieldDescription: 'Tell us a little about yourself',
                children: [
                  {
                    type: 'textarea',
                    props: { id: 'bio-input', placeholder: 'Write something...' },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the description text is visible below the control
      await expect(page.getByText('Tell us a little about yourself')).toBeVisible()

      // AND: the description appears after the input (lower Y position)
      const inputBox = await page.locator('#bio-input').boundingBox()
      const descBox = await page.getByText('Tell us a little about yourself').boundingBox()
      expect(descBox).not.toBeNull()
      expect(inputBox).not.toBeNull()
      expect(descBox!.y).toBeGreaterThan(inputBox!.y)
    }
  )

  test(
    'APP-PAGES-FORMCTRL-050: fieldError renders an error message in destructive color below the control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a field that has an error message
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'field',
                fieldLabel: 'Username',
                fieldError: 'Username is already taken',
                children: [
                  {
                    type: 'input',
                    props: { id: 'username-input', placeholder: 'Choose a username' },
                    inputType: 'text',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the error message is announced as an alert
      const errorMsg = page.getByRole('alert').filter({ hasText: 'Username is already taken' })
      await expect(errorMsg).toBeVisible()

      // AND: it is shadcn/ui's FieldError, painted in the destructive role
      await expect(errorMsg).toHaveAttribute('data-slot', 'field-error')
      await expectTokenBound(errorMsg, 'color', DESTRUCTIVE)

      // AND: the field it belongs to is marked invalid, so the whole Field
      // (label and control) can carry the error state, not the message alone
      await expect(
        page.locator('[data-slot="field"][data-invalid="true"]').filter({ has: errorMsg })
      ).toHaveCount(1)

      // AND: the message sits below the control it describes
      const inputBox = await page.locator('#username-input').boundingBox()
      const errorBox = await errorMsg.boundingBox()
      expect(inputBox === null || errorBox === null ? -1 : errorBox.y).toBeGreaterThan(
        inputBox?.y ?? 0
      )
    }
  )

  test(
    'APP-PAGES-FORMCTRL-051: required: true shows a required indicator (asterisk) on the label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a required field
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'field',
                fieldLabel: 'Password',
                required: true,
                children: [
                  {
                    type: 'input',
                    props: { id: 'password-input', placeholder: 'Enter password' },
                    inputType: 'password',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the label displays a required indicator (asterisk)
      const labelArea = page.locator('label', { hasText: 'Password' })
      await expect(labelArea).toBeVisible()
      const labelText = await labelArea.textContent()
      expect(labelText).toContain('*')
    }
  )

  test(
    'APP-PAGES-FORMCTRL-052: child component inside children receives the composed field context',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a composed field containing an input child
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'field',
                fieldLabel: 'Company Name',
                fieldDescription: 'Your organization name',
                required: true,
                children: [
                  {
                    type: 'input',
                    props: { id: 'company-input', placeholder: 'Acme Corp' },
                    inputType: 'text',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the input is accessible by the field label
      const input = page.getByLabel('Company Name')
      await expect(input).toBeVisible()

      // AND: the input is functional within the field context
      await input.fill('Sovrium Inc.')
      await expect(input).toHaveValue('Sovrium Inc.')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-FORMCTRL-FIELD-REGRESSION: user can interact with a composed form field',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'field',
                fieldLabel: 'Full Name',
                fieldDescription: 'Enter your first and last name',
                required: true,
                children: [
                  {
                    type: 'input',
                    props: { id: 'full-name', placeholder: 'Jane Doe' },
                    inputType: 'text',
                  },
                ],
              },
              {
                type: 'field',
                fieldLabel: 'Username',
                fieldError: 'Username is already taken',
                children: [
                  {
                    type: 'input',
                    props: { id: 'username', placeholder: 'Choose a username' },
                    inputType: 'text',
                  },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/form')

      await test.step('APP-PAGES-FORMCTRL-047: renders composed field unit', async () => {
        await expect(page.getByLabel('Full Name')).toBeVisible()
        await expect(page.getByText('Enter your first and last name')).toBeVisible()
      })

      await test.step('APP-PAGES-FORMCTRL-048: label focuses child control', async () => {
        await page.getByText('Full Name').click()
        await expect(page.locator('#full-name')).toBeFocused()
      })

      await test.step('APP-PAGES-FORMCTRL-050: error message is visible', async () => {
        const errorMsg = page.getByRole('alert').filter({ hasText: 'Username is already taken' })
        await expect(errorMsg).toBeVisible()
        await expect(errorMsg).toHaveAttribute('data-slot', 'field-error')
        await expectTokenBound(errorMsg, 'color', DESTRUCTIVE)
      })

      await test.step('APP-PAGES-FORMCTRL-051: required shows asterisk', async () => {
        const labelText = await page.locator('label', { hasText: 'Full Name' }).textContent()
        expect(labelText).toContain('*')
      })

      await test.step('APP-PAGES-FORMCTRL-052: child receives field context', async () => {
        await page.getByLabel('Full Name').fill('Alice Johnson')
        await expect(page.getByLabel('Full Name')).toHaveValue('Alice Johnson')
      })

      await test.step('APP-PAGES-FORMCTRL-049: fieldDescription renders the help text BELOW the control, not merely somewhere on the page', async () => {
        // The fixture's first field already declares a `fieldDescription`, so
        // the open question is placement: help text rendered above the input
        // reads as a second label. Position is what separates the two.
        const inputBox = await page.locator('#full-name').boundingBox()
        const descBox = await page.getByText('Enter your first and last name').boundingBox()
        expect(inputBox).not.toBeNull()
        expect(descBox).not.toBeNull()
        expect(descBox!.y).toBeGreaterThan(inputBox!.y)
      })
    }
  )
})
