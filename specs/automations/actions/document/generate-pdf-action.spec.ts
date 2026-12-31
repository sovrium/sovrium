/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type IncomingMessage, type Server } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  ALLOW_PRIVATE_OUTBOUND,
  PT_PER_MM,
  RENDERER_OFF,
  readPdf,
  rendererEnv,
} from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, APIResponse, Browser } from '@playwright/test'
import type { AddressInfo } from 'node:net'

/**
 * E2E Tests for the Document Generate PDF Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-PDF
 *
 * Every assertion reads the STORED file back (`readPdf`): page count, page size, text positions,
 * images. A PDF that merely exists proves nothing: it could ignore half the props.
 *
 * HTML rendering needs a browser: these specs drive Playwright's own installed
 * Chromium through `RENDERER_CHROME_PATH` (`rendererEnv()`).
 */

/** A one-step automation rendering `props` to a temporary PDF and answering with the step result. */
const renderApp = (name: string, props: Record<string, unknown>): AppEncoded =>
  ({
    name: 'invoicing-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'templates' }],
    automations: [
      {
        name,
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'render',
            type: 'document',
            operator: 'generatePdf',
            props: { output: { filename: 'invoice.pdf' }, ...props },
          },
          respondWithStepOutput('{{steps.render}}'),
        ],
      },
    ],
  }) as AppEncoded

/** Read a failed run's error and its render step, after the webhook answered 500. */
const expectFailedRender = async (
  request: APIRequestContext,
  response: APIResponse
): Promise<{ readonly error: string; readonly stepOutput: unknown }> => {
  expect(response.status()).toBe(500)
  const body = await response.json()
  const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
  const step = run.steps.find((s: { name: string }) => s.name === 'render')
  expect(step?.status).toBe('failed')
  return { error: String(run.error), stepOutput: step?.output }
}

/** A one-step invoicing config in YAML, written against `type` (`file` = the removed operator). */
const generatePdfConfig = (type: string, outputProps: string): string =>
  [
    'name: invoicing-app',
    'automations:',
    '  - name: issue-invoice',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: render',
    `        type: ${type}`,
    '        operator: generatePdf',
    '        props:',
    "          template: '<h1>Invoice {{trigger.data.number}}</h1>'",
    outputProps,
  ].join('\n')

/**
 * The default outbound posture. The E2E harness opts every server into private
 * outbound calls (its mocks live on loopback), so a spec that needs the guard
 * ACTIVE blanks the opt-out, as the SSRF specs do.
 */
const DEFAULT_OUTBOUND: Readonly<Record<string, string>> = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' }

const INVOICE_TEMPLATE =
  '<html><body style="font-family: sans-serif">' +
  '<h1>Invoice {{invoice.number}}</h1>' +
  '<p>Billed to {{invoice.customer}}</p>' +
  '<p>Total due: {{invoice.total}} EUR</p>' +
  '</body></html>'

// ─── A fake Gotenberg (APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-015) ─────
//
// The E2E harness runs no Gotenberg container, so the spec stands one in: an
// HTTP server answering `POST /forms/chromium/convert/html` that records the
// `index.html` it receives and renders it in a real Chromium — Playwright's
// own, with scripts disabled as the compose recipe runs Gotenberg — returning
// the PDF. What the real one would fetch, this one fetches too, so an absence
// of hits on the internal server is the browser's own verdict.

/** Listen on a free loopback port. */
const listen = (server: Server): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
  })

/** Read a request body whole. */
const bodyOf = async (req: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

/** An internal service that records every request it receives. */
const startRecordingServer = async (): Promise<{
  readonly origin: string
  readonly hits: () => readonly string[]
  readonly close: () => Promise<void>
}> => {
  const hits: string[] = []
  const server = createServer((req, res) => {
    hits.push(req.url ?? '')
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    res.end('internal')
  })
  const port = await listen(server)
  return {
    origin: `http://127.0.0.1:${port}`,
    hits: () => [...hits],
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

/** A Gotenberg stand-in rendering what it receives in Chromium with scripts off. */
const startFakeGotenberg = async (
  browser: Browser
): Promise<{
  readonly url: string
  readonly documents: () => readonly string[]
  readonly close: () => Promise<void>
}> => {
  const documents: string[] = []
  const server = createServer((req, res) => {
    void (async () => {
      const form = await new Request('http://gotenberg.local/', {
        method: 'POST',
        headers: { 'content-type': String(req.headers['content-type']) },
        body: new Uint8Array(await bodyOf(req)),
      }).formData()
      const index = form
        .getAll('files')
        .find((part): part is File => typeof part !== 'string' && part.name === 'index.html')
      const html = index === undefined ? '' : await index.text()
      documents.push(html)
      const context = await browser.newContext({ javaScriptEnabled: false })
      try {
        const page = await context.newPage()
        await page.setContent(html, { waitUntil: 'load' })
        // A meta refresh navigates after load; give it the time to.
        await page.waitForTimeout(1500)
        const pdf = await page.pdf({ format: 'A4', printBackground: true })
        res.writeHead(200, { 'Content-Type': 'application/pdf' })
        res.end(pdf)
      } finally {
        await context.close()
      }
    })().catch((error: unknown) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end(String(error))
    })
  })
  const port = await listen(server)
  return {
    url: `http://127.0.0.1:${port}`,
    documents: () => [...documents],
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

/**
 * A quote layout written to escape the render: a stylesheet import and a
 * refresh BEFORE a late `<head>`, and a CSS background — all aimed at
 * `origin` — around the quote's own text and an inline image.
 */
const hostileQuoteTemplate = (origin: string): string =>
  '<!doctype html>' +
  `<style>@import url("${origin}/import.css");</style>` +
  `<meta http-equiv="refresh" content="0;url=${origin}/refresh">` +
  '<html><head><title>Quote</title></head><body>' +
  `<div style="background-image:url('${origin}/background.png');padding:24px">` +
  'Quote {{quote.number}} — Atelier Dupont</div>' +
  `<img src="data:image/png;base64,${makeTestPng(40, 40).toString('base64')}" width="40" height="40">` +
  '</body></html>'

/**
 * A quote layout hiding a refresh, a stylesheet and a picture — all aimed at
 * `origin` — and a visible fallback line inside `<noscript>`, which a browser
 * with scripts off parses as ordinary markup.
 */
const noscriptQuoteTemplate = (origin: string): string =>
  '<!doctype html><html><head><title>Quote</title></head><body>' +
  '<p>Quote {{quote.number}} — Atelier Dupont</p>' +
  `<noscript><meta http-equiv="refresh" content="0;url=${origin}/refresh">` +
  `<link rel="stylesheet" href="${origin}/noscript.css"><img src="${origin}/noscript.png">` +
  '<p>NOSCRIPT FALLBACK</p></noscript>' +
  '</body></html>'

/** Upload a template into the `templates` bucket and return its key. */
const uploadTemplate = async (request: APIRequestContext, html: string): Promise<string> => {
  const upload = await request.post('/api/buckets/templates/files', {
    multipart: { file: { name: 'quote.html', mimeType: 'text/html', buffer: Buffer.from(html) } },
  })
  expect(upload.status()).toBe(201)
  return (await upload.json()).key
}

test.describe('US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-PDF: Generate PDF Action', () => {
  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-001: An inline HTML template filled from data becomes a PDF carrying the values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation rendering an invoice template from webhook data
      await startServerWithSchema(
        renderApp('issue-invoice', {
          template: { inline: INVOICE_TEMPLATE },
          data: { invoice: '{{trigger.data}}' },
        }),
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: An invoice is issued
      const response = await request.post('/api/automations/issue-invoice/webhook', {
        data: { number: 'INV-2026-0042', customer: 'Acme SARL', total: '1 250.00' },
      })

      // THEN: The result describes a one-page PDF
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.contentType).toBe('application/pdf')
      expect(output.filename).toBe('invoice.pdf')
      expect(output.pages).toBe(1)

      // AND: The stored file is a real PDF whose text carries every value
      const stored = await storage.getFile(output.key)
      expect(stored.content.subarray(0, 5).toString('latin1')).toBe('%PDF-')
      expect(output.size).toBe(stored.content.length)
      const pdf = await readPdf(stored.content)
      expect(pdf.pageCount).toBe(1)
      expect(pdf.pageTexts[0]).toContain('Invoice INV-2026-0042')
      expect(pdf.pageTexts[0]).toContain('Billed to Acme SARL')
      expect(pdf.pageTexts[0]).toContain('Total due: 1 250.00 EUR')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-002: pageSize and orientation set the size of every page',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: One automation printing A4 portrait, one printing A3 landscape
      await startServerWithSchema(
        {
          name: 'print-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: (
            [
              ['a4-portrait', 'A4', 'portrait'],
              ['a3-landscape', 'A3', 'landscape'],
            ] as const
          ).map(([name, pageSize, orientation]) => ({
            name,
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'render',
                type: 'document',
                operator: 'generatePdf',
                props: {
                  template: { inline: '<h1>Floor plan</h1>' },
                  pageSize,
                  orientation,
                  output: { filename: `${name}.pdf` },
                },
              },
              respondWithStepOutput('{{steps.render}}'),
            ],
          })),
        } as AppEncoded,
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Both are rendered
      const portrait = await request.post('/api/automations/a4-portrait/webhook', { data: {} })
      const landscape = await request.post('/api/automations/a3-landscape/webhook', { data: {} })

      // THEN: A4 portrait is 210 × 297 mm, A3 landscape 420 × 297 mm (±1 mm)
      const a4 = await readPdf((await storage.getFile((await portrait.json()).output.key)).content)
      const a3 = await readPdf((await storage.getFile((await landscape.json()).output.key)).content)
      expect(a4.pageSizes[0]?.width).toBeCloseTo(210 * PT_PER_MM, -1)
      expect(a4.pageSizes[0]?.height).toBeCloseTo(297 * PT_PER_MM, -1)
      expect(a3.pageSizes[0]?.width).toBeCloseTo(420 * PT_PER_MM, -1)
      expect(a3.pageSizes[0]?.height).toBeCloseTo(297 * PT_PER_MM, -1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-003: margins move the content away from the page edges by the declared lengths',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: The same letter printed with a 5 mm and with a 40 mm left margin
      // (the template removes the body's own margin, so only the page margin counts)
      const letter = '<body style="margin:0"><p>Dear customer,</p></body>'
      await startServerWithSchema(
        {
          name: 'letters-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: (
            [
              ['narrow-margin', '5mm'],
              ['wide-margin', '40mm'],
            ] as const
          ).map(([name, left]) => ({
            name,
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'render',
                type: 'document',
                operator: 'generatePdf',
                props: {
                  template: { inline: letter },
                  margins: { top: '20mm', left },
                  output: { filename: `${name}.pdf` },
                },
              },
              respondWithStepOutput('{{steps.render}}'),
            ],
          })),
        } as AppEncoded,
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Both letters are printed
      const narrow = await request.post('/api/automations/narrow-margin/webhook', { data: {} })
      const wide = await request.post('/api/automations/wide-margin/webhook', { data: {} })

      // THEN: The text starts at the declared distance from the left edge
      const narrowPdf = await readPdf(
        (await storage.getFile((await narrow.json()).output.key)).content
      )
      const widePdf = await readPdf((await storage.getFile((await wide.json()).output.key)).content)
      expect(narrowPdf.leftmostTextX[0]).toBeGreaterThanOrEqual(5 * PT_PER_MM - 1)
      expect(narrowPdf.leftmostTextX[0]).toBeLessThan(10 * PT_PER_MM)
      expect(widePdf.leftmostTextX[0]).toBeGreaterThanOrEqual(40 * PT_PER_MM - 1)
      expect(widePdf.leftmostTextX[0]).toBeLessThan(45 * PT_PER_MM)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-004: Content longer than one page flows onto further pages and pages equals the stored page count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A delivery note listing every line of an order
      await startServerWithSchema(
        renderApp('delivery-note', {
          template: {
            inline:
              '<h1>Delivery note</h1><table>{{#each lines}}<tr><td>Line {{this.position}}</td><td>{{this.label}}</td></tr>{{/each}}</table>',
          },
          data: { lines: '{{trigger.data.lines}}' },
        }),
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: An order of 150 lines is printed
      const lines = Array.from({ length: 150 }, (_, i) => ({
        position: i + 1,
        label: `Oak shelf bracket, batch ${1000 + i}`,
      }))
      const response = await request.post('/api/automations/delivery-note/webhook', {
        data: { lines },
      })

      // THEN: The document spans several pages, the result says how many,
      // and every line — the first and the last included — is printed
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      const pdf = await readPdf((await storage.getFile(output.key)).content)
      expect(pdf.pageCount).toBeGreaterThan(1)
      expect(output.pages).toBe(pdf.pageCount)
      expect(pdf.pageTexts[0]).toContain('Line 1 ')
      expect(pdf.pageTexts[pdf.pageCount - 1]).toContain('Line 150')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-005: header and footer appear on every page and pageNumber and totalPages print the right numbers',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A three-section report with a header naming the client and a
      // "Page X of Y" footer
      await startServerWithSchema(
        renderApp('quarterly-report', {
          template: {
            inline:
              '<section style="page-break-after:always">Summary</section>' +
              '<section style="page-break-after:always">Detail</section>' +
              '<section>Appendix</section>',
          },
          data: { client: '{{trigger.data.client}}' },
          margins: { top: '25mm', bottom: '25mm' },
          header: { inline: '<div style="font-size:10px">Report for {{client}}</div>' },
          footer: {
            inline: '<div style="font-size:10px">Page {{pageNumber}} of {{totalPages}}</div>',
          },
        }),
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The report is printed
      const response = await request.post('/api/automations/quarterly-report/webhook', {
        data: { client: 'Acme SARL' },
      })

      // THEN: Three pages, each with the header and its own page number
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      const pdf = await readPdf((await storage.getFile(output.key)).content)
      expect(pdf.pageCount).toBe(3)
      pdf.pageTexts.forEach((text, i) => {
        expect(text).toContain('Report for Acme SARL')
        expect(text).toContain(`Page ${i + 1} of 3`)
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-006: A value from data that contains markup is printed as text, and an image it names is never requested',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: An invoice template, and a customer name submitted through a
      // public form that carries markup and a tracking image
      await startServerWithSchema(
        renderApp('issue-invoice', {
          template: { inline: INVOICE_TEMPLATE },
          data: { invoice: '{{trigger.data}}' },
        }),
        { env: { ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } }
      )
      await createAuthenticatedAdmin()
      const injected = `<b>Evil Corp</b><img src="${mockServer.getFileUrl('pixel.png')}">`

      // WHEN: The invoice is issued
      const response = await request.post('/api/automations/issue-invoice/webhook', {
        data: { number: 'INV-7', customer: injected, total: '10.00' },
      })

      // THEN: The markup is printed literally — it was escaped, not rendered
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts[0]).toContain('Billed to <b>Evil Corp</b><img src=')
      expect(pdf.imageCounts[0]).toBe(0)

      // AND: The image was never fetched — even though private outbound calls
      // are allowed here, an escaped tag is text and requests nothing
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-007: A script in the template never runs while the template own content still renders',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A template whose own script would rewrite its paragraph
      await startServerWithSchema(
        renderApp('scripted', {
          template: {
            inline:
              '<p id="body">Static body text</p>' +
              "<script>document.getElementById('body').textContent = 'SCRIPT RAN'</script>",
          },
        }),
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: It is rendered
      const response = await request.post('/api/automations/scripted/webhook', { data: {} })

      // THEN: The static text is printed and the script's text is not
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts[0]).toContain('Static body text')
      expect(pdf.pageTexts[0]).not.toContain('SCRIPT RAN')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-008: A remote stylesheet or image in the template is never requested unless allowRemoteAssets is set',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: A template linking a remote stylesheet and a remote logo, with
      // private outbound calls allowed so only the sandbox can stop them
      await startServerWithSchema(
        renderApp('branded-report', {
          template: {
            inline:
              `<link rel="stylesheet" href="${mockServer.getFileUrl('brand.css')}">` +
              `<img src="${mockServer.getFileUrl('logo.png')}">` +
              '<h1>Quarterly report</h1>',
          },
        }),
        { env: { ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The report is rendered
      const response = await request.post('/api/automations/branded-report/webhook', { data: {} })

      // THEN: The page renders without the remote image…
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts[0]).toContain('Quarterly report')
      expect(pdf.imageCounts[0]).toBe(0)

      // AND: …and neither URL was requested
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-009: With allowRemoteAssets a remote image is fetched through the guarded egress which refuses a private address unless allowed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      const app = renderApp('branded-report', {
        template: {
          inline: `<img src="${mockServer.getFileUrl('logo.png')}"><h1>Quarterly report</h1>`,
        },
        allowRemoteAssets: true,
      })

      // GIVEN: Remote assets allowed by the action, on an operator posture
      // that refuses private-network addresses (the default)
      await startServerWithSchema(app, { env: { ...rendererEnv(), ...DEFAULT_OUTBOUND } })
      await createAuthenticatedAdmin()

      // WHEN: The report is rendered
      const refused = await request.post('/api/automations/branded-report/webhook', { data: {} })

      // THEN: The page renders, but the loopback logo was refused by the egress
      // guard before any request left the engine
      expect(refused.status()).toBe(200)
      const refusedPdf = await readPdf(
        (await storage.getFile((await refused.json()).output.key)).content
      )
      expect(refusedPdf.pageTexts[0]).toContain('Quarterly report')
      expect(refusedPdf.imageCounts[0]).toBe(0)
      expect(await mockServer.getApiRequests()).toHaveLength(0)

      // GIVEN: The same app on a posture that allows private outbound calls
      await startServerWithSchema(app, { env: { ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } })
      await createAuthenticatedAdmin()

      // WHEN: The report is rendered again
      const fetched = await request.post('/api/automations/branded-report/webhook', { data: {} })

      // THEN: The logo was fetched once — by the engine — and drawn on the page
      expect(fetched.status()).toBe(200)
      const fetchedPdf = await readPdf(
        (await storage.getFile((await fetched.json()).output.key)).content
      )
      expect(fetchedPdf.imageCounts[0]).toBe(1)
      const requests = await mockServer.getApiRequests()
      expect(requests).toHaveLength(1)
      expect(requests[0]?.path).toContain('logo.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-010: A template stored in a bucket and named by key renders like an inline one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A letterhead uploaded by the business team into the
      // `templates` bucket, and an automation reading it by key
      await startServerWithSchema(
        renderApp('issue-invoice', {
          template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
          data: { invoice: '{{trigger.data.invoice}}' },
        }),
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()
      const upload = await request.post('/api/buckets/templates/files', {
        multipart: {
          file: {
            name: 'letterhead.html',
            mimeType: 'text/html',
            buffer: Buffer.from(
              '<h1>Atelier Dupont — Invoice {{invoice.number}}</h1><p>{{invoice.customer}}</p>'
            ),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const { key } = await upload.json()

      // WHEN: An invoice is issued with that template
      const response = await request.post('/api/automations/issue-invoice/webhook', {
        data: { templateKey: key, invoice: { number: 'INV-9', customer: 'Acme SARL' } },
      })

      // THEN: The PDF carries the stored template filled with the data
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts[0]).toContain('Atelier Dupont — Invoice INV-9')
      expect(pdf.pageTexts[0]).toContain('Acme SARL')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-011: With no renderer configured the step fails with renderer_unavailable naming the variable and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An invoicing automation on an install with HTML rendering off
      await startServerWithSchema(
        renderApp('issue-invoice', {
          template: { inline: INVOICE_TEMPLATE },
          data: { invoice: '{{trigger.data}}' },
        }),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()

      // WHEN: An invoice is issued
      const response = await request.post('/api/automations/issue-invoice/webhook', {
        data: { number: 'INV-1', customer: 'Acme SARL', total: '10.00' },
      })

      // THEN: The step fails with the typed error, which tells the operator
      // which variable turns rendering on — never a degraded text-only PDF
      const { error, stepOutput } = await expectFailedRender(request, response)
      expect(error).toContain('renderer_unavailable')
      expect(error).toMatch(/RENDERER_(PROVIDER|CHROME_PATH|CDP_URL)/)
      expect((stepOutput as { key?: string } | undefined)?.key).toBeUndefined()
      expect(await storage.listFiles()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-012: A document longer than RENDERER_MAX_PAGES fails with render_limit_exceeded naming the limit and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An operator who caps renders at two pages, and a three-page report
      await startServerWithSchema(
        renderApp('long-report', {
          template: {
            inline:
              '<section style="page-break-after:always">One</section>' +
              '<section style="page-break-after:always">Two</section>' +
              '<section>Three</section>',
          },
        }),
        { env: { ...rendererEnv(), RENDERER_MAX_PAGES: '2' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The report is rendered
      const response = await request.post('/api/automations/long-report/webhook', { data: {} })

      // THEN: The step fails naming the limit, and nothing is stored
      const { error } = await expectFailedRender(request, response)
      expect(error).toContain('render_limit_exceeded')
      expect(error).toContain('RENDERER_MAX_PAGES')
      expect(await storage.listFiles()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-013: A render slower than RENDERER_TIMEOUT_MS fails with render_timeout naming the limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An operator ceiling no real render can meet
      await startServerWithSchema(
        renderApp('issue-invoice', {
          template: { inline: INVOICE_TEMPLATE },
          data: { invoice: '{{trigger.data}}' },
        }),
        { env: { ...rendererEnv(), RENDERER_TIMEOUT_MS: '1' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: An invoice is issued
      const response = await request.post('/api/automations/issue-invoice/webhook', {
        data: { number: 'INV-2', customer: 'Acme SARL', total: '10.00' },
      })

      // THEN: The step fails with the typed timeout, naming the ceiling
      const { error } = await expectFailedRender(request, response)
      expect(error).toContain('render_timeout')
      expect(error).toContain('RENDERER_TIMEOUT_MS')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-014: A config still using file/generatePdf is refused by validate which names document/generatePdf and output',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A config written against the removed operator, and the same
      // automation written against its replacement
      const removed = await createTempConfigFile(
        generatePdfConfig('file', "          filename: 'invoice.pdf'"),
        'yaml'
      )
      const replacement = await createTempConfigFile(
        generatePdfConfig('document', "          output: { filename: 'invoice.pdf' }").replace(
          "template: '<h1>Invoice {{trigger.data.number}}</h1>'",
          "template: { inline: '<h1>Invoice {{trigger.data.number}}</h1>' }"
        ),
        'yaml'
      )

      try {
        // WHEN: Both are validated
        const refused = await captureCliCommand('validate', [removed])
        const accepted = await captureCliCommand('validate', [replacement])

        // THEN: The old operator is refused with a message naming its
        // replacement and the prop to move to — not a bare unknown value
        expect(refused.exitCode).not.toBe(0)
        const message = `${refused.stdout}\n${refused.stderr}`
        expect(message).toContain('file/generatePdf')
        expect(message).toContain('document/generatePdf')
        expect(message).toContain('output')

        // AND: The replacement validates (the control: the refusal is about the
        // operator, not the rest of the config)
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(removed)
        await cleanupTempConfigFile(replacement)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-016: HTML sent to a rendering engine never contains a noscript element, whatever the provider, so nothing inside one can redirect the page or load a resource',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, browser }) => {
      // GIVEN: An internal service nobody outside should reach, a Gotenberg
      // that renders what it receives in a real Chromium with scripts off,
      // and a quote layout in the `templates` bucket hiding a refresh, a
      // stylesheet, a picture and a fallback line inside <noscript>
      const internal = await startRecordingServer()
      const gotenberg = await startFakeGotenberg(browser)
      const props = {
        template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
        data: { quote: '{{trigger.data.quote}}' },
        footer: { inline: '<span>Page {{pageNumber}}</span><noscript>FOOTER FALLBACK</noscript>' },
      }
      try {
        await startServerWithSchema(renderApp('issue-quote', props), {
          env: { RENDERER_PROVIDER: 'gotenberg', RENDERER_URL: gotenberg.url },
        })
        await createAuthenticatedAdmin()
        const key = await uploadTemplate(request, noscriptQuoteTemplate(internal.origin))

        // WHEN: A quote is issued through Gotenberg
        const viaGotenberg = await request.post('/api/automations/issue-quote/webhook', {
          data: { templateKey: key, quote: { number: 'Q-2026-17' } },
        })

        // THEN: The document Gotenberg received holds no noscript and names no
        // internal address, and the internal service received nothing
        expect(viaGotenberg.status()).toBe(200)
        const html = String(gotenberg.documents()[0])
        expect(html).not.toMatch(/<noscript/i)
        expect(html).not.toContain(internal.origin)
        expect(html).not.toContain('NOSCRIPT FALLBACK')
        expect(internal.hits()).toEqual([])

        // AND: The quote itself renders (the positive control)
        const gotenbergPdf = await readPdf(
          (await storage.getFile((await viaGotenberg.json()).output.key)).content
        )
        expect(gotenbergPdf.pageTexts[0]).toContain('Quote Q-2026-17 — Atelier Dupont')
        expect(gotenbergPdf.pageTexts[0]).not.toContain('NOSCRIPT FALLBACK')

        // WHEN: The same quote is issued through the built-in browser engine
        await startServerWithSchema(renderApp('issue-quote', props), { env: rendererEnv() })
        await createAuthenticatedAdmin()
        const webviewKey = await uploadTemplate(request, noscriptQuoteTemplate(internal.origin))
        const viaWebview = await request.post('/api/automations/issue-quote/webhook', {
          data: { templateKey: webviewKey, quote: { number: 'Q-2026-18' } },
        })

        // THEN: Neither the page nor its footer shows what a noscript held,
        // while both render their own text, and nothing reached the service
        expect(viaWebview.status()).toBe(200)
        const webviewPdf = await readPdf(
          (await storage.getFile((await viaWebview.json()).output.key)).content
        )
        const text = webviewPdf.pageTexts.join('\n')
        expect(text).toContain('Quote Q-2026-18 — Atelier Dupont')
        expect(text).toContain('Page 1')
        expect(text).not.toContain('NOSCRIPT FALLBACK')
        expect(text).not.toContain('FOOTER FALLBACK')
        expect(internal.hits()).toEqual([])
      } finally {
        await gotenberg.close()
        await internal.close()
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-015: With RENDERER_PROVIDER gotenberg a template read from a bucket that redirects the page imports a stylesheet before a late head or loads a CSS background reaches no address on the network while its own text and an inline data image still render',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, browser }) => {
      // GIVEN: An internal service nobody outside should reach, a Gotenberg
      // that renders what it receives in a real Chromium with scripts off, and
      // a quote layout in the `templates` bucket — which anyone allowed to
      // write there could have replaced with this one
      const internal = await startRecordingServer()
      const gotenberg = await startFakeGotenberg(browser)
      try {
        await startServerWithSchema(
          renderApp('issue-quote', {
            template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
            data: { quote: '{{trigger.data.quote}}' },
          }),
          { env: { RENDERER_PROVIDER: 'gotenberg', RENDERER_URL: gotenberg.url } }
        )
        await createAuthenticatedAdmin()
        const upload = await request.post('/api/buckets/templates/files', {
          multipart: {
            file: {
              name: 'quote.html',
              mimeType: 'text/html',
              buffer: Buffer.from(hostileQuoteTemplate(internal.origin)),
            },
          },
        })
        expect(upload.status()).toBe(201)
        const { key } = await upload.json()

        // WHEN: A quote is issued with that template
        const response = await request.post('/api/automations/issue-quote/webhook', {
          data: { templateKey: key, quote: { number: 'Q-2026-17' } },
        })

        // THEN: The internal service received nothing — no redirect, no
        // imported stylesheet, no background image
        expect(internal.hits()).toEqual([])

        // AND: The document Gotenberg received names no network address, and
        // carries its policy before any of the template's own bytes
        const [received] = gotenberg.documents()
        expect(received).toBeDefined()
        const html = String(received)
        expect(html).not.toContain(internal.origin)
        expect(html).not.toMatch(/http-equiv\s*=\s*["']?refresh/i)
        expect(html).not.toMatch(/@import/i)
        const policy = html.indexOf('Content-Security-Policy')
        expect(policy).toBeGreaterThanOrEqual(0)
        expect(policy).toBeLessThan(html.indexOf('<style'))

        // AND: The quote still renders, its inline image included (the positive control)
        expect(response.status()).toBe(200)
        expect(html).toContain('data:image/png;base64,')
        const pdf = await readPdf(
          (await storage.getFile((await response.json()).output.key)).content
        )
        expect(pdf.pageTexts[0]).toContain('Quote Q-2026-17 — Atelier Dupont')
        expect(pdf.imageCounts[0]).toBe(1)
      } finally {
        await gotenberg.close()
        await internal.close()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-017: With allowRemoteAssets a remote image whose host name resolves to a private address is refused like a private address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: Remote assets allowed by the action, on the default posture that
      // refuses private-network addresses, and a logo served under
      // `brand-assets.test` — a name that spells nothing private but resolves
      // to the loopback mock. Names leave through the mock as an HTTP proxy, so
      // a logo the guard wrongly lets through is fetched and counted instead of
      // failing at the machine's own resolver.
      const proxy = new URL(mockServer.getApiUrl('')).origin
      const direct = 'localhost,127.0.0.1,::1'
      const logo = mockServer
        .getFileUrl('logo.png')
        .replace('://127.0.0.1:', '://brand-assets.test:')
      await startServerWithSchema(
        renderApp('branded-report', {
          template: { inline: `<img src="${logo}"><h1>Quarterly report</h1>` },
          allowRemoteAssets: true,
        }),
        {
          env: {
            ...rendererEnv(),
            ...DEFAULT_OUTBOUND,
            SOVRIUM_TEST_RESOLVE_HOST: 'brand-assets.test=127.0.0.1',
            HTTP_PROXY: proxy,
            http_proxy: proxy,
            NO_PROXY: direct,
            no_proxy: direct,
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: The report is rendered
      const response = await request.post('/api/automations/branded-report/webhook', { data: {} })

      // THEN: The page renders without the logo, and no request for it left the engine
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts[0]).toContain('Quarterly report')
      expect(pdf.imageCounts[0]).toBe(0)
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-REGRESSION: A developer issues a paginated invoice from an HTML template with data that cannot inject markup or reach the network',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      mockServer,
      browser,
    }) => {
      test.setTimeout(180_000)
      const remoteLogo = mockServer.getFileUrl('logo.png')

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-001: An inline HTML template filled from data becomes a PDF carrying the values', async () => {
        await startServerWithSchema(
          {
            name: 'invoicing-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [{ name: 'templates' }],
            automations: [
              {
                name: 'issue-invoice',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'render',
                    type: 'document',
                    operator: 'generatePdf',
                    props: {
                      template: { inline: INVOICE_TEMPLATE },
                      data: { invoice: '{{trigger.data}}' },
                      output: { filename: 'invoice.pdf' },
                    },
                  },
                  respondWithStepOutput('{{steps.render}}'),
                ],
              },
              {
                name: 'printed-report',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'render',
                    type: 'document',
                    operator: 'generatePdf',
                    props: {
                      template: {
                        inline:
                          `<img src="${remoteLogo}">` +
                          "<p id=\"body\">Static body text</p><script>document.getElementById('body').textContent = 'SCRIPT RAN'</script>" +
                          '<table>{{#each lines}}<tr><td>Line {{this.position}}</td></tr>{{/each}}</table>',
                      },
                      data: { client: '{{trigger.data.client}}', lines: '{{trigger.data.lines}}' },
                      pageSize: 'A3',
                      orientation: 'landscape',
                      margins: { top: '25mm', bottom: '25mm', left: '40mm' },
                      header: { inline: '<div style="font-size:10px">Report for {{client}}</div>' },
                      footer: {
                        inline:
                          '<div style="font-size:10px">Page {{pageNumber}} of {{totalPages}}</div>',
                      },
                      output: { filename: 'report.pdf' },
                    },
                  },
                  respondWithStepOutput('{{steps.render}}'),
                ],
              },
              {
                name: 'stored-template',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'render',
                    type: 'document',
                    operator: 'generatePdf',
                    props: {
                      template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
                      data: { invoice: '{{trigger.data.invoice}}' },
                      output: { filename: 'stored.pdf' },
                    },
                  },
                  respondWithStepOutput('{{steps.render}}'),
                ],
              },
            ],
          } as AppEncoded,
          { env: { ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } }
        )
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/issue-invoice/webhook', {
          data: { number: 'INV-2026-0042', customer: 'Acme SARL', total: '1 250.00' },
        })
        expect(response.status()).toBe(200)
        const { output } = await response.json()
        expect(output.contentType).toBe('application/pdf')
        expect(output.pages).toBe(1)
        const pdf = await readPdf((await storage.getFile(output.key)).content)
        expect(pdf.pageTexts[0]).toContain('Invoice INV-2026-0042')
        expect(pdf.pageTexts[0]).toContain('Billed to Acme SARL')
      })

      const lines = Array.from({ length: 150 }, (_, i) => ({ position: i + 1 }))

      const report =
        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-002: pageSize and orientation set the size of every page', async () => {
          const response = await request.post('/api/automations/printed-report/webhook', {
            data: { client: 'Acme SARL', lines },
          })
          expect(response.status()).toBe(200)
          const { output } = await response.json()
          const pdf = await readPdf((await storage.getFile(output.key)).content)
          pdf.pageSizes.forEach((size) => {
            expect(size.width).toBeCloseTo(420 * PT_PER_MM, -1)
            expect(size.height).toBeCloseTo(297 * PT_PER_MM, -1)
          })
          return { output, pdf }
        })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-003: margins move the content away from the page edges by the declared lengths', async () => {
        expect(report.pdf.leftmostTextX[0]).toBeGreaterThanOrEqual(40 * PT_PER_MM - 1)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-004: Content longer than one page flows onto further pages and pages equals the stored page count', async () => {
        expect(report.pdf.pageCount).toBeGreaterThan(1)
        expect(report.output.pages).toBe(report.pdf.pageCount)
        expect(report.pdf.pageTexts[report.pdf.pageCount - 1]).toContain('Line 150')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-005: header and footer appear on every page and pageNumber and totalPages print the right numbers', async () => {
        report.pdf.pageTexts.forEach((text, i) => {
          expect(text).toContain('Report for Acme SARL')
          expect(text).toContain(`Page ${i + 1} of ${report.pdf.pageCount}`)
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-006: A value from data that contains markup is printed as text, and an image it names is never requested', async () => {
        const response = await request.post('/api/automations/issue-invoice/webhook', {
          data: {
            number: 'INV-7',
            customer: `<b>Evil Corp</b><img src="${remoteLogo}">`,
            total: '1',
          },
        })
        const pdf = await readPdf(
          (await storage.getFile((await response.json()).output.key)).content
        )
        expect(pdf.pageTexts[0]).toContain('Billed to <b>Evil Corp</b><img src=')
        expect(pdf.imageCounts[0]).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-007: A script in the template never runs while the template own content still renders', async () => {
        expect(report.pdf.pageTexts[0]).toContain('Static body text')
        expect(report.pdf.pageTexts.join(' ')).not.toContain('SCRIPT RAN')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-008: A remote stylesheet or image in the template is never requested unless allowRemoteAssets is set', async () => {
        expect(report.pdf.imageCounts[0]).toBe(0)
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-009: With allowRemoteAssets a remote image is fetched through the guarded egress which refuses a private address unless allowed', async () => {
        const app = renderApp('branded-report', {
          template: { inline: `<img src="${remoteLogo}"><h1>Quarterly report</h1>` },
          allowRemoteAssets: true,
        })
        await startServerWithSchema(app, { env: { ...rendererEnv(), ...DEFAULT_OUTBOUND } })
        await createAuthenticatedAdmin()
        const refused = await request.post('/api/automations/branded-report/webhook', { data: {} })
        const refusedPdf = await readPdf(
          (await storage.getFile((await refused.json()).output.key)).content
        )
        expect(refusedPdf.imageCounts[0]).toBe(0)
        expect(await mockServer.getApiRequests()).toHaveLength(0)

        await startServerWithSchema(app, { env: { ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } })
        await createAuthenticatedAdmin()
        const fetched = await request.post('/api/automations/branded-report/webhook', { data: {} })
        const fetchedPdf = await readPdf(
          (await storage.getFile((await fetched.json()).output.key)).content
        )
        expect(fetchedPdf.imageCounts[0]).toBe(1)
        expect(await mockServer.getApiRequests()).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-017: With allowRemoteAssets a remote image whose host name resolves to a private address is refused', async () => {
        const proxy = new URL(mockServer.getApiUrl('')).origin
        const direct = 'localhost,127.0.0.1,::1'
        const logo = remoteLogo.replace('://127.0.0.1:', '://brand-assets.test:')
        await startServerWithSchema(
          renderApp('branded-report', {
            template: { inline: `<img src="${logo}"><h1>Quarterly report</h1>` },
            allowRemoteAssets: true,
          }),
          {
            env: {
              ...rendererEnv(),
              ...DEFAULT_OUTBOUND,
              SOVRIUM_TEST_RESOLVE_HOST: 'brand-assets.test=127.0.0.1',
              HTTP_PROXY: proxy,
              http_proxy: proxy,
              NO_PROXY: direct,
              no_proxy: direct,
            },
          }
        )
        await createAuthenticatedAdmin()
        const requestsBefore = (await mockServer.getApiRequests()).length
        const response = await request.post('/api/automations/branded-report/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const pdf = await readPdf(
          (await storage.getFile((await response.json()).output.key)).content
        )
        expect(pdf.pageTexts[0]).toContain('Quarterly report')
        expect(pdf.imageCounts[0]).toBe(0)
        expect(await mockServer.getApiRequests()).toHaveLength(requestsBefore)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-010: A template stored in a bucket and named by key renders like an inline one', async () => {
        await startServerWithSchema(
          renderApp('issue-invoice', {
            template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
            data: { invoice: '{{trigger.data.invoice}}' },
          }),
          { env: rendererEnv() }
        )
        await createAuthenticatedAdmin()
        const upload = await request.post('/api/buckets/templates/files', {
          multipart: {
            file: {
              name: 'letterhead.html',
              mimeType: 'text/html',
              buffer: Buffer.from('<h1>Atelier Dupont — Invoice {{invoice.number}}</h1>'),
            },
          },
        })
        const { key } = await upload.json()
        const response = await request.post('/api/automations/issue-invoice/webhook', {
          data: { templateKey: key, invoice: { number: 'INV-9' } },
        })
        const pdf = await readPdf(
          (await storage.getFile((await response.json()).output.key)).content
        )
        expect(pdf.pageTexts[0]).toContain('Atelier Dupont — Invoice INV-9')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-011: With no renderer configured the step fails with renderer_unavailable naming the variable and no file is written', async () => {
        await startServerWithSchema(
          renderApp('issue-invoice', { template: { inline: INVOICE_TEMPLATE } }),
          { env: RENDERER_OFF }
        )
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/issue-invoice/webhook', { data: {} })
        const { error } = await expectFailedRender(request, response)
        expect(error).toContain('renderer_unavailable')
        expect(error).toMatch(/RENDERER_(PROVIDER|CHROME_PATH|CDP_URL)/)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-012: A document longer than RENDERER_MAX_PAGES fails with render_limit_exceeded naming the limit and no file is written', async () => {
        await startServerWithSchema(
          renderApp('long-report', {
            template: {
              inline:
                '<section style="page-break-after:always">One</section>' +
                '<section style="page-break-after:always">Two</section>' +
                '<section>Three</section>',
            },
          }),
          { env: { ...rendererEnv(), RENDERER_MAX_PAGES: '2' } }
        )
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/long-report/webhook', { data: {} })
        const { error } = await expectFailedRender(request, response)
        expect(error).toContain('render_limit_exceeded')
        expect(error).toContain('RENDERER_MAX_PAGES')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-013: A render slower than RENDERER_TIMEOUT_MS fails with render_timeout naming the limit', async () => {
        await startServerWithSchema(
          renderApp('issue-invoice', { template: { inline: INVOICE_TEMPLATE } }),
          { env: { ...rendererEnv(), RENDERER_TIMEOUT_MS: '1' } }
        )
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/issue-invoice/webhook', { data: {} })
        const { error } = await expectFailedRender(request, response)
        expect(error).toContain('render_timeout')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-014: A config still using file/generatePdf is refused by validate which names document/generatePdf and output', async () => {
        const removed = await createTempConfigFile(
          [
            'name: invoicing-app',
            'automations:',
            '  - name: issue-invoice',
            '    trigger: { type: webhook, method: POST }',
            '    actions:',
            '      - name: render',
            '        type: file',
            '        operator: generatePdf',
            '        props:',
            "          template: '<h1>Invoice</h1>'",
            "          filename: 'invoice.pdf'",
          ].join('\n'),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [removed])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('document/generatePdf')
        } finally {
          await cleanupTempConfigFile(removed)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-015: With RENDERER_PROVIDER gotenberg a template read from a bucket that redirects the page imports a stylesheet before a late head or loads a CSS background reaches no address on the network while its own text and an inline data image still render', async () => {
        const internal = await startRecordingServer()
        const gotenberg = await startFakeGotenberg(browser)
        try {
          await startServerWithSchema(
            renderApp('issue-quote', {
              template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
              data: { quote: '{{trigger.data.quote}}' },
            }),
            { env: { RENDERER_PROVIDER: 'gotenberg', RENDERER_URL: gotenberg.url } }
          )
          await createAuthenticatedAdmin()
          const upload = await request.post('/api/buckets/templates/files', {
            multipart: {
              file: {
                name: 'quote.html',
                mimeType: 'text/html',
                buffer: Buffer.from(hostileQuoteTemplate(internal.origin)),
              },
            },
          })
          const { key } = await upload.json()
          const response = await request.post('/api/automations/issue-quote/webhook', {
            data: { templateKey: key, quote: { number: 'Q-2026-17' } },
          })
          expect(internal.hits()).toEqual([])
          expect(response.status()).toBe(200)
        } finally {
          await gotenberg.close()
          await internal.close()
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-GENERATEPDF-016: HTML sent to a rendering engine never contains a noscript element, whatever the provider, so nothing inside one can redirect the page or load a resource', async () => {
        const internal = await startRecordingServer()
        const gotenberg = await startFakeGotenberg(browser)
        try {
          // Re-boot: RENDERER_URL names this step's own fake engine, started above
          await startServerWithSchema(
            renderApp('issue-quote', {
              template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
              data: { quote: '{{trigger.data.quote}}' },
            }),
            { env: { RENDERER_PROVIDER: 'gotenberg', RENDERER_URL: gotenberg.url } }
          )
          await createAuthenticatedAdmin()
          const key = await uploadTemplate(request, noscriptQuoteTemplate(internal.origin))
          const response = await request.post('/api/automations/issue-quote/webhook', {
            data: { templateKey: key, quote: { number: 'Q-2026-17' } },
          })
          expect(response.status()).toBe(200)
          expect(String(gotenberg.documents()[0])).not.toMatch(/<noscript/i)
          expect(internal.hits()).toEqual([])
        } finally {
          await gotenberg.close()
          await internal.close()
        }
      })
    }
  )
})
