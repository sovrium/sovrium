/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for accordion toggle
 *
 * NOTE: Accordion children are containers carrying `props.id` and
 * structured `content: { title, body }` — this is how `buildAccordionItems`
 * in island-form-components.tsx derives the accordion items. The accordion is the only island that
 * derives its items from children: a `tabs` strip is `tabs.panels[]` data on the parent.
 */

test.describe('US-PAGES-LAYOUT-CONTENT-BLOCKS-004: accordion toggle', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-014: type: accordion renders collapsible sections with title/body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an accordion component containing FAQ items
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'faq',
            path: '/faq',
            components: [
              {
                type: 'accordion',
                accordionType: 'single',
                children: [
                  {
                    type: 'container',
                    props: { id: 'q-1' },
                    content: {
                      title: 'What is Sovrium?',
                      body: 'Sovrium is a self-hosted, configuration-driven application platform.',
                    },
                  },
                  {
                    type: 'container',
                    props: { id: 'q-2' },
                    content: {
                      title: 'How do I get started?',
                      body: 'Install Bun, create an app.yaml file, and run sovrium start.',
                    },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the FAQ page (after island hydration)
      await page.goto('/faq')

      // THEN: accordion section triggers are visible
      const firstTrigger = page.getByRole('button', { name: 'What is Sovrium?' })
      const secondTrigger = page.getByRole('button', { name: 'How do I get started?' })
      await expect(firstTrigger).toBeVisible()
      await expect(secondTrigger).toBeVisible()

      // WHEN: user clicks the first section trigger
      await firstTrigger.click()

      // THEN: the first section body becomes visible
      await expect(
        page.getByText('Sovrium is a self-hosted, configuration-driven application platform.')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-015: defaultOpen renders the listed section expanded on page load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an accordion whose first item is in defaultOpen
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'faq',
            path: '/faq',
            components: [
              {
                type: 'accordion',
                accordionType: 'single',
                defaultOpen: ['intro'],
                children: [
                  {
                    type: 'container',
                    props: { id: 'intro' },
                    content: {
                      title: 'What is Sovrium?',
                      body: 'A self-hosted platform that replaces multiple SaaS tools.',
                    },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page (no interaction needed)
      await page.goto('/faq')

      // THEN: the default-open section content is immediately visible
      await expect(
        page.getByText('A self-hosted platform that replaces multiple SaaS tools.')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-016: accordionType: single collapses other sections when one is opened',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an accordion with accordionType: single and multiple sections
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'faq',
            path: '/faq',
            components: [
              {
                type: 'accordion',
                accordionType: 'single',
                defaultOpen: ['q1'],
                children: [
                  {
                    type: 'container',
                    props: { id: 'q1' },
                    content: { title: 'Question One', body: 'Answer one content.' },
                  },
                  {
                    type: 'container',
                    props: { id: 'q2' },
                    content: { title: 'Question Two', body: 'Answer two content.' },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user opens the first section then clicks the second
      await page.goto('/faq')
      await expect(page.getByText('Answer one content.')).toBeVisible()
      await page.getByRole('button', { name: 'Question Two' }).click()

      // THEN: the second section opens and the first collapses
      await expect(page.getByText('Answer two content.')).toBeVisible()
      await expect(page.getByText('Answer one content.')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-CONTENT-017: accordionType: multiple allows multiple sections open simultaneously',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an accordion with accordionType: multiple
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'faq',
            path: '/faq',
            components: [
              {
                type: 'accordion',
                accordionType: 'multiple',
                children: [
                  {
                    type: 'container',
                    props: { id: 'start' },
                    content: {
                      title: 'Getting Started',
                      body: 'Install Bun and create a config.',
                    },
                  },
                  {
                    type: 'container',
                    props: { id: 'config' },
                    content: { title: 'Configuration', body: 'Define tables and pages in YAML.' },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user opens both sections
      await page.goto('/faq')
      await page.getByRole('button', { name: 'Getting Started' }).click()
      await page.getByRole('button', { name: 'Configuration' }).click()

      // THEN: both sections remain open simultaneously
      await expect(page.getByText('Install Bun and create a config.')).toBeVisible()
      await expect(page.getByText('Define tables and pages in YAML.')).toBeVisible()
    }
  )

  test(
    "APP-PAGES-CONTENT-049: an open section's chevron is rotated and a closed one's is not",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an accordion whose first section is open and whose second is not,
      // so both states are on screen at once and one is the other's control.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'faq',
            path: '/faq',
            components: [
              {
                type: 'accordion',
                accordionType: 'single',
                defaultOpen: ['intro'],
                children: [
                  {
                    type: 'container',
                    props: { id: 'intro' },
                    content: { title: 'What is Sovrium?', body: 'A self-hosted platform.' },
                  },
                  {
                    type: 'container',
                    props: { id: 'run' },
                    content: { title: 'Where does it run?', body: 'Anywhere Bun runs.' },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: the page renders, presenting both states side by side
      await page.goto('/faq')

      const openTrigger = page.getByRole('button', { name: 'What is Sovrium?' })
      const closedTrigger = page.getByRole('button', { name: 'Where does it run?' })

      // CONTROL: the two triggers really are in different states. Without this,
      // a later "their chevrons differ" could be compared across two sections
      // that were both closed, and would be meaningless.
      await expect(openTrigger).toHaveAttribute('aria-expanded', 'true')
      await expect(closedTrigger).toHaveAttribute('aria-expanded', 'false')

      // The rendered rotation, read as the standalone `rotate` property rather
      // than as `transform`. Tailwind v4 emits `rotate: 90deg` / `rotate: 180deg`
      // as their own declaration, so `transform` reads `none` in BOTH states — asserting a
      // transform matrix here would fail a working implementation.
      const chevronRotation = async (trigger: typeof openTrigger): Promise<string> => {
        const chevron = trigger.locator('svg')
        await expect(chevron).toBeAttached()
        return chevron.evaluate((el) => getComputedStyle(el).rotate)
      }

      const openRotation = await chevronRotation(openTrigger)
      const closedRotation = await chevronRotation(closedTrigger)

      // THEN: the chevron carries the state rather than decorating it. The closed
      // one is unrotated; the open one is turned, so an operator can read a
      // section's state off the marker without reading its body.
      expect(closedRotation === 'none' || closedRotation === '0deg').toBe(true)
      expect(openRotation).not.toBe(closedRotation)
      expect(openRotation === 'none' || openRotation === '0deg').toBe(false)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-ACCORDION-REGRESSION: user can interact with accordion sections',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a multi-section accordion
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'faq',
            path: '/faq',
            components: [
              {
                type: 'accordion',
                accordionType: 'single',
                defaultOpen: ['what'],
                children: [
                  {
                    type: 'container',
                    props: { id: 'what' },
                    content: {
                      title: 'What is Sovrium?',
                      body: 'A configuration-driven platform.',
                    },
                  },
                  {
                    type: 'container',
                    props: { id: 'how' },
                    content: { title: 'How do I start?', body: 'Run sovrium start app.yaml.' },
                  },
                ],
              },
            ],
          },
        ],
      })

      await page.goto('/faq')

      await test.step('APP-PAGES-CONTENT-014: accordion renders collapsible sections', async () => {
        await expect(page.getByRole('button', { name: 'What is Sovrium?' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'How do I start?' })).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-015: defaultOpen section is expanded', async () => {
        await expect(page.getByText('A configuration-driven platform.')).toBeVisible()
      })

      await test.step("APP-PAGES-CONTENT-049: an open section's chevron is rotated and a closed one's is not", async () => {
        const openTrigger = page.getByRole('button', { name: 'What is Sovrium?' })
        const closedTrigger = page.getByRole('button', { name: 'How do I start?' })

        // CONTROL: the two triggers really are in different states — otherwise
        // "their chevrons differ" could compare two closed sections.
        await expect(openTrigger).toHaveAttribute('aria-expanded', 'true')
        await expect(closedTrigger).toHaveAttribute('aria-expanded', 'false')

        // Read as the standalone `rotate` property, not `transform`: Tailwind v4
        // emits `rotate: 180deg` as its own declaration, so `transform` reads
        // `none` in BOTH states.
        const rotationOf = async (trigger: typeof openTrigger): Promise<string> => {
          const chevron = trigger.locator('svg')
          await expect(chevron).toBeAttached()
          return chevron.evaluate((element) => getComputedStyle(element).rotate)
        }
        const openRotation = await rotationOf(openTrigger)
        const closedRotation = await rotationOf(closedTrigger)

        // The chevron CARRIES the state rather than decorating it.
        expect(closedRotation === 'none' || closedRotation === '0deg').toBe(true)
        expect(openRotation).not.toBe(closedRotation)
        expect(openRotation === 'none' || openRotation === '0deg').toBe(false)
      })

      await test.step('APP-PAGES-CONTENT-016: single mode collapses other sections', async () => {
        await page.getByRole('button', { name: 'How do I start?' }).click()
        await expect(page.getByText('Run sovrium start app.yaml.')).toBeVisible()
        await expect(page.getByText('A configuration-driven platform.')).toBeHidden()
      })

      await test.step('APP-PAGES-CONTENT-017: multiple mode allows simultaneous open (see @spec test)', async () => {
        // Multiple-mode behavior is exercised in APP-PAGES-CONTENT-017; here we
        // assert the single-mode accordion remains interactable end-to-end.
        await expect(page.getByRole('button', { name: 'What is Sovrium?' })).toBeVisible()
      })
    }
  )
})
