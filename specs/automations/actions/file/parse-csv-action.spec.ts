/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput, webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
import {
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
 * E2E Tests for File Parse CSV Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-PARSECSV
 */

test.describe('US-AUTOMATIONS-ACTIONS-FILE-PARSECSV: Parse CSV Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-001: Reads CSV from storage key, returns structured data array',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that uploads a CSV then parses it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-csv',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/data.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Parsing a CSV file from storage
      const csvContent = btoa('name,email\nAlice,alice@example.com\nBob,bob@example.com')
      const response = await request.post('/api/automations/parse-csv/webhook', {
        data: {
          csvData: `data:text/csv;base64,${csvContent}`,
        },
      })

      // THEN: Structured data array is returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data).toBeInstanceOf(Array)
      expect(body.output?.data.length).toBe(2)
      expect(body.output?.data[0]).toHaveProperty('name')
      expect(body.output?.data[0]).toHaveProperty('email')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-002: Custom columns maps CSV columns to object keys',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation with custom column mapping
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-custom-cols',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/custom.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: {
                  key: '{{steps.upload.key}}',
                  columns: [
                    { index: 0, name: 'fullName' },
                    { index: 1, name: 'emailAddress' },
                  ],
                },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Parsing with custom column mapping
      const csvContent = btoa('Alice,alice@example.com\nBob,bob@example.com')
      const response = await request.post('/api/automations/parse-custom-cols/webhook', {
        data: {
          csvData: `data:text/csv;base64,${csvContent}`,
        },
      })

      // THEN: Data uses custom column names
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data[0]).toHaveProperty('fullName')
      expect(body.output?.data[0]).toHaveProperty('emailAddress')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-003: skipRows skips header/metadata rows',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that skips metadata rows
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-skip-rows',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/with-metadata.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: {
                  key: '{{steps.upload.key}}',
                  skipRows: 1,
                },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Parsing with the single metadata line skipped. `skipRows` drops
      // leading lines and NOTHING else — the header row underneath is still
      // consumed as a header (see PARSECSV-013), so skipping a preamble does
      // not switch the output shape to `col0`/`col1`.
      const csvContent = btoa(
        'Report: Users Export\nname,email\nAlice,alice@example.com\nBob,bob@example.com'
      )
      const response = await request.post('/api/automations/parse-skip-rows/webhook', {
        data: {
          csvData: `data:text/csv;base64,${csvContent}`,
        },
      })

      // THEN: Only data rows are returned, keyed by the header row.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data.length).toBe(2)
      expect(body.output?.data[0].name).toBe('Alice')
      expect(body.output?.data[1].email).toBe('bob@example.com')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-004: Custom delimiter parses semicolon/tab files',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation with a semicolon delimiter
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-semicolon',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/semicolon.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: {
                  key: '{{steps.upload.key}}',
                  delimiter: ';',
                },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Parsing a semicolon-delimited file
      const csvContent = btoa('name;email\nAlice;alice@example.com\nBob;bob@example.com')
      const response = await request.post('/api/automations/parse-semicolon/webhook', {
        data: {
          csvData: `data:text/csv;base64,${csvContent}`,
        },
      })

      // THEN: Data is parsed correctly with semicolon delimiter
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data.length).toBe(2)
      expect(body.output?.data[0].name).toBe('Alice')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-005: Result data usable in subsequent record batchCreate',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that parses CSV and creates records
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'import-csv',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'imports/contacts.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              {
                name: 'createRecords',
                type: 'record',
                operator: 'batchCreate',
                props: {
                  table: 'contacts',
                  records: '{{steps.parseCsv.data}}',
                },
              },
              respondWithStepOutput('{{steps.createRecords}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Importing CSV data as records
      const csvContent = btoa('name,email\nAlice,alice@example.com\nBob,bob@example.com')
      const response = await request.post('/api/automations/import-csv/webhook', {
        data: {
          csvData: `data:text/csv;base64,${csvContent}`,
        },
      })

      // THEN: Records are created from parsed CSV data
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.created).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-014: A run someone started by hand parses no file a table field stores, by key, and a key nothing holds fails alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk reads the spreadsheet at the key its
      // user types; Hugo's file is his pay history, which only an admin reads
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'parseCsv',
          props: { key: '{{trigger.data.key}}' },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery, {
        contract: {
          key: 'contracts/hugo-benali-pay.csv',
          bytes: 'month,gross\n2026-09,5100\n2026-10,5100\n',
          mimeType: 'text/csv',
        },
        rota: { bytes: 'day,staff\nLundi,Nadia\nMardi,Inès\n', mimeType: 'text/csv' },
      })
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she reads Hugo's pay history by its key, then a key nothing holds
      const refused = await startFileDesk(request, { key: 'contracts/hugo-benali-pay.csv' })
      const missing = await startFileDesk(request, { key: MISSING_KEY })

      // THEN: both answer Resource not found, word for word alike, and no row reaches her
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(JSON.stringify(refused)).not.toContain('5100')

      // WHEN (control): she reads this week's rota, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: ROTA_KEY })

      // THEN (control): its rows are read
      expect(rota).toMatchObject({
        status: 'completed',
        output: {
          data: [
            { day: 'Lundi', staff: 'Nadia' },
            { day: 'Mardi', staff: 'Inès' },
          ],
        },
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-PARSECSV-REGRESSION: user can complete full CSV parse workflow',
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
        tables: [
          {
            name: 'imports',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'email', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'parsecsv-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'regression/test.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseBasic',
                type: 'file',
                operator: 'parseCsv',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              {
                name: 'createRecords',
                type: 'record',
                operator: 'batchCreate',
                props: {
                  table: 'imports',
                  records: '{{steps.parseBasic.data}}',
                },
              },
            ],
          },
          // Only the ACTION PROPS are boot-fixed; the CSV body arrives per-request on
          // `trigger.data`. So each prop variant gets its own automation here, and each
          // step below feeds it whatever CSV that variant needs -- one boot, no re-boot.
          {
            name: 'parse-custom-cols-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'regression/custom-cols.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: {
                  key: '{{steps.upload.key}}',
                  columns: [
                    { index: 0, name: 'fullName' },
                    { index: 1, name: 'emailAddress' },
                  ],
                },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
          {
            name: 'parse-skip-rows-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'regression/with-metadata.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: {
                  key: '{{steps.upload.key}}',
                  skipRows: 1,
                },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
          {
            name: 'parse-semicolon-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.csvData}}',
                  path: 'regression/semicolon.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: {
                  key: '{{steps.upload.key}}',
                  delimiter: ';',
                },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Regression chain: upload → parseBasic → createRecords. `body.output` is
      // `createRecords`'s output. Step 001 targets `parseBasic.data` via the
      // runs detail endpoint (DEC-021); step 005 happens to match `createRecords`.

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-001: parse returns structured data', async () => {
        const csvContent = btoa('name,email\nAlice,alice@test.example')
        const response = await request.post('/api/automations/parsecsv-regression/webhook', {
          data: {
            csvData: `data:text/csv;base64,${csvContent}`,
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const parseStep = detail.steps.find((s: { name: string }) => s.name === 'parseBasic')
        expect(parseStep?.output?.data).toBeInstanceOf(Array)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-005: parsed data creates records', async () => {
        const csvContent = btoa('name,email\nBob,bob@test.example')
        const response = await request.post('/api/automations/parsecsv-regression/webhook', {
          data: {
            csvData: `data:text/csv;base64,${csvContent}`,
          },
        })
        expect([200, 202]).toContain(response.status())
        const body = await webhookAnswerWithRunOutput(request, response)
        expect(body.output?.created).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-002: custom columns map CSV columns to object keys', async () => {
        const csvContent = btoa('Alice,alice@example.com\nBob,bob@example.com')
        const response = await request.post(
          '/api/automations/parse-custom-cols-regression/webhook',
          {
            data: {
              csvData: `data:text/csv;base64,${csvContent}`,
            },
          }
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.data[0]).toHaveProperty('fullName')
        expect(body.output?.data[0]).toHaveProperty('emailAddress')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-003: skipRows skips leading metadata rows', async () => {
        // `skipRows` drops leading lines and NOTHING else -- the header row underneath is
        // still consumed as a header (PARSECSV-013), so the output stays name/email-keyed.
        const csvContent = btoa(
          'Report: Users Export\nname,email\nAlice,alice@example.com\nBob,bob@example.com'
        )
        const response = await request.post('/api/automations/parse-skip-rows-regression/webhook', {
          data: {
            csvData: `data:text/csv;base64,${csvContent}`,
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.data.length).toBe(2)
        expect(body.output?.data[0].name).toBe('Alice')
        expect(body.output?.data[1].email).toBe('bob@example.com')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-004: custom delimiter parses semicolon files', async () => {
        const csvContent = btoa('name;email\nAlice;alice@example.com\nBob;bob@example.com')
        const response = await request.post('/api/automations/parse-semicolon-regression/webhook', {
          data: {
            csvData: `data:text/csv;base64,${csvContent}`,
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.data.length).toBe(2)
        expect(body.output?.data[0].name).toBe('Alice')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSECSV-014: A run someone started by hand parses no file a table field stores, by key, and a key nothing holds fails alike', async () => {
        // GIVEN: the staff office, whose desk reads the spreadsheet at the key its
        // user types; Hugo's file is his pay history, which only an admin reads
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'parseCsv',
            props: { key: '{{trigger.data.key}}' },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery, {
          contract: {
            key: 'contracts/hugo-benali-pay.csv',
            bytes: 'month,gross\n2026-09,5100\n2026-10,5100\n',
            mimeType: 'text/csv',
          },
          rota: { bytes: 'day,staff\nLundi,Nadia\nMardi,Inès\n', mimeType: 'text/csv' },
        })
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she reads Hugo's pay history by its key, then a key nothing holds
        const refused = await startFileDesk(request, { key: 'contracts/hugo-benali-pay.csv' })
        const missing = await startFileDesk(request, { key: MISSING_KEY })

        // THEN: both answer Resource not found, word for word alike, and no row reaches her
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(JSON.stringify(refused)).not.toContain('5100')

        // WHEN (control): she reads this week's rota, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: ROTA_KEY })

        // THEN (control): its rows are read
        expect(rota).toMatchObject({
          status: 'completed',
          output: {
            data: [
              { day: 'Lundi', staff: 'Nadia' },
              { day: 'Mardi', staff: 'Inès' },
            ],
          },
        })
      })
    }
  )
})
