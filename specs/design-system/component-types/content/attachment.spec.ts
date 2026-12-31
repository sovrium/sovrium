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
 * E2E specs for the `attachment` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT-ATTACHMENT
 * Reference: shadcn/ui Attachment
 * Source: src/domain/models/app/pages/components/component-types/content/attachment.ts
 *
 * A file shown as a chip: its icon or thumbnail, its name, its size, and a
 * link to open it once it is ready. These specs cover the default icon chip,
 * the image thumbnail, the upload states and the two orientations, and the
 * refusal of a thumbnail with nothing to draw.
 *
 * Every rendering criterion reads roles, accessible names and `data-state`,
 * never a class name: the chip is restyled by the design-system port, and its
 * contract is what a reader and a screen reader get from it.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-attachment-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The attachment component type' },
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

const signedContract = {
  type: 'attachment',
  name: 'signed-contract-2026.pdf',
  description: 'PDF, 2.4 MB',
  href: '/files/contracts/signed-contract-2026.pdf',
  props: { 'data-testid': 'contract' },
}

const sitePhoto = {
  type: 'attachment',
  name: 'site-visit-photo.avif',
  description: 'Image, 860 KB',
  media: 'image',
  src: '/files/visits/site-visit-photo.avif',
  orientation: 'vertical',
  props: { 'data-testid': 'site-photo' },
}

const reportUploading = {
  type: 'attachment',
  name: 'quarterly-report.xlsx',
  description: 'Uploading',
  state: 'uploading',
  href: '/files/reports/quarterly-report.xlsx',
  props: { 'data-testid': 'report' },
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT-ATTACHMENT: attachment', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-001: should print the file name and description beside a decorative icon',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page showing the signed contract with no media declared
      await startServerWithSchema(buildApp([signedContract]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const chip = page.getByTestId('contract')

      // THEN: The name and the description are text a reader can select
      await expect(chip).toContainText('signed-contract-2026.pdf')
      await expect(chip).toContainText('PDF, 2.4 MB')

      // AND: The icon derived from the extension is drawn and kept out of the
      // accessibility tree, so the chip is announced by its words alone
      const icon = chip.locator('svg').first()
      await expect(icon).toBeVisible()
      await expect(icon).toHaveAttribute('aria-hidden', 'true')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-002: should make the chip a link named after the file when href is declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The signed contract with a download address
      await startServerWithSchema(buildApp([signedContract]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: One link carries the file name as its accessible name and points
      // at the declared address
      const link = page.getByRole('link', { name: /signed-contract-2026\.pdf/ })
      await expect(link).toHaveCount(1)
      await expect(link).toHaveAttribute('href', '/files/contracts/signed-contract-2026.pdf')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-003: should draw an image thumbnail as decoration and still print the name',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A site photo shown as a thumbnail
      await startServerWithSchema(buildApp([sitePhoto]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const chip = page.getByTestId('site-photo')

      // THEN: The thumbnail draws the declared source with an empty alt, so the
      // file is not announced twice …
      const thumbnail = chip.locator('img')
      await expect(thumbnail).toHaveAttribute('src', '/files/visits/site-visit-photo.avif')
      await expect(thumbnail).toHaveAttribute('alt', '')

      // … and the name is still printed: a picture alone does not name a file
      await expect(chip).toContainText('site-visit-photo.avif')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-004: should refuse an image attachment with no src and name the key',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A thumbnail chip with nothing to draw
      const config = buildApp([
        { type: 'attachment', name: 'floor-plan.avif', media: 'image', description: 'Image' },
      ])

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, naming `src`, rather than drawing an empty square
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toMatch(/\bsrc\b/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-005: should expose the state and offer no link for a file that is not done',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A finished contract and a report still uploading, both with an href
      await startServerWithSchema(buildApp([signedContract, reportUploading]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: Each chip carries its state as shadcn's state attribute
      await expect(page.getByTestId('contract')).toHaveAttribute('data-state', 'done')
      await expect(page.getByTestId('report')).toHaveAttribute('data-state', 'uploading')

      // AND: Only the finished file opens — the control proves links render at
      // all, so the absence below is not a renderer that draws no links
      await expect(page.getByRole('link', { name: /signed-contract-2026\.pdf/ })).toHaveCount(1)
      await expect(page.getByRole('link', { name: /quarterly-report\.xlsx/ })).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-006: should stack the media above the name when vertical, and set it beside the name by default',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A vertical photo chip and a horizontal contract chip
      await startServerWithSchema(buildApp([signedContract, sitePhoto]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: In the vertical chip the thumbnail ends above where the name begins
      const photo = page.getByTestId('site-photo')
      const thumbBox = await photo.locator('img').boundingBox()
      const photoNameBox = await photo.getByText('site-visit-photo.avif').boundingBox()
      expect((thumbBox?.y ?? 0) + (thumbBox?.height ?? 0)).toBeLessThanOrEqual(
        (photoNameBox?.y ?? 0) + 1
      )

      // AND: In the default chip the icon ends left of where the name begins
      const contract = page.getByTestId('contract')
      const iconBox = await contract.locator('svg').first().boundingBox()
      const contractNameBox = await contract.getByText('signed-contract-2026.pdf').boundingBox()
      expect((iconBox?.x ?? 0) + (iconBox?.width ?? 0)).toBeLessThanOrEqual(
        (contractNameBox?.x ?? 0) + 1
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-REGRESSION: an author lists a signed contract, a site photo and an upload in progress, and a reader opens only the files that are ready',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: a page listing three attachments', async () => {
        await startServerWithSchema(buildApp([signedContract, sitePhoto, reportUploading]))
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-001: name, description and a decorative icon', async () => {
        const chip = page.getByTestId('contract')
        await expect(chip).toContainText('signed-contract-2026.pdf')
        await expect(chip).toContainText('PDF, 2.4 MB')
        await expect(chip.locator('svg').first()).toHaveAttribute('aria-hidden', 'true')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-002: href makes a link named after the file', async () => {
        await expect(page.getByRole('link', { name: /signed-contract-2026\.pdf/ })).toHaveAttribute(
          'href',
          '/files/contracts/signed-contract-2026.pdf'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-003: a decorative thumbnail, and the name in text', async () => {
        const chip = page.getByTestId('site-photo')
        await expect(chip.locator('img')).toHaveAttribute('alt', '')
        await expect(chip).toContainText('site-visit-photo.avif')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-004: an image attachment with no src is refused', async () => {
        const result = await validateConfig(
          buildApp([
            { type: 'attachment', name: 'floor-plan.avif', media: 'image', description: 'Image' },
          ])
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toMatch(/\bsrc\b/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-005: the state is exposed and an unfinished file has no link', async () => {
        await expect(page.getByTestId('report')).toHaveAttribute('data-state', 'uploading')
        await expect(page.getByRole('link', { name: /quarterly-report\.xlsx/ })).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-006: a vertical chip stacks the media above the name', async () => {
        const photo = page.getByTestId('site-photo')
        const thumbBox = await photo.locator('img').boundingBox()
        const nameBox = await photo.getByText('site-visit-photo.avif').boundingBox()
        expect((thumbBox?.y ?? 0) + (thumbBox?.height ?? 0)).toBeLessThanOrEqual(
          (nameBox?.y ?? 0) + 1
        )
      })
    }
  )
})
