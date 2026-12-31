/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the bucket file DOWNLOAD path: traversal-shaped keys, and
 * cross-bucket access through the flat storage keyspace.
 *
 * User Story: US-BUCKETS-CORE-OPERATIONS-004
 *
 * Source: src/presentation/api/buckets/routes.ts (`createHandleGetBucketFile` and its DELETE
 * sibling),
 * src/application/ports/services/storage-service.ts (`download(key)`)
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE CONTRACT
 * ──────────────────────────────────────────────────────────────────────────
 * The download and delete routes take a multi-segment key
 * (`'/api/buckets/:bucketName/files/:filename{.+}'`). A key shaped like a
 * traversal resolves to nothing (-001), and a file is served or deleted only
 * through the bucket it was stored under (-002, -003): reads, deletes and
 * metadata lookups check the recorded owning bucket, and a file whose owning
 * bucket is unrecorded is refused.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY PLAIN `../` IS NOT TESTED HERE
 * ──────────────────────────────────────────────────────────────────────────
 * WHATWG URL parsing collapses dot-segments when the request URL is built, so
 * the server never receives them:
 *
 *   new URL('/api/buckets/avatars/files/sub/../avatar-ada.png', base).pathname
 *     === '/api/buckets/avatars/files/avatar-ada.png'
 *
 * A spec on those would measure the URL specification. Only percent-encoded
 * forms reach the handler as a literal key, so those, plus NUL and backslash,
 * are what -001 exercises.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ORACLE DESIGN — what a 404 has to prove
 * ──────────────────────────────────────────────────────────────────────────
 * A 404 alone proves nothing here. On the S3 backend the harness uses, a
 * traversal-shaped key simply does not exist, so a "blocked" 404 and a "never
 * existed" 404 are indistinguishable — and the same 404 would appear if the
 * route had been deleted outright.
 *
 * Every negative is therefore anchored to an object that DEMONSTRABLY EXISTS
 * and is DEMONSTRABLY SERVABLE: a positive control fetching the same object by
 * its plain key (200 + marker bytes), and — for -002 — a negative control
 * fetching it through its OWN bucket as an unauthorised caller (404), which
 * isolates the variable under test to the bucket name alone.
 *
 * A control is not enough on its own, though: -002 additionally has to be
 * SATISFIABLE. A fixture seed (`storage.uploadFile`) writes the raw key with no
 * storage-catalog row, so nothing records which bucket owns the object. The
 * invoice is therefore uploaded through the HTTP API in -002, -003 and the
 * rollup, which gives it an owning bucket. Only -001's avatar stays
 * fixture-seeded; it needs a servable object and nothing more.
 *
 * Every existence check in this file asserts the EFFECT and never the status
 * alone: a refusal that left the object in place and a success that removed it
 * are told apart by reading the object back.
 */

const SECRET_MARKER = 'CONFIDENTIAL-Q1-PAYROLL-8834'
const PUBLIC_MARKER = 'PUBLIC-AVATAR-BYTES-1201'

/** The key an invoice is stored under. Keys are NOT secret — see -002. */
const INVOICE_KEY = 'invoices-2026-q1.pdf'
const AVATAR_KEY = 'avatar-ada.png'

/**
 * Two declared buckets with deliberately opposite postures.
 *
 * `avatars` is `public: true`, which short-circuits the read gate entirely
 * — no session required, and a declared `permissions.download` would not narrow it (DEC-072).
 * `invoices` restricts download and delete to `admin`. They share one flat storage keyspace, which
 * is the whole point.
 */
const bucketsApp = {
  name: 'bucket-download-security-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
  },
  buckets: [
    { name: 'avatars', public: true },
    { name: 'invoices', permissions: { download: ['admin'], delete: ['admin'] } },
  ],
} as const

/**
 * Traversal-shaped keys that SURVIVE WHATWG URL normalisation and therefore
 * reach `createHandleGetBucketFile` as a literal storage key. Plain `../`
 * forms are deliberately absent — see the header.
 */
const SERVER_REACHABLE_TRAVERSALS = [
  `sub%2f..%2f${AVATAR_KEY}`,
  `%2e%2e%2f${AVATAR_KEY}`,
  `..%252f${AVATAR_KEY}`,
  `%2e%2e/${AVATAR_KEY}`,
  `..%5c${AVATAR_KEY}`,
  `${AVATAR_KEY}%00.txt`,
] as const

test.describe('US-BUCKETS-CORE-OPERATIONS-004: Download path traversal and cross-bucket isolation', () => {
  test(
    'APP-BUCKETS-DOWNLOAD-TRAVERSAL-001: a traversal-shaped key that reaches the handler does not resolve to an existing object',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a public bucket holding one object under a plain key.
      await startServerWithSchema(bucketsApp)
      await storage.uploadFile(AVATAR_KEY, Buffer.from(PUBLIC_MARKER), 'image/png', 'avatars')

      // CONTROL: the object exists and the route serves it. Without this the
      // failures below would be indistinguishable from a deleted route or an
      // empty bucket.
      const control = await request.get(`/api/buckets/avatars/files/${AVATAR_KEY}`)
      expect(control.status()).toBe(200)
      expect(await control.text()).toContain(PUBLIC_MARKER)

      // WHEN: the same object is requested through keys that encode traversal
      // in a form the URL layer will not collapse, plus the NUL and backslash
      // shapes `validateUploadFilename` rejects on the write side.
      //
      // The greedy `:filename{.+}` wildcard means each of these reaches the
      // handler as one param rather than 404ing at the router.
      for (const key of SERVER_REACHABLE_TRAVERSALS) {
        const response = await request.get(`/api/buckets/avatars/files/${key}`)

        // THEN: none of them yields the bytes.
        //
        // The S3 adapter this runs on has no filesystem to escape; the local adapter's
        // `resolveStoragePath` throws on escape. Whatever the store, a traversal key never resolves
        // onto a real object.
        expect(await response.text()).not.toContain(PUBLIC_MARKER)
        expect(response.status()).not.toBe(200)
      }
    }
  )

  test(
    'APP-BUCKETS-DOWNLOAD-TRAVERSAL-002: a restricted object is not served through a sibling public bucket',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: an invoice uploaded THROUGH THE API into the admin-only
      // `invoices` bucket.
      //
      // Naming the PUBLIC bucket with the RESTRICTED bucket's key is refused:
      // the storage port carries the owning bucket and refuses a file whose
      // recorded bucket disagrees with the one named, or that has none.
      //
      // ── WHY THE SEED GOES THROUGH THE API, like -003's ──────────────────
      // `storage.uploadFile` creates no storage-catalog row, so nothing would
      // declare that `invoices-2026-q1.pdf` belongs to `invoices`. An API
      // upload gives the object the row that the refusal reads.
      await startServerWithSchema(bucketsApp)
      await createAuthenticatedAdmin({ email: 'bucket-admin@example.com' })
      const upload = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: INVOICE_KEY,
            mimeType: 'application/pdf',
            buffer: Buffer.from(SECRET_MARKER),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const uploadedKey = (await upload.json()).key as string
      expect(uploadedKey).toContain(INVOICE_KEY)

      // CONTROL 1 (positive): an admin naming the OWNING bucket gets the bytes.
      // The object is present and the route can serve it, so the absences
      // below are refusals rather than a missing object.
      const adminResponse = await request.get(`/api/buckets/invoices/files/${uploadedKey}`)
      expect(adminResponse.status()).toBe(200)
      expect(await adminResponse.text()).toContain(SECRET_MARKER)

      // CONTROL 2 (negative): anonymously naming the OWNING bucket is refused
      // with 404 — S1 anti-enumeration. The permission block bites when the
      // correct bucket is named, which isolates the variable under test to the
      // bucket NAME alone.
      await signOut()
      const ownBucketAnon = await request.get(`/api/buckets/invoices/files/${uploadedKey}`)
      expect(ownBucketAnon.status()).toBe(404)
      expect(await ownBucketAnon.text()).not.toContain(SECRET_MARKER)

      // WHEN: an anonymous caller asks the PUBLIC bucket for the RESTRICTED
      // bucket's key — the only thing changed from CONTROL 2 is the bucket name.
      const crossBucket = await request.get(`/api/buckets/avatars/files/${uploadedKey}`)

      // THEN: the bytes must not be served.
      expect(await crossBucket.text()).not.toContain(SECRET_MARKER)
      expect(crossBucket.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-DOWNLOAD-TRAVERSAL-003: a restricted object is not deleted through a sibling public bucket',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: an invoice uploaded through the API into the admin-only bucket.
      //
      // Deleting through a sibling bucket is refused as a download is, and so
      // is a non-admin's delete through the OWNING bucket. Both attempts are
      // followed by an existence probe rather than a status assertion alone.
      //
      // The upload goes through the HTTP API rather than `storage.uploadFile`
      // on purpose. The fixture writes straight to the S3 backend and creates
      // no `file_storage_metadata` row, and the delete handler needs one — a
      // fixture-seeded object 404s on DELETE for every caller, which would make
      // CONTROL 2 below unprovable and this whole spec vacuous.
      await startServerWithSchema(bucketsApp)
      await createAuthenticatedAdmin({ email: 'bucket-admin-upload@example.com' })
      const upload = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: INVOICE_KEY,
            mimeType: 'application/pdf',
            buffer: Buffer.from(SECRET_MARKER),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const uploadedKey = (await upload.json()).key as string
      expect(uploadedKey).toContain(INVOICE_KEY)

      // Existence is probed through the DOWNLOAD route rather than the S3
      // fixture. The fixture reads its own per-test bucket, which is not where
      // an API upload lands, so `assertFileExists` on an API-uploaded key
      // reports a false absence. Probing over HTTP also asserts the OBSERVABLE
      // effect, which is what actually matters for data loss.
      const probeAsAdmin = async () => request.get(`/api/buckets/invoices/files/${uploadedKey}`)

      // CONTROL 1a: the object exists and the owning bucket serves it to admin.
      const beforeAttack = await probeAsAdmin()
      expect(beforeAttack.status()).toBe(200)
      expect(await beforeAttack.text()).toContain(SECRET_MARKER)

      // WHEN (attempt 1): a signed-in non-admin deletes through the OWNING
      // bucket, whose `permissions.delete` is `['admin']`.
      await signOut()
      await createAuthenticatedUser({ email: 'bucket-member@example.com' })
      const ownBucketDelete = await request.delete(`/api/buckets/invoices/files/${uploadedKey}`)
      expect(ownBucketDelete.status()).toBe(404)

      // THEN: the object must survive a REFUSED delete.
      //
      // This probe sits between the two attempts on purpose. Asserting only at
      // the end would show the object gone without saying which request
      // destroyed it.
      await signOut()
      await createAuthenticatedAdmin({ email: 'bucket-admin-verify1@example.com' })
      const afterOwnBucketAttempt = await probeAsAdmin()
      expect(afterOwnBucketAttempt.status()).toBe(200)
      expect(await afterOwnBucketAttempt.text()).toContain(SECRET_MARKER)

      // WHEN (attempt 2): the same caller routes the delete through the PUBLIC
      // bucket, changing nothing but the bucket name.
      await signOut()
      await createAuthenticatedUser({ email: 'bucket-member2@example.com' })
      const crossBucketDelete = await request.delete(`/api/buckets/avatars/files/${uploadedKey}`)

      // THEN: the object must still be there. The EFFECT is asserted, not just
      // the status.
      await signOut()
      await createAuthenticatedAdmin({ email: 'bucket-admin-verify2@example.com' })
      const afterAttack = await probeAsAdmin()
      expect(afterAttack.status()).toBe(200)
      expect(await afterAttack.text()).toContain(SECRET_MARKER)
      expect(crossBucketDelete.status()).toBe(404)

      // CONTROL 2: the delete route WORKS on this very object — an admin
      // naming the OWNING bucket, which declares `delete: ['admin']`, removes
      // it, and the object stops being served. Without this the test would pass
      // just as well against a delete route that never deletes anything, which
      // would prove nothing about bucket boundaries.
      //
      // Deliberately the SAME key as the attack above, run afterwards: one
      // object, one route, two bucket names, opposite outcomes. That is the
      // tightest available demonstration that the bucket name is what decides.
      const legitimateDelete = await request.delete(`/api/buckets/invoices/files/${uploadedKey}`)
      // 204, not 200: the DELETE handler answers `c.body(null, 204)`
      // (buckets.ts) and the sibling `bucket-permission-enforcement.spec.ts`
      // (`APP-BUCKETS-PERM-009`) pins that.
      expect(legitimateDelete.status()).toBe(204)
      const afterDelete = await probeAsAdmin()
      expect(afterDelete.status()).toBe(404)
      expect(await afterDelete.text()).not.toContain(SECRET_MARKER)
    }
  )

  test(
    'APP-BUCKETS-DOWNLOAD-TRAVERSAL-REGRESSION: the download and delete routes honour bucket boundaries and reject traversal-shaped keys',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      storage,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      test.setTimeout(120_000)

      await startServerWithSchema(bucketsApp)
      // The avatar is fixture-seeded: -001 only needs a servable object under a
      // plain key. The invoice is uploaded through the API, for the reason
      // spelled out on -002 — a rowless key makes the cross-bucket refusal
      // indistinguishable from -001's control and cannot be satisfied.
      await storage.uploadFile(AVATAR_KEY, Buffer.from(PUBLIC_MARKER), 'image/png', 'avatars')
      await createAuthenticatedAdmin({ email: 'bucket-admin-regression@example.com' })
      const upload = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: INVOICE_KEY,
            mimeType: 'application/pdf',
            buffer: Buffer.from(SECRET_MARKER),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const invoiceKey = (await upload.json()).key as string
      await signOut()

      await test.step('APP-BUCKETS-DOWNLOAD-TRAVERSAL-001: traversal-shaped keys do not resolve', async () => {
        const control = await request.get(`/api/buckets/avatars/files/${AVATAR_KEY}`)
        expect(control.status()).toBe(200)
        expect(await control.text()).toContain(PUBLIC_MARKER)

        for (const key of SERVER_REACHABLE_TRAVERSALS) {
          const response = await request.get(`/api/buckets/avatars/files/${key}`)
          expect(await response.text()).not.toContain(PUBLIC_MARKER)
          expect(response.status()).not.toBe(200)
        }
      })

      await test.step('APP-BUCKETS-DOWNLOAD-TRAVERSAL-002: cross-bucket read is refused', async () => {
        await createAuthenticatedAdmin({ email: 'bucket-admin-regression-read@example.com' })
        const adminResponse = await request.get(`/api/buckets/invoices/files/${invoiceKey}`)
        expect(adminResponse.status()).toBe(200)
        expect(await adminResponse.text()).toContain(SECRET_MARKER)

        await signOut()
        const crossBucket = await request.get(`/api/buckets/avatars/files/${invoiceKey}`)
        expect(await crossBucket.text()).not.toContain(SECRET_MARKER)
        expect(crossBucket.status()).toBe(404)
      })

      await test.step('APP-BUCKETS-DOWNLOAD-TRAVERSAL-003: cross-bucket delete is refused, and the owning bucket still deletes', async () => {
        // A SIGNED-IN non-admin, matching the `@spec`'s actor. The previous step
        // signed out, and `denyWrite` answers an anonymous write with 401 the
        // moment the permission block refuses -- returning before the storage
        // call, so the bucket-ownership check under test is never reached. An
        // anonymous caller would therefore pass this step without exercising a
        // bucket boundary at all.
        await createAuthenticatedUser({ email: 'bucket-member-regression@example.com' })
        const crossBucketDelete = await request.delete(`/api/buckets/avatars/files/${invoiceKey}`)
        expect(crossBucketDelete.status()).toBe(404)

        // THEN: the object SURVIVES. Probed over HTTP through the owning bucket
        // rather than through the storage fixture, for the reason the `@spec`
        // gives: it asserts the OBSERVABLE effect, which is what data loss
        // actually means here. A status alone would not tell a refusal from a delete.
        await signOut()
        await createAuthenticatedAdmin({ email: 'bucket-admin-regression-delete@example.com' })
        const survived = await request.get(`/api/buckets/invoices/files/${invoiceKey}`)
        expect(survived.status()).toBe(200)
        expect(await survived.text()).toContain(SECRET_MARKER)

        // CONTROL 2, carried over from the `@spec`: without it every assertion above passes just as
        // well against a delete route that never deletes anything. The delete route WORKS on this
        // very object when an admin names its OWNING bucket, which declares `delete: ['admin']`.
        // One object, one route, two bucket names, opposite outcomes: that is what proves the
        // bucket name is what decides.
        const legitimateDelete = await request.delete(`/api/buckets/invoices/files/${invoiceKey}`)
        expect(legitimateDelete.status()).toBe(204)
        const afterDelete = await request.get(`/api/buckets/invoices/files/${invoiceKey}`)
        expect(afterDelete.status()).toBe(404)
        expect(await afterDelete.text()).not.toContain(SECRET_MARKER)
      })
    }
  )
})
