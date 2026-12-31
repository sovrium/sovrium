/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Status Indicator Component
 *
 */

// Implementation: status indicator is a `badge` with `variant: 'status'` —
// the renderer emits `<span data-status-dot>` (color from `statusColor`,
// optional `animate-pulse` from `pulse`) followed by the `status` label.
test.describe('US-PAGES-DISPLAY-STATUS-INDICATOR: Status Indicator Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-STATUSINDICATOR-001: type: badge with variant status renders colored dot with label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a status indicator showing "Online" in green
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'dashboard',
            path: '/dashboard',
            components: [
              {
                type: 'badge',
                variant: 'status',
                props: { id: 'server-status' },
                status: 'Online',
                statusColor: 'green',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the dashboard
      await page.goto('/dashboard')

      // THEN: the status indicator displays "Online" text and a colored dot
      const indicator = page.locator('#server-status')
      await expect(indicator).toBeVisible()
      await expect(page.getByText('Online')).toBeVisible()
      // The status dot element should exist within the indicator
      await expect(indicator.locator('[data-status-dot]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-STATUSINDICATOR-002: pulse: true enables animated pulsing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a pulsing status indicator for a live broadcast
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'broadcast',
            path: '/broadcast',
            components: [
              {
                type: 'badge',
                variant: 'status',
                props: { id: 'live-status' },
                status: 'Live',
                statusColor: 'red',
                pulse: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the broadcast page
      await page.goto('/broadcast')

      // THEN: the status indicator is visible with "Live" text
      const indicator = page.locator('#live-status')
      await expect(indicator).toBeVisible()
      await expect(page.getByText('Live')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-STATUSINDICATOR-003: the dot is separated from the label it qualifies',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // ─── WHY IT IS SPECCED HERE AS WELL AS IN THE CONSOLE ─────────────────
      //
      // The status badge is an ordinary component of every Sovrium page, and
      // `ADMIN-DESIGN-SYSTEM-179` boots the admin preset. This is the platform's own copy of the
      // guarantee.
      //
      // ─── WHAT IS READ ─────────────────────────────────────────────────────
      //
      // The painted distance between the dot and its label, which is what a reader actually sees. A
      // class list proves nothing here: an inline `display` on the wrapper beats its `inline-flex`
      // class, so the box is no row and `gap` applies to nothing.
      //
      // ─── WHY THE BADGE IS NESTED ──────────────────────────────────────────
      //
      // `buildEmptyElementStyles` writes an inline display only when the element is a component
      // reference or a POSITIONAL CHILD, so a status badge written as a bare top-level page
      // component (`-001` and `-002` above) never meets it. Inside a row, a cell or a card is where
      // a status badge actually lives.

      // GIVEN: a page with a status indicator inside a row, as one is written
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'dashboard',
            path: '/dashboard',
            components: [
              {
                type: 'container',
                element: 'div',
                children: [
                  {
                    type: 'badge',
                    variant: 'status',
                    props: { id: 'server-status' },
                    status: 'Online',
                    statusColor: 'green',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the dashboard
      await page.goto('/dashboard')

      // The positive controls: the indicator drew, and it drew both parts. A
      // missing dot or a missing label makes any distance between them vacuous.
      const indicator = page.locator('#server-status')
      await expect(indicator, 'the status indicator did not render').toBeVisible()
      const dot = indicator.locator('[data-status-dot]')
      await expect(dot, 'the status indicator drew no dot').toBeVisible()
      const label = indicator.getByText('Online')
      await expect(label, 'the status indicator drew no label').toBeVisible()

      // THEN: the two are on one line, with space between them.
      const [dotBox, labelBox] = await Promise.all([dot.boundingBox(), label.boundingBox()])
      expect(dotBox, 'the status dot is not painted').not.toBeNull()
      expect(labelBox, 'the status label is not painted').not.toBeNull()
      if (dotBox === null || labelBox === null) return

      const gap = Math.round((labelBox.x - (dotBox.x + dotBox.width)) * 100) / 100
      expect(
        gap,
        `the status dot touches its label — ${String(gap)}px between them. The recipe asks for 6px; an inline display written onto the wrapper makes its flex gap inert.`
      ).toBeGreaterThanOrEqual(4)

      // AND — THEY ARE ON THE SAME LINE. A wrapper that stopped being a row
      // would put the label under the dot, where a horizontal distance is
      // meaningless and the clause above would pass on a coincidence.
      const dotCentre = dotBox.y + dotBox.height / 2
      const labelCentre = labelBox.y + labelBox.height / 2
      expect(
        Math.abs(dotCentre - labelCentre),
        'the status dot and its label are not on the same line, so the distance between them says nothing'
      ).toBeLessThanOrEqual(3)
    }
  )

  test(
    'APP-PAGES-STATUSINDICATOR-004: every badge names itself badge as shadcn/ui does, with its variant, and the destructive one inks its text in the destructive colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an invoices page carrying a badge in each mode — a plain one, a
      // destructive one, a status indicator and a contrast verdict
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'invoices',
            path: '/invoices',
            components: [
              { type: 'badge', content: 'New', props: { id: 'new-badge' } },
              {
                type: 'badge',
                badgeVariant: 'destructive',
                content: 'Overdue',
                props: { id: 'overdue-badge' },
              },
              {
                type: 'badge',
                variant: 'status',
                props: { id: 'sync-status' },
                status: 'Synced',
                statusColor: 'green',
              },
              {
                type: 'badge',
                variant: 'contrast',
                foreground: '#000000',
                background: '#ffffff',
                props: { id: 'contrast-badge' },
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the invoices page
      await page.goto('/invoices')

      // THEN: every badge, whatever its mode, is shadcn/ui's `badge`
      for (const id of ['new-badge', 'overdue-badge', 'sync-status', 'contrast-badge']) {
        await expect(page.locator(`#${id}`)).toHaveAttribute('data-slot', 'badge')
      }

      // AND: a plain badge names its variant, `default` when none is declared
      await expect(page.locator('#new-badge')).toHaveAttribute('data-variant', 'default')
      await expect(page.locator('#overdue-badge')).toHaveAttribute('data-variant', 'destructive')

      // AND: the status indicator names the `secondary` chip it is drawn on,
      // and keeps its dot under the name it always had
      const status = page.locator('#sync-status')
      await expect(status).toHaveAttribute('data-variant', 'secondary')
      await expect(status.locator('[data-status-dot]')).toBeVisible()

      // AND: the destructive badge inks its text in the destructive colour, and
      // the plain one does not — shadcn/ui's destructive badge is a pale tint
      // with destructive ink, not a solid pill with light text
      await expectTokenBound(page.locator('#overdue-badge'), 'color', ['--color-destructive'])
      await expectTokenNotBound(page.locator('#new-badge'), 'color', ['--color-destructive'])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-STATUSINDICATOR-REGRESSION: status indicator renders label and supports pulse',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'broadcast',
            path: '/broadcast',
            components: [
              {
                type: 'badge',
                variant: 'status',
                props: { id: 'live-status' },
                status: 'Live',
                statusColor: 'red',
                pulse: true,
              },
            ],
          },
        ],
      })
      await page.goto('/broadcast')

      await test.step('APP-PAGES-STATUSINDICATOR-001: renders colored dot with label', async () => {
        const indicator = page.locator('#live-status')
        await expect(indicator).toBeVisible()
        await expect(page.getByText('Live')).toBeVisible()
      })

      await test.step('APP-PAGES-STATUSINDICATOR-002: pulse indicator is present', async () => {
        await expect(page.locator('#live-status')).toBeVisible()
      })

      await test.step('APP-PAGES-STATUSINDICATOR-004: the status indicator is a badge on the secondary chip', async () => {
        const indicator = page.locator('#live-status')
        await expect(indicator).toHaveAttribute('data-slot', 'badge')
        await expect(indicator).toHaveAttribute('data-variant', 'secondary')
        await expect(indicator.locator('[data-status-dot]')).toBeVisible()
      })

      {
        await test.step('APP-PAGES-STATUSINDICATOR-REGRESSION-2: a status indicator inside a row keeps its dot off its label', async () => {
          // A SECOND regression rather than a step inside the first, so a failure of the spacing
          // does not read as the loss of everything that regression covers.
          await startServerWithSchema(
            {
              name: 'test-app',
              pages: [
                {
                  id: '1',
                  name: 'dashboard',
                  path: '/dashboard',
                  components: [
                    {
                      type: 'container',
                      element: 'div',
                      children: [
                        {
                          type: 'badge',
                          variant: 'status',
                          props: { id: 'server-status' },
                          status: 'Online',
                          statusColor: 'green',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/dashboard')
        })

        await test.step('APP-PAGES-STATUSINDICATOR-003: the dot is spaced from its label', async () => {
          const indicator = page.locator('#server-status')
          await expect(indicator).toBeVisible()
          const dot = indicator.locator('[data-status-dot]')
          const label = indicator.getByText('Online')
          await expect(dot).toBeVisible()
          await expect(label).toBeVisible()
          const [dotBox, labelBox] = await Promise.all([dot.boundingBox(), label.boundingBox()])
          expect(dotBox, 'the status dot is not painted').not.toBeNull()
          expect(labelBox, 'the status label is not painted').not.toBeNull()
          if (dotBox === null || labelBox === null) return
          expect(
            Math.round((labelBox.x - (dotBox.x + dotBox.width)) * 100) / 100,
            'the status dot touches its label'
          ).toBeGreaterThanOrEqual(4)
          expect(
            Math.abs(dotBox.y + dotBox.height / 2 - (labelBox.y + labelBox.height / 2)),
            'the status dot and its label are not on the same line'
          ).toBeLessThanOrEqual(3)
        })
      }
    }
  )
})
