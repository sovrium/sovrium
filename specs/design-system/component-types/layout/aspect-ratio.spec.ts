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
import type { Locator } from '@playwright/test'

/**
 * E2E specs for the `aspect-ratio` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT-ASPECT-RATIO
 * Reference: shadcn/ui Aspect Ratio
 * Source: src/domain/models/app/pages/components/component-types/layout/aspect-ratio.ts
 *
 * The type frames one medium (an image, a video, an embed, a map or a QR
 * code) at a fixed width-to-height ratio. These specs render it at two widths,
 * check that its one child fills the frame, and pin the three refusals the
 * validator gives an author: a second child, a child that is not a medium, and
 * a frame with no ratio.
 *
 * A ratio is a claim about GEOMETRY, so the rendering criteria measure the
 * box. A frame that holds 16:9 at one width only is a fixed height that
 * happened to match, which is why `-001` measures at two widths.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-aspect-ratio-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The aspect-ratio component type' },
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

/** Width divided by height of a rendered box. */
const ratioOf = async (box: Locator): Promise<number> => {
  const rect = await box.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { width: r.width, height: r.height }
  })
  return rect.width / rect.height
}

const onboardingFrame = {
  type: 'aspect-ratio',
  ratio: '16/9',
  props: { 'data-testid': 'tour-frame' },
  children: [
    { type: 'image', props: { src: '/media/onboarding-tour.avif', alt: 'Onboarding tour' } },
  ],
}

const portraitFrame = {
  type: 'aspect-ratio',
  ratio: 1,
  props: { 'data-testid': 'portrait-frame' },
  children: [
    { type: 'image', props: { src: '/media/team/ada-lovelace.avif', alt: 'Ada Lovelace' } },
  ],
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT-ASPECT-RATIO: aspect-ratio', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-001: should draw a 16/9 ratio at a desktop and at a phone width',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page framing the onboarding tour at 16/9
      await startServerWithSchema(buildApp([onboardingFrame]))

      // WHEN: The page is opened on a desktop
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/kit')

      // THEN: The frame is 16/9 wide, to the pixel rounding of the box
      expect(await ratioOf(page.getByTestId('tour-frame'))).toBeCloseTo(16 / 9, 1)

      // WHEN: The same page is read at a phone width
      await page.setViewportSize({ width: 390, height: 844 })

      // THEN: The height followed the width, so the ratio is unchanged
      expect(await ratioOf(page.getByTestId('tour-frame'))).toBeCloseTo(16 / 9, 1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-002: should draw a square for a numeric ratio of 1',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A team portrait framed with the numeric spelling of a square
      await startServerWithSchema(buildApp([portraitFrame]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The frame is as tall as it is wide
      expect(await ratioOf(page.getByTestId('portrait-frame'))).toBeCloseTo(1, 1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-003: should fill the frame edge to edge with its one child',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The onboarding tour frame
      await startServerWithSchema(buildApp([onboardingFrame]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const frame = page.getByTestId('tour-frame')
      const media = frame.getByRole('img', { name: 'Onboarding tour' })

      // THEN: The image covers the frame — same width, same height — rather
      // than keeping its intrinsic size inside a box of the right shape
      const frameBox = await frame.boundingBox()
      const mediaBox = await media.boundingBox()
      expect(mediaBox?.width).toBeCloseTo(frameBox?.width ?? 0, 0)
      expect(mediaBox?.height).toBeCloseTo(frameBox?.height ?? 0, 0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-004: should refuse a frame holding two children and name its single child',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A frame an author tried to fill with a cover and its caption image
      const config = buildApp([
        {
          type: 'aspect-ratio',
          ratio: '4/3',
          children: [
            { type: 'image', props: { src: '/media/cover.avif', alt: 'Cover' } },
            { type: 'image', props: { src: '/media/cover-caption.avif', alt: 'Caption' } },
          ],
        },
      ])

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, naming the type and the one child it holds, so the
      // author moves the second image out instead of reading the union
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('aspect-ratio')
      expect(result.stderr).toMatch(/one child/i)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-005: should refuse a child that is not a medium and name that type',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A frame holding a paragraph, which reflows and has no shape
      const config = buildApp([
        {
          type: 'aspect-ratio',
          ratio: '16/9',
          children: [{ type: 'text', element: 'p', content: 'Welcome to the workspace tour' }],
        },
      ])

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, and the message names the rejected child type
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('aspect-ratio')
      expect(result.stderr).toMatch(/\btext\b/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-006: should refuse a frame declaring no ratio and name the key',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A frame with a child and no shape
      const config = buildApp([
        {
          type: 'aspect-ratio',
          children: [{ type: 'image', props: { src: '/media/cover.avif', alt: 'Cover' } }],
        },
      ])

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, naming the missing key: there is no default ratio.
      // The key is matched on its own, since the type name `aspect-ratio`
      // appears in any refusal of this component and would satisfy a bare
      // `ratio` substring whatever the message said
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toMatch(/(?<!aspect-)\bratio\b/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-REGRESSION: an author frames a video and a portrait in fixed shapes, and the shapes hold at two widths',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: a page with a 16/9 tour frame and a square portrait frame', async () => {
        await startServerWithSchema(buildApp([onboardingFrame, portraitFrame]))
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-001: 16/9 holds at a desktop and a phone width', async () => {
        expect(await ratioOf(page.getByTestId('tour-frame'))).toBeCloseTo(16 / 9, 1)
        await page.setViewportSize({ width: 390, height: 844 })
        expect(await ratioOf(page.getByTestId('tour-frame'))).toBeCloseTo(16 / 9, 1)
        await page.setViewportSize({ width: 1280, height: 800 })
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-002: a numeric ratio of 1 is a square', async () => {
        expect(await ratioOf(page.getByTestId('portrait-frame'))).toBeCloseTo(1, 1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-003: the child fills the frame', async () => {
        const frame = page.getByTestId('tour-frame')
        const frameBox = await frame.boundingBox()
        const mediaBox = await frame.getByRole('img', { name: 'Onboarding tour' }).boundingBox()
        expect(mediaBox?.width).toBeCloseTo(frameBox?.width ?? 0, 0)
        expect(mediaBox?.height).toBeCloseTo(frameBox?.height ?? 0, 0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-004: two children are refused', async () => {
        const result = await validateConfig(
          buildApp([
            {
              type: 'aspect-ratio',
              ratio: '4/3',
              children: [
                { type: 'image', props: { src: '/media/cover.avif', alt: 'Cover' } },
                { type: 'image', props: { src: '/media/cover-caption.avif', alt: 'Caption' } },
              ],
            },
          ])
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toMatch(/one child/i)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-005: a child that is not a medium is refused', async () => {
        const result = await validateConfig(
          buildApp([
            {
              type: 'aspect-ratio',
              ratio: '16/9',
              children: [{ type: 'text', element: 'p', content: 'Welcome to the workspace tour' }],
            },
          ])
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toMatch(/\btext\b/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-006: a frame with no ratio is refused', async () => {
        const result = await validateConfig(
          buildApp([
            {
              type: 'aspect-ratio',
              children: [{ type: 'image', props: { src: '/media/cover.avif', alt: 'Cover' } }],
            },
          ])
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toMatch(/(?<!aspect-)\bratio\b/)
      })
    }
  )
})
