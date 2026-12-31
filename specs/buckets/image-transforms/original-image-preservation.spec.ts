/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { errorResponseSchema } from '@/domain/models/api/error'
import { test, expect } from '@/specs/fixtures'
import { UNDECODABLE_JPEG } from '@/specs/fixtures/image'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for original image preservation
 *
 */

/**
 * A minimal valid 1x1 JPEG. Used as the "stored JPEG image" fixture so the
 * bucket download route has real image bytes to transcode.
 */
const JPEG_1X1 = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCDgB1If//Z',
  'base64'
)

/**
 * A minimal valid 1x1 PNG. Used as the "stored PNG image" fixture.
 */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

test.describe('US-BUCKETS-IMAGE-TRANSFORMS-007: original image preservation', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-040: original file bytes remain identical after transform requests',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'orig-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }
      const original = await request.get(`/api/buckets/system/files/${key}?format=origin`)
      const originalBody = await original.body()
      // WHEN: Multiple transform requests are made
      await request.get(`/api/buckets/system/files/${key}?width=100`)
      await request.get(`/api/buckets/system/files/${key}?width=50&format=webp`)
      // THEN: Original file is unchanged
      const afterTransform = await request.get(`/api/buckets/system/files/${key}?format=origin`)
      const afterBody = await afterTransform.body()
      expect(Buffer.from(afterBody).equals(Buffer.from(originalBody))).toBe(true)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-041: requesting without transform params returns unmodified original',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored JPEG image
      await startServerWithSchema({
        name: 'orig-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }
      // WHEN: Requesting with format=origin (no transcode, original format)
      const resp = await request.get(`/api/buckets/system/files/${key}?format=origin`)
      // THEN: Original JPEG returned unmodified
      expect(resp.status()).toBe(200)
      expect(resp.headers()['content-type']).toContain('image/jpeg')
      const buf = Buffer.from(await resp.body())
      expect(buf.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-042: deleting the cache does not affect original file availability',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A stored image with cached transforms.
      // The transform-cache clear endpoint is admin-only, so an admin session
      // is required to exercise the cache-delete path.
      await startServerWithSchema({
        name: 'orig-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }
      await request.get(`/api/buckets/system/files/${key}?width=200`) // create cache
      // WHEN: Transform cache is cleared
      const cleared = await request.delete('/api/admin/storage/transform-cache')
      expect(cleared.status()).toBe(200)
      // THEN: Original file still accessible
      const resp = await request.get(`/api/buckets/system/files/${key}?format=origin`)
      expect(resp.status()).toBe(200)
      const buf = Buffer.from(await resp.body())
      expect(buf.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-043: undecodable files with transform params return 400',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: Two stored files the pipeline cannot decode, for different
      // reasons, plus a real image as the positive control
      await startServerWithSchema({
        name: 'orig-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      const uploadBytes = async (name: string, mimeType: string, buffer: Buffer) => {
        const upload = await request.post('/api/buckets/system/files', {
          multipart: { file: { name, mimeType, buffer } },
        })
        return ((await upload.json()) as { key: string }).key
      }

      const pdfKey = await uploadBytes('doc.pdf', 'application/pdf', Buffer.from('%PDF-fake'))
      // A JPEG whose headers parse but whose scan names an undefined Huffman
      // table, so `Bun.Image` reads its metadata and then refuses to decode it.
      // See `UNDECODABLE_JPEG` for the construction. It is the sharpest case available: an
      // extension, a MIME type and a magic number that all say "image", so nothing short of
      // attempting the decode can tell it apart from a transformable file.
      const brokenJpegKey = await uploadBytes('photo.jpg', 'image/jpeg', UNDECODABLE_JPEG)
      const goodPngKey = await uploadBytes('logo.png', 'image/png', PNG_1X1)

      // WHEN: Each is requested with transform params
      const pdfResp = await request.get(`/api/buckets/system/files/${pdfKey}?width=200`)
      const brokenResp = await request.get(
        `/api/buckets/system/files/${brokenJpegKey}?width=200&format=png`
      )
      const goodResp = await request.get(`/api/buckets/system/files/${goodPngKey}?width=200`)

      // THEN: Both undecodable files are REPORTED as 400 rather than answered
      // with their own bytes and a 200.
      expect(pdfResp.status()).toBe(400)
      expect(brokenResp.status()).toBe(400)

      // Positive control: a decodable image still transforms, so the two 400s
      // above are about the INPUT and not about the route refusing everything.
      expect(goodResp.status()).toBe(200)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-044: a stored PNG transforms successfully',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: Various image types stored
      await startServerWithSchema({
        name: 'orig-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'logo.png', mimeType: 'image/png', buffer: PNG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }
      // WHEN: Requesting transforms on a PNG
      const resp = await request.get(`/api/buckets/system/files/${key}?width=100`)
      // THEN: PNG transform succeeds
      expect(resp.status()).toBe(200)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-051: the 400 for an undecodable stored file answers one fixed message, whatever the decoder said',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: Two stored images the pipeline cannot decode for different
      // reasons: a PNG whose bytes are no image at all, and a JPEG whose
      // headers parse but whose image data does not
      await startServerWithSchema({
        name: 'orig-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      const uploadBytes = async (name: string, mimeType: string, buffer: Buffer) => {
        const upload = await request.post('/api/buckets/system/files', {
          multipart: { file: { name, mimeType, buffer } },
        })
        return ((await upload.json()) as { key: string }).key
      }
      const garbageKey = await uploadBytes('logo.png', 'image/png', Buffer.from('not-a-png'))
      const brokenJpegKey = await uploadBytes('holiday.jpg', 'image/jpeg', UNDECODABLE_JPEG)

      // WHEN: Each is requested with transform parameters
      const pngResp = await request.get(`/api/buckets/system/files/${garbageKey}?width=200`)
      const jpegResp = await request.get(
        `/api/buckets/system/files/${brokenJpegKey}?width=200&format=png`
      )

      // THEN: Both are refused with 400 in the canonical envelope
      expect(pngResp.status()).toBe(400)
      expect(jpegResp.status()).toBe(400)
      const pngBody = decodeOrThrow(errorResponseSchema)(await pngResp.json())
      const jpegBody = decodeOrThrow(errorResponseSchema)(await jpegResp.json())
      expect(pngBody.code).toBe('BAD_REQUEST')
      expect(jpegBody.code).toBe('BAD_REQUEST')

      // AND: the message is the same fixed sentence for both. The decoder
      // fails differently on the two files, so two equal messages prove that
      // nothing of its own error reached the caller; the cause stays in the
      // server's log, under the request id.
      expect(pngBody.message).toBe('Stored file is not a decodable image')
      expect(jpegBody.message).toBe(pngBody.message)
      expect(pngBody.error).toBe(pngBody.message)
      expect(jpegBody.error).toBe(pngBody.message)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-ORIGINAL-REGRESSION: original preservation works end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // An admin session is used so the regression can also exercise the
      // admin-only transform-cache clear endpoint (step 042). An admin can
      // read private-bucket files too, so all other steps still hold.
      await startServerWithSchema({
        name: 'orig-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()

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

      const pdfUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'doc.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-fake') },
        },
      })
      const pdfKey = ((await pdfUpload.json()) as { key: string }).key

      const garbagePngUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not-a-png') },
        },
      })
      const garbagePngKey = ((await garbagePngUpload.json()) as { key: string }).key

      const brokenJpegUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'holiday.jpg', mimeType: 'image/jpeg', buffer: UNDECODABLE_JPEG },
        },
      })
      const brokenJpegKey = ((await brokenJpegUpload.json()) as { key: string }).key

      await test.step('APP-BUCKETS-TRANSFORMS-040: originals unchanged after transforms', async () => {
        const original = await request.get(`/api/buckets/system/files/${jpegKey}?format=origin`)
        expect(original.status()).toBe(200)
        const originalBuf = Buffer.from(await original.body())
        await request.get(`/api/buckets/system/files/${jpegKey}?width=100`)
        const after = await request.get(`/api/buckets/system/files/${jpegKey}?format=origin`)
        expect(after.status()).toBe(200)
        const afterBuf = Buffer.from(await after.body())
        expect(originalBuf.equals(afterBuf)).toBe(true)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-041: no params returns original', async () => {
        const resp = await request.get(`/api/buckets/system/files/${jpegKey}?format=origin`)
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-042: cache delete preserves original', async () => {
        const cleared = await request.delete('/api/admin/storage/transform-cache')
        expect(cleared.status()).toBe(200)
        expect(
          (await request.get(`/api/buckets/system/files/${jpegKey}?format=origin`)).status()
        ).toBe(200)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-043: undecodable + transform = 400', async () => {
        expect((await request.get(`/api/buckets/system/files/${pdfKey}?width=200`)).status()).toBe(
          400
        )
      })

      await test.step('APP-BUCKETS-TRANSFORMS-051: an undecodable file answers one fixed message', async () => {
        const pngResp = await request.get(`/api/buckets/system/files/${garbagePngKey}?width=200`)
        const jpegResp = await request.get(
          `/api/buckets/system/files/${brokenJpegKey}?width=200&format=png`
        )
        expect(pngResp.status()).toBe(400)
        expect(jpegResp.status()).toBe(400)
        const pngBody = decodeOrThrow(errorResponseSchema)(await pngResp.json())
        const jpegBody = decodeOrThrow(errorResponseSchema)(await jpegResp.json())
        expect(pngBody.code).toBe('BAD_REQUEST')
        expect(pngBody.message).toBe('Stored file is not a decodable image')
        expect(jpegBody.message).toBe(pngBody.message)
        expect(jpegBody.error).toBe(pngBody.message)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-044: a stored PNG transforms', async () => {
        expect((await request.get(`/api/buckets/system/files/${pngKey}?width=100`)).status()).toBe(
          200
        )
      })
    }
  )
})
