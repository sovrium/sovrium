/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { makeTestPng, readPngDimensions } from '@/specs/fixtures/image'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for thumbnail presets
 *
 */

/**
 * A 4:1 source image. Non-square on purpose: against a square source an
 * aspect-preserving resize is indistinguishable from a stretch, and both are
 * indistinguishable from doing nothing.
 */
const PNG_SOURCE = makeTestPng(400, 100)

/**
 * Upload {@link PNG_SOURCE} to the default bucket as `photo.png` and return the
 * storage key. The bucket download route serves files by the storage key the
 * upload handler assigns (`<uuid>-<original-filename>`), so a preset request
 * needs a real stored image to transform.
 */
async function uploadStoredImage(request: APIRequestContext): Promise<string> {
  const upload = await request.post('/api/buckets/system/files', {
    multipart: {
      file: { name: 'photo.png', mimeType: 'image/png', buffer: PNG_SOURCE },
    },
  })
  const { key } = (await upload.json()) as { key: string }
  return key
}

/**
 * A `thumbnail` preset used by the preset-aware specs below.
 *
 * `fit: inside` against a 200x200 box scales the 4:1 source to exactly 200x50,
 * a whole number the specs can assert without a rounding tolerance.
 */
const THUMBNAIL_PRESET_ENV = '{"thumbnail":{"width":200,"height":200,"fit":"inside"}}'

test.describe('US-BUCKETS-IMAGE-TRANSFORMS-005: thumbnail presets', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-029: named presets apply their configured width, height, fit, and quality',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A server with a "thumbnail" preset defined
      await startServerWithSchema(
        {
          name: 'preset-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_TRANSFORM_PRESETS: THUMBNAIL_PRESET_ENV } }
      )
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting with preset=thumbnail
      const resp = await request.get(`/api/buckets/system/files/${key}?preset=thumbnail&format=png`)

      // THEN: The preset's 200x200 `inside` box really was applied — the 4:1
      // source comes back as 200x50. Asserting only `200` + a non-empty body
      // would pass just as well if the preset had resolved to nothing.
      expect(resp.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
        width: 200,
        height: 50,
      })
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-030: explicit URL parameters override preset values',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A preset that sets width=150
      await startServerWithSchema(
        {
          name: 'preset-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_TRANSFORM_PRESETS: THUMBNAIL_PRESET_ENV } }
      )
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting with preset=thumbnail but also width=100
      const resp = await request.get(
        `/api/buckets/system/files/${key}?preset=thumbnail&width=100&format=png`
      )

      // THEN: The explicit width wins over the preset's 200, and the preset's
      // `inside` fit still governs the other axis — 100x25, not 200x50 (the
      // preset unchanged) and not 100x100 (the override applied to both).
      expect(resp.status()).toBe(200)
      expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
        width: 100,
        height: 25,
      })
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-031: unknown preset name returns 400 Bad Request',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A server with defined presets
      await startServerWithSchema(
        {
          name: 'preset-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_TRANSFORM_PRESETS: THUMBNAIL_PRESET_ENV } }
      )
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting with unknown preset
      const resp = await request.get(`/api/buckets/system/files/${key}?preset=nonexistent`)
      // THEN: 400 Bad Request
      expect(resp.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-032: when no presets configured, preset parameter returns 400',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A server with no presets defined
      await startServerWithSchema({
        name: 'no-preset-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      // WHEN: Requesting with preset parameter
      const resp = await request.get(`/api/buckets/system/files/${key}?preset=thumbnail`)
      // THEN: 400 Bad Request (no presets configured)
      expect(resp.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-033: startup rejects an invalid preset name, and a preset naming the withdrawn crop key',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A preset with invalid characters in name
      // WHEN: The server starts
      // THEN: Startup validation rejects the invalid preset name
      await expect(
        startServerWithSchema(
          { name: 'preset-app' },
          { env: { STORAGE_TRANSFORM_PRESETS: '{"invalid name!": {"width": 100}}' } }
        )
      ).rejects.toThrow()

      // AND: a preset naming a `crop` key is refused too, rather than booting and not cropping.
      await expect(
        startServerWithSchema(
          { name: 'preset-app' },
          {
            env: {
              STORAGE_TRANSFORM_PRESETS:
                '{"avatar": {"width": 64, "height": 64, "fit": "inside", "crop": "attention"}}',
            },
          }
        )
      ).rejects.toThrow(/crop/)

      // AND: the same preset without `crop` boots. Positive control — without
      // it, a server that refused every preset would satisfy both assertions.
      await startServerWithSchema(
        { name: 'preset-app' },
        {
          env: {
            STORAGE_TRANSFORM_PRESETS: '{"avatar": {"width": 64, "height": 64, "fit": "inside"}}',
          },
        }
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-PRESET-REGRESSION: thumbnail presets work end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      await startServerWithSchema(
        {
          name: 'preset-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_TRANSFORM_PRESETS: THUMBNAIL_PRESET_ENV } }
      )
      await createAuthenticatedUser()
      const key = await uploadStoredImage(request)

      await test.step('APP-BUCKETS-TRANSFORMS-029: preset applies settings', async () => {
        const resp = await request.get(
          `/api/buckets/system/files/${key}?preset=thumbnail&format=png`
        )
        expect(resp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
          width: 200,
          height: 50,
        })
      })

      await test.step('APP-BUCKETS-TRANSFORMS-030: URL params override preset', async () => {
        const resp = await request.get(
          `/api/buckets/system/files/${key}?preset=thumbnail&width=100&format=png`
        )
        expect(resp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await resp.body()))).toEqual({
          width: 100,
          height: 25,
        })
      })

      await test.step('APP-BUCKETS-TRANSFORMS-031: unknown preset returns 400', async () => {
        expect(
          (await request.get(`/api/buckets/system/files/${key}?preset=nonexistent`)).status()
        ).toBe(400)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-032: no presets = 400', async () => {
        // Tested in separate server context (APP-BUCKETS-TRANSFORMS-032)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-033: invalid preset rejected at startup', async () => {
        // Tested in separate server context (APP-BUCKETS-TRANSFORMS-033)
      })
    }
  )
})
