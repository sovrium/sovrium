/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for File Operations and Security
 *
 * User story: docs/user-stories/as-developer/buckets/core-operations.md
 *   (US-BUCKETS-CORE-OPERATIONS-001)
 *
 * Validates the fundamental file upload/download API endpoints together with
 * security hardening: path traversal prevention, filename sanitization,
 * randomized keys, security headers, and safe Content-Type on HTML/SVG.
 *
 * Per-bucket `permissions.upload` / `download` / `delete` enforcement
 * (APP-BUCKETS-PERM-*) lives in bucket-permission-enforcement.spec.ts
 * (US-BUCKETS-CORE-OPERATIONS-003).
 */

test.describe('US-BUCKETS-CORE-OPERATIONS-001: File Operations and Security', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-CORE-001: POST /api/buckets/system/files with valid file returns 201 and file key',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A running server with storage configured (bytea fallback)
      await startServerWithSchema({
        name: 'upload-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading a valid file via multipart form data
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'test-document.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('PDF file content for testing'),
          },
        },
      })

      // THEN: Returns 201 with a unique file key
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body).toHaveProperty('key')
      expect(typeof body.key).toBe('string')
      expect(body.key.length).toBeGreaterThan(0)

      // AND: File exists in storage with non-empty content
      await storage.assertFileExists(body.key)
      const file = await storage.getFile(body.key)
      expect(file.content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-CORE-002: POST /api/buckets/system/files requires authentication',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A running server with auth enabled
      await startServerWithSchema({
        name: 'upload-auth-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Uploading without authentication
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'unauthorized.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('should not be stored'),
          },
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-BUCKETS-CORE-003: GET /api/buckets/system/files/{path} returns file content with correct Content-Type',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A file has been uploaded
      await startServerWithSchema({
        name: 'download-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'hello.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Hello, storage!'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      // WHEN: Downloading the file by key
      const downloadResp = await request.get(`/api/buckets/system/files/${key}`)

      // THEN: Returns file content with correct Content-Type
      expect(downloadResp.status()).toBe(200)
      expect(downloadResp.headers()['content-type']).toContain('text/plain')
      const content = await downloadResp.text()
      expect(content).toBe('Hello, storage!')
    }
  )

  test(
    'APP-BUCKETS-CORE-004: POST /api/buckets/system/files with empty body returns 400',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A running server with auth
      await startServerWithSchema({
        name: 'empty-upload-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Posting without any file data
      const response = await request.post('/api/buckets/system/files', {
        data: {},
      })

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-CORE-005: POST /api/buckets/system/files with multipart form data stores file in configured backend',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, storage }) => {
      // GIVEN: A running server with bytea storage (auto-fallback)
      await startServerWithSchema({
        name: 'backend-verify-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading a file
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'stored-file.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Verify storage backend'),
          },
        },
      })
      const { key } = await response.json()

      // THEN: File exists in the storage backend (s3: system.file_storage_metadata)
      const dbResult = await executeQuery(
        `SELECT key, mime_type AS content_type, size FROM system.file_storage_metadata WHERE key = '${key}' AND storage_provider = 's3'`
      )
      expect(dbResult.key).toBe(key)
      expect(dbResult.content_type).toBe('text/plain')
      expect(dbResult.size).toBeGreaterThan(0)

      // AND: File exists in storage with non-empty content
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-CORE-006: DELETE /api/buckets/system/files/{path} removes file from storage',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A file has been uploaded
      await startServerWithSchema({
        name: 'delete-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'to-delete.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('This will be deleted'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      // WHEN: Deleting the file
      const deleteResp = await request.delete(`/api/buckets/system/files/${key}`)

      // THEN: Returns 204 No Content and file is no longer retrievable
      expect(deleteResp.status()).toBe(204)
      const getResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(getResp.status()).toBe(404)

      // AND: File no longer exists in storage
      await storage.assertFileNotExists(key)
    }
  )

  test(
    'APP-BUCKETS-CORE-007: DELETE /api/buckets/system/files/{path} returns 404 for non-existent file',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'delete-404-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Deleting a file that does not exist
      const response = await request.delete('/api/buckets/system/files/nonexistent-key-abc123')

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-CORE-008: POST /api/buckets/system/files generates unique key to prevent overwrites',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'unique-key-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading two files with the same filename
      const file = {
        name: 'same-name.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('content'),
      }
      const resp1 = await request.post('/api/buckets/system/files', { multipart: { file } })
      const resp2 = await request.post('/api/buckets/system/files', { multipart: { file } })

      const { key: key1 } = await resp1.json()
      const { key: key2 } = await resp2.json()

      // THEN: Each upload gets a unique key (no overwrite)
      expect(key1).not.toBe(key2)

      // AND: Both files exist in storage with non-empty content
      await storage.assertFileExists(key1)
      const file1 = await storage.getFile(key1)
      expect(file1.content.length).toBeGreaterThan(0)
      await storage.assertFileExists(key2)
      const file2 = await storage.getFile(key2)
      expect(file2.content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-CORE-009: GET /api/buckets/system/files/{path} returns 404 for non-existent file',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A running server
      await startServerWithSchema({
        name: 'get-404-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Requesting a file that does not exist
      const response = await request.get('/api/buckets/system/files/does-not-exist-xyz')

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-BUCKETS-CORE-010: POST /api/buckets/system/files rejects files exceeding global max size',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A server with a low global max file size configured (10MB)
      await startServerWithSchema(
        {
          name: 'max-size-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_MAX_FILE_SIZE: String(10 * 1024 * 1024) } }
      )
      await createAuthenticatedUser()

      // WHEN: Uploading a file that exceeds the max size
      const largeContent = Buffer.alloc(11 * 1024 * 1024, 'x') // 11MB
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'too-large.bin',
            mimeType: 'application/octet-stream',
            buffer: largeContent,
          },
        },
      })

      // THEN: Returns 413 Payload Too Large
      expect(response.status()).toBe(413)
    }
  )

  test(
    'APP-BUCKETS-SECURITY-001: upload with ../ in filename is sanitized or rejected',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A running server with storage
      await startServerWithSchema({
        name: 'security-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading a file with path traversal in the filename
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: '../../../etc/passwd',
            mimeType: 'text/plain',
            buffer: Buffer.from('path traversal attempt'),
          },
        },
      })

      // THEN: Either rejected (400) or filename is sanitized (no traversal in stored key)
      if (response.status() === 201) {
        const { key } = await response.json()
        expect(key).not.toContain('..')
        expect(key).not.toContain('/')

        // Storage round-trip readback
        await storage.assertFileExists(key)
        const file = await storage.getFile(key)
        expect(file.content.length).toBeGreaterThan(0)
      } else {
        expect(response.status()).toBe(400)
      }
    }
  )

  test(
    'APP-BUCKETS-SECURITY-002: upload with null bytes in filename is rejected',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A running server with storage
      await startServerWithSchema({
        name: 'null-byte-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading a file with null bytes in the filename
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'file\x00.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('null byte test'),
          },
        },
      })

      // THEN: Request is rejected
      expect(response.status()).toBe(400)
    }
  )

  test(
    'APP-BUCKETS-SECURITY-003: upload with special characters in filename stores safely',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A running server with storage
      await startServerWithSchema({
        name: 'special-chars-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading a file with special characters
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'file with spaces & (brackets) [square].txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('special chars test'),
          },
        },
      })

      // THEN: File is stored with a safe key
      expect(response.status()).toBe(201)
      const { key } = await response.json()
      expect(key).toBeTruthy()
      // Key should not contain characters that break URLs or filesystems
      expect(key).not.toMatch(/[<>:"|?*]/)

      // AND: File exists in storage with non-empty content
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-SECURITY-004: filenames with unicode characters are handled correctly',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A running server with storage
      await startServerWithSchema({
        name: 'unicode-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading a file with unicode characters in the filename
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'rapport-évaluation-日本語.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('unicode filename test'),
          },
        },
      })

      // THEN: File is stored successfully and can be retrieved
      expect(response.status()).toBe(201)
      const { key } = await response.json()
      const downloadResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(downloadResp.status()).toBe(200)

      // AND: File exists in storage with non-empty content
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-SECURITY-005: files stored with randomized keys prevent guessable URLs',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A running server with storage
      await startServerWithSchema({
        name: 'random-keys-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading multiple files
      const keys: string[] = []
      for (let i = 0; i < 3; i++) {
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: `file-${i}.txt`,
              mimeType: 'text/plain',
              buffer: Buffer.from(`content ${i}`),
            },
          },
        })
        const { key } = await resp.json()
        keys.push(key)
      }

      // THEN: Keys are not sequential or easily guessable
      // Keys should contain random/UUID components
      for (const key of keys) {
        expect(key.length).toBeGreaterThan(8)
      }
      // No two keys share a common prefix that would allow enumeration
      const prefixes = keys.map((k) => k.slice(0, 4))
      const uniquePrefixes = new Set(prefixes)
      expect(uniquePrefixes.size).toBeGreaterThan(1)

      // AND: All files exist in storage with non-empty content
      for (const key of keys) {
        await storage.assertFileExists(key)
        const file = await storage.getFile(key)
        expect(file.content.length).toBeGreaterThan(0)
      }
    }
  )

  test(
    'APP-BUCKETS-SECURITY-006: served files include Content-Security-Policy header',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A file has been uploaded
      await startServerWithSchema({
        name: 'csp-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'csp-test.html',
            mimeType: 'text/html',
            buffer: Buffer.from('<script>alert("xss")</script>'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      // WHEN: Downloading the file
      const downloadResp = await request.get(`/api/buckets/system/files/${key}`)

      // THEN: Response includes restrictive Content-Security-Policy
      const csp = downloadResp.headers()['content-security-policy']
      expect(csp).toBeTruthy()
    }
  )

  test(
    'APP-BUCKETS-SECURITY-007: served files have X-Content-Type-Options nosniff header',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A file has been uploaded
      await startServerWithSchema({
        name: 'nosniff-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'nosniff-test.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('nosniff test'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      // WHEN: Downloading the file
      const downloadResp = await request.get(`/api/buckets/system/files/${key}`)

      // THEN: Response includes X-Content-Type-Options: nosniff
      expect(downloadResp.headers()['x-content-type-options']).toBe('nosniff')
    }
  )

  test(
    'APP-BUCKETS-SECURITY-008: HTML/SVG files served with safe Content-Type to prevent XSS',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: An SVG file with embedded script has been uploaded
      await startServerWithSchema({
        name: 'xss-prevention-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      const svgWithScript =
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert("xss")</script></svg>'
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'malicious.svg',
            mimeType: 'image/svg+xml',
            buffer: Buffer.from(svgWithScript),
          },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      // WHEN: Downloading the SVG file
      const downloadResp = await request.get(`/api/buckets/system/files/${key}`)

      // THEN: Content-Type should prevent browser script execution
      // Either serve as application/octet-stream or include Content-Disposition: attachment
      const contentType = downloadResp.headers()['content-type'] ?? ''
      const contentDisposition = downloadResp.headers()['content-disposition'] ?? ''
      const isSafe =
        contentType.includes('application/octet-stream') ||
        contentDisposition.includes('attachment')
      expect(isSafe).toBe(true)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-FILES-REGRESSION: File upload/download API and security hardening end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      page,
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      executeQuery,
      storage,
    }) => {
      test.setTimeout(240_000)

      // The regression cycles through multiple server processes to exercise
      // independent feature surfaces (core API + security headers + size
      // limits). Reset the public schema between restarts to avoid
      // session/auth state leaking between scenarios.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Core API server: upload/download/delete + backend persistence ──

      await test.step('APP-BUCKETS-CORE-001: upload returns 201 with key', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'files-regression-core',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        await createAuthenticatedUser()

        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'regression-test.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('regression content'),
            },
          },
        })
        expect(resp.status()).toBe(201)
        const body = await resp.json()
        expect(body).toHaveProperty('key')

        await storage.assertFileExists(body.key)
        const file = await storage.getFile(body.key)
        expect(file.content.length).toBeGreaterThan(0)
      })

      let fileKey: string

      await test.step('APP-BUCKETS-CORE-003: download returns correct content', async () => {
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'download-target.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('readback content'),
            },
          },
        })
        const body = await uploadResp.json()
        fileKey = body.key

        const resp = await request.get(`/api/buckets/system/files/${fileKey}`)
        expect(resp.status()).toBe(200)
        expect(resp.headers()['content-type']).toContain('text/plain')
        expect(await resp.text()).toBe('readback content')
      })

      await test.step('APP-BUCKETS-CORE-005: file stored in backend (metadata persisted)', async () => {
        const dbResult = await executeQuery(
          `SELECT key, mime_type AS content_type FROM system.file_storage_metadata WHERE key = '${fileKey}' AND storage_provider = 's3'`
        )
        expect(dbResult.key).toBe(fileKey)
        expect(dbResult.content_type).toContain('text/plain')
      })

      await test.step('APP-BUCKETS-CORE-008: unique keys per upload', async () => {
        const file = {
          name: 'identical-name.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('identical payload'),
        }
        const r1 = await request.post('/api/buckets/system/files', { multipart: { file } })
        const r2 = await request.post('/api/buckets/system/files', { multipart: { file } })
        const { key: k1 } = await r1.json()
        const { key: k2 } = await r2.json()
        expect(k1).not.toBe(k2)
      })

      await test.step('APP-BUCKETS-CORE-009: 404 for non-existent download', async () => {
        const resp = await request.get('/api/buckets/system/files/missing-key-xyz')
        expect(resp.status()).toBe(404)
      })

      await test.step('APP-BUCKETS-CORE-007: 404 for non-existent delete', async () => {
        const resp = await request.delete('/api/buckets/system/files/missing-key-xyz')
        expect(resp.status()).toBe(404)
      })

      await test.step('APP-BUCKETS-CORE-006: delete removes file', async () => {
        const resp = await request.delete(`/api/buckets/system/files/${fileKey}`)
        expect(resp.status()).toBe(204)
        const getResp = await request.get(`/api/buckets/system/files/${fileKey}`)
        expect(getResp.status()).toBe(404)
        await storage.assertFileNotExists(fileKey)
      })

      await test.step('APP-BUCKETS-CORE-004: empty body returns 400', async () => {
        const resp = await request.post('/api/buckets/system/files', { data: {} })
        expect(resp.status()).toBe(400)
      })

      // ── Unauth scenario: dedicated server so prior signIn cookie cannot leak ──

      await test.step('APP-BUCKETS-CORE-002: upload requires auth', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'files-regression-unauth',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        // Deliberately NOT signing in for this step
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'unauthorized.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('blocked'),
            },
          },
        })
        expect(resp.status()).toBe(401)
      })

      // ── Size-limited server: dedicated env so CORE-010 is exercised ──

      await test.step('APP-BUCKETS-CORE-010: rejects files exceeding global max size', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'files-regression-size',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { env: { STORAGE_MAX_FILE_SIZE: String(2 * 1024 * 1024) } }
        )
        await createAuthenticatedUser()
        const oversized = Buffer.alloc(3 * 1024 * 1024, 'O')
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'oversize.bin',
              mimeType: 'application/octet-stream',
              buffer: oversized,
            },
          },
        })
        expect(resp.status()).toBe(413)
      })

      // ── Security-focused server ──

      await test.step('APP-BUCKETS-SECURITY-001: path traversal prevented', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'files-regression-security',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        await createAuthenticatedUser()

        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: '../../../etc/shadow',
              mimeType: 'text/plain',
              buffer: Buffer.from('traversal'),
            },
          },
        })
        if (resp.status() === 201) {
          const { key } = await resp.json()
          expect(key).not.toContain('..')
          expect(key).not.toContain('/')
          await storage.assertFileExists(key)
          const f = await storage.getFile(key)
          expect(f.content.length).toBeGreaterThan(0)
        } else {
          expect(resp.status()).toBe(400)
        }
      })

      await test.step('APP-BUCKETS-SECURITY-002: null bytes rejected', async () => {
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'file\x00.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('null'),
            },
          },
        })
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-SECURITY-003: special chars stored safely', async () => {
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'name with spaces & (brackets) [square].txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('safe'),
            },
          },
        })
        expect(resp.status()).toBe(201)
        const { key } = await resp.json()
        expect(key).not.toMatch(/[<>:"|?*]/)
        await storage.assertFileExists(key)
      })

      await test.step('APP-BUCKETS-SECURITY-004: unicode filenames handled', async () => {
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'rapport-évaluation-日本語.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('unicode'),
            },
          },
        })
        expect(resp.status()).toBe(201)
        const { key } = await resp.json()
        const dl = await request.get(`/api/buckets/system/files/${key}`)
        expect(dl.status()).toBe(200)
      })

      await test.step('APP-BUCKETS-SECURITY-005: randomized keys prevent enumeration', async () => {
        const keys: string[] = []
        for (let i = 0; i < 3; i++) {
          const r = await request.post('/api/buckets/system/files', {
            multipart: {
              file: {
                name: `random-${i}.txt`,
                mimeType: 'text/plain',
                buffer: Buffer.from(`r${i}`),
              },
            },
          })
          const { key } = await r.json()
          keys.push(key)
        }
        const prefixes = new Set(keys.map((k) => k.slice(0, 4)))
        expect(prefixes.size).toBeGreaterThan(1)
        for (const k of keys) expect(k.length).toBeGreaterThan(8)
      })

      await test.step('APP-BUCKETS-SECURITY-006: CSP header present on download', async () => {
        const up = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'csp.html',
              mimeType: 'text/html',
              buffer: Buffer.from('<p>ok</p>'),
            },
          },
        })
        const { key } = await up.json()
        const dl = await request.get(`/api/buckets/system/files/${key}`)
        expect(dl.headers()['content-security-policy']).toBeTruthy()
      })

      await test.step('APP-BUCKETS-SECURITY-007: nosniff header present', async () => {
        const up = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'header-test.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('header test'),
            },
          },
        })
        const { key } = await up.json()
        const dl = await request.get(`/api/buckets/system/files/${key}`)
        expect(dl.headers()['x-content-type-options']).toBe('nosniff')
      })

      await test.step('APP-BUCKETS-SECURITY-008: SVG served safely', async () => {
        const up = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'evil.svg',
              mimeType: 'image/svg+xml',
              buffer: Buffer.from('<svg><script>alert(1)</script></svg>'),
            },
          },
        })
        const { key } = await up.json()
        const dl = await request.get(`/api/buckets/system/files/${key}`)
        const ct = dl.headers()['content-type'] ?? ''
        const cd = dl.headers()['content-disposition'] ?? ''
        expect(ct.includes('application/octet-stream') || cd.includes('attachment')).toBe(true)
      })

      await test.step('APP-BUCKETS-SECURITY-009: a PDF bucket judges an upload by its content, refusing an archive renamed .pdf and serving a real PDF as one', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'invoice-archive',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            buckets: [{ name: 'invoices' as const, allowedMimeTypes: ['application/pdf'] }],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@atelier-nord.example' })
        const refused = await request.post('/api/buckets/invoices/files', {
          multipart: {
            file: {
              name: 'march.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from([
                0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x21, 0x43,
              ]),
            },
          },
        })
        expect(refused.status()).toBe(400)
        expect(await refused.text()).toContain('march.pdf')
        const stored = await request.post('/api/buckets/invoices/files', {
          multipart: {
            file: {
              name: 'march.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from(
                '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'
              ),
            },
          },
        })
        expect(stored.status(), await stored.text()).toBe(201)
        const key = ((await stored.json()) as { readonly key: string }).key
        const served = await request.get(`/api/buckets/invoices/files/${key}`)
        expect(served.status()).toBe(200)
        expect(served.headers()['content-type']).toContain('application/pdf')
        expect(served.headers()['content-disposition']).toMatch(/^attachment/)
        expect(served.headers()['x-content-type-options']).toBe('nosniff')
      })

      // ── Ranged downloads: a call archive playing its recordings ──

      const recording = rangeFixture(10_000)
      let archiveUrl = ''
      const uploadRecording = async (): Promise<string> => {
        const upload = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'appel-client-2026-11-12.bin',
              mimeType: 'application/octet-stream',
              buffer: recording,
            },
          },
        })
        expect(upload.status(), await upload.text()).toBe(201)
        return ((await upload.json()) as { readonly key: string }).key
      }
      const signedUrlOf = async (key: string): Promise<string> => {
        const signed = await request.post('/api/buckets/system/sign', { data: { path: key } })
        expect(signed.status(), await signed.text()).toBe(200)
        return ((await signed.json()) as { readonly signedUrl: string }).signedUrl
      }

      await test.step('APP-BUCKETS-CORE-014: a video player can seek anywhere in a bucket attachment', async () => {
        const archive = await startServerWithSchema(
          {
            name: 'call-archive',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [
              {
                name: 'recordings',
                allowedMimeTypes: ['video/webm', 'audio/webm'],
                permissions: { upload: ['admin'], download: ['admin'], sign: ['admin'] },
              },
            ],
            tables: [
              {
                id: 1,
                name: 'calls',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'recording', type: 'single-attachment', bucket: 'recordings' },
                ],
                permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
              },
            ],
            pages: [
              {
                name: 'call',
                path: '/calls/:id',
                components: [
                  {
                    type: 'container',
                    dataSource: { table: 'calls', mode: 'single', param: 'id' },
                    children: [
                      {
                        type: 'video',
                        props: { id: 'player', src: '$record.recording', controls: true },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        archiveUrl = archive.url
        await createAuthenticatedAdmin({ email: 'lea.martin@cabinet-roux.example' })
        const upload = await request.post('/api/buckets/recordings/files', {
          multipart: {
            file: {
              name: 'appel-durand-2026-11-12.webm',
              mimeType: 'video/webm',
              buffer: await readFile(
                join(process.cwd(), 'specs/fixtures/audio/reunion-lundi.webm')
              ),
            },
          },
        })
        expect(upload.status(), await upload.text()).toBe(201)
        const { key } = (await upload.json()) as { readonly key: string }
        const created = await request.post('/api/tables/calls/records', {
          data: { title: 'Appel Durand, devis toiture', recording: key },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { id } = (await created.json()) as { readonly id: number | string }
        await page.goto(`/calls/${String(id)}`)
        const player = page.locator('video')
        await expect(player).toHaveCount(1)
        await player.evaluate(
          (video: HTMLVideoElement) =>
            new Promise<void>((resolve) => {
              if (video.readyState >= 1) {
                resolve()
                return
              }
              video.addEventListener('loadedmetadata', () => resolve(), { once: true })
              video.load()
            })
        )
        const seekable = await player.evaluate((video: HTMLVideoElement) => ({
          duration: video.duration,
          ranges: video.seekable.length,
          end: video.seekable.length > 0 ? video.seekable.end(video.seekable.length - 1) : 0,
        }))
        expect(seekable.ranges).toBeGreaterThan(0)
        expect(seekable.end).toBeCloseTo(seekable.duration, 1)
        const landedAt = await player.evaluate(
          (video: HTMLVideoElement) =>
            new Promise<number>((resolve) => {
              video.addEventListener('seeked', () => resolve(video.currentTime), { once: true })
              video.currentTime = 2
            })
        )
        expect(landedAt).toBeGreaterThan(1.5)
      })

      await test.step('APP-BUCKETS-CORE-011: a download answers one byte range with 206', async () => {
        const key = await uploadRecording()
        const url = `${archiveUrl}/api/buckets/system/files/${key}`
        const session = await sessionHeaders(page)
        const ranged = await fetch(url, { headers: { ...session, range: 'bytes=1000-1999' } })
        expect(ranged.status).toBe(206)
        expect(ranged.headers.get('content-range')).toBe('bytes 1000-1999/10000')
        expect(ranged.headers.get('accept-ranges')).toBe('bytes')
        expect(Buffer.from(await ranged.arrayBuffer())).toEqual(recording.subarray(1000, 2000))
        const whole = await fetch(url, { headers: session })
        expect(whole.status).toBe(200)
        expect(whole.headers.get('accept-ranges')).toBe('bytes')
        const anonymous = await fetch(url, { headers: { range: 'bytes=0-99' } })
        expect([401, 404]).toContain(anonymous.status)
        expect(anonymous.headers.get('content-range')).toBeNull()
      })

      await test.step('APP-BUCKETS-CORE-012: a range past the end answers 416 on both roads', async () => {
        const key = await uploadRecording()
        const session = await sessionHeaders(page)
        const beyond = await fetch(`${archiveUrl}/api/buckets/system/files/${key}`, {
          headers: { ...session, range: 'bytes=20000-20999' },
        })
        expect(beyond.status).toBe(416)
        expect(beyond.headers.get('content-range')).toBe('bytes */10000')
        const signedBeyond = await fetch(await signedUrlOf(key), {
          headers: { range: 'bytes=20000-20999' },
        })
        expect(signedBeyond.status).toBe(416)
        expect(signedBeyond.headers.get('content-range')).toBe('bytes */10000')
      })

      await test.step('APP-BUCKETS-CORE-013: a signed URL answers a range on S3 and on local storage', async () => {
        const onS3 = await fetch(await signedUrlOf(await uploadRecording()), {
          headers: { range: 'bytes=4096-8191' },
        })
        expect(onS3.status).toBe(206)
        expect(onS3.headers.get('content-range')).toBe('bytes 4096-8191/10000')
        expect(Buffer.from(await onS3.arrayBuffer())).toEqual(recording.subarray(4096, 8192))
        const folder = await mkdtemp(join(tmpdir(), 'sovrium-range-local-'))
        try {
          await startServerWithSchema(
            { name: 'call-archive', auth: { strategies: [{ type: 'emailAndPassword' }] } },
            {
              mode: 'spawn',
              freshDatabase: true,
              env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: folder },
            }
          )
          await createAuthenticatedAdmin({ email: 'lea.martin@cabinet-roux.example' })
          const onLocal = await fetch(await signedUrlOf(await uploadRecording()), {
            headers: { range: 'bytes=4096-8191' },
          })
          expect(onLocal.status).toBe(206)
          expect(onLocal.headers.get('content-range')).toBe('bytes 4096-8191/10000')
          expect(Buffer.from(await onLocal.arrayBuffer())).toEqual(recording.subarray(4096, 8192))
        } finally {
          await rm(folder, { recursive: true, force: true })
        }
      })
    }
  )

  test(
    'APP-BUCKETS-SECURITY-009: a bucket taking PDFs judges an upload by its content: an archive renamed .pdf is refused naming the file, and a real PDF is stored and served as a PDF, as a download',
    { tag: ['@spec', '@domain:buckets'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a bucket of invoices that takes PDF documents only
      await startServerWithSchema({
        name: 'invoice-archive',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        buckets: [{ name: 'invoices' as const, allowedMimeTypes: ['application/pdf'] }],
      })
      await createAuthenticatedAdmin({ email: 'ines@atelier-nord.example' })

      // WHEN: an archive named march.pdf and declared as a PDF is uploaded
      const refused = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: 'march.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from([
              0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x21, 0x43,
            ]),
          },
        },
      })

      // THEN: it is refused, naming the file
      expect(refused.status()).toBe(400)
      expect(await refused.text()).toContain('march.pdf')

      // WHEN: a real PDF is uploaded under the same name
      const stored = await request.post('/api/buckets/invoices/files', {
        multipart: {
          file: {
            name: 'march.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from(
              '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'
            ),
          },
        },
      })
      expect(stored.status(), await stored.text()).toBe(201)
      const key = ((await stored.json()) as { readonly key: string }).key

      // THEN: it is served as a PDF, as a download, never sniffed into another type
      const served = await request.get(`/api/buckets/invoices/files/${key}`)
      expect(served.status()).toBe(200)
      expect(served.headers()['content-type']).toContain('application/pdf')
      expect(served.headers()['content-disposition']).toMatch(/^attachment/)
      expect(served.headers()['x-content-type-options']).toBe('nosniff')
    }
  )

  test.fixme(
    'APP-BUCKETS-SECURITY-010: a file whose type cannot be checked by its content keeps the type it claims: a drawing named plan.dwg is stored in a bucket that takes drawings',
    { tag: ['@spec', '@domain:buckets'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: an architect's bucket that takes CAD drawings only
      await startServerWithSchema({
        name: 'site-plans',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        buckets: [{ name: 'drawings' as const, allowedMimeTypes: ['image/vnd.dwg'] }],
      })
      await createAuthenticatedAdmin({ email: 'ines@atelier-nord.example' })

      // WHEN: a drawing named plan.dwg, declared as a drawing, is uploaded
      const stored = await request.post('/api/buckets/drawings/files', {
        multipart: {
          file: {
            name: 'plan.dwg',
            mimeType: 'image/vnd.dwg',
            buffer: Buffer.concat([
              Buffer.from('AC1032', 'ascii'),
              Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x09, 0x00, 0x00, 0x00]),
            ]),
          },
        },
      })

      // THEN: it is stored
      expect(stored.status(), await stored.text()).toBe(201)
      const key = ((await stored.json()) as { readonly key: string }).key

      // AND: it is served as a download with nosniff
      const served = await request.get(`/api/buckets/drawings/files/${key}`)
      expect(served.status()).toBe(200)
      expect(served.headers()['content-disposition']).toMatch(/^attachment/)
      expect(served.headers()['x-content-type-options']).toBe('nosniff')
    }
  )

  test.fixme(
    'APP-BUCKETS-SECURITY-011: a file of a format built on another one is admitted by its own name: a Keynote deck, a ZIP inside, is stored as a Keynote deck in a bucket that takes Keynote',
    { tag: ['@spec', '@domain:buckets'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a bucket of pitch decks that takes Keynote files only
      await startServerWithSchema({
        name: 'pitch-room',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        buckets: [{ name: 'decks' as const, allowedMimeTypes: ['application/vnd.apple.keynote'] }],
      })
      await createAuthenticatedAdmin({ email: 'ines@atelier-nord.example' })

      // WHEN: a deck named launch.key, whose content is a ZIP archive, is uploaded
      const stored = await request.post('/api/buckets/decks/files', {
        multipart: {
          file: {
            name: 'launch.key',
            mimeType: 'application/vnd.apple.keynote',
            buffer: Buffer.from([
              0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x21, 0x43,
            ]),
          },
        },
      })

      // THEN: it is stored, catalogued as a Keynote deck rather than a bare archive
      expect(stored.status(), await stored.text()).toBe(201)
      const body = (await stored.json()) as { readonly key: string; readonly mimeType?: string }
      expect(body.mimeType).toBe('application/vnd.apple.keynote')
    }
  )

  test.fixme(
    'APP-BUCKETS-SECURITY-012: XML content is judged XML, not HTML: a GPX track is stored as GPX in a bucket that takes GPX',
    { tag: ['@spec', '@domain:buckets'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a bucket of hiking routes that takes GPX tracks only
      await startServerWithSchema({
        name: 'trail-log',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        buckets: [{ name: 'routes' as const, allowedMimeTypes: ['application/gpx+xml'] }],
      })
      await createAuthenticatedAdmin({ email: 'ines@atelier-nord.example' })

      // WHEN: a track named ridge.gpx is uploaded
      const stored = await request.post('/api/buckets/routes/files', {
        multipart: {
          file: {
            name: 'ridge.gpx',
            mimeType: 'application/gpx+xml',
            buffer: Buffer.from(
              '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="trail-log"><trk><name>Ridge walk</name><trkseg><trkpt lat="45.83" lon="6.86"/></trkseg></trk></gpx>\n'
            ),
          },
        },
      })

      // THEN: it is stored as GPX, never refused as HTML
      expect(stored.status(), await stored.text()).toBe(201)
      const body = (await stored.json()) as { readonly key: string; readonly mimeType?: string }
      expect(body.mimeType).toBe('application/gpx+xml')
    }
  )

  // ── Ranged downloads ───────────────────────────────────────
  //
  // A ranged read goes through global `fetch` with the session cookie copied
  // by hand: any header on the `request` fixture drops its session, so a Range
  // header there would silently turn the authenticated download anonymous.

  test(
    'APP-BUCKETS-CORE-011: a download asked for a byte range answers 206 with exactly those bytes, their Content-Range and Accept-Ranges, and a whole download says ranges are accepted',
    { tag: ['@spec', '@domain:storage'] },
    async ({ page, startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: a 10 000-byte recording export stored in the system bucket, and
      // the signed-in user who uploaded it
      const server = await startServerWithSchema({
        name: 'call-archive',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'lea.martin@cabinet-roux.example' })
      const recording = rangeFixture(10_000)
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'appel-client-2026-11-12.bin',
            mimeType: 'application/octet-stream',
            buffer: recording,
          },
        },
      })
      expect(upload.status(), await upload.text()).toBe(201)
      const { key } = (await upload.json()) as { readonly key: string }
      const url = `${server.url}/api/buckets/system/files/${key}`
      const session = await sessionHeaders(page)

      // WHEN: the player asks for the second thousand bytes
      const ranged = await fetch(url, { headers: { ...session, range: 'bytes=1000-1999' } })

      // THEN: 206 with exactly bytes 1000 to 1999 and the headers that say so
      expect(ranged.status).toBe(206)
      expect(ranged.headers.get('content-range')).toBe('bytes 1000-1999/10000')
      expect(ranged.headers.get('accept-ranges')).toBe('bytes')
      expect(ranged.headers.get('content-length')).toBe('1000')
      expect(Buffer.from(await ranged.arrayBuffer())).toEqual(recording.subarray(1000, 2000))

      // WHEN: it asks for everything from byte 9 500 on (an open-ended range)
      const tail = await fetch(url, { headers: { ...session, range: 'bytes=9500-' } })

      // THEN: the last 500 bytes
      expect(tail.status).toBe(206)
      expect(tail.headers.get('content-range')).toBe('bytes 9500-9999/10000')
      expect(Buffer.from(await tail.arrayBuffer())).toEqual(recording.subarray(9500))

      // AND: a download with no Range header is the whole file, and says ranges are accepted
      const whole = await fetch(url, { headers: session })
      expect(whole.status).toBe(200)
      expect(whole.headers.get('accept-ranges')).toBe('bytes')
      expect(Buffer.from(await whole.arrayBuffer())).toEqual(recording)

      // AND: a ranged read is still a download the bucket's rules gate: without
      // the session the same Range header learns nothing of the file
      const anonymous = await fetch(url, { headers: { range: 'bytes=0-99' } })
      expect([401, 404]).toContain(anonymous.status)
      expect(anonymous.headers.get('content-range')).toBeNull()
    }
  )

  test(
    'APP-BUCKETS-CORE-012: a byte range that starts past the end of the file answers 416 with Content-Range bytes */N and no file bytes',
    { tag: ['@spec', '@domain:storage'] },
    async ({ page, startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a 10 000-byte recording export in the system bucket
      const server = await startServerWithSchema({
        name: 'call-archive',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin({ email: 'lea.martin@cabinet-roux.example' })
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'appel-client-2026-11-12.bin',
            mimeType: 'application/octet-stream',
            buffer: rangeFixture(10_000),
          },
        },
      })
      expect(upload.status(), await upload.text()).toBe(201)
      const { key } = (await upload.json()) as { readonly key: string }
      const session = await sessionHeaders(page)

      // WHEN: a client resuming a download asks for bytes the file does not have
      const beyond = await fetch(`${server.url}/api/buckets/system/files/${key}`, {
        headers: { ...session, range: 'bytes=20000-20999' },
      })

      // THEN: 416, the header naming the file's real size, and none of its bytes
      expect(beyond.status).toBe(416)
      expect(beyond.headers.get('content-range')).toBe('bytes */10000')
      const body = Buffer.from(await beyond.arrayBuffer())
      expect(body.includes(rangeFixture(10_000).subarray(0, 64))).toBe(false)

      // AND: the signed URL of the same file answers the same
      const signed = await request.post('/api/buckets/system/sign', { data: { path: key } })
      expect(signed.status(), await signed.text()).toBe(200)
      const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
      const signedBeyond = await fetch(signedUrl, { headers: { range: 'bytes=20000-20999' } })
      expect(signedBeyond.status).toBe(416)
      expect(signedBeyond.headers.get('content-range')).toBe('bytes */10000')
    }
  )

  test(
    'APP-BUCKETS-CORE-013: a signed URL answers a byte range with 206 the same way on S3 storage and on local storage',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      const recording = rangeFixture(10_000)
      const signedRead = async (): Promise<Response> => {
        const upload = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'appel-client-2026-11-12.bin',
              mimeType: 'application/octet-stream',
              buffer: recording,
            },
          },
        })
        expect(upload.status(), await upload.text()).toBe(201)
        const { key } = (await upload.json()) as { readonly key: string }
        const signed = await request.post('/api/buckets/system/sign', { data: { path: key } })
        expect(signed.status(), await signed.text()).toBe(200)
        const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
        return fetch(signedUrl, { headers: { range: 'bytes=4096-8191' } })
      }

      // GIVEN: the app on S3 storage (the test object store)
      await startServerWithSchema({
        name: 'call-archive',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin({ email: 'lea.martin@cabinet-roux.example' })

      // WHEN: a signed URL of a stored file is read with a Range header
      const onS3 = await signedRead()

      // THEN: 206 with exactly the asked bytes
      expect(onS3.status).toBe(206)
      expect(onS3.headers.get('content-range')).toBe('bytes 4096-8191/10000')
      expect(onS3.headers.get('accept-ranges')).toBe('bytes')
      expect(Buffer.from(await onS3.arrayBuffer())).toEqual(recording.subarray(4096, 8192))

      // GIVEN: the same app on local storage, in a folder of its own (a storage
      // provider is read at boot, so this boot is spawned)
      const folder = await mkdtemp(join(tmpdir(), 'sovrium-range-local-'))
      try {
        await startServerWithSchema(
          { name: 'call-archive', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          {
            mode: 'spawn',
            freshDatabase: true,
            env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: folder },
          }
        )
        await createAuthenticatedAdmin({ email: 'lea.martin@cabinet-roux.example' })

        // WHEN: the same ranged read of a signed URL
        const onLocal = await signedRead()

        // THEN: the same answer
        expect(onLocal.status).toBe(206)
        expect(onLocal.headers.get('content-range')).toBe('bytes 4096-8191/10000')
        expect(onLocal.headers.get('accept-ranges')).toBe('bytes')
        expect(Buffer.from(await onLocal.arrayBuffer())).toEqual(recording.subarray(4096, 8192))
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-BUCKETS-CORE-014: a video component playing a bucket attachment can jump to any moment: its seekable range covers the whole recording',
    { tag: ['@spec', '@domain:storage'] },
    async ({ page, startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a call log whose recordings are kept in a private bucket, a page
      // per call playing its recording, and one call with a 2.5-second recording
      await startServerWithSchema({
        name: 'call-archive',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'recordings',
            allowedMimeTypes: ['video/webm', 'audio/webm'],
            permissions: { upload: ['admin'], download: ['admin'], sign: ['admin'] },
          },
        ],
        tables: [
          {
            id: 1,
            name: 'calls',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'recording', type: 'single-attachment', bucket: 'recordings' },
            ],
            permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
          },
        ],
        pages: [
          {
            name: 'call',
            path: '/calls/:id',
            components: [
              {
                type: 'container',
                dataSource: { table: 'calls', mode: 'single', param: 'id' },
                children: [
                  {
                    type: 'video',
                    props: { id: 'player', src: '$record.recording', controls: true },
                  },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'lea.martin@cabinet-roux.example' })
      const upload = await request.post('/api/buckets/recordings/files', {
        multipart: {
          file: {
            name: 'appel-durand-2026-11-12.webm',
            mimeType: 'video/webm',
            buffer: await readFile(join(process.cwd(), 'specs/fixtures/audio/reunion-lundi.webm')),
          },
        },
      })
      expect(upload.status(), await upload.text()).toBe(201)
      const { key } = (await upload.json()) as { readonly key: string }
      const created = await request.post('/api/tables/calls/records', {
        data: { title: 'Appel Durand, devis toiture', recording: key },
      })
      expect(created.status(), await created.text()).toBe(201)
      const { id } = (await created.json()) as { readonly id: number | string }

      // WHEN: the call's page is opened and its player has read the recording's header
      await page.goto(`/calls/${String(id)}`)
      const player = page.locator('video')
      await expect(player).toHaveCount(1)
      await player.evaluate(
        (video: HTMLVideoElement) =>
          new Promise<void>((resolve) => {
            if (video.readyState >= 1) {
              resolve()
              return
            }
            video.addEventListener('loadedmetadata', () => resolve(), { once: true })
            video.load()
          })
      )

      // THEN: the browser can seek anywhere in the recording, not only at its start
      const seekable = await player.evaluate((video: HTMLVideoElement) => ({
        duration: video.duration,
        ranges: video.seekable.length,
        end: video.seekable.length > 0 ? video.seekable.end(video.seekable.length - 1) : 0,
      }))
      expect(seekable.ranges).toBeGreaterThan(0)
      expect(seekable.end).toBeGreaterThan(2)
      expect(seekable.end).toBeCloseTo(seekable.duration, 1)

      // AND: a jump to the 2-second mark lands there rather than snapping back to 0
      const landedAt = await player.evaluate(
        (video: HTMLVideoElement) =>
          new Promise<number>((resolve) => {
            video.addEventListener('seeked', () => resolve(video.currentTime), { once: true })
            video.currentTime = 2
          })
      )
      expect(landedAt).toBeGreaterThan(1.5)
    }
  )
})

/** A recording-sized buffer whose every byte depends on its position, so a wrong slice never matches. */
function rangeFixture(size: number): Buffer {
  const bytes = Buffer.alloc(size)
  for (let index = 0; index < size; index += 1) bytes[index] = (index * 31 + 7) % 251
  return bytes
}

/**
 * The browser context's session, as headers a plain `fetch` can carry: its
 * cookie, and its user agent, since a session is bound to the agent it was
 * opened from.
 */
async function sessionHeaders(page: Page): Promise<Record<string, string>> {
  const cookies = await page.context().cookies()
  return {
    cookie: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
    'user-agent': await page.evaluate(() => navigator.userAgent),
  }
}
