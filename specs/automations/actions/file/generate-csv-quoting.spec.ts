/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for File Generate CSV Action — delimiter-aware quoting
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-GENERATE-CSV-QUOTING
 *
 * Source: src/application/use-cases/automations/action-handlers/file/support.ts
 *         (`csvCell`)
 *         src/application/use-cases/automations/action-handlers/file/file.ts
 *         (`renderCsv`, `handleFileGenerateCsv`)
 *
 * ──────────────────────────────────────────────────────────────────────────
 * CONTRACT — a value containing the ACTIVE delimiter must be quoted.
 * ──────────────────────────────────────────────────────────────────────────
 * `|` is one of the four delimiters the `parseCsv` schema accepts, so `generateCsv` with
 * `delimiter: '|'` quotes a value containing a pipe: written unquoted, one field would split into
 * two on re-read. The quoting decision is driven by the delimiter actually in use, not by a
 * hardcoded set.
 *
 * 014 pins the emitted bytes; 015 pins the property that actually matters — generateCsv output
 * survives its own parseCsv.
 */

test.describe('US-AUTOMATIONS-ACTIONS-FILE-GENERATE-CSV-QUOTING: delimiter-aware quoting', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-014: a value containing the pipe delimiter is quoted in the emitted file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation emitting a pipe-delimited export whose note field
      // legitimately contains a pipe character.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'export-piped',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'exportReport',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.rows}}',
                  columns: [
                    { field: 'name', header: 'Name' },
                    { field: 'note', header: 'Note' },
                  ],
                  delimiter: '|',
                  filename: 'piped.csv',
                  destination: 'exports/piped.csv',
                },
              },
              respondWithStepOutput('{{steps.exportReport}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A row's note contains the active delimiter.
      const response = await request.post('/api/automations/export-piped/webhook', {
        data: { rows: [{ name: 'Alice', note: 'urgent|follow-up' }] },
      })

      // THEN: The pipe-bearing value is quoted, so the emitted row is exactly two fields.
      // (Asserted on the whole line, not via a naive `split('|')` — once the value IS quoted,
      // splitting on the raw delimiter necessarily over-counts.)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.key).toBe('exports/piped.csv')

      const file = await storage.getFile('exports/piped.csv')
      const lines = file.content.toString().split('\n')
      expect(lines[0]).toBe('Name|Note')
      expect(lines[1]).toBe('Alice|"urgent|follow-up"')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-015: pipe-delimited output round-trips through parseCsv unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that writes a pipe-delimited CSV then immediately
      // reads it back with the same delimiter.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'piped-roundtrip',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'gen',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.rows}}',
                  columns: [
                    { field: 'name', header: 'name' },
                    { field: 'note', header: 'note' },
                  ],
                  delimiter: '|',
                  filename: 'roundtrip.csv',
                  destination: 'exports/roundtrip.csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { key: '{{steps.gen.key}}', delimiter: '|' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Writing then reading back a value containing the delimiter.
      const response = await request.post('/api/automations/piped-roundtrip/webhook', {
        data: { rows: [{ name: 'Alice', note: 'urgent|follow-up' }] },
      })

      // THEN: The value survives the round trip byte-for-byte and does NOT
      // leak into a third phantom column.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.data).toHaveLength(1)
      expect(Object.keys(body.output?.data[0])).toHaveLength(2)
      expect(body.output?.data[0].name).toBe('Alice')
      expect(body.output?.data[0].note).toBe('urgent|follow-up')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-GENERATECSV-QUOTING-REGRESSION: pipe-delimited export writes and re-reads intact',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'quoting-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'gen',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.rows}}',
                  columns: [
                    { field: 'name', header: 'name' },
                    { field: 'note', header: 'note' },
                  ],
                  delimiter: '|',
                  filename: 'reg.csv',
                  destination: 'exports/reg-quoting.csv',
                },
              },
              {
                name: 'parseCsv',
                type: 'file',
                operator: 'parseCsv',
                props: { key: '{{steps.gen.key}}', delimiter: '|' },
              },
              respondWithStepOutput('{{steps.parseCsv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const response = await request.post('/api/automations/quoting-regression/webhook', {
        data: { rows: [{ name: 'Alice', note: 'urgent|follow-up' }] },
      })
      expect(response.status()).toBe(200)
      const body = await response.json()

      await test.step('APP-AUTOMATION-ACTION-FILE-GENERATECSV-014: pipe-bearing value is quoted on disk', async () => {
        const file = await storage.getFile('exports/reg-quoting.csv')
        expect(file.content.toString()).toContain('"urgent|follow-up"')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-GENERATECSV-015: value round-trips through parseCsv', async () => {
        expect(body.output?.data).toHaveLength(1)
        expect(Object.keys(body.output?.data[0])).toHaveLength(2)
        expect(body.output?.data[0].note).toBe('urgent|follow-up')
      })
    }
  )
})
