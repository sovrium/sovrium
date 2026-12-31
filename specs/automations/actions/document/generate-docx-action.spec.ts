/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  DOCX_MIME,
  RENDERER_OFF,
  buildDocx,
  isWellFormedXml,
  makeTestPdf,
  readZip,
  wParagraph,
  wordText,
} from '@/specs/fixtures/documents'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Document Generate DOCX Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-DOCX
 *
 * Templates are genuine `.docx` packages built by `buildDocx` and uploaded into
 * a bucket, the way a business team replaces a template without a config
 * change. The output is unzipped and its XML parts read back — the fill must be
 * visible in the document Word would open, not only in the step result. The
 * fill runs inside the binary, so every spec runs with the renderer OFF.
 */

const contractApp: AppEncoded = {
  name: 'contracts-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'templates' }],
  automations: [
    {
      name: 'fill-contract',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'fill',
          type: 'document',
          operator: 'generateDocx',
          props: {
            template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
            data: {
              client: '{{trigger.data.client}}',
              company: '{{trigger.data.company}}',
              lines: '{{trigger.data.lines}}',
            },
            output: { filename: 'contract.docx' },
          },
        },
        respondWithStepOutput('{{steps.fill}}'),
      ],
    },
  ],
} as AppEncoded

/** Upload a template into the `templates` bucket and return its key. */
const uploadTemplate = async (
  request: APIRequestContext,
  bytes: Buffer,
  name = 'contract.docx',
  mimeType = DOCX_MIME
): Promise<string> => {
  const upload = await request.post('/api/buckets/templates/files', {
    multipart: { file: { name, mimeType, buffer: bytes } },
  })
  expect(upload.status()).toBe(201)
  return (await upload.json()).key
}

const ACME = { name: 'Acme SARL', reference: 'CTR-2026-017', vip: true }

/** One table row repeated per line item: the loop opens in the first cell and closes in the last. */
const LINE_ITEMS_TABLE =
  '<w:tbl>' +
  '<w:tr><w:tc>' +
  wParagraph('Item') +
  '</w:tc><w:tc>' +
  wParagraph('Quantity') +
  '</w:tc></w:tr>' +
  '<w:tr><w:tc>' +
  wParagraph('{{#each lines}}{{this.label}}') +
  '</w:tc><w:tc>' +
  wParagraph('{{this.quantity}}{{/each}}') +
  '</w:tc></w:tr>' +
  '</w:tbl>'

test.describe('US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-DOCX: Generate DOCX Action', () => {
  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-001: A docx template stored in a bucket is filled from data into a Word document carrying the values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A contract template uploaded by the business team
      await startServerWithSchema(contractApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const templateKey = await uploadTemplate(
        request,
        buildDocx({
          body:
            wParagraph('Contract between Atelier Dupont and {{client.name}}') +
            wParagraph('Reference: {{client.reference}}'),
        })
      )

      // WHEN: The contract is filled for a client
      const response = await request.post('/api/automations/fill-contract/webhook', {
        data: { templateKey, client: ACME },
      })

      // THEN: The output is a Word document whose body carries the values
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.contentType).toBe(DOCX_MIME)
      expect(output.filename).toBe('contract.docx')
      const parts = readZip((await storage.getFile(output.key)).content)
      expect(Object.keys(parts)).toContain('[Content_Types].xml')
      const body = wordText(parts['word/document.xml'] ?? '')
      expect(body).toContain('Contract between Atelier Dupont and Acme SARL')
      expect(body).toContain('Reference: CTR-2026-017')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-002: A tag Word split across several formatting runs is still filled',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A template where Word split `{{client.name}}` into three runs,
      // the middle one bold — what a spell-check or a format change does
      await startServerWithSchema(contractApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const templateKey = await uploadTemplate(
        request,
        buildDocx({
          body:
            '<w:p><w:r><w:t xml:space="preserve">Dear {{cli</w:t></w:r>' +
            '<w:r><w:rPr><w:b/></w:rPr><w:t>ent.na</w:t></w:r>' +
            '<w:r><w:t>me}},</w:t></w:r></w:p>',
        })
      )

      // WHEN: The letter is filled
      const response = await request.post('/api/automations/fill-contract/webhook', {
        data: { templateKey, client: ACME },
      })

      // THEN: The greeting reads as one filled sentence, with no tag left behind
      expect(response.status()).toBe(200)
      const xml = readZip((await storage.getFile((await response.json()).output.key)).content)[
        'word/document.xml'
      ]
      expect(wordText(xml ?? '')).toContain('Dear Acme SARL,')
      expect(xml).not.toContain('{{')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-003: each around a table row repeats the row once per item in order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A quote template with one line-item row
      await startServerWithSchema(contractApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const templateKey = await uploadTemplate(request, buildDocx({ body: LINE_ITEMS_TABLE }))

      // WHEN: A quote with three lines is filled
      const response = await request.post('/api/automations/fill-contract/webhook', {
        data: {
          templateKey,
          client: ACME,
          lines: [
            { label: 'Oak table', quantity: 1 },
            { label: 'Oak chair', quantity: 6 },
            { label: 'Delivery', quantity: 1 },
          ],
        },
      })

      // THEN: The table holds its header row plus one row per line, in order
      expect(response.status()).toBe(200)
      const xml =
        readZip((await storage.getFile((await response.json()).output.key)).content)[
          'word/document.xml'
        ] ?? ''
      const rows = [...xml.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map((row) =>
        wordText(row[0]).join(' | ')
      )
      expect(rows).toEqual(['Item | Quantity', 'Oak table | 1', 'Oak chair | 6', 'Delivery | 1'])
      expect(xml).not.toContain('{{')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-004: if around a paragraph keeps it when the value is true and removes it when false',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A contract with a clause kept only for priority clients
      await startServerWithSchema(contractApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const templateKey = await uploadTemplate(
        request,
        buildDocx({
          body:
            wParagraph('Contract for {{client.name}}') +
            wParagraph('{{#if client.vip}}') +
            wParagraph('Priority support: 24/7 on-call engineer') +
            wParagraph('{{/if}}') +
            wParagraph('Thank you for your trust'),
        })
      )
      const fill = async (vip: boolean): Promise<readonly string[]> => {
        const response = await request.post('/api/automations/fill-contract/webhook', {
          data: { templateKey, client: { ...ACME, vip } },
        })
        expect(response.status()).toBe(200)
        const xml = readZip((await storage.getFile((await response.json()).output.key)).content)[
          'word/document.xml'
        ]
        return wordText(xml ?? '')
      }

      // WHEN: It is filled for a priority client and for a standard one
      const priority = await fill(true)
      const standard = await fill(false)

      // THEN: The clause is kept for the first and gone for the second, the
      // tag paragraphs leave no empty line behind, and the rest is untouched
      expect(priority).toEqual([
        'Contract for Acme SARL',
        'Priority support: 24/7 on-call engineer',
        'Thank you for your trust',
      ])
      expect(standard).toEqual(['Contract for Acme SARL', 'Thank you for your trust'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-005: A value containing an ampersand or angle brackets is escaped so the output stays a well-formed Word document',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A contract template, and a client name that is invalid XML as is
      await startServerWithSchema(contractApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const templateKey = await uploadTemplate(
        request,
        buildDocx({ body: wParagraph('Contract for {{client.name}}') })
      )

      // WHEN: The contract is filled
      const response = await request.post('/api/automations/fill-contract/webhook', {
        data: { templateKey, client: { ...ACME, name: 'Dupont & Fils <SARL>' } },
      })

      // THEN: The value is XML-escaped and the part still parses
      expect(response.status()).toBe(200)
      const xml =
        readZip((await storage.getFile((await response.json()).output.key)).content)[
          'word/document.xml'
        ] ?? ''
      expect(xml).toContain('Contract for Dupont &amp; Fils &lt;SARL&gt;')
      expect(isWellFormedXml(xml)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-006: Tags in the page header and footer are filled as well as tags in the body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A letterhead with the company in the header and the reference
      // in the footer
      await startServerWithSchema(contractApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const templateKey = await uploadTemplate(
        request,
        buildDocx({
          body: wParagraph('Dear {{client.name}},'),
          header: wParagraph('{{company.name}} — confidential'),
          footer: wParagraph('Ref. {{client.reference}}'),
        })
      )

      // WHEN: The letter is filled
      const response = await request.post('/api/automations/fill-contract/webhook', {
        data: { templateKey, client: ACME, company: { name: 'Atelier Dupont' } },
      })

      // THEN: Header, footer and body are all filled
      expect(response.status()).toBe(200)
      const parts = readZip((await storage.getFile((await response.json()).output.key)).content)
      expect(wordText(parts['word/header1.xml'] ?? '')).toEqual(['Atelier Dupont — confidential'])
      expect(wordText(parts['word/footer1.xml'] ?? '')).toEqual(['Ref. CTR-2026-017'])
      expect(wordText(parts['word/document.xml'] ?? '')).toContain('Dear Acme SARL,')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-007: A template that is not a Word document fails the step naming the template and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A PDF uploaded where the Word template should be
      await startServerWithSchema(contractApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const templateKey = await uploadTemplate(
        request,
        makeTestPdf(['Not a Word file']),
        'contract.pdf',
        'application/pdf'
      )

      // WHEN: The contract is filled from it
      const response = await request.post('/api/automations/fill-contract/webhook', {
        data: { templateKey, client: ACME },
      })

      // THEN: The step fails naming the template, and only the upload is stored
      expect(response.status()).toBe(500)
      const run = await request
        .get(`/api/automations/runs/${(await response.json()).id}`)
        .then((r) => r.json())
      expect(run.steps.find((s: { name: string }) => s.name === 'fill')?.status).toBe('failed')
      expect(String(run.error)).toContain(templateKey)
      expect(String(run.error)).toMatch(/docx|word/i)
      expect(await storage.listFiles()).toHaveLength(1)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-REGRESSION: A developer produces a client contract with its line items from a Word template',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      await startServerWithSchema(contractApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const templateKey = await uploadTemplate(
        request,
        buildDocx({
          body:
            wParagraph('Contract between Atelier Dupont and {{client.name}}') +
            '<w:p><w:r><w:t xml:space="preserve">Dear {{cli</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>ent.name}},</w:t></w:r></w:p>' +
            LINE_ITEMS_TABLE +
            wParagraph('{{#if client.vip}}') +
            wParagraph('Priority support: 24/7 on-call engineer') +
            wParagraph('{{/if}}'),
          header: wParagraph('{{company.name}} — confidential'),
          footer: wParagraph('Ref. {{client.reference}}'),
        })
      )
      const fill = async (
        client: Record<string, unknown>
      ): Promise<Readonly<Record<string, string>>> => {
        const response = await request.post('/api/automations/fill-contract/webhook', {
          data: {
            templateKey,
            client,
            company: { name: 'Atelier Dupont' },
            lines: [
              { label: 'Oak table', quantity: 1 },
              { label: 'Oak chair', quantity: 6 },
            ],
          },
        })
        expect(response.status()).toBe(200)
        return readZip((await storage.getFile((await response.json()).output.key)).content)
      }
      const contract = await fill(ACME)
      const body = contract['word/document.xml'] ?? ''

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-001: A docx template stored in a bucket is filled from data into a Word document carrying the values', async () => {
        expect(wordText(body)).toContain('Contract between Atelier Dupont and Acme SARL')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-002: A tag Word split across several formatting runs is still filled', async () => {
        expect(wordText(body)).toContain('Dear Acme SARL,')
        expect(body).not.toContain('{{')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-003: each around a table row repeats the row once per item in order', async () => {
        const rows = [...body.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map((row) =>
          wordText(row[0]).join(' | ')
        )
        expect(rows).toEqual(['Item | Quantity', 'Oak table | 1', 'Oak chair | 6'])
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-004: if around a paragraph keeps it when the value is true and removes it when false', async () => {
        expect(wordText(body)).toContain('Priority support: 24/7 on-call engineer')
        const standard = await fill({ ...ACME, vip: false })
        expect(wordText(standard['word/document.xml'] ?? '')).not.toContain(
          'Priority support: 24/7 on-call engineer'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-005: A value containing an ampersand or angle brackets is escaped so the output stays a well-formed Word document', async () => {
        const escaped =
          (await fill({ ...ACME, name: 'Dupont & Fils <SARL>' }))['word/document.xml'] ?? ''
        expect(escaped).toContain('Dupont &amp; Fils &lt;SARL&gt;')
        expect(isWellFormedXml(escaped)).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-006: Tags in the page header and footer are filled as well as tags in the body', async () => {
        expect(wordText(contract['word/header1.xml'] ?? '')).toEqual([
          'Atelier Dupont — confidential',
        ])
        expect(wordText(contract['word/footer1.xml'] ?? '')).toEqual(['Ref. CTR-2026-017'])
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEDOCX-007: A template that is not a Word document fails the step naming the template and no file is written', async () => {
        const pdfKey = await uploadTemplate(
          request,
          makeTestPdf(['Not a Word file']),
          'x.pdf',
          'application/pdf'
        )
        const response = await request.post('/api/automations/fill-contract/webhook', {
          data: { templateKey: pdfKey, client: ACME },
        })
        expect(response.status()).toBe(500)
        const run = await request
          .get(`/api/automations/runs/${(await response.json()).id}`)
          .then((r) => r.json())
        expect(String(run.error)).toContain(pdfKey)
      })
    }
  )
})
