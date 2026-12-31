/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the CHROME of the design-system console — what stays put while
 * the reader scrolls, and what the section does at four widths.
 *
 * User Story: US-ADMIN-CONSOLE-DESIGN-SYSTEM-CHROME
 * Source: src/admin/config/components/console-shell.ts, src/admin/config/pages/design-system/design-system-overview.page.json
 *
 * ─── WHY THIS FILE EXISTS ───────────────────────────────────────────────────
 *
 * Two things here are properties of the SHELL rather than of any one page:
 *
 *  1. The top bar is `position:sticky` at `top:0` over the main column, and the
 *     rail sticks at `top:76px` under it. The rail follows the reader.
 *
 *  2. The rail is the FIRST thing a narrow viewport gives up. It is a 210px
 *     column beside a `max-width:1024px` body inside a 1440px window with a 256px sidebar — there
 *     is no room for it below `xl`, and a build that let it wrap would push the body into a 200px
 *     gutter rather than dropping it.
 *
 * Both are behaviour a reader meets on every page of the section, and neither
 * belongs to `console.spec.ts`'s information-architecture claims or to any one
 * page's content file. They are also the two properties most likely to be lost
 * silently in a restyle: a `sticky` that becomes `relative` still renders, and a
 * rail that overflows off-screen at 768px still exists in the DOM.
 *
 * ─── NO SNAPSHOTS, AND WHAT REPLACES THEM ───────────────────────────────────
 *
 * Neither claim is pinned by picture. They are pinned by MEASUREMENT instead: a computed
 * `position`, a bounding box compared before and after a scroll, and a visibility check at four
 * widths. A measurement is what a snapshot could never give here anyway — a screenshot of a
 * scrolled page proves the bar is drawn at the top, not that it stayed.
 */
import { bootAndSignInConsole, consolePath } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

const ADMIN = {
  email: 'design-chrome-admin@example.com',
  password: 'AdminPass123!',
  name: 'Design Chrome Admin',
}

const CONSOLE_ROOT = consolePath('design-system')

/**
 * The page the sticky claims are read on.
 *
 * Foundations, because it is the LONGEST page in the section — seven regions
 * over several thousand pixels — and a sticky assertion needs a page that
 * genuinely scrolls. On a page shorter than the viewport nothing moves, every
 * "still visible after scrolling" assertion passes, and the criterion is
 * vacuous. `-120` scrolls far enough to leave the first region behind and
 * checks that it did.
 */
const FOUNDATIONS_PATH = `${CONSOLE_ROOT}/foundations`

/**
 * The four widths, and why these four.
 *
 * 375 and 768 are the two the console's own Foundations page draws as
 * breakpoints (`below sm · 375` mobile, `md · 768` tablet); 1280 is `xl`, the
 * threshold the rail is gated on; 1440 is the comfortable desktop width.
 *
 * Height is fixed at 900 so a `scrollIntoView` moves the same distance at every
 * width — a shorter viewport at 375 would scroll further for the same content
 * and make the sticky measurements incomparable across rows.
 */
const VIEWPORTS = [
  { width: 375, height: 900, label: 'mobile', rail: false },
  { width: 768, height: 900, label: 'tablet', rail: false },
  { width: 1280, height: 900, label: 'desktop', rail: true },
  { width: 1440, height: 900, label: 'wide', rail: true },
] as const

/** An auth-enabled app declaring enough design that every console page has content. */
const buildConsoleApp = () => ({
  name: 'design-system-chrome-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  design: {
    colors: { primary: '#1e1e1e', background: '#fafafa', foreground: '#131313' },
    principles: ['Restraint over ornament', 'Colour is spent on error, and nowhere else'],
    voice: {
      personality: ['direct'],
      pronoun: 'vous' as const,
      prefer: ['Reads as a fact, not as a claim.'],
    },
  },
  components: [
    {
      name: 'site-header',
      type: 'container' as const,
      guidance: { usage: 'One per page, always the first child of the page container.' },
      children: [{ type: 'text' as const, element: 'h2' as const, content: 'Chrome Wordmark' }],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ component: 'site-header' }],
    },
  ],
})

test.describe('US-ADMIN-CONSOLE-DESIGN-SYSTEM-CHROME: the console chrome follows the reader, and gives up the rail first', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-120: should keep the top bar and the rail with the reader as a long page scrolls, the rail sitting under the bar',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the longest page in the section, at a width where
      // the rail is drawn
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(FOUNDATIONS_PATH)

      const topbar = page.getByTestId('design-system-topbar')
      const rail = page.getByTestId('design-system-rail')
      await expect(topbar).toBeVisible()
      await expect(rail).toBeVisible()

      // THE POSITIVE CONTROL FIRST, and it is the clause that makes everything
      // below mean something. A page shorter than the viewport does not scroll,
      // so "still visible after scrolling" is true of a `position:static` bar
      // too. The last region has to start below the fold.
      const lastRegionTop = await page
        .locator('[data-design-section]')
        .last()
        .evaluate((node) => node.getBoundingClientRect().top)
      expect(
        lastRegionTop,
        'the page is shorter than the viewport, so nothing below can be a sticky claim'
      ).toBeGreaterThan(900)

      // The bar's own height: what the rail has to clear once both are pinned.
      // Whether either is STICKY is read below as the outcome of a real
      // scroll, never as a declaration — the layout position of a static
      // element at scroll offset 0 is indistinguishable from a sticky one.
      const barHeight = await topbar.evaluate((node) => node.getBoundingClientRect().height)
      expect(barHeight, 'the top bar has no height to offset against').toBeGreaterThan(0)

      // WHEN: The reader scrolls to the bottom of the page
      const firstRegion = page.locator('[data-design-section]').first()
      await page.locator('[data-design-section]').last().scrollIntoViewIfNeeded()

      // THEN — THE SCROLL REALLY HAPPENED. Asserted rather than assumed: on a
      // page that failed to grow, `scrollIntoViewIfNeeded` is a no-op and every
      // assertion after it passes for the wrong reason.
      const firstRegionTopAfter = await firstRegion.evaluate(
        (node) => node.getBoundingClientRect().top
      )
      expect(firstRegionTopAfter, 'the page did not scroll').toBeLessThan(0)

      // AND: The bar is still at the top of the viewport, and the rail still
      // under it — both pinned, which is what a reader actually gets.
      const barBox = await topbar.evaluate((node) => node.getBoundingClientRect().top)
      const railBox = await rail.evaluate((node) => node.getBoundingClientRect().top)
      expect(barBox, 'the top bar scrolled away with the page').toBeLessThan(8)
      expect(barBox, 'the top bar scrolled off the top of the viewport').toBeGreaterThan(-8)
      expect(railBox, 'the rail scrolled away with the page').toBeLessThan(barHeight + 24)

      // AND — THE RAIL SITS UNDER THE BAR, not behind it. Two pinned elements
      // with the same offset overlap: the rail would slide behind the bar and
      // its first entries would be unreadable exactly when a reader is using
      // it. The rail is offset by the bar's own height.
      expect(
        railBox,
        `the rail pins at ${railBox}px, behind the ${barHeight}px bar`
      ).toBeGreaterThanOrEqual(barBox + barHeight - 1)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-121: should drop the rail below xl rather than wrapping it, and keep every page readable at 375',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on a railed page
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // WHEN: The same page is opened at each of the four widths
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await page.goto(FOUNDATIONS_PATH)

        // THEN — THE POSITIVE CONTROL AT EVERY WIDTH: the page renders. A
        // responsive assertion over a 404 is satisfied at all four widths.
        await expect(
          page.getByRole('heading', { level: 1, name: /foundations/i }).first(),
          `${viewport.label}: the page did not render`
        ).toBeVisible()

        // AND — THE RAIL, WHICH IS THE ONE THING THAT CHANGES.
        //
        // Asserted as VISIBILITY, not as presence in the DOM: `xl:block` on a
        // rail that is `hidden` below the breakpoint leaves the element in the
        // tree, and a `toHaveCount(0)` assertion would force the implementation
        // to render two different trees for one page. What matters to a reader
        // is whether it takes room on screen.
        const rail = page.getByTestId('design-system-rail')
        if (viewport.rail) {
          await expect(
            rail,
            `${viewport.label}: the rail is gone at ${viewport.width}px`
          ).toBeVisible()
        } else {
          await expect(
            rail,
            `${viewport.label}: the rail is still drawn at ${viewport.width}px`
          ).toBeHidden()
        }

        // AND — NOTHING SCROLLS SIDEWAYS. This is the failure a dropped rail
        // exists to prevent, and it is invisible to a visibility check: a rail
        // that stayed would not disappear, it would push the body off the right
        // edge and leave the reader panning.
        //
        // A 2px tolerance, because a sub-pixel layout rounding is not a
        // horizontal scroll and a strict comparison makes this flaky.
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        )
        expect(
          overflow,
          `${viewport.label}: the page scrolls ${overflow}px sideways at ${viewport.width}px`
        ).toBeLessThanOrEqual(2)
      }
    }
  )

  // ==========================================================================
  // @regression — one boot, the chrome read the way a reader meets it: the bar
  // follows them down a long page, and the rail is what a narrow window gives up
  // ==========================================================================
  test(
    'ADMIN-DESIGN-SYSTEM-CHROME-REGRESSION: an operator scrolls a long console page and narrows the window to a phone',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('Setup: boot an auth-enabled app and sign in as admin', async () => {
        await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-120: the bar and the rail follow the reader down the page', async () => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(FOUNDATIONS_PATH)
        const topbar = page.getByTestId('design-system-topbar')
        const rail = page.getByTestId('design-system-rail')
        await expect(rail).toBeVisible()
        const barHeight = await topbar.evaluate((node) => node.getBoundingClientRect().height)

        await page.locator('[data-design-section]').last().scrollIntoViewIfNeeded()
        const firstTop = await page
          .locator('[data-design-section]')
          .first()
          .evaluate((node) => node.getBoundingClientRect().top)
        expect(firstTop, 'the page did not scroll').toBeLessThan(0)
        const barTop = await topbar.evaluate((node) => node.getBoundingClientRect().top)
        expect(barTop).toBeLessThan(8)
        expect(
          await rail.evaluate((node) => node.getBoundingClientRect().top)
        ).toBeGreaterThanOrEqual(barTop + barHeight - 1)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-121: the rail is what a phone gives up, and nothing pans sideways', async () => {
        for (const viewport of VIEWPORTS) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height })
          await page.goto(FOUNDATIONS_PATH)
          const rail = page.getByTestId('design-system-rail')
          if (viewport.rail) await expect(rail).toBeVisible()
          else await expect(rail).toBeHidden()
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth
            ),
            `${viewport.label} pans sideways`
          ).toBeLessThanOrEqual(2)
        }
      })
    }
  )
})
