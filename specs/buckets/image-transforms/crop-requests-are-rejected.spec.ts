/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { errorResponseSchema } from '@/domain/models/api/error'
import { test, expect } from '@/specs/fixtures'
import { makeTestPng, readPngDimensions } from '@/specs/fixtures/image'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for crop requests, which are refused
 *
 * ## Why this file asserts refusals
 *
 * The image pipeline exposes no crop primitive. `?crop=` is therefore refused, and so are
 * `fit=cover` / `fit=contain`, both of which are crop-or-pad modes.
 * Refusing is the point: a parameter accepted and quietly ignored would answer `200` with an image
 * that is not cropped, where a `400` names what to remove.
 *
 * APP-BUCKETS-TRANSFORMS-028 is the positive control. Without it, a route that
 * answered `400` to *every* request would satisfy all five refusal specs above
 * it, and this file would prove nothing.
 */

/** A 4:1 source — non-square, so a real resize is observable in the bytes. */
const SOURCE_4_TO_1 = makeTestPng(400, 100)

/** The app config every spec in this file boots. */
const CROP_APP = {
  name: 'crop-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
} as const

/** Upload {@link SOURCE_4_TO_1} to the default bucket and return its storage key. */
async function uploadSourceImage(request: APIRequestContext): Promise<string> {
  const upload = await request.post('/api/buckets/system/files', {
    multipart: {
      file: { name: 'photo.png', mimeType: 'image/png', buffer: SOURCE_4_TO_1 },
    },
  })
  const { key } = (await upload.json()) as { key: string }
  return key
}

test.describe('US-BUCKETS-IMAGE-TRANSFORMS-004: crop requests are rejected', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-023: crop=center is rejected with 400 Bad Request',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema(CROP_APP)
      await createAuthenticatedUser()
      const key = await uploadSourceImage(request)

      // WHEN: Requesting a centre crop
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200&crop=center`)

      // THEN: Refused, naming the parameter so the operator knows what to
      // delete.
      expect(resp.status()).toBe(400)
      const body = decodeOrThrow(errorResponseSchema)(await resp.json())
      expect(body.message).toContain('crop')
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-024: crop=entropy is rejected with 400 Bad Request',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema(CROP_APP)
      await createAuthenticatedUser()
      const key = await uploadSourceImage(request)

      // WHEN: Requesting entropy-based smart cropping
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200&crop=entropy`)

      // THEN: Refused. Smart cropping has no replacement — degrading it to a
      // centre crop would answer 200 with a differently-framed image.
      expect(resp.status()).toBe(400)
      const body = decodeOrThrow(errorResponseSchema)(await resp.json())
      expect(body.message).toContain('crop')
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-025: crop=attention is rejected with 400 Bad Request',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema(CROP_APP)
      await createAuthenticatedUser()
      const key = await uploadSourceImage(request)

      // WHEN: Requesting attention-based smart cropping
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200&crop=attention`)

      // THEN: Refused
      expect(resp.status()).toBe(400)
      const body = decodeOrThrow(errorResponseSchema)(await resp.json())
      expect(body.message).toContain('crop')
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-026: a focal-point crop is rejected with 400 Bad Request',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema(CROP_APP)
      await createAuthenticatedUser()
      const key = await uploadSourceImage(request)

      // WHEN: Requesting a focal point (50% x, 30% y)
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200&crop=50,30`)

      // THEN: Refused. A well-formed focal point is refused exactly like a
      // malformed one: there is no crop, whatever the value.
      expect(resp.status()).toBe(400)
      const body = decodeOrThrow(errorResponseSchema)(await resp.json())
      expect(body.message).toContain('crop')
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-027: crop is rejected regardless of the fit mode',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema(CROP_APP)
      await createAuthenticatedUser()
      const key = await uploadSourceImage(request)

      // WHEN: Pairing crop with each surviving fit mode, and with none at all
      const withFill = await request.get(
        `/api/buckets/system/files/${key}?width=200&height=200&fit=fill&crop=entropy`
      )
      const withInside = await request.get(
        `/api/buckets/system/files/${key}?width=200&height=200&fit=inside&crop=entropy`
      )
      const withoutFit = await request.get(`/api/buckets/system/files/${key}?crop=entropy`)

      // THEN: All refused. The fit mode beside it makes no difference.
      expect(withFill.status()).toBe(400)
      expect(withInside.status()).toBe(400)
      expect(withoutFit.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-028: a transform without crop still succeeds',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored 400x100 image
      await startServerWithSchema(CROP_APP)
      await createAuthenticatedUser()
      const key = await uploadSourceImage(request)

      // WHEN: Requesting the same resize with no crop parameter
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200&format=png`)

      // THEN: 200, and the bytes really were resized. This is the positive
      // control for the five refusals above: it proves the route rejects the
      // crop PARAMETER specifically, rather than having become unable to
      // serve a transform at all.
      expect(resp.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
        width: 200,
        height: 50,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-CROP-REGRESSION: crop requests are refused end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: One app serving one stored 400x100 image
      await startServerWithSchema(CROP_APP)
      await createAuthenticatedUser()
      const key = await uploadSourceImage(request)

      await test.step('APP-BUCKETS-TRANSFORMS-023: crop=center refused', async () => {
        const resp = await request.get(`/api/buckets/system/files/${key}?width=200&crop=center`)
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-024: crop=entropy refused', async () => {
        const resp = await request.get(`/api/buckets/system/files/${key}?width=200&crop=entropy`)
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-025: crop=attention refused', async () => {
        const resp = await request.get(`/api/buckets/system/files/${key}?width=200&crop=attention`)
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-026: focal-point crop refused', async () => {
        const resp = await request.get(`/api/buckets/system/files/${key}?width=200&crop=50,30`)
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-027: refused under every fit mode', async () => {
        const withFill = await request.get(
          `/api/buckets/system/files/${key}?width=200&height=200&fit=fill&crop=entropy`
        )
        const withInside = await request.get(
          `/api/buckets/system/files/${key}?width=200&height=200&fit=inside&crop=entropy`
        )
        expect(withFill.status()).toBe(400)
        expect(withInside.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-028: transform without crop succeeds', async () => {
        const resp = await request.get(`/api/buckets/system/files/${key}?width=200&format=png`)
        expect(resp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
          width: 200,
          height: 50,
        })
      })
    }
  )
})
