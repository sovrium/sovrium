/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput, webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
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
 * E2E Tests for File Extract Text Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-EXTRACTTEXT
 */

test.describe('US-AUTOMATIONS-ACTIONS-FILE-EXTRACTTEXT: Extract Text Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-001: Extract from PDF returns plain text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that uploads a PDF and extracts text
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'extract-pdf',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'documents/contract.pdf',
                  contentType: 'application/pdf',
                },
              },
              {
                name: 'extractText',
                type: 'file',
                operator: 'extractText',
                props: {
                  key: '{{steps.upload.key}}',
                  format: 'plain',
                },
              },
              respondWithStepOutput('{{steps.extractText}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Extracting text from a PDF
      const response = await request.post('/api/automations/extract-pdf/webhook', {
        data: {
          fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
        },
      })

      // THEN: Plain text is extracted from the PDF
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.text).toBeDefined()
      expect(typeof body.output?.text).toBe('string')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-002: Markdown format returns structured markdown',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that extracts text in markdown format
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'extract-markdown',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'documents/report.pdf',
                  contentType: 'application/pdf',
                },
              },
              {
                name: 'extractText',
                type: 'file',
                operator: 'extractText',
                props: {
                  key: '{{steps.upload.key}}',
                  format: 'markdown',
                },
              },
              respondWithStepOutput('{{steps.extractText}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Extracting text as markdown
      const response = await request.post('/api/automations/extract-markdown/webhook', {
        data: {
          fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
        },
      })

      // THEN: Structured markdown is returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.text).toBeDefined()
      expect(body.output?.format).toBe('markdown')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-003: Result includes wordCount and pageCount',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that extracts text with metadata
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'extract-counts',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'documents/article.pdf',
                  contentType: 'application/pdf',
                },
              },
              {
                name: 'extractText',
                type: 'file',
                operator: 'extractText',
                props: {
                  key: '{{steps.upload.key}}',
                  format: 'plain',
                },
              },
              respondWithStepOutput('{{steps.extractText}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Extracting text from a document
      const response = await request.post('/api/automations/extract-counts/webhook', {
        data: {
          fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
        },
      })

      // THEN: Word count and page count are included in the result
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.wordCount).toBeDefined()
      expect(typeof body.output?.wordCount).toBe('number')
      expect(body.output?.pageCount).toBeDefined()
      expect(typeof body.output?.pageCount).toBe('number')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-004: Unsupported format returns error',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that tries to extract text from an unsupported format
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'extract-unsupported',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'documents/binary.bin',
                  contentType: 'application/octet-stream',
                },
              },
              {
                name: 'extractText',
                type: 'file',
                operator: 'extractText',
                props: {
                  key: '{{steps.upload.key}}',
                  format: 'plain',
                },
              },
              respondWithStepOutput('{{steps.extractText}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Trying to extract text from a binary file
      const response = await request.post('/api/automations/extract-unsupported/webhook', {
        data: {
          fileData: 'data:application/octet-stream;base64,AQIDBA==',
        },
      })

      // THEN: An error is returned for unsupported format
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-005: A run someone started by hand extracts no text from a file a table field stores, by key, and a key nothing holds or a file of another type answers alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk extracts the text of the file at the
      // key its user types; beside Hugo's contract, the contracts bucket holds
      // his scanned ID card, which no extractor reads
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'extractText',
          props: { key: '{{trigger.data.key}}' },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await storage.uploadFile(
        'contracts/hugo-benali-id.bin',
        Buffer.from([0x00, 0x9f, 0x42, 0x17, 0x88]),
        'application/octet-stream',
        'contracts'
      )
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she extracts Hugo's contract, his ID card, and a key nothing holds
      const refused = await startFileDesk(request, { key: CONTRACT_KEY })
      const otherType = await startFileDesk(request, { key: 'contracts/hugo-benali-id.bin' })
      const missing = await startFileDesk(request, { key: MISSING_KEY })

      // THEN: the three answer Resource not found, word for word alike
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(otherType)).toEqual(seenOf(refused))
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(JSON.stringify(refused)).not.toContain('61 200')

      // WHEN (control): she extracts this week's rota, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: ROTA_KEY })

      // THEN (control): its text is read
      expect(rota.status).toBe('completed')
      expect(String(rota.output?.['text'])).toContain('Lundi: Nadia')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-REGRESSION: user can complete full text extraction workflow',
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
            name: 'extract-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'regression/document.pdf',
                  contentType: 'application/pdf',
                },
              },
              {
                name: 'extractPlain',
                type: 'file',
                operator: 'extractText',
                props: {
                  key: '{{steps.upload.key}}',
                  format: 'plain',
                },
              },
              {
                name: 'extractMarkdown',
                type: 'file',
                operator: 'extractText',
                props: {
                  key: '{{steps.upload.key}}',
                  format: 'markdown',
                },
              },
            ],
          },
          // The unsupported-format branch does not require "switching the upload
          // mid-flow": a second automation in the SAME boot config uploads the binary
          // to its own path, leaving the PDF steps above untouched.
          {
            name: 'extract-unsupported-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'regression/binary.bin',
                  contentType: 'application/octet-stream',
                },
              },
              {
                name: 'extractText',
                type: 'file',
                operator: 'extractText',
                props: {
                  key: '{{steps.upload.key}}',
                  format: 'plain',
                },
              },
              respondWithStepOutput('{{steps.extractText}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Regression chain: upload → extractPlain → extractMarkdown. `body.output`
      // is `extractMarkdown`'s output (last action). Step 001 targets the plain
      // extraction via the runs detail endpoint (DEC-021).

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-001: extract plain text from PDF', async () => {
        const response = await request.post('/api/automations/extract-regression/webhook', {
          data: {
            fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const plainStep = detail.steps.find((s: { name: string }) => s.name === 'extractPlain')
        expect(plainStep?.output?.text).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-002: extract markdown format', async () => {
        const response = await request.post('/api/automations/extract-regression/webhook', {
          data: {
            fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
          },
        })
        expect([200, 202]).toContain(response.status())
        const body = await webhookAnswerWithRunOutput(request, response)
        expect(body.output?.format).toBe('markdown')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-003: result includes counts', async () => {
        const response = await request.post('/api/automations/extract-regression/webhook', {
          data: {
            fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
          },
        })
        expect([200, 202]).toContain(response.status())
        const body = await webhookAnswerWithRunOutput(request, response)
        expect(body.output?.wordCount).toBeDefined()
        expect(body.output?.pageCount).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-004: unsupported format returns error', async () => {
        const response = await request.post(
          '/api/automations/extract-unsupported-regression/webhook',
          {
            data: {
              fileData: 'data:application/octet-stream;base64,AQIDBA==',
            },
          }
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeDefined()
        // No salvaged text: a partial extraction would defeat the allowlist.
        expect(body.output?.text).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-005: A run someone started by hand extracts no text from a file a table field stores, by key, and a key nothing holds or a file of another type answers alike', async () => {
        // GIVEN: the staff office, whose desk extracts the text of the file at the
        // key its user types; beside Hugo's contract, the contracts bucket holds
        // his scanned ID card, which no extractor reads
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'extractText',
            props: { key: '{{trigger.data.key}}' },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await storage.uploadFile(
          'contracts/hugo-benali-id.bin',
          Buffer.from([0x00, 0x9f, 0x42, 0x17, 0x88]),
          'application/octet-stream',
          'contracts'
        )
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she extracts Hugo's contract, his ID card, and a key nothing holds
        const refused = await startFileDesk(request, { key: CONTRACT_KEY })
        const otherType = await startFileDesk(request, { key: 'contracts/hugo-benali-id.bin' })
        const missing = await startFileDesk(request, { key: MISSING_KEY })

        // THEN: the three answer Resource not found, word for word alike
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(otherType)).toEqual(seenOf(refused))
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(JSON.stringify(refused)).not.toContain('61 200')

        // WHEN (control): she extracts this week's rota, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: ROTA_KEY })

        // THEN (control): its text is read
        expect(rota.status).toBe('completed')
        expect(String(rota.output?.['text'])).toContain('Lundi: Nadia')
      })
    }
  )
})
