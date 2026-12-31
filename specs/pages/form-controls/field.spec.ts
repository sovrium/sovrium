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
 * E2E Tests for Field Component (composed label + control + description + error)
 *
 */

test.describe('US-PAGES-FORM-CONTROLS-009: Field Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-FIELD-001: type: field renders a composed form field with label and input control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a field component wrapping a text input
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'profile',
            path: '/profile',
            components: [
              {
                type: 'field',
                props: { id: 'name-field' },
                fieldLabel: 'Display name',
                fieldDescription: 'This name will be visible to other users.',
                children: [
                  {
                    type: 'input',
                    props: { id: 'name-input', placeholder: 'Enter your name' },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/profile')

      // THEN: the field label, input, and description are all visible
      await expect(page.getByText('Display name')).toBeVisible()
      await expect(page.getByPlaceholder('Enter your name')).toBeVisible()
      await expect(page.getByText('This name will be visible to other users.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FIELD-002: required: true shows required indicator on the field label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a required field
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'profile',
            path: '/profile',
            components: [
              {
                type: 'field',
                props: { id: 'email-field' },
                fieldLabel: 'Email',
                required: true,
                children: [
                  {
                    type: 'input',
                    props: { id: 'email-input' },
                    inputType: 'email',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/profile')

      // THEN: the field label includes a required asterisk indicator
      // Note: assert against the <label> directly (associated with the input via
      // `for="email-input"`); `getByLabel` returns the input, so we walk up to
      // the input's labelling element. Using `getByText` here would match both
      // the label and its wrapping `<div>` in strict mode.
      const fieldLabel = page.locator('label[for="email-input"]')
      await expect(fieldLabel).toBeVisible()
      await expect(fieldLabel).toContainText('*')
    }
  )

  test(
    'APP-PAGES-FIELD-003: fieldError displays an error message below the control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a field with an error message configured
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'profile',
            path: '/profile',
            components: [
              {
                type: 'field',
                props: { id: 'password-field' },
                fieldLabel: 'Password',
                fieldError: 'Password must be at least 8 characters.',
                children: [
                  {
                    type: 'input',
                    props: { id: 'password-input' },
                    inputType: 'password',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/profile')

      // THEN: the error message is displayed below the input with error styling
      const errorMessage = page.getByText('Password must be at least 8 characters.')
      await expect(errorMessage).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FIELD-004: field label click focuses the nested input control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a field with a label and nested input
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'profile',
            path: '/profile',
            components: [
              {
                type: 'field',
                props: { id: 'bio-field' },
                fieldLabel: 'Biography',
                children: [
                  {
                    type: 'textarea',
                    props: { id: 'bio-textarea', placeholder: 'Tell us about yourself' },
                    rows: 4,
                  },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/profile')

      // WHEN: user clicks the "Biography" label
      await page.getByText('Biography').click()

      // THEN: the textarea inside the field receives focus
      await expect(page.locator('#bio-textarea')).toBeFocused()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-FIELD-REGRESSION: composed field renders label, control, description, and error',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'profile',
            path: '/profile',
            components: [
              {
                type: 'field',
                props: { id: 'full-field' },
                fieldLabel: 'Username',
                fieldDescription: 'Choose a unique username.',
                fieldError: 'Username is already taken.',
                required: true,
                children: [
                  {
                    type: 'input',
                    props: { id: 'username-input', placeholder: 'Enter username' },
                  },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/profile')

      // Target the label via its `for` attribute. `getByText('Username')` would
      // also match the description ("Choose a unique username.") and the error
      // ("Username is already taken.") because Playwright's text match is a
      // case-insensitive substring search — failing strict mode.
      const fieldLabel = page.locator('label[for="username-input"]')

      await test.step('APP-PAGES-FIELD-001: renders label, control, and description', async () => {
        await expect(fieldLabel).toBeVisible()
        await expect(page.getByPlaceholder('Enter username')).toBeVisible()
        await expect(page.getByText('Choose a unique username.')).toBeVisible()
      })

      await test.step('APP-PAGES-FIELD-002: shows required indicator', async () => {
        await expect(fieldLabel).toContainText('*')
      })

      await test.step('APP-PAGES-FIELD-003: shows error message', async () => {
        await expect(page.getByText('Username is already taken.')).toBeVisible()
      })

      await test.step('APP-PAGES-FIELD-004: label click focuses nested input', async () => {
        await fieldLabel.click()
        await expect(page.locator('#username-input')).toBeFocused()
      })

      {
        // ── Story: APP-PAGES-FIELD-ANATOMY-REGRESSION (-005..-008)
        await page.setViewportSize({ width: 1280, height: 800 })
        await startServerWithSchema(
          profileApp([
            displayNameField('horizontal'),
            {
              type: 'field',
              props: { id: 'address-field' },
              legend: 'Shipping address',
              children: [{ type: 'input', props: { id: 'street', placeholder: 'Street' } }],
            },
            {
              type: 'field',
              props: { id: 'digest-field' },
              orientation: 'horizontal',
              fieldTitle: 'Weekly digest',
              children: [{ type: 'switch', props: { id: 'digest-switch', name: 'digest' } }],
            },
            {
              type: 'field',
              props: { id: 'password-field' },
              fieldLabel: 'New password',
              errors: ['Use at least 12 characters.'],
              children: [{ type: 'input', inputType: 'password', props: { id: 'password-input' } }],
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/profile')

        await test.step('APP-PAGES-FIELD-ANATOMY-REGRESSION: a member fills a profile form laid out with horizontal fields, a fieldset, a titled switch and an error list — APP-PAGES-FIELD-005: the horizontal label sits beside its control', async () => {
          expect(await labelBesideControl(page)).toBe(true)
        })

        await test.step('APP-PAGES-FIELD-007: the address is a fieldset named by its legend', async () => {
          await expect(page.getByRole('group', { name: 'Shipping address' })).toBeVisible()
        })

        await test.step('APP-PAGES-FIELD-008: the switch is named by its title', async () => {
          await expect(page.getByRole('switch', { name: 'Weekly digest' })).toBeVisible()
        })

        await test.step('APP-PAGES-FIELD-006: the error is listed and the control is invalid', async () => {
          await expect(page.getByRole('alert').getByRole('listitem')).toHaveText([
            'Use at least 12 characters.',
          ])
          await expect(page.locator('#password-input')).toHaveAttribute('aria-invalid', 'true')
        })
      }
    }
  )
})

// ── Orientation, errors, fieldsets and titles
//
// `orientation`, `errors`, `legend` and `fieldTitle` are keys of `field` (Reference: shadcn/ui
// Field, with FieldSet, FieldLegend, FieldGroup, FieldContent, FieldTitle and FieldError). Layout
// is read from measured boxes and relationships from ARIA, never from a class.

/** A profile page built from the given field components. */
const profileApp = (components: readonly unknown[]) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'profile',
      path: '/profile',
      meta: { lang: 'en-US', title: 'Profile', description: 'Your profile' },
      components,
    },
  ],
})

const displayNameField = (orientation?: string) => ({
  type: 'field',
  props: { id: 'name-field' },
  fieldLabel: 'Display name',
  fieldDescription: 'Shown to other members of the workspace.',
  ...(orientation ? { orientation } : {}),
  children: [{ type: 'input', props: { id: 'name-input', name: 'displayName' } }],
})

/** Whether the label sits to the LEFT of the control on one row. */
const labelBesideControl = async (page: Page): Promise<boolean> => {
  const label = await page.getByText('Display name', { exact: true }).boundingBox()
  const control = await page.locator('#name-input').boundingBox()
  if (!label || !control) throw new Error('the label or the control has no layout box')
  const sameRow = label.y < control.y + control.height && control.y < label.y + label.height
  return sameRow && label.x + label.width <= control.x
}

test.describe('US-PAGES-FORM-CONTROLS-009: field orientation, errors, fieldsets and titles', () => {
  test(
    'APP-PAGES-FIELD-005: orientation horizontal puts the label beside its control, vertical keeps it above, and responsive switches by the width available',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })

      // GIVEN: The display-name field laid out horizontally
      await startServerWithSchema(profileApp([displayNameField('horizontal')]))

      // WHEN: The profile page is rendered
      await page.goto('/profile')

      // THEN: Its label sits beside the control
      expect(await labelBesideControl(page)).toBe(true)

      // GIVEN: The same field with no orientation — the vertical default
      await startServerWithSchema(profileApp([displayNameField()]))
      await page.goto('/profile')

      // THEN: The label sits above the control
      expect(await labelBesideControl(page)).toBe(false)
      const label = await page.getByText('Display name', { exact: true }).boundingBox()
      const control = await page.locator('#name-input').boundingBox()
      expect(label && control).toBeTruthy()
      if (!label || !control) return
      expect(label.y + label.height).toBeLessThanOrEqual(control.y + 1)

      // GIVEN: The field declared responsive
      await startServerWithSchema(profileApp([displayNameField('responsive')]))

      // THEN: It is horizontal on a wide screen …
      await page.goto('/profile')
      expect(await labelBesideControl(page)).toBe(true)

      // … and vertical on a phone
      await page.setViewportSize({ width: 375, height: 812 })
      await page.goto('/profile')
      expect(await labelBesideControl(page)).toBe(false)
    }
  )

  test(
    'APP-PAGES-FIELD-006: errors draws each message as an item of one error list, and marks the control invalid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A password field carrying two errors at once
      await startServerWithSchema(
        profileApp([
          {
            type: 'field',
            props: { id: 'password-field' },
            fieldLabel: 'New password',
            errors: ['Use at least 12 characters.', 'Include a number or a symbol.'],
            children: [{ type: 'input', inputType: 'password', props: { id: 'password-input' } }],
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/profile')

      // THEN: The two messages are the items of one list, in order …
      const alert = page.getByRole('alert')
      await expect(alert.getByRole('listitem')).toHaveText([
        'Use at least 12 characters.',
        'Include a number or a symbol.',
      ])

      // … and the control is marked invalid
      await expect(page.locator('#password-input')).toHaveAttribute('aria-invalid', 'true')
    }
  )

  test(
    'APP-PAGES-FIELD-007: legend renders the field as a fieldset named by its legend, grouping the controls inside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A shipping address declared as one field with a legend
      await startServerWithSchema(
        profileApp([
          {
            type: 'field',
            props: { id: 'address-field' },
            legend: 'Shipping address',
            fieldDescription: 'Where we send your printed invoices.',
            children: [
              { type: 'input', props: { id: 'street', name: 'street', placeholder: 'Street' } },
              { type: 'input', props: { id: 'city', name: 'city', placeholder: 'City' } },
            ],
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/profile')

      // THEN: The field is a group named by its legend …
      const fieldset = page.getByRole('group', { name: 'Shipping address' })
      await expect(fieldset).toBeVisible()
      await expect(fieldset.locator('legend')).toHaveText('Shipping address')

      // … holding both controls
      await expect(fieldset.getByPlaceholder('Street')).toBeVisible()
      await expect(fieldset.getByPlaceholder('City')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FIELD-008: fieldTitle titles the content beside a choice control, above its description',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A horizontal field whose switch is titled and described
      await startServerWithSchema(
        profileApp([
          {
            type: 'field',
            props: { id: 'digest-field' },
            orientation: 'horizontal',
            fieldTitle: 'Weekly digest',
            fieldDescription: 'A summary of the week every Monday morning.',
            children: [{ type: 'switch', props: { id: 'digest-switch', name: 'digest' } }],
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/profile')
      const title = await page.getByText('Weekly digest', { exact: true }).boundingBox()
      const description = await page
        .getByText('A summary of the week every Monday morning.')
        .boundingBox()

      // THEN: The title is drawn above the description …
      expect(title && description).toBeTruthy()
      if (!title || !description) return
      expect(title.y + title.height).toBeLessThanOrEqual(description.y + 1)

      // … and the switch is named by it
      await expect(page.getByRole('switch', { name: 'Weekly digest' })).toBeVisible()
    }
  )
})
