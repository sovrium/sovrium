/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Label Component
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/label.ts
 *
 * Criteria 001–003 cover the `text` + `element: label` spelling of a label.
 * Criteria 004–006 cover the `label` component type (Reference:
 * shadcn/ui Label): a `for` that names a control of its own page, a refusal
 * when it names none, and a required mark that stays out of the control's
 * accessible name. The regression walks both: the workaround first, then a
 * sign-up page written with `label` components as its second story block.
 */

/** A one-page sign-up app whose components are written in the P5 vocabulary. */
const signUpApp = (components: readonly unknown[]) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'signup',
      path: '/signup',
      meta: { lang: 'en-US', title: 'Sign up', description: 'Create an account' },
      components,
    },
  ],
})

/** Validate a JSON config through the real CLI, cleaning the temp file up whatever happens. */
const validateConfig = async (config: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

const workEmailLabel = { type: 'label', text: 'Work email', for: 'signup-email', required: true }
const workEmailInput = {
  type: 'input',
  inputType: 'email',
  props: { id: 'signup-email', placeholder: 'you@company.example' },
}
const companyLabel = { type: 'label', text: 'Company name', for: 'signup-company' }
const companyInput = { type: 'input', props: { id: 'signup-company' } }

test.describe('US-PAGES-FORM-CONTROLS-008: Label Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-LABEL-001: type: label renders text associated with a form control via htmlFor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a label and an input it labels
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'text',
                element: 'label',
                props: { htmlFor: 'email-input' },
                content: 'Email address',
              },
              {
                type: 'input',
                props: { id: 'email-input', placeholder: 'you@example.com' },
                inputType: 'email',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the label text is visible
      await expect(page.getByText('Email address')).toBeVisible()
      // AND: clicking the label focuses the associated input
      await page.getByText('Email address').click()
      await expect(page.locator('#email-input')).toBeFocused()
    }
  )

  test(
    'APP-PAGES-LABEL-002: required: true shows a required indicator on the label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a required label
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'text',
                element: 'label',
                props: { htmlFor: 'name-input' },
                content: 'Full name',
                required: true,
              },
              {
                type: 'input',
                props: { id: 'name-input' },
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the rendered <label> element contains both the label text and
      // a required indicator (the asterisk lives inside the label, so we
      // bind directly to the <label> instead of the inner text node — that
      // way Playwright's strict mode resolves to a single element).
      const label = page.locator('label[for="name-input"]')
      await expect(label).toBeVisible()
      await expect(label).toContainText('Full name')
      await expect(label).toContainText('*')
    }
  )

  test(
    'APP-PAGES-LABEL-003: label renders as a <label> HTML element for accessibility',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a label component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'text',
                element: 'label',
                props: { htmlFor: 'phone-input' },
                content: 'Phone number',
              },
              {
                type: 'input',
                props: { id: 'phone-input' },
                inputType: 'tel',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the label is rendered as a <label> element with correct for attribute
      const labelEl = page.locator('label[for="phone-input"]')
      await expect(labelEl).toBeVisible()
      await expect(labelEl).toHaveText('Phone number')
    }
  )

  test(
    'APP-PAGES-LABEL-004: a label component whose for names a control id renders a label that focuses the control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A sign-up page naming its company field with a `label` component
      await startServerWithSchema(signUpApp([companyLabel, companyInput]))

      // WHEN: The visitor opens the page and clicks the label
      await page.goto('/signup')
      const label = page.locator('label[for="signup-company"]')
      await expect(label).toHaveText('Company name')
      await label.click()

      // THEN: The control it names takes the focus
      await expect(page.locator('#signup-company')).toBeFocused()
    }
  )

  test(
    'APP-PAGES-LABEL-005: a label whose for names no component of its own page is refused, naming the label and the id',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: A sign-up page whose label points at an id that only a SECOND
      // page carries — a `<label for>` cannot reach another document
      const config = {
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'signup',
            path: '/signup',
            meta: { lang: 'en-US', title: 'Sign up', description: 'Create an account' },
            components: [{ type: 'label', text: 'Billing email', for: 'billing-email' }],
          },
          {
            id: '2',
            name: 'billing',
            path: '/billing',
            meta: { lang: 'en-US', title: 'Billing', description: 'Billing details' },
            components: [{ type: 'input', inputType: 'email', props: { id: 'billing-email' } }],
          },
        ],
      }

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, naming the label and the id it could not find
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('Billing email')
      expect(result.stderr).toContain('billing-email')
    }
  )

  test(
    'APP-PAGES-LABEL-006: required on a label component draws the mark and keeps the control name to the label text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A required work-email label beside an optional company label
      await startServerWithSchema(
        signUpApp([workEmailLabel, workEmailInput, companyLabel, companyInput])
      )

      // WHEN: The visitor opens the page
      await page.goto('/signup')

      // THEN: The required label carries the mark and the optional one does not
      await expect(page.locator('label[for="signup-email"]')).toContainText('*')
      await expect(page.locator('label[for="signup-company"]')).not.toContainText('*')

      // AND: The control is announced by the words, not by the mark
      await expect(page.getByRole('textbox', { name: 'Work email', exact: true })).toHaveAttribute(
        'id',
        'signup-email'
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-LABEL-REGRESSION: label correctly associates with form controls',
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
                type: 'text',
                element: 'label',
                props: { htmlFor: 'username' },
                content: 'Username',
                required: true,
              },
              {
                type: 'input',
                props: { id: 'username', placeholder: 'Enter username' },
              },
            ],
          },
        ],
      })
      await page.goto('/form')

      const labelEl = page.locator('label[for="username"]')

      await test.step('APP-PAGES-LABEL-001: renders with htmlFor association', async () => {
        await expect(labelEl).toBeVisible()
        await labelEl.click()
        await expect(page.locator('#username')).toBeFocused()
      })

      await test.step('APP-PAGES-LABEL-002: required indicator is shown', async () => {
        // Bind directly to the <label> element so strict mode sees a single
        // node; the asterisk is rendered inside the label.
        await expect(labelEl).toContainText('Username')
        await expect(labelEl).toContainText('*')
      })

      await test.step('APP-PAGES-LABEL-003: renders as <label> element', async () => {
        await expect(labelEl).toBeVisible()
      })

      // ── Story 2: APP-PAGES-LABEL-REGRESSION-2 (-004, -005, -006)
      {
        await startServerWithSchema(
          signUpApp([workEmailLabel, workEmailInput, companyLabel, companyInput])
        )
        await page.goto('/signup')

        await test.step('APP-PAGES-LABEL-REGRESSION-2: an author names the controls of a sign-up form with label components, and a reader clicks each name to reach its control — APP-PAGES-LABEL-004: a label focuses the control it names', async () => {
          await page.locator('label[for="signup-company"]').click()
          await expect(page.locator('#signup-company')).toBeFocused()
        })

        await test.step('APP-PAGES-LABEL-006: the required mark, and a name without it', async () => {
          await expect(page.locator('label[for="signup-email"]')).toContainText('*')
          await expect(page.locator('label[for="signup-company"]')).not.toContainText('*')
          await expect(
            page.getByRole('textbox', { name: 'Work email', exact: true })
          ).toHaveAttribute('id', 'signup-email')
        })

        await test.step('APP-PAGES-LABEL-005: a label naming an id of another page is refused', async () => {
          const result = await validateConfig({
            name: 'test-app',
            pages: [
              {
                id: '1',
                name: 'signup',
                path: '/signup',
                meta: { lang: 'en-US', title: 'Sign up', description: 'Create an account' },
                components: [{ type: 'label', text: 'Billing email', for: 'billing-email' }],
              },
              {
                id: '2',
                name: 'billing',
                path: '/billing',
                meta: { lang: 'en-US', title: 'Billing', description: 'Billing details' },
                components: [{ type: 'input', inputType: 'email', props: { id: 'billing-email' } }],
              },
            ],
          })
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('Billing email')
          expect(result.stderr).toContain('billing-email')
        })
      }
    }
  )
})
