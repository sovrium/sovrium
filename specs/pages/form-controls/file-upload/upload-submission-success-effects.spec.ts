/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the `file-upload` component's UPLOAD SUBMISSION + onSuccess
 * client-state effects — the FOUNDATION capability behind a bucket's upload dialog written as a
 * config page.
 *
 * Source: docs/user-stories/as-developer/pages/form-controls/file-upload.md
 *   → US-PAGES-FORM-CONTROLS-FILE-UPLOAD-003 (Upload Submission Success Effects)
 * Schema: src/domain/models/app/pages/components/component-types/specialty/file-upload.ts
 *   → fileUploadFields.onSuccess (FetchSuccessResponseSchema) / .onError (FetchToastResponseSchema)
 *
 * Picking a file posts it to `uploadAction`, and the answer runs the SAME effects mechanism
 * (`applyFetchSuccessEffects`) as a `fetch` action's `onSuccess`. So a config page expresses the
 * whole dialog: pick a file → multipart POST → refresh the file list.
 *
 * What this proves (the generic capability, on a PLAIN example app — no admin
 * dashboard chrome):
 *   006 SUBMIT + STATUS — picking a file POSTs it as `multipart/form-data` to the
 *       `uploadAction` URL and, on the 2xx response, `onSuccess.status` writes a
 *       PERSISTENT inline `role="status"` badge (the lasting "Fichier ajouté"
 *       confirmation, distinct from a transient toast). No session required (the
 *       upload targets a PUBLIC bucket).
 *   007 ERROR — a rejected upload (a disallowed MIME type) fires `onError`: the
 *       configured failure toast surfaces.
 *
 * The sibling onSuccess-effects spec is
 * `../../interactivity/interactive-patterns/action-onsuccess-client-state-effects.spec.ts`.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Upload Admin' }

/** Opaque bytes for the multipart upload (file content is not asserted). */
const FILE_BODY = Buffer.from('bytes for the upload-submission foundation spec')

/** A member who signs in to manage their own profile picture. */
const MEMBER = { email: 'noor@example.com', password: 'MemberPass123!', name: 'Noor Haddad' }

/** A minimal, genuinely decodable 1x1 PNG — the avatar endpoint reads the real image header. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/**
 * The profile-picture recipe of the manual (`account-avatar.docs.md`), as an
 * app writes it: no bucket is declared, since the engine keeps profile
 * pictures in a location of its own.
 */
const accountPictureApp = {
  name: 'account-picture-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'account',
      path: '/account',
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'Account', description: 'Your profile picture' },
      components: [
        {
          type: 'container',
          props: { id: 'account-picture' },
          children: [{ type: 'avatar', src: '$session.image', label: '$session.name', size: 'lg' }],
        },
        {
          type: 'file-upload',
          accept: 'image/png,image/jpeg,image/webp',
          maxFileSize: 5_242_880,
          uploadAction: '/api/account/avatar',
          props: { label: 'Change picture' },
          onSuccess: {
            type: 'toast',
            variant: 'success',
            message: 'Picture updated',
          },
          onError: {
            type: 'toast',
            variant: 'destructive',
            message: 'The picture could not be uploaded',
          },
        },
        {
          type: 'button',
          variant: 'ghost',
          content: 'Remove picture',
          action: {
            type: 'fetch',
            url: '/api/account/avatar',
            method: 'DELETE',
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Picture removed',
            },
          },
        },
      ],
    },
  ],
} as const

/** The mounted-island hydration marker (the file-upload island is eager-imported). */
const UPLOAD_ISLAND = '[data-component="file-upload-island"]'

/**
 * A PLAIN example app (NOT the admin dashboard) with auth configured (so the
 * admin may read its buckets) and two pages, each isolating ONE upload
 * behaviour:
 *  - /upload        — onSuccess writes a persistent status badge (no session needed);
 *  - /upload-error   — onError surfaces a failure toast (no session needed).
 *
 * Both buckets declare `permissions.upload: 'all'` so the multipart upload
 * needs no session. `public: true` is kept for the READ side but no longer carries the write — see
 * APP-BUCKETS-PERM-001/-007: on an app that configures `auth`, an anonymous
 * write requires the explicit `upload: 'all'` grant, and `public` governs
 * reads only. `images` additionally restricts MIME types so a non-image upload
 * is rejected (the onError path); that rejection is a 400 raised before the
 * permission gate, so it is unaffected either way.
 * Every file-upload sets `dropZone: true` so the interactive island hydrates.
 */
const uploadApp = {
  name: 'file-upload-submission-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [
    { name: 'uploads', public: true, permissions: { upload: 'all' } },
    {
      name: 'images',
      public: true,
      allowedMimeTypes: ['image/png'],
      permissions: { upload: 'all' },
    },
  ],
  pages: [
    // 006 — SUBMIT a file (multipart) + onSuccess.status persistent badge.
    {
      id: 'upload',
      name: 'upload',
      path: '/upload',
      meta: { lang: 'fr-FR', title: 'Téléverser', description: 'Téléverser un fichier' },
      components: [
        {
          type: 'file-upload',
          props: { id: 'status-upload-control', 'aria-label': 'Téléverser un fichier' },
          accept: 'image/*',
          maxFiles: 1,
          dropZone: true,
          uploadAction: '/api/buckets/uploads/files',
          onSuccess: {
            type: 'toast',
            variant: 'success',
            message: 'Fichier ajouté',
            // The persistent inline status region (distinct from the transient toast).
            status: { target: 'upload-status', message: 'Fichier ajouté' },
          },
        },
        // The reserved status-region target onSuccess.status fills + promotes to
        // role="status". Empty until the upload succeeds.
        {
          type: 'text',
          element: 'p',
          props: { id: 'upload-status', 'data-testid': 'upload-status' },
          content: '',
        },
      ],
    },
    // 007 — a rejected upload (disallowed MIME) fires onError.
    {
      id: 'upload-error',
      name: 'upload-error',
      path: '/upload-error',
      meta: { lang: 'fr-FR', title: 'Téléverser', description: 'Téléverser un fichier' },
      components: [
        {
          type: 'file-upload',
          props: { id: 'error-upload-control', 'aria-label': 'Téléverser un fichier' },
          // No `accept` so the client never pre-filters — the rejection comes from
          // the SERVER (the `images` bucket only allows image/png).
          dropZone: true,
          uploadAction: '/api/buckets/images/files',
          onError: { type: 'toast', variant: 'error', message: 'Le téléversement a échoué' },
        },
      ],
    },
  ],
} as const

/**
 * A ceramics studio's glaze page: picking a photo uploads it, confirms with a
 * toast, and opens the "photo added" page naming the file the upload stored —
 * read from the upload's answer through `$response.filename`.
 */
const glazePhotoApp = {
  name: 'glaze-photos-app',
  buckets: [
    {
      name: 'glazes',
      public: true,
      allowedMimeTypes: ['image/png'],
      permissions: { upload: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'glazes',
      path: '/glazes',
      meta: { lang: 'fr-FR', title: 'Émaux', description: 'Photos des émaux' },
      components: [
        {
          type: 'file-upload',
          props: { id: 'glaze-upload-control', 'aria-label': 'Ajouter une photo' },
          accept: 'image/png',
          maxFiles: 1,
          dropZone: true,
          uploadAction: '/api/buckets/glazes/files',
          onSuccess: {
            type: 'toast' as const,
            variant: 'success' as const,
            message: 'Photo ajoutée',
            navigate: '/glazes/added?file=$response.filename',
          },
        },
      ],
    },
    {
      name: 'glaze-added',
      path: '/glazes/added',
      meta: { lang: 'fr-FR', title: 'Photo ajoutée', description: 'La photo est enregistrée' },
      components: [{ type: 'text', element: 'h1', content: 'Photo enregistrée' }],
    },
  ],
}

/** Pick `name` in the glaze page's upload control and wait for the 201 answer. */
const uploadGlazePhoto = async (page: Page, name: string): Promise<void> => {
  await page.goto('/glazes')
  await expect(page.locator(UPLOAD_ISLAND)).toBeVisible()
  const answered = page.waitForResponse(
    (res) =>
      /\/api\/buckets\/glazes\/files(\?|$)/.test(res.url()) && res.request().method() === 'POST'
  )
  await page
    .locator('#glaze-upload-control input[type="file"]')
    .setInputFiles({ name, mimeType: 'image/png', buffer: PNG_1X1 })
  expect((await answered).status()).toBe(201)
}

test.describe('US-PAGES-FORM-CONTROLS-FILE-UPLOAD-003: upload submission + onSuccess client-state effects', () => {
  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-006: picking a file POSTs it as multipart to uploadAction and onSuccess.status writes a persistent role="status" badge',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a file-upload whose uploadAction targets a public bucket and whose
      // onSuccess declares a persistent status target (no session — the bucket is public)
      await startServerWithSchema(uploadApp)
      await page.goto('/upload')
      // The file-upload island is eager-imported (no lazy `data-island-ready`
      // marker); its hydration signal is `data-island-mounted` — wait for that so
      // the onChange→upload wiring is live before we pick a file.
      await expect(page.locator(UPLOAD_ISLAND)).toBeVisible()

      // Before the upload, no status region carries the confirmation message.
      await expect(page.getByRole('status', { name: 'Fichier ajouté' })).toHaveCount(0)

      // The picked file must be POSTed as multipart/form-data to the uploadAction
      // URL. Await the RESPONSE, not just the request: onSuccess effects only
      // fire after a 2xx lands, so anchoring on the response ensures the badge
      // assertion starts after the server committed — and a non-2xx fails HERE
      // with its status instead of as a mysteriously absent badge.
      const uploadRes = page.waitForResponse(
        (res) =>
          /\/api\/buckets\/uploads\/files(\?|$)/.test(res.url()) &&
          res.request().method() === 'POST',
        { timeout: 15_000 }
      )

      // WHEN: the user picks a file (the gesture that triggers the upload submission)
      await page
        .locator('#status-upload-control input[type="file"]')
        .setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: FILE_BODY })

      // THEN: the island POSTs the picked file as multipart/form-data to
      // uploadAction and the server accepts it.
      const res = await uploadRes
      expect(res.status()).toBe(201)
      expect(res.request().headers()['content-type'] ?? '').toContain('multipart/form-data')

      // AND: the persistent status region is promoted to role="status" with the
      // configured message (the lasting "Fichier ajouté" badge) — the onSuccess
      // effects run on the upload's 2xx response via applyFetchSuccessEffects.
      await expect(page.getByRole('status', { name: 'Fichier ajouté' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-007: a rejected upload (disallowed MIME type) fires onError — the configured failure toast surfaces',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a file-upload targeting a public bucket that only allows image/png,
      // with an onError failure toast configured
      await startServerWithSchema(uploadApp)
      await page.goto('/upload-error')
      await expect(page.locator(UPLOAD_ISLAND)).toBeVisible()

      // Before the attempt, the failure message is not on screen.
      await expect(page.getByText('Le téléversement a échoué')).toHaveCount(0)

      // WHEN: the user picks a NON-image file — the server rejects the MIME type,
      // so the upload resolves non-2xx and the onError handler runs.
      await page.locator('#error-upload-control input[type="file"]').setInputFiles({
        name: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('plain text'),
      })

      // THEN: the onError failure toast surfaces.
      await expect(page.getByText('Le téléversement a échoué')).toBeVisible({ timeout: 12_000 })
    }
  )

  // ==========================================================================
  // A PROFILE PICTURE ON AN APP PAGE (APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-010)
  //
  // The account-page recipe the manual gives, booted as written: an `avatar`
  // fed by `$session.image` inside a region, a `file-upload` posting to
  // `/api/account/avatar`, and a button whose `fetch` action sends `DELETE` to
  // the same address. Neither declares a refresh: each write draws the avatar
  // again, so the picture changes in place.
  // ==========================================================================

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-010: a signed-in user sets and removes their own profile picture from an app page, and the avatar follows without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: a signed-in member with no picture, on the account page
      await startServerWithSchema(accountPictureApp)
      await createAuthenticatedUser(MEMBER)
      await page.goto('/account')
      const avatar = page.locator('#account-picture')
      await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()
      await expect(avatar.locator('[data-avatar-image]')).toHaveCount(0)

      // WHEN: they pick a picture — picking the file is the upload
      const uploaded = page.waitForResponse(
        (res) => res.url().endsWith('/api/account/avatar') && res.request().method() === 'POST'
      )
      await page
        .locator('[data-component="file-upload-island"] input[type="file"]')
        .setInputFiles({ name: 'portrait.png', mimeType: 'image/png', buffer: PNG_1X1 })
      expect((await uploaded).status()).toBe(201)

      // THEN: the avatar draws the picture in place of the initials, and the
      // picture is served back
      const image = avatar.locator('[data-avatar-image]')
      await expect(image).toBeVisible()
      await expect(avatar.locator('[data-avatar-initials]')).toHaveCount(0)
      const src = String(await image.getAttribute('src'))
      expect((await page.request.get(src)).status()).toBe(200)

      // WHEN: they remove it
      const removed = page.waitForResponse(
        (res) => res.url().endsWith('/api/account/avatar') && res.request().method() === 'DELETE'
      )
      await page.getByRole('button', { name: 'Remove picture' }).click()
      expect((await removed).status()).toBe(200)

      // THEN: the avatar falls back to the initials, and the stored picture is gone
      await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()
      await expect(avatar.locator('[data-avatar-image]')).toHaveCount(0)
      expect((await page.request.get(src)).status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-011: a successful upload shows its onSuccess toast, as a fetch button does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the upload page whose success confirms with a toast « Fichier ajouté »
      // and writes the same words into its status region
      await startServerWithSchema(uploadApp)
      await page.goto('/upload')
      await expect(page.locator(UPLOAD_ISLAND)).toBeVisible()
      const uploaded = page.waitForResponse(
        (res) =>
          /\/api\/buckets\/uploads\/files(\?|$)/.test(res.url()) &&
          res.request().method() === 'POST'
      )

      // WHEN: the visitor picks a photo
      await page
        .locator('#status-upload-control input[type="file"]')
        .setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: FILE_BODY })
      expect((await uploaded).status()).toBe(201)

      // THEN: the status region confirms (the effect that already runs)…
      await expect(page.getByRole('status', { name: 'Fichier ajouté' })).toBeVisible()

      // …AND the toast the success declares is shown, as a fetch button's is
      await expect(page.locator('[data-toast]', { hasText: 'Fichier ajouté' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-012: a successful upload whose navigate quotes $response moves to the address filled from the upload answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the glaze page, whose upload opens the "photo added" page naming the stored file
      await startServerWithSchema(glazePhotoApp)

      // WHEN: the potter uploads a photo of the celadon glaze
      await uploadGlazePhoto(page, 'celadon.png')

      // THEN: she lands on the "photo added" page, the address naming the file
      // the upload answered with
      await expect(page).toHaveURL('/glazes/added?file=celadon.png')
      await expect(page.getByRole('heading', { name: 'Photo enregistrée' })).toBeVisible()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over ALL three upload
  // behaviours, run on BOTH dialects (the 008 admin file-list read hits the
  // dialect-sensitive file-metadata table). FUNCTIONAL only — NO
  // toHaveScreenshot()/PNG: a file row renders a random UUID-prefixed storage key
  // + a non-deterministic upload date, both unstable.
  // ==========================================================================
  eachDialect(
    'US-PAGES-FORM-CONTROLS-FILE-UPLOAD-003: upload submission + onSuccess effects workflow',
    (dialect) => {
      test(
        `APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-SUBMIT-REGRESSION: an admin uploads files — the status badge paints, a rejected upload fires onError, and a member's own picture follows her upload on ${dialect}`,
        { tag: ['@regression', '@domain:pages'] },
        async ({ startServerWithSchema, page, signIn, createAuthenticatedUser }) => {
          await test.step('Setup: boot the config app + sign in admin', async () => {
            await startServerWithSchema(uploadApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
          })

          await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-006: a multipart upload paints the persistent role="status" badge', async () => {
            await page.goto('/upload')
            await expect(page.locator(UPLOAD_ISLAND)).toBeVisible()
            await expect(page.getByRole('status', { name: 'Fichier ajouté' })).toHaveCount(0)
            await page
              .locator('#status-upload-control input[type="file"]')
              .setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: FILE_BODY })
            await expect(page.getByRole('status', { name: 'Fichier ajouté' })).toBeVisible()
          })

          await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-007: a rejected upload (disallowed MIME) fires onError', async () => {
            await page.goto('/upload-error')
            await expect(page.locator(UPLOAD_ISLAND)).toBeVisible()
            await page.locator('#error-upload-control input[type="file"]').setInputFiles({
              name: 'notes.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('plain text'),
            })
            await expect(page.getByText('Le téléversement a échoué')).toBeVisible({
              timeout: 12_000,
            })
          })

          await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-010: a member sets and removes their own profile picture from an app page', async () => {
            await startServerWithSchema(accountPictureApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser(MEMBER)
            await page.goto('/account')
            const avatar = page.locator('#account-picture')
            await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()
            await page
              .locator('[data-component="file-upload-island"] input[type="file"]')
              .setInputFiles({ name: 'portrait.png', mimeType: 'image/png', buffer: PNG_1X1 })
            await expect(avatar.locator('[data-avatar-image]')).toBeVisible()
            await page.getByRole('button', { name: 'Remove picture' }).click()
            await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()
            await expect(avatar.locator('[data-avatar-image]')).toHaveCount(0)
          })

          await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-OUTCOME-REGRESSION + APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-012: a glaze photo opens the page naming it', async () => {
            await startServerWithSchema(glazePhotoApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await uploadGlazePhoto(page, 'celadon.png')
            await expect(page).toHaveURL('/glazes/added?file=celadon.png')
          })

          await test.step('APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-011: the upload toast is shown', async () => {
            await expect(page.locator('[data-toast]', { hasText: 'Photo ajoutée' })).toBeVisible()
          })
        }
      )
    }
  )
})
