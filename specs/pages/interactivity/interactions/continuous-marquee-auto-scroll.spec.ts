/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, type Locator } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Continuous Marquee Auto-Scroll
 *
 * Source: src/domain/models/app/pages/components/component-types/display/marquee.ts
 *
 * `marquee` is a display CONTAINER: its `children` render once, then the
 * renderer duplicates the group so the track can translate by exactly 50% and
 * loop seamlessly. That makes it a different primitive from an `entrance`
 * animation, which plays once and settles — and it is precisely the never-ending
 * motion that brings WCAG 2.2.2 (Pause, Stop, Hide) into scope.
 *
 * They specify this DOM contract:
 *
 *   [data-marquee]                       component root, carries data-marquee-direction
 *     └ [data-marquee-viewport]          the clipping/scrolling box
 *         └ [data-marquee-track]         the animated element (infinite loop)
 *             ├ [data-marquee-group]                     the real children
 *             └ [data-marquee-group][aria-hidden="true"]  the seam clone
 *     └ button                           only when `pauseControl: true`
 *
 * Two schema fields are deliberately NOT asserted here:
 *   - `marqueeGap` is asserted structurally in -002, because WHERE the gap
 *     resolves is a correctness question (see that test), not a cosmetic one.
 *   - `marqueeFade` is a purely decorative edge mask with no behavioural
 *     consequence; it belongs to the design-system visual layer, not here.
 */

/** Resolve a computed style property on an element. */
function computed(locator: Locator, property: string): Promise<string> {
  return locator.evaluate(
    (el, prop) => getComputedStyle(el as HTMLElement).getPropertyValue(prop),
    property
  )
}

/** The app-showcase marquee this primitive was built for: a scrolling band of app links. */
const showcaseMarquee = {
  type: 'marquee' as const,
  marqueeDirection: 'right' as const,
  marqueeSpeed: 30,
  marqueeGap: '2rem',
  pauseOnHover: true,
  children: [
    { type: 'link', props: { href: '/apps/invoicing' }, content: 'Invoicing' },
    { type: 'link', props: { href: '/apps/recruiting' }, content: 'Recruiting' },
    { type: 'link', props: { href: '/apps/inventory' }, content: 'Inventory' },
    { type: 'link', props: { href: '/apps/helpdesk' }, content: 'Helpdesk' },
  ],
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIONS-004: Continuous Marquee Auto-Scroll', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-INTERACTION-MARQUEE-001: the marquee track loops infinitely, one loop per marqueeSpeed seconds, in marqueeDirection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app-showcase marquee scrolling right, one loop every 30s
      await startServerWithSchema({
        name: 'test-app',
        pages: [{ id: '1', name: 'home', path: '/', components: [showcaseMarquee] }],
      })

      // WHEN: a visitor loads the page
      await page.goto('/')
      const root = page.locator('[data-marquee]')
      await expect(root).toBeVisible()

      // THEN: the track animates with an INFINITE iteration count. This is the
      // assertion that separates a marquee from an entrance animation: an
      // `interactions.entrance` animation resolves to `1` iteration and settles,
      // so a renderer that reused the entrance machinery would satisfy every
      // other assertion in this file and still fail here.
      const track = page.locator('[data-marquee-track]')
      expect(await computed(track, 'animation-iteration-count')).toBe('infinite')

      // AND: `marqueeSpeed` is read as SECONDS and drives one full loop, so 30
      // means 30s rather than 30ms.
      expect(await computed(track, 'animation-duration')).toBe('30s')

      // AND: the configured direction reaches the DOM, so the renderer can
      // translate the correct way along the axis.
      await expect(root).toHaveAttribute('data-marquee-direction', 'right')
    }
  )

  test(
    'APP-PAGES-INTERACTION-MARQUEE-002: the seam clone is hidden from assistive technology, so each item is announced once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a marquee whose four app links must loop seamlessly
      await startServerWithSchema({
        name: 'test-app',
        pages: [{ id: '1', name: 'home', path: '/', components: [showcaseMarquee] }],
      })

      // WHEN: a visitor loads the page
      await page.goto('/')
      await expect(page.locator('[data-marquee]')).toBeVisible()

      // THEN: the children are duplicated in the DOM — two groups — because a
      // seamless 50% translate needs a second copy to slide in behind the first.
      await expect(page.locator('[data-marquee-group]')).toHaveCount(2)

      // AND: exactly ONE of them is exposed to assistive technology. A screen
      // reader or a search crawler must hear "Invoicing" once, not twice; the
      // clone exists for the eye only.
      await expect(page.getByRole('link', { name: 'Invoicing' })).toHaveCount(1)
      await expect(page.locator('[data-marquee-group][aria-hidden="true"]')).toHaveCount(1)

      // AND: the gap sits on the GROUP, not on the track. If the track carried
      // the gap, the 50% translate would under-shoot by half a gap and the band
      // would visibly jump once per cycle — a defect no screenshot catches
      // because it only shows at the seam.
      const group = page.locator('[data-marquee-group]').first()
      expect(await computed(group, 'gap')).toBe('32px')
      const track = page.locator('[data-marquee-track]')
      expect(await computed(track, 'gap')).not.toBe('32px')
    }
  )

  test(
    'APP-PAGES-INTERACTION-MARQUEE-003: pauseOnHover stops the scroll for a pointer AND for keyboard focus',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a marquee with pauseOnHover enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [{ id: '1', name: 'home', path: '/', components: [showcaseMarquee] }],
      })

      // WHEN: the page loads, the track is running
      await page.goto('/')
      const root = page.locator('[data-marquee]')
      const track = page.locator('[data-marquee-track]')
      await expect(root).toBeVisible()
      expect(await computed(track, 'animation-play-state')).toBe('running')

      // WHEN: a pointer rests on the band
      await root.hover()

      // THEN: the scroll pauses, so a visitor can read an item they spotted
      expect(await computed(track, 'animation-play-state')).toBe('paused')

      // WHEN: the pointer leaves
      await page.mouse.move(0, 0)

      // THEN: the scroll resumes
      expect(await computed(track, 'animation-play-state')).toBe('running')

      // WHEN: a keyboard user tabs into the band instead of hovering it.
      // TWO presses: every Sovrium page opens with the accessibility skip link as
      // its first focusable element (APP-PAGES-ACCESSIBILITY-001 asserts exactly
      // that), so the first Tab lands on "Skip to main content" and the second
      // reaches the band's first link. This is the real keyboard journey into the
      // band, not a workaround.
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await expect(page.getByRole('link', { name: 'Invoicing' })).toBeFocused()

      // THEN: the scroll ALSO pauses. Hover alone is not enough for WCAG 2.2.2 —
      // a keyboard user chasing a moving link would otherwise never be able to
      // hold it still, and the focused link would scroll out from under them.
      expect(await computed(track, 'animation-play-state')).toBe('paused')
    }
  )

  test(
    'APP-PAGES-INTERACTION-MARQUEE-004: pauseControl renders a working pause/resume button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a marquee that offers an explicit pause control and does NOT
      // pause on hover — the control is the only way to stop it
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [{ ...showcaseMarquee, pauseOnHover: false, pauseControl: true }],
          },
        ],
      })

      // WHEN: the page loads
      await page.goto('/')
      const track = page.locator('[data-marquee-track]')
      await expect(page.locator('[data-marquee]')).toBeVisible()
      expect(await computed(track, 'animation-play-state')).toBe('running')

      // THEN: a real button is offered — not a div with a click handler, so it is
      // reachable and operable by keyboard and announced as a control
      const pauseButton = page.getByRole('button', { name: /pause/i })
      await expect(pauseButton).toBeVisible()

      // WHEN: the visitor activates it
      await pauseButton.click()

      // THEN: the motion stops and stays stopped without a pointer held anywhere
      expect(await computed(track, 'animation-play-state')).toBe('paused')

      // AND: the control now offers the inverse action, so the visitor is not
      // stranded with a permanently frozen band
      const resumeButton = page.getByRole('button', { name: /play|resume/i })
      await expect(resumeButton).toBeVisible()
      await resumeButton.click()
      expect(await computed(track, 'animation-play-state')).toBe('running')
    }
  )

  test(
    'APP-PAGES-INTERACTION-MARQUEE-005: under prefers-reduced-motion the band stops looping but stays readable and scrollable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a visitor who has asked their operating system for reduced motion
      await startServerWithSchema({
        name: 'test-app',
        pages: [{ id: '1', name: 'home', path: '/', components: [showcaseMarquee] }],
      })

      // The preference is emulated BEFORE navigation: the decision may be taken
      // at render time, and emulating after `goto` would test a page that was
      // built for a visitor who never existed.
      await page.emulateMedia({ reducedMotion: 'reduce' })

      // WHEN: the visitor loads the page
      await page.goto('/')
      const root = page.locator('[data-marquee]')
      await expect(root).toBeVisible()

      // THEN: nothing loops. Not "slower" — a marquee that merely slows down is
      // still perpetual motion and still fails WCAG 2.2.2 for this visitor.
      const track = page.locator('[data-marquee-track]')
      expect(await computed(track, 'animation-iteration-count')).not.toBe('infinite')

      // AND: the content is NOT dropped to achieve stillness. Every item stays
      // reachable — the accessible content of the band is identical to what a
      // motion-tolerant visitor gets.
      await expect(page.getByRole('link', { name: 'Invoicing' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Helpdesk' })).toBeVisible()

      // AND: the visitor can reach the overflow by hand. First confirm the band
      // actually overflows — without this precondition a non-scrolling band
      // would pass the scroll assertion vacuously by never moving from 0.
      const viewport = page.locator('[data-marquee-viewport]')
      const overflows = await viewport.evaluate(
        (el) => (el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth
      )
      expect(overflows, 'the reduced-motion band must still overflow its viewport').toBe(true)

      const scrolled = await viewport.evaluate((el) => {
        const box = el as HTMLElement
        box.scrollLeft = 80
        return box.scrollLeft
      })
      expect(scrolled, 'the reduced-motion band must be manually scrollable').toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-INTERACTION-MARQUEE-006: the pause control speaks the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French page carrying a marquee with a pause control
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'accueil',
            path: '/',
            meta: { lang: 'fr-FR', title: 'Nos applications', description: 'Nos applications' },
            components: [{ ...showcaseMarquee, pauseOnHover: false, pauseControl: true }],
          },
        ],
      })

      // WHEN: the visitor reads the control
      await page.goto('/')
      const control = page.locator('[data-marquee-pause]')

      // THEN: it is named in French
      await expect(control).toHaveAccessibleName('Pause')

      // WHEN: the visitor stops the band
      await control.click()

      // THEN: the inverse action is offered in French too
      await expect(control).toHaveAccessibleName('Reprendre')
    }
  )

  test(
    'APP-PAGES-INTERACTION-MARQUEE-007: the loop seam carries the same marqueeGap as every other pair of items, and the two groups stay the same width',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a band of six team names, 3rem apart, each 320px wide, so one group
      // is wider than the 1440px screen
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              {
                type: 'marquee' as const,
                marqueeGap: '3rem',
                marqueeSpeed: 40,
                pauseControl: true,
                children: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'].map((name) => ({
                  type: 'text' as const,
                  element: 'span' as const,
                  content: name,
                  props: { className: 'inline-block w-80 shrink-0' },
                })),
              },
            ],
          },
        ],
      })

      // WHEN: the visitor stops the band and the items are measured in one frame
      await page.goto('/')
      await page.locator('[data-marquee-pause]').click()
      const measured = await page.locator('[data-marquee-track]').evaluate((track) => {
        const groups = [...track.querySelectorAll<HTMLElement>('[data-marquee-group]')]
        const items = groups.map((group) =>
          [...group.children].map((child) => child.getBoundingClientRect())
        )
        const first = items[0] ?? []
        const second = items[1] ?? []
        const lastOfFirst = first[first.length - 1]
        const firstOfSecond = second[0]
        return {
          groupWidths: groups.map((group) => group.getBoundingClientRect().width),
          innerGap: first.length > 1 && first[0] && first[1] ? first[1].left - first[0].right : -1,
          seam: lastOfFirst && firstOfSecond ? firstOfSecond.left - lastOfFirst.right : Number.NaN,
        }
      })

      // THEN: two items inside a group are 3rem (48px) apart …
      expect(measured.innerGap).toBeCloseTo(48, 0)
      // … and so are the last item of a group and the first item of the next:
      // the seam is a gap like any other, not two items touching
      expect(measured.seam).toBeCloseTo(48, 0)

      // AND: the loop stays seamless — both groups are exactly as wide
      expect(measured.groupWidths).toHaveLength(2)
      expect(
        Math.abs((measured.groupWidths[0] ?? 0) - (measured.groupWidths[1] ?? -1))
      ).toBeLessThan(0.5)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-INTERACTION-MARQUEE-REGRESSION: a visitor can read, pause and navigate a continuously scrolling app showcase',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one app carrying both marquee variants — the hover-pausing
      // showcase and a control-pausing sibling
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          { id: '1', name: 'home', path: '/', components: [showcaseMarquee] },
          {
            id: '2',
            name: 'controlled',
            path: '/controlled',
            components: [{ ...showcaseMarquee, pauseOnHover: false, pauseControl: true }],
          },
        ],
      })

      await page.goto('/')
      const root = page.locator('[data-marquee]')
      const track = page.locator('[data-marquee-track]')
      await expect(root).toBeVisible()

      await test.step('APP-PAGES-INTERACTION-MARQUEE-001: the track loops infinitely, one loop per marqueeSpeed seconds, in marqueeDirection', async () => {
        expect(await computed(track, 'animation-iteration-count')).toBe('infinite')
        expect(await computed(track, 'animation-duration')).toBe('30s')
        await expect(root).toHaveAttribute('data-marquee-direction', 'right')
      })

      await test.step('APP-PAGES-INTERACTION-MARQUEE-002: the seam clone is hidden from assistive technology', async () => {
        await expect(page.locator('[data-marquee-group]')).toHaveCount(2)
        await expect(page.getByRole('link', { name: 'Invoicing' })).toHaveCount(1)
        expect(await computed(page.locator('[data-marquee-group]').first(), 'gap')).toBe('32px')
      })

      await test.step('APP-PAGES-INTERACTION-MARQUEE-003: pauseOnHover stops the scroll for pointer and keyboard', async () => {
        await root.hover()
        expect(await computed(track, 'animation-play-state')).toBe('paused')
        await page.mouse.move(0, 0)
        expect(await computed(track, 'animation-play-state')).toBe('running')
        // Two presses: the page's skip link is the first focusable element
        // (APP-PAGES-ACCESSIBILITY-001), so the band's first link is second.
        await page.keyboard.press('Tab')
        await page.keyboard.press('Tab')
        await expect(page.getByRole('link', { name: 'Invoicing' })).toBeFocused()
        expect(await computed(track, 'animation-play-state')).toBe('paused')
      })

      await test.step('APP-PAGES-INTERACTION-MARQUEE-004: pauseControl renders a working pause/resume button', async () => {
        await page.goto('/controlled')
        const controlledTrack = page.locator('[data-marquee-track]')
        await page.getByRole('button', { name: /pause/i }).click()
        expect(await computed(controlledTrack, 'animation-play-state')).toBe('paused')
        await page.getByRole('button', { name: /play|resume/i }).click()
        expect(await computed(controlledTrack, 'animation-play-state')).toBe('running')
      })

      await test.step('APP-PAGES-INTERACTION-MARQUEE-005: reduced motion stops the loop but keeps the band readable', async () => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const reducedTrack = page.locator('[data-marquee-track]')
        expect(await computed(reducedTrack, 'animation-iteration-count')).not.toBe('infinite')
        await expect(page.getByRole('link', { name: 'Helpdesk' })).toBeVisible()
        await page.emulateMedia({ reducedMotion: 'no-preference' })
      })

      await test.step('APP-PAGES-INTERACTION-MARQUEE-006: the pause control speaks the page language', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'accueil',
              path: '/',
              meta: { lang: 'fr-FR', title: 'Nos applications', description: 'Nos applications' },
              components: [{ ...showcaseMarquee, pauseOnHover: false, pauseControl: true }],
            },
          ],
        })
        await page.goto('/')
        const control = page.locator('[data-marquee-pause]')
        await expect(control).toHaveAccessibleName('Pause')
        await control.click()
        await expect(control).toHaveAccessibleName('Reprendre')
      })

      await test.step('APP-PAGES-INTERACTION-MARQUEE-007: the loop seam carries the same marqueeGap as every other pair of items', async () => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'marquee' as const,
                  marqueeGap: '3rem',
                  pauseControl: true,
                  children: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'].map(
                    (name) => ({
                      type: 'text' as const,
                      element: 'span' as const,
                      content: name,
                      props: { className: 'inline-block w-80 shrink-0' },
                    })
                  ),
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await page.locator('[data-marquee-pause]').click()
        const measured = await page.locator('[data-marquee-track]').evaluate((band) => {
          const groups = [...band.querySelectorAll<HTMLElement>('[data-marquee-group]')]
          const first = [...(groups[0]?.children ?? [])].map((c) => c.getBoundingClientRect())
          const next = groups[1]?.firstElementChild?.getBoundingClientRect()
          const last = first[first.length - 1]
          return {
            widths: groups.map((group) => group.getBoundingClientRect().width),
            seam: last && next ? next.left - last.right : Number.NaN,
          }
        })
        expect(measured.seam).toBeCloseTo(48, 0)
        expect(Math.abs((measured.widths[0] ?? 0) - (measured.widths[1] ?? -1))).toBeLessThan(0.5)
      })
    }
  )
})
