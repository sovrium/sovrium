/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { makeTestPdf } from '@/specs/fixtures/documents'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import { makeSolidPng } from '@/specs/fixtures/raster'
import { holdInsertsOn, waitForHeldInserts } from '@/specs/helpers/held-database-writes'

/**
 * E2E Tests for Attachment Field Upload Integration
 *
 * These tests validate the real file upload workflow through attachment fields:
 * uploading files via the API, verifying storage backend integration,
 * enforcing field-level constraints (allowedFileTypes, maxFileSize, maxFiles),
 * and verifying file lifecycle (replace, delete).
 *
 * Complements the database schema tests in single-attachment.spec.ts and
 * multiple-attachments.spec.ts which validate column types and CHECK constraints.
 */

/** A signed lease named `name`, sent inside the write of a record. */
const lease = (name: string) => ({
  name: `${name}.txt`,
  content: Buffer.from(`Signed lease, ${name}`).toString('base64'),
})

/** How many rows `table` holds, on either engine. */
const rowsIn = async (
  executeQuery: (query: string) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>,
  table: string
): Promise<number> => {
  const { rows } = await executeQuery(`SELECT COUNT(*) AS n FROM ${table}`)
  return Number(Object.values(rows[0] ?? {})[0])
}

test.describe('US-TABLES-FIELD-TYPES-ATTACHMENT-ATTACHMENT-UPLOAD-INTEGRATION: Attachment Field Upload Integration', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-001: creating a record with single-attachment via API stores file and returns URL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table with a single-attachment field
      await startServerWithSchema({
        name: 'upload-integration-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload file to storage first
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'report.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('PDF content for integration test'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // WHEN: Creating a record with the uploaded file reference
      const createResp = await request.post('/api/tables/documents/records', {
        data: { title: 'Q1 Report', file: key },
      })

      // THEN: Record is created with file reference
      expect(createResp.status()).toBe(201)
      const record = await createResp.json()
      expect(record.file).toBeTruthy()

      // AND: File is accessible via the stored reference
      const fileResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(fileResp.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-002: creating a record with multiple-attachments via API stores all files',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table with a multiple-attachments field
      await startServerWithSchema({
        name: 'multi-upload-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'gallery',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'photos',
                type: 'multiple-attachments',
                maxFiles: 5,
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload 3 files
      const keys: string[] = []
      for (let i = 0; i < 3; i++) {
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: `photo-${i}.jpg`,
              mimeType: 'image/jpeg',
              buffer: Buffer.from(`JPEG content ${i}`),
            },
          },
        })
        const { key } = await resp.json()
        keys.push(key)
      }

      // WHEN: Creating a record with all file references
      const createResp = await request.post('/api/tables/gallery/records', {
        data: { name: 'Summer Album', photos: keys },
      })

      // THEN: Record is created with all file references
      expect(createResp.status()).toBe(201)
      const record = await createResp.json()
      expect(record.photos).toHaveLength(3)

      // AND: All files are accessible
      for (const key of keys) {
        const fileResp = await request.get(`/api/buckets/system/files/${key}`)
        expect(fileResp.status()).toBe(200)
      }
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-003: attachment field enforces allowedFileTypes at API level',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table with a single-attachment field restricted to PDFs
      await startServerWithSchema({
        name: 'filetype-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contracts',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'document',
                type: 'single-attachment',
                allowedFileTypes: ['application/pdf'],
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload an image file (not PDF)
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'photo.jpg',
            mimeType: 'image/jpeg',
            buffer: Buffer.from('JPEG data'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // WHEN: Creating a record with a non-PDF attachment
      const createResp = await request.post('/api/tables/contracts/records', {
        data: { title: 'Contract', document: key },
      })

      // THEN: Rejected due to file type restriction
      expect(createResp.status()).toBe(400)
      const body = await createResp.json()
      expect(body.error).toContain('file type')
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-004: attachment field enforces maxFileSize at API level',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table with a single-attachment field with 1MB max size
      await startServerWithSchema({
        name: 'maxsize-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'thumbnails',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'image',
                type: 'single-attachment',
                maxFileSize: 1_048_576, // 1MB
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload a 2MB file
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'large-image.png',
            mimeType: 'image/png',
            buffer: Buffer.alloc(2 * 1024 * 1024, 'I'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // WHEN: Creating a record with an oversized attachment
      const createResp = await request.post('/api/tables/thumbnails/records', {
        data: { name: 'Thumbnail', image: key },
      })

      // THEN: Rejected due to file size restriction
      expect(createResp.status()).toBe(400)
      const body = await createResp.json()
      expect(body.error).toContain('file size')
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-005: multiple-attachments field enforces maxFiles count at API level',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table with maxFiles: 2
      await startServerWithSchema({
        name: 'maxfiles-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'albums',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'photos',
                type: 'multiple-attachments',
                maxFiles: 2,
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload 3 files
      const keys: string[] = []
      for (let i = 0; i < 3; i++) {
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: `img-${i}.jpg`,
              mimeType: 'image/jpeg',
              buffer: Buffer.from(`img ${i}`),
            },
          },
        })
        const { key } = await resp.json()
        keys.push(key)
      }

      // WHEN: Creating a record with 3 attachments (exceeds maxFiles: 2)
      const createResp = await request.post('/api/tables/albums/records', {
        data: { name: 'Album', photos: keys },
      })

      // THEN: Rejected due to maxFiles limit
      expect(createResp.status()).toBe(400)
      const body = await createResp.json()
      expect(body.error).toContain('max')
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-006: updating a record attachment replaces the file in storage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A record with an attached file
      await startServerWithSchema({
        name: 'replace-upload-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload and create record
      const resp1 = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'v1.pdf', mimeType: 'application/pdf', buffer: Buffer.from('version 1') },
        },
      })
      const { key: oldKey } = await resp1.json()
      await request.post('/api/tables/documents/records', {
        data: { title: 'Doc', file: oldKey },
      })

      // Upload replacement
      const resp2 = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'v2.pdf', mimeType: 'application/pdf', buffer: Buffer.from('version 2') },
        },
      })
      const { key: newKey } = await resp2.json()

      // WHEN: Updating the record with a new attachment
      await request.patch('/api/tables/documents/records/1', {
        data: { file: newKey },
      })

      // THEN: Old file is cleaned up, new file is accessible
      const oldResp = await request.get(`/api/buckets/system/files/${oldKey}`)
      expect(oldResp.status()).toBe(404)
      const newResp = await request.get(`/api/buckets/system/files/${newKey}`)
      expect(newResp.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-007: deleting a record removes associated files from storage',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A record with an attached file
      await startServerWithSchema({
        name: 'delete-upload-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })
      // A purge is reserved to an admin-equivalent role.
      await createAuthenticatedAdmin()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'doomed.pdf', mimeType: 'application/pdf', buffer: Buffer.from('doomed') },
        },
      })
      const { key } = await uploadResp.json()
      await request.post('/api/tables/documents/records', {
        data: { title: 'Doomed Doc', file: key },
      })

      // WHEN: Hard-deleting the record
      await request.delete('/api/tables/documents/records/1?purge=true')

      // THEN: Associated file is removed from storage
      const fileResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(fileResp.status()).toBe(404)
    }
  )

  // ==========================================================================
  // Purge must find the storage key inside a `storeMetadata` cell, on BOTH
  // engines
  //
  // UPLOAD-007 above proves purge deletes the file for a BARE-KEY attachment
  // column, where the cell is the key itself. `storeMetadata: true` stores a metadata DOCUMENT
  // instead, which PostgreSQL hands back as an object (JSONB) and SQLite as its text. The purge
  // finds the storage key inside it on both engines, hence the dialect-parameterized arm: a file a
  // user asked to erase leaves the bucket with its record.
  // ==========================================================================
  eachDialect('Purging a storeMetadata attachment', (dialect) => {
    test(
      'APP-TABLES-ATTACHMENT-UPLOAD-010: purging a record removes the file of a storeMetadata attachment column',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
        // GIVEN: The documented `storeMetadata: true` configuration
        await startServerWithSchema(
          {
            name: 'metadata-purge-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'documents',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'file', type: 'single-attachment', storeMetadata: true },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        // A purge is reserved to an admin-equivalent role.
        await createAuthenticatedAdmin()

        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'doomed-metadata.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('doomed metadata'),
            },
          },
        })
        const { key } = await uploadResp.json()
        const created = await request.post('/api/tables/documents/records', {
          data: { title: 'Doomed Metadata Doc', file: key },
        })
        expect(created.status()).toBe(201)

        // CONTROL: the file is there before the purge, so a 404 afterwards
        // cannot be a file that was never stored in the first place.
        expect((await request.get(`/api/buckets/system/files/${key}`)).status()).toBe(200)

        // WHEN: The record is hard-deleted
        const purged = await request.delete(
          `/api/tables/documents/records/${String((await created.json()).id)}?purge=true`
        )
        expect(purged.status()).toBe(200)

        // THEN: The file is gone. Asserted on STORAGE, not on the delete
        //       response: the purge answers 200 either way — it deliberately
        //       swallows storage errors so a missing file cannot block a record
        //       purge — so the status code says nothing about whether the bytes
        //       were actually removed.
        expect((await request.get(`/api/buckets/system/files/${key}`)).status()).toBe(404)
      }
    )
  })

  // ==========================================================================
  // Purge reference-counting across attachment fields `executePurge` decides, key by key, whether a
  // storage key is referenced by any OTHER record (any attachment field, soft-deleted included)
  // before deleting the bytes (see `docs/architecture/patterns/bounded-database-fan-out.md`). These
  // two tests pin the reference-counting CONTRACT:
  //
  //   - a naive `limit: 1` probe that forgets to exclude the record being
  //     purged reads back the purged row ITSELF, answers "referenced" for every
  //     key, and never deletes anything -> the 404 arms below go red;
  //   - an exclusion or filter that loses `includeDeleted: true`, or drops the cross-FIELD sweep,
  //     destroys bytes another record still references -> the 200 arms below go red.
  //
  // Dialect-parameterized because the sweep runs through per-dialect filter, limit and projection
  // paths.
  // ==========================================================================
  eachDialect('Purge reference-counting across attachment fields', (dialect) => {
    test(
      'APP-TABLES-ATTACHMENT-UPLOAD-011: purging a record deletes only the keys no other record references, across fields and soft-deleted rows',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
        // GIVEN: a table with five single-attachment fields and four records —
        // the purged one referencing five keys, a live survivor sharing one key
        // in the SAME field and one in a DIFFERENT field, a soft-deleted record
        // sharing a fourth key, and a record with no attachments at all
        await startServerWithSchema(
          {
            name: 'purge-shared-key-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'dossiers',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'contract', type: 'single-attachment' },
                  { id: 3, name: 'invoice', type: 'single-attachment' },
                  { id: 4, name: 'photo', type: 'single-attachment' },
                  { id: 5, name: 'scan', type: 'single-attachment' },
                  { id: 6, name: 'badge', type: 'single-attachment' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        // A purge is reserved to an admin-equivalent role.
        await createAuthenticatedAdmin()

        const upload = async (name: string): Promise<string> => {
          const resp = await request.post('/api/buckets/system/files', {
            multipart: {
              file: { name, mimeType: 'application/pdf', buffer: Buffer.from(`bytes of ${name}`) },
            },
          })
          expect(resp.status()).toBe(201)
          return (await resp.json()).key as string
        }

        const unsharedContract = await upload('contract-only.pdf')
        const sharedSameField = await upload('shared-invoice.pdf')
        const sharedCrossField = await upload('shared-cross-field.pdf')
        const sharedWithSoftDeleted = await upload('shared-with-soft-deleted.pdf')
        const unsharedBadge = await upload('badge-only.pdf')

        const purgedRecord = await request.post('/api/tables/dossiers/records', {
          data: {
            title: 'Purged dossier',
            contract: unsharedContract,
            invoice: sharedSameField,
            photo: sharedCrossField,
            scan: sharedWithSoftDeleted,
            badge: unsharedBadge,
          },
        })
        expect(purgedRecord.status()).toBe(201)
        const purgedId = String((await purgedRecord.json()).id)

        // Survivor shares `invoice` in the same field and holds the
        // cross-field key in `scan` — the purged record holds it in `photo`.
        const survivor = await request.post('/api/tables/dossiers/records', {
          data: { title: 'Survivor', invoice: sharedSameField, scan: sharedCrossField },
        })
        expect(survivor.status()).toBe(201)

        const softDeletedSharer = await request.post('/api/tables/dossiers/records', {
          data: { title: 'Soft-deleted sharer', scan: sharedWithSoftDeleted },
        })
        expect(softDeletedSharer.status()).toBe(201)
        const softDeletedId = String((await softDeletedSharer.json()).id)
        expect(
          (await request.delete(`/api/tables/dossiers/records/${softDeletedId}`)).status()
        ).toBe(204)

        const emptyRecord = await request.post('/api/tables/dossiers/records', {
          data: { title: 'No attachments' },
        })
        expect(emptyRecord.status()).toBe(201)
        const emptyId = String((await emptyRecord.json()).id)

        // CONTROL: every key resolves before the purge, so a later 404 cannot
        // be a file that was never stored
        for (const key of [
          unsharedContract,
          sharedSameField,
          sharedCrossField,
          sharedWithSoftDeleted,
          unsharedBadge,
        ]) {
          expect((await request.get(`/api/buckets/system/files/${key}`)).status()).toBe(200)
        }

        // WHEN: the five-key record is purged
        expect(
          (await request.delete(`/api/tables/dossiers/records/${purgedId}?purge=true`)).status()
        ).toBe(200)

        // THEN: keys nothing else references are gone — the arm a `limit: 1`
        // existence probe that matches the purged record ITSELF turns red
        expect((await request.get(`/api/buckets/system/files/${unsharedContract}`)).status()).toBe(
          404
        )
        expect((await request.get(`/api/buckets/system/files/${unsharedBadge}`)).status()).toBe(404)

        // AND: a key the survivor shares in the SAME field survives
        expect((await request.get(`/api/buckets/system/files/${sharedSameField}`)).status()).toBe(
          200
        )
        // AND: a key the survivor holds in a DIFFERENT attachment field
        // survives — the cross-field sweep is load-bearing
        expect((await request.get(`/api/buckets/system/files/${sharedCrossField}`)).status()).toBe(
          200
        )
        // AND: a key only a SOFT-DELETED record still references survives —
        // `includeDeleted: true` is load-bearing
        expect(
          (await request.get(`/api/buckets/system/files/${sharedWithSoftDeleted}`)).status()
        ).toBe(200)

        // AND: purging a record with attachment fields but no attachments is a
        // clean no-op on storage — the zero-key shape of the fan-out
        expect(
          (await request.delete(`/api/tables/dossiers/records/${emptyId}?purge=true`)).status()
        ).toBe(200)
        expect((await request.get(`/api/tables/dossiers/records/${emptyId}`)).status()).toBe(404)
      }
    )

    test(
      'APP-TABLES-ATTACHMENT-UPLOAD-012: purging a record with many attachment fields deletes every file and keeps the API responsive',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
        // GIVEN: a table wide enough that the purge's reference sweep
        // (|keys| x |fields| = 196) exceeds the connection pool (10) many
        // times over
        const fieldCount = 14
        await startServerWithSchema(
          {
            name: 'purge-wide-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'wide_dossiers',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  ...Array.from({ length: fieldCount }, (_, i) => ({
                    id: i + 2,
                    name: `doc_${i + 1}`,
                    type: 'single-attachment' as const,
                  })),
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        // A purge is reserved to an admin-equivalent role.
        await createAuthenticatedAdmin()

        const keys: string[] = []
        for (let i = 0; i < fieldCount; i++) {
          const resp = await request.post('/api/buckets/system/files', {
            multipart: {
              file: {
                name: `doc-${i + 1}.pdf`,
                mimeType: 'application/pdf',
                buffer: Buffer.from(`wide doc ${i + 1}`),
              },
            },
          })
          expect(resp.status()).toBe(201)
          keys.push((await resp.json()).key as string)
        }

        const data: Record<string, string> = { title: 'Wide dossier' }
        keys.forEach((key, i) => {
          data[`doc_${i + 1}`] = key
        })
        const created = await request.post('/api/tables/wide_dossiers/records', { data })
        expect(created.status()).toBe(201)
        const recordId = String((await created.json()).id)

        // WHEN: the record is purged
        expect(
          (
            await request.delete(`/api/tables/wide_dossiers/records/${recordId}?purge=true`)
          ).status()
        ).toBe(200)

        // THEN: every one of the 14 unshared files is gone from storage —
        // asserted per key, so one silently skipped field goes red by name
        for (const key of keys) {
          expect((await request.get(`/api/buckets/system/files/${key}`)).status()).toBe(404)
        }
        // AND: the row is permanently gone
        expect((await request.get(`/api/tables/wide_dossiers/records/${recordId}`)).status()).toBe(
          404
        )
        // AND: the API still answers after the sweep — the pool was released
        expect((await request.get('/api/tables/wide_dossiers/records')).status()).toBe(200)
      }
    )

    test(
      'APP-TABLES-ATTACHMENT-UPLOAD-013: a purge sweeps the reference check a bounded number of times, not once per field-key pair',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
        // GIVEN: the same wide shape as -012 — 14 attachment fields, all filled
        // — served by a process that reports its per-request query count.
        //
        // This is the assertion -011 and -012 CANNOT make: they prove the right answer, this one
        // how much work it takes. Width has no behavioural symptom, so the only oracle is the query
        // count itself.
        const fieldCount = 14
        await startServerWithSchema(
          {
            name: 'purge-cost-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'cost_dossiers',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  ...Array.from({ length: fieldCount }, (_, i) => ({
                    id: i + 2,
                    name: `doc_${i + 1}`,
                    type: 'single-attachment' as const,
                  })),
                ],
              },
            ],
          },
          { databaseEngine: dialect, env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
        )
        // A purge is reserved to an admin-equivalent role.
        await createAuthenticatedAdmin()

        const keys: string[] = []
        for (let i = 0; i < fieldCount; i++) {
          const upload = await request.post('/api/buckets/system/files', {
            multipart: {
              file: {
                name: `cost-${i + 1}.pdf`,
                mimeType: 'application/pdf',
                buffer: Buffer.from(`cost doc ${i + 1}`),
              },
            },
          })
          expect(upload.status()).toBe(201)
          keys.push((await upload.json()).key as string)
        }

        const data: Record<string, string> = { title: 'Cost dossier' }
        keys.forEach((key, i) => {
          data[`doc_${i + 1}`] = key
        })
        const created = await request.post('/api/tables/cost_dossiers/records', { data })
        expect(created.status()).toBe(201)
        const recordId = String((await created.json()).id)

        // Guard the oracle before trusting it: a missing header would make the
        // count read as 0 and this test would pass vacuously on any build.
        const readQueryCount = (headers: Record<string, string>): number => {
          const raw = headers['x-sovrium-db-queries']
          expect(
            raw,
            'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this test proves nothing'
          ).toBeDefined()
          return Number(raw)
        }

        // WHEN: the wide record is purged
        const purge = await request.delete(
          `/api/tables/cost_dossiers/records/${recordId}?purge=true`
        )
        expect(purge.status()).toBe(200)
        const wideCount = readQueryCount(purge.headers())

        // THEN: the sweep is bounded.
        //
        // A sweep per field and key would cost 14 x 14 reads, far past the ceiling; one `or` query
        // per key stays under it, with the request's own overhead (auth, the record read,
        // permission checks, the delete itself). Raising the ceiling should be a conscious edit
        // with a reason.
        //
        // Statements for the first purge of a fresh server (a later one costs 2 less):
        //
        //   files        1    14    15    16    17
        //   SQLite      28   106   112   118   124
        //   PostgreSQL  29   107   113   119   125
        //
        // Each file costs 6 statements, none of them a sweep of the other
        // fields: its hold is read, its row deleted unless a record names it,
        // its removal recorded as owed, and the delete from storage claimed,
        // checked and released. A purge of 16 files stays under this ceiling
        // and one of 17 does not, on either database. At 14 files, one more
        // statement per file is enough to reach it: 120 and 121.
        expect(
          wideCount,
          `purging a ${fieldCount}-field record issued ${wideCount} queries; ` +
            `the unbounded sweep is |keys| x |fields| = ${fieldCount * fieldCount} reference reads alone`
        ).toBeLessThan(120)
      }
    )
  })

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-008: attachment metadata (filename, size, mimeType, url) stored in record JSON',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table with a single-attachment field with storeMetadata
      await startServerWithSchema({
        name: 'metadata-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'file',
                type: 'single-attachment',
                storeMetadata: true,
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload a file with known properties: a PDF by its content, since an
      // upload's type is read from its bytes, never from the declared type
      const content = makeTestPdf(['Known content for metadata test'])
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'metadata-test.pdf',
            mimeType: 'application/pdf',
            buffer: content,
          },
        },
      })
      const { key } = await uploadResp.json()

      // WHEN: Creating a record with the attachment
      await request.post('/api/tables/documents/records', {
        data: { title: 'Metadata Doc', file: key },
      })

      // AND: Retrieving the record via API
      const recordResp = await request.get('/api/tables/documents/records/1')
      const record = await recordResp.json()

      // THEN: Attachment metadata includes filename, size, mimeType, and url
      expect(record.file).toHaveProperty('filename', 'metadata-test.pdf')
      expect(record.file).toHaveProperty('mimeType', 'application/pdf')
      expect(record.file).toHaveProperty('size')
      expect(record.file.size).toBe(content.length)
      expect(record.file).toHaveProperty('url')
      expect(record.file.url).toContain(key)
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-009: stored attachment metadata url names the bucket the column declares',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the documented single-attachment configuration — a declared
      // `bucket` TOGETHER WITH `storeMetadata: true`, which is the combination
      // that makes the url PERSIST into the row rather than be recomputed on
      // read (the published `attachment-fields` article ships exactly
      // this snippet).
      await startServerWithSchema({
        name: 'bucket-bound-metadata-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'avatars' }],
        tables: [
          {
            id: 1,
            name: 'profiles',
            fields: [
              { id: 1, name: 'display_name', type: 'single-line-text' },
              {
                id: 2,
                name: 'avatar',
                type: 'single-attachment',
                bucket: 'avatars',
                storeMetadata: true,
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const uploadResp = await request.post('/api/buckets/avatars/files', {
        multipart: {
          file: {
            name: 'portrait.png',
            mimeType: 'image/png',
            buffer: makeSolidPng(2, 2, [200, 40, 40]),
          },
        },
      })
      const { key } = await uploadResp.json()

      // WHEN: a record is created referencing the uploaded key
      const createResp = await request.post('/api/tables/profiles/records', {
        data: { display_name: 'Alice Marchand', avatar: key },
      })
      expect(createResp.status()).toBe(201)

      // THEN: the url PERSISTED in the row names the declared bucket, not the
      // implicit `default` one. Asserting the stored cell — not only the
      // response — is what keeps this test about the WRITE path: enrichment on
      // read leaves a `storeMetadata` object untouched (DEC-071 rule 2), so the
      // response only ever echoes whatever was written here.
      const stored = await executeQuery(`SELECT avatar AS value FROM profiles WHERE id = 1`)
      const storedAvatar =
        typeof stored['value'] === 'string' ? JSON.parse(stored['value']) : stored['value']
      expect(storedAvatar.url).toBe(`/api/buckets/avatars/files/${key}`)

      // AND: the rest of the metadata contract (APP-TABLES-ATTACHMENT-UPLOAD-008)
      // is unchanged — binding the bucket rewrites the url and nothing else.
      const record = await (await request.get('/api/tables/profiles/records/1')).json()
      expect(record.avatar.url).toBe(`/api/buckets/avatars/files/${key}`)
      expect(record.avatar.filename).toBe('portrait.png')
      expect(record.avatar.mimeType).toBe('image/png')
    }
  )

  // ── Storage failures must never be reported as success (fail closed) ──────
  //
  // The three specs below share one contract: while writing a record, a storage
  // operation that FAILS is never converted into a successful write carrying
  // fabricated bytes. Each one pins a different site:
  // -014 `validateMaxFileSize`: a size that cannot be read is no size, so the limit is not passed
  // by it.
  // -015 `uploadInlinePayload`: a failed upload creates no record pointing at a key that was never
  // stored.
  // -016 `enrichAttachmentMetadata`: a failed download never PERSISTS `size: 0` into the row
  // (DEC-073: this is the one attachment mode whose metadata is written, not recomputed on read).
  //
  // Each is asserted as 503 + the canonical `{ success, message, code }`
  // envelope with `code: 'SERVICE_UNAVAILABLE'` (fail closed). 503 rather than 400/404 because
  // `StorageService` exposes ONE error type — a lost object, rotated credentials, a revoked policy
  // and an object store that is simply down are indistinguishable at this seam — so the only
  // truthful thing the server can say is "I could not verify this, try again", never "accepted".
  //
  // ── HOW THE FAILURE IS INJECTED, AND WHY NOT BY DROPPING THE BUCKET ───────
  // The fault is `DROP TABLE system.file_storage_metadata` — the storage
  // catalog every provider consults before it touches bytes: `download` reads
  // it through `assertBucketBinding`, `upload` through `assertBucketWritable`
  // and again when it writes the file's row, so losing it makes both calls fail
  // with a real `StorageError` raised on the real code path. Same deterministic
  // DROP-TABLE channel ADMIN-DASHBOARD-OVERVIEW-009 uses for the submissions
  // ledger.
  //
  // Dropping the S3 BUCKET instead is the wrong instrument: `StorageServiceLive` validates the
  // bucket with a LIST at LAYER CONSTRUCTION and the record routes re-provide that layer per
  // request, so an absent bucket kills the layer before the field rules ever run, which would let
  // these specs pass without reaching them.
  //
  // Every spec exercises its subject ONCE while storage is healthy first:
  // without that positive control a 503 arm could pass against a field whose
  // constraint never ran at all.

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-014: a maxFileSize that cannot be verified is refused (503), never waved through as zero bytes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a single-attachment column capped at 1MB, and a 2MB file already
      // uploaded through the public bucket route (so its catalog row, bucket
      // binding and key are exactly what a real client would reference).
      await startServerWithSchema({
        name: 'maxsize-failclosed-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'thumbnails',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'image', type: 'single-attachment', maxFileSize: 1_048_576 },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'oversized.png',
            mimeType: 'image/png',
            buffer: Buffer.alloc(2 * 1024 * 1024, 'I'),
          },
        },
      })
      expect(uploadResp.status()).toBe(201)
      const { key } = await uploadResp.json()

      // POSITIVE CONTROL: while storage is healthy the cap is enforced. This is
      // what makes the 503 arm below meaningful — it proves the rule runs at
      // all, so a later refusal cannot be a field that was never checked.
      const healthy = await request.post('/api/tables/thumbnails/records', {
        data: { name: 'Healthy', image: key },
      })
      expect(healthy.status()).toBe(400)

      // WHEN: storage stops being readable and the same oversized file is
      // referenced again.
      await executeQuery('DROP TABLE IF EXISTS system.file_storage_metadata CASCADE')
      const degraded = await request.post('/api/tables/thumbnails/records', {
        data: { name: 'During outage', image: key },
      })

      // THEN: the write is refused with the canonical service-unavailable
      // envelope. A 201 here means the 2MB file was admitted into a 1MB column
      // because its size read back as 0.
      expect(degraded.status()).toBe(503)
      const body = await degraded.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('SERVICE_UNAVAILABLE')
      expect(typeof body.message).toBe('string')
      expect(body.message.length).toBeGreaterThan(0)

      // AND: the refusal is attributed to storage, not mis-reported as a size
      // verdict — the server never measured the file, so it must not claim to
      // have.
      expect(body.message).not.toContain('exceeds maximum file size')

      // AND: nothing was persisted. Both attempts were refused, so the table is
      // still empty.
      const list = await request.get('/api/tables/thumbnails/records')
      expect(list.status()).toBe(200)
      expect((await list.json()).pagination.total).toBe(0)
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-015: an inline attachment whose upload fails is refused (503), never stored as a dangling key',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a table with a `single-attachment` column, which accepts the
      // inline `{ name, content }` create payload (the write path persists the
      // bytes itself rather than referencing an already-uploaded key).
      await startServerWithSchema({
        name: 'inline-upload-failclosed-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'doc', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // POSITIVE CONTROL: while storage is healthy an inline payload is really
      // written — the returned key serves its bytes back over the bucket route.
      const healthy = await request.post('/api/tables/notes/records', {
        data: {
          title: 'Stored for real',
          doc: { name: 'brief.txt', content: Buffer.from('inline body').toString('base64') },
        },
      })
      expect([200, 201]).toContain(healthy.status())
      const storedKey = (await healthy.json()).doc.key
      expect(typeof storedKey).toBe('string')
      expect((await request.get(`/api/buckets/system/files/${storedKey}`)).status()).toBe(200)

      // WHEN: storage stops being writable and a second inline payload is
      // posted.
      await executeQuery('DROP TABLE IF EXISTS system.file_storage_metadata CASCADE')
      const degraded = await request.post('/api/tables/notes/records', {
        data: {
          title: 'Never stored',
          doc: { name: 'lost.txt', content: Buffer.from('this never lands').toString('base64') },
        },
      })

      // THEN: the write is refused with the canonical service-unavailable
      // envelope. A 2xx here hands the client a `{ key, size }` object for
      // bytes that were never written — every later read of that record 404s on
      // a file the API told it was stored.
      expect(degraded.status()).toBe(503)
      const body = await degraded.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('SERVICE_UNAVAILABLE')
      expect(typeof body.message).toBe('string')
      expect(body.message.length).toBeGreaterThan(0)

      // AND: no second record exists — only the one written while storage was
      // healthy.
      const list = await request.get('/api/tables/notes/records')
      expect(list.status()).toBe(200)
      expect((await list.json()).pagination.total).toBe(1)
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-016: storeMetadata never persists a fabricated size when the file cannot be read',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a `storeMetadata: true` column — the one attachment mode whose
      // `{ filename, mimeType, size, url }` object is WRITTEN INTO THE ROW
      // rather than recomputed on read (DEC-073) — and a file of a known,
      // non-zero size already uploaded.
      await startServerWithSchema({
        name: 'metadata-failclosed-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'profiles',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'avatar', type: 'single-attachment', storeMetadata: true },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'portrait.png',
            mimeType: 'image/png',
            buffer: Buffer.alloc(2048, 'P'),
          },
        },
      })
      expect(uploadResp.status()).toBe(201)
      const { key } = await uploadResp.json()

      // POSITIVE CONTROL: while storage is healthy the persisted size is the
      // real byte length, so a `0` below is a fabrication and not the file.
      const healthy = await request.post('/api/tables/profiles/records', {
        data: { name: 'Healthy', avatar: key },
      })
      expect([200, 201]).toContain(healthy.status())
      expect((await healthy.json()).avatar.size).toBe(2048)

      // WHEN: storage stops being readable and a second record references the
      // same file.
      await executeQuery('DROP TABLE IF EXISTS system.file_storage_metadata CASCADE')
      const degraded = await request.post('/api/tables/profiles/records', {
        data: { name: 'During outage', avatar: key },
      })

      // THEN: the write is refused with the canonical service-unavailable
      // envelope rather than persisting metadata the server could not read.
      expect(degraded.status()).toBe(503)
      const body = await degraded.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('SERVICE_UNAVAILABLE')
      expect(typeof body.message).toBe('string')
      expect(body.message.length).toBeGreaterThan(0)

      // AND: no row carries a fabricated `size: 0`. Asserting the STORED cell,
      // not the response, is what keeps this about the write path — the read
      // path leaves a `storeMetadata` object untouched (DEC-071 rule 2) and so
      // only ever echoes what was written here.
      const rows = await executeQuery(
        `SELECT COUNT(*) AS count FROM profiles WHERE avatar IS NOT NULL`
      )
      expect(Number(rows['count'])).toBe(1)
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-017: an inline attachment sent by an update is stored like one sent by a create',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a contracts table with a single-attachment column, and a contract
      // created with no document yet
      await startServerWithSchema({
        name: 'inline-update-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contracts',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'document', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      const created = await request.post('/api/tables/contracts/records', {
        data: { fields: { label: 'Lease, rue des Tanneurs Rêveurs' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const contractId = (await created.json()).id

      // WHEN: the document is attached by an update carrying an inline
      // `{ name, content }` value, its content base64
      const signedText = 'Signed lease, both parties, 14 October'
      const patched = await request.patch(`/api/tables/contracts/records/${contractId}`, {
        data: {
          fields: {
            document: {
              name: 'signed-lease.txt',
              content: Buffer.from(signedText).toString('base64'),
            },
          },
        },
      })

      // THEN: the update answers with the stored file — a key and a signed URL,
      // exactly what a create with the same value answers — never the payload back
      expect(patched.status(), await patched.text()).toBe(200)
      const document = (await patched.json()).fields.document
      expect(typeof document.key).toBe('string')
      expect(typeof document.signedUrl).toBe('string')
      expect(document).not.toHaveProperty('content')

      // AND: the bytes are in storage under that key
      const file = await request.get(`/api/buckets/system/files/${document.key}`)
      expect(file.status()).toBe(200)
      expect(await file.text()).toBe(signedText)

      // AND: a read of the record serves the same stored file
      const read = await request.get(`/api/tables/contracts/records/${contractId}`)
      expect(read.status()).toBe(200)
      expect((await read.json()).fields.document.key).toBe(document.key)

      // AND: the column holds the key, not the inline payload written as text
      const rows = await executeQuery(`SELECT document FROM contracts WHERE id = ${contractId}`)
      const cell = String(rows.rows[0]?.['document'])
      expect(cell).toContain(document.key)
      expect(cell).not.toContain('content')
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-018: an update whose inline attachment content is not base64 is refused with 400 naming the column, and nothing is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a contract whose document column is still empty
      await startServerWithSchema({
        name: 'inline-update-refusal-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contracts',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'document', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      const created = await request.post('/api/tables/contracts/records', {
        data: { fields: { label: 'Lease, rue des Tanneurs Rêveurs' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const contractId = (await created.json()).id

      // POSITIVE CONTROL: a create with the same plain-text content is refused,
      // so the refusal below is the base64 rule and not some other check
      const createRefused = await request.post('/api/tables/contracts/records', {
        data: {
          fields: {
            label: 'Draft',
            document: { name: 'note.txt', content: 'Lease signed, 14 Oct!' },
          },
        },
      })
      expect(createRefused.status()).toBe(400)

      // WHEN: an update sends an inline value whose content is plain text
      const patched = await request.patch(`/api/tables/contracts/records/${contractId}`, {
        data: {
          fields: {
            label: 'Lease, rue des Tanneurs Rêveurs (signed)',
            document: { name: 'note.txt', content: 'Lease signed, 14 Oct!' },
          },
        },
      })

      // THEN: the update is refused as a caller error naming the column
      expect(patched.status()).toBe(400)
      const body = await patched.json()
      expect(body.success).toBe(false)
      expect(JSON.stringify(body)).toContain('document')

      // AND: nothing was written — neither the document nor the label sent with it
      const rows = await executeQuery(
        `SELECT label, document FROM contracts WHERE id = ${contractId}`
      )
      expect(rows.rows[0]?.['label']).toBe('Lease, rue des Tanneurs Rêveurs')
      expect(rows.rows[0]?.['document']).toBeNull()
    }
  )

  test(
    'APP-TABLES-ATTACHMENT-UPLOAD-019: a record create carrying an inline attachment that is answered 504 keeps neither the record nor the file once the answer is sent',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      test.setTimeout(60_000)
      // GIVEN: a contracts table with a document column, on an instance whose
      // API deadline is 2 seconds
      await startServerWithSchema(
        {
          name: 'late-write-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contracts',
              fields: [
                { id: 1, name: 'label', type: 'single-line-text' },
                { id: 2, name: 'document', type: 'single-attachment' },
              ],
            },
          ],
        },
        { env: { API_TIMEOUT_MS: '2000' }, mode: 'spawn' }
      )
      await createAuthenticatedUser()
      // AND: a database slow enough that writing a contract takes 4 seconds
      await holdInsertsOn(executeQuery, 'contracts', 4)

      // WHEN: a clerk creates a contract with its signed lease attached inline
      const cut = await request.post('/api/tables/contracts/records', {
        timeout: 15_000,
        data: {
          fields: {
            label: 'Lease, rue des Tanneurs Rêveurs',
            document: {
              name: 'signed-lease.txt',
              content: Buffer.from('Signed lease, both parties, 14 October').toString('base64'),
            },
          },
        },
      })

      // THEN: the API deadline answers 504
      expect(cut.status(), await cut.text()).toBe(504)

      // AND: once the database has finished, neither the contract nor its
      // lease was kept
      await waitForHeldInserts(executeQuery)
      const contracts = await executeQuery('SELECT count(*)::int AS n FROM contracts')
      expect(contracts.rows[0]?.['n']).toBe(0)
      const files = await executeQuery(
        "SELECT count(*)::int AS n FROM system.file_storage_metadata WHERE bucket = 'system'"
      )
      expect(files.rows[0]?.['n']).toBe(0)
    }
  )

  // ==========================================================================
  // A create its row rule refuses, on every road that takes the file inline: the
  // records API, a copy, a create from a template, and a create by an AI client.
  // ==========================================================================
  eachDialect('A create the row rule refuses', (dialect) => {
    test(
      'APP-TABLES-ATTACHMENT-UPLOAD-020: a create refused by the row rule of its table keeps neither the record nor the file it carried, sent to the records API, as a copy of a record, from a template or by an AI client, and a create the rule accepts keeps its file on each of them',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedMember,
        createApiKey,
        mcpClient,
        executeQuery,
      }) => {
        // GIVEN: a law practice whose clerks may file a contract for the Roche
        // tannery alone, with a template for each of its two clients
        const label = { id: 1, name: 'label', type: 'single-line-text' as const }
        const client = { id: 2, name: 'client', type: 'single-line-text' as const }
        await startServerWithSchema(
          {
            name: 'legal',
            auth: MCP_AUTH,
            tables: [
              {
                id: 1,
                name: 'contracts',
                fields: [label, client, { id: 3, name: 'document', type: 'single-attachment' }],
                permissions: {
                  read: 'authenticated',
                  create: 'authenticated',
                  update: 'authenticated',
                },
                rowLevelPermissions: {
                  create: { when: { field: 'client', operator: 'eq', value: 'Tannerie Roche' } },
                },
                templates: [
                  { name: 'roche', label: 'Roche', values: { client: 'Tannerie Roche' } },
                  { name: 'garnier', label: 'Garnier', values: { client: 'Moulin Garnier' } },
                ],
              },
            ],
          },
          { databaseEngine: dialect, env: { MCP_ENABLED: 'true' } }
        )
        await createAuthenticatedMember()
        const { key } = await createApiKey({ name: 'drafting-assistant' })
        await mcpClient.connect('http', asApiKey(key))

        const contracts = '/api/tables/contracts/records'
        const files =
          dialect === 'sqlite' ? 'system_file_storage_metadata' : 'system.file_storage_metadata'
        const kept = async () => ({
          contracts: await rowsIn(executeQuery, 'contracts'),
          files: await rowsIn(executeQuery, files),
        })

        // AND: one contract of the tannery, filed with its signed lease
        const filed = await request.post(contracts, {
          data: {
            fields: { label: 'Lease 12', client: 'Tannerie Roche', document: lease('lease-12') },
          },
        })
        expect(filed.status(), await filed.text()).toBe(201)
        const { id } = (await filed.json()) as { readonly id: string | number }
        expect(await kept()).toEqual({ contracts: 1, files: 1 })

        // WHEN: a clerk files a contract for the other client, with its lease
        const refused = await request.post(contracts, {
          data: {
            fields: { label: 'Lease 13', client: 'Moulin Garnier', document: lease('lease-13') },
          },
        })

        // THEN: it is refused, and neither the contract nor its lease is kept
        expect(refused.status()).toBe(404)
        expect(await kept(), 'sent to the records API').toEqual({ contracts: 1, files: 1 })

        // WHEN: she copies the tannery's contract for the other client
        const copyRefused = await request.post(`${contracts}/${id}/duplicate`, {
          data: { fields: { client: 'Moulin Garnier', document: lease('lease-14') } },
        })

        // THEN: the copy is refused, and its lease is not kept
        expect(copyRefused.status()).toBe(404)
        expect(await kept(), 'sent as a copy').toEqual({ contracts: 1, files: 1 })

        // WHEN: she starts from the other client's template
        const templateRefused = await request.post(contracts, {
          data: { template: 'garnier', fields: { label: 'Lease 15', document: lease('lease-15') } },
        })

        // THEN: it is refused too, and its lease is not kept
        expect(templateRefused.status()).toBe(404)
        expect(await kept(), 'sent from a template').toEqual({ contracts: 1, files: 1 })

        // WHEN: her AI client files one for the other client
        const toolRefused = await mcpClient.callToolRaw('legal_contracts_create', {
          data: { label: 'Lease 16', client: 'Moulin Garnier', document: lease('lease-16') },
        })

        // THEN: the tool answers an error, and its lease is not kept
        mcpClient.expectJsonRpcError(toolRefused, -32_603)
        expect(await kept(), 'sent by an AI client').toEqual({ contracts: 1, files: 1 })

        // WHEN: the same three roads carry a contract of the tannery
        const copied = await request.post(`${contracts}/${id}/duplicate`, {
          data: { fields: { label: 'Lease 17', document: lease('lease-17') } },
        })
        const started = await request.post(contracts, {
          data: { template: 'roche', fields: { label: 'Lease 18', document: lease('lease-18') } },
        })
        const called = await mcpClient.callToolRaw('legal_contracts_create', {
          data: { label: 'Lease 19', client: 'Tannerie Roche', document: lease('lease-19') },
        })

        // THEN: each is accepted, and each lease is kept
        expect(copied.status(), await copied.text()).toBe(201)
        expect(started.status(), await started.text()).toBe(201)
        expect(called).not.toHaveProperty('error')
        expect(await kept()).toEqual({ contracts: 4, files: 4 })
      }
    )
  })

  // ── @regression test ─────────────────────────────────────────────────────

  eachDialect('APP-TABLES-ATTACHMENT-UPLOAD-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-ATTACHMENT-UPLOAD-REGRESSION: Attachment field upload integration workflow end-to-end',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createApiKey,
        mcpClient,
        executeQuery,
      }) => {
        test.setTimeout(120_000)

        if (dialect === 'postgres') {
          await test.step('Setup: start server with attachment tables', async () => {
            await startServerWithSchema({
              name: 'upload-integration-regression',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              buckets: [{ name: 'avatars' }],
              tables: [
                {
                  id: 1,
                  name: 'documents',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'file', type: 'single-attachment', storeMetadata: true },
                    {
                      id: 3,
                      name: 'avatar',
                      type: 'single-attachment',
                      bucket: 'avatars',
                      storeMetadata: true,
                    },
                  ],
                },
                {
                  id: 2,
                  name: 'gallery',
                  fields: [
                    { id: 1, name: 'name', type: 'single-line-text' },
                    { id: 2, name: 'photos', type: 'multiple-attachments', maxFiles: 3 },
                  ],
                },
                // Field constraints are indeed immutable post-boot -- but a boot
                // config may declare as many TABLES as it needs, so the constrained
                // variants get their own here and the file still boots once.
                {
                  id: 3,
                  name: 'contracts',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    {
                      id: 2,
                      name: 'document',
                      type: 'single-attachment',
                      allowedFileTypes: ['application/pdf'],
                    },
                  ],
                },
                {
                  id: 4,
                  name: 'thumbnails',
                  fields: [
                    { id: 1, name: 'name', type: 'single-line-text' },
                    { id: 2, name: 'image', type: 'single-attachment', maxFileSize: 1_048_576 },
                  ],
                },
                // AC-006 runs against THIS table rather than `documents`, because it
                // omits `storeMetadata` exactly as the AC-006 @spec does.
                {
                  id: 5,
                  name: 'replaceables',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'file', type: 'single-attachment' },
                  ],
                },
                // The inline write of a `single-attachment` column:
                // UPLOAD-015 exercises the `{ name, content }` create
                // payload, where the write path persists the bytes itself instead
                // of referencing an already-uploaded key.
                {
                  id: 6,
                  name: 'notes',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'doc', type: 'single-attachment' },
                  ],
                },
              ],
            })
            // A purge is reserved to an admin-equivalent role.
            await createAuthenticatedAdmin()
          })

          let fileKey: string

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-001: single attachment upload', async () => {
            const uploadResp = await request.post('/api/buckets/system/files', {
              multipart: {
                file: { name: 'reg.pdf', mimeType: 'application/pdf', buffer: Buffer.from('reg') },
              },
            })
            const body = await uploadResp.json()
            fileKey = body.key
            const createResp = await request.post('/api/tables/documents/records', {
              data: { title: 'Reg Doc', file: fileKey },
            })
            expect(createResp.status()).toBe(201)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-002: multiple attachments upload', async () => {
            const keys: string[] = []
            for (let i = 0; i < 2; i++) {
              const resp = await request.post('/api/buckets/system/files', {
                multipart: {
                  file: {
                    name: `photo-${i}.jpg`,
                    mimeType: 'image/jpeg',
                    buffer: Buffer.from(`p${i}`),
                  },
                },
              })
              keys.push((await resp.json()).key)
            }
            const resp = await request.post('/api/tables/gallery/records', {
              data: { name: 'Album', photos: keys },
            })
            expect(resp.status()).toBe(201)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-008: metadata stored in record', async () => {
            const resp = await request.get('/api/tables/documents/records/1')
            const record = await resp.json()
            expect(record.file).toHaveProperty('filename')
            expect(record.file).toHaveProperty('mimeType')
            expect(record.file).toHaveProperty('size')
            expect(record.file).toHaveProperty('url')
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-009: stored metadata url names the declared bucket', async () => {
            const uploadResp = await request.post('/api/buckets/avatars/files', {
              multipart: {
                file: {
                  name: 'portrait.png',
                  mimeType: 'image/png',
                  buffer: makeSolidPng(2, 2, [200, 40, 40]),
                },
              },
            })
            const { key } = await uploadResp.json()
            const createResp = await request.post('/api/tables/documents/records', {
              data: { title: 'Bucket-bound Doc', avatar: key },
            })
            expect(createResp.status()).toBe(201)
            const record = await createResp.json()
            expect(record.avatar.url).toBe(`/api/buckets/avatars/files/${key}`)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-007: delete removes files', async () => {
            await request.delete('/api/tables/documents/records/1?purge=true')
            const fileResp = await request.get(`/api/buckets/system/files/${fileKey}`)
            expect(fileResp.status()).toBe(404)
          })

          const uploadFile = async (
            name: string,
            mimeType: string,
            buffer: Buffer
          ): Promise<string> => {
            const response = await request.post('/api/buckets/system/files', {
              multipart: { file: { name, mimeType, buffer } },
            })
            return (await response.json()).key as string
          }

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-003: the field enforces allowedFileTypes at API level', async () => {
            const jpegKey = await uploadFile('photo.jpg', 'image/jpeg', Buffer.from('JPEG data'))
            const rejected = await request.post('/api/tables/contracts/records', {
              data: { title: 'Contract', document: jpegKey },
            })
            expect(rejected.status()).toBe(400)
            expect((await rejected.json()).error).toContain('file type')

            // Positive control: the SAME field accepts a declared type, so the 400
            // above is the allowlist and not the table refusing every write.
            const pdfKey = await uploadFile('deal.pdf', 'application/pdf', Buffer.from('PDF data'))
            const accepted = await request.post('/api/tables/contracts/records', {
              data: { title: 'Contract', document: pdfKey },
            })
            expect(accepted.status()).toBe(201)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-004: the field enforces maxFileSize at API level', async () => {
            const oversized = await uploadFile(
              'large-image.png',
              'image/png',
              Buffer.alloc(2 * 1024 * 1024, 'I')
            )
            const rejected = await request.post('/api/tables/thumbnails/records', {
              data: { name: 'Thumbnail', image: oversized },
            })
            expect(rejected.status()).toBe(400)
            expect((await rejected.json()).error).toContain('file size')

            // Positive control: a small file through the same field lands.
            const small = await uploadFile('small.png', 'image/png', Buffer.from('tiny'))
            const accepted = await request.post('/api/tables/thumbnails/records', {
              data: { name: 'Thumbnail', image: small },
            })
            expect(accepted.status()).toBe(201)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-005: multiple-attachments enforces maxFiles at API level', async () => {
            // `gallery.photos` declares `maxFiles: 3` in the boot config above.
            const keys: string[] = []
            for (let i = 0; i < 4; i++) {
              keys.push(await uploadFile(`img-${i}.jpg`, 'image/jpeg', Buffer.from(`img ${i}`)))
            }

            const rejected = await request.post('/api/tables/gallery/records', {
              data: { name: 'Album', photos: keys },
            })
            expect(rejected.status()).toBe(400)
            expect((await rejected.json()).error).toContain('max')

            // Positive control: exactly `maxFiles` is accepted, so the 400 is the cap
            // and not the field refusing every multi-file write.
            const accepted = await request.post('/api/tables/gallery/records', {
              data: { name: 'Album', photos: keys.slice(0, 3) },
            })
            expect(accepted.status()).toBe(201)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-006: updating a record attachment replaces the file in storage', async () => {
            // UPLOAD-007 purged record 1; nothing stops creating a FRESH record to
            // PATCH. Uses `replaceables` -- see the boot config for why.
            const oldKey = await uploadFile('v1.pdf', 'application/pdf', Buffer.from('version 1'))
            const created = await request.post('/api/tables/replaceables/records', {
              data: { title: 'Replaceable Doc', file: oldKey },
            })
            expect(created.status()).toBe(201)
            const recordId = (await created.json()).id

            const newKey = await uploadFile('v2.pdf', 'application/pdf', Buffer.from('version 2'))
            const patched = await request.patch(`/api/tables/replaceables/records/${recordId}`, {
              data: { file: newKey },
            })
            expect(patched.status()).toBe(200)

            // The OLD bytes are gone and the NEW ones are readable. Asserting only
            // the 404 would also hold for a replace that stored nothing.
            expect((await request.get(`/api/buckets/system/files/${oldKey}`)).status()).toBe(404)
            expect((await request.get(`/api/buckets/system/files/${newKey}`)).status()).toBe(200)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-017: an inline attachment sent by an update is stored like one sent by a create', async () => {
            const created = await request.post('/api/tables/replaceables/records', {
              data: { title: 'Lease, rue des Tanneurs Rêveurs' },
            })
            expect(created.status()).toBe(201)
            const recordId = (await created.json()).id

            const signedText = 'Signed lease, both parties, 14 October'
            const patched = await request.patch(`/api/tables/replaceables/records/${recordId}`, {
              data: {
                fields: {
                  file: {
                    name: 'signed-lease.txt',
                    content: Buffer.from(signedText).toString('base64'),
                  },
                },
              },
            })
            expect(patched.status(), await patched.text()).toBe(200)
            const file = (await patched.json()).fields.file
            expect(typeof file.key).toBe('string')
            expect(typeof file.signedUrl).toBe('string')
            expect(file).not.toHaveProperty('content')

            const stored = await request.get(`/api/buckets/system/files/${file.key}`)
            expect(stored.status()).toBe(200)
            expect(await stored.text()).toBe(signedText)

            const rows = await executeQuery(`SELECT file FROM replaceables WHERE id = ${recordId}`)
            const cell = String(rows.rows[0]?.['file'])
            expect(cell).toContain(file.key)
            expect(cell).not.toContain('content')
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-018: an update whose inline attachment content is not base64 is refused with 400 naming the column, and nothing is written', async () => {
            const created = await request.post('/api/tables/replaceables/records', {
              data: { title: 'Lease, rue des Tanneurs Rêveurs' },
            })
            expect(created.status()).toBe(201)
            const recordId = (await created.json()).id

            const patched = await request.patch(`/api/tables/replaceables/records/${recordId}`, {
              data: {
                fields: {
                  title: 'Lease, rue des Tanneurs Rêveurs (signed)',
                  file: { name: 'note.txt', content: 'Lease signed, 14 Oct!' },
                },
              },
            })
            expect(patched.status()).toBe(400)
            const body = await patched.json()
            expect(body.success).toBe(false)
            expect(JSON.stringify(body)).toContain('file')

            const rows = await executeQuery(
              `SELECT title, file FROM replaceables WHERE id = ${recordId}`
            )
            expect(rows.rows[0]?.['title']).toBe('Lease, rue des Tanneurs Rêveurs')
            expect(rows.rows[0]?.['file']).toBeNull()
          })

          // ── Fail-closed phase — LAST, and it has to be. The three steps below
          // make storage permanently unreadable for this server by dropping
          // `system.file_storage_metadata`; nothing after them could upload, read
          // or verify a file again. Post-drop row counts therefore go through
          // `executeQuery` rather than the records API, which reads attachment
          // metadata back through the store that is no longer there.

          let oversizedKey: string
          let knownSizeKey: string
          let thumbnailsBefore: number
          let notesBefore: number
          let documentsWithFileBefore: number

          await test.step('Positive controls: every fail-closed constraint really runs while storage is healthy', async () => {
            // Without this step the three 503 arms below would also pass against a
            // server that refuses every write for an unrelated reason, or against
            // fields whose constraint never ran at all.

            // UPLOAD-014's subject: `thumbnails.image` caps at 1MB, and a 2MB file
            // is refused with a size verdict while the store can be read.
            oversizedKey = await uploadFile(
              'failclosed-oversized.png',
              'image/png',
              Buffer.alloc(2 * 1024 * 1024, 'I')
            )
            const sizeRefused = await request.post('/api/tables/thumbnails/records', {
              data: { name: 'Healthy oversized', image: oversizedKey },
            })
            expect(sizeRefused.status()).toBe(400)

            // UPLOAD-015's subject: an inline `{ name, content }` payload is really
            // written — the key it hands back serves its bytes over the bucket route.
            const inlineHealthy = await request.post('/api/tables/notes/records', {
              data: {
                title: 'Stored for real',
                doc: { name: 'brief.txt', content: Buffer.from('inline body').toString('base64') },
              },
            })
            expect([200, 201]).toContain(inlineHealthy.status())
            const storedKey = (await inlineHealthy.json()).doc.key
            expect(typeof storedKey).toBe('string')
            expect((await request.get(`/api/buckets/system/files/${storedKey}`)).status()).toBe(200)

            // UPLOAD-016's subject: `documents.file` is `storeMetadata: true`, the
            // one mode whose `{ filename, mimeType, size, url }` object is WRITTEN
            // INTO THE ROW (DEC-073). While storage is readable the persisted size
            // is the real byte length, so a `0` after the outage is a fabrication
            // and not the file.
            knownSizeKey = await uploadFile(
              'failclosed-known-size.pdf',
              'application/pdf',
              Buffer.alloc(2048, 'P')
            )
            const metadataHealthy = await request.post('/api/tables/documents/records', {
              data: { title: 'Known size', file: knownSizeKey },
            })
            expect([200, 201]).toContain(metadataHealthy.status())
            expect((await metadataHealthy.json()).file.size).toBe(2048)

            // The baselines every "nothing was persisted" assertion below compares
            // against, read while the tables are still readable.
            thumbnailsBefore = Number(
              (await executeQuery('SELECT COUNT(*) AS count FROM thumbnails'))['count']
            )
            notesBefore = Number(
              (await executeQuery('SELECT COUNT(*) AS count FROM notes'))['count']
            )
            documentsWithFileBefore = Number(
              (
                await executeQuery('SELECT COUNT(*) AS count FROM documents WHERE file IS NOT NULL')
              )['count']
            )

            // WHEN: storage stops being readable, for every step that follows.
            await executeQuery('DROP TABLE IF EXISTS system.file_storage_metadata CASCADE')
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-014: a maxFileSize that cannot be verified is refused (503), never waved through as zero bytes', async () => {
            const degraded = await request.post('/api/tables/thumbnails/records', {
              data: { name: 'During outage', image: oversizedKey },
            })

            // A 201 here means the 2MB file was admitted into a 1MB column because
            // its size read back as 0.
            expect(degraded.status()).toBe(503)
            const body = await degraded.json()
            expect(body.success).toBe(false)
            expect(body.code).toBe('SERVICE_UNAVAILABLE')
            expect(typeof body.message).toBe('string')
            expect(body.message.length).toBeGreaterThan(0)

            // AND: the refusal is attributed to storage, not mis-reported as a size
            // verdict — the server never measured the file, so it must not claim to.
            expect(body.message).not.toContain('exceeds maximum file size')

            // AND: nothing was persisted.
            expect(
              Number((await executeQuery('SELECT COUNT(*) AS count FROM thumbnails'))['count'])
            ).toBe(thumbnailsBefore)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-015: an inline attachment whose upload fails is refused (503), never stored as a dangling key', async () => {
            const degraded = await request.post('/api/tables/notes/records', {
              data: {
                title: 'Never stored',
                doc: {
                  name: 'lost.txt',
                  content: Buffer.from('this never lands').toString('base64'),
                },
              },
            })

            // A 2xx here hands the client a `{ key, size }` object for bytes that
            // were never written — every later read of that record 404s on a file
            // the API said was stored.
            expect(degraded.status()).toBe(503)
            const body = await degraded.json()
            expect(body.success).toBe(false)
            expect(body.code).toBe('SERVICE_UNAVAILABLE')
            expect(typeof body.message).toBe('string')
            expect(body.message.length).toBeGreaterThan(0)

            // AND: only the row written while storage was healthy exists.
            expect(
              Number((await executeQuery('SELECT COUNT(*) AS count FROM notes'))['count'])
            ).toBe(notesBefore)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-016: storeMetadata never persists a fabricated size when the file cannot be read', async () => {
            const degraded = await request.post('/api/tables/documents/records', {
              data: { title: 'During outage', file: knownSizeKey },
            })

            // The write is refused rather than persisting metadata the server could
            // not read.
            expect(degraded.status()).toBe(503)
            const body = await degraded.json()
            expect(body.success).toBe(false)
            expect(body.code).toBe('SERVICE_UNAVAILABLE')
            expect(typeof body.message).toBe('string')
            expect(body.message.length).toBeGreaterThan(0)

            // AND: no row carries a fabricated `size: 0`. Asserting the STORED cell
            // rather than the response is what keeps this about the write path —
            // the read path leaves a `storeMetadata` object untouched (DEC-071
            // rule 2) and so only ever echoes what was written here.
            expect(
              Number(
                (
                  await executeQuery(
                    'SELECT COUNT(*) AS count FROM documents WHERE file IS NOT NULL'
                  )
                )['count']
              )
            ).toBe(documentsWithFileBefore)
          })
        }

        // ── Story: APP-TABLES-ATTACHMENT-UPLOAD-METADATA-PURGE-REGRESSION ──
        {
          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-METADATA-PURGE-REGRESSION: purging a record erases the bytes behind a storeMetadata attachment', async () => {
            await startServerWithSchema(
              {
                name: 'metadata-purge-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'documents',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text' },
                      { id: 2, name: 'file', type: 'single-attachment', storeMetadata: true },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            // A purge is reserved to an admin-equivalent role.
            await createAuthenticatedAdmin()
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-010: a purge removes the file referenced by the metadata document', async () => {
            const uploadResp = await request.post('/api/buckets/system/files', {
              multipart: {
                file: {
                  name: 'doomed-metadata.pdf',
                  mimeType: 'application/pdf',
                  buffer: Buffer.from('doomed metadata'),
                },
              },
            })
            const { key } = await uploadResp.json()
            const created = await request.post('/api/tables/documents/records', {
              data: { title: 'Doomed Metadata Doc', file: key },
            })
            expect(created.status()).toBe(201)

            // Control: the file exists first, so a later 404 cannot be a file
            // that was never stored.
            expect((await request.get(`/api/buckets/system/files/${key}`)).status()).toBe(200)

            const purged = await request.delete(
              `/api/tables/documents/records/${String((await created.json()).id)}?purge=true`
            )
            expect(purged.status()).toBe(200)

            // Asserted on STORAGE: the purge answers 200 either way, because it
            // deliberately swallows storage errors.
            expect((await request.get(`/api/buckets/system/files/${key}`)).status()).toBe(404)
          })
        }

        // ── Story: APP-TABLES-ATTACHMENT-UPLOAD-SHARED-KEY-PURGE-REGRESSION ──
        {
          const opened =
            await test.step('APP-TABLES-ATTACHMENT-UPLOAD-SHARED-KEY-PURGE-REGRESSION: purge reference-counting deletes only unreferenced keys, at any width', async () => {
              // GIVEN: one table combining both shapes — five named fields for the
              // shared-key matrix plus enough extra fields to exceed the pool width
              const extraFieldCount = 9
              await startServerWithSchema(
                {
                  name: 'purge-refcount-regression-app',
                  auth: { strategies: [{ type: 'emailAndPassword' }] },
                  tables: [
                    {
                      id: 1,
                      name: 'dossiers',
                      fields: [
                        { id: 1, name: 'title', type: 'single-line-text' },
                        { id: 2, name: 'contract', type: 'single-attachment' },
                        { id: 3, name: 'invoice', type: 'single-attachment' },
                        { id: 4, name: 'photo', type: 'single-attachment' },
                        { id: 5, name: 'scan', type: 'single-attachment' },
                        { id: 6, name: 'badge', type: 'single-attachment' },
                        ...Array.from({ length: extraFieldCount }, (_, i) => ({
                          id: i + 7,
                          name: `doc_${i + 1}`,
                          type: 'single-attachment' as const,
                        })),
                      ],
                    },
                  ],
                },
                {
                  ...// The query-count header is on so the -013 step can assert the sweep
                  // stayed bounded. It costs nothing when unread, and is off by default.
                  { databaseEngine: dialect, env: { SOVRIUM_DB_QUERY_HEADER: 'on' } },
                  freshDatabase: true,
                  databaseEngine: dialect,
                }
              )
              // A purge is reserved to an admin-equivalent role.
              await createAuthenticatedAdmin()

              // Written by the -012 purge, asserted by -013: the wide purge happens
              // once, and both steps read that same request.
              const widePurgeQueryCount = -1

              const upload = async (name: string): Promise<string> => {
                const resp = await request.post('/api/buckets/system/files', {
                  multipart: {
                    file: {
                      name,
                      mimeType: 'application/pdf',
                      buffer: Buffer.from(`bytes of ${name}`),
                    },
                  },
                })
                expect(resp.status()).toBe(201)
                return (await resp.json()).key as string
              }

              const unsharedContract = await upload('contract-only.pdf')
              const sharedSameField = await upload('shared-invoice.pdf')
              const sharedCrossField = await upload('shared-cross-field.pdf')
              const sharedWithSoftDeleted = await upload('shared-with-soft-deleted.pdf')
              const unsharedBadge = await upload('badge-only.pdf')
              const extraKeys: string[] = []
              for (let i = 0; i < extraFieldCount; i++) {
                extraKeys.push(await upload(`doc-${i + 1}.pdf`))
              }

              const data: Record<string, string> = {
                title: 'Purged dossier',
                contract: unsharedContract,
                invoice: sharedSameField,
                photo: sharedCrossField,
                scan: sharedWithSoftDeleted,
                badge: unsharedBadge,
              }
              extraKeys.forEach((key, i) => {
                data[`doc_${i + 1}`] = key
              })
              const purgedRecord = await request.post('/api/tables/dossiers/records', { data })
              expect(purgedRecord.status()).toBe(201)
              const purgedId = String((await purgedRecord.json()).id)

              const survivor = await request.post('/api/tables/dossiers/records', {
                data: { title: 'Survivor', invoice: sharedSameField, scan: sharedCrossField },
              })
              expect(survivor.status()).toBe(201)

              const softDeletedSharer = await request.post('/api/tables/dossiers/records', {
                data: { title: 'Soft-deleted sharer', scan: sharedWithSoftDeleted },
              })
              expect(softDeletedSharer.status()).toBe(201)
              const softDeletedId = String((await softDeletedSharer.json()).id)
              expect(
                (await request.delete(`/api/tables/dossiers/records/${softDeletedId}`)).status()
              ).toBe(204)

              const emptyRecord = await request.post('/api/tables/dossiers/records', {
                data: { title: 'No attachments' },
              })
              expect(emptyRecord.status()).toBe(201)
              const emptyId = String((await emptyRecord.json()).id)
              return {
                widePurgeQueryCount,
                unsharedContract,
                sharedSameField,
                sharedCrossField,
                sharedWithSoftDeleted,
                unsharedBadge,
                extraKeys,
                purgedId,
                emptyId,
              }
            })

          const {
            unsharedContract,
            sharedSameField,
            sharedCrossField,
            sharedWithSoftDeleted,
            unsharedBadge,
            extraKeys,
            purgedId,
            emptyId,
          } = opened
          let { widePurgeQueryCount } = opened

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-012: a wide purge deletes every unreferenced file and keeps the API responsive', async () => {
            // Control: every unshared key resolves before the purge
            for (const key of [unsharedContract, unsharedBadge, ...extraKeys]) {
              expect((await request.get(`/api/buckets/system/files/${key}`)).status()).toBe(200)
            }

            // The 14-key record purges in one request — width 14 keys x 14 fields
            const widePurge = await request.delete(
              `/api/tables/dossiers/records/${purgedId}?purge=true`
            )
            expect(widePurge.status()).toBe(200)
            widePurgeQueryCount = Number(widePurge.headers()['x-sovrium-db-queries'])

            for (const key of [unsharedContract, unsharedBadge, ...extraKeys]) {
              expect((await request.get(`/api/buckets/system/files/${key}`)).status()).toBe(404)
            }
            expect((await request.get(`/api/tables/dossiers/records/${purgedId}`)).status()).toBe(
              404
            )
            expect((await request.get('/api/tables/dossiers/records')).status()).toBe(200)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-013: that wide purge swept the reference check a bounded number of times', async () => {
            // Guard the oracle first: a missing header would read as NaN, and an
            // absent one as 0 — either would let this step pass on a build where
            // the query-count seam is not reporting at all.
            expect(
              Number.isFinite(widePurgeQueryCount) && widePurgeQueryCount > 0,
              `X-Sovrium-Db-Queries was not readable on the purge (${widePurgeQueryCount}); ` +
                'the query-count seam is not reporting, so this step proves nothing'
            ).toBe(true)

            // One `or` query per key, never one read per field and key. Same ceiling as the @spec
            // sibling.
            expect(
              widePurgeQueryCount,
              `the wide purge issued ${widePurgeQueryCount} queries; the unbounded ` +
                'sweep is |keys| x |fields| reference reads alone'
            ).toBeLessThan(120)
          })

          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-011: keys other records reference survive the purge; a keyless purge is a storage no-op', async () => {
            expect(
              (await request.get(`/api/buckets/system/files/${sharedSameField}`)).status()
            ).toBe(200)
            expect(
              (await request.get(`/api/buckets/system/files/${sharedCrossField}`)).status()
            ).toBe(200)
            expect(
              (await request.get(`/api/buckets/system/files/${sharedWithSoftDeleted}`)).status()
            ).toBe(200)

            expect(
              (await request.delete(`/api/tables/dossiers/records/${emptyId}?purge=true`)).status()
            ).toBe(200)
            expect((await request.get(`/api/tables/dossiers/records/${emptyId}`)).status()).toBe(
              404
            )
          })
        }

        // ── Story: APP-TABLES-ATTACHMENT-UPLOAD-019 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-ATTACHMENT-UPLOAD-019: a record create carrying an inline attachment that is answered 504 keeps neither the record nor the file once the answer is sent', async () => {
            // A spawned server: its 2-second API deadline is read at boot.
            await startServerWithSchema(
              {
                name: 'late-write-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'contracts',
                    fields: [
                      { id: 1, name: 'label', type: 'single-line-text' },
                      { id: 2, name: 'document', type: 'single-attachment' },
                    ],
                  },
                ],
              },
              { env: { API_TIMEOUT_MS: '2000' }, mode: 'spawn', freshDatabase: true }
            )
            await createAuthenticatedAdmin()
            await holdInsertsOn(executeQuery, 'contracts', 4)
            const cut = await request.post('/api/tables/contracts/records', {
              timeout: 15_000,
              data: {
                fields: {
                  label: 'Lease, rue des Tanneurs Rêveurs',
                  document: {
                    name: 'signed-lease.txt',
                    content: Buffer.from('Signed lease, both parties, 14 October').toString(
                      'base64'
                    ),
                  },
                },
              },
            })
            expect(cut.status(), await cut.text()).toBe(504)
            await waitForHeldInserts(executeQuery)
            const contracts = await executeQuery('SELECT count(*)::int AS n FROM contracts')
            expect(contracts.rows[0]?.['n']).toBe(0)
            const files = await executeQuery(
              "SELECT count(*)::int AS n FROM system.file_storage_metadata WHERE bucket = 'system'"
            )
            expect(files.rows[0]?.['n']).toBe(0)
          })
        }

        // ── Story: APP-TABLES-ATTACHMENT-UPLOAD-020 ──
        await test.step('APP-TABLES-ATTACHMENT-UPLOAD-020: a create the row rule refuses keeps neither its record nor its file on the four roads, and one it accepts keeps both', async () => {
          // Clerks file for the Roche tannery alone; a template exists for each client.
          await startServerWithSchema(
            {
              name: 'legal',
              auth: MCP_AUTH,
              tables: [
                {
                  id: 1,
                  name: 'contracts',
                  fields: [
                    { id: 1, name: 'label', type: 'single-line-text' },
                    { id: 2, name: 'client', type: 'single-line-text' },
                    { id: 3, name: 'document', type: 'single-attachment' },
                  ],
                  permissions: {
                    read: 'authenticated',
                    create: 'authenticated',
                    update: 'authenticated',
                  },
                  rowLevelPermissions: {
                    create: { when: { field: 'client', operator: 'eq', value: 'Tannerie Roche' } },
                  },
                  templates: [
                    { name: 'roche', label: 'Roche', values: { client: 'Tannerie Roche' } },
                    { name: 'garnier', label: 'Garnier', values: { client: 'Moulin Garnier' } },
                  ],
                },
              ],
            },
            { databaseEngine: dialect, env: { MCP_ENABLED: 'true' }, freshDatabase: true }
          )
          await createAuthenticatedMember()
          const { key } = await createApiKey({ name: 'drafting-assistant' })
          await mcpClient.connect('http', asApiKey(key))

          const contracts = '/api/tables/contracts/records'
          const files =
            dialect === 'sqlite' ? 'system_file_storage_metadata' : 'system.file_storage_metadata'
          const kept = async () => ({
            contracts: await rowsIn(executeQuery, 'contracts'),
            files: await rowsIn(executeQuery, files),
          })
          const filed = await request.post(contracts, {
            data: {
              fields: { label: 'Lease 12', client: 'Tannerie Roche', document: lease('lease-12') },
            },
          })
          expect(filed.status(), await filed.text()).toBe(201)
          const { id } = (await filed.json()) as { readonly id: string | number }
          expect(await kept()).toEqual({ contracts: 1, files: 1 })

          const sent = (road: string, data: Record<string, unknown>) => request.post(road, { data })
          const refusals = [
            await sent(contracts, {
              fields: { label: 'Lease 13', client: 'Moulin Garnier', document: lease('lease-13') },
            }),
            await sent(`${contracts}/${id}/duplicate`, {
              fields: { client: 'Moulin Garnier', document: lease('lease-14') },
            }),
            await sent(contracts, {
              template: 'garnier',
              fields: { label: 'Lease 15', document: lease('lease-15') },
            }),
          ]
          expect(refusals.map((refusal) => refusal.status())).toEqual([404, 404, 404])
          const toolRefused = await mcpClient.callToolRaw('legal_contracts_create', {
            data: { label: 'Lease 16', client: 'Moulin Garnier', document: lease('lease-16') },
          })
          mcpClient.expectJsonRpcError(toolRefused, -32_603)
          expect(await kept(), 'after four refused creates').toEqual({ contracts: 1, files: 1 })

          const accepted = [
            await sent(`${contracts}/${id}/duplicate`, {
              fields: { label: 'Lease 17', document: lease('lease-17') },
            }),
            await sent(contracts, {
              template: 'roche',
              fields: { label: 'Lease 18', document: lease('lease-18') },
            }),
          ]
          expect(accepted.map((answer) => answer.status())).toEqual([201, 201])
          const called = await mcpClient.callToolRaw('legal_contracts_create', {
            data: { label: 'Lease 19', client: 'Tannerie Roche', document: lease('lease-19') },
          })
          expect(called).not.toHaveProperty('error')
          expect(await kept()).toEqual({ contracts: 4, files: 4 })
        })
      }
    )
  })
})
