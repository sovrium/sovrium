/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { requireSnapshotGate, settleForSnapshot } from '@/specs/fixtures/snapshots'
import { designSystemReferenceApp } from '../fixtures/reference-app'
import { setDarkMode } from '../fixtures/theme'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Committed baselines for the COMPONENT TYPES, category by category.
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES
 * Source: specs/design-system/fixtures/reference-app.ts (`/component-types/<category>/<type>`)
 *
 * One category after another, in `CATALOG_COMPONENT_CATEGORIES` order. The reference app mounts
 * each component type alone, at its default
 * configuration, inside a wrapper whose `data-testid` is `component-<type>`;
 * that wrapper is what each baseline captures, so a baseline moves when the
 * component moves and not when the page around it does.
 *
 *   - `@spec`, one per category: every type of the category matches its ARIA
 *     baseline (`<category>-<type>.aria.yml`).
 *   - `@regression`: the same ARIA baselines plus a pixel baseline per type in
 *     light and in dark (`<category>-<type>-{light,dark}.png`).
 *
 * The categories are read from the reference app, so a type added to a
 * category's fixture joins its baseline set on the next regeneration. `ai`
 * draws no reference page yet and has no row here; `custom` is not a catalog
 * category.
 *
 * Every test is behind the snapshot gate (`SOVRIUM_SNAPSHOTS=1`).
 */

/** Every reference page of one category, as `[type, path]` pairs. */
const typesOf = (category: string): ReadonlyArray<readonly [string, string]> =>
  (designSystemReferenceApp.pages ?? [])
    .flatMap((page) => (typeof page.path === 'string' ? [page.path] : []))
    .filter((path) => path.startsWith(`/component-types/${category}/`))
    .map((path) => [path.slice(`/component-types/${category}/`.length), path] as const)

/**
 * Open each type of the category and match its wrapper against the ARIA
 * baseline. Named `expect*` on purpose: the progress validator counts a spec
 * as asserting only when its body calls something named `expect…`.
 */
async function expectCategoryStructure(page: Page, category: string): Promise<void> {
  const types = typesOf(category)
  expect(types.length).toBeGreaterThan(0)
  for (const [type, path] of types) {
    await page.goto(path)
    const wrapper = page.getByTestId(`component-${type}`)
    await expect(wrapper).toBeVisible()
    await settleForSnapshot(page)
    await expect(wrapper).toMatchAriaSnapshot({ name: `${category}-${type}.aria.yml` })
  }
}

/** The pixel half, for the `@regression` test: each type in light, then in dark. */
async function expectCategoryPixels(page: Page, category: string): Promise<void> {
  for (const [type, path] of typesOf(category)) {
    await page.goto(path)
    const wrapper = page.getByTestId(`component-${type}`)
    await expect(wrapper).toBeVisible()
    for (const dark of [false, true]) {
      await setDarkMode(page, dark)
      await settleForSnapshot(page)
      await expect(wrapper).toHaveScreenshot(`${category}-${type}-${dark ? 'dark' : 'light'}.png`)
    }
  }
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES: component-type baselines', () => {
  requireSnapshotGate()

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-001: every interactive type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each interactive type (button, badge, alert, link, button-group) is opened
      // THEN: its wrapper's accessible structure equals the committed baseline
      await expectCategoryStructure(page, 'interactive')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-002: every form-control type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each form-control type (date-picker, field, input, radio-group, switch, …) is opened
      // THEN: each control's role, label and state equal the committed baseline
      await expectCategoryStructure(page, 'form-controls')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-003: every data type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each data type (calendar, chart, form) is opened and its island has hydrated
      // THEN: its accessible structure equals the committed baseline
      await expectCategoryStructure(page, 'data')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-004: every layout type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each layout type (card, container, flex, grid, sidebar, …) is opened
      // THEN: its accessible structure equals the committed baseline
      await expectCategoryStructure(page, 'layout')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-005: every content type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each content type (audio, code, icon, iframe, image, text, toc, video, …) is opened
      // THEN: its accessible structure equals the committed baseline
      await expectCategoryStructure(page, 'content')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-006: every display type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each display type (empty, item, scroll-area, table, timeline) is opened
      // THEN: its accessible structure equals the committed baseline
      await expectCategoryStructure(page, 'display')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-007: every navigation type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each navigation type (breadcrumb, context-menu, pagination) is opened
      // THEN: its landmark, links and current-page state equal the committed baseline
      await expectCategoryStructure(page, 'navigation')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-008: every overlay type matches its committed accessible-structure baseline at rest',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each overlay type (dialog, hover-card, toast, tooltip) is opened, its trigger at rest
      // THEN: its accessible structure equals the committed baseline
      await expectCategoryStructure(page, 'overlays')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-009: every feedback type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each feedback type (progress, skeleton, spinner) is opened
      // THEN: its role and value equal the committed baseline
      await expectCategoryStructure(page, 'feedback')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-010: every structural type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each structural type (separator, spacer) is opened
      // THEN: its accessible structure equals the committed baseline
      await expectCategoryStructure(page, 'structural')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-011: every specialty type matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the reference app with no design override
      await startServerWithSchema(designSystemReferenceApp)
      // WHEN: each specialty type (comments, file-upload, language-switcher, number-input, …) is opened
      // THEN: its accessible structure equals the committed baseline
      await expectCategoryStructure(page, 'specialty')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-REGRESSION: every component type matches its structure and pixel baselines, category by category',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // Sixty types, each opened three times (structure, light, dark), serially.
      test.setTimeout(900_000)

      // GIVEN: the reference app, mounted once for every category
      await test.step('Setup: mount the reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-001: interactive', async () => {
        await expectCategoryStructure(page, 'interactive')
        await expectCategoryPixels(page, 'interactive')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-002: form-controls', async () => {
        await expectCategoryStructure(page, 'form-controls')
        await expectCategoryPixels(page, 'form-controls')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-003: data', async () => {
        await expectCategoryStructure(page, 'data')
        await expectCategoryPixels(page, 'data')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-004: layout', async () => {
        await expectCategoryStructure(page, 'layout')
        await expectCategoryPixels(page, 'layout')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-005: content', async () => {
        await expectCategoryStructure(page, 'content')
        await expectCategoryPixels(page, 'content')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-006: display', async () => {
        await expectCategoryStructure(page, 'display')
        await expectCategoryPixels(page, 'display')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-007: navigation', async () => {
        await expectCategoryStructure(page, 'navigation')
        await expectCategoryPixels(page, 'navigation')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-008: overlays', async () => {
        await expectCategoryStructure(page, 'overlays')
        await expectCategoryPixels(page, 'overlays')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-009: feedback', async () => {
        await expectCategoryStructure(page, 'feedback')
        await expectCategoryPixels(page, 'feedback')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-010: structural', async () => {
        await expectCategoryStructure(page, 'structural')
        await expectCategoryPixels(page, 'structural')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-011: specialty', async () => {
        await expectCategoryStructure(page, 'specialty')
        await expectCategoryPixels(page, 'specialty')
      })
    }
  )
})
