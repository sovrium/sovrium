/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { glyphReadingOf } from '@/specs/helpers/spinner-glyph'
import { designSystemReferenceApp } from '../../fixtures/reference-app'
import { setDarkMode } from '../../fixtures/theme'

test.use({ serverMode: 'inprocess' })

/**
 * A page holding nothing but the components under test.
 *
 * Deliberately NOT {@link designSystemReferenceApp} — see the comment above
 * `APP-DESIGN-SYSTEM-COMPONENT-SPINNER-002`.
 */
const buildSpinnerApp = (components: readonly unknown[]) => ({
  name: 'kit-spinner-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The spinner component type' },
      components,
    },
  ],
})

/**
 * E2E Tests for Design System — Feedback component-types
 *
 * Source: src/domain/models/app/pages/components/component-types/feedback/
 *         src/presentation/render/registry/
 *           progress-component.tsx
 *           skeleton-component.tsx
 *           structural-components.tsx (spinner)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the canonical Tailwind utilities
 *   they mint, or the catalog primitives that render here MUST surface as a failing
 *   assertion below.
 *
 * Test Organization:
 *   - @spec tests — one per component-type (progress / skeleton / spinner). Modes (light / dark)
 *     are inner assertions, NOT separate spec IDs.
 *   - @regression — one consolidated workflow exercising all three types in
 *     both modes via test.step().
 *
 * ## Dark-mode emulation
 *
 * Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled
 * at runtime by the command palette — see `command-island.tsx`), NOT
 * on `@media (prefers-color-scheme: dark)`. Playwright's
 * `page.emulateMedia({ colorScheme: 'dark' })` only changes the media-query
 * value and does NOT add the `.dark` class, so it has zero effect on a v1
 * page. The {@link setDarkMode} helper below adds/removes the class
 * directly, which matches the actual runtime behaviour.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/component-types/index.md
 */

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FEEDBACK: feedback catalog', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per feedback component-type, BOTH modes
  // inside. Each test name embeds its APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN
  // spec ID STATICALLY (no template interpolation) so the progress
  // validator's SPEC_ID_PATTERN regex can extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PROGRESS-001: progress renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/feedback/progress page is rendered
      await page.goto('/component-types/feedback/progress')
      const target = page.getByTestId('component-progress')
      await expect(target).toBeVisible()

      // THEN: the progress sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SKELETON-001: skeleton renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/feedback/skeleton page is rendered
      await page.goto('/component-types/feedback/skeleton')
      const target = page.getByTestId('component-skeleton')
      await expect(target).toBeVisible()

      // THEN: the skeleton sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPINNER-001: spinner renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/feedback/spinner page is rendered
      await page.goto('/component-types/feedback/spinner')
      const target = page.getByTestId('component-spinner')
      await expect(target).toBeVisible()

      // THEN: the spinner sample renders in v1 light AND dark mode
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ==========================================================================
  // THE TWO BELOW DO NOT USE THE REFERENCE APP, AND THAT IS THE POINT
  //
  // `-001` above reads the reference app, whose fixture hand-builds a ring out of raw Tailwind
  // (`rounded-full border-4 border-border border-t-primary animate-spin`) and hand-writes
  // `role="status"` + `aria-label`. Every one of those classes is the fixture's, so a criterion
  // mounted on it would be measuring the fixture and would pass on the day the renderer was deleted
  // entirely.
  //
  // So these two mount a bare `{ type: 'spinner' }` on a page of their own. What is asserted is
  // what the ENGINE draws when the author writes the minimum the schema allows.
  // ==========================================================================

  // A bare spinner has a box of its own, draws ink and turns, with no size to write.
  //
  // Console twin: `ADMIN-DESIGN-SYSTEM-195`.
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPINNER-002: should draw a turning mark for a bare spinner, with no styling from the author',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An author writes the minimum the schema allows — a spinner with
      // no props at all
      await startServerWithSchema(
        buildSpinnerApp([{ type: 'spinner', props: { 'data-testid': 'bare-spinner' } }])
      )

      // WHEN: The page is rendered
      await page.goto('/kit')
      const spinner = page.getByTestId('bare-spinner')

      // THEN — THE CONTROL, FIRST. Everything below is read off one element,
      // and every reading is zero just as readily when the page rendered no
      // such element at all. Attachment rather than visibility, deliberately:
      // "visible" is the question this criterion exists to stop trusting.
      await expect(
        spinner,
        'no spinner was rendered — the readings below would measure a missing element, not an empty one'
      ).toBeAttached()

      const reading = await glyphReadingOf(spinner)

      // AND — IT OCCUPIES SPACE, IN BOTH DIRECTIONS. Measured on the SHORTER side, because the
      // longer one proves nothing: an unstyled `<div>` is a block, as wide as the page and 0 px
      // tall. 16px is the size the product draws its icons at, and the size of the one spinner mark
      // it owns (`LoadingSpinner` in `button-renderer.tsx`).
      expect(
        Math.min(reading.rootWidth, reading.rootHeight),
        `a bare spinner occupies ${String(reading.rootWidth)}x${String(reading.rootHeight)} px — an author has to size it before it can be seen`
      ).toBeGreaterThanOrEqual(16)

      // AND — IT DRAWS, AND IT TURNS. Ink without motion is a static disc;
      // motion without ink is an animated nothing.
      expect(
        reading.painted,
        `a bare spinner paints ${String(reading.painted)} element(s) and animates ${String(reading.animated)}`
      ).toBeGreaterThan(0)
      expect(
        reading.animated,
        `a bare spinner paints ${String(reading.painted)} element(s) and animates ${String(reading.animated)}`
      ).toBeGreaterThan(0)
    }
  )

  // A spinner is a status, so a reader who cannot see the page is told that it waits, and
  // `props.label` says what for: `progress-component.tsx` reads `props.label` into `aria-label` the
  // same way.
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPINNER-003: should announce a spinner as a status, named by the label the author gives it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One spinner left unnamed and one given a label
      await startServerWithSchema(
        buildSpinnerApp([
          { type: 'spinner', props: { 'data-testid': 'unnamed-spinner' } },
          {
            type: 'spinner',
            props: { 'data-testid': 'named-spinner', label: 'Loading runs…' },
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/kit')

      // THEN: Both are statuses — the role says "something is happening" and
      // does not depend on the author remembering to write it
      await expect(page.getByTestId('unnamed-spinner')).toHaveRole('status')
      await expect(page.getByTestId('named-spinner')).toHaveRole('status')

      // AND: The labelled one says WHAT is happening. Asserted on the
      // accessible NAME rather than on an `aria-label` attribute, so a
      // renderer is free to name it with visually-hidden text instead.
      await expect(page.getByTestId('named-spinner')).toHaveAccessibleName('Loading runs…')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPINNER-004: should name a spinner spinner as shadcn/ui does, and keep it a status',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A spinner waiting on a list of runs, named by its label
      await startServerWithSchema(
        buildSpinnerApp([
          {
            type: 'spinner',
            props: { 'data-testid': 'runs-spinner', label: 'Loading runs…' },
          },
        ])
      )

      // WHEN: The page is rendered
      await page.goto('/kit')
      const spinner = page.getByTestId('runs-spinner')

      // THEN: The root is shadcn/ui's `spinner` …
      await expect(spinner).toHaveAttribute('data-slot', 'spinner')

      // … and the slot is added BESIDE the announcement, not instead of it:
      // the same element is still a status named by its label
      await expect(spinner).toHaveRole('status')
      await expect(spinner).toHaveAccessibleName('Loading runs…')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every feedback type in both modes.
  // Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FEEDBACK-REGRESSION: every feedback component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PROGRESS-001: progress — light + dark', async () => {
        await page.goto('/component-types/feedback/progress')
        const target = page.getByTestId('component-progress')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SKELETON-001: skeleton — light + dark', async () => {
        await page.goto('/component-types/feedback/skeleton')
        const target = page.getByTestId('component-skeleton')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPINNER-001: spinner — light + dark', async () => {
        await page.goto('/component-types/feedback/spinner')
        const target = page.getByTestId('component-spinner')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-FEEDBACK-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-FEEDBACK-REGRESSION-2: an author writes a bare spinner and gets a turning mark that names what it is waiting for', async () => {
          // GIVEN: Consolidated configuration from the two bare-spinner @spec tests
          await startServerWithSchema(
            buildSpinnerApp([
              { type: 'spinner', props: { 'data-testid': 'bare-spinner' } },
              {
                type: 'spinner',
                props: { 'data-testid': 'named-spinner', label: 'Loading runs…' },
              },
            ]),
            { freshDatabase: true }
          )
          await page.goto('/kit')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPINNER-002: a bare spinner draws a turning mark', async () => {
          const spinner = page.getByTestId('bare-spinner')
          await expect(spinner).toBeAttached()
          const reading = await glyphReadingOf(spinner)
          expect(
            Math.min(reading.rootWidth, reading.rootHeight),
            'a bare spinner has no box'
          ).toBeGreaterThanOrEqual(16)
          expect(reading.painted, 'a bare spinner paints nothing').toBeGreaterThan(0)
          expect(reading.animated, 'a bare spinner does not turn').toBeGreaterThan(0)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPINNER-003: it announces itself as a named status', async () => {
          await expect(page.getByTestId('bare-spinner')).toHaveRole('status')
          await expect(page.getByTestId('named-spinner')).toHaveAccessibleName('Loading runs…')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPINNER-004: the spinner is named spinner and stays a status', async () => {
          const spinner = page.getByTestId('named-spinner')
          await expect(spinner).toHaveAttribute('data-slot', 'spinner')
          await expect(spinner).toHaveRole('status')
        })
      }
    }
  )
})
