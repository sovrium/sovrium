/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  refusalOf,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
} from './staff-file-desk'
import {
  CHART_WORKBOOK,
  DATE_SERIAL_WORKBOOK,
  FORMULA_WORKBOOK,
  INLINE_STRING_WORKBOOK,
  inflatingWorkbook,
  NOT_A_ZIP,
  SHARED_STRING_WORKBOOK,
} from './xlsx-fixtures'

/**
 * E2E Tests for File Parse XLSX Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-PARSEXLSX
 *
 * These specs pin the CLOSED OOXML subset declared in
 * `src/domain/models/app/automations/actions/file/parse-xlsx.ts`: shared and
 * inline strings, numbers, booleans, `numFmt`-typed dates, and formulas read as
 * their cached value — with everything outside the subset refused by name.
 *
 * The workbooks are synthetic (see `./xlsx-fixtures`); they do not prove the
 * reader survives real Excel/LibreOffice output.
 */

/** One webhook-triggered automation whose single action is a `parseXlsx`. */
const webhookAutomation = (name: string, props: Record<string, unknown>) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    { name: 'parseWorkbook', type: 'file' as const, operator: 'parseXlsx' as const, props },
    respondWithStepOutput('{{steps.parseWorkbook}}'),
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-FILE-PARSEXLSX: Parse XLSX Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-001: Reads a workbook from a storage key, typing strings, numbers and booleans',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A workbook in storage whose first sheet mixes shared strings,
      // a number and a boolean, and an automation that parses it by key.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-xlsx-key',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { key: 'imports/contacts.xlsx', header: true },
              },
              respondWithStepOutput('{{steps.parseWorkbook}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const base64 = SHARED_STRING_WORKBOOK.slice(SHARED_STRING_WORKBOOK.indexOf(',') + 1)
      await storage.uploadFile(
        'imports/contacts.xlsx',
        Buffer.from(base64, 'base64'),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )

      // WHEN: The automation runs
      const response = await request.post('/api/automations/parse-xlsx-key/webhook', {})

      // THEN: The header row is lifted into `columns`, the remaining rows land
      // in `data`, and each cell carries its OOXML type — the number is a
      // number and the boolean is a boolean, not the strings "91.5"/"1".
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.columns).toEqual(['Name', 'Score', 'Active'])
      expect(body.output?.data).toBeInstanceOf(Array)
      expect(body.output?.data).toHaveLength(2)
      expect(body.output?.rowCount).toBe(2)
      expect(body.output?.data?.[0]?.[0]).toBe('Alice')
      expect(body.output?.data?.[0]?.[1]).toBe(91.5)
      expect(body.output?.data?.[0]?.[2]).toBe(true)
      expect(body.output?.data?.[1]?.[2]).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-002: Resolves inline strings, not only the shared-string table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A workbook whose cells use t="inlineStr" + <is><t> rather than
      // the shared-string table. Both spellings are legal OOXML and real
      // writers disagree on which they emit.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-inline',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { source: '{{trigger.data.workbook}}' },
              },
              respondWithStepOutput('{{steps.parseWorkbook}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The inline-string workbook is parsed
      const response = await request.post('/api/automations/parse-inline/webhook', {
        data: { workbook: INLINE_STRING_WORKBOOK },
      })

      // THEN: The inline text is returned, not an empty cell or a raw index
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data?.[0]).toEqual(['Product', 'Widget'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-003: A numFmt-styled serial reads as a date while the same bare serial stays a number',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Row 2 holds the SAME serial (45000) twice — once styled with
      // numFmtId=14, once bare. Nothing but the style separates a date from a
      // number in OOXML, which is where hand-rolled readers classically fail.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-dates',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { source: '{{trigger.data.workbook}}', header: true },
              },
              respondWithStepOutput('{{steps.parseWorkbook}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The workbook is parsed
      const response = await request.post('/api/automations/parse-dates/webhook', {
        data: { workbook: DATE_SERIAL_WORKBOOK },
      })

      // THEN: The styled cell renders as 2023-03-15 and the bare cell is still
      // the raw 45000. Both halves are load-bearing: a reader that ignores
      // styles yields 45000 twice, and one that date-converts every number
      // yields a date twice.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const [due, plain] = body.output?.data?.[0] ?? []
      expect(String(due)).toContain('2023-03-15')
      expect(plain).toBe(45_000)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-004: A formula cell yields its cached value, never a re-evaluation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: C2 is `<f>SUM(A2:B2)</f><v>99</v>` over A2=10, B2=20. Evaluating
      // the expression would give 30; the cached value is 99. Sovrium reads the
      // cache and does not implement a formula engine.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-formula',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { source: '{{trigger.data.workbook}}', header: true },
              },
              respondWithStepOutput('{{steps.parseWorkbook}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The workbook is parsed
      const response = await request.post('/api/automations/parse-formula/webhook', {
        data: { workbook: FORMULA_WORKBOOK },
      })

      // THEN: The cached 99 is returned — and explicitly NOT the 30 an
      // evaluator would compute, nor the formula text itself.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const row = body.output?.data?.[0] ?? []
      expect(row[0]).toBe(10)
      expect(row[1]).toBe(20)
      expect(row[2]).toBe(99)
      expect(row[2]).not.toBe(30)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-005: Selects a sheet by name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A two-sheet workbook where the SECOND sheet is requested by name
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-by-name',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { source: '{{trigger.data.workbook}}', sheet: 'Totals' },
              },
              respondWithStepOutput('{{steps.parseWorkbook}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/parse-by-name/webhook', {
        data: { workbook: SHARED_STRING_WORKBOOK },
      })

      // THEN: The named sheet's content is returned, not the first sheet's
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.sheetName).toBe('Totals')
      expect(body.output?.data?.[0]?.[0]).toBe('Region')
      expect(body.output?.data?.[1]?.[0]).toBe('North')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-006: Selects a sheet by zero-based index',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The same workbook, with the second sheet requested positionally.
      // Index 1 must be the SECOND sheet — an off-by-one returns 'Contacts'.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-by-index',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { source: '{{trigger.data.workbook}}', sheet: 1 },
              },
              respondWithStepOutput('{{steps.parseWorkbook}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/parse-by-index/webhook', {
        data: { workbook: SHARED_STRING_WORKBOOK },
      })

      // THEN: Index 1 resolves to the second sheet
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.sheetName).toBe('Totals')
      expect(body.output?.data?.[0]?.[0]).toBe('Region')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-007: Reports every sheet name in workbook order, so a second call can target one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A parse with no `sheet` prop at all
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-discover',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { source: '{{trigger.data.workbook}}' },
              },
              respondWithStepOutput('{{steps.parseWorkbook}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/parse-discover/webhook', {
        data: { workbook: SHARED_STRING_WORKBOOK },
      })

      // THEN: All sheets are listed in declared order and the FIRST was read —
      // this is the discovery half of the two-call "list then target" flow.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.sheetNames).toEqual(['Contacts', 'Totals'])
      expect(body.output?.sheetName).toBe('Contacts')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-008: Refuses an out-of-subset workbook by name rather than misparsing it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A workbook declaring a chart part. Its CELLS are perfectly
      // readable — a lenient reader would happily return 7 and drop the chart
      // silently. The closed subset exists precisely to refuse that.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-chart',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { source: '{{trigger.data.workbook}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/parse-chart/webhook', {
        data: { workbook: CHART_WORKBOOK },
      })

      // THEN: The run FAILS, naming the unsupported feature — and returns no
      // parsed data. A 200 carrying `data: [[7]]` is the exact silent
      // misparse this action is designed to make impossible.
      expect(response.status()).toBe(500)
      const body = await response.json()
      // The answer carries no step error, so the failure is read off the run.
      const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const parseStep = run.steps.find((s: { name: string }) => s.name === 'parseWorkbook')
      expect(parseStep?.status).toBe('failed')
      expect(String(run.error)).toMatch(/chart/i)
      expect(parseStep?.output?.data).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-009: Refuses a file that is not a ZIP container',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Bytes that are not an OOXML package at all — the everyday case
      // of a `.csv` or an HTML error page renamed to `.xlsx`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-garbage',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { source: '{{trigger.data.workbook}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/parse-garbage/webhook', {
        data: { workbook: NOT_A_ZIP },
      })

      // THEN: The run fails loudly instead of returning an empty sheet, which
      // would read downstream as "the file had no rows".
      //
      // The error must NAME the format problem. Asserting only "the run
      // failed" would pass against any failure whatsoever — including the
      // action not existing at all — and would prove nothing. The pattern
      // deliberately excludes "xlsx": the missing-handler message spells the
      // operator `file/parseXlsx`, so matching on it would be vacuous again.
      expect(response.status()).toBe(500)
      const body = await response.json()
      // The answer carries no step error, so the failure is read off the run.
      const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const parseStep = run.steps.find((s: { name: string }) => s.name === 'parseWorkbook')
      expect(parseStep?.status).toBe('failed')
      expect(String(run.error)).toMatch(/zip|ooxml|workbook|package|not a valid/i)
      expect(parseStep?.output?.data).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-010: A run someone started by hand reads no workbook a table field stores, by key, and a key nothing holds fails alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk reads the workbook at the key its
      // user types; Hugo's file is a workbook only an admin may read, and the
      // exports bucket holds the same workbook layout for the rota
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'parseXlsx',
          props: { key: '{{trigger.data.key}}', header: true },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const workbook = Buffer.from(SHARED_STRING_WORKBOOK.split(',')[1] ?? '', 'base64')
      const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      await seedStaffFiles(storage, executeQuery, {
        contract: { key: 'contracts/hugo-benali-review.xlsx', bytes: workbook, mimeType: xlsx },
        rota: { key: 'exports/rota-week-42.xlsx', bytes: workbook, mimeType: xlsx },
      })
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she reads Hugo's workbook by its key, then a key nothing holds
      const refused = await startFileDesk(request, { key: 'contracts/hugo-benali-review.xlsx' })
      const missing = await startFileDesk(request, { key: 'contracts/nobody-review.xlsx' })

      // THEN: both fail with Resource not found, word for word alike, and no row reaches her
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(refused.output?.['data']).toBeUndefined()

      // WHEN (control): she reads the rota workbook, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: 'exports/rota-week-42.xlsx' })

      // THEN (control): its rows are read
      expect(rota.status).toBe('completed')
      expect(Array.isArray(rota.output?.['data'])).toBe(true)
      expect((rota.output?.['data'] as unknown[]).length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-011: Refuses a workbook whose parts would inflate past the package limits, by name, before inflating it, and the server keeps answering',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an accounts-payable automation that reads the workbook a supplier
      // portal posts, and a bulk-import automation beside it on the same server
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'parse-supplier-invoices',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'parseWorkbook',
                type: 'file',
                operator: 'parseXlsx',
                props: { source: '{{trigger.data.workbook}}', header: true },
              },
            ],
          },
          webhookAutomation('parse-contacts-after-bomb', {
            source: '{{trigger.data.workbook}}',
            header: true,
          }),
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the posted workbook weighs a few kilobytes but its worksheet entry
      // declares several megabytes, about a thousand times what it occupies in
      // the package — the shape of a decompression bomb
      const bomb = inflatingWorkbook()
      expect(bomb.length).toBeLessThan(64 * 1024)
      const response = await request.post('/api/automations/parse-supplier-invoices/webhook', {
        data: { workbook: bomb },
      })

      // THEN: the run fails, the parse step failed and produced no rows, and the
      // error names the package limit it broke. Matching on "failed" alone would
      // pass against any failure; the named limit is what proves the directory
      // was checked before anything was inflated.
      expect(response.status()).toBe(500)
      const body = await response.json()
      const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const parseStep = run.steps.find((s: { name: string }) => s.name === 'parseWorkbook')
      expect(parseStep?.status).toBe('failed')
      expect(String(run.error)).toMatch(/expand|too large|limit/i)
      expect(parseStep?.output?.data).toBeUndefined()

      // AND (control): the server still answers, and an honest workbook posted
      // right after is read in full — the refusal cost the process nothing
      const health = await request.get('/api/health')
      expect(health.status()).toBe(200)
      const honest = await request.post('/api/automations/parse-contacts-after-bomb/webhook', {
        data: { workbook: SHARED_STRING_WORKBOOK },
      })
      expect(honest.status()).toBe(200)
      const honestBody = await honest.json()
      expect(honestBody.output?.columns).toEqual(['Name', 'Score', 'Active'])
      expect(honestBody.output?.rowCount).toBe(2)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  //
  // The nine @spec tests already use distinct automation names, so they merge
  // into a single boot with no renaming and no relaxed assertions. Both
  // refusal steps (-008, -009) expect a 500; they are individual webhook calls,
  // so a failing run does not abort the surrounding regression test.
  // ==========================================================================
  test(
    'APP-AUTOMATION-ACTION-FILE-PARSEXLSX-REGRESSION: an operator reads the supported OOXML subset with correct cell types and sheet targeting, and out-of-subset input is refused by name',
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
        name: 'parse-xlsx-regression-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          webhookAutomation('parse-xlsx-key', { key: 'imports/contacts.xlsx', header: true }),
          webhookAutomation('parse-inline', { source: '{{trigger.data.workbook}}' }),
          webhookAutomation('parse-dates', {
            source: '{{trigger.data.workbook}}',
            header: true,
          }),
          webhookAutomation('parse-formula', {
            source: '{{trigger.data.workbook}}',
            header: true,
          }),
          webhookAutomation('parse-by-name', {
            source: '{{trigger.data.workbook}}',
            sheet: 'Totals',
          }),
          webhookAutomation('parse-by-index', { source: '{{trigger.data.workbook}}', sheet: 1 }),
          webhookAutomation('parse-discover', { source: '{{trigger.data.workbook}}' }),
          webhookAutomation('parse-chart', { source: '{{trigger.data.workbook}}' }),
          webhookAutomation('parse-garbage', { source: '{{trigger.data.workbook}}' }),
          webhookAutomation('parse-bomb', { source: '{{trigger.data.workbook}}' }),
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-001: Reads a workbook from a storage key, typing strings, numbers and booleans', async () => {
        const base64 = SHARED_STRING_WORKBOOK.slice(SHARED_STRING_WORKBOOK.indexOf(',') + 1)
        await storage.uploadFile(
          'imports/contacts.xlsx',
          Buffer.from(base64, 'base64'),
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )

        const response = await request.post('/api/automations/parse-xlsx-key/webhook', {})
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.columns).toEqual(['Name', 'Score', 'Active'])
        expect(body.output?.data).toBeInstanceOf(Array)
        expect(body.output?.data).toHaveLength(2)
        expect(body.output?.rowCount).toBe(2)
        // Each cell carries its OOXML type: the number is a number and the
        // boolean is a boolean, not the strings "91.5" / "1".
        expect(body.output?.data?.[0]?.[0]).toBe('Alice')
        expect(body.output?.data?.[0]?.[1]).toBe(91.5)
        expect(body.output?.data?.[0]?.[2]).toBe(true)
        expect(body.output?.data?.[1]?.[2]).toBe(false)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-002: Resolves inline strings, not only the shared-string table', async () => {
        const response = await request.post('/api/automations/parse-inline/webhook', {
          data: { workbook: INLINE_STRING_WORKBOOK },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // The inline text, not an empty cell or a raw shared-string index.
        expect(body.output?.data?.[0]).toEqual(['Product', 'Widget'])
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-003: A numFmt-styled serial reads as a date while the same bare serial stays a number', async () => {
        const response = await request.post('/api/automations/parse-dates/webhook', {
          data: { workbook: DATE_SERIAL_WORKBOOK },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const [due, plain] = body.output?.data?.[0] ?? []
        // Both halves are load-bearing: a reader that ignores styles yields
        // 45000 twice, one that date-converts every number yields a date twice.
        expect(String(due)).toContain('2023-03-15')
        expect(plain).toBe(45_000)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-004: A formula cell yields its cached value, never a re-evaluation', async () => {
        const response = await request.post('/api/automations/parse-formula/webhook', {
          data: { workbook: FORMULA_WORKBOOK },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const row = body.output?.data?.[0] ?? []
        expect(row[0]).toBe(10)
        expect(row[1]).toBe(20)
        // The cached 99 — explicitly NOT the 30 an evaluator would compute.
        expect(row[2]).toBe(99)
        expect(row[2]).not.toBe(30)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-005: Selects a sheet by name', async () => {
        const response = await request.post('/api/automations/parse-by-name/webhook', {
          data: { workbook: SHARED_STRING_WORKBOOK },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.sheetName).toBe('Totals')
        expect(body.output?.data?.[0]?.[0]).toBe('Region')
        expect(body.output?.data?.[1]?.[0]).toBe('North')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-006: Selects a sheet by zero-based index', async () => {
        const response = await request.post('/api/automations/parse-by-index/webhook', {
          data: { workbook: SHARED_STRING_WORKBOOK },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // Index 1 must be the SECOND sheet — an off-by-one returns 'Contacts'.
        expect(body.output?.sheetName).toBe('Totals')
        expect(body.output?.data?.[0]?.[0]).toBe('Region')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-007: Reports every sheet name in workbook order, so a second call can target one', async () => {
        const response = await request.post('/api/automations/parse-discover/webhook', {
          data: { workbook: SHARED_STRING_WORKBOOK },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // The discovery half of the two-call "list then target" flow.
        expect(body.output?.sheetNames).toEqual(['Contacts', 'Totals'])
        expect(body.output?.sheetName).toBe('Contacts')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-008: Refuses an out-of-subset workbook by name rather than misparsing it', async () => {
        const response = await request.post('/api/automations/parse-chart/webhook', {
          data: { workbook: CHART_WORKBOOK },
        })
        // A 200 carrying `data: [[7]]` is the exact silent misparse the closed
        // subset exists to make impossible — the chart workbook's CELLS are
        // perfectly readable, so a lenient reader would return 7 and drop the
        // chart silently.
        expect(response.status()).toBe(500)
        const body = await response.json()
        // The answer carries no step error, so the failure is read off the run.
        const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const parseStep = run.steps.find((s: { name: string }) => s.name === 'parseWorkbook')
        expect(parseStep?.status).toBe('failed')
        expect(String(run.error)).toMatch(/chart/i)
        expect(parseStep?.output?.data).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-009: Refuses a file that is not a ZIP container', async () => {
        const response = await request.post('/api/automations/parse-garbage/webhook', {
          data: { workbook: NOT_A_ZIP },
        })
        expect(response.status()).toBe(500)
        const body = await response.json()
        // The answer carries no step error, so the failure is read off the run.
        // The error must NAME the format problem. "The run failed" alone would
        // pass against any failure, the action not existing included. The
        // pattern deliberately excludes "xlsx": the missing-handler message
        // spells the operator `file/parseXlsx`, so matching it would be vacuous.
        const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const parseStep = run.steps.find((s: { name: string }) => s.name === 'parseWorkbook')
        expect(parseStep?.status).toBe('failed')
        expect(String(run.error)).toMatch(/zip|ooxml|workbook|package|not a valid/i)
        expect(parseStep?.output?.data).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-011: Refuses a workbook whose parts would inflate past the package limits, and the server keeps answering', async () => {
        const response = await request.post('/api/automations/parse-bomb/webhook', {
          data: { workbook: inflatingWorkbook() },
        })
        expect(response.status()).toBe(500)
        const body = await response.json()
        const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const parseStep = run.steps.find((s: { name: string }) => s.name === 'parseWorkbook')
        expect(parseStep?.status).toBe('failed')
        expect(String(run.error)).toMatch(/expand|too large|limit/i)
        expect(parseStep?.output?.data).toBeUndefined()
        expect((await request.get('/api/health')).status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-PARSEXLSX-010: A run someone started by hand reads no workbook a table field stores, by key, and a key nothing holds fails alike', async () => {
        // GIVEN: the staff office, whose desk reads the workbook at the key its
        // user types; Hugo's file is a workbook only an admin may read, and the
        // exports bucket holds the same workbook layout for the rota
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'parseXlsx',
            props: { key: '{{trigger.data.key}}', header: true },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        const workbook = Buffer.from(SHARED_STRING_WORKBOOK.split(',')[1] ?? '', 'base64')
        const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        await seedStaffFiles(storage, executeQuery, {
          contract: { key: 'contracts/hugo-benali-review.xlsx', bytes: workbook, mimeType: xlsx },
          rota: { key: 'exports/rota-week-42.xlsx', bytes: workbook, mimeType: xlsx },
        })
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she reads Hugo's workbook by its key, then a key nothing holds
        const refused = await startFileDesk(request, { key: 'contracts/hugo-benali-review.xlsx' })
        const missing = await startFileDesk(request, { key: 'contracts/nobody-review.xlsx' })

        // THEN: both fail with Resource not found, word for word alike, and no row reaches her
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(refused.output?.['data']).toBeUndefined()

        // WHEN (control): she reads the rota workbook, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: 'exports/rota-week-42.xlsx' })

        // THEN (control): its rows are read
        expect(rota.status).toBe('completed')
        expect(Array.isArray(rota.output?.['data'])).toBe(true)
        expect((rota.output?.['data'] as unknown[]).length).toBeGreaterThan(0)
      })
    }
  )
})
