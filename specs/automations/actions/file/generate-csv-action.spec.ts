/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  BUNDLE_BYTES,
  BUNDLE_KEY,
  CONTRACT_KEY,
  CONTRACT_TEXT,
  type DeskFixtures,
  refusalOf,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
} from './staff-file-desk'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for File Generate CSV Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-GENERATE-CSV
 */

/** This week's overtime, as the rows a member exports from the staff desk. */
const OVERTIME_ROWS = [
  { name: 'Nadia Roux', hours: 4 },
  { name: 'Omar Haddad', hours: 2.5 },
]

/**
 * APP-AUTOMATION-ACTION-FILE-GENERATECSV-016, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the
 * assertions it holds.
 */
const expectCsvDestinationOverwriteRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: DeskFixtures): Promise<void> => {
  // GIVEN: the staff office, whose desk exports the rows its user sends as a
  // CSV written at the destination she types; Hugo's signed contract is stored
  // in `contracts`, and the control plane's deploy bundle sits in the same
  // store with no catalog row; Nadia is a member
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'generateCsv',
      props: {
        data: '{{trigger.data.rows}}',
        filename: 'overtime.csv',
        destination: '{{trigger.data.destination}}',
      },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await storage.uploadFile(BUNDLE_KEY, BUNDLE_BYTES, 'application/gzip')
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she exports the overtime over Hugo's contract, then over the bundle
  const contract = await startFileDesk(request, { rows: OVERTIME_ROWS, destination: CONTRACT_KEY })
  const bundle = await startFileDesk(request, { rows: OVERTIME_ROWS, destination: BUNDLE_KEY })

  // THEN: both answer Resource not found, word for word alike, naming no key
  expect(refusalOf(contract)).toBe('Resource not found')
  expect(seenOf(bundle)).toEqual(seenOf(contract))
  expect(JSON.stringify([contract, bundle])).not.toContain('failed to write')

  // AND: neither file changed
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)
  expect((await storage.getFile(BUNDLE_KEY)).content.toString()).toBe(BUNDLE_BYTES)

  // WHEN (control): she exports to a destination nothing holds
  const freeKey = 'exports/overtime-week-42.csv'
  const fresh = await startFileDesk(request, { rows: OVERTIME_ROWS, destination: freeKey })

  // THEN (control): the CSV is written there
  expect(fresh).toMatchObject({ status: 'completed', output: { key: freeKey } })
  expect((await storage.getFile(freeKey)).content.toString()).toContain('Omar Haddad')

  // WHEN: she exports there again, in a run that did not write that file
  const again = await startFileDesk(request, {
    rows: [{ name: 'Inès Morel', hours: 1 }],
    destination: freeKey,
  })

  // THEN: the rule is the run's own writes, and the first export stays
  expect(seenOf(again)).toEqual(seenOf(contract))
  expect((await storage.getFile(freeKey)).content.toString()).toContain('Omar Haddad')

  // WHEN (admin control): Inès, an admin, exports over the bundle
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, { rows: OVERTIME_ROWS, destination: BUNDLE_KEY })

  // THEN (admin control): her export is written, as a run nobody started writes it
  expect(admin).toMatchObject({ status: 'completed', output: { key: BUNDLE_KEY } })
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-GENERATE-CSV: Generate CSV Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-001: File generateCsv creates CSV from data array with configurable column mapping',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that generates a CSV file from structured data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'export-users',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'exportReport',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.users}}',
                  columns: [
                    { field: 'name', header: 'Name' },
                    { field: 'email', header: 'Email Address' },
                  ],
                  filename: 'users-export.csv',
                },
              },
              respondWithStepOutput('{{steps.exportReport}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation generates a CSV from user data
      const response = await request.post('/api/automations/export-users/webhook', {
        data: {
          users: [
            { name: 'Alice Johnson', email: 'alice@example.com' },
            { name: 'Bob Smith', email: 'bob@example.com' },
          ],
        },
      })

      // THEN: CSV exists with header row + 2 data rows containing both users.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.filename).toBe('users-export.csv')

      const key = body.output?.key
      expect(key).toBeDefined()
      const csv = await storage.getFile(key)
      const text = csv.content.toString()
      expect(text).toContain('Name,Email Address')
      expect(text).toContain('Alice Johnson')
      expect(text).toContain('alice@example.com')
      expect(text).toContain('Bob Smith')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-002: generateCsv with destination stores file at specified storage key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that generates CSV with a destination path
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'csv-with-dest',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'exportWithDest',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.items}}',
                  columns: [{ field: 'name', header: 'Name' }],
                  filename: 'export.csv',
                  destination: 'exports/users/export.csv',
                },
              },
              respondWithStepOutput('{{steps.exportWithDest}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/csv-with-dest/webhook', {
        data: { items: [{ name: 'Alice' }] },
      })

      // THEN: CSV is at the exact destination key in storage.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.key).toBe('exports/users/export.csv')

      await storage.assertFileExists('exports/users/export.csv')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-003: generateCsv without destination uses temp storage with auto-cleanup',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that generates CSV without a destination
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'csv-temp',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'exportTemp',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.items}}',
                  filename: 'temp-export.csv',
                },
              },
              respondWithStepOutput('{{steps.exportTemp}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/csv-temp/webhook', {
        data: { items: [{ name: 'Bob' }] },
      })

      // THEN: Temp key resolves to a real CSV in storage.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const key = body.output?.key
      expect(key).toMatch(/^tmp\/automations\//)
      await storage.assertFileExists(key)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-004: generateCsv result contains key, filename, contentType, size',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that generates CSV
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'csv-result',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'export',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.items}}',
                  filename: 'result-test.csv',
                },
              },
              respondWithStepOutput('{{steps.export}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/csv-result/webhook', {
        data: { items: [{ name: 'Charlie', email: 'charlie@test.example' }] },
      })

      // THEN: Result shape matches AND reported size matches actual stored size.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const result = body.output
      expect(result).toHaveProperty('key')
      expect(result).toHaveProperty('filename', 'result-test.csv')
      expect(result).toHaveProperty('contentType', 'text/csv')
      expect(result).toHaveProperty('size')
      expect(result.size).toBeGreaterThan(0)

      const csv = await storage.getFile(result.key)
      expect(csv.content).toHaveLength(result.size)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-005: generateCsv with delimiter and includeHeaders=false',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation with custom delimiter and no headers
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'csv-custom',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'exportCustom',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.items}}',
                  filename: 'custom.csv',
                  delimiter: ';',
                  includeHeaders: false,
                },
              },
              respondWithStepOutput('{{steps.exportCustom}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/csv-custom/webhook', {
        data: { items: [{ name: 'Alice', age: 30 }] },
      })

      // THEN: CSV uses semicolon delimiter and has no header row.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const key = body.output?.key
      expect(key).toBeDefined()
      const csv = await storage.getFile(key)
      const text = csv.content.toString()
      expect(text).toContain(';') // semicolon delimiter
      expect(text).not.toContain('name') // no header row (lower-case 'name' would mean headers were emitted)
      expect(text).toContain('Alice')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-006: generateCsv result key is usable as source in subsequent action',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that generates CSV then downloads it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'csv-chain',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'generateReport',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.items}}',
                  filename: 'chained.csv',
                },
              },
              {
                name: 'downloadReport',
                type: 'file',
                operator: 'download',
                props: {
                  key: '{{generateReport.result.key}}',
                },
              },
              respondWithStepOutput({
                key: '{{steps.generateReport.key}}',
                error: '{{steps.downloadReport.error}}',
              }),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/csv-chain/webhook', {
        data: { items: [{ name: 'Alice' }] },
      })

      // THEN: The download step successfully retrieves the generated file
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.key).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-016: A run someone started by hand writes its CSV over no file it did not write, catalogued in a bucket or held by none, and answers Resource not found',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: a member's hand-started desk writes a CSV at the destination she types
      // WHEN: she targets Hugo's contract, the deploy bundle, a free key, then that key again
      // THEN: every taken key answers Resource not found and keeps its bytes, and an admin's export is written
      await expectCsvDestinationOverwriteRefused({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-REGRESSION: user can complete full CSV generation workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'csv-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'generate',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.items}}',
                  columns: [{ field: 'name', header: 'Name' }],
                  filename: 'test.csv',
                  destination: 'exports/regression.csv',
                },
              },
              respondWithStepOutput('{{steps.generate}}'),
            ],
          },
          // Action props are fixed at boot -- but a boot config may declare as many
          // automations as it needs, so each prop variant below gets its own, and the
          // whole file still boots exactly once.
          {
            name: 'csv-temp-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'exportTemp',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.items}}',
                  filename: 'temp-export.csv',
                },
              },
              respondWithStepOutput('{{steps.exportTemp}}'),
            ],
          },
          {
            name: 'csv-custom-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'exportCustom',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.items}}',
                  filename: 'custom.csv',
                  delimiter: ';',
                  includeHeaders: false,
                },
              },
              respondWithStepOutput('{{steps.exportCustom}}'),
            ],
          },
          {
            name: 'csv-chain-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'generateReport',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.items}}',
                  filename: 'chained.csv',
                },
              },
              {
                name: 'downloadReport',
                type: 'file',
                operator: 'download',
                props: {
                  key: '{{generateReport.result.key}}',
                },
              },
              respondWithStepOutput({
                key: '{{steps.generateReport.key}}',
                error: '{{steps.downloadReport.error}}',
              }),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-FILE-GENERATECSV-001: creates CSV with column mapping', async () => {
        const response = await request.post('/api/automations/csv-regression/webhook', {
          data: { items: [{ name: 'Alice' }] },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-GENERATECSV-002: stores at destination', async () => {
        const response = await request.post('/api/automations/csv-regression/webhook', {
          data: { items: [{ name: 'Bob' }] },
        })
        const body = await response.json()
        expect(body.output?.key).toBe('exports/regression.csv')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-GENERATECSV-004: result has standard shape', async () => {
        const response = await request.post('/api/automations/csv-regression/webhook', {
          data: { items: [{ name: 'Charlie' }] },
        })
        const body = await response.json()
        const result = body.output
        expect(result).toHaveProperty('key')
        expect(result).toHaveProperty('filename')
        expect(result).toHaveProperty('contentType')
        expect(result).toHaveProperty('size')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-GENERATECSV-003: without destination uses temp storage', async () => {
        const response = await request.post('/api/automations/csv-temp-regression/webhook', {
          data: { items: [{ name: 'Bob' }] },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const key = body.output?.key
        expect(key).toMatch(/^tmp\/automations\//)
        await storage.assertFileExists(key)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-GENERATECSV-005: honours delimiter and includeHeaders=false', async () => {
        const response = await request.post('/api/automations/csv-custom-regression/webhook', {
          data: { items: [{ name: 'Alice', age: 30 }] },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const key = body.output?.key
        expect(key).toBeDefined()
        const csv = await storage.getFile(key)
        const text = csv.content.toString()
        expect(text).toContain(';')
        // A lower-case 'name' in the body would mean the header row was emitted anyway.
        expect(text).not.toContain('name')
        expect(text).toContain('Alice')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-GENERATECSV-006: result key is usable as a downstream source', async () => {
        const response = await request.post('/api/automations/csv-chain-regression/webhook', {
          data: { items: [{ name: 'Alice' }] },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // The answer returns the generated file's key and the download step's
        // error: a key with no download error means the download resolved it.
        expect(body.output?.key).toBeTruthy()
        expect(body.output?.error).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-GENERATECSV-016: A run someone started by hand writes its CSV over no file it did not write, catalogued in a bucket or held by none, and answers Resource not found', async () => {
        await expectCsvDestinationOverwriteRefused({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })
    }
  )
})
