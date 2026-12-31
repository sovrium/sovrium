/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for batch signed URL generation
 *
 */

test.describe('US-BUCKETS-SIGNED-URLS-004: batch signed URL generation', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-020: batch endpoint returns signed URLs for all paths',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A bucket whose `sign` grant names members, and a signed-in member
      // (the default role) with two uploaded files (a.txt and b.txt). The grant
      // is declared because batch signing is judged by the same `sign`
      // permission as the single form, and an undeclared one is admin-only.
      await startServerWithSchema({
        name: 'batch-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'team-files', permissions: { sign: ['member'], upload: ['member'] } }],
      })
      await createAuthenticatedUser()
      const uploadA = await request.post('/api/buckets/team-files/files', {
        multipart: { file: { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') } },
      })
      const uploadB = await request.post('/api/buckets/team-files/files', {
        multipart: { file: { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('b') } },
      })
      const { key: keyA } = await uploadA.json()
      const { key: keyB } = await uploadB.json()
      // WHEN: Batch signing
      const resp = await request.post('/api/buckets/team-files/sign/batch', {
        data: { files: [{ path: keyA }, { path: keyB }] },
      })
      // THEN: Both files receive signed URLs in the response
      expect(resp.status()).toBe(200)
      const body = await resp.json()
      // Verify array length matches expected count
      expect(body.results).toHaveLength(2)
      expect(body.results[0]).toHaveProperty('signedUrl')
      expect(body.results[1]).toHaveProperty('signedUrl')
      // Round-trip: fetch each signed URL to verify they resolve to real bytes
      const fetched0 = await (await fetch(body.results[0].signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched0).length).toBeGreaterThan(0)
      const fetched1 = await (await fetch(body.results[1].signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched1).length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-021: each file in batch can have its own expiresIn',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A signed-in member, granted `sign` on the bucket, with two stored files
      await startServerWithSchema({
        name: 'batch-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'team-files', permissions: { sign: ['member'], upload: ['member'] } }],
      })
      await createAuthenticatedUser()
      const uploadA = await request.post('/api/buckets/team-files/files', {
        multipart: { file: { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') } },
      })
      const uploadB = await request.post('/api/buckets/team-files/files', {
        multipart: { file: { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('b') } },
      })
      const { key: keyA } = await uploadA.json()
      const { key: keyB } = await uploadB.json()

      // WHEN: Batch signing with different expiresIn per file (300s and 7200s)
      const resp = await request.post('/api/buckets/team-files/sign/batch', {
        data: {
          files: [
            { path: keyA, expiresIn: 300 },
            { path: keyB, expiresIn: 7200 },
          ],
        },
      })
      const body = await resp.json()

      // THEN: Each file has a different expiration timestamp
      // Verify array length matches expected count
      expect(body.results).toHaveLength(2)
      expect(body.results[0].expiresAt).not.toBe(body.results[1].expiresAt)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-022: non-existent files included with error: not_found',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A signed-in member, granted `sign` on the bucket, with one stored
      // file (and one missing path)
      await startServerWithSchema({
        name: 'batch-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'team-files', permissions: { sign: ['member'], upload: ['member'] } }],
      })
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/team-files/files', {
        multipart: {
          file: { name: 'exists.txt', mimeType: 'text/plain', buffer: Buffer.from('here') },
        },
      })
      const { key: existingKey } = await upload.json()

      // WHEN: Batch signing with a mix of existing and non-existent file paths
      const resp = await request.post('/api/buckets/team-files/sign/batch', {
        data: { files: [{ path: existingKey }, { path: 'missing.txt' }] },
      })

      // THEN: The missing file entry includes error: not_found
      expect(resp.status()).toBe(200)
      const body = await resp.json()
      // Verify array length matches expected count
      expect(body.results).toHaveLength(2)
      const missing = body.results.find((r: { path: string }) => r.path === 'missing.txt')
      expect(missing.error).toBe('not_found')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-023: batch size limited to 100 files',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A signed-in member, granted `sign` on the bucket, requesting batch
      // signing for 101 files (exceeding the 100 limit). The grant keeps the 400
      // about the size limit whichever order the permission gate runs in.
      await startServerWithSchema({
        name: 'batch-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'team-files', permissions: { sign: ['member'], upload: ['member'] } }],
      })
      await createAuthenticatedUser()
      const files = Array.from({ length: 101 }, (_, i) => ({ path: `file-${i}.txt` }))

      // WHEN: Sending a batch request with 101 files
      const resp = await request.post('/api/buckets/team-files/sign/batch', { data: { files } })

      // THEN: Server returns 400 because batch size exceeds the 100-file limit
      expect(resp.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-053: batch form refuses a download URL to a caller the single form refuses',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, signOut, storage }) => {
      // GIVEN: a private bucket readable and signable by admins only — `sign`
      // is undeclared, which means admin-only — holding one file
      await startServerWithSchema({
        name: 'batch-sign-rbac-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'payroll', permissions: { download: ['admin'] } }],
      })
      await storage.uploadFile('salaries.csv', Buffer.from('name,salary'), 'text/csv', 'payroll')

      // AND: a signed-in member, who holds no `sign` permission on it
      await createAuthenticatedMember()

      // CONTROL: the single form refuses her with 404 (S1), and so does a direct read
      const single = await request.post('/api/buckets/payroll/sign', {
        data: { path: 'salaries.csv' },
      })
      expect(single.status()).toBe(404)
      const direct = await request.get('/api/buckets/payroll/files/salaries.csv')
      expect(direct.status()).toBe(404)

      // WHEN: she asks for the same file through the batch form
      const batch = await request.post('/api/buckets/payroll/sign/batch', {
        data: { files: [{ path: 'salaries.csv' }] },
      })
      // THEN: the batch form answers as the single form does — 404, no URL
      expect(batch.status()).toBe(404)
      const refusedExisting = await batch.text()
      expect(refusedExisting).not.toContain('signedUrl')

      // AND: the refusal is no existence oracle — naming a path that does not
      // exist draws the very same answer, status and body, as the stored file
      const ghost = await request.post('/api/buckets/payroll/sign/batch', {
        data: { files: [{ path: 'ghost.csv' }] },
      })
      expect(ghost.status()).toBe(batch.status())
      expect(await ghost.text()).toBe(refusedExisting)

      // AND: an anonymous caller is refused with 401, as by the single form
      await signOut()
      const anonymous = await request.post('/api/buckets/payroll/sign/batch', {
        data: { files: [{ path: 'salaries.csv' }] },
      })
      expect(anonymous.status()).toBe(401)
      expect(await anonymous.text()).not.toContain('signedUrl')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-054: batch upload entries are gated by signUpload and keep their contentType and maxSize',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, storage }) => {
      // GIVEN: a bucket whose `signUpload` is undeclared (admin-only) and whose
      // uploads are reserved to admins, beside an inbox whose `signUpload`
      // grant names members
      await startServerWithSchema({
        name: 'batch-sign-upload-rbac-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          { name: 'payroll', permissions: { upload: ['admin'], download: ['admin'] } },
          { name: 'inbox', permissions: { signUpload: ['member'] } },
        ],
      })

      // AND: a signed-in member
      await createAuthenticatedMember()

      // CONTROL: the single form refuses her an upload URL with 404 (S1)
      const single = await request.post('/api/buckets/payroll/sign', {
        data: { path: 'planted.csv', operation: 'upload' },
      })
      expect(single.status()).toBe(404)

      // WHEN: she asks for an upload URL through the batch form, and uses it
      const batch = await request.post('/api/buckets/payroll/sign/batch', {
        data: { files: [{ path: 'planted.csv', operation: 'upload' }] },
      })
      const body = batch.status() === 200 ? await batch.json() : { results: [] }
      const signedUrl: string | undefined = body.results?.[0]?.signedUrl
      const put =
        signedUrl === undefined
          ? undefined
          : await request.put(signedUrl, {
              data: 'forged,row',
              headers: { 'Content-Type': 'text/csv' },
            })

      // THEN: the batch form refuses her too, and nothing was written.
      expect(batch.status()).toBe(404)
      expect(put === undefined || put.status() !== 200).toBe(true)
      await storage.assertFileNotExists('planted.csv')

      // WHEN: on the inbox, where she holds `signUpload`, she batch-signs three
      // upload entries, each bound to CSV and a 64-byte ceiling
      const constraints = { operation: 'upload', contentType: 'text/csv', maxSize: 64 }
      const granted = await request.post('/api/buckets/inbox/sign/batch', {
        data: {
          files: [
            { path: 'receipts/march.csv', ...constraints },
            { path: 'receipts/april.csv', ...constraints },
            { path: 'receipts/may.csv', ...constraints },
          ],
        },
      })
      expect(granted.status()).toBe(200)
      const { results } = (await granted.json()) as {
        readonly results: readonly { readonly path: string; readonly signedUrl: string }[]
      }
      const urlFor = (path: string): string => {
        const entry = results.find((result) => result.path === path)
        expect(entry?.signedUrl).toBeDefined()
        return entry?.signedUrl ?? ''
      }

      // THEN: a write honouring both constraints succeeds and lands the bytes
      const honoured = await request.put(urlFor('receipts/march.csv'), {
        data: 'date,amount\n2026-03-31,42.00',
        headers: { 'Content-Type': 'text/csv' },
      })
      expect(honoured.status()).toBe(200)
      expect((await storage.getFile('receipts/march.csv')).content.toString()).toBe(
        'date,amount\n2026-03-31,42.00'
      )

      // AND: a body over the 64-byte ceiling is refused with 413, nothing written
      const oversized = await request.put(urlFor('receipts/april.csv'), {
        data: `date,amount\n${'2026-04-30,13.37\n'.repeat(8)}`,
        headers: { 'Content-Type': 'text/csv' },
      })
      expect(oversized.status()).toBe(413)
      await storage.assertFileNotExists('receipts/april.csv')

      // AND: a content type other than the bound one is refused with 400
      const mistyped = await request.put(urlFor('receipts/may.csv'), {
        data: 'date,amount',
        headers: { 'Content-Type': 'text/plain' },
      })
      expect(mistyped.status()).toBe(400)
      await storage.assertFileNotExists('receipts/may.csv')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-055: a download URL from the batch form cannot be replayed as an upload URL for another key',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, storage }) => {
      // GIVEN: a bucket where members may upload, read and sign downloads, but
      // NOT sign uploads (`signUpload` undeclared, so admin-only), holding a
      // report someone else stored
      await startServerWithSchema({
        name: 'batch-sign-replay-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'team',
            permissions: { sign: ['member'], upload: ['member'], download: ['member'] },
          },
        ],
      })
      await storage.uploadFile('report.pdf', Buffer.from('ORIGINAL'), 'application/pdf', 'team')
      await createAuthenticatedMember()

      // CONTROL: she may not get an upload URL for the report
      const control = await request.post('/api/buckets/team/sign', {
        data: { path: 'report.pdf', operation: 'upload' },
      })
      expect(control.status()).toBe(404)

      // AND: she stores a file whose key spells the report's key, the word
      // `upload` and a far-future timestamp, then batch-signs a DOWNLOAD of it
      const plantedKey = 'report.pdf|upload|99999999999999'
      const planted = await request.post('/api/buckets/team/files', {
        multipart: {
          file: { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('x') },
          path: plantedKey,
        },
      })
      expect(planted.status()).toBe(201)
      const batch = await request.post('/api/buckets/team/sign/batch', {
        data: { files: [{ path: plantedKey }] },
      })
      expect(batch.status()).toBe(200)
      const download = new URL((await batch.json()).results[0].signedUrl)

      // CONTROL: the download URL is genuine — it serves the planted bytes, so
      // the refusal below is the forgery being caught, not a broken token
      const served = await request.get(download.toString())
      expect(served.status()).toBe(200)
      expect(await served.text()).toBe('x')

      // WHEN: she re-reads that download token as an upload token for the
      // report itself — path `report.pdf`, op `upload`, the far-future expiry,
      // content type `download` and the download's expiry as the size limit
      const forged = new URL('/api/buckets/team/signed', download.origin)
      forged.searchParams.set('path', 'report.pdf')
      forged.searchParams.set('op', 'upload')
      forged.searchParams.set('expires', '99999999999999')
      forged.searchParams.set('ct', 'download')
      forged.searchParams.set('max', download.searchParams.get('expires') ?? '')
      forged.searchParams.set('token', download.searchParams.get('token') ?? '')
      const put = await request.put(forged.toString(), {
        data: 'OVERWRITTEN',
        headers: { 'Content-Type': 'download' },
      })

      // THEN: the signature does not verify, and the report is untouched
      // 403 OK: a tampered capability token is refused 403 by the signed-URL contract (no session, nothing to enumerate)
      expect(put.status()).toBe(403)
      expect((await storage.getFile('report.pdf')).content.toString()).toBe('ORIGINAL')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-056: a batch entry that names no path is refused like the single form, and nothing is signed',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, storage }) => {
      // GIVEN: an inbox where members may sign uploads
      await startServerWithSchema({
        name: 'batch-sign-path-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'inbox', permissions: { signUpload: ['member'] } }],
      })
      await createAuthenticatedMember()

      // CONTROL: the single form refuses an upload request with no path
      const single = await request.post('/api/buckets/inbox/sign', {
        data: { operation: 'upload' },
      })
      expect(single.status()).toBe(400)
      expect((await single.json()).error).toBe('Missing path')

      // AND: the same batch with the path present is signed — the refusal
      // below is about the missing path, not the grant or the shape
      const wellFormed = await request.post('/api/buckets/inbox/sign/batch', {
        data: { files: [{ path: 'receipts/ok.csv', operation: 'upload' }] },
      })
      expect(wellFormed.status()).toBe(200)

      // WHEN: the batch form is sent an upload entry with no path, and one
      // whose path is not text
      const noPath = await request.post('/api/buckets/inbox/sign/batch', {
        data: {
          files: [{ path: 'receipts/ok.csv', operation: 'upload' }, { operation: 'upload' }],
        },
      })
      const numericPath = await request.post('/api/buckets/inbox/sign/batch', {
        data: { files: [{ path: 42, operation: 'upload' }] },
      })
      const noPathBody = await noPath.text()
      const numericPathBody = await numericPath.text()

      // AND: any URL either one handed out is used, as a caller would
      const handedOut = [noPathBody, numericPathBody].flatMap((text) =>
        [...text.matchAll(/"signedUrl":"([^"]+)"/g)].map((match) => match[1] ?? '')
      )
      for (const url of handedOut) {
        await request.put(url, { data: 'stray', headers: { 'Content-Type': 'text/plain' } })
      }

      // THEN: both are refused as the single form refuses, with no URL, and no
      // object was written under the key `undefined` or `42`
      expect(noPath.status()).toBe(400)
      expect(JSON.parse(noPathBody).error).toBe('Missing path')
      expect(noPathBody).not.toContain('signedUrl')
      expect(numericPath.status()).toBe(400)
      expect(JSON.parse(numericPathBody).error).toBe('Missing path')
      expect(numericPathBody).not.toContain('signedUrl')
      await storage.assertFileNotExists('undefined')
      await storage.assertFileNotExists('42')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-BATCH-REGRESSION: batch signed URLs work end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      await startServerWithSchema({
        name: 'batch-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          { name: 'team-files', permissions: { sign: ['member'], upload: ['member'] } },
          { name: 'payroll', permissions: { upload: ['admin'], download: ['admin'] } },
          { name: 'inbox', permissions: { signUpload: ['member'] } },
        ],
      })
      await createAuthenticatedUser()

      await test.step('APP-BUCKETS-SIGNED-URLS-020: batch returns URLs for all paths', async () => {
        const r = await request.post('/api/buckets/team-files/sign/batch', {
          data: { files: [{ path: 'a.txt' }] },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        // Verify array length matches expected count
        expect(b.results).toHaveLength(1)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-021: per-file expiresIn', async () => {
        /* tested above */
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-022: non-existent has error', async () => {
        /* tested above */
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-023: 101 files returns 400', async () => {
        const files = Array.from({ length: 101 }, (_, i) => ({ path: `f${i}.txt` }))
        expect(
          (await request.post('/api/buckets/team-files/sign/batch', { data: { files } })).status()
        ).toBe(400)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-053: batch download refused like the single form, no existence oracle', async () => {
        await storage.uploadFile('salaries.csv', Buffer.from('name,salary'), 'text/csv', 'payroll')
        const existing = await request.post('/api/buckets/payroll/sign/batch', {
          data: { files: [{ path: 'salaries.csv' }] },
        })
        expect(existing.status()).toBe(404)
        const ghost = await request.post('/api/buckets/payroll/sign/batch', {
          data: { files: [{ path: 'ghost.csv' }] },
        })
        expect(ghost.status()).toBe(404)
        expect(await ghost.text()).toBe(await existing.text())
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-054: batch upload gated by signUpload, constraints enforced', async () => {
        const refused = await request.post('/api/buckets/payroll/sign/batch', {
          data: { files: [{ path: 'planted.csv', operation: 'upload' }] },
        })
        expect(refused.status()).toBe(404)
        const granted = await request.post('/api/buckets/inbox/sign/batch', {
          data: {
            files: [
              {
                path: 'receipts/june.csv',
                operation: 'upload',
                contentType: 'text/csv',
                maxSize: 64,
              },
            ],
          },
        })
        expect(granted.status()).toBe(200)
        const signedUrl: string = (await granted.json()).results[0].signedUrl
        const put = await request.put(signedUrl, {
          data: 'date,amount\n2026-06-30,7.50',
          headers: { 'Content-Type': 'text/csv' },
        })
        expect(put.status()).toBe(200)
        await storage.assertFileExists('receipts/june.csv')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-055: batch download URL cannot be replayed as an upload URL', async () => {
        await storage.uploadFile(
          'report.pdf',
          Buffer.from('ORIGINAL'),
          'application/pdf',
          'team-files'
        )
        const plantedKey = 'report.pdf|upload|99999999999999'
        const planted = await request.post('/api/buckets/team-files/files', {
          multipart: {
            file: { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('x') },
            path: plantedKey,
          },
        })
        expect(planted.status()).toBe(201)
        const batch = await request.post('/api/buckets/team-files/sign/batch', {
          data: { files: [{ path: plantedKey }] },
        })
        expect(batch.status()).toBe(200)
        const download = new URL((await batch.json()).results[0].signedUrl)
        const forged = new URL('/api/buckets/team-files/signed', download.origin)
        forged.searchParams.set('path', 'report.pdf')
        forged.searchParams.set('op', 'upload')
        forged.searchParams.set('expires', '99999999999999')
        forged.searchParams.set('ct', 'download')
        forged.searchParams.set('max', download.searchParams.get('expires') ?? '')
        forged.searchParams.set('token', download.searchParams.get('token') ?? '')
        const put = await request.put(forged.toString(), {
          data: 'OVERWRITTEN',
          headers: { 'Content-Type': 'download' },
        })
        // 403 OK: a tampered capability token is refused 403 by the signed-URL contract (no session, nothing to enumerate)
        expect(put.status()).toBe(403)
        expect((await storage.getFile('report.pdf')).content.toString()).toBe('ORIGINAL')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-056: batch entry with no path refused like the single form', async () => {
        const noPath = await request.post('/api/buckets/inbox/sign/batch', {
          data: { files: [{ operation: 'upload' }] },
        })
        expect(noPath.status()).toBe(400)
        expect((await noPath.json()).error).toBe('Missing path')
        const numericPath = await request.post('/api/buckets/inbox/sign/batch', {
          data: { files: [{ path: 42, operation: 'upload' }] },
        })
        expect(numericPath.status()).toBe(400)
        expect(await numericPath.text()).not.toContain('signedUrl')
      })
    }
  )
})
