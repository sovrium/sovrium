/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `file-preview` component
 *
 * User Story: US-PAGES-MEDIA-FILE-PREVIEW
 * Source: src/domain/models/app/pages/components/component-types/content/file-preview.ts
 *
 * An accounts-payable page: each supplier invoice carries its PDF and a photo
 * of the delivery note. Files are uploaded through the bucket API first, so
 * the preview is asserted against a file that really exists in storage, and
 * every preview address is checked to be a SIGNED one — the reader's
 * permission is the whole security contract of this type.
 */

/** A tiny but well-formed PDF, enough for a browser viewer to open. */
const PDF_BYTES = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
)

/** A 1×1 transparent PNG. */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)

const invoicesApp = (preview: Record<string, unknown>) => ({
  name: 'accounts-payable',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [
    {
      name: 'invoices',
      permissions: { download: ['admin'], upload: ['admin'], sign: ['admin'] },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'supplier_invoices',
      fields: [
        { id: 1, name: 'supplier', type: 'single-line-text' as const },
        { id: 2, name: 'invoice', type: 'single-attachment' as const, bucket: 'invoices' },
        { id: 3, name: 'delivery_note', type: 'single-attachment' as const, bucket: 'invoices' },
        { id: 4, name: 'note_caption', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'invoice',
      path: '/invoices/:id',
      meta: { lang: 'en-GB', title: 'Invoice', description: 'One supplier invoice' },
      dataSource: { table: 'supplier_invoices', mode: 'single' as const, param: 'id' },
      components: [{ type: 'file-preview', ...preview }],
    },
  ],
})

interface UploadedFile {
  readonly name: string
  readonly mimeType: string
  readonly buffer: Buffer
  /** An explicit key to store the file under, instead of a generated one. */
  readonly path?: string
  /** The bucket it is stored in; the invoices bucket unless said. */
  readonly bucket?: string
}

const upload = async (
  request: APIRequestContext,
  { name, mimeType, buffer, path, bucket = 'invoices' }: UploadedFile
): Promise<string> => {
  const response = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: { file: { name, mimeType, buffer }, ...(path === undefined ? {} : { path }) },
  })
  expect(response.status()).toBe(201)
  return ((await response.json()) as { key: string }).key
}

/** Upload the PDF and the photo, then file them on one invoice; returns its id. */
const fileInvoice = async (request: APIRequestContext): Promise<number> => {
  const invoiceKey = await upload(request, {
    name: 'INV-2026-0412.pdf',
    mimeType: 'application/pdf',
    buffer: PDF_BYTES,
  })
  const noteKey = await upload(request, {
    name: 'delivery-note.png',
    mimeType: 'image/png',
    buffer: PNG_BYTES,
  })
  const created = await request.post('/api/tables/supplier_invoices/records', {
    data: {
      supplier: 'Papeterie Morel',
      invoice: { key: invoiceKey, name: 'INV-2026-0412.pdf', type: 'application/pdf' },
      delivery_note: { key: noteKey, name: 'delivery-note.png', type: 'image/png' },
      note_caption: 'Delivery note signed by the warehouse, 3 October',
    },
  })
  expect(created.status()).toBe(201)
  return ((await created.json()) as { id: number }).id
}

// ── Sound and video play in the stage ─────────────────────────────────────────
//
// For an `audio/*` or `video/*` attachment the stage draws the browser's own player, reading the
// same signed address as the PDF viewer and the image, and still offers the download.

/** A 0.1 s silent WAV. */
const VOICE_NOTE_WAV = (() => {
  const samples = 800
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + samples * 2, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(8000, 24)
  buffer.writeUInt32LE(16_000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples * 2, 40)
  return buffer
})()

/** A few bytes labelled as a WebM clip: the stage is judged on its markup and address, not on decoding. */
const SITE_CLIP_WEBM = Buffer.from(
  '1a45dfa3a34286810142f7810142f2810442f381084282847765626d',
  'hex'
)

/** A delivery desk whose invoices carry a voice memo from the driver and a clip of the unloading. */
const deliveryMediaApp = {
  ...invoicesApp({ field: 'voice_memo' }),
  name: 'delivery-media',
  tables: [
    {
      id: 1,
      name: 'supplier_invoices',
      fields: [
        { id: 1, name: 'supplier', type: 'single-line-text' as const },
        { id: 2, name: 'voice_memo', type: 'single-attachment' as const, bucket: 'invoices' },
        { id: 3, name: 'unloading_clip', type: 'single-attachment' as const, bucket: 'invoices' },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'memo',
      path: '/invoices/:id/memo',
      meta: { lang: 'en-GB', title: 'Voice memo', description: 'The driver memo' },
      dataSource: { table: 'supplier_invoices', mode: 'single' as const, param: 'id' },
      components: [{ type: 'file-preview', field: 'voice_memo' }],
    },
    {
      name: 'clip',
      path: '/invoices/:id/clip',
      meta: { lang: 'en-GB', title: 'Unloading clip', description: 'The unloading clip' },
      dataSource: { table: 'supplier_invoices', mode: 'single' as const, param: 'id' },
      components: [{ type: 'file-preview', field: 'unloading_clip' }],
    },
  ],
  // The driver files a memo through a hosted form, which stores `{ url, name, size,
  // mimeType }` and no storage key.
  forms: [
    {
      id: 1,
      name: 'memo',
      title: 'Driver memo',
      submitTo: { table: 'supplier_invoices' },
      fields: [
        { kind: 'table-field' as const, column: 'supplier' },
        { kind: 'table-field' as const, column: 'voice_memo' },
      ],
    },
  ],
}

/** File one memo through the hosted form, as the driver would; returns its invoice id. */
const fileMemoThroughForm = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<string> => {
  const submitted = await request.post('/api/forms/memo/submissions', {
    multipart: {
      supplier: 'Transports Lemaire',
      voice_memo: { name: 'lemaire-memo.wav', mimeType: 'audio/wav', buffer: VOICE_NOTE_WAV },
    },
  })
  expect(submitted.status()).toBe(201)
  const result = await executeQuery('SELECT id FROM supplier_invoices WHERE supplier = $1', [
    'Transports Lemaire',
  ])
  return String((result.rows[0] as { readonly id: number | string }).id)
}

/** File one invoice carrying the memo and the clip; returns its id. */
const fileDeliveryMedia = async (request: APIRequestContext): Promise<number> => {
  const memoKey = await upload(request, {
    name: 'driver-memo.wav',
    mimeType: 'audio/wav',
    buffer: VOICE_NOTE_WAV,
  })
  const clipKey = await upload(request, {
    name: 'unloading.webm',
    mimeType: 'video/webm',
    buffer: SITE_CLIP_WEBM,
  })
  const created = await request.post('/api/tables/supplier_invoices/records', {
    data: {
      supplier: 'Transports Girard',
      voice_memo: { key: memoKey, name: 'driver-memo.wav', type: 'audio/wav' },
      unloading_clip: { key: clipKey, name: 'unloading.webm', type: 'video/webm' },
    },
  })
  expect(created.status()).toBe(201)
  return ((await created.json()) as { id: number }).id
}

// ── A private PDF is framed, its download is not ─────────────────────────────
//
// A signed address answers `Content-Disposition: attachment` with the platform's `X-Frame-Options:
// DENY`, which no frame may show. The PDF stage frames the file in an `<iframe>` on an address
// signed for DISPLAY — a claim bound into the signature — which answers `inline` and may be framed
// by this origin alone, still under `default-src 'none'`. Only a PDF earns it; every download link
// keeps refusing to be framed. The parameter that carries the claim is the implementation's to
// name: these criteria find it as the difference between the frame's address and the download's.

/** An SVG carrying a script — an active type no frame may ever render. */
const ACTIVE_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>window.__framed_svg = true</script><rect width="10" height="10"/></svg>'
)

/** The headers a signed address answers with, lower-cased, plus its status and body. */
interface Served {
  readonly status: number
  readonly disposition: string
  readonly frameOptions: string
  readonly policy: string
  readonly sniffing: string
  readonly body: Buffer
}

const serve = async (request: APIRequestContext, address: string): Promise<Served> => {
  const response = await request.get(address)
  const headers = response.headers()
  return {
    status: response.status(),
    disposition: headers['content-disposition'] ?? '',
    frameOptions: headers['x-frame-options'] ?? '',
    policy: headers['content-security-policy'] ?? '',
    sniffing: headers['x-content-type-options'] ?? '',
    body: Buffer.from(await response.body()),
  }
}

/** Whether an answer lets some page frame it (`SAMEORIGIN` or a non-`'none'` ancestor list). */
const framable = (served: Served): boolean =>
  /sameorigin|allow-from/i.test(served.frameOptions) ||
  /frame-ancestors\s+(?!'none')[^;]+/i.test(served.policy)

/** The PDF stage's frame address and the plain link's, as the page drew them. */
async function stageAddresses(
  page: Page,
  fileName: string
): Promise<{ readonly frame: string; readonly links: readonly string[] }> {
  const stage = page.getByRole('region', { name: fileName })
  await expect(stage).toBeVisible()
  const viewer = stage.locator('iframe')
  await expect(viewer).toHaveCount(1)
  const frame = (await viewer.getAttribute('src')) ?? ''
  const links = await stage
    .locator('a[href]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
  return { frame, links: links.filter((href) => href !== '') }
}

/** The query keys the frame address carries and the download address does not. */
const displayClaimOf = (frame: string, download: string): URLSearchParams => {
  const frameUrl = new URL(frame, 'http://origin.invalid')
  const downloadKeys = new Set(new URL(download, 'http://origin.invalid').searchParams.keys())
  const claim = new URLSearchParams()
  for (const [key, value] of frameUrl.searchParams) {
    if (!downloadKeys.has(key)) claim.set(key, value)
  }
  return claim
}

// ── On the shadcn/ui anatomy (APP-PAGES-FILE-PREVIEW-009) ─────────────────────
//
// The preview's root and each of its faces carry shadcn's part names: a PDF in
// a bordered frame, an image as the `image` type draws one, and a file the
// browser cannot show as an outlined item offering its download.

/** The supplier's ledger export, a file no browser draws in place. */
const LEDGER_CSV = Buffer.from(
  'date,reference,amount\n2026-10-03,INV-2026-0412,1240.00\n2026-10-10,INV-2026-0431,386.50\n'
)

/** The invoice page plus a delivery-note page, so one boot shows all three faces. */
const anatomyApp = {
  ...invoicesApp({ field: 'invoice' }),
  pages: [
    ...invoicesApp({ field: 'invoice' }).pages,
    {
      name: 'delivery-note',
      path: '/invoices/:id/note',
      meta: { lang: 'en-GB', title: 'Delivery note', description: 'The signed delivery note' },
      dataSource: { table: 'supplier_invoices', mode: 'single' as const, param: 'id' },
      components: [{ type: 'file-preview', field: 'delivery_note' }],
    },
  ],
}

/** File the PDF invoice with its photo, then a second invoice carrying the ledger export. */
const fileAnatomyRecords = async (
  request: APIRequestContext
): Promise<{ readonly pdfId: number; readonly ledgerId: number }> => {
  const pdfId = await fileInvoice(request)
  const ledgerKey = await upload(request, {
    name: 'morel-ledger-october.csv',
    mimeType: 'text/csv',
    buffer: LEDGER_CSV,
  })
  const created = await request.post('/api/tables/supplier_invoices/records', {
    data: {
      supplier: 'Papeterie Morel',
      invoice: { key: ledgerKey, name: 'morel-ledger-october.csv', type: 'text/csv' },
    },
  })
  expect(created.status()).toBe(201)
  return { pdfId, ledgerId: ((await created.json()) as { id: number }).id }
}

/**
 * The three faces, read on `data-slot` beside the regions and roles that stay:
 * the root is `file-preview`; the PDF viewer sits inside `file-preview-frame`;
 * the photo is an `image`; the ledger is an outline `item` whose media is an
 * icon, whose title is the file name, whose description names its type, and
 * whose actions hold a Download control drawn as a Button on the signed address.
 */
async function expectFilePreviewAnatomy(
  page: Page,
  { pdfId, ledgerId }: { readonly pdfId: number; readonly ledgerId: number }
): Promise<void> {
  await page.goto(`/invoices/${pdfId}`)
  const root = page.locator('[data-component-type="file-preview"]')
  await expect(root).toHaveAttribute('data-slot', 'file-preview')
  const pdfStage = page.getByRole('region', { name: 'INV-2026-0412.pdf' })
  const frame = pdfStage.locator('[data-slot="file-preview-frame"]')
  await expect(frame).toHaveCount(1)
  await expect(frame.locator('iframe, embed, object')).toHaveCount(1)

  await page.goto(`/invoices/${pdfId}/note`)
  const photo = page
    .getByRole('region', { name: 'delivery-note.png' })
    .getByRole('img', { name: 'delivery-note.png' })
    .first()
  await expect(photo).toHaveAttribute('data-slot', 'image')

  await page.goto(`/invoices/${ledgerId}`)
  const ledgerStage = page.getByRole('region', { name: 'morel-ledger-october.csv' })
  await expect(ledgerStage).toBeVisible()
  const item = ledgerStage.locator('[data-slot="item"]')
  await expect(item).toHaveCount(1)
  await expect(item).toHaveAttribute('data-variant', 'outline')
  await expect(item.locator('[data-slot="item-media"]')).toHaveAttribute('data-variant', 'icon')
  const content = item.locator('[data-slot="item-content"]')
  await expect(content.locator('[data-slot="item-title"]')).toHaveText('morel-ledger-october.csv')
  await expect(content.locator('[data-slot="item-description"]')).toContainText(/csv/i)
  const download = item.locator('[data-slot="item-actions"]').getByRole('button', {
    name: 'Download',
  })
  await expect(download).toHaveAttribute('data-slot', 'button')
  expect((await download.getAttribute('href')) ?? '').toMatch(/[?&](signature|token|sig)=/)
  await expect(ledgerStage).not.toContainText('cannot be shown here')
}

test.describe('US-PAGES-MEDIA-FILE-PREVIEW: File preview', () => {
  test(
    'APP-PAGES-FILE-PREVIEW-001: should show a record’s PDF attachment in a stage named by the file, through a signed address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: an invoice whose PDF is in the invoices bucket
      await startServerWithSchema(invoicesApp({ field: 'invoice' }))
      await createAuthenticatedAdmin()
      const id = await fileInvoice(page.request)

      // WHEN: the invoice page loads
      await page.goto(`/invoices/${id}`)

      // THEN: a region named by the file holds the PDF viewer
      const stage = page.getByRole('region', { name: 'INV-2026-0412.pdf' })
      await expect(stage).toBeVisible()
      const viewer = stage.locator('iframe, embed, object').first()
      await expect(viewer).toBeVisible()

      // AND: the viewer reads a signed address, and a plain link is offered
      const source = (await viewer.getAttribute('src')) ?? (await viewer.getAttribute('data')) ?? ''
      expect(source).toMatch(/[?&](signature|token|sig)=/)
      await expect(stage.getByRole('link', { name: /INV-2026-0412\.pdf/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-002: should draw an image attachment inline with its alternative text from a field and a zoom control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: the delivery-note photo previewed with zoom
      await startServerWithSchema(
        invoicesApp({
          field: 'delivery_note',
          altField: 'note_caption',
          toolbar: ['zoom', 'download'],
        })
      )
      await createAuthenticatedAdmin()
      const id = await fileInvoice(page.request)

      // WHEN: the page loads
      await page.goto(`/invoices/${id}`)

      // THEN: the image carries the caption as its text and the toolbar is drawn in order
      await expect(
        page.getByRole('img', { name: 'Delivery note signed by the warehouse, 3 October' })
      ).toBeVisible()
      await expect(page.getByRole('toolbar').getByRole('button')).toHaveText([/Zoom/, /Download/])
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-003: should preview a fixed file of a bucket named by its key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: a page previewing the payment terms by their fixed key, and that file uploaded there
      await startServerWithSchema(
        invoicesApp({ file: { bucket: 'invoices', key: 'policies/payment-terms.pdf' } })
      )
      await createAuthenticatedAdmin()
      await upload(page.request, {
        name: 'payment-terms.pdf',
        mimeType: 'application/pdf',
        buffer: PDF_BYTES,
        path: 'policies/payment-terms.pdf',
      })
      const id = await fileInvoice(page.request)

      // WHEN: the page loads
      await page.goto(`/invoices/${id}`)

      // THEN: the fixed file is previewed, not the record's attachment
      await expect(page.getByRole('region', { name: 'payment-terms.pdf' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'INV-2026-0412.pdf' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-004: should draw no preview and leak no file address to a reader who may not read the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: an invoice filed by an admin
      await startServerWithSchema(invoicesApp({ field: 'invoice' }))
      await createAuthenticatedAdmin()
      const id = await fileInvoice(page.request)

      // AND: the admin herself sees the preview — the positive control without
      // which the absence below would hold of a page that previews nothing
      await page.goto(`/invoices/${id}`)
      await expect(page.getByRole('region', { name: 'INV-2026-0412.pdf' })).toBeVisible()

      // WHEN: a member, whom the table does not admit, opens the page
      await createAuthenticatedMember({ email: 'intern@morel.example' })
      const response = await page.goto(`/invoices/${id}`)

      // THEN: the page answers as if the invoice did not exist
      expect(response?.status()).toBe(404)
      expect(await page.content()).not.toContain('INV-2026-0412')
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-005: should refuse a preview that names both an attachment field and a fixed file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a config naming both addresses
      // WHEN: the server starts with it
      const boot = startServerWithSchema(
        invoicesApp({ field: 'invoice', file: { bucket: 'invoices', key: 'terms.pdf' } })
      )

      // THEN: the config is refused at startup naming the two keys
      await expect(boot).rejects.toThrow(/file-preview.*field.*file/s)
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-009: should name the preview and its faces with shadcn/ui parts, drawing a file the browser cannot show as an outlined item offering its download',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: an invoice with its PDF and delivery-note photo, and a second
      // invoice carrying the supplier's ledger export as a CSV
      await startServerWithSchema(anatomyApp)
      await createAuthenticatedAdmin()
      const records = await fileAnatomyRecords(page.request)

      // WHEN: the accountant opens each record page
      // THEN: the PDF sits in the preview frame, the photo is an image, and
      // the ledger is an outlined item offering its download
      await expectFilePreviewAnatomy(page, records)
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-REGRESSION: an accountant reads an invoice and its delivery note on the record page',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      page,
    }) => {
      let id = 0

      await test.step('APP-PAGES-FILE-PREVIEW-005: both addresses are refused', async () => {
        await expect(
          startServerWithSchema(
            invoicesApp({ field: 'invoice', file: { bucket: 'invoices', key: 'x.pdf' } })
          )
        ).rejects.toThrow(/file-preview/)
      })

      await test.step('APP-PAGES-FILE-PREVIEW-001: the PDF in a named stage', async () => {
        await startServerWithSchema(invoicesApp({ field: 'invoice' }))
        await createAuthenticatedAdmin()
        id = await fileInvoice(page.request)
        await page.goto(`/invoices/${id}`)
        await expect(page.getByRole('region', { name: 'INV-2026-0412.pdf' })).toBeVisible()
      })

      await test.step('APP-PAGES-FILE-PREVIEW-010: the PDF is framed on its display address', async () => {
        const { frame } = await stageAddresses(page, 'INV-2026-0412.pdf')
        const served = await serve(page.request, frame)
        expect(served.status).toBe(200)
        expect(served.disposition).toMatch(/^inline\b/i)
        expect(served.frameOptions).toMatch(/^sameorigin$/i)
        expect(served.policy).toMatch(/frame-ancestors\s+'self'\s*(;|$)/)
        expect(served.policy).toMatch(/default-src\s+'none'/)
      })

      await test.step('APP-PAGES-FILE-PREVIEW-012: the display claim cannot be added by hand', async () => {
        const { frame, links } = await stageAddresses(page, 'INV-2026-0412.pdf')
        const download = links[0] ?? ''
        const forged = new URL(download, 'http://origin.invalid')
        for (const [key, value] of displayClaimOf(frame, download))
          forged.searchParams.set(key, value)
        // 403 OK: a signed address that does not verify is refused 403 by the signed-download contract; it names no object, so it is no existence oracle
        expect((await serve(page.request, `${forged.pathname}${forged.search}`)).status).toBe(403)
      })

      await test.step('APP-PAGES-FILE-PREVIEW-013: a non-PDF called a PDF is never framable', async () => {
        const key = await upload(page.request, {
          name: 'statement.svg',
          mimeType: 'image/svg+xml',
          buffer: ACTIVE_SVG,
        })
        const created = await page.request.post('/api/tables/supplier_invoices/records', {
          data: {
            supplier: 'Papeterie Morel',
            invoice: { key, name: 'statement.pdf', type: 'application/pdf' },
          },
        })
        const svgId = ((await created.json()) as { id: number }).id
        await page.goto(`/invoices/${svgId}`)
        const addresses = await page
          .getByRole('region', { name: 'statement.pdf' })
          .locator('iframe[src], a[href]')
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute('src') ?? node.getAttribute('href') ?? '')
          )
        for (const address of addresses) {
          const served = await serve(page.request, address)
          expect(served.disposition).not.toMatch(/^inline\b/i)
          expect(framable(served)).toBe(false)
        }
      })

      await test.step('APP-PAGES-FILE-PREVIEW-011: every download link stays an unframable attachment', async () => {
        await startServerWithSchema(
          invoicesApp({ field: 'invoice', toolbar: ['download', 'open'] })
        )
        await createAuthenticatedAdmin()
        id = await fileInvoice(page.request)
        await page.goto(`/invoices/${id}`)
        const { links } = await stageAddresses(page, 'INV-2026-0412.pdf')
        for (const link of links) {
          const served = await serve(page.request, link)
          expect(served.disposition).toMatch(/^attachment\b/i)
          expect(served.frameOptions).toMatch(/^deny$/i)
          expect(framable(served)).toBe(false)
        }
      })

      await test.step('APP-PAGES-FILE-PREVIEW-002: the photo with its caption', async () => {
        await startServerWithSchema(
          invoicesApp({ field: 'delivery_note', altField: 'note_caption' })
        )
        await createAuthenticatedAdmin()
        id = await fileInvoice(page.request)
        await page.goto(`/invoices/${id}`)
        await expect(
          page.getByRole('img', { name: 'Delivery note signed by the warehouse, 3 October' })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-FILE-PREVIEW-003: a fixed file by key', async () => {
        await startServerWithSchema(
          invoicesApp({ file: { bucket: 'invoices', key: 'policies/payment-terms.pdf' } })
        )
        await createAuthenticatedAdmin()
        await upload(page.request, {
          name: 'payment-terms.pdf',
          mimeType: 'application/pdf',
          buffer: PDF_BYTES,
          path: 'policies/payment-terms.pdf',
        })
        id = await fileInvoice(page.request)
        await page.goto(`/invoices/${id}`)
        await expect(page.getByRole('region', { name: 'payment-terms.pdf' })).toBeVisible()
      })

      await test.step('APP-PAGES-FILE-PREVIEW-004: a reader without access gets nothing', async () => {
        await createAuthenticatedMember({ email: 'intern@morel.example' })
        const response = await page.goto(`/invoices/${id}`)
        expect(response?.status()).toBe(404)
      })

      {
        // APP-PAGES-FILE-PREVIEW-MEDIA-REGRESSION
        await test.step('APP-PAGES-FILE-PREVIEW-MEDIA-REGRESSION: boot its app', async () => {
          await startServerWithSchema(deliveryMediaApp, { freshDatabase: true })
        })

        await createAuthenticatedAdmin()
        const id = await fileDeliveryMedia(page.request)

        await test.step('APP-PAGES-FILE-PREVIEW-006: the voice memo plays in a native player', async () => {
          await page.goto(`/invoices/${id}/memo`)
          const stage = page.getByRole('region', { name: 'driver-memo.wav' })
          await expect(stage.locator('audio[controls]')).toHaveCount(1)
          await expect(stage.getByRole('button', { name: 'Download' })).toBeVisible()
        })

        await test.step('APP-PAGES-FILE-PREVIEW-007: the clip plays in a native player', async () => {
          await page.goto(`/invoices/${id}/clip`)
          const stage = page.getByRole('region', { name: 'unloading.webm' })
          await expect(stage.locator('video[controls]')).toHaveCount(1)
        })

        await test.step('APP-PAGES-FILE-PREVIEW-008: a memo filed through a form plays too', async () => {
          const formId = await fileMemoThroughForm(page.request, executeQuery)
          await page.goto(`/invoices/${formId}/memo`)
          const stage = page.getByRole('region', { name: 'lemaire-memo.wav' })
          await expect(stage.locator('audio[controls]')).toHaveCount(1)
        })
      }

      await test.step('APP-PAGES-FILE-PREVIEW-009: each face carries its shadcn/ui part names', async () => {
        await startServerWithSchema(anatomyApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        await expectFilePreviewAnatomy(page, await fileAnatomyRecords(page.request))
      })

      await test.step('APP-PAGES-FILE-PREVIEW-014: each tool draws its hidden icon beside its word, Rotate one switch', async () => {
        await startServerWithSchema(fullToolbarApp(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const toolbarId = await fileInvoice(page.request)
        await page.goto(`/invoices/${toolbarId}`)
        const tools = page.getByRole('toolbar').locator('[data-slot="button"]')
        await expect(tools).toHaveCount(4)
        for (const [index, word] of TOOLS.entries()) {
          const icon = tools.nth(index).locator('svg')
          await expect(icon, String(word)).toHaveCount(1)
          await expect(icon).toBeVisible()
          await expect(icon).toHaveAttribute('aria-hidden', 'true')
          await expect(tools.nth(index)).toHaveText(word)
        }
        for (const [index, word] of PRESS_TOOLS.entries()) {
          await expect(tools.nth(index)).toHaveAccessibleName(word)
        }
        await expect(rotateSwitch(page)).toHaveCount(1)
        await expect(page.getByRole('toolbar').getByRole('button', { name: 'Rotate' })).toHaveCount(
          0
        )
        await expect(
          page.getByRole('toolbar').getByRole('checkbox', { name: 'Rotate' })
        ).toHaveCount(0)
      })

      await test.step('APP-PAGES-FILE-PREVIEW-016: Tab reaches Rotate with a visible mark, Space turns the image', async () => {
        const tools = page.getByRole('toolbar').locator('[data-slot="button"]')
        const rotateTool = tools.nth(3)
        const resting = await focusMarkOf(rotateTool)
        const image = page
          .getByRole('img', { name: 'Delivery note signed by the warehouse, 3 October' })
          .first()
        await expect(image).toBeVisible()
        await tools.nth(2).focus()
        await page.keyboard.press('Tab')
        const rotate = rotateSwitch(page)
        await expect(rotate).toBeFocused()
        await expect(rotate).not.toBeChecked()
        const focused = await focusMarkOf(rotateTool)
        expect(focused).not.toEqual(resting)
        expect(focused.outline !== 'none' || focused.ring !== 'none').toBe(true)
        await page.keyboard.press('Space')
        await expect(rotate).toBeChecked()
        await expect
          .poll(() =>
            image.evaluate(
              (node) => getComputedStyle(node).rotate + getComputedStyle(node).transform
            )
          )
          .not.toBe('nonenone')
      })

      await test.step('APP-PAGES-FILE-PREVIEW-015: a toolbar class hides the words, the names stay', async () => {
        await startServerWithSchema(fullToolbarApp('[&_[data-slot=button]_span]:sr-only'), {
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const toolbarId = await fileInvoice(page.request)
        await page.goto(`/invoices/${toolbarId}`)
        const tools = page.getByRole('toolbar').locator('[data-slot="button"]')
        await expect(tools).toHaveCount(4)
        for (const [index, word] of TOOLS.entries()) {
          const tool = tools.nth(index)
          await expect(tool.locator('svg'), String(word)).toBeVisible()
          const wordBox = await tool.locator('span').first().boundingBox()
          expect(wordBox, String(word)).not.toBeNull()
          expect(wordBox!.width, String(word)).toBeLessThanOrEqual(1)
        }
        for (const [index, word] of PRESS_TOOLS.entries()) {
          await expect(tools.nth(index)).toHaveAccessibleName(word)
        }
        await expect(rotateSwitch(page)).toHaveCount(1)
      })

      {
        // SQLite, where a list is stored as text: the one boot draws both cases.
        await test.step('APP-PAGES-FILE-PREVIEW-REGRESSION: boot the workshop on SQLite', async () => {
          await startServerWithSchema(workshopApp, { databaseEngine: 'sqlite', mode: 'spawn' })
        })

        await createAuthenticatedAdmin()
        const { pieceId, listingId, photoNames } = await filePieceForSale(page.request)

        await test.step('APP-PAGES-FILE-PREVIEW-017: every file of a column naming no bucket is drawn', async () => {
          await page.goto(`/pieces/${pieceId}`)
          await expectImagesPreviewed(page, { index: 2, names: photoNames })
          await expectImagesPreviewed(page, { index: 0, names: ['oak-certificate.png'] })
          await expectImagesPreviewed(page, {
            index: 1,
            names: ['sketch-front.png', 'sketch-side.png'],
          })
        })

        await test.step('APP-PAGES-FILE-PREVIEW-018: each photo is drawn from another record than the page', async () => {
          await page.goto(`/listings/${listingId}`)
          await expectImagesPreviewed(page, { index: 0, names: photoNames })
        })

        await test.step('APP-PAGES-FILE-PREVIEW-REGRESSION: a member who may not read the piece gets none of its files', async () => {
          await createAuthenticatedMember({ email: 'apprentice@oak-workshop.example' })
          const refused = await page.goto(`/pieces/${pieceId}`)
          expect(refused?.status()).toBe(404)
          expect(await page.content()).not.toContain('oak-certificate')
          await page.goto(`/listings/${listingId}`)
          await expect(page.getByRole('heading', { name: 'Oak table for eight' })).toBeVisible()
          await expect(page.locator('[data-file-preview-stage]')).toHaveCount(0)
          expect(await page.content()).not.toContain('oak-table-window.png')
        })
      }
    }
  )
})

test.describe('US-PAGES-MEDIA-FILE-PREVIEW: sound and video play in the stage', () => {
  test(
    'APP-PAGES-FILE-PREVIEW-006: should draw an audio attachment as a native player reading the signed address, and still offer the download',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: an invoice whose driver left a voice memo
      await startServerWithSchema(deliveryMediaApp)
      await createAuthenticatedAdmin()
      const id = await fileDeliveryMedia(page.request)

      // WHEN: the accountant opens the memo page
      await page.goto(`/invoices/${id}/memo`)
      const stage = page.getByRole('region', { name: 'driver-memo.wav' })
      await expect(stage).toBeVisible()

      // THEN: the stage holds a player with its controls, not the fallback line
      const player = stage.locator('audio')
      await expect(player).toHaveCount(1)
      await expect(player).toHaveAttribute('controls', '')
      await expect(stage).not.toContainText('cannot be shown here')

      // AND: the player reads a signed address that serves the memo
      const src = (await player.getAttribute('src')) ?? ''
      expect(src).toMatch(/[?&](signature|token|sig)=/)
      const served = await page.request.get(src)
      expect(served.status()).toBe(200)
      expect(Buffer.from(await served.body()).equals(VOICE_NOTE_WAV)).toBe(true)

      // AND: the download is still offered
      await expect(stage.getByRole('button', { name: 'Download' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-007: should draw a video attachment as a native player reading the signed address, and still offer the download',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: an invoice carrying a clip of the unloading
      await startServerWithSchema(deliveryMediaApp)
      await createAuthenticatedAdmin()
      const id = await fileDeliveryMedia(page.request)

      // WHEN: the accountant opens the clip page
      await page.goto(`/invoices/${id}/clip`)
      const stage = page.getByRole('region', { name: 'unloading.webm' })
      await expect(stage).toBeVisible()

      // THEN: the stage holds a video player with its controls
      const player = stage.locator('video')
      await expect(player).toHaveCount(1)
      await expect(player).toHaveAttribute('controls', '')
      await expect(stage).not.toContainText('cannot be shown here')

      // AND: it reads a signed address serving the clip
      const src = (await player.getAttribute('src')) ?? ''
      expect(src).toMatch(/[?&](signature|token|sig)=/)
      const served = await page.request.get(src)
      expect(served.status()).toBe(200)
      expect(Buffer.from(await served.body()).equals(SITE_CLIP_WEBM)).toBe(true)

      // AND: the download is still offered
      await expect(stage.getByRole('button', { name: 'Download' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-008: should play an audio file a hosted form stored without a storage key, from the url it was filed under',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, page }) => {
      // GIVEN: a driver memo filed through the hosted form, stored with its url and no key
      await startServerWithSchema(deliveryMediaApp)
      await createAuthenticatedAdmin()
      const id = await fileMemoThroughForm(page.request, executeQuery)

      // WHEN: the accountant opens the memo page
      await page.goto(`/invoices/${id}/memo`)

      // THEN: the stage plays the memo instead of saying there is no file
      const stage = page.getByRole('region', { name: 'lemaire-memo.wav' })
      const player = stage.locator('audio')
      await expect(player).toHaveCount(1)
      await expect(page.getByText('No file to preview.')).toHaveCount(0)

      // AND: the player's signed address serves the memo, byte for byte
      const served = await page.request.get((await player.getAttribute('src')) ?? '')
      expect(served.status()).toBe(200)
      expect(Buffer.from(await served.body()).equals(VOICE_NOTE_WAV)).toBe(true)
    }
  )
})

test.describe('US-PAGES-MEDIA-FILE-PREVIEW: a private PDF is framed, its download is not', () => {
  test(
    'APP-PAGES-FILE-PREVIEW-010: should frame a private PDF on an address signed for display, which this origin alone may frame and which still runs nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: an invoice whose PDF sits in the private invoices bucket
      await startServerWithSchema(invoicesApp({ field: 'invoice' }))
      await createAuthenticatedAdmin()
      const id = await fileInvoice(page.request)
      const refusals: string[] = []
      page.on('console', (message) => {
        if (/refused to (display|frame)/i.test(message.text())) refusals.push(message.text())
      })

      // WHEN: the accountant opens the invoice page
      await page.goto(`/invoices/${id}`)
      const { frame } = await stageAddresses(page, 'INV-2026-0412.pdf')

      // THEN: the frame's address serves the PDF itself, shown in place
      expect(frame).toMatch(/[?&](signature|token|sig)=/)
      const served = await serve(page.request, frame)
      expect(served.status).toBe(200)
      expect(served.body.equals(PDF_BYTES), 'the frame serves the invoice, byte for byte').toBe(
        true
      )
      expect(served.disposition).toMatch(/^inline\b/i)

      // AND: this origin may frame it, and no other
      expect(served.frameOptions).toMatch(/^sameorigin$/i)
      expect(served.policy).toMatch(/frame-ancestors\s+'self'\s*(;|$)/)

      // AND: the bytes still run nothing and are read as what they claim to be
      expect(served.policy).toMatch(/default-src\s+'none'/)
      expect(served.sniffing).toBe('nosniff')

      // AND: the browser did not refuse the frame
      expect(refusals).toEqual([])
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-011: should keep every download link of a framed PDF an attachment that no page may frame',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: the invoice page, whose PDF stage offers a plain link and a
      // Download control beside the frame
      await startServerWithSchema(invoicesApp({ field: 'invoice', toolbar: ['download', 'open'] }))
      await createAuthenticatedAdmin()
      const id = await fileInvoice(page.request)
      await page.goto(`/invoices/${id}`)
      const { frame, links } = await stageAddresses(page, 'INV-2026-0412.pdf')
      expect(links.length, 'the stage offers the file as a link').toBeGreaterThan(0)

      for (const link of links) {
        // WHEN: each link of the stage is followed
        const served = await serve(page.request, link)

        // THEN: it serves the PDF as a file to save, never in place
        expect(link, 'a link is not the frame’s display address').not.toBe(frame)
        expect(served.status).toBe(200)
        expect(served.body.equals(PDF_BYTES)).toBe(true)
        expect(served.disposition).toMatch(/^attachment\b/i)

        // AND: it refuses every frame, as the platform does by default
        expect(served.frameOptions).toMatch(/^deny$/i)
        expect(framable(served), `${link} may be framed`).toBe(false)
        expect(served.policy).toMatch(/default-src\s+'none'/)
      }
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-012: should refuse a download address given the display claim by hand, since the claim is bound into the signature',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: the frame's display address and the plain download address of
      // the same PDF
      await startServerWithSchema(invoicesApp({ field: 'invoice' }))
      await createAuthenticatedAdmin()
      const id = await fileInvoice(page.request)
      await page.goto(`/invoices/${id}`)
      const { frame, links } = await stageAddresses(page, 'INV-2026-0412.pdf')
      const download = links[0] ?? ''
      const claim = displayClaimOf(frame, download)
      expect([...claim.keys()], 'the frame address carries a claim the link does not').not.toEqual(
        []
      )

      // WHEN: the claim is copied onto the download address, keeping its own
      // signature
      const forged = new URL(download, 'http://origin.invalid')
      for (const [key, value] of claim) forged.searchParams.set(key, value)
      const served = await serve(page.request, `${forged.pathname}${forged.search}`)

      // THEN: the address is refused outright — no file, and nothing framable
      // 403 OK: a signed address that does not verify is refused 403 by the signed-download contract; it names no object, so it is no existence oracle
      expect(served.status).toBe(403)
      expect(served.body.includes(PDF_BYTES)).toBe(false)

      // AND: the untouched download still works — the refusal is the forgery's
      expect((await serve(page.request, download)).status).toBe(200)
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-013: should never serve in place or framable a file whose stored type is not a PDF, even when its record calls it one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: an SVG carrying a script, filed on an invoice whose attachment
      // claims to be a PDF — the record's type is whatever its writer said,
      // the stored object is what the bucket holds
      await startServerWithSchema(invoicesApp({ field: 'invoice' }))
      await createAuthenticatedAdmin()
      const key = await upload(page.request, {
        name: 'statement.svg',
        mimeType: 'image/svg+xml',
        buffer: ACTIVE_SVG,
      })
      const created = await page.request.post('/api/tables/supplier_invoices/records', {
        data: {
          supplier: 'Papeterie Morel',
          invoice: { key, name: 'statement.pdf', type: 'application/pdf' },
        },
      })
      expect(created.status()).toBe(201)
      const id = ((await created.json()) as { id: number }).id

      // WHEN: the page previews it, and every address its stage drew is followed
      await page.goto(`/invoices/${id}`)
      const stage = page.getByRole('region', { name: 'statement.pdf' })
      await expect(stage).toBeVisible()
      const addresses = await stage
        .locator('iframe[src], a[href]')
        .evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute('src') ?? node.getAttribute('href') ?? '')
        )
      expect(addresses.length, 'the stage drew an address to read the file').toBeGreaterThan(0)

      for (const address of addresses) {
        const served = await serve(page.request, address)

        // THEN: whatever it was signed for, the SVG is never shown in place and
        // never framable — a frame would run its script in this origin
        expect(served.disposition, `${address} serves the SVG in place`).not.toMatch(/^inline\b/i)
        expect(framable(served), `${address} lets a page frame the SVG`).toBe(false)
      }

      // AND: the script never ran in the page that drew the stage
      expect(await page.evaluate(() => (window as { __framed_svg?: boolean }).__framed_svg)).toBe(
        undefined
      )
    }
  )
})

// ── Each tool shows its icon ─────────────────────────────────────────────────
//
// Like the audio and video players, each tool draws its icon before its word, the icon hidden from
// assistive technology, the word kept as the tool's name and set in an element of its own, so a
// design that wants icon buttons hides the words with a class on the toolbar part. No
// `toolbarDisplay` key: which of the two a brand shows is the design's, reached through
// `design.components.file-preview.parts.toolbar`.

/** The delivery-note photo with every tool, the toolbar optionally styled by the design. */
const fullToolbarApp = (toolbarClasses?: string) => ({
  ...invoicesApp({
    field: 'delivery_note',
    altField: 'note_caption',
    toolbar: ['download', 'open', 'zoom', 'rotate'],
  }),
  ...(toolbarClasses === undefined
    ? {}
    : { design: { components: { 'file-preview': { parts: { toolbar: toolbarClasses } } } } }),
})

const TOOLS = [/^Download/, /^Open/, /^Zoom/, /^Rotate/] as const

/**
 * The three tools that act once, each named by its word. Rotate is a switch,
 * asserted on its own: it holds a state, so it is one control a reader turns
 * on and off, never a button beside a hidden checkbox.
 */
const PRESS_TOOLS = [/^Download/, /^Open/, /^Zoom/] as const

/** The rotate switch of the toolbar, the one control a reader reaches by « Rotate ». */
const rotateSwitch = (page: Page) =>
  page.getByRole('toolbar').getByRole('switch', { name: 'Rotate' })

/** Whether an element draws a visible keyboard mark: an outline or a ring. */
const focusMarkOf = (element: Locator) =>
  element.evaluate((node) => {
    const style = getComputedStyle(node)
    return {
      outline: style.outlineStyle === 'none' ? 'none' : style.outlineWidth,
      ring: style.boxShadow,
    }
  })

test.describe('US-PAGES-MEDIA-FILE-PREVIEW: the toolbar draws an icon per tool', () => {
  test(
    "APP-PAGES-FILE-PREVIEW-014: should draw each tool with its icon, hidden from assistive technology, beside its word, which stays the tool's name, Rotate being one switch announced once",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: the delivery-note photo with its four tools
      await startServerWithSchema(fullToolbarApp())
      await createAuthenticatedAdmin()
      const id = await fileInvoice(page.request)

      // WHEN: the accountant opens the invoice
      await page.goto(`/invoices/${id}`)
      const tools = page.getByRole('toolbar').locator('[data-slot="button"]')
      await expect(tools).toHaveCount(4)

      for (const [index, word] of TOOLS.entries()) {
        // THEN: every tool shows an icon, which assistive technology skips, and its word
        const icon = tools.nth(index).locator('svg')
        await expect(icon, String(word)).toHaveCount(1)
        await expect(icon).toBeVisible()
        await expect(icon).toHaveAttribute('aria-hidden', 'true')
        await expect(tools.nth(index)).toHaveText(word)
      }

      // AND: the three tools that act once are named by their word
      for (const [index, word] of PRESS_TOOLS.entries()) {
        await expect(tools.nth(index)).toHaveAccessibleName(word)
      }

      // AND: Rotate is one switch named « Rotate », and nothing else in the
      // toolbar answers to that name, so it is announced once
      await expect(rotateSwitch(page)).toHaveCount(1)
      await expect(page.getByRole('toolbar').getByRole('button', { name: 'Rotate' })).toHaveCount(0)
      await expect(page.getByRole('toolbar').getByRole('checkbox', { name: 'Rotate' })).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-PAGES-FILE-PREVIEW-015: should let a class on the toolbar part hide the words, leaving icon tools named by their words',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: a design whose file-preview toolbar draws icon buttons, by
      // hiding each tool's word visually
      await startServerWithSchema(fullToolbarApp('[&_[data-slot=button]_span]:sr-only'))
      await createAuthenticatedAdmin()
      const id = await fileInvoice(page.request)

      // WHEN: the accountant opens the invoice
      await page.goto(`/invoices/${id}`)
      const tools = page.getByRole('toolbar').locator('[data-slot="button"]')
      await expect(tools).toHaveCount(4)

      for (const [index, word] of TOOLS.entries()) {
        const tool = tools.nth(index)
        // THEN: the icon shows …
        await expect(tool.locator('svg'), String(word)).toBeVisible()

        // … and the word takes no room on screen
        const wordBox = await tool.locator('span').first().boundingBox()
        expect(wordBox, String(word)).not.toBeNull()
        expect(wordBox!.width, String(word)).toBeLessThanOrEqual(1)
      }

      // AND: a screen-reader user still hears each word, Rotate as its switch
      for (const [index, word] of PRESS_TOOLS.entries()) {
        await expect(tools.nth(index)).toHaveAccessibleName(word)
      }
      await expect(rotateSwitch(page)).toHaveCount(1)
    }
  )

  // Rotate is one native switch, announced once, whose drawn tool shows the keyboard mark while the
  // switch has the focus.
  test(
    'APP-PAGES-FILE-PREVIEW-016: should reach Rotate by Tab with a visible mark on its tool, and turn the image with Space, the switch saying it is on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: the delivery-note photo with its four tools
      await startServerWithSchema(fullToolbarApp())
      await createAuthenticatedAdmin()
      const id = await fileInvoice(page.request)
      await page.goto(`/invoices/${id}`)
      const tools = page.getByRole('toolbar').locator('[data-slot="button"]')
      const rotateTool = tools.nth(3)
      const resting = await focusMarkOf(rotateTool)
      const image = page
        .getByRole('img', { name: 'Delivery note signed by the warehouse, 3 October' })
        .first()
      await expect(image).toBeVisible()

      // WHEN: the accountant tabs from Zoom to the next control
      await tools.nth(2).focus()
      await page.keyboard.press('Tab')

      // THEN: the focus is on the Rotate switch, which is off
      const rotate = rotateSwitch(page)
      await expect(rotate).toBeFocused()
      await expect(rotate).not.toBeChecked()

      // AND: its drawn tool shows a keyboard mark it did not show at rest
      const focused = await focusMarkOf(rotateTool)
      expect(focused).not.toEqual(resting)
      expect(focused.outline !== 'none' || focused.ring !== 'none').toBe(true)

      // WHEN: she presses Space
      await page.keyboard.press('Space')

      // THEN: the switch is on and the image is turned
      await expect(rotate).toBeChecked()
      await expect
        .poll(() =>
          image.evaluate((node) => getComputedStyle(node).rotate + getComputedStyle(node).transform)
        )
        .not.toBe('nonenone')
    }
  )
})

// ── Every file the record holds, wherever its column keeps it (DEC-2152) ──────
//
// A column naming no bucket keeps its files in the built-in one, and a preview of it draws them as
// it draws those of a named bucket. A column holding several files draws each of them, on either
// engine, whether the container reads the page's record or another one.
//
// One app shows both: a piece of furniture keeps its certificate and sketches
// in columns naming no bucket and its photos in the showroom bucket, and a
// listing shows the photos of the piece it sells.

const workshopApp = {
  name: 'oak-workshop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [
    {
      name: 'showroom',
      permissions: { download: ['admin'], upload: ['admin'], sign: ['admin'] },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'pieces',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'certificate', type: 'single-attachment' as const },
        { id: 3, name: 'sketches', type: 'multiple-attachments' as const },
        { id: 4, name: 'photos', type: 'multiple-attachments' as const, bucket: 'showroom' },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'listings',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'piece',
          type: 'relationship' as const,
          relatedTable: 'pieces',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'piece',
      path: '/pieces/:id',
      meta: { lang: 'en-GB', title: 'Piece', description: 'One piece of furniture' },
      dataSource: { table: 'pieces', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'file-preview' as const, field: 'certificate' },
        { type: 'file-preview' as const, field: 'sketches' },
        { type: 'file-preview' as const, field: 'photos' },
      ],
    },
    {
      name: 'listing',
      path: '/listings/:id',
      meta: { lang: 'en-GB', title: 'Listing', description: 'One piece for sale' },
      dataSource: { table: 'listings', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'container' as const,
          dataSource: {
            table: 'pieces',
            filter: [{ field: 'id', operator: 'eq' as const, value: '$record.piece.raw' }],
            limit: 1,
          },
          children: [{ type: 'file-preview' as const, field: 'photos' }],
        },
      ],
    },
  ],
}

/** The stage name of a file filed by its key alone: the key's last segment. */
const stageNameOf = (key: string): string => key.split('/').at(-1) ?? key

/** Create one record, and return its id. */
const createRecord = async (
  request: APIRequestContext,
  table: string,
  data: Record<string, unknown>
): Promise<number> => {
  const created = await request.post(`/api/tables/${table}/records`, { data })
  expect(created.status()).toBe(201)
  return ((await created.json()) as { id: number }).id
}

interface FiledPiece {
  readonly pieceId: number
  readonly listingId: number
  readonly photoNames: readonly string[]
}

/** File the oak table with its papers and its two photos, and put it on sale. */
const filePieceForSale = async (request: APIRequestContext): Promise<FiledPiece> => {
  const store = (name: string, bucket: string) =>
    upload(request, { name, mimeType: 'image/png', buffer: PNG_BYTES, bucket })
  const certificate = await store('oak-certificate.png', 'system')
  const front = await store('sketch-front.png', 'system')
  const side = await store('sketch-side.png', 'system')
  const photos = [
    await store('oak-table-window.png', 'showroom'),
    await store('oak-table-kitchen.png', 'showroom'),
  ]
  const pieceId = await createRecord(request, 'pieces', {
    name: 'Oak table',
    certificate: { key: certificate, name: 'oak-certificate.png', type: 'image/png' },
    sketches: [
      { key: front, name: 'sketch-front.png', type: 'image/png' },
      { key: side, name: 'sketch-side.png', type: 'image/png' },
    ],
    photos,
  })
  const listingId = await createRecord(request, 'listings', {
    title: 'Oak table for eight',
    piece: pieceId,
  })
  return { pieceId, listingId, photoNames: photos.map(stageNameOf) }
}

/** The preview at `index` draws exactly these images, in order, each opening and downloadable. */
async function expectImagesPreviewed(
  page: Page,
  { index, names }: { readonly index: number; readonly names: readonly string[] }
): Promise<void> {
  const preview = page.locator('[data-component-type="file-preview"]').nth(index)
  const stages = preview.getByRole('region')
  await expect(stages).toHaveCount(names.length)
  for (const [position, name] of names.entries()) {
    const stage = stages.nth(position)
    await expect(stage).toHaveAccessibleName(name)
    const image = stage.locator('img[data-slot="image"]')
    await expect(image).toBeVisible()
    await expect(image).toHaveAttribute('src', /[?&](signature|token|sig)=/)
    const served = await serve(page.request, (await image.getAttribute('src')) ?? '')
    expect(served.status).toBe(200)
    expect(served.body.equals(PNG_BYTES)).toBe(true)
    await expect(stage.getByRole('button', { name: 'Download' })).toBeVisible()
  }
}

test.describe('US-PAGES-MEDIA-FILE-PREVIEW: every file the record holds is drawn', () => {
  test(
    'APP-PAGES-FILE-PREVIEW-017: should draw every file of an attachment column that names no bucket, as it draws those of a column that names one',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: an oak table whose certificate and two sketches are in columns
      // naming no bucket, and whose two photos are in the showroom bucket
      await startServerWithSchema(workshopApp)
      await createAuthenticatedAdmin()
      const { pieceId, photoNames } = await filePieceForSale(page.request)

      // WHEN: the cabinetmaker opens the piece
      await page.goto(`/pieces/${pieceId}`)

      // THEN: the photos are drawn, the control for what a bound column shows
      await expectImagesPreviewed(page, { index: 2, names: photoNames })

      // AND: so are the certificate and both sketches, inline, with their Download
      await expectImagesPreviewed(page, { index: 0, names: ['oak-certificate.png'] })
      await expectImagesPreviewed(page, {
        index: 1,
        names: ['sketch-front.png', 'sketch-side.png'],
      })

      // WHEN: a member, whom the table does not admit, opens the same address
      await createAuthenticatedMember({ email: 'apprentice@oak-workshop.example' })
      const refused = await page.goto(`/pieces/${pieceId}`)

      // THEN: the page answers as if the piece did not exist, naming no file
      expect(refused?.status()).toBe(404)
      expect(await page.content()).not.toContain('oak-certificate')
    }
  )

  // SQLite is spawned: it cannot share this worker's in-process PostgreSQL.
  test(
    'APP-PAGES-FILE-PREVIEW-018: should draw each file of a several-file column inside a container that reads another record than the page, on SQLite',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      // GIVEN: a listing whose page shows, in a container reading the piece it
      // sells, the two photos of that piece
      await startServerWithSchema(workshopApp, { databaseEngine: 'sqlite', mode: 'spawn' })
      await createAuthenticatedAdmin()
      const { listingId, photoNames } = await filePieceForSale(page.request)

      // WHEN: the cabinetmaker opens the listing
      await page.goto(`/listings/${listingId}`)

      // THEN: both photos are drawn inline in their order, each with its Download
      await expectImagesPreviewed(page, { index: 0, names: photoNames })

      // WHEN: a member, who may read the listing and not the piece, opens it
      await createAuthenticatedMember({ email: 'apprentice@oak-workshop.example' })
      await page.goto(`/listings/${listingId}`)

      // THEN: she reads the listing, with no photo, no name and no address of one
      await expect(page.getByRole('heading', { name: 'Oak table for eight' })).toBeVisible()
      await expect(page.locator('[data-file-preview-stage]')).toHaveCount(0)
      expect(await page.content()).not.toContain('oak-table-window.png')
    }
  )
})
