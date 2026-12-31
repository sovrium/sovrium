/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Advanced Storage Features
 *
 * Source: docs/user-stories/as-developer/buckets/advanced.md
 *
 * Validates that advanced storage capabilities (large file upload, quota enforcement)
 * are cohesive with the core storage API and require no separate configuration.
 */

test.describe('US-BUCKETS-ADVANCED: Advanced Storage Features via Core API', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-ADVANCED-001: large file upload uses the same endpoint as regular uploads',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A server with default bucket configuration and no special advanced config
      await startServerWithSchema({
        name: 'advanced-storage-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'uploads' }],
      })
      await createAuthenticatedUser()

      // WHEN: Uploading a file larger than 10MB via the standard file upload endpoint
      const largeBuffer = Buffer.alloc(11 * 1024 * 1024, 'L') // 11MB
      const response = await request.post('/api/buckets/uploads/files', {
        multipart: {
          file: {
            name: 'large-dataset.csv',
            mimeType: 'text/csv',
            buffer: largeBuffer,
          },
        },
      })

      // THEN: Upload succeeds with 201 using the same endpoint as regular uploads
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body).toHaveProperty('key')

      // AND: File exists in storage with non-empty content
      await storage.assertFileExists(body.key)
      const file = await storage.getFile(body.key)
      expect(file.content.length).toBeGreaterThan(0)

      // AND: The file can be downloaded via the same GET endpoint
      const download = await request.get(`/api/buckets/uploads/files/${body.key}`)
      expect(download.status()).toBe(200)
      expect(download.headers()['content-type']).toContain('text/csv')
    }
  )

  test(
    'APP-BUCKETS-ADVANCED-002: storage quota enforcement is transparent to the upload API',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A server with a storage quota configured via STORAGE_MAX_TOTAL_SIZE
      // (set to 2MB for testing purposes)
      await startServerWithSchema(
        {
          name: 'quota-enforcement-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'files' }],
        },
        { env: { STORAGE_MAX_TOTAL_SIZE: '2097152' } }
      )
      await createAuthenticatedUser()

      // WHEN: Uploading a file within quota via the standard upload endpoint
      const smallBuffer = Buffer.alloc(500 * 1024, 'S') // 500KB
      const withinQuota = await request.post('/api/buckets/files/files', {
        multipart: {
          file: {
            name: 'report.pdf',
            mimeType: 'application/pdf',
            buffer: smallBuffer,
          },
        },
      })

      // THEN: Upload within quota succeeds normally
      expect(withinQuota.status()).toBe(201)

      // AND: File exists in storage with non-empty content
      const withinBody = await withinQuota.json()
      await storage.assertFileExists(withinBody.key)
      const withinFile = await storage.getFile(withinBody.key)
      expect(withinFile.content.length).toBeGreaterThan(0)

      // WHEN: Uploading a file that would exceed the total quota
      const overflowBuffer = Buffer.alloc(2 * 1024 * 1024, 'O') // 2MB (exceeds 2MB quota)
      const exceedsQuota = await request.post('/api/buckets/files/files', {
        multipart: {
          file: {
            name: 'large-archive.zip',
            mimeType: 'application/zip',
            buffer: overflowBuffer,
          },
        },
      })

      // THEN: Upload exceeding quota returns 507 Insufficient Storage
      expect(exceedsQuota.status()).toBe(507)
      const errorBody = await exceedsQuota.json()
      expect(errorBody).toHaveProperty('error')
    }
  )

  test(
    'APP-BUCKETS-ADVANCED-003: storage env vars are validated at startup with descriptive errors',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A server configuration with an invalid STORAGE_MAX_FILE_SIZE value
      // (negative number is not a valid file size)
      const schema = {
        name: 'invalid-storage-config',
        auth: { strategies: [{ type: 'emailAndPassword' }] as const },
        buckets: [{ name: 'test' }],
      }

      // WHEN: The server starts with a negative STORAGE_MAX_FILE_SIZE
      // THEN: Startup fails with a descriptive error identifying the problematic env var
      await expect(
        startServerWithSchema(schema, {
          env: { STORAGE_MAX_FILE_SIZE: '-100' },
        })
      ).rejects.toThrow(/STORAGE_MAX_FILE_SIZE/)

      // WHEN: The server starts with a non-numeric STORAGE_MAX_TOTAL_SIZE
      // THEN: Startup fails with a descriptive error identifying the problematic env var
      await expect(
        startServerWithSchema(schema, {
          env: { STORAGE_MAX_TOTAL_SIZE: 'not-a-number' },
        })
      ).rejects.toThrow(/STORAGE_MAX_TOTAL_SIZE/)
    }
  )

  test(
    'APP-BUCKETS-ADVANCED-004: advanced features require no extra app schema configuration',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A minimal server with only a standard bucket definition
      // (no special "advanced" or "streaming" config properties)
      await startServerWithSchema({
        name: 'minimal-advanced-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'documents' }],
      })
      await createAuthenticatedUser()

      // WHEN: Using advanced storage features (large upload) with minimal config
      const mediumBuffer = Buffer.alloc(5 * 1024 * 1024, 'M') // 5MB
      const response = await request.post('/api/buckets/documents/files', {
        multipart: {
          file: {
            name: 'presentation.pptx',
            mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            buffer: mediumBuffer,
          },
        },
      })

      // THEN: Advanced features work with no additional configuration
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body).toHaveProperty('key')
      expect(body.key).toBeTruthy()

      // AND: File exists in storage with non-empty content
      await storage.assertFileExists(body.key)
      const file = await storage.getFile(body.key)
      expect(file.content.length).toBeGreaterThan(0)
    }
  )

  // ── @regression test ──────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-ADVANCED-REGRESSION: advanced storage features work end-to-end via core API',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A server with standard bucket configuration
      await startServerWithSchema({
        name: 'advanced-regression-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'uploads' }],
      })
      await createAuthenticatedUser()

      await test.step('APP-BUCKETS-ADVANCED-001: large file upload uses the same endpoint as regular uploads', async () => {
        const largeBuffer = Buffer.alloc(11 * 1024 * 1024, 'L')
        const response = await request.post('/api/buckets/uploads/files', {
          multipart: {
            file: {
              name: 'large-file.bin',
              mimeType: 'application/octet-stream',
              buffer: largeBuffer,
            },
          },
        })
        expect(response.status()).toBe(201)
        const body = await response.json()
        expect(body).toHaveProperty('key')

        // Storage round-trip readback
        await storage.assertFileExists(body.key)
        const file = await storage.getFile(body.key)
        expect(file.content.length).toBeGreaterThan(0)
      })

      await test.step('APP-BUCKETS-ADVANCED-002: storage quota enforcement is transparent', async () => {
        // Upload within normal operation succeeds
        const normalBuffer = Buffer.alloc(1024 * 1024, 'N')
        const response = await request.post('/api/buckets/uploads/files', {
          multipart: {
            file: {
              name: 'normal-file.bin',
              mimeType: 'application/octet-stream',
              buffer: normalBuffer,
            },
          },
        })
        expect(response.status()).toBe(201)

        // Storage round-trip readback
        const body = await response.json()
        await storage.assertFileExists(body.key)
        const file = await storage.getFile(body.key)
        expect(file.content.length).toBeGreaterThan(0)
      })

      await test.step('APP-BUCKETS-ADVANCED-003: storage env vars are validated at startup', async () => {
        // Invalid STORAGE_MAX_FILE_SIZE rejected at startup
        await expect(
          startServerWithSchema(
            {
              name: 'invalid-env-regression',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              buckets: [{ name: 'uploads' }],
            },
            { env: { STORAGE_MAX_FILE_SIZE: '-100' } }
          )
        ).rejects.toThrow(/STORAGE_MAX_FILE_SIZE/)
      })

      await test.step('APP-BUCKETS-ADVANCED-004: no extra app schema configuration needed', async () => {
        // Standard bucket config supports advanced features
        const mediumBuffer = Buffer.alloc(5 * 1024 * 1024, 'M')
        const response = await request.post('/api/buckets/uploads/files', {
          multipart: {
            file: {
              name: 'medium-file.bin',
              mimeType: 'application/octet-stream',
              buffer: mediumBuffer,
            },
          },
        })
        expect(response.status()).toBe(201)

        // Storage round-trip readback
        const body = await response.json()
        await storage.assertFileExists(body.key)
        const file = await storage.getFile(body.key)
        expect(file.content.length).toBeGreaterThan(0)
      })
    }
  )
})
