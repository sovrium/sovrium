/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for the Document Generate XLSX Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-XLSX
 *
 * The writer emits the minimal OOXML part set described in
 * `src/domain/models/app/automations/actions/document/generate-xlsx.ts`.
 *
 * Note what a round-trip does and does not prove: `generateXlsx` -> `parseXlsx` green means the
 * pair agrees with ITSELF. It says nothing about whether Excel can open the result. Only a
 * genuine third-party consumer can establish that.
 */

/** A one-step export config in YAML: the removed `file` spelling, or its `document` replacement. */
const exportConfig = (type: 'file' | 'document'): string =>
  [
    'name: exports-app',
    'automations:',
    '  - name: export-contacts',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: export',
    `        type: ${type}`,
    '        operator: generateXlsx',
    '        props:',
    "          data: '{{trigger.data.items}}'",
    type === 'file'
      ? "          filename: 'contacts.xlsx'\n          destination: 'exports/contacts.xlsx'"
      : "          output: { filename: 'contacts.xlsx', key: 'exports/contacts.xlsx' }",
  ].join('\n')

test.describe('US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-XLSX: Generate XLSX Action', () => {
  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-001: Writes a real OOXML package at the requested output key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation exporting rows to an explicit storage key
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'xlsx-dest',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'export',
                type: 'document',
                operator: 'generateXlsx',
                props: {
                  data: '{{trigger.data.items}}',
                  output: { filename: 'contacts.xlsx', key: 'exports/contacts.xlsx' },
                },
              },
              respondWithStepOutput('{{steps.export}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/xlsx-dest/webhook', {
        data: { items: [{ name: 'Alice', score: 91.5 }] },
      })

      // THEN: The stored bytes are an OOXML package, not a CSV with an .xlsx
      // name. Entry names sit UNCOMPRESSED in the ZIP headers, so they are
      // assertable without inflating anything.
      expect(response.status()).toBe(200)
      const body = await response.json()
      // A temporary output's key sits under `tmp/automations/` (DEC-355)
      expect(String(body.output?.key).replace(/^tmp\/automations\//, '')).toBe(
        'exports/contacts.xlsx'
      )
      expect(body.output?.contentType).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )

      await storage.assertFileExists(String(body.output?.key))
      const stored = await storage.getFile(String(body.output?.key))
      expect(stored.content.subarray(0, 4).toString('hex')).toBe('504b0304')

      const container = stored.content.toString('latin1')
      expect(container).toContain('[Content_Types].xml')
      expect(container).toContain('_rels/.rels')
      expect(container).toContain('xl/workbook.xml')
      expect(container).toContain('xl/worksheets/sheet1.xml')
      expect(container).toContain('xl/sharedStrings.xml')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-002: Round-trips values and their types back through parseXlsx',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: One automation that writes a workbook and immediately reads it
      // back, so the two halves of the codec are held to the same contract.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'xlsx-roundtrip',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'export',
                type: 'document',
                operator: 'generateXlsx',
                props: {
                  data: '{{trigger.data.items}}',
                  output: { filename: 'roundtrip.xlsx', key: 'exports/roundtrip.xlsx' },
                  sheetName: 'Contacts',
                },
              },
              {
                name: 'readBack',
                type: 'file',
                operator: 'parseXlsx',
                props: { key: '{{steps.export.key}}', header: true },
              },
              respondWithStepOutput('{{steps.readBack}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Rows carrying a string, a number and a boolean go through
      const response = await request.post('/api/automations/xlsx-roundtrip/webhook', {
        data: {
          items: [
            { name: 'Alice', score: 91.5, active: true },
            { name: 'Bob', score: 78, active: false },
          ],
        },
      })

      // THEN: Headers, values AND types survive. The number must come back a
      // number — a writer that emits every cell as a shared string round-trips
      // the VALUES fine and still loses the types, which this catches.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.sheetName).toBe('Contacts')
      expect(body.output?.columns).toEqual(['name', 'score', 'active'])
      expect(body.output?.data).toHaveLength(2)
      expect(body.output?.data?.[0]).toEqual(['Alice', 91.5, true])
      expect(body.output?.data?.[1]).toEqual(['Bob', 78, false])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-003: Honours explicit column selection and header labels',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: `columns` naming a subset of the object keys, in a different
      // order from the source objects, with relabelled headers
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'xlsx-columns',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'export',
                type: 'document',
                operator: 'generateXlsx',
                props: {
                  data: '{{trigger.data.items}}',
                  output: { filename: 'columns.xlsx', key: 'exports/columns.xlsx' },
                  columns: [
                    { key: 'email', header: 'Email Address' },
                    { key: 'name', header: 'Full Name' },
                  ],
                },
              },
              {
                name: 'readBack',
                type: 'file',
                operator: 'parseXlsx',
                props: { key: '{{steps.export.key}}', header: true },
              },
              respondWithStepOutput('{{steps.readBack}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Objects carrying an extra key the columns do not name
      const response = await request.post('/api/automations/xlsx-columns/webhook', {
        data: { items: [{ name: 'Alice', email: 'alice@example.com', internalId: 42 }] },
      })

      // THEN: Only the named columns appear, in the declared order, under the
      // declared labels — and the unnamed key is absent rather than appended.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.columns).toEqual(['Email Address', 'Full Name'])
      expect(body.output?.data?.[0]).toEqual(['alice@example.com', 'Alice'])
      expect(JSON.stringify(body.output?.data)).not.toContain('42')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-004: The multi-sheet form emits every declared worksheet in order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A two-sheet workbook declared through `sheets`
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'xlsx-multi',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'export',
                type: 'document',
                operator: 'generateXlsx',
                props: {
                  output: { filename: 'book.xlsx', key: 'exports/book.xlsx' },
                  sheets: [
                    { name: 'Invoices', data: '{{trigger.data.invoices}}' },
                    { name: 'Clients', data: '{{trigger.data.clients}}' },
                  ],
                },
              },
              {
                name: 'readBack',
                type: 'file',
                operator: 'parseXlsx',
                props: { key: '{{steps.export.key}}', sheet: 'Clients', header: true },
              },
              respondWithStepOutput('{{steps.readBack}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Distinct rows are supplied for each sheet
      const response = await request.post('/api/automations/xlsx-multi/webhook', {
        data: {
          invoices: [{ ref: 'INV-1', total: 250 }],
          clients: [{ company: 'Acme' }],
        },
      })

      // THEN: Both sheets exist under their declared names and in declared
      // order, and the second one holds ITS rows — not a copy of the first.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.sheetNames).toEqual(['Invoices', 'Clients'])
      expect(body.output?.sheetName).toBe('Clients')
      expect(body.output?.columns).toEqual(['company'])
      expect(body.output?.data?.[0]).toEqual(['Acme'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-005: A config still using file/generateXlsx is refused by validate which names document/generateXlsx and output',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: An export written against the removed spelling, and the same
      // export written against its replacement
      const removed = await createTempConfigFile(exportConfig('file'), 'yaml')
      const replacement = await createTempConfigFile(exportConfig('document'), 'yaml')

      try {
        // WHEN: Both are validated
        const refused = await captureCliCommand('validate', [removed])
        const accepted = await captureCliCommand('validate', [replacement])

        // THEN: The old spelling is refused with a message naming the operator
        // to move to and its `output` prop — never a bare unknown value
        expect(refused.exitCode).not.toBe(0)
        const message = `${refused.stdout}\n${refused.stderr}`
        expect(message).toContain('file/generateXlsx')
        expect(message).toContain('document/generateXlsx')
        expect(message).toContain('output')

        // AND: The replacement validates (the control)
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(removed)
        await cleanupTempConfigFile(replacement)
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  //
  // The four @spec tests already use distinct automation names, so they merge
  // into a single boot with no renaming and no relaxed assertions.
  // ==========================================================================
  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-REGRESSION: an operator exports rows to a real workbook and reads back the same values, types, columns and sheets',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      await startServerWithSchema({
        name: 'generate-xlsx-regression-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'xlsx-dest',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'export',
                type: 'document',
                operator: 'generateXlsx',
                props: {
                  data: '{{trigger.data.items}}',
                  output: { filename: 'contacts.xlsx', key: 'exports/contacts.xlsx' },
                },
              },
              respondWithStepOutput('{{steps.export}}'),
            ],
          },
          {
            name: 'xlsx-roundtrip',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'export',
                type: 'document',
                operator: 'generateXlsx',
                props: {
                  data: '{{trigger.data.items}}',
                  output: { filename: 'roundtrip.xlsx', key: 'exports/roundtrip.xlsx' },
                  sheetName: 'Contacts',
                },
              },
              {
                name: 'readBack',
                type: 'file',
                operator: 'parseXlsx',
                props: { key: '{{steps.export.key}}', header: true },
              },
              respondWithStepOutput('{{steps.readBack}}'),
            ],
          },
          {
            name: 'xlsx-columns',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'export',
                type: 'document',
                operator: 'generateXlsx',
                props: {
                  data: '{{trigger.data.items}}',
                  output: { filename: 'columns.xlsx', key: 'exports/columns.xlsx' },
                  columns: [
                    { key: 'email', header: 'Email Address' },
                    { key: 'name', header: 'Full Name' },
                  ],
                },
              },
              {
                name: 'readBack',
                type: 'file',
                operator: 'parseXlsx',
                props: { key: '{{steps.export.key}}', header: true },
              },
              respondWithStepOutput('{{steps.readBack}}'),
            ],
          },
          {
            name: 'xlsx-multi',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'export',
                type: 'document',
                operator: 'generateXlsx',
                props: {
                  output: { filename: 'book.xlsx', key: 'exports/book.xlsx' },
                  sheets: [
                    { name: 'Invoices', data: '{{trigger.data.invoices}}' },
                    { name: 'Clients', data: '{{trigger.data.clients}}' },
                  ],
                },
              },
              {
                name: 'readBack',
                type: 'file',
                operator: 'parseXlsx',
                props: { key: '{{steps.export.key}}', sheet: 'Clients', header: true },
              },
              respondWithStepOutput('{{steps.readBack}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-001: Writes a real OOXML package at the requested output key', async () => {
        const response = await request.post('/api/automations/xlsx-dest/webhook', {
          data: { items: [{ name: 'Alice', score: 91.5 }] },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // A temporary output's key sits under `tmp/automations/` (DEC-355)
        expect(String(body.output?.key).replace(/^tmp\/automations\//, '')).toBe(
          'exports/contacts.xlsx'
        )
        expect(body.output?.contentType).toBe(
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )

        // The stored bytes must be an OOXML package, not a CSV with an .xlsx
        // name. Entry names sit UNCOMPRESSED in the ZIP headers, so they are
        // assertable without inflating anything.
        await storage.assertFileExists(String(body.output?.key))
        const stored = await storage.getFile(String(body.output?.key))
        expect(stored.content.subarray(0, 4).toString('hex')).toBe('504b0304')

        const container = stored.content.toString('latin1')
        expect(container).toContain('[Content_Types].xml')
        expect(container).toContain('_rels/.rels')
        expect(container).toContain('xl/workbook.xml')
        expect(container).toContain('xl/worksheets/sheet1.xml')
        expect(container).toContain('xl/sharedStrings.xml')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-002: Round-trips values and their types back through parseXlsx', async () => {
        const response = await request.post('/api/automations/xlsx-roundtrip/webhook', {
          data: {
            items: [
              { name: 'Alice', score: 91.5, active: true },
              { name: 'Bob', score: 78, active: false },
            ],
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.sheetName).toBe('Contacts')
        expect(body.output?.columns).toEqual(['name', 'score', 'active'])
        expect(body.output?.data).toHaveLength(2)
        // The number must come back a NUMBER — a writer emitting every cell as
        // a shared string round-trips the values fine and still loses the types.
        expect(body.output?.data?.[0]).toEqual(['Alice', 91.5, true])
        expect(body.output?.data?.[1]).toEqual(['Bob', 78, false])
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-003: Honours explicit column selection and header labels', async () => {
        const response = await request.post('/api/automations/xlsx-columns/webhook', {
          data: { items: [{ name: 'Alice', email: 'alice@example.com', internalId: 42 }] },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // Only the named columns, in the declared order, under the declared
        // labels — and the unnamed key absent rather than appended.
        expect(body.output?.columns).toEqual(['Email Address', 'Full Name'])
        expect(body.output?.data?.[0]).toEqual(['alice@example.com', 'Alice'])
        expect(JSON.stringify(body.output?.data)).not.toContain('42')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-004: The multi-sheet form emits every declared worksheet in order', async () => {
        const response = await request.post('/api/automations/xlsx-multi/webhook', {
          data: {
            invoices: [{ ref: 'INV-1', total: 250 }],
            clients: [{ company: 'Acme' }],
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // Both sheets exist under their declared names and in declared order,
        // and the second holds ITS rows — not a copy of the first.
        expect(body.output?.sheetNames).toEqual(['Invoices', 'Clients'])
        expect(body.output?.sheetName).toBe('Clients')
        expect(body.output?.columns).toEqual(['company'])
        expect(body.output?.data?.[0]).toEqual(['Acme'])
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEXLSX-005: A config still using file/generateXlsx is refused by validate which names document/generateXlsx and output', async () => {
        const removed = await createTempConfigFile(exportConfig('file'), 'yaml')
        try {
          const refused = await captureCliCommand('validate', [removed])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('document/generateXlsx')
        } finally {
          await cleanupTempConfigFile(removed)
        }
      })
    }
  )
})
