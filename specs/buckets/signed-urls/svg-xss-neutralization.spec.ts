/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Signed-URL SVG / active-content XSS neutralization
 *
 * Source: docs/user-stories/as-developer/buckets/signed-urls.md
 * Implementation: src/presentation/api/buckets/signed-urls.ts
 *
 * ──────────────────────────────────────────────────────────────────────────
 * SECURITY CONTRACT (active image types on the signed download path)
 * ──────────────────────────────────────────────────────────────────────────
 * SVG is an *active* image type: a browser that renders `image/svg+xml`
 * `inline` will EXECUTE any embedded `<script>` in the file's origin. So the
 * signed-download path neutralizes it, as the main download path does
 * (`buckets.ts` `buildTransformResponse`):
 *   • SVG (and any non-raster active type) is served as `attachment` (forced
 *     download) — never `inline`.
 *   • A blocking `Content-Security-Policy: default-src 'none'` is emitted so
 *     that even if a browser does render the bytes, no script/network/style can
 *     execute.
 * Raster images (png/jpeg/gif/webp) may still render `inline` — they carry no
 * active content.
 *
 * Note: signing the implicit private `default` bucket requires `createAuthenticatedAdmin` (member
 * role cannot sign it), and the upload endpoint returns the random `${uuid}-${filename}` storage
 * key as `key` — sign with that, not the bare filename.
 */

const MALICIOUS_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
  <script type="text/javascript">window.__xss_executed = true;</script>
  <rect width="100" height="100" fill="red" />
</svg>`

test.describe('US-BUCKETS-SIGNED-URLS-SVG-XSS: signed-download active-content neutralization', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-SVG-001: a signed SVG download is forced to attachment (never inline)',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An SVG with an embedded <script> stored in the default bucket
      await startServerWithSchema({
        name: 'svg-xss-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'evil.svg',
            mimeType: 'image/svg+xml',
            buffer: Buffer.from(MALICIOUS_SVG),
          },
        },
      })
      const { key } = await uploadResp.json()
      const signResp = await request.post('/api/buckets/system/sign', { data: { path: key } })
      const { signedUrl } = await signResp.json()

      // WHEN: The SVG is fetched via its signed URL
      const resp = await request.get(signedUrl)

      // THEN: It is served as an attachment (download), not inline — a browser
      // will not render the SVG in a document context where its script could run.
      expect(resp.status()).toBe(200)
      const disposition = resp.headers()['content-disposition'] ?? ''
      expect(disposition).toMatch(/^attachment/)
      expect(disposition).not.toMatch(/^inline/)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-SVG-002: a signed SVG download carries a blocking Content-Security-Policy',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: The same malicious SVG stored and signed
      await startServerWithSchema({
        name: 'svg-xss-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'evil.svg',
            mimeType: 'image/svg+xml',
            buffer: Buffer.from(MALICIOUS_SVG),
          },
        },
      })
      const { key } = await uploadResp.json()
      const signResp = await request.post('/api/buckets/system/sign', { data: { path: key } })
      const { signedUrl } = await signResp.json()

      // WHEN: The SVG is fetched via its signed URL
      const resp = await request.get(signedUrl)

      // THEN: A blocking CSP is present so no embedded script/network/style can
      // execute even if the bytes are rendered — mirrors the main download path.
      expect(resp.status()).toBe(200)
      const csp = resp.headers()['content-security-policy'] ?? ''
      expect(csp).toContain("default-src 'none'")
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-SVG-003: a signed raster image (PNG) may still render inline (no active content)',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A harmless raster PNG stored and signed. Raster images carry no
      // active content, so the neutralization is scoped to SVG/active types —
      // raster inline rendering remains a supported (and safe) use-case.
      await startServerWithSchema({
        name: 'svg-xss-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      // Minimal valid 1x1 PNG.
      const PNG_1x1 = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64'
      )
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'pixel.png', mimeType: 'image/png', buffer: PNG_1x1 },
        },
      })
      const { key } = await uploadResp.json()
      const signResp = await request.post('/api/buckets/system/sign', { data: { path: key } })
      const { signedUrl } = await signResp.json()

      // WHEN: The PNG is fetched via its signed URL
      const resp = await request.get(signedUrl)

      // THEN: It is allowed to render inline (no forced attachment) because a
      // PNG cannot execute embedded script.
      expect(resp.status()).toBe(200)
      const disposition = resp.headers()['content-disposition'] ?? ''
      expect(disposition).toMatch(/^inline/)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-SVG-REGRESSION: signed SVG is neutralized end-to-end while raster stays inline',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      await startServerWithSchema({
        name: 'svg-xss-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()

      // Upload a malicious SVG once and reuse its signed URL across steps.
      const svgUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'evil.svg',
            mimeType: 'image/svg+xml',
            buffer: Buffer.from(MALICIOUS_SVG),
          },
        },
      })
      const { key: svgKey } = await svgUpload.json()
      const svgSign = await request.post('/api/buckets/system/sign', { data: { path: svgKey } })
      const { signedUrl: svgSignedUrl } = await svgSign.json()

      await test.step('APP-BUCKETS-SIGNED-URLS-SVG-001: SVG forced to attachment', async () => {
        const resp = await request.get(svgSignedUrl)
        expect(resp.status()).toBe(200)
        const disposition = resp.headers()['content-disposition'] ?? ''
        expect(disposition).toMatch(/^attachment/)
        expect(disposition).not.toMatch(/^inline/)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-SVG-002: SVG carries blocking CSP', async () => {
        const resp = await request.get(svgSignedUrl)
        const csp = resp.headers()['content-security-policy'] ?? ''
        expect(csp).toContain("default-src 'none'")
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-SVG-003: raster PNG may still render inline', async () => {
        const PNG_1x1 = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
          'base64'
        )
        const pngUpload = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'pixel.png', mimeType: 'image/png', buffer: PNG_1x1 },
          },
        })
        const { key: pngKey } = await pngUpload.json()
        const pngSign = await request.post('/api/buckets/system/sign', { data: { path: pngKey } })
        const { signedUrl: pngSignedUrl } = await pngSign.json()
        const resp = await request.get(pngSignedUrl)
        expect(resp.status()).toBe(200)
        const disposition = resp.headers()['content-disposition'] ?? ''
        expect(disposition).toMatch(/^inline/)
      })
    }
  )
})
