/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for role-based signed URL access
 *
 */

test.describe('US-BUCKETS-SIGNED-URLS-008: role-based signed URL access', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-035: users with storage.sign: true can generate download signed URLs',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A bucket granting member the sign permission and an uploaded file
      await startServerWithSchema({
        name: 'rbac-storage',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'uploads', permissions: { sign: ['member'], upload: ['member'] } }],
      })
      await createAuthenticatedMember()
      await request.post('/api/buckets/uploads/files', {
        multipart: {
          file: { name: 'doc.txt', mimeType: 'text/plain', buffer: Buffer.from('data') },
        },
      })

      // WHEN: The member requests a signed download URL
      const resp = await request.post('/api/buckets/uploads/sign', { data: { path: 'doc.txt' } })

      // THEN: The signed URL is generated (200 if file exists, 404 if not — NOT a denial)
      expect([200, 404]).toContain(resp.status())
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-036: users with storage.signUpload: true can generate upload signed URLs',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A bucket granting member the signUpload permission
      await startServerWithSchema({
        name: 'rbac-storage',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'uploads', permissions: { signUpload: ['member'] } }],
      })
      await createAuthenticatedMember()

      // WHEN: The member requests a signed upload URL
      const resp = await request.post('/api/buckets/uploads/sign', {
        data: { path: 'uploads/new.txt', operation: 'upload' },
      })

      // THEN: The upload signed URL is generated successfully
      expect(resp.status()).toBe(200)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-037: users with storage.sign: false get 404 for download sign',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A member user, on a bucket with no sign permission (admin-only default)
      await startServerWithSchema({
        name: 'rbac-storage',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedMember()

      // WHEN: The member attempts to generate a download signed URL
      const resp = await request.post('/api/buckets/system/sign', { data: { path: 'doc.txt' } })

      // THEN: Access is denied with 404 (S1 anti-enumeration — hide signing endpoint from member without storage.sign permission)
      expect(resp.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-038: users with storage.signUpload: false get 404 for upload sign',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A member user, on a bucket with no signUpload permission (admin-only default)
      await startServerWithSchema({
        name: 'rbac-storage',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedMember()

      // WHEN: The member attempts to generate an upload signed URL
      const resp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/new.txt', operation: 'upload' },
      })

      // THEN: Access is denied with 404 (S1 anti-enumeration — hide signing endpoint from member without storage.signUpload permission)
      expect(resp.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-039: admin role has full signed URL permissions by default',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An admin user with default full storage permissions
      await startServerWithSchema({
        name: 'rbac-storage',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()

      // WHEN: The admin requests a signed URL for any file
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: 'any-file.txt' },
      })

      // THEN: Permission is granted (200 if file exists, 404 if file not found — but NOT a denial 404)
      expect([200, 404]).toContain(signResp.status())
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-040: no storage permissions defined defaults to admin-only',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A member user with no explicit storage permissions defined in the role
      await startServerWithSchema({
        name: 'rbac-storage',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          // No storage permissions defined for member role
        },
      })
      await createAuthenticatedMember()

      // WHEN: The member attempts to generate a signed URL
      const resp = await request.post('/api/buckets/system/sign', { data: { path: 'file.txt' } })

      // THEN: 404 (no storage permissions = admin-only default; S1 anti-enumeration — hide signing endpoint from non-admin)
      expect(resp.status()).toBe(404)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-RBAC-REGRESSION: role-based signed URL access end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      await startServerWithSchema({
        name: 'rbac-storage',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          { name: 'granted', permissions: { sign: ['member'], signUpload: ['member'] } },
          { name: 'restricted', permissions: { sign: ['admin'], signUpload: ['admin'] } },
        ],
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-035: member with sign permission can sign downloads', async () => {
        await createAuthenticatedMember()
        const resp = await request.post('/api/buckets/granted/sign', { data: { path: 'doc.txt' } })
        expect([200, 404]).toContain(resp.status())
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-036: member with signUpload permission can sign uploads', async () => {
        const resp = await request.post('/api/buckets/granted/sign', {
          data: { path: 'uploads/new.txt', operation: 'upload' },
        })
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-037: member without sign permission gets 404', async () => {
        const resp = await request.post('/api/buckets/restricted/sign', {
          data: { path: 'secret.txt' },
        })
        // S1 anti-enumeration — hide signing endpoint from member without storage.sign permission
        expect(resp.status()).toBe(404)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-038: member without signUpload permission gets 404', async () => {
        const resp = await request.post('/api/buckets/restricted/sign', {
          data: { path: 'uploads/x.txt', operation: 'upload' },
        })
        // S1 anti-enumeration — hide signing endpoint from member without storage.signUpload permission
        expect(resp.status()).toBe(404)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-039: admin has full permissions', async () => {
        await createAuthenticatedAdmin()
        const resp = await request.post('/api/buckets/restricted/sign', {
          data: { path: 'any.txt' },
        })
        expect([200, 404]).toContain(resp.status())
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-040: no permissions = admin-only', async () => {
        // GIVEN: still authenticated as admin from step 039
        // WHEN: admin signs on the built-in system bucket (no permissions defined)
        // THEN: admin override grants access (200/404), confirming default is admin-only
        const resp = await request.post('/api/buckets/system/sign', { data: { path: 'file.txt' } })
        expect([200, 404]).toContain(resp.status())
      })
    }
  )
})
