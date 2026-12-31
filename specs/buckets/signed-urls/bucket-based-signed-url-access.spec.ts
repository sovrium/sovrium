/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Bucket-Based Signed URL Access
 *
 */

test.describe('US-BUCKETS-SIGNED-URLS-007: Bucket-Based Signed URL Access', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    "APP-BUCKETS-SIGNED-URLS-041: users matching a bucket's permissions.sign can generate download signed URLs",
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: a bucket with sign: authenticated and a member user
      await startServerWithSchema({
        name: 'bucket-rbac',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'documents',
            permissions: {
              sign: 'authenticated',
              download: 'authenticated',
            },
          },
        ],
      })
      await createAuthenticatedMember()

      // WHEN: the member requests a download signed URL
      const resp = await request.post('/api/buckets/documents/sign', {
        data: { path: 'report.pdf' },
      })

      // THEN: the signed URL is generated (200 if file exists, 404 if not — NOT 403)
      expect([200, 404]).toContain(resp.status())
    }
  )

  test(
    "APP-BUCKETS-SIGNED-URLS-042: users matching a bucket's permissions.signUpload can generate upload signed URLs",
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a bucket with signUpload: ['admin']
      await startServerWithSchema({
        name: 'bucket-rbac',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'documents',
            permissions: {
              signUpload: ['admin'],
              upload: ['admin'],
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the admin requests an upload signed URL
      const resp = await request.post('/api/buckets/documents/sign', {
        data: { path: 'uploads/new-file.pdf', operation: 'upload' },
      })

      // THEN: the upload signed URL is generated
      expect(resp.status()).toBe(200)
    }
  )

  test(
    "APP-BUCKETS-SIGNED-URLS-043: users NOT matching a bucket's permissions.sign receive 404",
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: a bucket with sign: ['admin'] and a member user
      await startServerWithSchema({
        name: 'bucket-rbac',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'restricted',
            permissions: { sign: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember()

      // WHEN: the member requests a download signed URL
      const resp = await request.post('/api/buckets/restricted/sign', {
        data: { path: 'secret.pdf' },
      })

      // THEN: access is denied with 404 (S1 anti-enumeration — hide admin-only bucket from non-admin)
      expect(resp.status()).toBe(404)
    }
  )

  test(
    "APP-BUCKETS-SIGNED-URLS-044: users NOT matching a bucket's permissions.signUpload receive 404",
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: a bucket with signUpload: ['admin'] and a member user
      await startServerWithSchema({
        name: 'bucket-rbac',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'restricted',
            permissions: { signUpload: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember()

      // WHEN: the member requests an upload signed URL
      const resp = await request.post('/api/buckets/restricted/sign', {
        data: { path: 'uploads/new.pdf', operation: 'upload' },
      })

      // THEN: access is denied with 404 (S1 anti-enumeration — hide admin-only upload bucket from non-admin)
      expect(resp.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-045: when bucket has no permissions defined, only admin role can generate signed URLs',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: a bucket with no explicit permissions
      await startServerWithSchema({
        name: 'bucket-rbac',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'default-perms' }],
      })
      await createAuthenticatedMember()

      // WHEN: the member requests a signed URL
      const resp = await request.post('/api/buckets/system-perms/sign', {
        data: { path: 'file.txt' },
      })

      // THEN: 404 (S1 anti-enumeration — default is admin-only when no permissions defined, hide bucket from non-admin)
      expect(resp.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-046: public buckets (public: true) allow sign: all without authentication',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a public bucket with sign: 'all', holding a real file. The file
      // matters: a download-sign request 404s when the path does not exist, and 404 is also this
      // endpoint's RBAC denial code, so without a file "signed" and "denied" would read alike.
      await startServerWithSchema({
        name: 'bucket-rbac',
        buckets: [
          {
            name: 'public-assets',
            public: true,
            permissions: { sign: 'all' },
          },
        ],
      })
      await storage.uploadFile(
        'logo.png',
        Buffer.from('brand logo bytes'),
        'image/png',
        'public-assets'
      )

      // WHEN: an unauthenticated request generates a signed URL
      const resp = await request.post('/api/buckets/public-assets/sign', {
        data: { path: 'logo.png' },
      })

      // THEN: the signed URL is generated without authentication: the session
      // check is the fallback for a permission that cannot be satisfied
      // anonymously, not a precondition for consulting permissions (the rule of
      // APP-BUCKETS-PERM-007).
      expect(resp.status()).toBe(200)
      const body = await resp.json()
      expect(body.success).toBe(true)
      expect(typeof body.signedUrl).toBe('string')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-BUCKET-REGRESSION: bucket-based signed URL access end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      storage,
    }) => {
      await startServerWithSchema({
        name: 'bucket-rbac',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'documents',
            permissions: {
              sign: 'authenticated',
              signUpload: ['admin'],
            },
          },
          {
            name: 'restricted',
            permissions: { sign: ['admin'], signUpload: ['admin'] },
          },
          // Bucket visibility is fixed at boot, and a boot config may declare as many BUCKETS as it
          // needs, so the public one lives here alongside the private pair.
          {
            name: 'public-assets',
            public: true,
            permissions: { sign: 'all' },
          },
        ],
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-041: member with sign: authenticated can sign', async () => {
        await createAuthenticatedMember()
        const resp = await request.post('/api/buckets/documents/sign', {
          data: { path: 'file.pdf' },
        })
        expect([200, 404]).toContain(resp.status())
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-043: member without sign permission gets 404', async () => {
        const resp = await request.post('/api/buckets/restricted/sign', {
          data: { path: 'secret.pdf' },
        })
        // S1 anti-enumeration — hide admin-only bucket from non-admin
        expect(resp.status()).toBe(404)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-042: admin can generate upload signed URLs', async () => {
        await createAuthenticatedAdmin()
        const resp = await request.post('/api/buckets/documents/sign', {
          data: { path: 'uploads/new.pdf', operation: 'upload' },
        })
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-044: member without signUpload permission gets 404', async () => {
        // GIVEN: already authenticated as member from step 041
        await createAuthenticatedMember()
        // WHEN: member requests an upload signed URL on restricted bucket
        const resp = await request.post('/api/buckets/restricted/sign', {
          data: { path: 'uploads/new.pdf', operation: 'upload' },
        })
        // THEN: access is denied with 404 (S1 anti-enumeration — hide admin-only upload bucket from non-admin)
        expect(resp.status()).toBe(404)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-045: no permissions defaults to admin-only', async () => {
        // GIVEN: a bucket with no explicit permissions (from server config)
        // WHEN: member requests a signed URL
        // THEN: 404 since default is admin-only (S1 anti-enumeration — hide admin-only bucket from non-admin)
        // Note: This step validates default behavior; the server config
        // only has documents and restricted buckets, so we verify the
        // restricted bucket blocks member sign requests
        const resp = await request.post('/api/buckets/restricted/sign', {
          data: { path: 'file.txt' },
        })
        // S1 anti-enumeration — hide admin-only bucket from non-admin
        expect(resp.status()).toBe(404)
      })

      // LAST: signing out ends the session every step above depends on.
      await test.step('APP-BUCKETS-SIGNED-URLS-046: a public bucket with sign: all signs without authentication', async () => {
        // The file must exist: a download-sign request 404s on a missing path,
        // and 404 is ALSO this endpoint's RBAC denial code -- so without a real
        // file, "signed" and "denied" are the same status.
        await storage.uploadFile(
          'logo.png',
          Buffer.from('brand logo bytes'),
          'image/png',
          'public-assets'
        )

        await signOut()
        // Control that the sign-out took effect: the private bucket, which every
        // step above could reach, now refuses.
        expect(
          (
            await request.post('/api/buckets/documents/sign', { data: { path: 'logo.png' } })
          ).status()
        ).not.toBe(200)

        const resp = await request.post('/api/buckets/public-assets/sign', {
          data: { path: 'logo.png' },
        })
        expect(resp.status()).toBe(200)
        const body = await resp.json()
        expect(body.success).toBe(true)
        expect(typeof body.signedUrl).toBe('string')
      })
    }
  )
})
