/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the label a `toggle`, `checkbox` and `switch` draw.
 *
 * User Story: US-PAGES-FORM-CONTROLS-CONTROL-LABEL
 * Source: the toggle / checkbox / switch renderers and their islands
 *
 * A control declared with `label` reads that label in the server's HTML and once its island has
 * mounted alike: a label drawn by the island alone would leave a crawler and a reader without
 * JavaScript with a blank control.
 *
 * ─── WHY BOTH SPELLINGS STAY ───────────────────────────────────────────────
 *
 * `content` is what every other control in the catalogue reads and what existing configs carry;
 * dropping it would break them. `label` is what a form control is CALLED, it is what the platform's
 * own specimens write, and it is what an author reaches for first. Both resolve, and `label` wins
 * when both are present — the more specific name beats the generic slot.
 */

const controlsApp = {
  name: 'control-label-app',
  pages: [
    {
      id: '1',
      name: 'settings',
      path: '/',
      meta: { lang: 'en-US', title: 'Settings', description: 'Settings' },
      components: [
        { type: 'toggle', props: { 'data-testid': 't-label', label: 'Bold' } },
        { type: 'toggle', props: { 'data-testid': 't-content', content: 'Italic' } },
        { type: 'toggle', props: { 'data-testid': 't-both', label: 'Bold', content: 'Italic' } },
        { type: 'checkbox', props: { 'data-testid': 'c-label', label: 'Send me updates' } },
        { type: 'switch', props: { 'data-testid': 's-label', label: 'Notifications' } },
      ],
    },
  ],
} as const

test.describe('US-PAGES-FORM-CONTROLS-CONTROL-LABEL: a control is named by its label or its content', () => {
  test(
    'APP-PAGES-CONTROLLABEL-001: a toggle renders props.label, and still renders props.content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: three toggles — one named by `label`, one by `content`, one by both
      await startServerWithSchema(controlsApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the `label` one is named by it. "Toggle", the renderer's fall-back, would mean the
      // label was ignored.
      await expect(page.getByTestId('t-label')).toContainText('Bold')
      await expect(page.getByTestId('t-label')).not.toContainText('Toggle')

      // AND: `content` keeps working. It is what every other control reads and what existing
      // configs carry.
      await expect(page.getByTestId('t-content')).toContainText('Italic')

      // AND: with both, the more specific name wins
      await expect(page.getByTestId('t-both')).toContainText('Bold')
      await expect(page.getByTestId('t-both')).not.toContainText('Italic')
    }
  )

  test(
    'APP-PAGES-CONTROLLABEL-002: a checkbox and a switch carry their label in the SERVED markup, not only after hydration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page
      await startServerWithSchema(controlsApp)

      // WHEN: the page is read as BYTES, with no script run
      const served = await (await page.request.get('/')).text()

      // THEN — the server's HTML carries the label too. A label drawn by the island alone would pop
      // in when the chunk lands: wrong without JavaScript, and wrong for a crawler.
      expect(served, 'the checkbox label is absent from the served HTML').toContain(
        'Send me updates'
      )
      expect(served, 'the switch label is absent from the served HTML').toContain('Notifications')

      // AND: it is still there after hydration — SSR and island must agree, not
      // merely both be non-empty at some point
      await page.goto('/')
      await expect(page.getByTestId('c-label')).toContainText('Send me updates')
      await expect(page.getByTestId('s-label')).toContainText('Notifications')
    }
  )

  test(
    'APP-PAGES-CONTROLLABEL-REGRESSION: every control the catalogue draws with a label is named by it, before and after hydration',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: a page of controls named three ways', async () => {
        await startServerWithSchema(controlsApp)
      })

      await test.step('APP-PAGES-CONTROLLABEL-002: the labels are in the served bytes', async () => {
        const served = await (await page.request.get('/')).text()
        expect(served).toContain('Send me updates')
        expect(served).toContain('Notifications')
      })

      await test.step('APP-PAGES-CONTROLLABEL-001: label, content and both resolve after hydration', async () => {
        await page.goto('/')
        await expect(page.getByTestId('t-label')).toContainText('Bold')
        await expect(page.getByTestId('t-content')).toContainText('Italic')
        await expect(page.getByTestId('t-both')).toContainText('Bold')
      })

      await test.step('APP-PAGES-CONTROLLABEL-003: a control’s test id addresses exactly one element after hydration', async () => {
        // ONE ELEMENT PER ID. The SSR placeholder carries the author's
        // `data-testid` so the control is addressable before hydration, and the
        // island root carries it again so it stays addressable after. If the
        // island mounts INSIDE the placeholder rather than replacing it, both
        // survive and the id addresses two.
        await expect(page.getByTestId('c-label')).toContainText('Send me updates')
        for (const id of ['c-label', 's-label', 't-label']) {
          await expect(
            page.getByTestId(id),
            `the test id '${id}' addresses more than one element`
          ).toHaveCount(1)
        }
        // AND the PROOF it is interactable rather than merely singular:
        // `toContainText` passes on a strict-mode violation's first match,
        // `.click()` refuses one. So the criterion is asserted by doing the
        // thing that would raise it.
        await page.getByTestId('c-label').click()
      })
    }
  )

  test(
    'APP-PAGES-CONTROLLABEL-003: a control’s test id addresses exactly one element after hydration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page of controls
      await startServerWithSchema(controlsApp)

      // WHEN: it has loaded and the islands have mounted
      await page.goto('/')
      await expect(page.getByTestId('c-label')).toContainText('Send me updates')

      // THEN — ONE ELEMENT PER ID. The SSR placeholder carries the author's
      // `data-testid` so the control is addressable before hydration, and each
      // island root carries it again so it stays addressable after. If the
      // island mounts INSIDE the placeholder rather than replacing it, both
      // survive and the id addresses two elements.
      //
      // `toContainText` tolerates that — it passes on a strict-mode violation's first match.
      // `.click()` does not: Playwright refuses a locator resolving to more than one element, so
      // the next test that tries to interact with a form control fails on a duplicated id rather
      // than on the behaviour it meant to assert.
      for (const id of ['c-label', 's-label', 't-label']) {
        await expect(
          page.getByTestId(id),
          `the test id '${id}' addresses more than one element`
        ).toHaveCount(1)
      }

      // AND — THE PROOF IT IS INTERACTABLE, not merely singular. A strict-mode
      // violation is exactly what this criterion exists to prevent, so it is
      // asserted by doing the thing that would raise one.
      await page.getByTestId('c-label').click()
    }
  )
})
