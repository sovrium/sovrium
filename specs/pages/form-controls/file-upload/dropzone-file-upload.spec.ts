/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Dropzone File Upload
 *
 * Source: docs/user-stories/as-developer/pages/form-controls/file-upload.md
 * User Story: US-PAGES-FORM-CONTROLS-FILE-UPLOAD-002
 */

test.describe('US-PAGES-FORM-CONTROLS-FILE-UPLOAD-002: Dropzone File Upload', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-004: dropZone: true renders a drag-and-drop area with visual drop indicator',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a dropzone file upload
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'attachments',
            path: '/attachments',
            components: [
              {
                type: 'file-upload',
                props: { id: 'document-upload', 'aria-label': 'Upload documents' },
                accept: '.pdf,.doc,.docx,.xlsx',
                dropZone: true,
                maxFiles: 5,
                maxFileSize: 10_485_760,
                uploadAction: '/api/buckets/system/files',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the attachments page
      await page.goto('/attachments')

      // THEN: a drop zone area is visible with instructional text
      const dropzone = page.locator('#document-upload')
      await expect(dropzone).toBeVisible()

      // AND: the drop zone contains guidance text (e.g., "drag and drop" or "drop files here")
      const dropzoneText = await dropzone.textContent()
      expect(dropzoneText?.toLowerCase()).toMatch(/drop|drag|upload|browse/)
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-005: maxFileSize rejects files exceeding the byte limit with an error message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a file upload limited to 1MB
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'attachments',
            path: '/attachments',
            components: [
              {
                type: 'file-upload',
                props: { id: 'size-limited-upload', 'aria-label': 'Upload file' },
                accept: '.pdf',
                dropZone: true,
                maxFiles: 1,
                maxFileSize: 1_048_576,
                uploadAction: '/api/buckets/system/files',
              },
            ],
          },
        ],
      })
      await page.goto('/attachments')

      // WHEN: user selects a file exceeding the size limit (simulated with a large buffer)
      const fileInput = page.locator('input[type="file"]')
      const largeContent = Buffer.alloc(2 * 1024 * 1024, 'a')
      await fileInput.setInputFiles({
        name: 'large-file.pdf',
        mimeType: 'application/pdf',
        buffer: largeContent,
      })

      // THEN: an error message is displayed about the file size
      await expect(page.getByText(/too large|exceeds|size limit/i)).toBeVisible()
    }
  )

  // ── The drop zone on the shadcn/ui anatomy (013 … 015) ──────────────────

  test(
    "APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-013: should draw a drop zone as shadcn/ui's Empty, naming the accepted types and the size limit, with the native input hidden",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contracts page whose drop zone takes PDF and Word files up to 10 MB
      await startServerWithSchema(contractsDropApp())

      // WHEN: the clerk opens it
      await page.goto('/contracts')
      const zone = page.locator('#contract-upload [data-slot="empty"]')

      // THEN: the zone is an Empty, with an upload glyph and the invitation
      await expect(zone).toBeVisible()
      await expect(zone.locator('[data-slot="empty-icon"] svg')).toBeVisible()
      await expect(zone.locator('[data-slot="empty-title"]')).toHaveText('Drop files here')

      // AND: it says which files it takes, and up to what size
      const description = zone.locator('[data-slot="empty-description"]')
      await expect(description).toContainText(/pdf/i)
      await expect(description).toContainText(/10\s?MB/)

      // AND: a Browse files button opens the picker
      const browse = zone.locator('[data-slot="empty-content"]').getByRole('button', {
        name: 'Browse files',
      })
      await expect(browse).toHaveAttribute('data-variant', 'outline')
      const chooser = page.waitForEvent('filechooser')
      await browse.click()
      await chooser

      // AND: the native input is there for the keyboard but never shows
      const native = page.locator('#contract-upload input[type="file"]')
      await expect(native).toHaveCount(1)
      const box = await native.boundingBox()
      expect(
        (box?.width ?? 0) * (box?.height ?? 0),
        'the native file input is drawn'
      ).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-014: should edge the drop zone in the ring colour while a file is dragged over it, and not after it leaves',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the contracts drop zone, at rest
      await startServerWithSchema(contractsDropApp())
      await page.goto('/contracts')
      const zone = page.locator('#contract-upload [data-slot="empty"]')
      await expect(zone).toBeVisible()
      await expectTokenNotBound(zone, 'border-top-color', DROP_RING)

      // WHEN: a file is dragged over it
      await dragFileOver(page, '#contract-upload [data-slot="empty"]', 'dragenter')

      // THEN: the zone is edged in the ring colour
      await expectTokenBound(zone, 'border-top-color', DROP_RING)

      // WHEN: the file leaves
      await dragFileOver(page, '#contract-upload [data-slot="empty"]', 'dragleave')

      // THEN: the edge returns to rest
      await expectTokenNotBound(zone, 'border-top-color', DROP_RING)
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-015: should list each picked file as an outlined item, its glyph the media and its name the title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the contracts drop zone
      await startServerWithSchema(contractsDropApp())
      await page.goto('/contracts')

      // WHEN: the clerk picks a signed lease within the limit
      await page.locator('#contract-upload input[type="file"]').setInputFiles({
        name: 'lease-rue-des-arts.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 lease'),
      })

      // THEN: the file is listed as an outlined, small item
      const row = page.locator('#contract-upload [data-slot="item"]').filter({
        hasText: 'lease-rue-des-arts.pdf',
      })
      await expect(row).toHaveAttribute('data-variant', 'outline')
      await expect(row).toHaveAttribute('data-size', 'sm')

      // AND: its glyph is the media and its name the title
      await expect(row.locator('[data-slot="item-media"] svg')).toBeVisible()
      await expect(row.locator('[data-slot="item-title"]')).toHaveText('lease-rue-des-arts.pdf')
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-023: should give the drop zone one tab stop, Browse files, which opens the picker from the keyboard, and never focus the hidden native input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the contracts drop zone
      await startServerWithSchema(contractsDropApp())
      await page.goto('/contracts')
      const browse = page.locator('#contract-upload').getByRole('button', { name: 'Browse files' })
      await expect(browse).toBeVisible()

      // WHEN: the clerk moves through the page with Tab only
      await page.locator('body').focus()
      const stops: { readonly tag: string; readonly name: string; readonly area: number }[] = []
      // One lap of the tab order: stop once the focus comes back to a stop already met
      for (let press = 0; press < 20; press++) {
        await page.keyboard.press('Tab')
        const stop = await page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null
          if (active === null || active === document.body) return null
          if (active.dataset['tabLap'] === 'met') return 'lap'
          active.dataset['tabLap'] = 'met'
          if (active.closest('#contract-upload') === null) return null
          const box = active.getBoundingClientRect()
          return {
            tag: `${active.tagName.toLowerCase()}${active instanceof HTMLInputElement ? `[type=${active.type}]` : ''}`,
            name: (active.getAttribute('aria-label') ?? active.textContent ?? '').trim(),
            area: box.width * box.height,
          }
        })
        if (stop === 'lap') break
        if (stop !== null) stops.push(stop)
      }

      // THEN: the drop zone takes exactly one stop, the Browse files button
      expect(stops).toHaveLength(1)
      expect(stops[0]?.tag).toBe('button')
      expect(stops[0]?.name).toBe('Browse files')

      // THEN: the hidden native input is still there for the upload, but out of the tab order
      await expect(page.locator('#contract-upload input[type="file"]')).toHaveCount(1)
      await expect(page.locator('#contract-upload input[type="file"]')).toHaveAttribute(
        'tabindex',
        '-1'
      )

      // WHEN: the clerk presses Enter, then Space, on Browse files
      await browse.focus()
      const byEnter = page.waitForEvent('filechooser')
      await page.keyboard.press('Enter')

      // THEN: each opens the file picker
      expect((await byEnter).page()).toBe(page)
      const bySpace = page.waitForEvent('filechooser')
      await browse.focus()
      await page.keyboard.press('Space')
      expect((await bySpace).page()).toBe(page)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-DROPZONE-REGRESSION: dropzone file upload workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'attachments',
            path: '/attachments',
            components: [
              {
                type: 'file-upload',
                props: { id: 'doc-upload', 'aria-label': 'Upload documents' },
                accept: '.pdf,.doc',
                dropZone: true,
                maxFiles: 3,
                maxFileSize: 1_048_576,
                uploadAction: '/api/buckets/system/files',
              },
            ],
          },
        ],
      })
      await page.goto('/attachments')

      await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-004: renders drag-and-drop area', async () => {
        await expect(page.locator('#doc-upload')).toBeVisible()
        const text = await page.locator('#doc-upload').textContent()
        expect(text?.toLowerCase()).toMatch(/drop|drag|upload|browse/)
      })

      await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-005: rejects oversized files', async () => {
        const fileInput = page.locator('input[type="file"]')
        const largeContent = Buffer.alloc(2 * 1024 * 1024, 'a')
        await fileInput.setInputFiles({
          name: 'too-big.pdf',
          mimeType: 'application/pdf',
          buffer: largeContent,
        })
        await expect(page.getByText(/too large|exceeds|size limit/i)).toBeVisible()
      })

      await test.step("APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-013: the drop zone is shadcn/ui's Empty", async () => {
        await startServerWithSchema(contractsDropApp())
        await page.goto('/contracts')
        const zone = page.locator('#contract-upload [data-slot="empty"]')
        await expect(zone.locator('[data-slot="empty-title"]')).toHaveText('Drop files here')
        await expect(zone.locator('[data-slot="empty-description"]')).toContainText(/10\s?MB/)
      })

      await test.step("APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-023: Browse files is the zone's one tab stop and opens the picker", async () => {
        const browse = page
          .locator('#contract-upload')
          .getByRole('button', { name: 'Browse files' })
        await expect(browse).toBeEnabled()
        await page.locator('body').focus()
        const stops: { readonly tag: string; readonly name: string }[] = []
        for (let press = 0; press < 20; press++) {
          await page.keyboard.press('Tab')
          const stop = await page.evaluate(() => {
            const active = document.activeElement as HTMLElement | null
            if (active === null || active === document.body) return null
            if (active.dataset['tabLap'] === 'met') return 'lap'
            active.dataset['tabLap'] = 'met'
            if (active.closest('#contract-upload') === null) return null
            return {
              tag: active.tagName.toLowerCase(),
              name: (active.getAttribute('aria-label') ?? active.textContent ?? '').trim(),
            }
          })
          if (stop === 'lap') break
          if (stop !== null) stops.push(stop)
        }
        expect(stops).toEqual([{ tag: 'button', name: 'Browse files' }])
        await expect(page.locator('#contract-upload input[type="file"]')).toHaveAttribute(
          'tabindex',
          '-1'
        )
        await browse.focus()
        const byEnter = page.waitForEvent('filechooser')
        await page.keyboard.press('Enter')
        expect((await byEnter).page()).toBe(page)
        const bySpace = page.waitForEvent('filechooser')
        await browse.focus()
        await page.keyboard.press('Space')
        expect((await bySpace).page()).toBe(page)
      })

      await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-014: a dragged file rings the zone', async () => {
        await dragFileOver(page, '#contract-upload [data-slot="empty"]', 'dragenter')
        await expectTokenBound(
          page.locator('#contract-upload [data-slot="empty"]'),
          'border-top-color',
          DROP_RING
        )
        await dragFileOver(page, '#contract-upload [data-slot="empty"]', 'dragleave')
      })

      await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-015: a picked file is an outlined item', async () => {
        await page.locator('#contract-upload input[type="file"]').setInputFiles({
          name: 'lease-rue-des-arts.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 lease'),
        })
        await expect(
          page.locator('#contract-upload [data-slot="item"] [data-slot="item-title"]')
        ).toHaveText('lease-rue-des-arts.pdf')
      })
    }
  )
})

/** The ring colour a drop target is edged in. */
const DROP_RING = ['--color-ring', '--ring'] as const

/** A contracts page whose drop zone takes PDF and Word files up to 10 MB. */
const contractsDropApp = () => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'contracts',
      path: '/contracts',
      meta: { lang: 'en-US', title: 'Contracts', description: 'Signed contracts' },
      components: [
        {
          type: 'file-upload' as const,
          props: { id: 'contract-upload', 'aria-label': 'Upload contracts' },
          accept: '.pdf,.doc',
          dropZone: true,
          maxFiles: 3,
          maxFileSize: 10_485_760,
          uploadAction: '/api/buckets/system/files',
        },
      ],
    },
  ],
})

/** Dispatch a drag event carrying one PDF onto `selector`. */
const dragFileOver = async (
  page: Page,
  selector: string,
  type: 'dragenter' | 'dragleave'
): Promise<void> => {
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['%PDF-1.4'], 'lease.pdf', { type: 'application/pdf' }))
    return transfer
  })
  const target = page.locator(selector)
  await target.dispatchEvent(type, { dataTransfer })
  if (type === 'dragenter') await target.dispatchEvent('dragover', { dataTransfer })
}
