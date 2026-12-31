/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { errorResponseSchema } from '@/domain/models/api/error'
import { test, expect } from '@/specs/fixtures'
import { makeOversizedHeaderPng, makeTestPng, readPngDimensions } from '@/specs/fixtures/image'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for on-the-fly image resize
 *
 * ## The oracle these specs use
 *
 * Every assertion below reads the DECODED DIMENSIONS of the returned bytes,
 * never just the status code. A `200` with a non-empty body is what a pipeline returning the stored
 * bytes untouched would answer too.
 *
 * The source images here are non-square on purpose: against a square source an
 * aspect-preserving resize, a stretch, and a no-op are indistinguishable.
 */

/** A 4:1 source. Resizing it to width 200 must yield exactly 200x50. */
const SOURCE_4_TO_1 = makeTestPng(400, 100)

/** A 3:2 source, so an auto-calculated dimension is a distinct, checkable number. */
const SOURCE_3_TO_2 = makeTestPng(300, 200)

test.describe('US-BUCKETS-IMAGE-TRANSFORMS-001: on-the-fly image resize', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-001: width parameter resizes image to specified pixel width',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored 400x100 image
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_4_TO_1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting the image with width=200
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200&format=png`)

      // THEN: The returned bytes really are 200px wide, with the 4:1 aspect
      // ratio preserved. Serving the stored original would answer 400x100.
      expect(resp.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
        width: 200,
        height: 50,
      })
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-002: height parameter resizes image to specified pixel height',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored 400x100 image
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_4_TO_1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting with height=50 only
      const resp = await request.get(`/api/buckets/system/files/${key}?height=50&format=png`)

      // THEN: Height is honoured and width follows the aspect ratio
      expect(resp.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
        width: 200,
        height: 50,
      })
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-003: fit=inside scales within the box preserving aspect ratio',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored 400x100 image
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_4_TO_1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Asking for a 200x200 box with fit=inside
      const resp = await request.get(
        `/api/buckets/system/files/${key}?width=200&height=200&fit=inside&format=png`
      )

      // THEN: The image is scaled to fit INSIDE the box rather than filled to
      // it — 200x50, not 200x200. The output is deliberately allowed to be
      // smaller than the requested box; that is what preserving the aspect
      // ratio without a crop primitive means.
      expect(resp.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
        width: 200,
        height: 50,
      })
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-004: an unsupported fit value returns 400 Bad Request',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_4_TO_1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting fit modes the pipeline cannot perform. `cover` and
      // `contain` both need to crop or pad the output; there is no crop
      // primitive, so they are refused rather than quietly turned into a
      // stretch that would distort every image served through them.
      for (const fit of ['cover', 'contain', 'outside', 'nonsense']) {
        const resp = await request.get(
          `/api/buckets/system/files/${key}?width=200&height=200&fit=${fit}`
        )

        // THEN: 400 with a message naming the value. A typo reports itself instead of changing the
        // output. Read through the published `ErrorResponse` component rather than an inline cast:
        // `message` is required there, so a body without one is not the documented envelope.
        expect(resp.status(), `fit=${fit} must be rejected`).toBe(400)
        const body = decodeOrThrow(errorResponseSchema)(await resp.json())
        expect(body.message, `fit=${fit} rejection must name the value`).toContain(fit)
      }
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-005: fit=fill stretches to exact dimensions',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored 400x100 image
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_4_TO_1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Asking for 200x200 with fit=fill
      const resp = await request.get(
        `/api/buckets/system/files/${key}?width=200&height=200&fit=fill&format=png`
      )

      // THEN: Exactly 200x200 — the aspect ratio is deliberately discarded.
      // This is the one mode that distorts, which is why it must be asked for
      // by name and is never a default.
      expect(resp.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
        width: 200,
        height: 200,
      })
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-006: width/height outside 1-2500 returns 400 Bad Request',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_4_TO_1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting a dimension outside the accepted range
      const tooLarge = await request.get(`/api/buckets/system/files/${key}?width=3000`)
      const tooSmall = await request.get(`/api/buckets/system/files/${key}?height=0`)

      // THEN: Both are rejected
      expect(tooLarge.status()).toBe(400)
      expect(tooSmall.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-007: providing only width auto-calculates height preserving aspect ratio',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored 300x200 image (3:2)
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_3_TO_2 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting width=150 with no height
      const resp = await request.get(`/api/buckets/system/files/${key}?width=150&format=png`)

      // THEN: Height is derived from the source ratio — 100, not 150 and not
      // the source's 200. A different aspect ratio than the other specs on
      // purpose, so a hard-coded square answer cannot satisfy this.
      expect(resp.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
        width: 150,
        height: 100,
      })
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-008: providing only height auto-calculates width preserving aspect ratio',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored 300x200 image (3:2)
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_3_TO_2 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: Requesting height=100 with no width
      const resp = await request.get(`/api/buckets/system/files/${key}?height=100&format=png`)

      // THEN: Width is derived from the source ratio — 150
      expect(resp.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
        width: 150,
        height: 100,
      })
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-047: a transform of a stored image whose header declares more than 50 million pixels is refused with 422 before decoding, while the original still downloads untouched',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored PNG of a few hundred bytes whose header declares
      // 16000x16000 — 256 million pixels, about 1 GiB once decoded — next to
      // an ordinary image in the same bucket
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const oversized = makeOversizedHeaderPng(16_000, 16_000)
      const uploadOversized = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'poster.png', mimeType: 'image/png', buffer: oversized },
        },
      })
      expect(uploadOversized.status()).toBe(201)
      const { key } = (await uploadOversized.json()) as { key: string }
      const uploadOrdinary = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_4_TO_1 },
        },
      })
      const { key: ordinaryKey } = (await uploadOrdinary.json()) as { key: string }

      // WHEN: A client asks for resized variants of the oversized image —
      // each distinct width would be a fresh full-size decode
      for (const width of [200, 201]) {
        const resp = await request.get(`/api/buckets/system/files/${key}?width=${width}&format=png`)

        // THEN: It is refused as unprocessable, in the canonical error
        // envelope, with a message naming the declared size and the pixel
        // limit — distinct from the 400 an undecodable file answers, which is
        // what a decode attempt on these missing rows would produce
        expect(resp.status(), `width=${width}`).toBe(422)
        const body = decodeOrThrow(errorResponseSchema)(await resp.json())
        expect(body.message).toMatch(/16000\s*[x×]\s*16000/)
        expect(body.message).toMatch(/pixel/i)
      }

      // AND: The refusal is a transform rule, not a storage one: the original
      // still downloads byte for byte
      const original = await request.get(`/api/buckets/system/files/${key}`)
      expect(original.status()).toBe(200)
      expect(Buffer.from(await original.body()).equals(oversized)).toBe(true)

      // CONTROL: an ordinary image in the same bucket still transforms, so the
      // 422 above is about the declared size and not a broken pipeline
      const ordinary = await request.get(
        `/api/buckets/system/files/${ordinaryKey}?width=200&format=png`
      )
      expect(ordinary.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await ordinary.body()))).toEqual({
        width: 200,
        height: 50,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-RESIZE-REGRESSION: on-the-fly image resize works end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: One app serving one 400x100 and one 300x200 stored image
      await startServerWithSchema({
        name: 'img-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      const uploadWide = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'wide.png', mimeType: 'image/png', buffer: SOURCE_4_TO_1 },
        },
      })
      const { key: wide } = (await uploadWide.json()) as { key: string }

      const uploadRatio = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'ratio.png', mimeType: 'image/png', buffer: SOURCE_3_TO_2 },
        },
      })
      const { key: ratio } = (await uploadRatio.json()) as { key: string }

      await test.step('APP-BUCKETS-TRANSFORMS-001: width resizes', async () => {
        const resp = await request.get(`/api/buckets/system/files/${wide}?width=200&format=png`)
        expect(resp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
          width: 200,
          height: 50,
        })
      })

      await test.step('APP-BUCKETS-TRANSFORMS-002: height resizes', async () => {
        const resp = await request.get(`/api/buckets/system/files/${wide}?height=50&format=png`)
        expect(resp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
          width: 200,
          height: 50,
        })
      })

      await test.step('APP-BUCKETS-TRANSFORMS-003: fit=inside', async () => {
        const resp = await request.get(
          `/api/buckets/system/files/${wide}?width=200&height=200&fit=inside&format=png`
        )
        expect(resp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
          width: 200,
          height: 50,
        })
      })

      await test.step('APP-BUCKETS-TRANSFORMS-004: unsupported fit returns 400', async () => {
        const resp = await request.get(
          `/api/buckets/system/files/${wide}?width=200&height=200&fit=cover`
        )
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-005: fit=fill', async () => {
        const resp = await request.get(
          `/api/buckets/system/files/${wide}?width=200&height=200&fit=fill&format=png`
        )
        expect(resp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
          width: 200,
          height: 200,
        })
      })

      await test.step('APP-BUCKETS-TRANSFORMS-006: invalid range returns 400', async () => {
        const resp = await request.get(`/api/buckets/system/files/${wide}?width=3000`)
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-007: width only auto-calculates height', async () => {
        const resp = await request.get(`/api/buckets/system/files/${ratio}?width=150&format=png`)
        expect(resp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
          width: 150,
          height: 100,
        })
      })

      await test.step('APP-BUCKETS-TRANSFORMS-008: height only auto-calculates width', async () => {
        const resp = await request.get(`/api/buckets/system/files/${ratio}?height=100&format=png`)
        expect(resp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
          width: 150,
          height: 100,
        })
      })

      // story: an oversized source is refused before it is decoded — same app, same session
      await test.step('APP-BUCKETS-TRANSFORMS-RESIZE-REGRESSION-2: an oversized source is refused before it is decoded — APP-BUCKETS-TRANSFORMS-047: a 16000x16000 header is refused with 422, the original downloads', async () => {
        const oversized = makeOversizedHeaderPng(16_000, 16_000)
        const upload = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'poster.png', mimeType: 'image/png', buffer: oversized },
          },
        })
        const { key } = (await upload.json()) as { key: string }
        const resp = await request.get(`/api/buckets/system/files/${key}?width=200&format=png`)
        expect(resp.status()).toBe(422)
        const body = decodeOrThrow(errorResponseSchema)(await resp.json())
        expect(body.message).toMatch(/pixel/i)
        const original = await request.get(`/api/buckets/system/files/${key}`)
        expect(original.status()).toBe(200)
      })
    }
  )
})
