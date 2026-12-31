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

/**
 * E2E specs for the `collapsible` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-COLLAPSIBLE
 * Reference: shadcn/ui Collapsible
 * Source: src/domain/models/app/pages/components/component-types/display/collapsible.ts
 *
 * One region hidden behind a single trigger. By default it is the browser's
 * own `<details>`/`<summary>` and loads no script; `hydrate: true` mounts the
 * animated form, whose trigger reports and controls its region through ARIA.
 * Two collapsibles never close each other, which is the line between this
 * type and an accordion, and a collapsible with nothing on its trigger is
 * refused at validation.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-collapsible-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The collapsible component type' },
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

const advancedSettings = {
  type: 'collapsible',
  triggerLabel: 'Show advanced settings',
  props: { 'data-testid': 'advanced' },
  children: [
    {
      type: 'text',
      element: 'p',
      content: 'Webhook retries, request timeout and the signing secret.',
    },
  ],
}

const releaseNotes = {
  type: 'collapsible',
  triggerLabel: 'Release notes for 0.38',
  hydrate: true,
  props: { 'data-testid': 'release-notes' },
  children: [{ type: 'text', element: 'p', content: 'Charts gain radar and radial layouts.' }],
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-COLLAPSIBLE: collapsible', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-001: should render a closed details element that opens from its summary',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Advanced settings behind a zero-script disclosure
      await startServerWithSchema(buildApp([advancedSettings]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const region = page.getByTestId('advanced')

      // THEN: The browser's own disclosure carries the trigger label, closed
      const summary = region.locator('details > summary')
      await expect(summary).toHaveText('Show advanced settings')
      await expect(page.getByText('Webhook retries, request timeout')).toBeHidden()

      // WHEN: The reader activates the summary
      await summary.click()

      // THEN: The region shows in place
      await expect(page.getByText('Webhook retries, request timeout')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-002: should render the region open on load when defaultOpen is true',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The advanced settings declared open by default
      await startServerWithSchema(buildApp([{ ...advancedSettings, defaultOpen: true }]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The region is visible before any interaction
      await expect(page.getByText('Webhook retries, request timeout')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-003: should render a hydrated trigger that reports and controls its region',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Release notes behind the hydrated, animated form
      await startServerWithSchema(buildApp([releaseNotes]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const trigger = page.getByRole('button', { name: 'Release notes for 0.38' })

      // THEN: The trigger reports the region closed and names the region it controls
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      const controlled = (await trigger.getAttribute('aria-controls')) ?? ''
      expect(controlled).not.toBe('')

      // WHEN: The reader presses the trigger
      await trigger.click()

      // THEN: It reports open, and the region it names shows the notes
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      await expect(page.locator(`[id="${controlled}"]`)).toContainText(
        'Charts gain radar and radial layouts.'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-004: should open two collapsibles independently of each other',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Two regions side by side
      await startServerWithSchema(buildApp([advancedSettings, releaseNotes]))
      await page.goto('/kit')

      // WHEN: The reader opens the first, then the second
      await page.getByTestId('advanced').locator('details > summary').click()
      await page.getByRole('button', { name: 'Release notes for 0.38' }).click()

      // THEN: Both are open: a collapsible has no siblings to close, which is
      // the line between it and an accordion
      await expect(page.getByText('Webhook retries, request timeout')).toBeVisible()
      await expect(page.getByText('Charts gain radar and radial layouts.')).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-005: should refuse a collapsible with no triggerLabel and name the key',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A disclosure with nothing written on its trigger
      const config = buildApp([
        {
          type: 'collapsible',
          children: [{ type: 'text', element: 'p', content: 'The signing secret rotates weekly.' }],
        },
      ])

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, naming the missing label
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('triggerLabel')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-REGRESSION: a reader opens the advanced settings and the release notes on one page, each on its own, with and without the hydrated form',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: a page with a zero-script, an open and a hydrated collapsible', async () => {
        await startServerWithSchema(
          buildApp([
            advancedSettings,
            releaseNotes,
            {
              type: 'collapsible',
              triggerLabel: 'Billing contacts',
              defaultOpen: true,
              children: [{ type: 'text', element: 'p', content: 'accounts@atelier-lumen.example' }],
            },
          ])
        )
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-001: a closed details opens from its summary', async () => {
        const summary = page.getByTestId('advanced').locator('details > summary')
        await expect(summary).toHaveText('Show advanced settings')
        await expect(page.getByText('Webhook retries, request timeout')).toBeHidden()
        await summary.click()
        await expect(page.getByText('Webhook retries, request timeout')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-002: defaultOpen renders the region open', async () => {
        await expect(page.getByText('accounts@atelier-lumen.example')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-003: a hydrated trigger reports and controls its region', async () => {
        const trigger = page.getByRole('button', { name: 'Release notes for 0.38' })
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await trigger.click()
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-004: opening one leaves the other open', async () => {
        await expect(page.getByText('Webhook retries, request timeout')).toBeVisible()
        await expect(page.getByText('Charts gain radar and radial layouts.')).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-005: no triggerLabel is refused', async () => {
        const result = await validateConfig(
          buildApp([
            {
              type: 'collapsible',
              children: [
                { type: 'text', element: 'p', content: 'The signing secret rotates weekly.' },
              ],
            },
          ])
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('triggerLabel')
      })
    }
  )
})
