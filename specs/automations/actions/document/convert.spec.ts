/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  ALLOW_PRIVATE_OUTBOUND,
  DOCX_MIME,
  RENDERER_OFF,
  buildDocx,
  buildZip,
  readPdf,
  readZip,
  rendererEnv,
  wParagraph,
} from '@/specs/fixtures/documents'
import { makeTestPng, readPngDimensions } from '@/specs/fixtures/image'
import {
  PPTX_MIME,
  XLSX_MIME,
  buildXlsx,
  officeEnv,
  startFakeOffice,
} from '@/specs/fixtures/office'
import { expectFailedStep } from '@/specs/fixtures/pdf-tools'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E Tests for the Document Convert Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DOCUMENT-CONVERT
 *
 * The suite runs no Gotenberg, so every office conversion goes to a FAKE office
 * engine (`startFakeOffice`): it speaks Gotenberg's LibreOffice route, records
 * every file it is sent, and answers with a real PDF whose page texts the spec
 * chose. A spec therefore proves both halves: what the engine received (its
 * name, the cleaned package) and that the engine's PDF is what was stored.
 *
 * HTML conversions use the real browser engine (`rendererEnv()`); image
 * conversions use no engine at all (the renderer is switched OFF to prove it).
 */

/**
 * One automation per `[name, props, before?]`: the steps in `before`, then
 * convert, then answer with the convert step's result.
 */
type ConvertAutomation =
  | readonly [string, Record<string, unknown>]
  | readonly [string, Record<string, unknown>, readonly Record<string, unknown>[]]

const convertApp = (automations: readonly ConvertAutomation[]): AppEncoded =>
  ({
    name: 'contracts-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'library' }],
    automations: automations.map(([name, props, before]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        ...(before ?? []),
        {
          name: 'convert',
          type: 'document',
          operator: 'convert',
          props: { output: { filename: `${name}.pdf` }, ...props },
        },
        respondWithStepOutput('{{steps.convert}}'),
      ],
    })),
  }) as AppEncoded

/** Upload a file into the `library` bucket and return its key. */
const upload = async (
  request: APIRequestContext,
  name: string,
  bytes: Buffer,
  mimeType: string
): Promise<string> => {
  const response = await request.post('/api/buckets/library/files', {
    multipart: { file: { name, mimeType, buffer: bytes } },
  })
  expect(response.status()).toBe(201)
  return (await response.json()).key
}

/** The signed contract a business team produced in Word. */
const CONTRACT_DOCX = buildDocx({
  body:
    wParagraph('Service agreement between Atelier Dupont and Acme SARL') +
    wParagraph('Reference CTR-2026-017'),
})

const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

/**
 * A Word file carrying the three things that make LibreOffice open a URL — a
 * linked (external) image, an INCLUDEPICTURE field and an INCLUDETEXT field —
 * beside a web hyperlink, which a PDF reader only displays.
 */
const docxWithExternalLinks = (beacon: string): Buffer =>
  buildZip({
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rId1" Type="${R_NS}/officeDocument" Target="word/document.xml"/>` +
      '</Relationships>',
    'word/_rels/document.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rIdImg" Type="${R_NS}/image" Target="${beacon}/linked.png" TargetMode="External"/>` +
      `<Relationship Id="rIdWeb" Type="${R_NS}/hyperlink" Target="https://www.atelier-dupont.example/terms" TargetMode="External"/>` +
      '</Relationships>',
    'word/document.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>` +
      wParagraph('Terms of service') +
      `<w:p><w:hyperlink r:id="rIdWeb"><w:r><w:t>Read the full terms</w:t></w:r></w:hyperlink></w:p>` +
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> INCLUDEPICTURE "${beacon}/field.png" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>` +
      `<w:p><w:fldSimple w:instr=" INCLUDETEXT &quot;${beacon}/clause.docx&quot; "><w:r><w:t>clause</w:t></w:r></w:fldSimple></w:p>` +
      '<w:sectPr/></w:body></w:document>',
  })

/** A generateDocx step filling the uploaded template, for the step-reference specs. */
const FILL_STEP = {
  name: 'fill',
  type: 'document',
  operator: 'generateDocx',
  props: {
    template: { key: '{{trigger.data.templateKey}}', bucket: 'library' },
    data: { client: '{{trigger.data.client}}' },
    output: { filename: 'contract.docx' },
  },
}

/** A quote workbook and a pitch deck, as a sales team would upload them. */
const QUOTE_XLSX = buildXlsx([{ name: 'Quote', rows: [[{ value: 'Quote Q-2026-118' }]] }])
const PITCH_PPTX = buildZip({
  '[Content_Types].xml':
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    '</Types>',
  'ppt/presentation.xml':
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>',
})

const ODF_OFFICE = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0'
const ODF_TEXT = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'
const ODF_TABLE = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0'
const ODF_DRAW = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const ODT_MIME = 'application/vnd.oasis.opendocument.text'
const ODS_MIME = 'application/vnd.oasis.opendocument.spreadsheet'

/** An OpenDocument package: `mimetype` first, then its XML parts. */
const buildOdf = (mimetype: string, parts: Readonly<Record<string, string>>): Buffer =>
  buildZip({ mimetype, ...parts })

const odfRoot = (tag: string, body: string): string =>
  '<?xml version="1.0" encoding="UTF-8"?>' +
  `<office:${tag} xmlns:office="${ODF_OFFICE}" xmlns:text="${ODF_TEXT}" xmlns:table="${ODF_TABLE}" xmlns:draw="${ODF_DRAW}" xmlns:xlink="${XLINK_NS}">` +
  `${body}</office:${tag}>`

/**
 * A text document whose linked picture, linked section and page background
 * point at a beacon — each something LibreOffice fetches when it opens the
 * file — beside a web link and a mail link, which a PDF reader only displays.
 */
const odtWithExternalLinks = (beacon: string): Buffer =>
  buildOdf(ODT_MIME, {
    'content.xml': odfRoot(
      'document-content',
      '<office:body><office:text>' +
        '<text:p>Minutes of the board meeting</text:p>' +
        `<text:p><text:a xlink:href="https://www.atelier-dupont.example/terms">Read the full terms</text:a></text:p>` +
        '<text:p><text:a xlink:href="mailto:board@atelier-dupont.example">Write to the board</text:a></text:p>' +
        `<draw:frame><draw:image xlink:href="${beacon}/linked.png" xlink:type="simple"/></draw:frame>` +
        `<text:section text:name="Annex"><text:section-source xlink:href="${beacon}/annex.odt"/><text:p>Annex</text:p></text:section>` +
        '</office:text></office:body>'
    ),
    'styles.xml': odfRoot(
      'document-styles',
      `<office:styles><style:background-image xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xlink:href="${beacon}/background.png"/></office:styles>`
    ),
  })

/** A spreadsheet whose sheet is linked to a workbook on the beacon. */
const odsWithLinkedSheet = (beacon: string): Buffer =>
  buildOdf(ODS_MIME, {
    'content.xml': odfRoot(
      'document-content',
      '<office:body><office:spreadsheet><table:table table:name="Quote">' +
        `<table:table-source xlink:href="${beacon}/prices.ods" table:mode="copy-all"/>` +
        '<table:table-row><table:table-cell><text:p>Quote Q-2026-118</text:p></table:table-cell></table:table-row>' +
        '</table:table></office:spreadsheet></office:body>'
    ),
  })

/** A pitch deck whose slide links a picture on the beacon. */
const pptxWithLinkedPicture = (beacon: string): Buffer =>
  buildZip({
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      '</Types>',
    'ppt/presentation.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>',
    'ppt/slides/slide1.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R_NS}">` +
      '<p:cSld><p:spTree><p:pic><p:blipFill><a:blip r:link="rIdImg"/></p:blipFill></p:pic></p:spTree></p:cSld></p:sld>',
    'ppt/slides/_rels/slide1.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rIdImg" Type="${R_NS}/image" Target="${beacon}/slide.png" TargetMode="External"/>` +
      `<Relationship Id="rIdWeb" Type="${R_NS}/hyperlink" Target="https://www.atelier-dupont.example/pricing" TargetMode="External"/>` +
      '</Relationships>',
  })

/** A letter in RTF, whose INCLUDEPICTURE field would make LibreOffice fetch the beacon. */
const rtfLetter = (beacon: string): Buffer =>
  Buffer.from(
    `{\\rtf1\\ansi Dear client,\\par {\\field{\\*\\fldinst INCLUDEPICTURE "${beacon}/letter.png"}}}`
  )

/** A Word template filled by generateDocx under a name the request chooses. */
const FILL_NAMED_STEP = {
  ...FILL_STEP,
  props: { ...FILL_STEP.props, output: { filename: '{{trigger.data.filename}}' } },
}

test.describe('US-AUTOMATIONS-ACTIONS-DOCUMENT-CONVERT: Document convert', () => {
  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-001: A Word document stored in a bucket is converted by the office engine into a PDF, and the result reports its content type and page count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An office engine that answers with a two-page PDF, and a contract
      // the business team uploaded
      const office = await startFakeOffice({
        pages: ['Service agreement - page 1', 'Signatures - page 2'],
      })
      try {
        await startServerWithSchema(
          convertApp([
            ['contract-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
          ]),
          { env: officeEnv(office) }
        )
        await createAuthenticatedAdmin()
        const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)

        // WHEN: The contract is converted
        const response = await request.post('/api/automations/contract-to-pdf/webhook', {
          data: { key },
        })

        // THEN: The engine was sent the Word file on Gotenberg's LibreOffice route
        expect(response.status()).toBe(200)
        expect(office.requests).toHaveLength(1)
        expect(office.requests[0]?.method).toBe('POST')
        expect(office.requests[0]?.path).toBe('/forms/libreoffice/convert')
        expect(office.requests[0]?.files).toHaveLength(1)
        expect(office.requests[0]?.files[0]?.name).toMatch(/\.docx$/)
        const sent = readZip(office.requests[0]?.files[0]?.bytes ?? Buffer.alloc(0))
        expect(sent['word/document.xml']).toContain('Reference CTR-2026-017')

        // AND: The step stored the engine's PDF and reports it
        const { output } = await response.json()
        expect(output.contentType).toBe('application/pdf')
        expect(output.filename).toBe('contract-to-pdf.pdf')
        expect(output.pages).toBe(2)
        const pdf = await readPdf((await storage.getFile(output.key)).content)
        expect(pdf.pageCount).toBe(2)
        expect(pdf.pageTexts[1]).toContain('Signatures - page 2')
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-002: A spreadsheet and a presentation reach the office engine under their own extension, so each is converted as what it is',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: One conversion automation and a quote workbook and a pitch deck
      // uploaded under names that say what they are
      const office = await startFakeOffice()
      try {
        await startServerWithSchema(
          convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
          { env: officeEnv(office) }
        )
        await createAuthenticatedAdmin()
        const quoteKey = await upload(request, 'quote.xlsx', QUOTE_XLSX, XLSX_MIME)
        const deckKey = await upload(request, 'pitch.pptx', PITCH_PPTX, PPTX_MIME)

        // WHEN: Both are converted
        const quote = await request.post('/api/automations/to-pdf/webhook', {
          data: { key: quoteKey },
        })
        const deck = await request.post('/api/automations/to-pdf/webhook', {
          data: { key: deckKey },
        })

        // THEN: LibreOffice picks its import filter from the extension, so each
        // file reached it named as a workbook and as a presentation
        expect(quote.status()).toBe(200)
        expect(deck.status()).toBe(200)
        expect(office.requests.map((r) => r.files[0]?.name.split('.').pop())).toEqual([
          'xlsx',
          'pptx',
        ])
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-003: inputType names the type of a file whose name carries no extension',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A workbook stored by an export job under a name with no
      // extension and a generic content type, and a step that names its type
      const office = await startFakeOffice()
      try {
        await startServerWithSchema(
          convertApp([
            [
              'export-to-pdf',
              { input: { key: '{{trigger.data.key}}', bucket: 'library' }, inputType: 'xlsx' },
            ],
          ]),
          { env: officeEnv(office) }
        )
        await createAuthenticatedAdmin()
        const key = await upload(request, 'export-2026-q3', QUOTE_XLSX, 'application/octet-stream')

        // WHEN: It is converted
        const response = await request.post('/api/automations/export-to-pdf/webhook', {
          data: { key },
        })

        // THEN: The engine received it as a workbook
        expect(response.status()).toBe(200)
        expect(office.requests[0]?.files[0]?.name).toMatch(/\.xlsx$/)
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-004: External relationships and fetching field codes are removed before the office engine receives a Word document, while its web links remain',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A Word file whose linked image and INCLUDEPICTURE / INCLUDETEXT
      // fields point at a beacon, beside an ordinary web link
      const office = await startFakeOffice()
      try {
        await startServerWithSchema(
          convertApp([
            ['terms-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
          ]),
          { env: { ...officeEnv(office), ...ALLOW_PRIVATE_OUTBOUND } }
        )
        await createAuthenticatedAdmin()
        const beacon = mockServer.getApiUrl('beacon')
        const key = await upload(request, 'terms.docx', docxWithExternalLinks(beacon), DOCX_MIME)

        // WHEN: It is converted
        const response = await request.post('/api/automations/terms-to-pdf/webhook', {
          data: { key },
        })

        // THEN: The package the engine received names the beacon nowhere
        expect(response.status()).toBe(200)
        const sent = readZip(office.requests[0]?.files[0]?.bytes ?? Buffer.alloc(0))
        const everyPart = Object.values(sent).join('\n')
        expect(everyPart).not.toContain(beacon)
        expect(sent['word/document.xml']).not.toMatch(/INCLUDEPICTURE|INCLUDETEXT/)

        // AND: The web link and the visible text are kept
        expect(sent['word/_rels/document.xml.rels']).toContain(
          'https://www.atelier-dupont.example/terms'
        )
        expect(sent['word/document.xml']).toContain('Read the full terms')

        // AND: Nothing on the engine side fetched the beacon either
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-005: A document generated by a previous step is converted through its step reference',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A Word template the business team uploaded, filled by
      // generateDocx, then converted from that step's output
      const office = await startFakeOffice()
      try {
        await startServerWithSchema(
          convertApp([['fill-and-convert', { input: { step: 'fill' } }, [FILL_STEP]]]),
          { env: officeEnv(office) }
        )
        await createAuthenticatedAdmin()
        const templateKey = await upload(
          request,
          'template.docx',
          buildDocx({ body: wParagraph('Contract for {{client.name}}') }),
          DOCX_MIME
        )

        // WHEN: The automation fills the contract and converts it
        const response = await request.post('/api/automations/fill-and-convert/webhook', {
          data: { templateKey, client: { name: 'Acme SARL' } },
        })

        // THEN: The engine received the FILLED document, not the template
        expect(response.status()).toBe(200)
        const sent = readZip(office.requests[0]?.files[0]?.bytes ?? Buffer.alloc(0))
        expect(sent['word/document.xml']).toContain('Contract for Acme SARL')
        expect(sent['word/document.xml']).not.toContain('{{client.name}}')
        expect((await response.json()).output.contentType).toBe('application/pdf')
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-006: An HTML file is converted by the browser engine, its tags printed as written, and the office engine is never called',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: Both engines configured, and an HTML newsletter archived in a
      // bucket that happens to contain double-brace text
      const office = await startFakeOffice()
      try {
        await startServerWithSchema(
          convertApp([
            ['archive-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
          ]),
          { env: { ...officeEnv(office), ...rendererEnv() } }
        )
        await createAuthenticatedAdmin()
        const key = await upload(
          request,
          'newsletter.html',
          Buffer.from(
            '<h1>October newsletter</h1><p>Use {{coupon}} at checkout: it is printed as written.</p>'
          ),
          'text/html'
        )

        // WHEN: It is converted
        const response = await request.post('/api/automations/archive-to-pdf/webhook', {
          data: { key },
        })

        // THEN: The browser engine rendered it, untemplated
        expect(response.status()).toBe(200)
        const pdf = await readPdf(
          (await storage.getFile((await response.json()).output.key)).content
        )
        expect(pdf.pageTexts[0]).toContain('October newsletter')
        expect(pdf.pageTexts[0]).toContain('Use {{coupon}} at checkout')

        // AND: The office engine was never called for an HTML file
        expect(office.requests).toHaveLength(0)
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-007: A script in a converted HTML file never runs, and a remote image it names is never requested',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: An HTML file a user uploaded, with a script and a tracking image,
      // on a posture that allows private outbound calls so only the sandbox
      // can stop the image
      await startServerWithSchema(
        convertApp([
          ['upload-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
        ]),
        { env: { ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } }
      )
      await createAuthenticatedAdmin()
      const key = await upload(
        request,
        'statement.html',
        Buffer.from(
          '<p id="body">Statement of account</p>' +
            "<script>document.getElementById('body').textContent = 'SCRIPT RAN'</script>" +
            `<img src="${mockServer.getFileUrl('pixel.png')}">`
        ),
        'text/html'
      )

      // WHEN: It is converted
      const response = await request.post('/api/automations/upload-to-pdf/webhook', {
        data: { key },
      })

      // THEN: The static text is printed, the script's text is not, and no
      // image is drawn
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts[0]).toContain('Statement of account')
      expect(pdf.pageTexts[0]).not.toContain('SCRIPT RAN')
      expect(pdf.imageCounts[0]).toBe(0)

      // AND: The tracking image was never requested
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-008: A PNG image becomes a one-page PDF holding the picture, with no engine configured',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An install with no office engine and no renderer, and a wide
      // photo of a receipt
      await startServerWithSchema(
        convertApp([
          ['receipt-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const photo = makeTestPng(1600, 900)
      expect(readPngDimensions(photo)).toEqual({ width: 1600, height: 900 })
      const key = await upload(request, 'receipt.png', photo, 'image/png')

      // WHEN: It is converted
      const response = await request.post('/api/automations/receipt-to-pdf/webhook', {
        data: { key },
      })

      // THEN: One page holding one picture, turned landscape for a wide photo —
      // the pdf/fromImages layout with its defaults (A4, auto orientation)
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.pages).toBe(1)
      const pdf = await readPdf((await storage.getFile(output.key)).content)
      expect(pdf.pageCount).toBe(1)
      expect(pdf.imageCounts[0]).toBe(1)
      expect(pdf.pageSizes[0]?.width).toBeGreaterThan(pdf.pageSizes[0]?.height ?? Infinity)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-009: With no office engine configured the step fails with office_unavailable naming OFFICE_PROVIDER, and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An install that never set OFFICE_PROVIDER, and a contract
      await startServerWithSchema(
        convertApp([
          ['contract-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
      const filesBefore = (await storage.listFiles()).length

      // WHEN: The contract is converted
      const response = await request.post('/api/automations/contract-to-pdf/webhook', {
        data: { key },
      })

      // THEN: The step fails with the typed error naming the variable to set
      const error = await expectFailedStep(request, response, 'convert')
      expect(error).toContain('office_unavailable')
      expect(error).toContain('OFFICE_PROVIDER')

      // AND: No PDF was written
      expect(await storage.listFiles()).toHaveLength(filesBefore)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-010: With soffice selected and no LibreOffice found the step fails with office_unavailable naming OFFICE_SOFFICE_PATH',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A desktop-style install selecting soffice, pointed at a path
      // that holds no LibreOffice
      await startServerWithSchema(
        convertApp([
          ['contract-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
        ]),
        {
          env: {
            OFFICE_PROVIDER: 'soffice',
            OFFICE_SOFFICE_PATH: '/nonexistent/LibreOffice.app/Contents/MacOS/soffice',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)

      // WHEN: The contract is converted
      const response = await request.post('/api/automations/contract-to-pdf/webhook', {
        data: { key },
      })

      // THEN: The error names the variable that points at LibreOffice
      const error = await expectFailedStep(request, response, 'convert')
      expect(error).toContain('office_unavailable')
      expect(error).toContain('OFFICE_SOFFICE_PATH')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-011: A conversion slower than OFFICE_TIMEOUT_MS fails the step with render_timeout naming the limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An office engine that takes three seconds, and an operator who
      // caps a conversion at one
      const office = await startFakeOffice({ delayMs: 3000 })
      try {
        await startServerWithSchema(
          convertApp([
            ['contract-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
          ]),
          { env: { ...officeEnv(office), OFFICE_TIMEOUT_MS: '1000' } }
        )
        await createAuthenticatedAdmin()
        const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)

        // WHEN: The contract is converted
        const response = await request.post('/api/automations/contract-to-pdf/webhook', {
          data: { key },
        })

        // THEN: The step fails with the typed timeout naming the limit
        const error = await expectFailedStep(request, response, 'convert')
        expect(error).toContain('render_timeout')
        expect(error).toContain('OFFICE_TIMEOUT_MS')
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-012: A file the office engine refuses, or an answer that is not a PDF, fails the step with office_conversion_failed and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An engine that refuses the file
      const refusing = await startFakeOffice({ failWith: 400 })
      try {
        await startServerWithSchema(
          convertApp([
            ['contract-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
          ]),
          { env: officeEnv(refusing) }
        )
        await createAuthenticatedAdmin()
        const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
        const filesBefore = (await storage.listFiles()).length

        // WHEN: The contract is converted
        const refused = await request.post('/api/automations/contract-to-pdf/webhook', {
          data: { key },
        })

        // THEN: The step fails naming the file, and nothing is written
        const refusedError = await expectFailedStep(request, refused, 'convert')
        expect(refusedError).toContain('office_conversion_failed')
        expect(refusedError).toContain('contract.docx')
        expect(await storage.listFiles()).toHaveLength(filesBefore)
      } finally {
        await refusing.stop()
      }

      // GIVEN: An engine that answers 200 with bytes that are not a PDF
      const misbehaving = await startFakeOffice({ body: Buffer.from('<html>login page</html>') })
      try {
        await startServerWithSchema(
          convertApp([
            ['contract-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
          ]),
          { env: officeEnv(misbehaving) }
        )
        await createAuthenticatedAdmin()
        const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
        const filesBefore = (await storage.listFiles()).length

        // WHEN: The contract is converted
        const notPdf = await request.post('/api/automations/contract-to-pdf/webhook', {
          data: { key },
        })

        // THEN: The answer is not stored as if it were the PDF
        const notPdfError = await expectFailedStep(request, notPdf, 'convert')
        expect(notPdfError).toContain('office_conversion_failed')
        expect(await storage.listFiles()).toHaveLength(filesBefore)
      } finally {
        await misbehaving.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-013: A file of a type nothing converts fails the step with unsupported_input, naming the type and the types it converts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Both engines configured, and a voice memo someone attached
      const office = await startFakeOffice()
      try {
        await startServerWithSchema(
          convertApp([
            ['memo-to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
          ]),
          { env: { ...officeEnv(office), ...rendererEnv() } }
        )
        await createAuthenticatedAdmin()
        const key = await upload(
          request,
          'memo.mp3',
          Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0a]),
          'audio/mpeg'
        )

        // WHEN: It is converted
        const response = await request.post('/api/automations/memo-to-pdf/webhook', {
          data: { key },
        })

        // THEN: The step names what it got and what it accepts, and no engine
        // was asked to try
        const error = await expectFailedStep(request, response, 'convert')
        expect(error).toContain('unsupported_input')
        expect(error).toContain('memo.mp3')
        expect(error).toContain('docx, xlsx, pptx, odt, ods, odp, html, png, jpeg and webp')
        expect(office.requests).toHaveLength(0)
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-014: An office file always reaches the engine under a fixed internal file name, never the name it was stored or generated under',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A contract uploaded under the name a person gave it, and a
      // generated letter whose name the request chooses — a name that climbs
      // out of any folder it is joined to
      const office = await startFakeOffice()
      try {
        await startServerWithSchema(
          convertApp([
            ['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
            ['fill-and-convert', { input: { step: 'fill' } }, [FILL_NAMED_STEP]],
          ]),
          { env: officeEnv(office) }
        )
        await createAuthenticatedAdmin()
        const key = await upload(
          request,
          'Contrat Dupont & Fils (2026).docx',
          CONTRACT_DOCX,
          DOCX_MIME
        )
        const templateKey = await upload(
          request,
          'template.docx',
          buildDocx({ body: wParagraph('Letter for {{client.name}}') }),
          DOCX_MIME
        )

        // WHEN: Both are converted
        const stored = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
        const generated = await request.post('/api/automations/fill-and-convert/webhook', {
          data: {
            templateKey,
            client: { name: 'Acme SARL' },
            filename: '../../../../tmp/sovrium-escape.docx',
          },
        })

        // THEN: The engine received each file as input.docx, and nothing of
        // either name
        expect(stored.status()).toBe(200)
        expect(generated.status()).toBe(200)
        expect(office.requests.map((r) => r.files[0]?.name)).toEqual(['input.docx', 'input.docx'])

        // AND: The files themselves arrived intact, and the PDFs were stored
        // under the names the steps configure (the positive control)
        const sent = readZip(office.requests[1]?.files[0]?.bytes ?? Buffer.alloc(0))
        expect(sent['word/document.xml']).toContain('Letter for Acme SARL')
        const { output } = await stored.json()
        expect(output.filename).toBe('to-pdf.pdf')
        expect((await storage.getFile(output.key)).content.subarray(0, 5).toString()).toBe('%PDF-')
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-015: An OOXML or OpenDocument input always reaches the engine with its external links removed, while its web and mail links remain',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: Board minutes (OpenDocument text), a quote sheet linked to a
      // remote price list (OpenDocument spreadsheet) and a pitch deck with a
      // linked picture (PowerPoint), every link aimed at a beacon
      const office = await startFakeOffice()
      try {
        await startServerWithSchema(
          convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
          { env: { ...officeEnv(office), ...ALLOW_PRIVATE_OUTBOUND } }
        )
        await createAuthenticatedAdmin()
        const beacon = mockServer.getApiUrl('beacon')
        const minutes = await upload(request, 'minutes.odt', odtWithExternalLinks(beacon), ODT_MIME)
        const quote = await upload(request, 'quote.ods', odsWithLinkedSheet(beacon), ODS_MIME)
        const deck = await upload(request, 'pitch.pptx', pptxWithLinkedPicture(beacon), PPTX_MIME)

        // WHEN: The three are converted
        const responses = await Promise.all(
          [minutes, quote, deck].map((key) =>
            request.post('/api/automations/to-pdf/webhook', { data: { key } })
          )
        )

        // THEN: Every package the engine received names the beacon nowhere
        expect(responses.map((r) => r.status())).toEqual([200, 200, 200])
        const byType = Object.fromEntries(
          office.requests.map((r) => [
            r.files[0]?.name ?? '',
            readZip(r.files[0]?.bytes ?? Buffer.alloc(0)),
          ])
        )
        expect(Object.keys(byType).sort()).toEqual(['input.odt', 'input.ods', 'input.pptx'].sort())
        Object.values(byType).forEach((parts) => {
          expect(Object.values(parts).join('\n')).not.toContain(beacon)
        })
        expect(byType['input.odt']?.['content.xml']).not.toContain('section-source')
        expect(byType['input.ods']?.['content.xml']).not.toContain('table-source')

        // AND: The web and mail links and the visible text are kept
        const minutesXml = byType['input.odt']?.['content.xml'] ?? ''
        expect(minutesXml).toContain('https://www.atelier-dupont.example/terms')
        expect(minutesXml).toContain('mailto:board@atelier-dupont.example')
        expect(minutesXml).toContain('Minutes of the board meeting')
        expect(byType['input.ods']?.['content.xml']).toContain('Quote Q-2026-118')
        expect(byType['input.pptx']?.['ppt/slides/_rels/slide1.xml.rels']).toContain(
          'https://www.atelier-dupont.example/pricing'
        )
        expect(byType['input.odt']?.['mimetype']).toBe(ODT_MIME)

        // AND: Nothing fetched the beacon
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-016: An RTF file is never accepted: the step fails with unsupported_input, the office engine is never called and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: An office engine, and a letter saved as RTF whose field would
      // fetch a picture — uploaded once with its RTF type and once as a
      // generic file named .rtf
      const office = await startFakeOffice()
      try {
        await startServerWithSchema(
          convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
          { env: officeEnv(office) }
        )
        await createAuthenticatedAdmin()
        const beacon = mockServer.getApiUrl('beacon')
        const typed = await upload(request, 'letter.rtf', rtfLetter(beacon), 'application/rtf')
        const named = await upload(
          request,
          'letter-copy.rtf',
          rtfLetter(beacon),
          'application/octet-stream'
        )
        const filesBefore = (await storage.listFiles()).length

        // WHEN: Both are converted
        const errors = await Promise.all(
          [typed, named].map(async (key) =>
            expectFailedStep(
              request,
              await request.post('/api/automations/to-pdf/webhook', { data: { key } }),
              'convert'
            )
          )
        )

        // THEN: Each step fails with unsupported_input, listing what it
        // converts — RTF not among them
        errors.forEach((error) => {
          expect(error).toContain('unsupported_input')
          expect(error).toContain('docx, xlsx, pptx, odt, ods, odp, html, png, jpeg and webp')
          expect(error).not.toMatch(/, rtf,/)
        })

        // AND: The engine was never called, nothing was written and nothing fetched
        expect(office.requests).toHaveLength(0)
        expect(await storage.listFiles()).toHaveLength(filesBefore)
        expect(await mockServer.getApiRequests()).toHaveLength(0)

        // AND: A Word file still converts in the same app (the positive control)
        const docx = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
        const converted = await request.post('/api/automations/to-pdf/webhook', {
          data: { key: docx },
        })
        expect(converted.status()).toBe(200)
        expect(office.requests).toHaveLength(1)
      } finally {
        await office.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-017: No more than OFFICE_CONCURRENCY conversions run at once in one process; the others wait and then complete',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An office engine that holds each conversion for 800 ms, and an
      // operator who allows one conversion at a time
      const serial = await startFakeOffice({ delayMs: 800 })
      const parallel = await startFakeOffice({ delayMs: 800 })
      try {
        await startServerWithSchema(
          convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
          { env: { ...officeEnv(serial), OFFICE_CONCURRENCY: '1' } }
        )
        await createAuthenticatedAdmin()
        const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)

        // WHEN: Four contracts are converted at the same moment
        const burst = await Promise.all(
          [1, 2, 3, 4].map(() => request.post('/api/automations/to-pdf/webhook', { data: { key } }))
        )

        // THEN: Every conversion completes with a stored PDF
        for (const response of burst) {
          expect(response.status()).toBe(200)
          expect((await response.json()).output.contentType).toBe('application/pdf')
        }

        // AND: The engine received all four, but never more than one at once
        expect(serial.requests).toHaveLength(4)
        expect(serial.maxInFlight()).toBe(1)

        // GIVEN: The same app, with three conversions allowed at once (the
        // positive control: the burst does reach the engine in parallel)
        await startServerWithSchema(
          convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
          { env: { ...officeEnv(parallel), OFFICE_CONCURRENCY: '3' } }
        )
        await createAuthenticatedAdmin()
        const again = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)

        // WHEN: Three contracts are converted at the same moment
        const wide = await Promise.all(
          [1, 2, 3].map(() =>
            request.post('/api/automations/to-pdf/webhook', { data: { key: again } })
          )
        )

        // THEN: All three complete, and the engine held more than one at once
        wide.forEach((response) => expect(response.status()).toBe(200))
        expect(parallel.requests).toHaveLength(3)
        expect(parallel.maxInFlight()).toBeGreaterThan(1)
        expect(parallel.maxInFlight()).toBeLessThanOrEqual(3)
      } finally {
        await serial.stop()
        await parallel.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-REGRESSION: A developer converts a client contract, a quote and a scanned receipt into PDFs, and the office engine is never asked to fetch anything',
    { tag: '@regression' },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      const office = await startFakeOffice({ pages: ['Converted page 1', 'Converted page 2'] })
      try {
        // GIVEN: Both engines, private outbound allowed so only the cleaning
        // and the sandbox can stop a fetch
        await startServerWithSchema(
          convertApp([
            ['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }],
            [
              'export-to-pdf',
              { input: { key: '{{trigger.data.key}}', bucket: 'library' }, inputType: 'xlsx' },
            ],
            ['fill-and-convert', { input: { step: 'fill' } }, [FILL_STEP]],
          ]),
          { env: { ...officeEnv(office), ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } }
        )
        await createAuthenticatedAdmin()
        const beacon = mockServer.getApiUrl('beacon')

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-001: A Word document stored in a bucket is converted by the office engine into a PDF, and the result reports its content type and page count', async () => {
          const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          expect(response.status()).toBe(200)
          const { output } = await response.json()
          expect(output.contentType).toBe('application/pdf')
          expect(output.pages).toBe(2)
          expect(office.requests.at(-1)?.path).toBe('/forms/libreoffice/convert')
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-002: A spreadsheet and a presentation reach the office engine under their own extension, so each is converted as what it is', async () => {
          const quoteKey = await upload(request, 'quote.xlsx', QUOTE_XLSX, XLSX_MIME)
          const deckKey = await upload(request, 'pitch.pptx', PITCH_PPTX, PPTX_MIME)
          await request.post('/api/automations/to-pdf/webhook', { data: { key: quoteKey } })
          await request.post('/api/automations/to-pdf/webhook', { data: { key: deckKey } })
          expect(office.requests.slice(-2).map((r) => r.files[0]?.name.split('.').pop())).toEqual([
            'xlsx',
            'pptx',
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-003: inputType names the type of a file whose name carries no extension', async () => {
          const key = await upload(
            request,
            'export-2026-q3',
            QUOTE_XLSX,
            'application/octet-stream'
          )
          const response = await request.post('/api/automations/export-to-pdf/webhook', {
            data: { key },
          })
          expect(response.status()).toBe(200)
          expect(office.requests.at(-1)?.files[0]?.name).toMatch(/\.xlsx$/)
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-004: External relationships and fetching field codes are removed before the office engine receives a Word document, while its web links remain', async () => {
          const key = await upload(request, 'terms.docx', docxWithExternalLinks(beacon), DOCX_MIME)
          await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          const sent = readZip(office.requests.at(-1)?.files[0]?.bytes ?? Buffer.alloc(0))
          expect(Object.values(sent).join('\n')).not.toContain(beacon)
          expect(sent['word/_rels/document.xml.rels']).toContain(
            'https://www.atelier-dupont.example/terms'
          )
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-005: A document generated by a previous step is converted through its step reference', async () => {
          const templateKey = await upload(
            request,
            'template.docx',
            buildDocx({ body: wParagraph('Contract for {{client.name}}') }),
            DOCX_MIME
          )
          const response = await request.post('/api/automations/fill-and-convert/webhook', {
            data: { templateKey, client: { name: 'Acme SARL' } },
          })
          expect(response.status()).toBe(200)
          const sent = readZip(office.requests.at(-1)?.files[0]?.bytes ?? Buffer.alloc(0))
          expect(sent['word/document.xml']).toContain('Contract for Acme SARL')
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-006: An HTML file is converted by the browser engine, its tags printed as written, and the office engine is never called', async () => {
          const callsBefore = office.requests.length
          const key = await upload(
            request,
            'newsletter.html',
            Buffer.from('<h1>October newsletter</h1><p>Use {{coupon}} at checkout.</p>'),
            'text/html'
          )
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          const pdf = await readPdf(
            (await storage.getFile((await response.json()).output.key)).content
          )
          expect(pdf.pageTexts[0]).toContain('Use {{coupon}} at checkout')
          expect(office.requests).toHaveLength(callsBefore)
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-007: A script in a converted HTML file never runs, and a remote image it names is never requested', async () => {
          const key = await upload(
            request,
            'statement.html',
            Buffer.from(
              '<p id="body">Statement of account</p>' +
                "<script>document.getElementById('body').textContent = 'SCRIPT RAN'</script>" +
                `<img src="${mockServer.getFileUrl('pixel.png')}">`
            ),
            'text/html'
          )
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          const pdf = await readPdf(
            (await storage.getFile((await response.json()).output.key)).content
          )
          expect(pdf.pageTexts[0]).not.toContain('SCRIPT RAN')
          expect(await mockServer.getApiRequests()).toHaveLength(0)
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-008: A PNG image becomes a one-page PDF holding the picture, with no engine configured', async () => {
          const key = await upload(request, 'receipt.png', makeTestPng(1600, 900), 'image/png')
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          const pdf = await readPdf(
            (await storage.getFile((await response.json()).output.key)).content
          )
          expect(pdf.pageCount).toBe(1)
          expect(pdf.imageCounts[0]).toBe(1)
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-013: A file of a type nothing converts fails the step with unsupported_input, naming the type and the types it converts', async () => {
          const key = await upload(
            request,
            'memo.mp3',
            Buffer.from([0x49, 0x44, 0x33]),
            'audio/mpeg'
          )
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          expect(await expectFailedStep(request, response, 'convert')).toContain(
            'unsupported_input'
          )
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-014: An office file always reaches the engine under a fixed internal file name, never the name it was stored or generated under', async () => {
          const key = await upload(
            request,
            'Contrat Dupont & Fils (2026).docx',
            CONTRACT_DOCX,
            DOCX_MIME
          )
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          expect(response.status()).toBe(200)
          expect(office.requests.at(-1)?.files[0]?.name).toBe('input.docx')
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-015: An OOXML or OpenDocument input always reaches the engine with its external links removed, while its web and mail links remain', async () => {
          const key = await upload(request, 'minutes.odt', odtWithExternalLinks(beacon), ODT_MIME)
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          expect(response.status()).toBe(200)
          const sent = readZip(office.requests.at(-1)?.files[0]?.bytes ?? Buffer.alloc(0))
          expect(Object.values(sent).join('\n')).not.toContain(beacon)
          expect(sent['content.xml']).toContain('https://www.atelier-dupont.example/terms')
        })

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-016: An RTF file is never accepted: the step fails with unsupported_input, the office engine is never called and no file is written', async () => {
          const callsBefore = office.requests.length
          const key = await upload(request, 'letter.rtf', rtfLetter(beacon), 'application/rtf')
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          expect(await expectFailedStep(request, response, 'convert')).toContain(
            'unsupported_input'
          )
          expect(office.requests).toHaveLength(callsBefore)
        })
      } finally {
        await office.stop()
      }

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-009: With no office engine configured the step fails with office_unavailable naming OFFICE_PROVIDER, and no file is written', async () => {
        await startServerWithSchema(
          convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
          { env: RENDERER_OFF }
        )
        await createAuthenticatedAdmin()
        const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
        const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
        const error = await expectFailedStep(request, response, 'convert')
        expect(error).toContain('office_unavailable')
        expect(error).toContain('OFFICE_PROVIDER')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-010: With soffice selected and no LibreOffice found the step fails with office_unavailable naming OFFICE_SOFFICE_PATH', async () => {
        await startServerWithSchema(
          convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
          { env: { OFFICE_PROVIDER: 'soffice', OFFICE_SOFFICE_PATH: '/nonexistent/soffice' } }
        )
        await createAuthenticatedAdmin()
        const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
        const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
        expect(await expectFailedStep(request, response, 'convert')).toContain(
          'OFFICE_SOFFICE_PATH'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-011: A conversion slower than OFFICE_TIMEOUT_MS fails the step with render_timeout naming the limit', async () => {
        const slow = await startFakeOffice({ delayMs: 3000 })
        try {
          await startServerWithSchema(
            convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
            { env: { ...officeEnv(slow), OFFICE_TIMEOUT_MS: '1000' } }
          )
          await createAuthenticatedAdmin()
          const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          expect(await expectFailedStep(request, response, 'convert')).toContain(
            'OFFICE_TIMEOUT_MS'
          )
        } finally {
          await slow.stop()
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-012: A file the office engine refuses, or an answer that is not a PDF, fails the step with office_conversion_failed and no file is written', async () => {
        const refusing = await startFakeOffice({ failWith: 400 })
        try {
          await startServerWithSchema(
            convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
            { env: officeEnv(refusing) }
          )
          await createAuthenticatedAdmin()
          const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
          const filesBefore = (await storage.listFiles()).length
          const response = await request.post('/api/automations/to-pdf/webhook', { data: { key } })
          expect(await expectFailedStep(request, response, 'convert')).toContain(
            'office_conversion_failed'
          )
          expect(await storage.listFiles()).toHaveLength(filesBefore)
        } finally {
          await refusing.stop()
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-CONVERT-017: No more than OFFICE_CONCURRENCY conversions run at once in one process; the others wait and then complete', async () => {
        const serial = await startFakeOffice({ delayMs: 800 })
        const parallel = await startFakeOffice({ delayMs: 800 })
        try {
          await startServerWithSchema(
            convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
            { env: { ...officeEnv(serial), OFFICE_CONCURRENCY: '1' } }
          )
          await createAuthenticatedAdmin()
          const key = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
          const burst = await Promise.all(
            [1, 2, 3].map(() => request.post('/api/automations/to-pdf/webhook', { data: { key } }))
          )
          burst.forEach((response) => expect(response.status()).toBe(200))
          expect(serial.requests).toHaveLength(3)
          expect(serial.maxInFlight()).toBe(1)

          await startServerWithSchema(
            convertApp([['to-pdf', { input: { key: '{{trigger.data.key}}', bucket: 'library' } }]]),
            { env: { ...officeEnv(parallel), OFFICE_CONCURRENCY: '3' } }
          )
          await createAuthenticatedAdmin()
          const again = await upload(request, 'contract.docx', CONTRACT_DOCX, DOCX_MIME)
          const wide = await Promise.all(
            [1, 2, 3].map(() =>
              request.post('/api/automations/to-pdf/webhook', { data: { key: again } })
            )
          )
          wide.forEach((response) => expect(response.status()).toBe(200))
          expect(parallel.maxInFlight()).toBeGreaterThan(1)
        } finally {
          await serial.stop()
          await parallel.stop()
        }
      })
    }
  )
})
