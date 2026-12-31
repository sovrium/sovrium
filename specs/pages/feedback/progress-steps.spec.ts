/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the step-rail progress variant
 *
 * User Story: US-PAGES-FEEDBACK-PROGRESS-STEPS
 * Source: src/domain/models/app/pages/components/shared-schemas.ts → ProgressVariantSchema
 * Decision: DEC-139 — a stepper is a third rendering of `progress`, not a type
 *
 * ─── WHY THIS IS A VARIANT AND NOT A `stepper` TYPE ────────────────────────
 *
 * `form.wizard` splits a form into steps and `wizard-form.tsx` draws the rail for it
 * (`WizardProgress`, an `<ol>` of step labels with `aria-current="step"`). This variant declares
 * that rail over content that is NOT a form — an onboarding sequence, a checkout, anything paged by
 * something other than `crud-form`.
 *
 * It is a rendering, and `progress` is the type that owns "how far through". Admitting a `stepper`
 * type would put two step rails in the catalogue with nothing to choose between them.
 *
 * ─── THE MARKUP MUST BE THE WIZARD'S, NOT A SECOND ONE ─────────────────────
 *
 * `-003` is the criterion that keeps this from becoming a duplication: whatever `WizardProgress`
 * emits, this must emit, so a fix to one reaches both and a screen reader hears one vocabulary.
 */

const STEPS = ['Account', 'Company', 'Billing', 'Review']

const stepsApp = (progress: Record<string, unknown>) => ({
  name: 'progress-steps-app',
  pages: [
    {
      id: '1',
      name: 'onboarding',
      path: '/onboarding',
      meta: { lang: 'en-US', title: 'Onboarding', description: 'Set up your account' },
      components: [
        {
          type: 'progress',
          props: { 'data-testid': 'rail' },
          progressVariant: 'steps',
          ...progress,
        },
      ],
    },
  ],
})

test.describe('US-PAGES-FEEDBACK-PROGRESS-STEPS: Step-Rail Progress', () => {
  test(
    'APP-PAGES-PROGRESSSTEPS-001: should draw one item per step, in order, named by its label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a four-step rail, on the second step
      await startServerWithSchema(stepsApp({ steps: STEPS, progressValue: 2 }))

      // WHEN: the page loads
      await page.goto('/onboarding')

      // THEN: the steps are a LIST, in the authored order. A row of divs looks
      // the same and tells a screen reader nothing about how many there are or
      // which one this is.
      const items = page.getByTestId('rail').getByRole('listitem')
      await expect(items).toHaveCount(4)
      await expect(items.nth(0)).toHaveText(/Account/)
      await expect(items.nth(3)).toHaveText(/Review/)
    }
  )

  test(
    'APP-PAGES-PROGRESSSTEPS-002: should mark the current step, and only the current step',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same rail, on step 2 of 4
      await startServerWithSchema(stepsApp({ steps: STEPS, progressValue: 2 }))

      // WHEN: the page loads
      await page.goto('/onboarding')

      // THEN: exactly one step is current, and it is the authored one. A rail
      // that marked every completed step as current would read as four
      // simultaneous positions.
      const current = page.getByTestId('rail').locator('[aria-current="step"]')
      await expect(current).toHaveCount(1)
      await expect(current).toHaveText(/Company/)
    }
  )

  test(
    'APP-PAGES-PROGRESSSTEPS-003: should emit the same rail markup the form wizard already draws',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the rail declared standalone
      await startServerWithSchema(stepsApp({ steps: STEPS, progressValue: 2 }))

      // WHEN: the page loads
      await page.goto('/onboarding')

      // THEN — THE ANTI-DUPLICATION CRITERION. `wizard-form.tsx` already emits
      // `<ol data-wizard-progress>` with `<li data-wizard-step-label>`, and
      // this variant exists precisely so there is not a second rail beside it.
      // Two rails would drift, and a screen reader would hear two vocabularies
      // for one idea.
      const rail = page.getByTestId('rail').locator('[data-wizard-progress]')
      await expect(
        rail,
        'the standalone rail draws its own markup instead of the wizard’s'
      ).toHaveCount(1)
      await expect(rail.locator('[data-wizard-step-label]')).toHaveCount(4)
    }
  )

  test(
    'APP-PAGES-PROGRESSSTEPS-REGRESSION: a reader sees where they are in a four-step sequence',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('Setup: a four-step rail on its second step', async () => {
        await startServerWithSchema(stepsApp({ steps: STEPS, progressValue: 2 }))
        await page.goto('/onboarding')
      })

      await test.step('APP-PAGES-PROGRESSSTEPS-001: every step is listed in order', async () => {
        await expect(page.getByTestId('rail').getByRole('listitem')).toHaveCount(4)
      })

      await test.step('APP-PAGES-PROGRESSSTEPS-002: exactly one step is current', async () => {
        const current = page.getByTestId('rail').locator('[aria-current="step"]')
        await expect(current).toHaveCount(1)
        await expect(current).toHaveText(/Company/)
      })

      await test.step('APP-PAGES-PROGRESSSTEPS-003: it is the wizard’s own rail markup', async () => {
        await expect(page.getByTestId('rail').locator('[data-wizard-progress]')).toHaveCount(1)
      })
    }
  )
})
