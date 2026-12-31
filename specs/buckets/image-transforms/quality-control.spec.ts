/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { detectImageFormat, makeTestPng } from '@/specs/fixtures/image'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for image quality control
 *
 */

/**
 * The source image every spec here transcodes.
 *
 * Deliberately non-square (4:1) and carrying a real two-axis gradient, so the
 * encoder's `quality` setting measurably changes the encoded byte size — which
 * is what the size-ordering assertions below rest on. A flat or 1x1 fixture
 * compresses to nearly the same bytes at every quality and would make those
 * assertions unfailable.
 *
 * An undecodable JPEG is exercised on purpose, as a 400, by APP-BUCKETS-TRANSFORMS-043 (see
 * `UNDECODABLE_JPEG` in `specs/fixtures/image.ts`).
 */
const SOURCE_PNG = makeTestPng(200, 50)

/**
 * Upload {@link SOURCE_PNG} to the default bucket and return the storage key.
 * The bucket download route serves files by the storage key the upload handler
 * assigns (`<uuid>-<original-filename>`), so a quality-control request needs a
 * real stored image to transcode.
 */
async function uploadStoredImage(request: APIRequestContext): Promise<string> {
  const upload = await request.post('/api/buckets/system/files', {
    multipart: {
      file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_PNG },
    },
  })
  const { key } = (await upload.json()) as { key: string }
  return key
}

test.describe('US-BUCKETS-IMAGE-TRANSFORMS-003: quality control', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-017: quality parameter accepts integer values 1-100',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'q-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting at each end of the accepted range, pinned to a lossy
      // format so `quality` is actually consulted
      const lo = await request.get(`/api/buckets/system/files/${key}?quality=1&format=jpeg`)
      const hi = await request.get(`/api/buckets/system/files/${key}?quality=100&format=jpeg`)

      // THEN: Both boundaries transcode. The BYTES are checked, not just the
      // status: a passthrough would answer 200 with the stored PNG, and
      // `detectImageFormat` is what tells the two apart.
      expect(lo.status()).toBe(200)
      expect(hi.status()).toBe(200)
      expect(detectImageFormat(new Uint8Array(await lo.body()))).toBe('jpeg')
      expect(detectImageFormat(new Uint8Array(await hi.body()))).toBe('jpeg')
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-018: higher quality values produce larger file sizes',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'q-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting at quality=20 vs quality=90
      const lowQ = await request.get(`/api/buckets/system/files/${key}?quality=20&format=jpeg`)
      const highQ = await request.get(`/api/buckets/system/files/${key}?quality=90&format=jpeg`)

      // THEN: High quality produces larger response. This is the assertion
      // that needs a decodable, detailed source: on a 1x1 or a flat fixture
      // both qualities encode to nearly identical byte counts, and on an
      // undecodable one neither response is a JPEG at all.
      const lowBuf = Buffer.from(await lowQ.body())
      const highBuf = Buffer.from(await highQ.body())
      expect(detectImageFormat(new Uint8Array(lowBuf))).toBe('jpeg')
      expect(detectImageFormat(new Uint8Array(highBuf))).toBe('jpeg')
      expect(highBuf.length).toBeGreaterThan(lowBuf.length)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-019: default quality is 80 when not specified',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'q-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting with no quality parameter, and with an explicit 80
      const implicit = await request.get(`/api/buckets/system/files/${key}?format=jpeg`)
      const explicit80 = await request.get(
        `/api/buckets/system/files/${key}?quality=80&format=jpeg`
      )
      const explicit20 = await request.get(
        `/api/buckets/system/files/${key}?quality=20&format=jpeg`
      )

      // THEN: The implicit response is byte-identical to the explicit 80, and
      // different from a different quality. Asserting only `status === 200`
      // would hold for ANY default — including no quality being applied at
      // all — so the comparison is what actually pins the number to 80.
      const implicitBytes = Buffer.from(await implicit.body())
      expect(implicit.status()).toBe(200)
      expect(implicitBytes.equals(Buffer.from(await explicit80.body()))).toBe(true)
      expect(implicitBytes.equals(Buffer.from(await explicit20.body()))).toBe(false)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-020: quality values outside 1-100 return 400 Bad Request',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'q-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting with quality=0
      const resp0 = await request.get(`/api/buckets/system/files/${key}?quality=0`)
      // THEN: Server returns 400 for quality below minimum
      expect(resp0.status()).toBe(400)

      // WHEN: Requesting with quality=101
      const resp101 = await request.get(`/api/buckets/system/files/${key}?quality=101`)
      // THEN: Server returns 400 for quality above maximum
      expect(resp101.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-021: quality applies to lossy formats (JPEG, WebP)',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'q-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting each lossy format at two qualities. AVIF is absent
      // from this list because the surface does not offer it — it is not encodable on `Bun.Image`'s
      // `bun` backend, which is what runs on Linux.
      const jpegLow = await request.get(`/api/buckets/system/files/${key}?quality=20&format=jpeg`)
      const jpegHigh = await request.get(`/api/buckets/system/files/${key}?quality=90&format=jpeg`)
      const webpLow = await request.get(`/api/buckets/system/files/${key}?quality=20&format=webp`)
      const webpHigh = await request.get(`/api/buckets/system/files/${key}?quality=90&format=webp`)

      // THEN: Quality changes the encoded size for BOTH lossy formats. Testing
      // only JPEG would leave the WebP encoder free to ignore `quality`
      // entirely while the spec still passed.
      const jl = Buffer.from(await jpegLow.body())
      const jh = Buffer.from(await jpegHigh.body())
      const wl = Buffer.from(await webpLow.body())
      const wh = Buffer.from(await webpHigh.body())
      expect(detectImageFormat(new Uint8Array(jl))).toBe('jpeg')
      expect(detectImageFormat(new Uint8Array(wl))).toBe('webp')
      expect(jh.length).toBeGreaterThan(jl.length)
      expect(wh.length).toBeGreaterThan(wl.length)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-022: quality parameter is ignored for lossless PNG output',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'q-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting PNG at two very different qualities
      const q10 = await request.get(`/api/buckets/system/files/${key}?quality=10&format=png`)
      const q90 = await request.get(`/api/buckets/system/files/${key}?quality=90&format=png`)

      // THEN: The two responses are byte-identical — which is what "ignored"
      // MEANS. PNG magic bytes alone would hold just as well if the quality had been applied.
      const b10 = Buffer.from(await q10.body())
      expect(detectImageFormat(new Uint8Array(b10))).toBe('png')
      expect(b10.equals(Buffer.from(await q90.body()))).toBe(true)

      // Control: the two being equal is only meaningful if the pipeline RAN.
      // A passthrough returns the stored bytes for both requests, which are
      // trivially equal to each other — so without this the assertion above
      // holds just as well when no transform happened at all.
      expect(b10.equals(SOURCE_PNG)).toBe(false)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-QUALITY-REGRESSION: quality control works end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      await startServerWithSchema({
        name: 'q-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      await test.step('APP-BUCKETS-TRANSFORMS-017: quality 1-100 accepted', async () => {
        const resp = await request.get(`/api/buckets/system/files/${key}?quality=1&format=jpeg`)
        expect(resp.status()).toBe(200)
        expect(detectImageFormat(new Uint8Array(await resp.body()))).toBe('jpeg')
      })

      await test.step('APP-BUCKETS-TRANSFORMS-018: higher quality = larger size', async () => {
        const lowQ = await request.get(`/api/buckets/system/files/${key}?quality=20&format=jpeg`)
        const highQ = await request.get(`/api/buckets/system/files/${key}?quality=90&format=jpeg`)
        const lowBuf = Buffer.from(await lowQ.body())
        const highBuf = Buffer.from(await highQ.body())
        expect(highBuf.length).toBeGreaterThan(lowBuf.length)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-019: default quality is 80', async () => {
        const implicit = await request.get(`/api/buckets/system/files/${key}?format=jpeg`)
        const explicit = await request.get(
          `/api/buckets/system/files/${key}?quality=80&format=jpeg`
        )
        expect(Buffer.from(await implicit.body()).equals(Buffer.from(await explicit.body()))).toBe(
          true
        )
      })

      await test.step('APP-BUCKETS-TRANSFORMS-020: invalid quality returns 400', async () => {
        expect((await request.get(`/api/buckets/system/files/${key}?quality=0`)).status()).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-021: quality applies to lossy formats', async () => {
        const low = await request.get(`/api/buckets/system/files/${key}?quality=20&format=webp`)
        const high = await request.get(`/api/buckets/system/files/${key}?quality=90&format=webp`)
        expect(Buffer.from(await high.body()).length).toBeGreaterThan(
          Buffer.from(await low.body()).length
        )
      })

      await test.step('APP-BUCKETS-TRANSFORMS-022: quality ignored for PNG', async () => {
        const q10 = await request.get(`/api/buckets/system/files/${key}?quality=10&format=png`)
        const q90 = await request.get(`/api/buckets/system/files/${key}?quality=90&format=png`)
        expect(Buffer.from(await q10.body()).equals(Buffer.from(await q90.body()))).toBe(true)
      })
    }
  )
})
