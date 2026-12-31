/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectBoxShadowDrawn,
  expectTokenBound,
  expectTokenNotBound,
} from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const PRIMARY = ['--color-primary', '--primary'] as const
const PRIMARY_FOREGROUND = ['--color-primary-foreground', '--primary-foreground'] as const
const BORDER = ['--color-border', '--border'] as const

/** The rail's steps and their indicators, read through shadcn's part names. */
const railParts = (page: Page) => {
  const items = page
    .getByRole('list', { name: 'Create a project' })
    .locator('[data-slot="stepper-item"]')
  return {
    items,
    indicator: (index: number) => items.nth(index).locator('[data-slot="stepper-indicator"]'),
  }
}

/**
 * E2E specs for the `stepper` component
 *
 * User Story: US-PAGES-DISPLAY-STEPPER
 * Source: src/domain/models/app/pages/components/component-types/display/stepper.ts
 *
 * A project-creation wizard: details (a required name), team (optional), and a
 * review step. `steps[i]` is shown with `children[i]`. The rail is read as an
 * ordered list with `aria-current="step"`, and the step is read back from the
 * address, because both are what the stepper promises a reader beyond looks.
 */

const wizardApp = (stepper: Record<string, unknown> = {}) => ({
  name: 'project-wizard',
  pages: [
    {
      name: 'new-project',
      path: '/projects/new',
      meta: { lang: 'en-GB', title: 'New project', description: 'Create a project' },
      components: [
        {
          type: 'stepper',
          props: { 'aria-label': 'Create a project' },
          steps: [
            { id: 'details', label: 'Project details' },
            { id: 'team', label: 'Team', description: 'Who works on it', optional: true },
            { id: 'review', label: 'Review' },
          ],
          finishLabel: 'Create project',
          onFinish: { type: 'navigate', path: '/projects' },
          ...stepper,
          children: [
            {
              type: 'input',
              inputType: 'text',
              props: { label: 'Project name', name: 'name', required: true },
            },
            { type: 'input', inputType: 'email', props: { label: 'Lead email', name: 'lead' } },
            { type: 'text', element: 'p', content: 'Check the details, then create the project.' },
          ],
        },
      ],
    },
    {
      name: 'projects',
      path: '/projects',
      meta: { lang: 'en-GB', title: 'Projects', description: 'All projects' },
      components: [{ type: 'text', element: 'h1', content: 'Projects' }],
    },
  ],
})

test.describe('US-PAGES-DISPLAY-STEPPER: Stepper', () => {
  test(
    'APP-PAGES-STEPPER-001: should draw the steps as an ordered rail with the first step current and its body shown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a three-step wizard
      await startServerWithSchema(wizardApp())

      // WHEN: the page loads
      await page.goto('/projects/new')

      // THEN: the rail lists the three steps in order, the first marked current
      const rail = page.getByRole('list', { name: 'Create a project' })
      await expect(rail.getByRole('listitem')).toHaveText([/Project details/, /Team/, /Review/])
      await expect(rail.getByRole('listitem').first()).toHaveAttribute('aria-current', 'step')

      // AND: only the first body is shown, and focus sits on its heading
      await expect(page.getByLabel('Project name')).toBeVisible()
      await expect(page.getByLabel('Lead email')).toBeHidden()
      await expect(page.getByRole('heading', { name: 'Project details' })).toBeFocused()
    }
  )

  test(
    'APP-PAGES-STEPPER-002: should keep the reader on a step whose body is invalid and move on once it is valid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the wizard on its first step, the required name empty
      await startServerWithSchema(wizardApp())
      await page.goto('/projects/new')

      // WHEN: the reader presses Continue
      await page.getByRole('button', { name: 'Continue' }).click()

      // THEN: the step does not change and the name is marked invalid
      await expect(page.getByLabel('Project name')).toHaveAttribute('aria-invalid', 'true')
      await expect(page.getByLabel('Lead email')).toBeHidden()

      // WHEN: the name is filled and Continue pressed again
      await page.getByLabel('Project name').fill('Spring rebrand')
      await page.getByRole('button', { name: 'Continue' }).click()

      // THEN: the team step is current
      await expect(page.getByLabel('Lead email')).toBeVisible()
      await expect(page.getByRole('listitem').nth(1)).toHaveAttribute('aria-current', 'step')
    }
  )

  test(
    'APP-PAGES-STEPPER-003: should offer Skip on an optional step and keep the current step in the address across a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the wizard opened on its team step from the address
      await startServerWithSchema(wizardApp())
      await page.goto('/projects/new?step=team')
      await expect(page.getByLabel('Lead email')).toBeVisible()

      // WHEN: the reader skips the optional team step
      await page.getByRole('button', { name: 'Skip' }).click()

      // THEN: the review step is current and the address says so
      await expect(page).toHaveURL(/[?&]step=review(&|$)/)
      await page.reload()
      await expect(page.getByText('Check the details, then create the project.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-STEPPER-004: should label the last button with the finish label and run the finish action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the wizard on its review step
      await startServerWithSchema(wizardApp())
      await page.goto('/projects/new?step=review')

      // WHEN: the reader presses the last button
      await page.getByRole('button', { name: 'Create project' }).click()

      // THEN: the finish action navigates to the projects page
      await expect(page).toHaveURL(/\/projects$/)
      await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-STEPPER-005: should fill a done step and the current step in the primary colour, a check in the done one and the number in the current one, with no ring, and leave a step to come plain',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the wizard opened on its team step, so details is done and review to come
      await startServerWithSchema(wizardApp())
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/projects/new?step=team')
      const rail = page.getByRole('list', { name: 'Create a project' })
      await expect(rail.getByRole('listitem').nth(1)).toHaveAttribute('aria-current', 'step')

      // WHEN: the three rail entries are read by the state they expose
      const items = rail.getByRole('listitem')
      const marker = (index: number) => items.nth(index).locator('[data-stepper-number]')

      // THEN: each entry names its own state — done, current, to come — and the
      // current one is also announced to assistive technology
      await expect(items.nth(0)).toHaveAttribute('data-state', 'done')
      await expect(items.nth(1)).toHaveAttribute('data-state', 'current')
      await expect(items.nth(2)).toHaveAttribute('data-state', 'todo')
      await expect(items.nth(0)).not.toHaveAttribute('aria-current', 'step')
      await expect(items.nth(2)).not.toHaveAttribute('aria-current', 'step')

      // AND: the done step and the current step are both filled in the primary
      // colour, written in the primary foreground
      for (const index of [0, 1]) {
        await expectTokenBound(marker(index), 'background-color', PRIMARY)
        await expectTokenBound(marker(index), 'color', PRIMARY_FOREGROUND)
      }

      // AND: the done step shows a check where its number was, and the current
      // step shows its number — the two filled discs still read apart
      await expect(marker(0).locator('svg')).toHaveCount(1)
      await expect(marker(0)).not.toHaveText('1')
      await expect(marker(1)).toHaveText('2')

      // AND: neither filled disc is ringed — the 2 px ring around the current
      // step is gone, and so is any ring around the done one
      await expectBoxShadowDrawn(marker(0), false)
      await expectBoxShadowDrawn(marker(1), false)

      // AND: the step to come is plain — not filled in the primary colour, its
      // number still written
      await expectTokenNotBound(marker(2), 'background-color', PRIMARY)
      await expect(marker(2)).toHaveText('3')
    }
  )

  test(
    'APP-PAGES-STEPPER-006: should name the stepper parts as the shadcn/ui anatomy does, keeping the list, the current step and the buttons',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the three-step wizard, opened on its team step at desktop width
      await startServerWithSchema(wizardApp())
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/projects/new?step=team')
      const rail = page.getByRole('list', { name: 'Create a project' })
      await expect(rail.getByRole('listitem').nth(1)).toHaveAttribute('aria-current', 'step')

      // WHEN: the stepper is read through shadcn's part names
      const stepper = page.locator('[data-slot="stepper"]')

      // THEN: the root names itself and keeps the stepper and orientation it had
      await expect(stepper).toHaveCount(1)
      await expect(stepper).toHaveAttribute('data-stepper', /.+/)
      await expect(stepper).toHaveAttribute('data-orientation', 'horizontal')

      // AND: the rail is the stepper list, still the ordered list named by the
      // stepper's label
      await expect(rail).toHaveAttribute('data-slot', 'stepper-list')

      // AND: each of the three steps is a stepper item carrying its state, and
      // the current one is still the one announced
      const { items, indicator } = railParts(page)
      await expect(items).toHaveCount(3)
      await expect(items.nth(0)).toHaveAttribute('data-state', 'done')
      await expect(items.nth(1)).toHaveAttribute('data-state', 'current')
      await expect(items.nth(1)).toHaveAttribute('aria-current', 'step')
      await expect(items.nth(2)).toHaveAttribute('data-state', 'todo')

      // AND: each step carries its indicator (still the step's number disc) and
      // its title; the team step carries its one-line ask as the description
      for (const index of [0, 1, 2]) {
        await expect(indicator(index)).toHaveAttribute('data-stepper-number', '')
      }
      await expect(items.locator('[data-slot="stepper-title"]')).toHaveText([
        'Project details',
        'Team',
        'Review',
      ])
      await expect(items.nth(1).locator('[data-slot="stepper-description"]')).toHaveText(
        'Who works on it'
      )

      // AND: a separator is drawn between one step and the next — one fewer
      // than the steps
      await expect(rail.locator('[data-slot="stepper-separator"]')).toHaveCount(2)

      // AND: each step's body is the stepper content, only the current one shown
      const contents = page.locator('[data-slot="stepper-content"]')
      await expect(contents).toHaveCount(3)
      await expect(contents.nth(1)).toHaveAttribute('data-stepper-panel', 'team')
      await expect(contents.nth(1)).toBeVisible()
      await expect(contents.nth(0)).toBeHidden()

      // AND: the buttons sit in the stepper actions, keeping their names
      const actions = page.locator('[data-slot="stepper-actions"]')
      await expect(actions).toHaveAttribute('data-stepper-footer', '')
      await expect(actions.getByRole('button', { name: 'Back' })).toBeVisible()
      await expect(actions.getByRole('button', { name: 'Continue' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-STEPPER-007: should paint the separator after a passed step primary and the one ahead in the border colour, and draw Back outline and Continue default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the wizard on its team step — details is passed, review ahead
      await startServerWithSchema(wizardApp())
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/projects/new?step=team')
      const rail = page.getByRole('list', { name: 'Create a project' })
      await expect(rail.getByRole('listitem').nth(1)).toHaveAttribute('aria-current', 'step')

      // WHEN: the two separators are read in rail order
      const separators = rail.locator('[data-slot="stepper-separator"]')
      await expect(separators).toHaveCount(2)

      // THEN: the separator after the passed details step is painted in the
      // primary colour, and the one between team and review in the border colour
      await expectTokenBound(separators.nth(0), 'background-color', PRIMARY)
      await expectTokenBound(separators.nth(1), 'background-color', BORDER)
      await expectTokenNotBound(separators.nth(1), 'background-color', PRIMARY)

      // AND: Back is an outline button and Continue the default button
      const back = page.getByRole('button', { name: 'Back' })
      const next = page.getByRole('button', { name: 'Continue' })
      await expect(back).toHaveAttribute('data-slot', 'button')
      await expect(back).toHaveAttribute('data-variant', 'outline')
      await expect(next).toHaveAttribute('data-slot', 'button')
      await expect(next).toHaveAttribute('data-variant', 'default')

      // AND: Continue is filled in the primary colour; Back is not
      await expectTokenBound(next, 'background-color', PRIMARY)
      await expectTokenNotBound(back, 'background-color', PRIMARY)

      // WHEN: the reader moves on to the review step
      await page.getByRole('button', { name: 'Continue' }).click()
      await expect(rail.getByRole('listitem').nth(2)).toHaveAttribute('aria-current', 'step')

      // THEN: both separators are now behind the reader, both primary
      await expectTokenBound(separators.nth(1), 'background-color', PRIMARY)
    }
  )

  test(
    'APP-PAGES-STEPPER-REGRESSION: a reader walks a wizard step by step, skips the optional step and finishes',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('APP-PAGES-STEPPER-001: the rail and the first body', async () => {
        await startServerWithSchema(wizardApp())
        await page.goto('/projects/new')
        await expect(page.getByRole('listitem').first()).toHaveAttribute('aria-current', 'step')
      })

      await test.step('APP-PAGES-STEPPER-002: an invalid step holds the reader', async () => {
        await page.getByRole('button', { name: 'Continue' }).click()
        await expect(page.getByLabel('Lead email')).toBeHidden()
        await page.getByLabel('Project name').fill('Spring rebrand')
        await page.getByRole('button', { name: 'Continue' }).click()
        await expect(page.getByLabel('Lead email')).toBeVisible()
      })

      await test.step('APP-PAGES-STEPPER-005: done and current are filled primary, done shows a check, to come is plain', async () => {
        const { items, indicator } = railParts(page)
        await expect(items.nth(0)).toHaveAttribute('data-state', 'done')
        await expect(items.nth(1)).toHaveAttribute('data-state', 'current')
        await expectTokenBound(indicator(0), 'background-color', PRIMARY)
        await expectTokenBound(indicator(1), 'background-color', PRIMARY)
        await expect(indicator(0).locator('svg')).toHaveCount(1)
        await expectBoxShadowDrawn(indicator(1), false)
        await expectTokenNotBound(indicator(2), 'background-color', PRIMARY)
      })

      await test.step('APP-PAGES-STEPPER-REGRESSION-2: a reader tells a done, the current and a step to come apart by sight', async () => {
        const { items, indicator } = railParts(page)
        await expect(items.nth(1)).toHaveAttribute('aria-current', 'step')
        await expect(indicator(1)).toHaveText('2')
        await expect(indicator(2)).toHaveText('3')
      })

      await test.step('APP-PAGES-STEPPER-006: the parts carry the shadcn/ui names', async () => {
        await expect(page.locator('[data-slot="stepper"]')).toHaveCount(1)
        await expect(page.getByRole('list', { name: 'Create a project' })).toHaveAttribute(
          'data-slot',
          'stepper-list'
        )
        await expect(page.locator('[data-slot="stepper-item"]')).toHaveCount(3)
        await expect(page.locator('[data-slot="stepper-content"]')).toHaveCount(3)
        await expect(page.locator('[data-slot="stepper-actions"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-STEPPER-007: the passed separator is primary, Back outline, Continue default', async () => {
        const separators = page.locator('[data-slot="stepper-separator"]')
        await expectTokenBound(separators.nth(0), 'background-color', PRIMARY)
        await expectTokenNotBound(separators.nth(1), 'background-color', PRIMARY)
        await expect(page.getByRole('button', { name: 'Back' })).toHaveAttribute(
          'data-variant',
          'outline'
        )
        await expect(page.getByRole('button', { name: 'Continue' })).toHaveAttribute(
          'data-variant',
          'default'
        )
      })

      await test.step('APP-PAGES-STEPPER-003: an optional step can be skipped', async () => {
        await page.getByRole('button', { name: 'Skip' }).click()
        await expect(page).toHaveURL(/[?&]step=review(&|$)/)
      })

      await test.step('APP-PAGES-STEPPER-004: the finish button runs the action', async () => {
        await page.getByRole('button', { name: 'Create project' }).click()
        await expect(page).toHaveURL(/\/projects$/)
      })
    }
  )
})
