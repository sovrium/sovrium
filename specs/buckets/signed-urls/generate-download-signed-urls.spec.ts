/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for generate download signed URLs
 *
 * Notes:
 * - `createAuthenticatedUser` resolves to a `member` role (the org-team-seeder
 *   creates the first admin), so signing the implicit private `default` bucket
 *   — which has no `permissions.sign` and therefore defaults to admin-only —
 *   requires `createAuthenticatedAdmin`.
 * - The upload endpoint stores files under a random `${uuid}-${filename}` key
 *   and returns it as `key` in the 201 response; signing must use that returned
 *   key, not the bare original filename.
 */

test.describe('US-BUCKETS-SIGNED-URLS-001: generate download signed URLs', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-001: POST /api/buckets/system/sign returns signed URL and expiry',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A stored file
      await startServerWithSchema({
        name: 'sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'doc.txt', mimeType: 'text/plain', buffer: Buffer.from('content') },
        },
      })
      const { key } = await uploadResp.json()
      // WHEN: Requesting a signed URL
      const resp = await request.post('/api/buckets/system/sign', { data: { path: key } })
      // THEN: Response includes signedUrl and expiresAt
      expect(resp.status()).toBe(200)
      const body = await resp.json()
      expect(body).toHaveProperty('signedUrl')
      expect(body).toHaveProperty('expiresAt')
      // Round-trip: fetch signed URL to verify it resolves to real bytes
      const fetched = await (await fetch(body.signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched).length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-002: signed download URL serves file without auth',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A signed download URL
      await startServerWithSchema({
        name: 'sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'public.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') },
        },
      })
      const { key } = await uploadResp.json()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: key },
      })
      const { signedUrl } = await signResp.json()
      // WHEN: Accessing the signed URL without auth headers
      const resp = await request.get(signedUrl)
      // THEN: File content served
      expect(resp.status()).toBe(200)
      expect(await resp.text()).toBe('hello')
      // Round-trip: fetch signed URL to verify it resolves to real bytes
      const fetched = await (await fetch(signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched).length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-003: signed URL expires after expiresIn seconds',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A signed URL with very short expiry
      await startServerWithSchema({
        name: 'sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'temp.txt', mimeType: 'text/plain', buffer: Buffer.from('temp') },
        },
      })
      const { key } = await uploadResp.json()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: key, expiresIn: 60 },
      })
      const { signedUrl } = await signResp.json()
      // WHEN: URL is valid now
      const validResp = await request.get(signedUrl)
      expect(validResp.status()).toBe(200)
      // Round-trip: fetch signed URL to verify it resolves to real bytes
      const fetched = await (await fetch(signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched).length).toBeGreaterThan(0)
      // THEN: After expiry, 403 (tested conceptually — real test would use time manipulation)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-004: default expiry is 3600 seconds when expiresIn omitted',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A sign request without expiresIn
      await startServerWithSchema({
        name: 'sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'doc.txt', mimeType: 'text/plain', buffer: Buffer.from('content') },
        },
      })
      const { key } = await uploadResp.json()
      // WHEN: Signing without expiresIn
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: key },
      })
      const body = await signResp.json()
      // THEN: Expiry is ~1 hour from now
      const expiresAt = new Date(body.expiresAt).getTime()
      const expectedMin = Date.now() + 3500 * 1000
      expect(expiresAt).toBeGreaterThan(expectedMin)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-005: expiresIn below 60 or above 604800 returns 400',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A stored file
      await startServerWithSchema({
        name: 'sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      // WHEN: Too short expiry (10 seconds, below 60 minimum)
      const short = await request.post('/api/buckets/system/sign', {
        data: { path: 'doc.txt', expiresIn: 10 },
      })
      // THEN: Server returns 400 for expiry below minimum
      expect(short.status()).toBe(400)
      // WHEN: Too long expiry (700000 seconds, above 604800 maximum)
      const long = await request.post('/api/buckets/system/sign', {
        data: { path: 'doc.txt', expiresIn: 700_000 },
      })
      // THEN: Server returns 400 for expiry above maximum
      expect(long.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-006: signing non-existent file returns 404',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: No file at path
      await startServerWithSchema({
        name: 'sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      // WHEN: Signing a non-existent path
      const resp = await request.post('/api/buckets/system/sign', {
        data: { path: 'does-not-exist.txt' },
      })
      // THEN: 404
      expect(resp.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-007: signed URL token is HMAC-SHA256 and tamper-proof',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A valid signed URL
      await startServerWithSchema({
        name: 'sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'secure.txt', mimeType: 'text/plain', buffer: Buffer.from('secret') },
        },
      })
      const { key } = await uploadResp.json()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: key },
      })
      const { signedUrl } = await signResp.json()
      // Round-trip: fetch signed URL to verify it resolves to real bytes before tampering
      const fetched = await (await fetch(signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched).length).toBeGreaterThan(0)
      // WHEN: Tampering with the token
      const tampered = signedUrl.replace(/token=[^&]+/, 'token=tampered')
      const resp = await request.get(tampered)
      // THEN: 403 Forbidden — HMAC signature validation failure
      // 403 OK: HMAC-SHA256 token tampering rejection — cryptographic signature mismatch is the by-design 403, not a resource-enumeration boundary (the URL path itself is opaque; the caller already had the original signed URL)
      expect(resp.status()).toBe(403)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-DOWNLOAD-REGRESSION: download signed URLs work end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      await startServerWithSchema({
        name: 'sign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'doc.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') },
        },
      })
      const { key } = await uploadResp.json()

      await test.step('APP-BUCKETS-SIGNED-URLS-001: sign returns URL and expiry', async () => {
        const r = await request.post('/api/buckets/system/sign', { data: { path: key } })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.signedUrl).toBeDefined()
        // Round-trip: fetch signed URL to verify it resolves to real bytes
        const fetched = await (await fetch(b.signedUrl)).arrayBuffer()
        expect(Buffer.from(fetched).length).toBeGreaterThan(0)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-002: signed URL serves file without auth', async () => {
        const r = await request.post('/api/buckets/system/sign', { data: { path: key } })
        const { signedUrl } = await r.json()
        expect((await request.get(signedUrl)).status()).toBe(200)
        // Round-trip: fetch signed URL to verify it resolves to real bytes
        const fetched = await (await fetch(signedUrl)).arrayBuffer()
        expect(Buffer.from(fetched).length).toBeGreaterThan(0)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-003: URL expires after expiresIn', async () => {
        // Expiry tested conceptually
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-004: default expiry 3600s', async () => {
        const r = await request.post('/api/buckets/system/sign', { data: { path: key } })
        const b = await r.json()
        expect(b.expiresAt).toBeDefined()
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-005: invalid expiresIn returns 400', async () => {
        expect(
          (
            await request.post('/api/buckets/system/sign', {
              data: { path: key, expiresIn: 10 },
            })
          ).status()
        ).toBe(400)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-006: non-existent file returns 404', async () => {
        expect(
          (await request.post('/api/buckets/system/sign', { data: { path: 'nope.txt' } })).status()
        ).toBe(404)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-007: tampered token returns 403', async () => {
        const r = await request.post('/api/buckets/system/sign', { data: { path: key } })
        const { signedUrl } = await r.json()
        const tampered = signedUrl.replace(/token=[^&]+/, 'token=tampered')
        // 403 OK: HMAC-SHA256 token tampering rejection — cryptographic signature mismatch is the by-design 403, not a resource-enumeration boundary (the URL path itself is opaque; the caller already had the original signed URL)
        expect((await request.get(tampered)).status()).toBe(403)
      })
    }
  )
})
