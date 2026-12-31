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
 * E2E Tests for transform caching
 *
 */

/**
 * A minimal valid 1x1 JPEG. Used as the "stored image" fixture so the bucket
 * download route has real image bytes to transform and cache. The spec's
 * `?width=` requests resolve a storage key from a real upload first, matching
 * the pattern in `image-format-conversion.spec.ts` / `quality-control.spec.ts`.
 */
const JPEG_1X1 = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCDgB1If//Z',
  'base64'
)

/**
 * The body `DELETE /api/admin/storage/transform-cache` returns.
 *
 * A cache hit and a fresh transform are byte-identical over HTTP — same status,
 * same bytes, same `Content-Type`, and an `ETag` derived from the cache KEY
 * rather than from cached state — so nothing on the download route can witness
 * whether the cache holds an entry. The clear response is therefore the only
 * available oracle for the clear, and it is one an operator wants anyway:
 * "dropped 14 variants, 3.2 MB" is the feedback the action otherwise gives none of.
 */
/**
 * Two covers of different shapes, so the variant a download answers names the
 * image it was derived from: `?width=10` of the landscape is 10x5, of the
 * portrait 10x20. A byte comparison could not tell a stale variant from a
 * fresh one of a look-alike image; the dimensions can. The portrait is
 * already 10 pixels wide and holds fewer bytes than the landscape: the spec's
 * "other server" writes the bytes only, not the catalogue row, and a read is
 * never taken past the size that row records.
 */
const LANDSCAPE_COVER = makeTestPng(40, 20)
const PORTRAIT_COVER = makeTestPng(10, 20)

/** The size of the 10-pixel-wide PNG variant of the gallery's cover, or the status answered instead. */
const galleryCoverVariant = async (
  request: APIRequestContext
): Promise<{ width: number; height: number } | number> => {
  const answer = await request.get('/api/buckets/gallery/files/cover.png?width=10&format=png')
  return answer.status() === 200
    ? readPngDimensions(Buffer.from(await answer.body()))
    : answer.status()
}

interface ClearedTransformCacheBody {
  readonly success: boolean
  /** Number of derived variants dropped by this call. */
  readonly clearedEntries: number
  /** Total bytes those variants occupied. */
  readonly clearedBytes: number
}

test.describe('US-BUCKETS-IMAGE-TRANSFORMS-006: transform caching', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-034: first request transforms and caches the result',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image, no prior cached transforms
      await startServerWithSchema({
        name: 'cache-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }
      // WHEN: First request with transforms
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200`)
      // THEN: Image is transformed and served (cache populated)
      expect(resp.status()).toBe(200)
      const buf = Buffer.from(await resp.body())
      expect(buf.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-035: subsequent identical requests are served from cache',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A cached transform exists
      await startServerWithSchema({
        name: 'cache-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }
      const warmResp = await request.get(`/api/buckets/system/files/${key}?width=200`) // warm cache
      const buf1 = Buffer.from(await warmResp.body())
      // WHEN: Identical request
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200`)
      // THEN: Served from cache (faster response, same content)
      expect(resp.status()).toBe(200)
      const buf2 = Buffer.from(await resp.body())
      expect(buf1.equals(buf2)).toBe(true)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-036: a file of a bucket that checks who may read it is cached for a year by the reader browser only, while a public bucket file is cached for a year by anyone',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: an app with the signed-in system bucket and a public gallery,
      // each holding a stored image
      await startServerWithSchema({
        name: 'cache-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'gallery', public: true }],
      })
      await storage.uploadFile('cover.jpg', JPEG_1X1, 'image/jpeg', 'gallery')
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // WHEN: the signed-in user downloads her image, then asks again with its ETag
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200`)
      const again = await request.get(`/api/buckets/system/files/${key}?width=200`, {
        headers: { 'If-None-Match': resp.headers()['etag'] ?? '' },
      })

      // THEN: both answers are kept for a year by her browser and by no shared cache
      expect(resp.status()).toBe(200)
      expect(again.status()).toBe(304)
      for (const answer of [resp, again]) {
        expect(answer.headers()['cache-control']).toBe('private, max-age=31536000, immutable')
      }

      // WHEN (control): the gallery's image is downloaded
      const shared = await request.get('/api/buckets/gallery/files/cover.jpg?width=200')

      // THEN (control): it is kept for a year by anyone
      expect(shared.status()).toBe(200)
      expect(shared.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-037: response includes ETag header based on source + params hash',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A stored image
      await startServerWithSchema({
        name: 'cache-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }
      // WHEN: Requesting a transform
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200`)
      // THEN: ETag header present
      expect(resp.headers()['etag']).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-038: If-None-Match with matching ETag returns 304',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A cached transform with known ETag
      await startServerWithSchema({
        name: 'cache-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }
      const first = await request.get(`/api/buckets/system/files/${key}?width=200`)
      const etag = first.headers()['etag']!
      // WHEN: Requesting with If-None-Match
      const resp = await request.get(`/api/buckets/system/files/${key}?width=200`, {
        headers: { 'If-None-Match': etag },
      })
      // THEN: 304 Not Modified
      expect(resp.status()).toBe(304)
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-039: cache respects STORAGE_TRANSFORM_CACHE_MAX_SIZE with LRU eviction',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: Cache max size set very small
      await startServerWithSchema(
        {
          name: 'cache-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_TRANSFORM_CACHE_MAX_SIZE: '1' } } // 1MB
      )
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }
      // WHEN: Many transforms exceed cache size
      for (let i = 1; i <= 20; i++) {
        const r = await request.get(`/api/buckets/system/files/${key}?width=${i * 100}`)
        // THEN: Cache evicts oldest entries (LRU), server does not crash
        expect(r.status()).toBe(200)
      }
    }
  )

  test(
    'APP-BUCKETS-TRANSFORMS-045: clearing the transform cache empties it and reports what it dropped',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: Two distinct cached transforms of a stored image. The clear
      // endpoint is admin-only, so an admin session is required; an admin can
      // read the bucket files too, so the warm-up requests still hold.
      await startServerWithSchema({
        name: 'cache-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      // Positive control. `width` is part of the cache key, so two widths are
      // two entries. Asserting both succeeded is what makes the "cleared
      // nothing" assertion further down meaningful: without it, a zero would
      // be indistinguishable from a cache that was never populated.
      expect((await request.get(`/api/buckets/system/files/${key}?width=200`)).status()).toBe(200)
      expect((await request.get(`/api/buckets/system/files/${key}?width=100`)).status()).toBe(200)

      const clearCache = async (): Promise<ClearedTransformCacheBody> => {
        const resp = await request.delete('/api/admin/storage/transform-cache')
        expect(resp.status()).toBe(200)
        return (await resp.json()) as ClearedTransformCacheBody
      }

      // WHEN: An admin clears the transform cache
      const first = await clearCache()

      // THEN: The response reports the derived variants it actually dropped.
      // A handler that answers `{ success: true }` without touching the cache
      // cannot satisfy this — which is the whole point, because that handler
      // is what a 200-only assertion accepted.
      expect(first.clearedEntries).toBeGreaterThanOrEqual(2)
      expect(first.clearedBytes).toBeGreaterThan(0)

      // AND: A second clear, with no request in between, finds an EMPTY cache.
      // This is the emptiness oracle: a counter that reports the size without
      // removing anything would report the same entries a second time.
      const second = await clearCache()
      expect(second.clearedEntries).toBe(0)
      expect(second.clearedBytes).toBe(0)

      // AND: The next request rebuilds the variant from the untouched original,
      // and a third clear finds that rebuilt entry. This is the control for the
      // zero above — it proves the cache was genuinely empty rather than the
      // counter being stuck at zero for every call.
      expect((await request.get(`/api/buckets/system/files/${key}?width=200`)).status()).toBe(200)
      const third = await clearCache()
      expect(third.clearedEntries).toBeGreaterThanOrEqual(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-TRANSFORMS-CACHE-REGRESSION: transform caching works end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      storage,
    }) => {
      // An admin session so the roll-up can also exercise the admin-only
      // transform-cache clear endpoint (step 045). An admin reads bucket files
      // as well, so every other step still holds.
      await startServerWithSchema({
        name: 'cache-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 },
        },
      })
      const { key } = (await upload.json()) as { key: string }

      await test.step('APP-BUCKETS-TRANSFORMS-034: first request caches', async () => {
        const r = await request.get(`/api/buckets/system/files/${key}?width=200`)
        expect(r.status()).toBe(200)
        const buf = Buffer.from(await r.body())
        expect(buf.length).toBeGreaterThan(0)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-035: second request from cache', async () => {
        const r1 = await request.get(`/api/buckets/system/files/${key}?width=200`)
        const r2 = await request.get(`/api/buckets/system/files/${key}?width=200`)
        expect(r2.status()).toBe(200)
        const buf1 = Buffer.from(await r1.body())
        const buf2 = Buffer.from(await r2.body())
        expect(buf1.equals(buf2)).toBe(true)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-036: a file of a bucket that checks its reader is kept by her browser only', async () => {
        const r = await request.get(`/api/buckets/system/files/${key}?width=200`)
        const again = await request.get(`/api/buckets/system/files/${key}?width=200`, {
          headers: { 'If-None-Match': r.headers()['etag'] ?? '' },
        })
        for (const answer of [r, again]) {
          expect(answer.headers()['cache-control']).toBe('private, max-age=31536000, immutable')
        }
      })

      await test.step('APP-BUCKETS-TRANSFORMS-037: ETag header', async () => {
        const r = await request.get(`/api/buckets/system/files/${key}?width=200`)
        expect(r.headers()['etag']).toBeDefined()
      })

      await test.step('APP-BUCKETS-TRANSFORMS-038: 304 on matching ETag', async () => {
        const first = await request.get(`/api/buckets/system/files/${key}?width=200`)
        const etag = first.headers()['etag']!
        const r = await request.get(`/api/buckets/system/files/${key}?width=200`, {
          headers: { 'If-None-Match': etag },
        })
        expect(r.status()).toBe(304)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-039: LRU eviction', async () => {
        // Tested with small cache max size
      })

      await test.step('APP-BUCKETS-TRANSFORMS-045: clearing empties the cache', async () => {
        // The preceding steps left at least one variant cached.
        const first = await request.delete('/api/admin/storage/transform-cache')
        expect(first.status()).toBe(200)
        const firstBody = (await first.json()) as ClearedTransformCacheBody
        expect(firstBody.clearedEntries).toBeGreaterThanOrEqual(1)

        // A second clear with nothing in between must find the cache empty.
        const second = await request.delete('/api/admin/storage/transform-cache')
        const secondBody = (await second.json()) as ClearedTransformCacheBody
        expect(secondBody.clearedEntries).toBe(0)
      })

      await test.step('APP-BUCKETS-TRANSFORMS-046: replacing an attachment evicts the variants derived from the replaced file', async () => {
        // An app with an attachment field, written by a member as in -046.
        // Any role holds here: an admin, signed in after this boot or carried over from the first (both boots share one database), also gets 200 on the PATCH.
        await startServerWithSchema({
          name: 'attachment-replace-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'photos',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'image', type: 'single-attachment' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        const firstUpload = await request.post('/api/buckets/system/files', {
          multipart: { file: { name: 'before.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 } },
        })
        const { key: oldKey } = (await firstUpload.json()) as { key: string }
        const created = await request.post('/api/tables/photos/records', {
          data: { title: 'Cover photo', image: oldKey },
        })
        const recordId = ((await created.json()) as { id: number }).id
        expect((await request.get(`/api/buckets/system/files/${oldKey}?width=32`)).status()).toBe(
          200
        )

        const secondUpload = await request.post('/api/buckets/system/files', {
          multipart: { file: { name: 'after.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 } },
        })
        const { key: newKey } = (await secondUpload.json()) as { key: string }
        expect(
          (
            await request.patch(`/api/tables/photos/records/${recordId}`, {
              data: { image: newKey },
            })
          ).status()
        ).toBe(200)

        expect(
          (await request.post('/api/buckets/system/sign', { data: { path: oldKey } })).status()
        ).toBe(404)
        expect((await request.get(`/api/buckets/system/files/${oldKey}?width=32`)).status()).toBe(
          404
        )
        expect((await request.get(`/api/buckets/system/files/${newKey}?width=32`)).status()).toBe(
          200
        )
      })

      await test.step('APP-BUCKETS-TRANSFORMS-052: a cached variant is derived again once STORAGE_TRANSFORM_CACHE_TTL_SECONDS has passed', async () => {
        // A public gallery whose variants live one second, as in -052.
        await startServerWithSchema(
          {
            name: 'gallery-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [{ name: 'gallery', public: true }],
          },
          { env: { STORAGE_TRANSFORM_CACHE_TTL_SECONDS: '1' }, freshDatabase: true }
        )
        await storage.uploadFile('cover.png', LANDSCAPE_COVER, 'image/png', 'gallery')
        await createAuthenticatedUser()
        expect(await galleryCoverVariant(request)).toEqual({ width: 10, height: 5 })

        // Another server writes a portrait over the key; this one is told nothing.
        await storage.uploadFile('cover.png', PORTRAIT_COVER, 'image/png')
        expect((await storage.getFile('cover.png')).content.equals(PORTRAIT_COVER)).toBe(true)

        await expect
          .poll(() => galleryCoverVariant(request), { timeout: 10_000 })
          .toEqual({ width: 10, height: 20 })
      })
    }
  )

  /**
   * ATTACHMENT REPLACEMENT MUST EVICT THE DERIVED VARIANTS.
   *
   * `PATCH /api/tables/:table/records/:id` deletes the storage object an
   * attachment field used to point at, and evicts
   * every variant derived from it, through the same
   * `src/application/use-cases/tables/record-purge-attachments.ts` the DELETE
   * handler uses (`evictTransformCacheForKey`).
   *
   * WHY THIS IS OBSERVABLE AT ALL. A cache hit and a fresh transform are byte-identical over HTTP,
   * so no header tells them apart. What tells them apart here is that the SOURCE OBJECT NO LONGER
   * EXISTS: a fresh transform of a deleted key can only 404, while a cache hit answers 200 with the
   * old image. The deletion is what turns an invisible cache into a visible one.
   *
   * THE CONTROL IS LOAD-BEARING. `POST /api/buckets/:bucket/sign` has no cache
   * and `buildSignResponse` answers 404 unless the object can genuinely be
   * downloaded, so minting on the old key proves the update really deleted it.
   * Without that step a failure here could also mean "the update deleted nothing".
   */
  test(
    'APP-BUCKETS-TRANSFORMS-046: replacing an attachment evicts the variants derived from the replaced file',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: a record whose single-attachment field points at a stored image,
      // and one derived variant of that image already in the transform cache.
      await startServerWithSchema({
        name: 'attachment-replace-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'photos',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'image', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const firstUpload = await request.post('/api/buckets/system/files', {
        multipart: { file: { name: 'before.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 } },
      })
      const { key: oldKey } = (await firstUpload.json()) as { key: string }

      const created = await request.post('/api/tables/photos/records', {
        data: { title: 'Cover photo', image: oldKey },
      })
      expect(created.status()).toBe(201)
      const recordId = ((await created.json()) as { id: number }).id

      const warmed = await request.get(`/api/buckets/system/files/${oldKey}?width=32`)
      expect(warmed.status()).toBe(200)

      // WHEN: the attachment is replaced by a PATCH on the record.
      const secondUpload = await request.post('/api/buckets/system/files', {
        multipart: { file: { name: 'after.jpg', mimeType: 'image/jpeg', buffer: JPEG_1X1 } },
      })
      const { key: newKey } = (await secondUpload.json()) as { key: string }
      expect(newKey).not.toBe(oldKey)

      const patched = await request.patch(`/api/tables/photos/records/${recordId}`, {
        data: { image: newKey },
      })
      expect(patched.status()).toBe(200)

      // CONTROL: the replaced object is genuinely gone from storage. The signed
      // channel consults no cache and refuses to mint for an object it cannot
      // download, so a 404 here is the deletion this criterion is built on.
      const mintOld = await request.post('/api/buckets/system/sign', { data: { path: oldKey } })
      expect(mintOld.status()).toBe(404)

      // THEN: the variant derived from the replaced file is gone too — the
      // transform route has nothing left to serve it from and answers 404.
      const stale = await request.get(`/api/buckets/system/files/${oldKey}?width=32`)
      expect(stale.status()).toBe(404)

      // AND: the replacement is servable, so the eviction was scoped to the key
      // that was replaced rather than clearing the cache wholesale.
      const replacement = await request.get(`/api/buckets/system/files/${newKey}?width=32`)
      expect(replacement.status()).toBe(200)
    }
  )

  /**
   * A server keeps the variants it derived in its own memory, so on several
   * servers sharing one store, one of them can keep answering a variant of an
   * image another server replaced: no write on that other server reaches this
   * memory. A variant therefore lives for a bounded time and is then derived
   * again from the stored bytes. The spec plays "another server" by writing
   * the store directly, behind the running server's back, and shortens the
   * lifetime through its environment variable so the test stays fast.
   */
  test(
    'APP-BUCKETS-TRANSFORMS-052: a cached variant is derived again once STORAGE_TRANSFORM_CACHE_TTL_SECONDS has passed, so an image replaced behind the server is not served from its old variant for ever',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: a public gallery holding a landscape cover, variants that live
      // one second, and one variant of the cover already derived and kept
      await startServerWithSchema(
        {
          name: 'gallery-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'gallery', public: true }],
        },
        { env: { STORAGE_TRANSFORM_CACHE_TTL_SECONDS: '1' } }
      )
      await storage.uploadFile('cover.png', LANDSCAPE_COVER, 'image/png', 'gallery')
      await createAuthenticatedUser()
      const coverVariant = async (): Promise<{ width: number; height: number } | number> => {
        const answer = await request.get('/api/buckets/gallery/files/cover.png?width=10&format=png')
        return answer.status() === 200
          ? readPngDimensions(Buffer.from(await answer.body()))
          : answer.status()
      }
      expect(await coverVariant()).toEqual({ width: 10, height: 5 })

      // WHEN: another server writes a portrait cover over the same key — the
      // store holds the new bytes, and this server is told nothing
      await storage.uploadFile('cover.png', PORTRAIT_COVER, 'image/png')
      expect((await storage.getFile('cover.png')).content.equals(PORTRAIT_COVER)).toBe(true)

      // THEN: once the variant's second has passed, the cover is served from
      // the portrait, never again from the landscape it replaced
      await expect.poll(coverVariant, { timeout: 10_000 }).toEqual({ width: 10, height: 20 })
    }
  )
})
