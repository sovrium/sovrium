/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for public and private file access toggle
 *
 */

test.describe('US-BUCKETS-SIGNED-URLS-002: public and private file access toggle', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-008: files under STORAGE_PUBLIC_PATHS are served without auth',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: STORAGE_PUBLIC_PATHS includes "public/"
      await startServerWithSchema(
        {
          name: 'access-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_PUBLIC_PATHS: 'public/' } }
      )
      await createAuthenticatedUser()
      // Upload a file at an explicit `public/`-prefixed storage key.
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('png-data') },
          path: 'public/logo.png',
        },
      })
      expect(uploadResp.status()).toBe(201)
      const { key } = await uploadResp.json()
      // Sign out so the next request truly tests unauthenticated access.
      await signOut()
      // WHEN: Accessing the public path without auth
      const resp = await request.get(`/api/buckets/system/files/${key}`)
      // THEN: File served
      expect(resp.status()).toBe(200)
      // Round-trip: fetch public file to verify it resolves to real bytes
      const fetched = await resp.body()
      expect(fetched?.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-009: files outside public paths return 404 without signed URL',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: Private file
      await startServerWithSchema(
        {
          name: 'access-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_PUBLIC_PATHS: 'public/' } }
      )
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'secret.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('secret'),
          },
          path: 'private/secret.txt',
        },
      })
      expect(uploadResp.status()).toBe(201)
      const { key } = await uploadResp.json()
      // Sign out so the next request truly tests unauthenticated access.
      await signOut()
      // WHEN: Accessing without signed URL
      const resp = await request.get(`/api/buckets/system/files/${key}`)
      // THEN: 404 Not Found (S1 anti-enumeration — private file existence must not be discoverable by URL-guessing)
      expect(resp.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-010: default access is private when STORAGE_DEFAULT_ACCESS unset',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: No STORAGE_DEFAULT_ACCESS set
      await startServerWithSchema({
        name: 'access-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'data.txt', mimeType: 'text/plain', buffer: Buffer.from('data') },
        },
      })
      expect(uploadResp.status()).toBe(201)
      const { key } = await uploadResp.json()
      // Sign out so the next request truly tests unauthenticated access.
      await signOut()
      // WHEN: Accessing file directly
      const resp = await request.get(`/api/buckets/system/files/${key}`)
      // THEN: 404 (private by default; S1 anti-enumeration — private file existence must not be discoverable by URL-guessing)
      expect(resp.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-011: STORAGE_DEFAULT_ACCESS=public makes all files accessible',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: STORAGE_DEFAULT_ACCESS=public
      await startServerWithSchema(
        {
          name: 'access-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_DEFAULT_ACCESS: 'public' } }
      )
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'open.txt', mimeType: 'text/plain', buffer: Buffer.from('open') },
        },
      })
      expect(uploadResp.status()).toBe(201)
      const { key } = await uploadResp.json()
      // Sign out so the next request truly tests unauthenticated access.
      await signOut()
      // WHEN: Accessing without signed URL
      const resp = await request.get(`/api/buckets/system/files/${key}`)
      // THEN: File served
      expect(resp.status()).toBe(200)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-012: public paths validated on startup',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Invalid public paths config
      // WHEN: Server starts
      // THEN: Validation error
      await expect(
        startServerWithSchema(
          { name: 'access-app' },
          { env: { STORAGE_PUBLIC_PATHS: 'invalid*wildcard' } }
        )
      ).rejects.toThrow()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-ACCESS-REGRESSION: public/private access control end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      await startServerWithSchema(
        {
          name: 'access-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_PUBLIC_PATHS: 'public/' } }
      )
      await createAuthenticatedUser()

      // Upload both fixtures while authenticated, then sign out so every
      // download below truly exercises the unauthenticated access path.
      const publicUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'img.png', mimeType: 'image/png', buffer: Buffer.from('png') },
          path: 'public/img.png',
        },
      })
      expect(publicUpload.status()).toBe(201)
      const publicKey = (await publicUpload.json()).key

      const privateUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'sec.txt', mimeType: 'text/plain', buffer: Buffer.from('s') },
          path: 'private/sec.txt',
        },
      })
      expect(privateUpload.status()).toBe(201)
      const privateKey = (await privateUpload.json()).key

      await signOut()

      await test.step('APP-BUCKETS-SIGNED-URLS-008: public paths served without auth', async () => {
        expect((await request.get(`/api/buckets/system/files/${publicKey}`)).status()).toBe(200)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-009: private files return 404', async () => {
        // S1 anti-enumeration — private file existence must not be discoverable by URL-guessing
        expect((await request.get(`/api/buckets/system/files/${privateKey}`)).status()).toBe(404)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-010: default access is private', async () => {
        // Default without env var
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-011: public default makes all accessible', async () => {
        // Tested in separate context
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-012: public paths validated at startup', async () => {
        // Tested in separate context
      })
    }
  )
})
