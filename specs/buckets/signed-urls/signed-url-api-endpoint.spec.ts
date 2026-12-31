/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for signed URL API endpoint authentication
 *
 */

/** -067: a limit the route does not know signs nothing; the ones it has are kept. */
const expectUnknownLimitSignsNothing = async (
  request: APIRequestContext,
  bucket: string
): Promise<void> => {
  const uploaded = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: {
      file: { name: 'pleading.txt', mimeType: 'text/plain', buffer: Buffer.from('For Ms Roy') },
    },
  })
  const { key: path } = (await uploaded.json()) as { readonly key: string }
  const deposit = { path: 'deposits/exhibit-4.txt', operation: 'upload' }
  const sign = (data: object) => request.post(`/api/buckets/${bucket}/sign`, { data })
  const signBatch = (data: object) => request.post(`/api/buckets/${bucket}/sign/batch`, { data })

  // WHEN: he bounds a link with a name the route does not know
  // THEN: 400 naming it, and the answer carries no link
  for (const [name, answer] of [
    ['expires_in', await sign({ path, expires_in: 60 })],
    ['maxsize', await sign({ ...deposit, maxsize: 8 })],
    ['mimeType', await sign({ ...deposit, expiresIn: 60, mimeType: 'text/plain' })],
    ['expiresIn', await signBatch({ files: [{ path }], expiresIn: 60 })],
    [
      'expires',
      await signBatch({
        files: [
          { path, expiresIn: 60 },
          { path, expires: 60 },
        ],
      }),
    ],
  ] as const) {
    await expectRefusedNaming(answer, name)
    expect(await answer.text()).not.toContain('token=')
  }

  // WHEN: he asks again with the names the route has
  const download = await sign({ path, operation: 'download', expiresIn: 60 })
  const batch = await signBatch({ files: [{ path, expiresIn: 60 }] })
  const upload = await sign({
    ...deposit,
    expiresIn: 60,
    maxSize: 8,
    contentType: 'text/plain',
  })

  // THEN: the links live the minute he gave them
  const minuteAhead = Date.now() + 61_000
  const one = (await download.json()) as { readonly signedUrl: string; expiresAt: string }
  expect(new Date(one.expiresAt).getTime()).toBeLessThanOrEqual(minuteAhead)
  expect((await request.get(one.signedUrl)).status()).toBe(200)
  const { results } = (await batch.json()) as { results: readonly { expiresAt: string }[] }
  expect(new Date(results[0]!.expiresAt).getTime()).toBeLessThanOrEqual(minuteAhead)

  // AND: the upload link takes a file of the size and type he allowed, and no larger one
  const { signedUrl } = (await upload.json()) as { readonly signedUrl: string }
  const put = (data: string) =>
    request.put(signedUrl, { data, headers: { 'Content-Type': 'text/plain' } })
  expect((await put('Exhibit 4, signed')).status()).toBe(413)
  expect((await put('Exh. 4')).status()).toBe(200)
}

test.describe('US-BUCKETS-SIGNED-URLS-005: signed URL API endpoint', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-024: POST /api/buckets/system/sign requires authentication',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A server with authentication enabled but no user session
      await startServerWithSchema({
        name: 'api-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      // WHEN: Calling sign endpoint without auth
      const resp = await request.post('/api/buckets/system/sign', { data: { path: 'file.txt' } })
      // THEN: 401
      // Body shape IS the readback for schema validation specs
      expect(resp.status()).toBe(401)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-025: POST /api/buckets/system/sign/batch requires authentication',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A server with authentication enabled but no user session
      await startServerWithSchema({
        name: 'api-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Calling the batch sign endpoint without authentication
      const resp = await request.post('/api/buckets/system/sign/batch', {
        data: { files: [{ path: 'f.txt' }] },
      })

      // THEN: 401 Unauthorized
      // Body shape IS the readback for schema validation specs
      expect(resp.status()).toBe(401)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-026: GET with token does not require authentication',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An uploaded file with a generated signed download URL
      await startServerWithSchema({
        name: 'api-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      // The implicit private `default` bucket has no `permissions.sign` and
      // therefore defaults to admin-only signing.
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'doc.txt', mimeType: 'text/plain', buffer: Buffer.from('data') },
        },
      })
      // The upload handler stores files under a random `${uuid}-${filename}` key
      // and returns it as `key`; signing must use that returned key.
      const { key } = await uploadResp.json()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: key },
      })
      const { signedUrl } = await signResp.json()
      // WHEN: Accessing with token (no session auth)
      const resp = await request.get(signedUrl)
      // THEN: File served
      expect(resp.status()).toBe(200)
      // Round-trip: fetch signed URL to verify it resolves to real bytes
      const fetched = await (await fetch(signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched).length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-027: PUT with token does not require authentication',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A signed upload URL generated by an authenticated user
      await startServerWithSchema({
        name: 'api-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      // The implicit private `default` bucket defaults to admin-only signing.
      await createAuthenticatedAdmin()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: 'uploads/new.txt', operation: 'upload' },
      })
      const { signedUrl } = await signResp.json()
      // WHEN: PUT with token (no session auth needed)
      const resp = await request.put(signedUrl, {
        data: 'content',
        headers: { 'Content-Type': 'text/plain' },
      })
      // THEN: Upload succeeds with just the signed token
      expect(resp.status()).toBe(200)
      // Round-trip: verify the file exists in storage after upload
      await storage.assertFileExists('uploads/new.txt')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-028: sign endpoints return 401 without valid session',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A server with auth enabled and no user session active
      await startServerWithSchema({
        name: 'api-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      // WHEN: Calling the sign endpoint without a valid session
      const resp = await request.post('/api/buckets/system/sign', { data: { path: 'file.txt' } })

      // THEN: The server returns 401 Unauthorized
      // Body shape IS the readback for schema validation specs
      expect(resp.status()).toBe(401)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-029: downloads include Content-Disposition header',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A signed download URL for a CSV file
      await startServerWithSchema({
        name: 'api-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      // The implicit private `default` bucket defaults to admin-only signing.
      await createAuthenticatedAdmin()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'report.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b,c') },
        },
      })
      // Sign the returned `${uuid}-report.csv` storage key, not the bare name.
      const { key } = await uploadResp.json()
      const signResp = await request.post('/api/buckets/system/sign', {
        data: { path: key },
      })
      const { signedUrl } = await signResp.json()
      // WHEN: Downloading the file via the signed URL
      const resp = await request.get(signedUrl)
      // THEN: Content-Disposition attachment for non-image
      expect(resp.headers()['content-disposition']).toContain('attachment')
      // Round-trip: fetch signed URL to verify it resolves to real bytes
      const fetched = await (await fetch(signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched).length).toBeGreaterThan(0)
    }
  )

  // ── The public address a signed URL carries ──────────────────────────────
  // A signed URL is handed to a browser or a script that is NOT on the
  // server's side of a TLS-terminating proxy, so it must name the address the
  // caller reached, never the internal one the server sees. Each boot below is
  // spawned: `BASE_URL` and `TRUSTED_PROXY_HOPS` are operator environment.

  test(
    'APP-BUCKETS-SIGNED-URLS-062: a signed URL names the declared BASE_URL origin',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, signUp }) => {
      // GIVEN: An instance whose operator declared its public address, reached
      // here over plain http on a local port, as a proxy reaches it. A
      // declared public address only admits sign-up, so the signer is a
      // signed-up member of a bucket every member may sign on.
      const server = await startServerWithSchema(
        {
          name: 'api-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [
            {
              name: 'recordings',
              permissions: { sign: 'authenticated', signUpload: 'authenticated' },
            },
          ],
        },
        { mode: 'spawn', env: { BASE_URL: 'https://files.acme-studio.example' } }
      )
      await signUp({
        email: 'lea.martin@acme-studio.example',
        password: 'TestPassword123!',
        name: 'Lea Martin',
      })

      // WHEN: She signs an upload
      const upload = await request.post('/api/buckets/recordings/sign', {
        data: { path: 'uploads/transcript.txt', operation: 'upload', contentType: 'text/plain' },
      })
      expect(upload.status()).toBe(200)
      const { signedUrl: uploadUrl } = await upload.json()

      // THEN: The URL starts with the declared origin, never the address the
      // server was reached on
      expect(uploadUrl).toMatch(
        /^https:\/\/files\.acme-studio\.example\/api\/buckets\/recordings\//
      )
      expect(uploadUrl).not.toContain(new URL(server.url).host)

      // AND: Only the origin moved: the same path and token, sent to the
      // server directly, still upload
      const local = new URL(uploadUrl)
      const put = await request.put(`${local.pathname}${local.search}`, {
        data: 'Transcript of the Q3 review call',
        headers: { 'Content-Type': 'text/plain' },
      })
      expect(put.status()).toBe(200)

      // WHEN: She signs a download of the file she uploaded
      const download = await request.post('/api/buckets/recordings/sign', {
        data: { path: 'uploads/transcript.txt' },
      })
      expect(download.status()).toBe(200)
      const { signedUrl: downloadUrl } = await download.json()

      // THEN: The download URL names the declared origin too
      expect(downloadUrl).toMatch(
        /^https:\/\/files\.acme-studio\.example\/api\/buckets\/recordings\//
      )
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-063: behind a declared proxy, a signed URL names the forwarded https address',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An instance behind one declared TLS-terminating proxy, with no
      // BASE_URL, as a hosted app runs
      await startServerWithSchema(
        { name: 'api-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '1' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The proxy forwards an upload signing request a browser made over https
      const resp = await request.post('/api/buckets/system/sign', {
        headers: {
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'files.acme-studio.example',
        },
        data: { path: 'uploads/probe.mp4', operation: 'upload', contentType: 'video/mp4' },
      })

      // THEN: The signed URL is an https URL on the address the browser used,
      // so a page served over https can PUT to it without mixed content
      expect(resp.status()).toBe(200)
      const { signedUrl } = await resp.json()
      expect(signedUrl).toMatch(/^https:\/\/files\.acme-studio\.example\/api\/buckets\/system\//)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-064: with no declared proxy, forwarding headers never change a signed URL',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An instance reached directly, as `sovrium dev` is: no BASE_URL,
      // no declared proxy
      const server = await startServerWithSchema(
        { name: 'api-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '0' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: A caller forges the headers a proxy would set
      const resp = await request.post('/api/buckets/system/sign', {
        headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'phish.example' },
        data: { path: 'uploads/probe.mp4', operation: 'upload', contentType: 'video/mp4' },
      })

      // THEN: The URL stays on the plain-http address the caller reached
      expect(resp.status()).toBe(200)
      const { signedUrl } = await resp.json()
      expect(new URL(signedUrl).origin).toBe(new URL(server.url).origin)
      expect(signedUrl).not.toContain('phish.example')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-067: a link asked for with a limit the route does not know is refused with 400 naming it and no link is made, alone or in a batch, and the limits it has are kept',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a law firm's case files, one of them stored, and the clerk who may sign links
      await startServerWithSchema({
        name: 'cabinet-morel',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'case-files' }],
      })
      await createAuthenticatedAdmin()
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownLimitSignsNothing(request, 'case-files')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-API-REGRESSION: signed URL API endpoints work end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, signUp, storage }) => {
      await startServerWithSchema({
        name: 'api-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-024: sign requires auth', async () => {
        expect(
          (await request.post('/api/buckets/system/sign', { data: { path: 'f.txt' } })).status()
        ).toBe(401)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-025: batch requires auth', async () => {
        expect(
          (
            await request.post('/api/buckets/system/sign/batch', {
              data: { files: [{ path: 'f.txt' }] },
            })
          ).status()
        ).toBe(401)
      })

      // Admin role is required to sign the implicit admin-only `default` bucket.
      await createAuthenticatedAdmin()
      const docUpload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'doc.txt', mimeType: 'text/plain', buffer: Buffer.from('data') },
        },
      })
      const { key: docKey } = await docUpload.json()

      await test.step('APP-BUCKETS-SIGNED-URLS-026: GET with token works without auth', async () => {
        const r = await request.post('/api/buckets/system/sign', { data: { path: docKey } })
        const { signedUrl } = await r.json()
        expect((await request.get(signedUrl)).status()).toBe(200)
        // Round-trip: fetch signed URL to verify it resolves to real bytes
        const fetched = await (await fetch(signedUrl)).arrayBuffer()
        expect(Buffer.from(fetched).length).toBeGreaterThan(0)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-027: PUT with token works without auth', async () => {
        const r = await request.post('/api/buckets/system/sign', {
          data: { path: 'uploads/x.txt', operation: 'upload' },
        })
        const { signedUrl } = await r.json()
        expect(
          (
            await request.put(signedUrl, { data: 'x', headers: { 'Content-Type': 'text/plain' } })
          ).status()
        ).toBe(200)
        // Round-trip: verify the file exists in storage after upload
        await storage.assertFileExists('uploads/x.txt')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-028: 401 without session', async () => {
        /* tested above */
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-029: Content-Disposition for downloads', async () => {
        const csvUpload = await request.post('/api/buckets/system/files', {
          multipart: { file: { name: 'r.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b') } },
        })
        const { key: csvKey } = await csvUpload.json()
        const r = await request.post('/api/buckets/system/sign', { data: { path: csvKey } })
        const { signedUrl } = await r.json()
        const dl = await request.get(signedUrl)
        expect(dl.headers()['content-disposition']).toContain('attachment')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-067: a limit the route does not know is refused with 400, and no link is made', async () => {
        await expectUnknownLimitSignsNothing(request, 'system')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-064: forged forwarding headers never move a signed URL', async () => {
        // Reboot spawned with no declared proxy: the hop count is operator environment
        const direct = await startServerWithSchema(
          { name: 'api-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { mode: 'spawn', freshDatabase: true, env: { TRUSTED_PROXY_HOPS: '0' } }
        )
        await createAuthenticatedAdmin()
        const r = await request.post('/api/buckets/system/sign', {
          headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'phish.example' },
          data: { path: 'uploads/probe.mp4', operation: 'upload', contentType: 'video/mp4' },
        })
        const { signedUrl } = await r.json()
        expect(new URL(signedUrl).origin).toBe(new URL(direct.url).origin)
        expect(signedUrl).not.toContain('phish.example')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-063: behind a declared proxy, a signed URL names the forwarded https address', async () => {
        // Reboot spawned behind one declared proxy, no BASE_URL
        await startServerWithSchema(
          { name: 'api-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { mode: 'spawn', freshDatabase: true, env: { TRUSTED_PROXY_HOPS: '1' } }
        )
        await createAuthenticatedAdmin()
        const r = await request.post('/api/buckets/system/sign', {
          headers: {
            'X-Forwarded-Proto': 'https',
            'X-Forwarded-Host': 'files.acme-studio.example',
          },
          data: { path: 'uploads/probe.mp4', operation: 'upload', contentType: 'video/mp4' },
        })
        expect(r.status()).toBe(200)
        const { signedUrl } = await r.json()
        expect(signedUrl).toMatch(/^https:\/\/files\.acme-studio\.example\/api\/buckets\/system\//)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-062: a signed URL names the declared BASE_URL origin', async () => {
        // Reboot spawned with a declared public address, which admits sign-up only
        const declared = await startServerWithSchema(
          {
            name: 'api-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [
              {
                name: 'recordings',
                permissions: { sign: 'authenticated', signUpload: 'authenticated' },
              },
            ],
          },
          {
            mode: 'spawn',
            freshDatabase: true,
            env: { BASE_URL: 'https://files.acme-studio.example' },
          }
        )
        await signUp({
          email: 'lea.martin@acme-studio.example',
          password: 'TestPassword123!',
          name: 'Lea Martin',
        })
        const upload = await request.post('/api/buckets/recordings/sign', {
          data: { path: 'uploads/transcript.txt', operation: 'upload', contentType: 'text/plain' },
        })
        expect(upload.status()).toBe(200)
        const { signedUrl: uploadUrl } = await upload.json()
        expect(uploadUrl).toMatch(
          /^https:\/\/files\.acme-studio\.example\/api\/buckets\/recordings\//
        )
        expect(uploadUrl).not.toContain(new URL(declared.url).host)
        const local = new URL(uploadUrl)
        const put = await request.put(`${local.pathname}${local.search}`, {
          data: 'Transcript of the Q3 review call',
          headers: { 'Content-Type': 'text/plain' },
        })
        expect(put.status()).toBe(200)
        const download = await request.post('/api/buckets/recordings/sign', {
          data: { path: 'uploads/transcript.txt' },
        })
        expect(download.status()).toBe(200)
        const { signedUrl: downloadUrl } = await download.json()
        expect(downloadUrl).toMatch(
          /^https:\/\/files\.acme-studio\.example\/api\/buckets\/recordings\//
        )
      })
    }
  )
})
