/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  CONTRACT_KEY,
  MISSING_KEY,
  ROTA_KEY,
  refusalOf,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
} from './staff-file-desk'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for File Get Metadata Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-GETMETADATA
 */

test.describe('US-AUTOMATIONS-ACTIONS-FILE-GETMETADATA: Get Metadata Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-GETMETADATA-001: Returns file info without downloading content',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that uploads a file then retrieves its metadata
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'get-metadata',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'docs/readme.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'getMetadata',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              respondWithStepOutput('{{steps.getMetadata}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Retrieving metadata for the uploaded file
      const response = await request.post('/api/automations/get-metadata/webhook', {
        data: {
          fileData: 'data:text/plain;base64,SGVsbG8gV29ybGQ=',
        },
      })

      // THEN: Metadata is returned without file content
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.key).toBeDefined()
      expect(body.output?.contentType).toBe('text/plain')
      expect(body.output?.size).toBeGreaterThan(0)
      expect(body.output?.content).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-GETMETADATA-002: Nonexistent key returns error',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that retrieves metadata for a nonexistent key
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'metadata-missing',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'getMetadata',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: 'nonexistent/file.txt',
                },
              },
              respondWithStepOutput('{{steps.getMetadata}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Retrieving metadata for a nonexistent key
      const response = await request.post('/api/automations/metadata-missing/webhook', { data: {} })

      // THEN: An error is returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-GETMETADATA-003: A run someone started by hand reads no metadata of a file a table field stores, by key, and a key nothing holds answers alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk looks up the file at the key its
      // user types; Nadia is a member, who may not read the staff table
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'getMetadata',
          props: { key: '{{trigger.data.key}}' },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she looks up Hugo's contract key, then a key nothing holds
      const refused = await startFileDesk(request, { key: CONTRACT_KEY })
      const missing = await startFileDesk(request, { key: MISSING_KEY })

      // THEN: both answer Resource not found, word for word alike, with no size
      // and no type that would tell her a file is there
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(refused.output?.['size']).toBeUndefined()
      expect(refused.output?.['contentType']).toBeUndefined()

      // WHEN (control): she looks up this week's rota, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: ROTA_KEY })

      // THEN (control): its size and type are read
      expect(rota.status).toBe('completed')
      expect(rota.output?.['contentType']).toBe('text/plain')
      expect(Number(rota.output?.['size'])).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-GETMETADATA-REGRESSION: user can complete full getMetadata workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      executeQuery,
      createAuthenticatedMember,
    }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'metadata-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'metadata-test/file.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'getMetadata',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              respondWithStepOutput('{{steps.getMetadata}}'),
            ],
          },
          // A second automation in the SAME boot config. Action props are indeed fixed at
          // boot, but nothing stops declaring a second automation whose props differ --
          // which is what makes this branch reachable with no re-boot.
          {
            name: 'metadata-missing-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'getMetadata',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: 'regression/nonexistent-metadata.txt',
                },
              },
              respondWithStepOutput('{{steps.getMetadata}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-FILE-GETMETADATA-001: returns metadata without content', async () => {
        const response = await request.post('/api/automations/metadata-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,bWV0YQ==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.size).toBeGreaterThan(0)
        expect(body.output?.content).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-GETMETADATA-002: nonexistent key returns error', async () => {
        const response = await request.post(
          '/api/automations/metadata-missing-regression/webhook',
          {
            data: {},
          }
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeDefined()
        // A miss must not report a size -- that would read as a real 0-byte object.
        expect(body.output?.size).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-GETMETADATA-003: A run someone started by hand reads no metadata of a file a table field stores, by key, and a key nothing holds answers alike', async () => {
        // GIVEN: the staff office, whose desk looks up the file at the key its
        // user types; Nadia is a member, who may not read the staff table
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'getMetadata',
            props: { key: '{{trigger.data.key}}' },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she looks up Hugo's contract key, then a key nothing holds
        const refused = await startFileDesk(request, { key: CONTRACT_KEY })
        const missing = await startFileDesk(request, { key: MISSING_KEY })

        // THEN: both answer Resource not found, word for word alike, with no size
        // and no type that would tell her a file is there
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(refused.output?.['size']).toBeUndefined()
        expect(refused.output?.['contentType']).toBeUndefined()

        // WHEN (control): she looks up this week's rota, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: ROTA_KEY })

        // THEN (control): its size and type are read
        expect(rota.status).toBe('completed')
        expect(rota.output?.['contentType']).toBe('text/plain')
        expect(Number(rota.output?.['size'])).toBeGreaterThan(0)
      })
    }
  )
})
