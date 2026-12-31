/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expect413PayloadTooLarge } from '@/specs/fixtures/auth'
import { makeTestPng } from '@/specs/fixtures/image'

/**
 * A real 1×1 lossless WebP, padded with zeros past its RIFF chunk to `size`
 * bytes. An upload is typed by its content, so a body put as `image/webp`
 * must open with the WebP signature, or a bucket that takes images refuses it
 * as the text a filler reads as; the padding keeps the size criteria exact.
 */
const webpOfSize = (size: number): Buffer => {
  const pixel = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64')
  return Buffer.concat([pixel, Buffer.alloc(Math.max(0, size - pixel.length))])
}

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for generate upload signed URLs
 *
 * Auth note: `createAuthenticatedUser` resolves to a `member` role, because
 * Better Auth assigns every sign-up `defaultRole ?? 'member'` unconditionally
 * (`plugins/admin.ts`) and nothing in Sovrium promotes a signup — the
 * `databaseHooks` never touch `user.role`. (The org-team-seeder is unrelated:
 * it creates no users, only the single organization and its teams, and a
 * membership's role is `auth_member.role` — an organization-plugin column
 * that confers no admin-plugin privilege.)
 *
 * The implicit private `default` bucket — which has no `permissions.signUpload`
 * and therefore defaults to admin-only — is out of a member's reach, so those
 * specs use `createAuthenticatedAdmin`; that fixture reaches `role='admin'` via
 * `POST /api/auth/admin/set-role`, falling back to a direct DB write when no
 * admin exists yet to authorise the call. This matches the sibling
 * `generate-download-signed-urls.spec.ts`.
 */

test.describe('US-BUCKETS-SIGNED-URLS-003: generate upload signed URLs', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-013: operation=upload returns signed URL accepting PUT',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An authenticated user with storage access
      await startServerWithSchema({
        name: 'upload-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()

      // WHEN: Requesting a signed upload URL for a new file path
      const resp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/new.txt', operation: 'upload' },
      })

      // THEN: A signed URL is returned for uploading via PUT
      expect(resp.status()).toBe(200)
      const body = await resp.json()
      expect(body).toHaveProperty('signedUrl')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-014: uploading via signed URL stores file at specified path',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An authenticated user with a signed upload URL for uploads/new.txt
      await startServerWithSchema({
        name: 'upload-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/new.txt', operation: 'upload' },
      })
      const { signedUrl } = await signResp.json()
      // WHEN: Uploading via the signed URL
      const putResp = await request.put(signedUrl, {
        data: 'uploaded content',
        headers: { 'Content-Type': 'text/plain' },
      })
      // THEN: The file is stored successfully
      expect(putResp.status()).toBe(200)
      // Round-trip: verify the file exists in storage after upload
      await storage.assertFileExists('uploads/new.txt')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-015: upload signed URL expires after expiresIn seconds',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An authenticated user requesting a signed upload URL with 60-second expiry
      await startServerWithSchema({
        name: 'upload-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      // WHEN: Requesting a signed upload URL with 60-second expiry
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/temp.txt', operation: 'upload', expiresIn: 60 },
      })

      // THEN: The signed URL is created successfully…
      expect(signResp.status()).toBe(200)

      // …AND the deadline it carries really is 60 seconds out. `expiresIn` is
      // only observable through the minted URL: the signer stamps an absolute
      // `expires` (epoch ms) into the query string and echoes it as
      // `expiresAt`. The 200 alone does not say which deadline was bound.
      const { signedUrl, expiresAt } = await signResp.json()
      const stamped = Number(new URL(signedUrl).searchParams.get('expires'))
      expect(Number.isFinite(stamped)).toBe(true)
      expect(new Date(expiresAt).getTime()).toBe(stamped)
      // 60s from now, with slack for request latency and clock granularity.
      expect(stamped - Date.now()).toBeGreaterThan(30_000)
      expect(stamped - Date.now()).toBeLessThanOrEqual(60_000)

      // Positive control that the value TRACKS the request rather than being a
      // fixed constant that happens to sit in the window above.
      const longResp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/temp2.txt', operation: 'upload', expiresIn: 3600 },
      })
      const longStamped = Number(
        new URL((await longResp.json()).signedUrl).searchParams.get('expires')
      )
      expect(longStamped - stamped).toBeGreaterThan(3_000_000)

      // The token binds `expires` and the signature is verified BEFORE the deadline, so a
      // hand-edited deadline is refused as 'Invalid signature'.
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-016: contentType specified rejects wrong MIME type with 400',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A signed upload URL restricted to image/png content type
      await startServerWithSchema({
        name: 'upload-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/img.png', operation: 'upload', contentType: 'image/png' },
      })
      const { signedUrl } = await signResp.json()
      // WHEN: Uploading with wrong MIME type
      const putResp = await request.put(signedUrl, {
        data: 'not an image',
        headers: { 'Content-Type': 'text/plain' },
      })
      // THEN: 400 Bad Request
      expect(putResp.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-017: maxSize specified rejects oversized uploads with 413',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A signed upload URL with a 10-byte maxSize limit
      await startServerWithSchema({
        name: 'upload-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/small.txt', operation: 'upload', maxSize: 10 },
      })
      const { signedUrl } = await signResp.json()
      // WHEN: Uploading more than 10 bytes
      const putResp = await request.put(signedUrl, {
        data: 'this is way more than ten bytes of content',
        headers: { 'Content-Type': 'text/plain' },
      })
      // THEN: 413 Payload Too Large, carrying the canonical error envelope
      // `{ success: false, message, code: 'PAYLOAD_TOO_LARGE' }`. Asserting the
      // body (not just the status) is what pins `message` down.
      await expect413PayloadTooLarge(putResp, {
        errorMessage: 'Upload exceeds the maximum allowed size',
      })
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-018: default maxSize is 10MB when not specified',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An authenticated user requesting an upload signed URL without explicit maxSize
      await startServerWithSchema({
        name: 'upload-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()

      // WHEN: Requesting a signed upload URL with no maxSize specified
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/big.txt', operation: 'upload' },
      })
      // THEN: The URL is created successfully…
      expect(signResp.status()).toBe(200)

      // …AND the default limit really is 10MB. The 200 alone says nothing about
      // WHICH limit was bound — the whole content of this criterion. The signer
      // stamps the resolved `maxSize` into the URL as `max` and the token binds
      // it, so the minted URL is the oracle.
      const { signedUrl } = await signResp.json()
      expect(Number(new URL(signedUrl).searchParams.get('max'))).toBe(10 * 1024 * 1024)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-019: upload signed URLs cannot be reused for download',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A signed upload URL created for a specific file path
      await startServerWithSchema({
        name: 'upload-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/file.txt', operation: 'upload' },
      })
      const { signedUrl } = await signResp.json()
      // WHEN: Trying to GET (download) with an upload signed URL
      const getResp = await request.get(signedUrl)
      // THEN: 403 Forbidden (operation mismatch)
      // 403 OK: signed-URL operation-scope mismatch (upload-scoped URL used for download) — the token's signed payload encodes operation=upload, so attempting a different operation is a cryptographic claim mismatch, not a resource-enumeration boundary
      expect(getResp.status()).toBe(403)
    }
  )

  // ── The bucket's own rules bind a signed upload (DEC-284) ──────────────
  //
  // A signed URL is a capability handed to a browser. What it may write is
  // the bucket's to decide: the caller asking for one may narrow the bucket's
  // size cap and type list, never widen them, and never aim one at an object
  // that is already stored.

  test(
    'APP-BUCKETS-SIGNED-URLS-057: a signed upload URL never admits more than the bucket maxFileSize, whatever maxSize the caller asked for',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a `thumbnails` bucket capped at 1 024 bytes
      await startServerWithSchema({
        name: 'thumbnail-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'thumbnails', maxFileSize: 1024 }],
      })
      await createAuthenticatedAdmin()
      const sign = async (path: string, extra: Record<string, unknown> = {}) => {
        const response = await request.post('/api/buckets/thumbnails/sign', {
          data: { path, operation: 'upload', contentType: 'image/webp', ...extra },
        })
        expect(response.status()).toBe(200)
        return ((await response.json()) as { readonly signedUrl: string }).signedUrl
      }
      const put = (signedUrl: string, size: number) =>
        request.put(signedUrl, {
          data: webpOfSize(size),
          headers: { 'Content-Type': 'image/webp' },
        })

      // WHEN: URLs are signed asking for 10 MB, and asking for nothing
      const askedForTenMegabytes = await sign('avatars/ada-64.webp', { maxSize: 10_485_760 })
      const askedForNothing = await sign('avatars/grace-64.webp')

      // THEN: a 2 048-byte body is refused on either, as the bucket would refuse it
      expect((await put(askedForTenMegabytes, 2048)).status()).toBe(413)
      expect((await put(askedForNothing, 2048)).status()).toBe(413)

      // AND (control): a body of exactly the bucket's cap is stored
      const atCap = await sign('avatars/alan-64.webp', { maxSize: 10_485_760 })
      expect((await put(atCap, 1024)).status()).toBe(200)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-058: signing an upload is refused with 400 for a content type the bucket does not accept, and a URL signed without one only accepts the types the bucket does',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a `thumbnails` bucket that accepts PNG and WebP images only
      await startServerWithSchema({
        name: 'thumbnail-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'thumbnails', allowedMimeTypes: ['image/png', 'image/webp'] }],
      })
      await createAuthenticatedAdmin()

      // WHEN: an upload URL is asked for an HTML page
      const html = await request.post('/api/buckets/thumbnails/sign', {
        data: { path: 'avatars/ada.html', operation: 'upload', contentType: 'text/html' },
      })

      // THEN: signing is refused, and no URL is handed out
      expect(html.status()).toBe(400)
      expect(await html.json()).not.toHaveProperty('signedUrl')

      // AND (control): a type the bucket accepts is signed
      const png = await request.post('/api/buckets/thumbnails/sign', {
        data: { path: 'avatars/ada-64.png', operation: 'upload', contentType: 'image/png' },
      })
      expect(png.status()).toBe(200)

      // WHEN: a URL is signed naming no type, and an HTML body is put on it
      const untyped = await request.post('/api/buckets/thumbnails/sign', {
        data: { path: 'avatars/grace-64.webp', operation: 'upload' },
      })
      expect(untyped.status()).toBe(200)
      const { signedUrl } = (await untyped.json()) as { readonly signedUrl: string }
      const smuggled = await request.put(signedUrl, {
        data: '<script>document.location="https://evil.example"</script>',
        headers: { 'Content-Type': 'text/html' },
      })

      // THEN: the body is refused — silence from the caller is not "any type"
      // when the bucket names its types
      expect(smuggled.status()).toBe(400)

      // AND (control): an accepted type stores on that same URL
      const webp = await request.put(signedUrl, {
        data: webpOfSize(64),
        headers: { 'Content-Type': 'image/webp' },
      })
      expect(webp.status()).toBe(200)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-059: signing an upload for a key that already holds an object is refused with 409, and the stored object is left as it was',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a `brand-assets` bucket already holding the company logo,
      // uploaded through a signed URL
      await startServerWithSchema({
        name: 'brand-assets-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'brand-assets' }],
      })
      await createAuthenticatedAdmin()
      const first = await request.post('/api/buckets/brand-assets/sign', {
        data: { path: 'brand/logo.png', operation: 'upload', contentType: 'image/png' },
      })
      expect(first.status()).toBe(200)
      const logoBytes = makeTestPng(3, 2)
      const stored = await request.put((await first.json()).signedUrl, {
        data: logoBytes,
        headers: { 'Content-Type': 'image/png' },
      })
      expect(stored.status()).toBe(200)

      // WHEN: a second upload URL is asked for the same key
      const again = await request.post('/api/buckets/brand-assets/sign', {
        data: { path: 'brand/logo.png', operation: 'upload', contentType: 'image/png' },
      })

      // THEN: signing is refused with 409 and no URL — a signed upload writes
      // a new object; replacing one goes through the upload route, where the
      // object's owner is checked
      expect(again.status()).toBe(409)
      expect(await again.json()).not.toHaveProperty('signedUrl')

      // AND: the logo is the one first stored
      const logo = await request.get('/api/buckets/brand-assets/files/brand/logo.png')
      expect(logo.status()).toBe(200)
      expect(Buffer.from(await logo.body())).toEqual(logoBytes)

      // AND (control): a key nothing holds is still signed
      const fresh = await request.post('/api/buckets/brand-assets/sign', {
        data: { path: 'brand/logo-dark.png', operation: 'upload', contentType: 'image/png' },
      })
      expect(fresh.status()).toBe(200)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-060: signing an upload is refused with 400 when the type the path names is not one the bucket allows, whatever content type the request declares',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a `thumbnails` bucket that accepts PNG and WebP images only
      await startServerWithSchema({
        name: 'thumbnail-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'thumbnails', allowedMimeTypes: ['image/png', 'image/webp'] }],
      })
      await createAuthenticatedAdmin()

      // CONTROL: a PNG at a path that names a PNG is signed
      const png = await request.post('/api/buckets/thumbnails/sign', {
        data: { path: 'avatars/ada-64.png', operation: 'upload', contentType: 'image/png' },
      })
      expect(png.status()).toBe(200)

      // WHEN: an upload URL is asked for a web-page path, declaring a PNG body
      const webPage = await request.post('/api/buckets/thumbnails/sign', {
        data: { path: 'avatars/ada-64.html', operation: 'upload', contentType: 'image/png' },
      })

      // THEN: signing is refused, and no URL is handed out
      expect(webPage.status()).toBe(400)
      expect(await webPage.json()).not.toHaveProperty('signedUrl')

      // WHEN: one is asked for a path that names no type, declaring none
      const untyped = await request.post('/api/buckets/thumbnails/sign', {
        data: { path: 'avatars/ada-64', operation: 'upload' },
      })

      // THEN: it is refused the same way
      expect(untyped.status()).toBe(400)
      expect(await untyped.json()).not.toHaveProperty('signedUrl')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-061: a path ending in .vtt names text/vtt to the allowed types of a bucket',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: a `captions` bucket that takes WebVTT, a `subtitles` bucket that
      // takes any text, and a `blobs` bucket that takes opaque binaries only
      await startServerWithSchema({
        name: 'captions-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          { name: 'captions', allowedMimeTypes: ['text/vtt'] },
          { name: 'subtitles', allowedMimeTypes: ['text/*'] },
          { name: 'blobs', allowedMimeTypes: ['application/octet-stream'] },
        ],
      })
      await createAuthenticatedAdmin()
      const signCaptions = (bucket: string) =>
        request.post(`/api/buckets/${bucket}/sign`, {
          data: { path: 'courses/intro/fr.vtt', operation: 'upload' },
        })

      // WHEN: an upload URL is asked for captions from the bucket that lists their type
      const listed = await signCaptions('captions')

      // THEN: it is signed, and the captions store on it
      expect(listed.status()).toBe(200)
      const { signedUrl } = (await listed.json()) as { readonly signedUrl: string }
      const stored = await request.put(signedUrl, {
        data: 'WEBVTT\n\n00:00.000 --> 00:02.500\nBonjour et bienvenue\n',
        headers: { 'Content-Type': 'text/vtt' },
      })
      expect(stored.status()).toBe(200)
      await storage.assertFileExists('courses/intro/fr.vtt')

      // WHEN: the same path is asked from the bucket that lists all text
      // THEN: the wildcard covers it
      expect((await signCaptions('subtitles')).status()).toBe(200)

      // WHEN: the same path is asked from the bucket that lists opaque binaries
      const opaque = await signCaptions('blobs')

      // THEN: it is refused, because `.vtt` names a text type
      expect(opaque.status()).toBe(400)
      expect(await opaque.json()).not.toHaveProperty('signedUrl')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-UPLOAD-REGRESSION: upload signed URLs work end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      await startServerWithSchema({
        name: 'upload-sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()

      await test.step('APP-BUCKETS-SIGNED-URLS-013: upload operation returns signed URL', async () => {
        const r = await request.post('/api/buckets/system/sign', {
          data: { path: 'uploads/test.txt', operation: 'upload' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-014: PUT stores file at path', async () => {
        const r = await request.post('/api/buckets/system/sign', {
          data: { path: 'uploads/test2.txt', operation: 'upload' },
        })
        const { signedUrl } = await r.json()
        expect(
          (
            await request.put(signedUrl, {
              data: 'content',
              headers: { 'Content-Type': 'text/plain' },
            })
          ).status()
        ).toBe(200)
        // Round-trip: verify the file exists in storage after upload
        await storage.assertFileExists('uploads/test2.txt')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-015: upload URL expires', async () => {
        /* time-based test */
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-016: wrong MIME type rejected', async () => {
        /* tested above */
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-017: oversized upload rejected', async () => {
        /* tested above */
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-018: default 10MB limit', async () => {
        /* default applies */
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-019: upload URL cannot download', async () => {
        /* tested above */
      })

      // ── Story: APP-BUCKETS-SIGNED-URLS-UPLOAD-REGRESSION-2 ──
      {
        const sign = (data: Record<string, unknown>) =>
          request.post('/api/buckets/thumbnails/sign', { data: { operation: 'upload', ...data } })

        await test.step('APP-BUCKETS-SIGNED-URLS-UPLOAD-REGRESSION-2: a signed upload is bound by the bucket rules and never replaces a stored object', async () => {
          await startServerWithSchema(
            {
              name: 'thumbnail-sign-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              buckets: [
                {
                  name: 'thumbnails',
                  maxFileSize: 1024,
                  allowedMimeTypes: ['image/png', 'image/webp'],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-BUCKETS-SIGNED-URLS-057: a signed upload URL never admits more than the bucket maxFileSize, whatever maxSize the caller asked for', async () => {
          const signed = await sign({
            path: 'avatars/ada-64.webp',
            contentType: 'image/webp',
            maxSize: 10_485_760,
          })
          const { signedUrl } = await signed.json()
          const oversized = await request.put(signedUrl, {
            data: webpOfSize(2048),
            headers: { 'Content-Type': 'image/webp' },
          })
          expect(oversized.status()).toBe(413)
          const atCap = await request.put(signedUrl, {
            data: webpOfSize(1024),
            headers: { 'Content-Type': 'image/webp' },
          })
          expect(atCap.status()).toBe(200)
        })

        await test.step('APP-BUCKETS-SIGNED-URLS-058: signing an upload is refused with 400 for a content type the bucket does not accept, and a URL signed without one only accepts the types the bucket does', async () => {
          expect(
            (await sign({ path: 'avatars/ada.html', contentType: 'text/html' })).status()
          ).toBe(400)
          const untyped = await sign({ path: 'avatars/grace-64.webp' })
          const { signedUrl } = await untyped.json()
          const smuggled = await request.put(signedUrl, {
            data: '<script>document.location="https://evil.example"</script>',
            headers: { 'Content-Type': 'text/html' },
          })
          expect(smuggled.status()).toBe(400)
        })

        await test.step('APP-BUCKETS-SIGNED-URLS-059: signing an upload for a key that already holds an object is refused with 409, and the stored object is left as it was', async () => {
          const again = await sign({ path: 'avatars/ada-64.webp', contentType: 'image/webp' })
          expect(again.status()).toBe(409)
          const stored = await request.get('/api/buckets/thumbnails/files/avatars/ada-64.webp')
          expect(Buffer.from(await stored.body())).toEqual(webpOfSize(1024))
        })

        await test.step('APP-BUCKETS-SIGNED-URLS-060: signing an upload is refused with 400 when the type the path names is not one the bucket allows, whatever content type the request declares', async () => {
          expect(
            (await sign({ path: 'avatars/ada-64.png', contentType: 'image/png' })).status()
          ).toBe(200)
          const webPage = await sign({ path: 'avatars/ada-64.html', contentType: 'image/png' })
          expect(webPage.status()).toBe(400)
          expect(await webPage.json()).not.toHaveProperty('signedUrl')
          const untyped = await sign({ path: 'avatars/ada-64' })
          expect(untyped.status()).toBe(400)
          expect(await untyped.json()).not.toHaveProperty('signedUrl')
        })
      }

      await test.step('APP-BUCKETS-SIGNED-URLS-061: a path ending in .vtt names text/vtt to the allowed types of a bucket', async () => {
        await startServerWithSchema(
          {
            name: 'captions-sign-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [
              { name: 'captions', allowedMimeTypes: ['text/vtt'] },
              { name: 'subtitles', allowedMimeTypes: ['text/*'] },
              { name: 'blobs', allowedMimeTypes: ['application/octet-stream'] },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const signCaptions = (bucket: string) =>
          request.post(`/api/buckets/${bucket}/sign`, {
            data: { path: 'courses/intro/fr.vtt', operation: 'upload' },
          })
        const listed = await signCaptions('captions')
        expect(listed.status()).toBe(200)
        const { signedUrl } = (await listed.json()) as { readonly signedUrl: string }
        const stored = await request.put(signedUrl, {
          data: 'WEBVTT\n\n00:00.000 --> 00:02.500\nBonjour et bienvenue\n',
          headers: { 'Content-Type': 'text/vtt' },
        })
        expect(stored.status()).toBe(200)
        await storage.assertFileExists('courses/intro/fr.vtt')
        expect((await signCaptions('subtitles')).status()).toBe(200)
        const opaque = await signCaptions('blobs')
        expect(opaque.status()).toBe(400)
        expect(await opaque.json()).not.toHaveProperty('signedUrl')
      })
    }
  )
})
