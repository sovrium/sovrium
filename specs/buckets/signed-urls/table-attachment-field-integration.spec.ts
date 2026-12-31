/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { detectImageFormat, makeTestPng, readPngDimensions } from '@/specs/fixtures/image'
import type { ServerFixtures } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for table attachment field integration
 *
 * These specs exercise the records READ path enricher
 * (`src/application/use-cases/tables/attachment-url-enricher.ts`), which
 * decorates attachment column values with a download URL.
 *
 * ── Why the bucket segment is asserted as a STRING ────────────────────────
 * The verifier (`presentation/api/buckets/signed-urls.ts`) reads the bucket name back out of the
 * URL under test, so a round-trip alone does not say which bucket the URL names. So every
 * bucket-binding assertion below checks the URL STRING — both the positive
 * (`toContain('/api/buckets/documents/')`) and the negative
 * (`not.toContain('/api/buckets/system/')`). The round-trip is kept only as a secondary check that
 * the token was RECOMPUTED for the new bucket rather than the path being rewritten underneath a
 * stale token.
 */

/** Fixed file bytes reused across the specs; non-empty so round-trips are meaningful. */
const PDF_BYTES = Buffer.from('%PDF-1.4 quarterly report body')

test.describe('US-BUCKETS-SIGNED-URLS-006: table attachment field integration', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-030: attachment fields include signedUrl for private files',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A single-attachment column bound to a declared private bucket
      await startServerWithSchema({
        name: 'attach-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'documents' }],
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [{ id: 1, name: 'file', type: 'single-attachment', bucket: 'documents' }],
          },
        ],
      })
      await createAuthenticatedUser()

      const uploadResp = await request.post('/api/buckets/documents/files', {
        multipart: {
          file: { name: 'private.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES },
        },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/docs/records', { data: { file: key } })

      // WHEN: Fetching the record
      const resp = await request.get('/api/tables/docs/records')
      const body = await resp.json()

      // THEN: The attachment carries a signed URL
      const attachment = body.records[0].fields.file
      expect(attachment.signedUrl).toBeDefined()
      expect(attachment.signedUrl).toContain('token=')

      // AND: It resolves to the real stored bytes
      const fetched = await (await fetch(attachment.signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched)).toHaveLength(PDF_BYTES.length)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-031: signedUrlExpiresAt reflects the expiry timestamp',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A single-attachment record in a declared private bucket
      await startServerWithSchema({
        name: 'attach-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'documents' }],
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [{ id: 1, name: 'file', type: 'single-attachment', bucket: 'documents' }],
          },
        ],
      })
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/documents/files', {
        multipart: { file: { name: 'doc.txt', mimeType: 'text/plain', buffer: PDF_BYTES } },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/docs/records', { data: { file: key } })

      // WHEN: Fetching the record with the attachment field
      const resp = await request.get('/api/tables/docs/records')
      const body = await resp.json()

      // THEN: signedUrlExpiresAt is a future ISO timestamp
      const expiresAt = new Date(body.records[0].fields.file.signedUrlExpiresAt).getTime()
      expect(expiresAt).toBeGreaterThan(Date.now())
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-032: public files include direct URL (no signed URL)',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: The operator-level public toggle (STORAGE_DEFAULT_ACCESS) is on
      await startServerWithSchema(
        {
          name: 'attach-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'documents' }],
          tables: [
            {
              id: 1,
              name: 'docs',
              fields: [{ id: 1, name: 'file', type: 'single-attachment', bucket: 'documents' }],
            },
          ],
        },
        { env: { STORAGE_DEFAULT_ACCESS: 'public' } }
      )
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/documents/files', {
        multipart: { file: { name: 'public.txt', mimeType: 'text/plain', buffer: PDF_BYTES } },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/docs/records', { data: { file: key } })

      // WHEN: Fetching records with the global public toggle set
      const resp = await request.get('/api/tables/docs/records')
      const body = await resp.json()

      // THEN: A direct URL is emitted, with no token and no signed-URL pair.
      // The global env toggle still wins regardless of the bucket declaration.
      const attachment = body.records[0].fields.file
      expect(attachment.url).toBeDefined()
      expect(attachment.url).not.toContain('token=')
      expect(attachment.signedUrl).toBeUndefined()
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-033: auto-generated signed URLs default to 1-hour expiry',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A single-attachment record whose signed URL expiry is auto-generated
      await startServerWithSchema({
        name: 'attach-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'documents' }],
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [{ id: 1, name: 'file', type: 'single-attachment', bucket: 'documents' }],
          },
        ],
      })
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/documents/files', {
        multipart: { file: { name: 'doc.txt', mimeType: 'text/plain', buffer: PDF_BYTES } },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/docs/records', { data: { file: key } })

      // WHEN: Fetching the record with the attachment
      const resp = await request.get('/api/tables/docs/records')
      const body = await resp.json()

      // THEN: The signed URL expires approximately 1 hour from now
      const expiresAt = new Date(body.records[0].fields.file.signedUrlExpiresAt).getTime()
      expect(expiresAt).toBeGreaterThan(Date.now() + 3500 * 1000)
      expect(expiresAt).toBeLessThan(Date.now() + 3700 * 1000)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-034: transform params appended to a signed URL survive signature validation',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: An image attachment bound to a declared bucket
      await startServerWithSchema({
        name: 'attach-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'documents' }],
        tables: [
          {
            id: 1,
            name: 'photos',
            fields: [{ id: 1, name: 'image', type: 'single-attachment', bucket: 'documents' }],
          },
        ],
      })
      await createAuthenticatedUser()
      // A REAL 400x100 PNG. The assertion below needs an image the pipeline can resize.
      const uploadResp = await request.post('/api/buckets/documents/files', {
        multipart: {
          file: { name: 'photo.png', mimeType: 'image/png', buffer: makeTestPng(400, 100) },
        },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/photos/records', { data: { image: key } })
      const resp = await request.get('/api/tables/photos/records')
      const body = await resp.json()
      const { signedUrl } = body.records[0].fields.image

      // WHEN: Appending transform params to the already-signed URL
      const imgResp = await request.get(`${signedUrl}&width=200&format=png`)

      // THEN: The signature still validates and a real image comes back.
      //
      // That is the claim this AC makes and the risk it guards: the token is
      // computed over `bucket + path + operation + expires`, NOT over the whole
      // query string, so appending parameters must not invalidate it. A token
      // covering the full query would answer 403 here.
      //
      // The bytes are read too, because `status === 200` alone also holds for
      // an error body or a 403 page — `detectImageFormat` is what proves an
      // image came back.
      expect(imgResp.status()).toBe(200)
      const served = new Uint8Array(await imgResp.body())
      expect(detectImageFormat(served)).toBe('png')

      // The stored 400x100 — NOT the requested 200x50.
      //
      // The signed-download path parses no transform params, so `width` / `format` on a signed URL
      // are INERT; the unsigned route applies them.
      expect(readPngDimensions(served)).toEqual({ width: 400, height: 100 })
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-047: signedUrl is bound to the bucket declared on the column',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A single-attachment column declaring bucket 'documents', while a
      // DIFFERENT bucket ('scratch') is also declared — so a correct result can
      // only come from reading the column's own binding, not from picking a
      // bucket out of the app-level list.
      await startServerWithSchema({
        name: 'attach-bucket-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'scratch' }, { name: 'documents' }],
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment', bucket: 'documents' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/documents/files', {
        multipart: {
          file: { name: 'q1-report.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES },
        },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/docs/records', { data: { title: 'Q1', file: key } })

      // WHEN: Reading the record back
      const resp = await request.get('/api/tables/docs/records')
      const body = await resp.json()
      const { signedUrl } = body.records[0].fields.file

      // THEN: The URL names the DECLARED bucket, and never the implicit default.
      // Asserted on the string, which is what names the bucket.
      expect(signedUrl).toContain('/api/buckets/documents/')
      expect(signedUrl).not.toContain('/api/buckets/system/')
      expect(signedUrl).not.toContain('/api/buckets/scratch/')

      // AND: The token was recomputed for that bucket — the URL still serves bytes
      const fetched = await (await fetch(signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched)).toHaveLength(PDF_BYTES.length)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-048: every element of a multiple-attachments value is enriched',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A multiple-attachments column bound to a declared bucket, holding
      // three files — the ARRAY shape
      await startServerWithSchema({
        name: 'attach-multi-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'documents' }],
        tables: [
          {
            id: 1,
            name: 'dossiers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'papers',
                type: 'multiple-attachments',
                bucket: 'documents',
                maxFiles: 5,
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const keys: string[] = []
      for (const filename of ['deed.pdf', 'permit.pdf', 'survey.pdf']) {
        const uploadResp = await request.post('/api/buckets/documents/files', {
          multipart: {
            file: { name: filename, mimeType: 'application/pdf', buffer: PDF_BYTES },
          },
        })
        const { key } = await uploadResp.json()
        keys.push(key)
      }
      await request.post('/api/tables/dossiers/records', {
        data: { name: 'Lot 42', papers: keys },
      })

      // WHEN: Reading the record back
      const resp = await request.get('/api/tables/dossiers/records')
      const body = await resp.json()
      const papers = body.records[0].fields.papers

      // THEN: Each of the three entries is enriched and bound to the declared bucket
      expect(papers).toHaveLength(3)
      for (const paper of papers) {
        expect(paper.signedUrl).toBeDefined()
        expect(paper.signedUrl).toContain('/api/buckets/documents/')
        expect(paper.signedUrl).not.toContain('/api/buckets/system/')
      }

      // AND: The three URLs are distinct — one per stored key, not one repeated
      expect(new Set(papers.map((p: { signedUrl: string }) => p.signedUrl)).size).toBe(3)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-049: a column with no declared bucket falls back to the system bucket',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A single-attachment column that declares NO bucket, in an app that
      // DOES declare a bucket. The record read path's fallback is the built-in
      // 'system' bucket, where a form that submits to the column files it too,
      // and never the first declared bucket, made for something else.
      await startServerWithSchema({
        name: 'attach-fallback-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'documents' }],
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
          },
        ],
      })
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: { file: { name: 'memo.txt', mimeType: 'text/plain', buffer: PDF_BYTES } },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/notes/records', { data: { file: key } })

      // WHEN: Reading the record back
      const resp = await request.get('/api/tables/notes/records')
      const body = await resp.json()
      const { signedUrl } = body.records[0].fields.file

      // THEN: The URL falls back to 'system', NOT to the declared 'documents'
      expect(signedUrl).toContain('/api/buckets/system/')
      expect(signedUrl).not.toContain('/api/buckets/documents/')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-050: a public bucket yields a direct url, not a signed capability',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A column bound to a bucket declared `public: true`, with the global
      // STORAGE_DEFAULT_ACCESS toggle left at its private default — so signed-vs-
      // direct can only be decided by reading `bucket.public`
      await startServerWithSchema({
        name: 'attach-public-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'gallery', public: true, permissions: { upload: 'authenticated' } }],
        tables: [
          {
            id: 1,
            name: 'albums',
            fields: [{ id: 1, name: 'cover', type: 'single-attachment', bucket: 'gallery' }],
          },
        ],
      })
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/gallery/files', {
        multipart: { file: { name: 'cover.jpg', mimeType: 'image/jpeg', buffer: PDF_BYTES } },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/albums/records', { data: { cover: key } })

      // WHEN: Reading the record back
      const resp = await request.get('/api/tables/albums/records')
      const body = await resp.json()
      const cover = body.records[0].fields.cover

      // THEN: A plain URL on the declared bucket — no token, and crucially no
      // signed capability minted for a bucket that needs none
      expect(cover.url).toBeDefined()
      expect(cover.url).toContain('/api/buckets/gallery/files/')
      expect(cover.url).not.toContain('token=')
      expect(cover.signedUrl).toBeUndefined()
      expect(cover.signedUrlExpiresAt).toBeUndefined()
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-051: inline-uploaded attachment JSONB values still enrich to default',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: An `attachment` JSONB column — the shape written by the inline
      // `{ name, content }` record-create path (`uploadInlineAttachmentContent`).
      // This spec covers that write path.
      await startServerWithSchema({
        name: 'attach-inline-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ id: 1, name: 'docs', fields: [{ id: 1, name: 'file', type: 'attachment' }] }],
      })
      await createAuthenticatedUser()

      // WHEN: Creating a record with an inline base64 payload and reading it back
      await request.post('/api/tables/docs/records', {
        data: { fields: { file: { name: 'inline.pdf', content: 'aW5saW5lIGJ5dGVz' } } },
      })
      const resp = await request.get('/api/tables/docs/records')
      const body = await resp.json()
      const attachment = body.records[0].fields.file

      // THEN: The stored JSONB retains its metadata and is enriched against the
      // built-in system bucket (this column type carries no `bucket` binding)
      expect(attachment.key).toBeDefined()
      expect(attachment.name).toBe('inline.pdf')
      expect(attachment.signedUrl).toContain('/api/buckets/system/')

      // AND: The signed URL serves the inline bytes that were uploaded
      const fetched = await (await fetch(attachment.signedUrl)).arrayBuffer()
      expect(Buffer.from(fetched).toString()).toBe('inline bytes')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-052: format=display renders a file name, never [object Object]',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A single-attachment column carrying `allowedFileTypes` / `maxFileSize`
      // — the two props that switch on the display formatter for attachment
      // columns. That formatter stringifies the stored value with `String(value)`,
      // which is harmless while the value is a bare key but degrades to
      // '[object Object]' the moment the read path enriches it into an object.
      // This spec is the guard on that collateral: enrichment must not break
      // display mode.
      await startServerWithSchema({
        name: 'attach-display-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'documents' }],
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [
              {
                id: 1,
                name: 'file',
                type: 'single-attachment',
                bucket: 'documents',
                allowedFileTypes: ['application/pdf'],
                maxFileSize: 10_485_760,
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      const uploadResp = await request.post('/api/buckets/documents/files', {
        multipart: {
          file: { name: 'q1-report.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES },
        },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/docs/records', { data: { file: key } })

      // WHEN: Reading the record in display mode
      const resp = await request.get('/api/tables/docs/records?format=display')
      const body = await resp.json()
      const field = body.records[0].fields.file

      // THEN: The display value is the human-readable file name, not a stringified object
      expect(field.displayValue).not.toBe('[object Object]')
      expect(field.displayValue).toContain('q1-report.pdf')

      // AND: The field metadata the display mode adds is still present
      expect(field.allowedFileTypes).toEqual(['application/pdf'])
      expect(field.maxFileSizeDisplay).toBe('10 MB')
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-065: behind a declared proxy, every record response signs attachments on the forwarded https address',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: An instance behind one declared TLS-terminating proxy, with no
      // BASE_URL, holding a private attachment column. Spawned: the hop count
      // is operator environment.
      await startServerWithSchema(
        {
          name: 'attach-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'documents' }],
          tables: [
            {
              id: 1,
              name: 'contracts',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'file', type: 'single-attachment', bucket: 'documents' },
              ],
            },
          ],
        },
        { mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '1' } }
      )
      await createAuthenticatedUser()
      const uploaded = await request.post('/api/buckets/documents/files', {
        multipart: {
          file: { name: 'lease-2027.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES },
        },
      })
      const { key } = await uploaded.json()

      // The headers the proxy adds to every request a browser makes over https
      const viaProxy = {
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'contracts.acme-studio.example',
      }
      const PUBLIC_ORIGIN = /^https:\/\/contracts\.acme-studio\.example\/api\/buckets\/documents\//

      // WHEN: The record is created, read, listed and updated through the proxy
      const created = await request.post('/api/tables/contracts/records', {
        headers: viaProxy,
        data: { title: 'Lease 2027', file: key },
      })
      expect(created.status()).toBe(201)
      const createdBody = await created.json()
      const read = await request.get(`/api/tables/contracts/records/${createdBody.id}`, {
        headers: viaProxy,
      })
      const listed = await request.get('/api/tables/contracts/records', { headers: viaProxy })
      const updated = await request.patch(`/api/tables/contracts/records/${createdBody.id}`, {
        headers: viaProxy,
        data: { fields: { title: 'Lease 2027, signed' } },
      })
      expect(read.status()).toBe(200)
      expect(listed.status()).toBe(200)
      expect(updated.status()).toBe(200)

      // THEN: Each response signs the attachment on the address the browser used
      expect(createdBody.fields.file.signedUrl).toMatch(PUBLIC_ORIGIN)
      expect((await read.json()).fields.file.signedUrl).toMatch(PUBLIC_ORIGIN)
      expect((await listed.json()).records[0].fields.file.signedUrl).toMatch(PUBLIC_ORIGIN)
      expect((await updated.json()).fields.file.signedUrl).toMatch(PUBLIC_ORIGIN)
    }
  )

  test(
    'APP-BUCKETS-SIGNED-URLS-066: a file a form stored as a link alone is signed on read from the key its link names, in the column bucket only',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A private bucket of contracts filled through a form, holding two
      // values an earlier release wrote with a link and no key: one naming the
      // column's own bucket, one naming another bucket
      await startServerWithSchema({
        name: 'attach-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'documents' }, { name: 'payroll' }],
        tables: [
          {
            id: 1,
            name: 'contracts',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment', bucket: 'documents' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'add-contract',
            title: 'Add a contract',
            submitTo: { table: 'contracts' },
            fields: [
              { kind: 'table-field', column: 'title' },
              { kind: 'table-field', column: 'file' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      const storeFile = async (bucket: string, name: string): Promise<string> => {
        const resp = await request.post(`/api/buckets/${bucket}/files`, {
          multipart: { file: { name, mimeType: 'application/pdf', buffer: PDF_BYTES } },
        })
        return (await resp.json()).key as string
      }
      const leaseKey = await storeFile('documents', 'lease-2026.pdf')
      const payslipKey = await storeFile('payroll', 'payslip-october.pdf')
      const linkOnly = (bucket: string, key: string, name: string) =>
        JSON.stringify({
          url: `/api/buckets/${bucket}/files/${key}`,
          name,
          size: PDF_BYTES.length,
          mimeType: 'application/pdf',
        })
      await request.post('/api/tables/contracts/records', { data: { title: 'Lease 2026' } })
      await request.post('/api/tables/contracts/records', { data: { title: 'Misfiled' } })
      await executeQuery('UPDATE contracts SET file = $1 WHERE title = $2', [
        linkOnly('documents', leaseKey, 'lease-2026.pdf'),
        'Lease 2026',
      ])
      await executeQuery('UPDATE contracts SET file = $1 WHERE title = $2', [
        linkOnly('payroll', payslipKey, 'payslip-october.pdf'),
        'Misfiled',
      ])

      // WHEN: The records are read
      const resp = await request.get('/api/tables/contracts/records')
      expect(resp.status()).toBe(200)
      type ReadFile = {
        readonly key?: string
        readonly name?: string
        readonly signedUrl?: string
        readonly signedUrlExpiresAt?: string
      }
      const records = (await resp.json()).records as ReadonlyArray<{
        readonly fields: { readonly title: string; readonly file: ReadFile }
      }>
      const byTitle = new Map(records.map((record) => [record.fields.title, record.fields.file]))

      // THEN: The value naming the column's bucket carries its key and a signed
      // link on that bucket, which opens the file
      const lease = byTitle.get('Lease 2026')!
      expect(lease.key).toBe(leaseKey)
      expect(lease.name).toBe('lease-2026.pdf')
      expect(lease.signedUrl).toContain('/api/buckets/documents/signed')
      expect(lease.signedUrlExpiresAt).toEqual(expect.any(String))
      const opened = await fetch(lease.signedUrl!)
      expect(opened.status).toBe(200)
      expect(Buffer.from(await opened.arrayBuffer())).toEqual(PDF_BYTES)

      // AND: The value naming another bucket is never signed: a stored link
      // does not reach outside the bucket its column declares
      const misfiled = byTitle.get('Misfiled')!
      expect(misfiled.name).toBe('payslip-october.pdf')
      expect(misfiled.signedUrl).toBeUndefined()
      expect(JSON.stringify(misfiled)).not.toContain('token=')
    }
  )

  // A form of an earlier version filed the files of a column naming no bucket in
  // the first bucket the app declares. The built-in bucket does not hold such a file, so the record
  // keeps the link it was stored with.
  test(
    'APP-BUCKETS-SIGNED-URLS-068: a file stored with its key and a link to another bucket than its column keeps that link, which opens it under the rules of that bucket, and is given no signed link that opens nothing',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a repair shop whose table names no bucket, and a repair whose
      // invoice an earlier version filed in the first declared bucket, key and link
      await startServerWithSchema(unnamedBucketApp)
      await createAuthenticatedUser()

      // WHEN: the record is read
      // THEN: it gives the stored link, which opens the file, and no signed link
      await expectStoredLinkKept({ request, executeQuery })
    }
  )

  // A form files such a file in the built-in bucket, where the record looks for it, and never in
  // the first bucket the app declares.
  test(
    'APP-BUCKETS-SIGNED-URLS-069: a file sent through a form for a field that names no bucket opens from the link of its record, in an app that declares a bucket for something else',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signIn }) => {
      // GIVEN: a shop whose only bucket is for its website, and a repair form
      // WHEN: a person sends a repair with its invoice and papers
      // THEN: the links of her record open them, and a person who may not see it gets 404
      await expectUnnamedBucketFileReadable({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        signIn,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SIGNED-URLS-ATTACH-REGRESSION: attachment field integration end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signIn, executeQuery }) => {
      // GIVEN: One app carrying every attachment shape at once — a bucket-bound
      // single attachment, a bucket-bound multi attachment, an unbound column
      // (default fallback), a public-bucket column, and the inline JSONB alias
      await startServerWithSchema({
        name: 'attach-regression-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          { name: 'documents' },
          { name: 'gallery', public: true, permissions: { upload: 'authenticated' } },
        ],
        tables: [
          {
            id: 1,
            name: 'dossiers',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment', bucket: 'documents' },
              { id: 3, name: 'papers', type: 'multiple-attachments', bucket: 'documents' },
              { id: 4, name: 'scan', type: 'single-attachment' },
              { id: 5, name: 'cover', type: 'single-attachment', bucket: 'gallery' },
              { id: 6, name: 'inline', type: 'attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const upload = async (
        bucket: string,
        name: string,
        mimeType: string,
        buffer: Buffer = PDF_BYTES
      ): Promise<string> => {
        const resp = await request.post(`/api/buckets/${bucket}/files`, {
          multipart: { file: { name, mimeType, buffer } },
        })
        const { key } = await resp.json()
        return key as string
      }

      const fileKey = await upload('documents', 'q1-report.pdf', 'application/pdf')
      const paperA = await upload('documents', 'deed.pdf', 'application/pdf')
      const paperB = await upload('documents', 'permit.pdf', 'application/pdf')
      const scanKey = await upload('system', 'memo.txt', 'text/plain')
      // A REAL 400x100 PNG, because step 034 below transforms it.
      const coverKey = await upload('gallery', 'cover.png', 'image/png', makeTestPng(400, 100))

      await request.post('/api/tables/dossiers/records', {
        data: {
          title: 'Lot 42',
          file: fileKey,
          papers: [paperA, paperB],
          scan: scanKey,
          cover: coverKey,
          inline: { name: 'inline.pdf', content: 'aW5saW5lIGJ5dGVz' },
        },
      })

      const readFields = async () => {
        const resp = await request.get('/api/tables/dossiers/records')
        const body = await resp.json()
        return body.records[0].fields
      }

      await test.step('APP-BUCKETS-SIGNED-URLS-030: private attachment has a signedUrl', async () => {
        const fields = await readFields()
        expect(fields.file.signedUrl).toBeDefined()
        expect(fields.file.signedUrl).toContain('token=')
        const fetched = await (await fetch(fields.file.signedUrl)).arrayBuffer()
        expect(Buffer.from(fetched)).toHaveLength(PDF_BYTES.length)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-031: signedUrlExpiresAt is a future ISO timestamp', async () => {
        const fields = await readFields()
        const expiresAt = new Date(fields.file.signedUrlExpiresAt).getTime()
        expect(expiresAt).toBeGreaterThan(Date.now())
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-032: the global public toggle emits a token-free url', async () => {
        // Covered in isolation by the @spec test — STORAGE_DEFAULT_ACCESS is a
        // process-level env var and cannot be toggled inside a booted server.
        // The bucket-level equivalent is asserted in step 050 below.
        const fields = await readFields()
        expect(fields.cover.url).not.toContain('token=')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-033: signed URLs default to a 1-hour expiry', async () => {
        const fields = await readFields()
        const expiresAt = new Date(fields.file.signedUrlExpiresAt).getTime()
        expect(expiresAt).toBeGreaterThan(Date.now() + 3500 * 1000)
        expect(expiresAt).toBeLessThan(Date.now() + 3700 * 1000)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-034: transform params ride on the attachment url', async () => {
        const fields = await readFields()
        // `cover` sits in a PUBLIC bucket, so its enriched value is a plain
        // `url` carrying NO query string — the separator here is `?`, not the
        // `&` the @spec twin uses on a signed URL (already `?path=…&token=…`).
        // With `&` the transform params fuse onto the storage key and 404.
        //
        // A public url routes through the UNSIGNED download handler, which
        // does apply transforms — so unlike the @spec twin this step can, and
        // does, assert that the resize actually happened.
        const imgResp = await request.get(`${fields.cover.url}?width=200&format=png`)
        expect(imgResp.status()).toBe(200)
        expect(readPngDimensions(new Uint8Array(await imgResp.body()))).toEqual({
          width: 200,
          height: 50,
        })
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-047: signedUrl names the declared bucket', async () => {
        const fields = await readFields()
        expect(fields.file.signedUrl).toContain('/api/buckets/documents/')
        expect(fields.file.signedUrl).not.toContain('/api/buckets/system/')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-048: every multiple-attachments entry is enriched', async () => {
        const fields = await readFields()
        expect(fields.papers).toHaveLength(2)
        for (const paper of fields.papers) {
          expect(paper.signedUrl).toContain('/api/buckets/documents/')
        }
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-049: an unbound column falls back to system', async () => {
        const fields = await readFields()
        expect(fields.scan.signedUrl).toContain('/api/buckets/system/')
        expect(fields.scan.signedUrl).not.toContain('/api/buckets/documents/')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-050: a public bucket yields a direct url', async () => {
        const fields = await readFields()
        expect(fields.cover.url).toContain('/api/buckets/gallery/files/')
        expect(fields.cover.signedUrl).toBeUndefined()
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-051: inline JSONB attachments still enrich', async () => {
        const fields = await readFields()
        expect(fields.inline.key).toBeDefined()
        expect(fields.inline.signedUrl).toContain('/api/buckets/system/')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-052: display mode renders a file name', async () => {
        const resp = await request.get('/api/tables/dossiers/records?format=display')
        const body = await resp.json()
        // `file` carries no display-formatter props in this app, so assert on the
        // shape the formatter DOES touch: no field may stringify to an object.
        for (const value of Object.values(body.records[0].fields)) {
          // `deleted_at` is not extracted as a root system field, so it rides
          // in `fields` as `null` on every non-deleted record — read through it.
          const displayValue = (value as { displayValue?: unknown } | null)?.displayValue
          if (typeof displayValue === 'string') expect(displayValue).not.toBe('[object Object]')
        }
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-065: behind a declared proxy, every record response signs attachments on the forwarded https address', async () => {
        // Reboot spawned behind one declared proxy: the hop count is operator environment
        await startServerWithSchema(
          {
            name: 'attach-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [{ name: 'documents' }],
            tables: [
              {
                id: 1,
                name: 'contracts',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'file', type: 'single-attachment', bucket: 'documents' },
                ],
              },
            ],
          },
          { mode: 'spawn', freshDatabase: true, env: { TRUSTED_PROXY_HOPS: '1' } }
        )
        await createAuthenticatedUser()
        const key = await upload('documents', 'lease-2027.pdf', 'application/pdf')
        const viaProxy = {
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'contracts.acme-studio.example',
        }
        const PUBLIC_ORIGIN =
          /^https:\/\/contracts\.acme-studio\.example\/api\/buckets\/documents\//
        const created = await request.post('/api/tables/contracts/records', {
          headers: viaProxy,
          data: { title: 'Lease 2027', file: key },
        })
        expect(created.status()).toBe(201)
        const createdBody = await created.json()
        const read = await request.get(`/api/tables/contracts/records/${createdBody.id}`, {
          headers: viaProxy,
        })
        const listed = await request.get('/api/tables/contracts/records', { headers: viaProxy })
        const updated = await request.patch(`/api/tables/contracts/records/${createdBody.id}`, {
          headers: viaProxy,
          data: { fields: { title: 'Lease 2027, signed' } },
        })
        expect(createdBody.fields.file.signedUrl).toMatch(PUBLIC_ORIGIN)
        expect((await read.json()).fields.file.signedUrl).toMatch(PUBLIC_ORIGIN)
        expect((await listed.json()).records[0].fields.file.signedUrl).toMatch(PUBLIC_ORIGIN)
        expect((await updated.json()).fields.file.signedUrl).toMatch(PUBLIC_ORIGIN)
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-066: a file a form stored as a link alone is signed on read from the key its link names, in the column bucket only', async () => {
        // GIVEN: A private bucket of contracts filled through a form, holding two
        // values an earlier release wrote with a link and no key: one naming the
        // column's own bucket, one naming another bucket
        // Reboot: a forms app on a fresh database
        await startServerWithSchema(
          {
            name: 'attach-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [{ name: 'documents' }, { name: 'payroll' }],
            tables: [
              {
                id: 1,
                name: 'contracts',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'file', type: 'single-attachment', bucket: 'documents' },
                ],
              },
            ],
            forms: [
              {
                id: 1,
                name: 'add-contract',
                title: 'Add a contract',
                submitTo: { table: 'contracts' },
                fields: [
                  { kind: 'table-field', column: 'title' },
                  { kind: 'table-field', column: 'file' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedUser()
        const storeFile = async (bucket: string, name: string): Promise<string> => {
          const resp = await request.post(`/api/buckets/${bucket}/files`, {
            multipart: { file: { name, mimeType: 'application/pdf', buffer: PDF_BYTES } },
          })
          return (await resp.json()).key as string
        }
        const leaseKey = await storeFile('documents', 'lease-2026.pdf')
        const payslipKey = await storeFile('payroll', 'payslip-october.pdf')
        const linkOnly = (bucket: string, key: string, name: string) =>
          JSON.stringify({
            url: `/api/buckets/${bucket}/files/${key}`,
            name,
            size: PDF_BYTES.length,
            mimeType: 'application/pdf',
          })
        await request.post('/api/tables/contracts/records', { data: { title: 'Lease 2026' } })
        await request.post('/api/tables/contracts/records', { data: { title: 'Misfiled' } })
        await executeQuery('UPDATE contracts SET file = $1 WHERE title = $2', [
          linkOnly('documents', leaseKey, 'lease-2026.pdf'),
          'Lease 2026',
        ])
        await executeQuery('UPDATE contracts SET file = $1 WHERE title = $2', [
          linkOnly('payroll', payslipKey, 'payslip-october.pdf'),
          'Misfiled',
        ])

        // WHEN: The records are read
        const resp = await request.get('/api/tables/contracts/records')
        expect(resp.status()).toBe(200)
        type ReadFile = {
          readonly key?: string
          readonly name?: string
          readonly signedUrl?: string
          readonly signedUrlExpiresAt?: string
        }
        const records = (await resp.json()).records as ReadonlyArray<{
          readonly fields: { readonly title: string; readonly file: ReadFile }
        }>
        const byTitle = new Map(records.map((record) => [record.fields.title, record.fields.file]))

        // THEN: The value naming the column's bucket carries its key and a signed
        // link on that bucket, which opens the file
        const lease = byTitle.get('Lease 2026')!
        expect(lease.key).toBe(leaseKey)
        expect(lease.name).toBe('lease-2026.pdf')
        expect(lease.signedUrl).toContain('/api/buckets/documents/signed')
        expect(lease.signedUrlExpiresAt).toEqual(expect.any(String))
        const opened = await fetch(lease.signedUrl!)
        expect(opened.status).toBe(200)
        expect(Buffer.from(await opened.arrayBuffer())).toEqual(PDF_BYTES)

        // AND: The value naming another bucket is never signed: a stored link
        // does not reach outside the bucket its column declares
        const misfiled = byTitle.get('Misfiled')!
        expect(misfiled.name).toBe('payslip-october.pdf')
        expect(misfiled.signedUrl).toBeUndefined()
        expect(JSON.stringify(misfiled)).not.toContain('token=')
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-068: a file stored with its key and a link to another bucket keeps that link, which opens it, and is given no signed one', async () => {
        await startServerWithSchema(unnamedBucketApp, { freshDatabase: true })
        await createAuthenticatedUser()
        await expectStoredLinkKept({ request, executeQuery })
      })

      await test.step('APP-BUCKETS-SIGNED-URLS-069: a file sent for a table field that names no bucket opens from the link of its record, in an app that declares a bucket for something else', async () => {
        await expectUnnamedBucketFileReadable({
          startServerWithSchema,
          request,
          createAuthenticatedUser,
          signIn,
        })
      })
    }
  )
})

/** A repair shop that declares a bucket, and a table whose attachment names none (-068). */
const unnamedBucketApp = {
  name: 'repair-shop-files',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'website' }],
  tables: [
    {
      id: 1,
      name: 'repairs',
      fields: [
        { id: 1, name: 'object', type: 'single-line-text' as const },
        { id: 2, name: 'invoice', type: 'single-attachment' as const },
      ],
    },
  ],
}

/** The body of APP-BUCKETS-SIGNED-URLS-068, walked by its @spec and the regression. */
const expectStoredLinkKept = async ({
  request,
  executeQuery,
}: Pick<ServerFixtures, 'request' | 'executeQuery'>): Promise<void> => {
  const stored = await request.post('/api/buckets/website/files', {
    multipart: {
      file: { name: 'invoice.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES },
    },
  })
  const { key } = await stored.json()
  const url = `/api/buckets/website/files/${key}`
  await request.post('/api/tables/repairs/records', { data: { object: 'Brass reading lamp' } })
  await executeQuery('UPDATE repairs SET invoice = $1 WHERE object = $2', [
    JSON.stringify({
      key,
      url,
      name: 'invoice.pdf',
      size: PDF_BYTES.length,
      mimeType: 'application/pdf',
    }),
    'Brass reading lamp',
  ])

  // WHEN: the record is read
  const read = await request.get('/api/tables/repairs/records')
  expect(read.status()).toBe(200)
  const { invoice } = (await read.json()).records[0].fields

  // THEN: the link it was stored with is there, and opens the file
  expect(invoice).toMatchObject({ key, url, name: 'invoice.pdf' })
  const opened = await request.get(invoice.url)
  expect(opened.status()).toBe(200)
  expect(Buffer.from(await opened.body())).toEqual(PDF_BYTES)

  // THEN: no signed link is given, since the bucket it would name does not hold the file
  expect(invoice.signedUrl).toBeUndefined()
}

/**
 * A repair shop (APP-BUCKETS-SIGNED-URLS-069): the only bucket it declares takes small images
 * for its website, and the photos and papers of a repair name no bucket. A
 * person reads the repairs she sent, and no one else's.
 */
const repairDeskApp = {
  name: 'repair-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'website', allowedMimeTypes: ['image/png'] }],
  tables: [
    {
      id: 1,
      name: 'repairs',
      fields: [
        { id: 1, name: 'object', type: 'single-line-text' as const },
        { id: 2, name: 'invoice', type: 'single-attachment' as const },
        { id: 3, name: 'papers', type: 'multiple-attachments' as const },
        { id: 4, name: 'sent_by', type: 'created-by' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      rowLevelPermissions: {
        read: {
          when: { field: 'sent_by', operator: 'eq' as const, value: '$currentUser.id' },
        },
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'send-repair',
      title: 'Send an object to repair',
      submitTo: { table: 'repairs' },
      fields: [
        { kind: 'table-field' as const, column: 'object', required: true },
        { kind: 'table-field' as const, column: 'invoice' },
        { kind: 'table-field' as const, column: 'papers' },
      ],
    },
  ],
}

/** The body of APP-BUCKETS-SIGNED-URLS-069, walked by its @spec and the regression. */
const expectUnnamedBucketFileReadable = async ({
  startServerWithSchema,
  request,
  createAuthenticatedUser,
  signIn,
}: Pick<
  ServerFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'signIn'
>): Promise<void> => {
  // GIVEN: the repair shop, Hugo with a repair of his own, and Nadia
  await startServerWithSchema(repairDeskApp, { freshDatabase: true })
  await createAuthenticatedUser({ email: 'hugo.leroy@repairs.example' })
  await createAuthenticatedUser({ email: 'nadia.benali@repairs.example' })

  // WHEN: Nadia sends her lamp with its invoice and two papers through the form
  const invoice = Buffer.from('%PDF-1.4 invoice of the lamp, 12 November')
  const warranty = Buffer.from('%PDF-1.4 warranty of the lamp')
  const submitted = await request.post('/api/forms/send-repair/submissions?surface=embed', {
    multipart: {
      object: 'Brass reading lamp',
      invoice: { name: 'invoice.pdf', mimeType: 'application/pdf', buffer: invoice },
      'papers[0]': { name: 'warranty.pdf', mimeType: 'application/pdf', buffer: warranty },
      'papers[1]': {
        name: 'manual.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 manual of the lamp'),
      },
    },
  })

  // THEN: the form takes them: the rules of a bucket no field names are not theirs
  expect(submitted.status(), await submitted.text()).toBe(201)

  // THEN: the links her record gives open the very files she sent
  const listed = await request.get('/api/tables/repairs/records')
  expect(listed.status()).toBe(200)
  const { records } = await listed.json()
  expect(records).toHaveLength(1)
  const { fields, id } = records[0]
  const opened = await request.get(fields.invoice.signedUrl)
  expect(opened.status(), await opened.text()).toBe(200)
  expect(Buffer.from(await opened.body())).toEqual(invoice)
  expect(fields.papers).toHaveLength(2)
  const paper = await request.get(fields.papers[0].signedUrl)
  expect(paper.status()).toBe(200)
  expect(Buffer.from(await paper.body())).toEqual(warranty)

  // THEN: somebody not signed in, who knows the key, gets 404 on the file itself
  const key = encodeURIComponent(fields.invoice.key)
  const { origin } = new URL(fields.invoice.signedUrl)
  expect((await fetch(`${origin}/api/buckets/system/files/${key}`)).status).toBe(404)

  // THEN: Hugo, who may not see her repair, gets 404 on it, and the bucket of
  // the website does not hold her invoice
  await signIn({ email: 'hugo.leroy@repairs.example', password: 'TestPassword123!' })
  expect((await request.get(`/api/tables/repairs/records/${id}`)).status()).toBe(404)
  expect((await request.get(`/api/buckets/website/files/${key}`)).status()).toBe(404)
}
