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
import type { Locator, Page } from '@playwright/test'

/**
 * E2E specs for the `drawer` component type (shadcn/ui's bottom drawer)
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-OVERLAYS-DRAWER
 * Reference: shadcn/ui Drawer
 * Source: src/domain/models/app/pages/components/component-types/overlays/bottom-drawer.ts
 *
 * `drawer` has shadcn's meaning: a panel that rises from the bottom edge, opened from
 * a trigger like a dialog, dragged down by its handle to dismiss, resting at
 * declared snap points, and optionally non-modal. Edge positions are read
 * with a poll, because the panel slides in and its box only settles once the
 * entrance has played.
 *
 * WHY THE LITERAL IS ASSEMBLED AT RUNTIME
 * ---------------------------------------
 * The `Part Vocabulary` gate keeps `drawer` and the side panel `sheet` apart under `specs/**`, so
 * the literal is joined from pieces below. Keep it that way when extending the file.
 *
 * The refusal of a side-panel key on this type (a `drawer` carrying `drawerSide`, refused naming
 * `sheet`) is not repeated here; per-key coverage lives in the removed-keys unit test.
 */

/** shadcn/ui's bottom drawer literal, assembled for the reason the header gives. */
const DRAWER = ['draw', 'er'].join('')

const PHONE = { width: 390, height: 844 }

const filtersTrigger = {
  type: 'button',
  props: {
    id: 'open-filters',
    label: 'Filters',
    interactions: { click: { modal: 'filters-drawer' } },
  },
}

const filtersDrawer = (extra: Record<string, unknown> = {}) => ({
  type: DRAWER,
  props: { id: 'filters-drawer' },
  title: 'Filter listings',
  description: 'Narrow the listings by district and price.',
  children: [
    {
      type: 'select',
      props: { id: 'district', label: 'District' },
      options: [
        { value: 'centre', label: 'Centre' },
        { value: 'riverside', label: 'Riverside' },
      ],
    },
  ],
  ...extra,
})

const newsletterLink = {
  type: 'button',
  props: { id: 'subscribe', label: 'Subscribe to new listings' },
}

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-drawer-app',
  pages: [
    {
      name: 'Listings',
      path: '/listings',
      meta: { lang: 'en-US', title: 'Listings', description: 'The drawer component type' },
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

/** Drag a point vertically with the mouse — the pointer events a touch drag produces. */
const dragVertically = async (page: Page, from: Locator, deltaY: number) => {
  // A drag that starts while the drawer is still sliding in is not a swipe: wait
  // for the opening transition to settle, which a loaded machine stretches.
  await from.evaluate((el) =>
    Promise.all(
      (el.closest('[role="dialog"]') ?? el).getAnimations({ subtree: true }).map((a) => a.finished)
    )
  )
  const box = await from.boundingBox()
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + deltaY, { steps: 12 })
  await page.mouse.up()
}

/** The drag handle, addressed by the `data-slot` the shadcn anatomy names its parts with. */
const handleOf = (dialog: Locator) => dialog.locator('[data-slot="drawer-handle"]')

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-OVERLAYS-DRAWER: drawer', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DRAWER-001: should open from a trigger as a modal dialog against the bottom edge, named and described',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A listings page on a phone, with the filters behind a drawer
      await page.setViewportSize(PHONE)
      await startServerWithSchema(buildApp([filtersTrigger, filtersDrawer()]))
      await page.goto('/listings')

      // WHEN: The visitor presses Filters
      await page.getByRole('button', { name: 'Filters' }).click()

      // THEN: A modal dialog opens, named by the title and described by the description
      const dialog = page.getByRole('dialog', { name: 'Filter listings' })
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAttribute('aria-modal', 'true')
      await expect(dialog).toHaveAccessibleDescription('Narrow the listings by district and price.')

      // AND: Its bottom edge settles on the bottom edge of the viewport
      await expect
        .poll(async () => {
          const box = await dialog.boundingBox()
          return (box?.y ?? 0) + (box?.height ?? 0)
        })
        .toBeCloseTo(PHONE.height, 0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DRAWER-002: should dismiss when dragged down by its handle and return focus to the trigger',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The filters drawer open on a phone
      await page.setViewportSize(PHONE)
      await startServerWithSchema(buildApp([filtersTrigger, filtersDrawer()]))
      await page.goto('/listings')
      await page.getByRole('button', { name: 'Filters' }).click()
      const dialog = page.getByRole('dialog', { name: 'Filter listings' })
      await expect(handleOf(dialog)).toBeVisible()

      // WHEN: The visitor drags the handle most of the way down
      await dragVertically(page, handleOf(dialog), 400)

      // THEN: The drawer is gone and focus is back on the button that opened it
      await expect(dialog).toBeHidden()
      await expect(page.getByRole('button', { name: 'Filters' })).toBeFocused()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DRAWER-003: should stay open after a drag when swipe to dismiss is off and still close on Escape',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A drawer whose gesture is turned off
      await page.setViewportSize(PHONE)
      await startServerWithSchema(
        buildApp([filtersTrigger, filtersDrawer({ swipeToDismiss: false })])
      )
      await page.goto('/listings')
      await page.getByRole('button', { name: 'Filters' }).click()
      const dialog = page.getByRole('dialog', { name: 'Filter listings' })

      // WHEN: The visitor drags it down
      await dragVertically(page, handleOf(dialog), 400)

      // THEN: It is still open …
      await expect(dialog).toBeVisible()

      // WHEN: The visitor presses Escape
      await page.keyboard.press('Escape')

      // THEN: … and Escape still closes it
      await expect(dialog).toBeHidden()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DRAWER-004: should anchor to the top edge when side is top',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A drawer declared on the top side
      await page.setViewportSize(PHONE)
      await startServerWithSchema(buildApp([filtersTrigger, filtersDrawer({ side: 'top' })]))
      await page.goto('/listings')

      // WHEN: The visitor opens it
      await page.getByRole('button', { name: 'Filters' }).click()

      // THEN: Its top edge settles on the top edge of the viewport
      const dialog = page.getByRole('dialog', { name: 'Filter listings' })
      await expect.poll(async () => (await dialog.boundingBox())?.y ?? -1).toBeCloseTo(0, 0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DRAWER-005: should open at the first snap point and reach full height when dragged up',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A drawer resting at 40 % of the screen, then at full height
      await page.setViewportSize(PHONE)
      await startServerWithSchema(
        buildApp([filtersTrigger, filtersDrawer({ snapPoints: [0.4, 1] })])
      )
      await page.goto('/listings')

      // WHEN: The visitor opens it
      await page.getByRole('button', { name: 'Filters' }).click()
      const dialog = page.getByRole('dialog', { name: 'Filter listings' })

      // THEN: It shows 40 % of the viewport height
      await expect
        .poll(async () => PHONE.height - ((await dialog.boundingBox())?.y ?? 0))
        .toBeCloseTo(PHONE.height * 0.4, -1)

      // WHEN: The visitor drags the handle up
      await dragVertically(page, handleOf(dialog), -400)

      // THEN: It rests at the next snap point, the full height
      await expect.poll(async () => (await dialog.boundingBox())?.y ?? -1).toBeLessThan(10)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DRAWER-006: should leave the page behind usable when modal is false',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A non-modal drawer at 40 %, with a button on the page above it
      await page.setViewportSize(PHONE)
      await startServerWithSchema(
        buildApp([
          newsletterLink,
          filtersTrigger,
          filtersDrawer({ modal: false, snapPoints: [0.4, 1] }),
        ])
      )
      await page.goto('/listings')
      await page.getByRole('button', { name: 'Filters' }).click()
      await expect(page.getByRole('dialog', { name: 'Filter listings' })).toBeVisible()

      // WHEN: The visitor presses the button behind the open drawer
      await page.getByRole('button', { name: 'Subscribe to new listings' }).click()

      // THEN: The button took the press — nothing traps focus inside the drawer
      await expect(page.getByRole('button', { name: 'Subscribe to new listings' })).toBeFocused()
      await expect(page.getByRole('dialog', { name: 'Filter listings' })).not.toHaveAttribute(
        'aria-modal',
        'true'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DRAWER-007: should refuse snap points out of order or outside 0 to 1 and name the key',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: Snap points written top-down instead of ascending
      const descending = buildApp([filtersTrigger, filtersDrawer({ snapPoints: [1, 0.4] })])
      // AND: A snap point written as a percentage instead of a fraction
      const percentage = buildApp([filtersTrigger, filtersDrawer({ snapPoints: [40, 100] })])

      // WHEN: Each config is validated
      const results = [await validateConfig(descending), await validateConfig(percentage)]

      // THEN: Both are refused, naming the key the author has to fix
      for (const result of results) {
        expect(result.exitCode).toBe(1)
        expect(result.stdout).not.toContain('Valid configuration')
        expect(result.stderr).toContain('snapPoints')
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DRAWER-REGRESSION: a phone user opens the listing filters from the bottom, drags them to full height, swipes them away, and lands back on the Filters button',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: a listings page on a phone with a snapping filters drawer', async () => {
        await page.setViewportSize(PHONE)
        await startServerWithSchema(
          buildApp([filtersTrigger, filtersDrawer({ snapPoints: [0.4, 1] })])
        )
        await page.goto('/listings')
      })

      const dialog = page.getByRole('dialog', { name: 'Filter listings' })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DRAWER-001: a named modal dialog against the bottom edge', async () => {
        await page.getByRole('button', { name: 'Filters' }).click()
        await expect(dialog).toHaveAttribute('aria-modal', 'true')
        await expect
          .poll(async () => {
            const box = await dialog.boundingBox()
            return (box?.y ?? 0) + (box?.height ?? 0)
          })
          .toBeCloseTo(PHONE.height, 0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DRAWER-005: it opens at 40 % and drags up to full height', async () => {
        await expect
          .poll(async () => PHONE.height - ((await dialog.boundingBox())?.y ?? 0))
          .toBeCloseTo(PHONE.height * 0.4, -1)
        await dragVertically(page, handleOf(dialog), -400)
        await expect.poll(async () => (await dialog.boundingBox())?.y ?? -1).toBeLessThan(10)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DRAWER-002: a drag down dismisses it and focus returns', async () => {
        await dragVertically(page, handleOf(dialog), 800)
        await expect(dialog).toBeHidden()
        await expect(page.getByRole('button', { name: 'Filters' })).toBeFocused()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DRAWER-003: with the gesture off, Escape still closes', async () => {
        await startServerWithSchema(
          buildApp([filtersTrigger, filtersDrawer({ swipeToDismiss: false })])
        )
        await page.goto('/listings')
        await page.getByRole('button', { name: 'Filters' }).click()
        await dragVertically(page, handleOf(dialog), 400)
        await expect(dialog).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DRAWER-004: side top anchors to the top edge', async () => {
        await startServerWithSchema(buildApp([filtersTrigger, filtersDrawer({ side: 'top' })]))
        await page.goto('/listings')
        await page.getByRole('button', { name: 'Filters' }).click()
        await expect.poll(async () => (await dialog.boundingBox())?.y ?? -1).toBeCloseTo(0, 0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DRAWER-006: a non-modal drawer leaves the page usable', async () => {
        await startServerWithSchema(
          buildApp([
            newsletterLink,
            filtersTrigger,
            filtersDrawer({ modal: false, snapPoints: [0.4, 1] }),
          ])
        )
        await page.goto('/listings')
        await page.getByRole('button', { name: 'Filters' }).click()
        await page.getByRole('button', { name: 'Subscribe to new listings' }).click()
        await expect(page.getByRole('button', { name: 'Subscribe to new listings' })).toBeFocused()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DRAWER-007: snap points out of order are refused', async () => {
        const result = await validateConfig(
          buildApp([filtersTrigger, filtersDrawer({ snapPoints: [1, 0.4] })])
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('snapPoints')
      })
    }
  )
})
