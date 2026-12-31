/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/** A minimal, genuinely decodable 1x1 PNG, for the uploads that really post. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/**
 * E2E Tests for Basic File Upload Button
 *
 * Source: docs/user-stories/as-developer/pages/form-controls/file-upload.md
 * User Story: US-PAGES-FORM-CONTROLS-FILE-UPLOAD-001
 */

/** A bucket page whose toolbar holds a search box and a compact upload into a public bucket. */
const compactUploadToolbarApp: AppEncoded = {
  name: 'file-upload-compact-app',
  buckets: [{ name: 'contracts', public: true, permissions: { upload: 'all' } }],
  pages: [
    {
      id: '1',
      name: 'contracts',
      path: '/contracts',
      meta: { lang: 'en-US', title: 'Contracts', description: 'Signed contracts' },
      components: [
        {
          type: 'container',
          element: 'div',
          props: {
            role: 'toolbar',
            'aria-label': 'Contract controls',
            className: 'flex items-center gap-2',
          },
          children: [
            {
              type: 'search-input',
              placeholder: 'Search contracts',
              props: { 'aria-label': 'Search contracts', className: 'h-8 w-[250px]' },
              publishes: { bindTo: 'contracts', param: 'q' },
            },
            {
              type: 'file-upload',
              compact: true,
              props: { id: 'contract-upload', label: 'Upload' },
              maxFiles: 1,
              uploadAction: '/api/buckets/contracts/files',
            },
          ],
        },
      ],
    },
  ],
}

/** The same toolbar, its compact upload declaring a failure toast that names the file. */
const compactUploadWithFailureToastApp: AppEncoded = {
  name: 'file-upload-compact-retry-app',
  buckets: [{ name: 'contracts', public: true, permissions: { upload: 'all' } }],
  pages: [
    {
      id: '1',
      name: 'contracts',
      path: '/contracts',
      meta: { lang: 'en-US', title: 'Contracts', description: 'Signed contracts' },
      components: [
        {
          type: 'container',
          element: 'div',
          props: {
            role: 'toolbar',
            'aria-label': 'Contract controls',
            className: 'flex items-center gap-2',
          },
          children: [
            {
              type: 'file-upload',
              compact: true,
              props: { id: 'contract-upload', label: 'Upload' },
              maxFiles: 1,
              uploadAction: '/api/buckets/contracts/files',
              onError: {
                type: 'toast',
                variant: 'destructive',
                message: 'Couldn’t upload {file}.',
              },
            },
          ],
        },
      ],
    },
  ],
}

/**
 * A French meter-reading page: a search box, then an upload of up to three
 * meter photos without a drop zone and without a label of its own. `renamed`
 * goes into the French catalogue, to reword the engine's strings.
 */
const meterPhotoUploadApp = (renamed: Readonly<Record<string, string>> = {}): AppEncoded => ({
  name: 'releves-compteurs-upload',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
    translations: { fr: { ...renamed } },
  },
  buckets: [{ name: 'releves', public: true, permissions: { upload: 'all' } }],
  pages: [
    {
      id: '1',
      name: 'releves',
      path: '/releves',
      meta: { lang: 'fr-FR', title: 'Relevés', description: 'Photos des compteurs relevés' },
      components: [
        {
          type: 'search-input',
          scope: 'page',
          placeholder: 'Rechercher un relevé',
          props: { 'aria-label': 'Rechercher un relevé' },
        },
        {
          type: 'file-upload',
          props: { id: 'photo-compteur' },
          accept: 'image/*',
          maxFiles: 3,
          uploadAction: '/api/buckets/releves/files',
        },
      ],
    },
  ],
})

test.describe('US-PAGES-FORM-CONTROLS-FILE-UPLOAD-001: Basic File Upload Button', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-001: type: file-upload renders a clickable upload button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a basic file upload component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upload',
            path: '/upload',
            components: [
              {
                type: 'file-upload',
                props: { id: 'avatar-upload', 'aria-label': 'Upload avatar' },
                accept: 'image/*',
                maxFiles: 1,
                uploadAction: '/api/buckets/system/files',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the upload page
      await page.goto('/upload')

      // THEN: a clickable upload button or trigger is visible
      const uploadArea = page.locator('#avatar-upload')
      await expect(uploadArea).toBeVisible()

      // AND: clicking it opens the file dialog (file input exists)
      const fileInput = page.locator('#avatar-upload input[type="file"], input[type="file"]')
      await expect(fileInput).toBeAttached()
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-002: accept property restricts file types (e.g. image/*,.pdf)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a file upload that accepts only images
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upload',
            path: '/upload',
            components: [
              {
                type: 'file-upload',
                props: { id: 'image-upload', 'aria-label': 'Upload image' },
                accept: 'image/*',
                maxFiles: 3,
                uploadAction: '/api/buckets/system/files',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/upload')

      // THEN: the hidden file input has the accept attribute set
      const fileInput = page.locator('input[type="file"]')
      await expect(fileInput).toHaveAttribute('accept', 'image/*')
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-003: maxFiles limits the number of files that can be selected',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a file upload limited to 1 file
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upload',
            path: '/upload',
            components: [
              {
                type: 'file-upload',
                props: { id: 'single-upload', 'aria-label': 'Upload one file' },
                accept: '.pdf',
                maxFiles: 1,
                uploadAction: '/api/buckets/system/files',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/upload')

      // THEN: the file input does NOT have the multiple attribute (single file)
      const fileInput = page.locator('input[type="file"]')
      await expect(fileInput).not.toHaveAttribute('multiple', '')
    }
  )

  // ==========================================================================
  // THE LABEL, IN THE PAGE'S OWN LANGUAGE (-009)
  //
  // A `file-upload`'s trigger text is authored in `props.label`, and the island dispatcher must
  // read it after translation, so a `$t:` key reaches the button as the page language's word.
  //
  // The two assertions are a pair: the token must resolve, AND a label that is NOT a token must
  // survive untouched. Without the second, "strip anything starting with $" would pass.
  // ==========================================================================

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-009: a file-upload label written as a $t: key resolves in the page’s language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French app whose dictionary holds the trigger's label, and two
      // upload controls — one naming a key, one naming a literal
      await startServerWithSchema({
        name: 'file-upload-label-i18n-app',
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
          translations: { fr: { 'upload.change': 'Changer', 'upload.add': 'Ajouter' } },
        },
        pages: [
          {
            id: '1',
            name: 'profil',
            path: '/profil',
            meta: { lang: 'fr-FR', title: 'Profil', description: 'Photo de profil' },
            components: [
              {
                type: 'file-upload',
                props: { id: 'avatar-upload', label: '$t:upload.change' },
                accept: 'image/*',
                maxFiles: 1,
                uploadAction: '/api/buckets/system/files',
              },
              {
                // CONTROL: a plain literal must still render verbatim, so the rule cannot be "strip
                // anything that starts with $".
                type: 'file-upload',
                props: { id: 'doc-upload', label: 'Joindre un document' },
                accept: '.pdf',
                maxFiles: 1,
                uploadAction: '/api/buckets/system/files',
              },
            ],
          },
        ],
      })

      // WHEN: a French reader opens the page
      await page.goto('/profil')

      // THEN: the trigger says what the dictionary says.
      await expect(page.getByRole('button', { name: 'Changer' })).toBeVisible()

      // AND: the raw token reached nothing. A reader seeing `$t:upload.change`
      // on a button is the visible failure, and it is what an unresolved key
      // looks like on a page nobody proof-read.
      await expect(page.locator('#avatar-upload')).not.toContainText('$t:')

      // AND — THE CONTROL: a literal label is untouched, so resolving the key by deleting anything
      // token-shaped is excluded.
      await expect(page.getByRole('button', { name: 'Joindre un document' })).toBeVisible()
    }
  )

  // ==========================================================================
  // THE TRIGGER WORKS WITHOUT AN AUTHOR `id` (-016, -017)
  //
  // Without a drop zone, the visible trigger is a `<label>` drawn as an outline
  // button, beside the native input rather than around it. It reaches the input only through `for`,
  // so an upload declared WITHOUT an id needs a target of its own. The drop-zone variant's Browse
  // button clicks the input through a ref.
  //
  // `setInputFiles` on the input cannot see a dead label, and no reader can do it — so these two
  // click the visible trigger and wait for the browser's file chooser.
  //
  // -016 clicks an id-less upload's trigger, with an id-bearing upload on the same page as the
  // control. -017: two id-less uploads on one page each open their OWN chooser and post to their
  // OWN destination, so a fixed fallback id shared by both cannot pass.
  // ==========================================================================

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-016: an upload trigger with no author id opens the file chooser, and the chosen file uploads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a profile page with two button-style uploads into a public
      // bucket — the picture upload declares NO id (as the console's profile
      // does), the cover upload declares one
      await startServerWithSchema({
        name: 'file-upload-no-id-app',
        buckets: [{ name: 'avatars', public: true, permissions: { upload: 'all' } }],
        pages: [
          {
            id: '1',
            name: 'profile',
            path: '/profile',
            meta: { lang: 'en-US', title: 'Profile', description: 'Your picture and cover' },
            components: [
              {
                type: 'file-upload',
                props: { label: 'Change picture' },
                accept: 'image/*',
                maxFiles: 1,
                uploadAction: '/api/buckets/avatars/files',
              },
              {
                // CONTROL: the same upload WITH an author id.
                type: 'file-upload',
                props: { id: 'cover-upload', label: 'Change cover' },
                accept: 'image/*',
                maxFiles: 1,
                uploadAction: '/api/buckets/avatars/files',
              },
            ],
          },
        ],
      })
      await page.goto('/profile')
      // The upload island is eager-imported; `data-island-mounted` is its
      // hydration signal, so the trigger wiring is live before we click.
      await expect(page.locator('[data-component="file-upload-island"]')).toHaveCount(2)

      // CONTROL FIRST: the id-bearing trigger opens the chooser. If this fails
      // the harness is broken, not the feature.
      const coverChooser = page.waitForEvent('filechooser', { timeout: 5000 })
      await page.getByText('Change cover', { exact: true }).click()
      await coverChooser

      // WHEN: the reader clicks the visible trigger of the upload that has no id
      const pictureChooser = page.waitForEvent('filechooser', { timeout: 5000 })
      await page.getByText('Change picture', { exact: true }).click()

      // THEN: the browser's file chooser opens.
      const chooser = await pictureChooser

      // AND: choosing a file posts it to the upload's destination, which
      // accepts it, and the picked file's name is listed under the trigger
      const uploaded = page.waitForResponse(
        (res) =>
          /\/api\/buckets\/avatars\/files(\?|$)/.test(res.url()) &&
          res.request().method() === 'POST',
        { timeout: 15_000 }
      )
      await chooser.setFiles({ name: 'portrait.png', mimeType: 'image/png', buffer: PNG_1X1 })
      expect((await uploaded).status()).toBe(201)
      await expect(page.getByText('portrait.png')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-017: two upload triggers with no author id on one page each open their own chooser and post to their own destination',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an onboarding page with two id-less button-style uploads, each
      // posting to a different bucket
      await startServerWithSchema({
        name: 'file-upload-two-no-id-app',
        buckets: [
          { name: 'avatars', public: true, permissions: { upload: 'all' } },
          { name: 'documents', public: true, permissions: { upload: 'all' } },
        ],
        pages: [
          {
            id: '1',
            name: 'onboarding',
            path: '/onboarding',
            meta: { lang: 'en-US', title: 'Onboarding', description: 'Picture and ID document' },
            components: [
              {
                type: 'file-upload',
                props: { label: 'Add a picture' },
                accept: 'image/*',
                maxFiles: 1,
                uploadAction: '/api/buckets/avatars/files',
              },
              {
                type: 'file-upload',
                props: { label: 'Add an ID document' },
                accept: 'image/*,.pdf',
                maxFiles: 1,
                uploadAction: '/api/buckets/documents/files',
              },
            ],
          },
        ],
      })
      await page.goto('/onboarding')
      const islands = page.locator('[data-component="file-upload-island"]')
      await expect(islands).toHaveCount(2)

      // WHEN: the reader clicks the SECOND trigger and picks a file
      const chooser = page.waitForEvent('filechooser', { timeout: 5000 })
      await page.getByText('Add an ID document', { exact: true }).click()
      const uploaded = page.waitForResponse(
        (res) =>
          /\/api\/buckets\/[^/]+\/files(\?|$)/.test(res.url()) && res.request().method() === 'POST',
        { timeout: 15_000 }
      )
      await (
        await chooser
      ).setFiles({
        name: 'passport.png',
        mimeType: 'image/png',
        buffer: PNG_1X1,
      })

      // THEN: the file went to the SECOND upload's destination. A fallback id
      // shared by both uploads would point this label at the first input, and
      // the file would land in `avatars`.
      const res = await uploaded
      expect(res.url()).toMatch(/\/api\/buckets\/documents\/files(\?|$)/)
      expect(res.status()).toBe(201)

      // AND: the picked name is listed under the second trigger only
      await expect(islands.nth(1).getByText('passport.png')).toBeVisible()
      await expect(islands.nth(0).getByText('passport.png')).toHaveCount(0)

      // AND: the first trigger opens a chooser of its own too
      const firstChooser = page.waitForEvent('filechooser', { timeout: 5000 })
      await page.getByText('Add a picture', { exact: true }).click()
      await firstChooser
    }
  )

  // APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-018 — `compact` is DEC-797.
  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-018: a compact upload in a toolbar draws only its trigger on the toolbar row, and an upload leaves the row as tall as it was — no file chip and no block under the trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bucket page whose toolbar holds a search box and a compact
      // upload into a public bucket
      await startServerWithSchema(compactUploadToolbarApp)
      await page.goto('/contracts')
      await expect(page.locator('[data-component="file-upload-island"]')).toHaveCount(1)
      const toolbar = page.getByRole('toolbar', { name: 'Contract controls' })
      const search = toolbar.getByRole('searchbox').or(toolbar.getByRole('textbox')).first()
      const trigger = toolbar.getByText('Upload', { exact: true })

      // THEN: the trigger sits on the search box's row
      const [searchBox, triggerBox] = [await search.boundingBox(), await trigger.boundingBox()]
      expect(searchBox).not.toBeNull()
      expect(triggerBox).not.toBeNull()
      expect(
        Math.abs(triggerBox!.y + triggerBox!.height / 2 - (searchBox!.y + searchBox!.height / 2))
      ).toBeLessThanOrEqual(4)
      const rowHeight = (await toolbar.boundingBox())!.height

      // WHEN: a contract is chosen through the trigger and uploaded
      const chooser = page.waitForEvent('filechooser', { timeout: 5000 })
      await trigger.click()
      const uploaded = page.waitForResponse(
        (res) =>
          /\/api\/buckets\/contracts\/files(\?|$)/.test(res.url()) &&
          res.request().method() === 'POST',
        { timeout: 15_000 }
      )
      await (
        await chooser
      ).setFiles({
        name: 'contract-dupont.png',
        mimeType: 'image/png',
        buffer: PNG_1X1,
      })
      expect((await uploaded).status()).toBe(201)

      // THEN: the toolbar row keeps its height, and no file chip is drawn
      // under the trigger — the outcome is a toast, not a block
      await expect(page.locator('#contract-upload')).not.toContainText('contract-dupont.png')
      expect((await toolbar.boundingBox())!.height).toBeLessThanOrEqual(rowHeight + 1)
    }
  )

  // APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-019 — a compact upload has no chip to
  // carry a failed file (018), so its failure toast carries the recovery: the
  // operator retries from the toast instead of picking the file again.
  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-019: a compact upload whose upload fails toasts the file with a Retry that sends the same file again, and draws no chip under the trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the compact toolbar upload, declaring a failure toast that names
      // the file, on a bucket whose upload endpoint fails once
      await startServerWithSchema(compactUploadWithFailureToastApp)
      await page.goto('/contracts')
      await expect(page.locator('[data-component="file-upload-island"]')).toHaveCount(1)
      let refuseNext = true
      await page.route('**/api/buckets/contracts/files', (route) => {
        if (route.request().method() !== 'POST' || !refuseNext) return route.continue()
        refuseNext = false
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":"boom"}',
        })
      })

      // WHEN: a contract is uploaded through the trigger and the upload fails
      await page.locator('input[type="file"]').setInputFiles({
        name: 'contract-dupont.png',
        mimeType: 'image/png',
        buffer: PNG_1X1,
      })

      // THEN: a destructive toast names the file and offers Retry
      const toast = page
        .locator('[data-toast][data-variant="destructive"]')
        .filter({ hasText: 'contract-dupont.png' })
      await expect(toast).toHaveText(/Couldn’t upload contract-dupont\.png\./)
      const retry = toast.getByRole('button', { name: 'Retry', exact: true })
      await expect(retry).toBeVisible()

      // AND: no chip and no failure block is drawn under the trigger
      await expect(page.locator('#contract-upload')).not.toContainText('contract-dupont.png')

      // WHEN: the operator presses the toast's Retry
      const resent = page.waitForResponse(
        (res) =>
          /\/api\/buckets\/contracts\/files(\?|$)/.test(res.url()) &&
          res.request().method() === 'POST',
        { timeout: 15_000 }
      )
      await retry.click()

      // THEN: the SAME file is sent again and stored, and the failure toast leaves
      const sent = await resent
      expect(sent.status()).toBe(201)
      expect(sent.request().postDataBuffer()?.toString('latin1') ?? '').toContain(
        'contract-dupont.png'
      )
      await expect(toast).toHaveCount(0)
    }
  )

  // ==========================================================================
  // ONE PICKER, IN THE PAGE'S LANGUAGE (-020 … -022)
  //
  // Without a drop zone, the upload draws its outline button alone, never the browser's own file
  // control beside it, which would read in the browser's language (« Choose File / No file chosen »
  // on a French page). As for attachment fields in forms (APP-FORMS-473), the native input stays in
  // the page, hidden from view, still named and still the one keyboard stop, and a status line says
  // which file was picked. The drop zone and the compact trigger hide the native input too (-004,
  // -013, -018).
  // ==========================================================================

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-020: without a drop zone, the browser’s file input is hidden from view yet keeps its accessible name and is the upload’s only tab stop',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French meter-reading page with a search box, then a photo upload without a drop zone
      await startServerWithSchema(meterPhotoUploadApp())

      // WHEN: a technician opens the page
      await page.goto('/releves')
      const upload = page.locator('#photo-compteur')
      await expect(upload.locator('[data-island-mounted="true"]')).toBeAttached()
      const input = upload.locator('input[type="file"]')

      // THEN: the browser's file input is in the page, but hidden from view rather than drawn
      await expect(input).toBeAttached()
      const box = await input.boundingBox()
      expect(box, 'the hidden file input keeps a box: it is not display:none').not.toBeNull()
      expect(box!.width, 'the file input is hidden from view').toBeLessThanOrEqual(1)
      expect(box!.height, 'the file input is hidden from view').toBeLessThanOrEqual(1)

      // AND: it keeps its accessible name, the upload's own words
      await expect(input).toHaveAccessibleName('Envoyer un fichier')

      // AND: it is the only control of the upload that takes the keyboard
      const focusable = await upload.evaluate(
        (host) =>
          Array.from(
            host.querySelectorAll<HTMLElement>(
              'a[href], button, input, select, textarea, [tabindex]'
            )
          ).filter((element) => element.tabIndex >= 0 && !element.hasAttribute('disabled')).length
      )
      expect(focusable).toBe(1)

      // WHEN: the technician tabs out of the search box
      await page.getByRole('searchbox', { name: 'Rechercher un relevé' }).focus()
      await page.keyboard.press('Tab')

      // THEN: the hidden file input takes the focus
      await expect(input).toBeFocused()
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-021: the upload’s button and its live status line are worded in the page language, and the app renames both through its fileUpload strings',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French meter-reading page, its upload naming no label of its own
      await startServerWithSchema(meterPhotoUploadApp())

      // WHEN: a technician opens the page
      await page.goto('/releves')
      const upload = page.locator('#photo-compteur')
      await expect(upload.locator('[data-island-mounted="true"]')).toBeAttached()

      // THEN: the one visible button reads the page's French word
      await expect(upload.getByText('Envoyer un fichier', { exact: true })).toBeVisible()

      // AND: a polite live status line says, in French, that nothing is picked yet,
      // and the file input names it as its description
      const status = upload.locator('[aria-live="polite"]')
      await expect(status).toHaveText('Aucun fichier')
      const statusId = await status.evaluate((element) => element.id)
      expect(statusId).not.toBe('')
      await expect(upload.locator('input[type="file"]')).toHaveAttribute(
        'aria-describedby',
        new RegExp(`(^|\\s)${statusId}(\\s|$)`)
      )

      // AND: no English word of the browser's own control is left
      await expect(upload).not.toContainText(/Choose File|No file chosen/)

      // WHEN: the app renames the button and the empty status through its catalogue
      await startServerWithSchema(
        meterPhotoUploadApp({
          'sovrium.fileUpload.button': 'Ajouter la photo du compteur',
          'sovrium.fileUpload.noFile': 'Pas encore de photo',
        }),
        { freshDatabase: true }
      )
      await page.goto('/releves')
      await expect(upload.locator('[data-island-mounted="true"]')).toBeAttached()

      // THEN: the button and the status line read the app's words
      await expect(upload.getByText('Ajouter la photo du compteur', { exact: true })).toBeVisible()
      await expect(upload.locator('[aria-live="polite"]')).toHaveText('Pas encore de photo')
      await expect(upload.getByText('Envoyer un fichier', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-022: once a file is picked the status line names it, and once several are picked it counts them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French meter-reading page, its upload taking up to three files
      await startServerWithSchema(meterPhotoUploadApp())
      await page.goto('/releves')
      const upload = page.locator('#photo-compteur')
      await expect(upload.locator('[data-island-mounted="true"]')).toBeAttached()
      const status = upload.locator('[aria-live="polite"]')
      await expect(status).toHaveText('Aucun fichier')

      // WHEN: the technician presses the button and picks the photo of the meter
      const chooser = page.waitForEvent('filechooser')
      await upload.getByText('Envoyer un fichier', { exact: true }).click()
      await (
        await chooser
      ).setFiles({ name: 'compteur-0412.png', mimeType: 'image/png', buffer: PNG_1X1 })

      // THEN: the status line names the picked file
      await expect(status).toHaveText('compteur-0412.png')

      // WHEN: she picks the meter, its seal and the cabinet at once
      await upload.locator('input[type="file"]').setInputFiles([
        { name: 'compteur-0412.png', mimeType: 'image/png', buffer: PNG_1X1 },
        { name: 'scelle-0412.png', mimeType: 'image/png', buffer: PNG_1X1 },
        { name: 'coffret-0412.png', mimeType: 'image/png', buffer: PNG_1X1 },
      ])

      // THEN: the status line counts them, in French
      await expect(status).toHaveText('3 fichiers')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-BUTTON-REGRESSION: basic file upload button workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upload',
            path: '/upload',
            components: [
              {
                type: 'file-upload',
                props: { id: 'avatar-upload', 'aria-label': 'Upload avatar' },
                accept: 'image/*',
                maxFiles: 1,
                uploadAction: '/api/buckets/system/files',
              },
            ],
          },
        ],
      })
      await page.goto('/upload')

      await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-001: renders upload button', async () => {
        await expect(page.locator('#avatar-upload')).toBeVisible()
      })

      await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-002: restricts file types', async () => {
        await expect(page.locator('input[type="file"]')).toHaveAttribute('accept', 'image/*')
      })

      await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-003: limits file count', async () => {
        await expect(page.locator('input[type="file"]')).not.toHaveAttribute('multiple', '')
      })

      {
        await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-BUTTON-REGRESSION-2: an upload trigger speaks the page’s language', async () => {
          await startServerWithSchema(
            {
              name: 'file-upload-label-i18n-app',
              languages: {
                default: 'fr',
                supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
                translations: { fr: { 'upload.change': 'Changer' } },
              },
              pages: [
                {
                  id: '1',
                  name: 'profil',
                  path: '/profil',
                  meta: { lang: 'fr-FR', title: 'Profil', description: 'Photo de profil' },
                  components: [
                    {
                      type: 'file-upload',
                      props: { id: 'avatar-upload', label: '$t:upload.change' },
                      accept: 'image/*',
                      maxFiles: 1,
                      uploadAction: '/api/buckets/system/files',
                    },
                    {
                      type: 'file-upload',
                      props: { id: 'doc-upload', label: 'Joindre un document' },
                      accept: '.pdf',
                      maxFiles: 1,
                      uploadAction: '/api/buckets/system/files',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/profil')
        })

        await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-009: the $t: label resolves', async () => {
          await expect(page.getByRole('button', { name: 'Changer' })).toBeVisible()
          await expect(page.locator('#avatar-upload')).not.toContainText('$t:')
          await expect(page.getByRole('button', { name: 'Joindre un document' })).toBeVisible()
        })
      }

      {
        await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-016: an upload trigger with no author id opens the file chooser, and the chosen file uploads', async () => {
          await startServerWithSchema(
            {
              name: 'file-upload-no-id-app',
              buckets: [{ name: 'avatars', public: true, permissions: { upload: 'all' } }],
              pages: [
                {
                  id: '1',
                  name: 'profile',
                  path: '/profile',
                  meta: { lang: 'en-US', title: 'Profile', description: 'Your picture and cover' },
                  components: [
                    {
                      type: 'file-upload',
                      props: { label: 'Change picture' },
                      accept: 'image/*',
                      maxFiles: 1,
                      uploadAction: '/api/buckets/avatars/files',
                    },
                    {
                      type: 'file-upload',
                      props: { id: 'cover-upload', label: 'Change cover' },
                      accept: 'image/*',
                      maxFiles: 1,
                      uploadAction: '/api/buckets/avatars/files',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/profile')
          await expect(page.locator('[data-component="file-upload-island"]')).toHaveCount(2)

          const coverChooser = page.waitForEvent('filechooser', { timeout: 5000 })
          await page.getByText('Change cover', { exact: true }).click()
          await coverChooser

          const pictureChooser = page.waitForEvent('filechooser', { timeout: 5000 })
          await page.getByText('Change picture', { exact: true }).click()
          const chooser = await pictureChooser
          const uploaded = page.waitForResponse(
            (res) =>
              /\/api\/buckets\/avatars\/files(\?|$)/.test(res.url()) &&
              res.request().method() === 'POST',
            { timeout: 15_000 }
          )
          await chooser.setFiles({ name: 'portrait.png', mimeType: 'image/png', buffer: PNG_1X1 })
          expect((await uploaded).status()).toBe(201)
          await expect(page.getByText('portrait.png')).toBeVisible()
        })
      }

      {
        await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-017: two upload triggers with no author id on one page each open their own chooser and post to their own destination', async () => {
          await startServerWithSchema(
            {
              name: 'file-upload-two-no-id-app',
              buckets: [
                { name: 'avatars', public: true, permissions: { upload: 'all' } },
                { name: 'documents', public: true, permissions: { upload: 'all' } },
              ],
              pages: [
                {
                  id: '1',
                  name: 'onboarding',
                  path: '/onboarding',
                  meta: {
                    lang: 'en-US',
                    title: 'Onboarding',
                    description: 'Picture and ID document',
                  },
                  components: [
                    {
                      type: 'file-upload',
                      props: { label: 'Add a picture' },
                      accept: 'image/*',
                      maxFiles: 1,
                      uploadAction: '/api/buckets/avatars/files',
                    },
                    {
                      type: 'file-upload',
                      props: { label: 'Add an ID document' },
                      accept: 'image/*,.pdf',
                      maxFiles: 1,
                      uploadAction: '/api/buckets/documents/files',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/onboarding')
          const islands = page.locator('[data-component="file-upload-island"]')
          await expect(islands).toHaveCount(2)

          const chooser = page.waitForEvent('filechooser', { timeout: 5000 })
          await page.getByText('Add an ID document', { exact: true }).click()
          const uploaded = page.waitForResponse(
            (res) =>
              /\/api\/buckets\/[^/]+\/files(\?|$)/.test(res.url()) &&
              res.request().method() === 'POST',
            { timeout: 15_000 }
          )
          await (
            await chooser
          ).setFiles({
            name: 'passport.png',
            mimeType: 'image/png',
            buffer: PNG_1X1,
          })
          const res = await uploaded
          expect(res.url()).toMatch(/\/api\/buckets\/documents\/files(\?|$)/)
          expect(res.status()).toBe(201)
          await expect(islands.nth(1).getByText('passport.png')).toBeVisible()
          await expect(islands.nth(0).getByText('passport.png')).toHaveCount(0)

          const firstChooser = page.waitForEvent('filechooser', { timeout: 5000 })
          await page.getByText('Add a picture', { exact: true }).click()
          await firstChooser
        })

        await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-018: a compact upload keeps the toolbar row as tall as it was', async () => {
          await startServerWithSchema(compactUploadToolbarApp, { freshDatabase: true })
          await page.goto('/contracts')
          await expect(page.locator('[data-component="file-upload-island"]')).toHaveCount(1)
          const toolbar = page.getByRole('toolbar', { name: 'Contract controls' })
          const rowHeight = (await toolbar.boundingBox())!.height
          const chooser = page.waitForEvent('filechooser', { timeout: 5000 })
          await toolbar.getByText('Upload', { exact: true }).click()
          const uploaded = page.waitForResponse(
            (res) =>
              /\/api\/buckets\/contracts\/files(\?|$)/.test(res.url()) &&
              res.request().method() === 'POST',
            { timeout: 15_000 }
          )
          await (
            await chooser
          ).setFiles({ name: 'contract-dupont.png', mimeType: 'image/png', buffer: PNG_1X1 })
          expect((await uploaded).status()).toBe(201)
          await expect(page.locator('#contract-upload')).not.toContainText('contract-dupont.png')
          expect((await toolbar.boundingBox())!.height).toBeLessThanOrEqual(rowHeight + 1)
        })

        await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-019: a compact upload whose upload fails toasts the file with a Retry that sends the same file again, and draws no chip under the trigger', async () => {
          await startServerWithSchema(compactUploadWithFailureToastApp, { freshDatabase: true })
          await page.goto('/contracts')
          await expect(page.locator('[data-component="file-upload-island"]')).toHaveCount(1)
          let refuseNext = true
          await page.route('**/api/buckets/contracts/files', (route) => {
            if (route.request().method() !== 'POST' || !refuseNext) return route.continue()
            refuseNext = false
            return route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: '{"error":"boom"}',
            })
          })
          await page.locator('input[type="file"]').setInputFiles({
            name: 'contract-dupont.png',
            mimeType: 'image/png',
            buffer: PNG_1X1,
          })
          const toast = page
            .locator('[data-toast][data-variant="destructive"]')
            .filter({ hasText: 'contract-dupont.png' })
          await expect(toast).toHaveText(/Couldn’t upload contract-dupont\.png\./)
          const retry = toast.getByRole('button', { name: 'Retry', exact: true })
          await expect(retry).toBeVisible()
          await expect(page.locator('#contract-upload')).not.toContainText('contract-dupont.png')
          const resent = page.waitForResponse(
            (res) =>
              /\/api\/buckets\/contracts\/files(\?|$)/.test(res.url()) &&
              res.request().method() === 'POST',
            { timeout: 15_000 }
          )
          await retry.click()
          const sent = await resent
          expect(sent.status()).toBe(201)
          expect(sent.request().postDataBuffer()?.toString('latin1') ?? '').toContain(
            'contract-dupont.png'
          )
          await expect(toast).toHaveCount(0)
          await page.unroute('**/api/buckets/contracts/files')
        })
      }

      // ── Story: one picker, in the page's language (-020 … -022) ──
      {
        await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-020 + APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-021 + APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-022: the browser’s file input is hidden but named and the one tab stop, a live status line in French names or counts the picked files, and the app rewords it', async () => {
          await startServerWithSchema(meterPhotoUploadApp(), { freshDatabase: true })
          await page.goto('/releves')
          const upload = page.locator('#photo-compteur')
          await expect(upload.locator('[data-island-mounted="true"]')).toBeAttached()
          const input = upload.locator('input[type="file"]')
          expect((await input.boundingBox())!.width).toBeLessThanOrEqual(1)
          await expect(input).toHaveAccessibleName('Envoyer un fichier')
          await page.getByRole('searchbox', { name: 'Rechercher un relevé' }).focus()
          await page.keyboard.press('Tab')
          await expect(input).toBeFocused()
          const status = upload.locator('[aria-live="polite"]')
          await expect(status).toHaveText('Aucun fichier')
          const statusId = await status.evaluate((element) => element.id)
          await expect(input).toHaveAttribute(
            'aria-describedby',
            new RegExp(`(^|\\s)${statusId}(\\s|$)`)
          )
          await expect(upload).not.toContainText(/Choose File|No file chosen/)
          await input.setInputFiles([
            { name: 'compteur-0412.png', mimeType: 'image/png', buffer: PNG_1X1 },
          ])
          await expect(status).toHaveText('compteur-0412.png')
          await input.setInputFiles([
            { name: 'compteur-0412.png', mimeType: 'image/png', buffer: PNG_1X1 },
            { name: 'scelle-0412.png', mimeType: 'image/png', buffer: PNG_1X1 },
            { name: 'coffret-0412.png', mimeType: 'image/png', buffer: PNG_1X1 },
          ])
          await expect(status).toHaveText('3 fichiers')
          await startServerWithSchema(
            meterPhotoUploadApp({
              'sovrium.fileUpload.button': 'Ajouter la photo du compteur',
              'sovrium.fileUpload.noFile': 'Pas encore de photo',
            }),
            { freshDatabase: true }
          )
          await page.goto('/releves')
          await expect(upload.locator('[data-island-mounted="true"]')).toBeAttached()
          await expect(
            upload.getByText('Ajouter la photo du compteur', { exact: true })
          ).toBeVisible()
          await expect(upload.locator('[aria-live="polite"]')).toHaveText('Pas encore de photo')
        })
      }
    }
  )
})
