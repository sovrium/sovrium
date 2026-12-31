/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { errorResponseSchema } from '@/domain/models/api/error'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for image format conversion
 *
 */

/**
 * A minimal valid 1x1 PNG. Used as the "stored PNG image" fixture so the
 * bucket download route has real image bytes to transcode.
 */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/**
 * A minimal valid 1x1 JPEG. Used as the "stored JPEG image" fixture for
 * format-conversion specs that start from a JPEG source.
 */
const JPEG_1X1 = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCDgB1If//Z',
  'base64'
)

/**
 * A small, ordinary vector image — the shape a `signature` field stores — and
 * the exact `Accept` header Chromium sends for an `<img>` request. The header
 * is copied verbatim because it names WebP before anything else, so a route that negotiates from
 * `Accept` alone picks WebP for a file it cannot decode.
 */
const SIGNATURE_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40"><path d="M4 30 C 30 2, 60 38, 116 10" stroke="#111" stroke-width="2" fill="none"/></svg>'
)
const BROWSER_IMAGE_ACCEPT = 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'

/** A short, real PDF — a non-image file that may still be asked for by an `<img>`. */
const MINIMAL_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
)

test.describe('US-BUCKETS-IMAGE-TRANSFORMS-002: image format conversion', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-009: format=webp converts image to WebP format',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored JPEG image
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting with format=webp
      const resp = await request.get(`/api/buckets/system/files/${key}?format=webp`)

      // THEN: Response is WebP
      expect(resp.status()).toBe(200)
      expect(resp.headers()['content-type']).toContain('image/webp')
      const buf = Buffer.from(await resp.body())
      expect(buf.subarray(0, 4).toString()).toBe('RIFF')
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-010: format=avif is refused with 400',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting with format=avif
      const resp = await request.get(`/api/buckets/system/files/${key}?format=avif`)

      // THEN: Refused, naming the value. AVIF is not offered because it is PLATFORM-CONDITIONAL:
      // `Bun.Image` has a `system` backend on macOS (AVIF via ImageIO) and a `bun` backend on Linux
      // carrying no AV1 encoder. A refusal is the same answer everywhere.
      //
      // Refusing at PARSE time also matters: an accepted-but-unencodable value
      // would surface as a 400 only after a storage download, and only on the
      // hosts that lack the codec.
      // The body is read through `errorResponseSchema` — the published
      // `ErrorResponse` component — rather than through an inline `{ error?:
      // string }` cast. That schema makes `message` REQUIRED, so the refusal and the envelope
      // carrying it are both checked.
      expect(resp.status()).toBe(400)
      const body = decodeOrThrow(errorResponseSchema)(await resp.json())
      expect(body.message).toContain('avif')

      // Positive control: the same route still transcodes to WebP, so the 400
      // above is about the VALUE and not a route that refuses every format.
      const webp = await request.get(`/api/buckets/system/files/${key}?format=webp`)
      expect(webp.status()).toBe(200)
      expect(
        Buffer.from(await webp.body())
          .subarray(0, 4)
          .toString()
      ).toBe('RIFF')
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-011: format=jpeg converts image to JPEG format',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored PNG image
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'logo.png', mimeType: 'image/png', buffer: PNG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting a PNG with format=jpeg
      const resp = await request.get(`/api/buckets/system/files/${key}?format=jpeg`)

      // THEN: Response is JPEG
      expect(resp.status()).toBe(200)
      expect(resp.headers()['content-type']).toContain('image/jpeg')
      const buf = Buffer.from(await resp.body())
      expect(buf[0]).toBe(0xff)
      expect(buf[1]).toBe(0xd8)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-012: format=png converts image to PNG format',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored JPEG image
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting with format=png
      const resp = await request.get(`/api/buckets/system/files/${key}?format=png`)

      // THEN: Response is PNG
      expect(resp.status()).toBe(200)
      expect(resp.headers()['content-type']).toContain('image/png')
      const buf = Buffer.from(await resp.body())
      expect(buf[0]).toBe(0x89)
      expect(buf[1]).toBe(0x50)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-013: format=origin returns original format regardless of Accept header',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored JPEG with browser that accepts WebP
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting with format=origin and Accept: image/webp
      const resp = await request.get(`/api/buckets/system/files/${key}?format=origin`, {
        headers: { Accept: 'image/webp,image/*' },
      })

      // THEN: Original JPEG format returned (not WebP)
      expect(resp.status()).toBe(200)
      expect(resp.headers()['content-type']).toContain('image/jpeg')
      const buf = Buffer.from(await resp.body())
      expect(buf[0]).toBe(0xff)
      expect(buf[1]).toBe(0xd8)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-014: without format param, server negotiates best format via Accept header',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored JPEG with browser that accepts WebP
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting without format, Accept: image/webp
      const resp = await request.get(`/api/buckets/system/files/${key}`, {
        headers: { Accept: 'image/webp,image/*' },
      })

      // THEN: WebP served (negotiated from Accept header)
      expect(resp.status()).toBe(200)
      expect(resp.headers()['content-type']).toContain('image/webp')
      const buf = Buffer.from(await resp.body())
      expect(buf.subarray(0, 4).toString()).toBe('RIFF')
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-015: response Content-Type matches actual output format',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Converting to PNG
      const resp = await request.get(`/api/buckets/system/files/${key}?format=png`)

      // THEN: Content-Type is image/png
      expect(resp.headers()['content-type']).toContain('image/png')
      const buf = Buffer.from(await resp.body())
      expect(buf[0]).toBe(0x89)
      expect(buf[1]).toBe(0x50)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-016: unsupported format value returns 400 Bad Request',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting with unsupported format
      const resp = await request.get(`/api/buckets/system/files/${key}?format=bmp`)

      // THEN: 400 Bad Request
      expect(resp.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-048: a browser image request for a stored SVG is served the original SVG, not a transcode',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored SVG — what a signature control saves
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'signature.svg', mimeType: 'image/svg+xml', buffer: SIGNATURE_SVG },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: It is requested the way an `<img src>` requests it — no transform
      // parameter, and the browser's own image `Accept` header, WebP first
      const resp = await request.get(`/api/buckets/system/files/${key}`, {
        headers: { Accept: BROWSER_IMAGE_ACCEPT },
      })

      // THEN: The original SVG is served. `Accept` is a preference, never a
      // demand: a file the server cannot transcode is answered as it is stored,
      // which is what the same URL answers with no `Accept` at all.
      expect(resp.status(), 'a vector image is served, not refused').toBe(200)
      expect(resp.headers()['content-type']).toContain('image/svg+xml')
      expect(Buffer.from(await resp.body()).equals(SIGNATURE_SVG), 'the stored bytes').toBe(true)

      // AND: The SVG keeps the safety headers it is always served with — an
      // active image type is never rendered inline as a document.
      expect(resp.headers()['content-disposition'] ?? '').toContain('attachment')
      expect(resp.headers()['content-security-policy'] ?? '').toContain("default-src 'none'")
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-049: a non-image file requested with an image Accept header is served unchanged',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored PDF
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'quote.pdf', mimeType: 'application/pdf', buffer: MINIMAL_PDF },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: A browser asks for it with an image `Accept` header — an `<img>`
      // pointed at the wrong file, or a preview probing it
      const resp = await request.get(`/api/buckets/system/files/${key}`, {
        headers: { Accept: BROWSER_IMAGE_ACCEPT },
      })

      // THEN: It is served as itself — its own type, its own bytes
      expect(resp.status(), 'a non-image file is served, not refused').toBe(200)
      expect(resp.headers()['content-type']).toContain('application/pdf')
      expect(Buffer.from(await resp.body()).equals(MINIMAL_PDF), 'the stored bytes').toBe(true)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-050: an explicit transform parameter on a stored SVG is still refused with 400',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored SVG
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'signature.svg', mimeType: 'image/svg+xml', buffer: SIGNATURE_SVG },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: A caller explicitly asks for a raster transform of it
      const asWebp = await request.get(`/api/buckets/system/files/${key}?format=webp`)
      const resized = await request.get(`/api/buckets/system/files/${key}?width=64`)

      // THEN: Both are refused with 400 — an explicit demand the server cannot
      // honour is an error, where an `Accept` preference (`-048`) is not
      expect(asWebp.status(), '?format=webp on a vector image').toBe(400)
      expect(resized.status(), '?width= on a vector image').toBe(400)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-FORMAT-REGRESSION: image format conversion works end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      await startServerWithSchema({
        name: 'fmt-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      const jpegUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const jpegKey = ((await jpegUpload.json()) as { key: string }).key

      const pngUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'logo.png', mimeType: 'image/png', buffer: PNG_1X1 },
        },
      })
      const pngKey = ((await pngUpload.json()) as { key: string }).key

      await test.step('APP-BUCKETS-TRANSFORMS-009: format=webp', async () => {
        const r = await request.get(`/api/buckets/system/files/${jpegKey}?format=webp`)
        expect(r.status()).toBe(200)
        const buf = Buffer.from(await r.body())
        expect(buf.subarray(0, 4).toString()).toBe('RIFF')
      })

      await test.step('APP-BUCKETS-TRANSFORMS-010: format=avif is refused', async () => {
        const r = await request.get(`/api/buckets/system/files/${jpegKey}?format=avif`)
        expect(r.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-011: format=jpeg', async () => {
        const r = await request.get(`/api/buckets/system/files/${pngKey}?format=jpeg`)
        expect(r.status()).toBe(200)
        const buf = Buffer.from(await r.body())
        expect(buf[0]).toBe(0xff)
        expect(buf[1]).toBe(0xd8)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-012: format=png', async () => {
        const r = await request.get(`/api/buckets/system/files/${jpegKey}?format=png`)
        expect(r.status()).toBe(200)
        const buf = Buffer.from(await r.body())
        expect(buf[0]).toBe(0x89)
        expect(buf[1]).toBe(0x50)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-013: format=origin preserves original', async () => {
        const r = await request.get(`/api/buckets/system/files/${jpegKey}?format=origin`)
        expect(r.status()).toBe(200)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-014: auto-negotiation via Accept', async () => {
        const r = await request.get(`/api/buckets/system/files/${jpegKey}`, {
          headers: { Accept: 'image/webp,image/*' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-015: Content-Type matches output', async () => {
        const r = await request.get(`/api/buckets/system/files/${jpegKey}?format=png`)
        expect(r.headers()['content-type']).toContain('image/png')
        const buf = Buffer.from(await r.body())
        expect(buf[0]).toBe(0x89)
        expect(buf[1]).toBe(0x50)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-016: unsupported format returns 400', async () => {
        const r = await request.get(`/api/buckets/system/files/${jpegKey}?format=bmp`)
        expect(r.status()).toBe(400)
      })

      const svgUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'signature.svg', mimeType: 'image/svg+xml', buffer: SIGNATURE_SVG },
        },
      })
      const svgKey = ((await svgUpload.json()) as { key: string }).key

      await test.step('APP-BUCKETS-TRANSFORMS-048: a browser image request serves the original SVG', async () => {
        const r = await request.get(`/api/buckets/system/files/${svgKey}`, {
          headers: { Accept: BROWSER_IMAGE_ACCEPT },
        })
        expect(r.status()).toBe(200)
        expect(r.headers()['content-type']).toContain('image/svg+xml')
        expect(Buffer.from(await r.body()).equals(SIGNATURE_SVG)).toBe(true)
        expect(r.headers()['content-disposition'] ?? '').toContain('attachment')
        expect(r.headers()['content-security-policy'] ?? '').toContain("default-src 'none'")
      })

      await test.step('APP-BUCKETS-TRANSFORMS-049: a non-image file with an image Accept is served unchanged', async () => {
        const pdfUpload = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'quote.pdf', mimeType: 'application/pdf', buffer: MINIMAL_PDF },
          },
        })
        const pdfKey = ((await pdfUpload.json()) as { key: string }).key
        const r = await request.get(`/api/buckets/system/files/${pdfKey}`, {
          headers: { Accept: BROWSER_IMAGE_ACCEPT },
        })
        expect(r.status()).toBe(200)
        expect(r.headers()['content-type']).toContain('application/pdf')
      })

      await test.step('APP-BUCKETS-TRANSFORMS-050: an explicit transform on an SVG is still refused', async () => {
        const r = await request.get(`/api/buckets/system/files/${svgKey}?format=webp`)
        expect(r.status()).toBe(400)
      })
    }
  )
})
