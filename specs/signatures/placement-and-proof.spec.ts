/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib'
import { getDocumentProxy } from 'unpdf'
import { test, expect } from '@/specs/fixtures'
import { makePdf, pageTextsOf, readPdfDetails } from '@/specs/fixtures/pdf-tools'
import { lit } from '@/specs/helpers/account-erasure'
import {
  CONTRACT_PDF,
  completedRequest,
  corpusBytes,
  createContract,
  exportFileOf,
  mailIdsOf,
  pdfStructureOf,
  sendContract,
  sha256Of,
  signThroughLink,
  signingApp,
  signingLinkFor,
} from './_signing-app'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for mark placement and the proof file
 *
 * Source: docs/user-stories/as-developer/signatures/placement-and-proof.md
 * User Story: US-SIGNATURES-PLACEMENT-AND-PROOF
 * Spec ID prefix: APP-SIGNATURES-PROOF-NNN
 *
 * Every boot runs without a seal key, so completion is ONE incremental update
 * of the frozen copy carrying the marks only. A mark is a Stamp annotation
 * whose `/Contents` names the signer and the day she signed, never a
 * signature field: the one `/Sig` the file holds is the seal's, declared when
 * the copy was frozen. Text is read with pdf.js (the proof's content streams
 * are compressed); annotations with pdf.js `getAnnotations()`.
 */

test.use({ serverMode: 'inprocess' })

type Placement =
  | { readonly pdfField: string }
  | {
      readonly page: number | 'last'
      readonly at: { readonly x: number; readonly y: number }
      readonly width?: number
    }

/** The HR app with a placement for the employee, the manager, or both. */
const placedApp = (
  placements: { readonly employee?: Placement; readonly manager?: Placement },
  base: AppEncoded = signingApp()
): AppEncoded => {
  const flow = (base.signatures ?? [])[0] as NonNullable<AppEncoded['signatures']>[number]
  const [employee, manager] = flow.signers
  return {
    ...base,
    signatures: [
      {
        ...flow,
        signers: [
          placements.employee === undefined
            ? employee!
            : { ...employee!, placement: placements.employee },
          placements.manager === undefined
            ? manager!
            : { ...manager!, placement: placements.manager },
        ],
      },
    ],
  }
}

/** The bucket route's answer for the file at `key`. */
const downloadOf = (request: APIRequestContext, key: string) =>
  request.get(`/api/buckets/contracts/files/${encodeURIComponent(key)}`)

/** The bytes of a file a record field holds, through the bucket route. */
const fileBytes = async (request: APIRequestContext, key: string): Promise<Buffer> => {
  const answer = await downloadOf(request, key)
  expect(answer.status(), `downloading ${key}`).toBe(200)
  return answer.body()
}

/** The files `bucket` rules of the HR app, and a notes table with an attachment of that bucket. */
const filedApp = (bucket: Omit<NonNullable<AppEncoded['buckets']>[number], 'name'>): AppEncoded => {
  const base = signingApp()
  return {
    ...base,
    buckets: [{ name: 'contracts', ...bucket }],
    tables: [
      ...(base.tables ?? []),
      {
        id: 2,
        name: 'notes',
        fields: [
          { id: 1, name: 'subject', type: 'single-line-text' },
          { id: 2, name: 'paper', type: 'single-attachment', bucket: 'contracts' },
        ],
      },
    ],
  }
}

/** `base` with the contracts' signed document readable by administrators alone. */
const signedForAdministrators = (base: AppEncoded): AppEncoded => ({
  ...base,
  tables: (base.tables ?? []).map((table) =>
    table.name === 'contracts'
      ? { ...table, permissions: { fields: [{ field: 'signed_pdf', read: ['admin'] }] } }
      : table
  ),
})

/** The key of the signed document of a request nobody sent. */
const UNKNOWN_SIGNED_KEY =
  'signature-evidence/requests/00000000-0000-4000-8000-000000000000/signed.pdf'

/** A PDF that is not the contract. */
const otherPdf = () => makePdf([{ text: 'Another document' }])

/** Expect `key` to be answered exactly as a file the bucket does not hold. */
const expectNoSuchFile = async (request: APIRequestContext, key: string) => {
  const [answer, unknown] = [
    await downloadOf(request, key),
    await downloadOf(request, UNKNOWN_SIGNED_KEY),
  ]
  expect(unknown.status()).toBe(404)
  expect(answer.status(), `downloading ${key}`).toBe(404)
  expect(await answer.text()).toBe(await unknown.text())
}

/** Expect `key` to be served to this caller as a PDF. */
const expectPdf = async (request: APIRequestContext, key: string) =>
  expect((await fileBytes(request, key)).subarray(0, 5).toString()).toBe('%PDF-')

/** A page of the contracts bucket's files, as this caller lists them. */
const listingOf = async (request: APIRequestContext, query = '') => {
  const answer = await request.get(`/api/buckets/contracts/files${query}`)
  expect(answer.status(), await answer.text()).toBe(200)
  return (await answer.json()) as { items: { filename: string }[]; nextCursor: string | null }
}

/** Write a note whose attachment names `paper`. */
const noteNaming = (request: APIRequestContext, paper: string) =>
  request.post('/api/tables/notes/records', { data: { fields: { subject: 'Filed', paper } } })

/** The output keys the record holds once the request completed. */
const outputsOf = async (
  executeQuery: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>,
  recordId: string
) =>
  // Written as a literal: the two engines spell a bound value differently.
  (await executeQuery(`SELECT signed_pdf, proof_pdf FROM contracts WHERE id = ${lit(recordId)}`))
    .rows[0] as { signed_pdf: string; proof_pdf: string }

/** Every Stamp annotation of a PDF: its page (from 1), its rectangle and its `/Contents`. */
const marksOf = async (bytes: Uint8Array) => {
  const document = await getDocumentProxy(new Uint8Array(bytes))
  const marks: { page: number; rect: number[]; contents: string }[] = []
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number)
    for (const annotation of await page.getAnnotations()) {
      if (annotation.subtype !== 'Stamp') continue
      marks.push({
        page: number,
        rect: annotation.rect as number[],
        contents: String(annotation.contentsObj?.str ?? ''),
      })
    }
  }
  return marks
}

/** The rectangle of the form field `name` in a PDF, and its page (from 1). */
const fieldBoxOf = async (bytes: Uint8Array, name: string) => {
  const document = await getDocumentProxy(new Uint8Array(bytes))
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number)
    const widget = (await page.getAnnotations()).find((a) => a.fieldName === name)
    if (widget !== undefined) return { page: number, rect: widget.rect as number[] }
  }
  throw new Error(`no field ${name}`)
}

/** The pdf.js field type of the widget named `name` (`Sig` for a signature field), if any. */
const fieldTypeOf = async (bytes: Uint8Array, name: string): Promise<string | undefined> => {
  const document = await getDocumentProxy(new Uint8Array(bytes))
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number)
    const widget = (await page.getAnnotations()).find((a) => a.fieldName === name)
    if (widget !== undefined) return String(widget.fieldType)
  }
  return undefined
}

/** Whether any object of the file declares a script action or an open action. */
const carriesScript = async (bytes: Uint8Array): Promise<boolean> => {
  const parsed = await PDFDocument.load(bytes, { ignoreEncryption: true })
  if (parsed.catalog.has(PDFName.of('OpenAction'))) return true
  return parsed.context
    .enumerateIndirectObjects()
    .some(
      ([, object]) =>
        object instanceof PDFDict &&
        (object.has(PDFName.of('JS')) || String(object.get(PDFName.of('S'))) === '/JavaScript')
    )
}

/** The whole text of a PDF, pages joined by a newline. */
const textOf = async (bytes: Uint8Array): Promise<string> =>
  pageTextsOf(await readPdfDetails(bytes)).join('\n')

/** The two signers' status entries, by flow name. */
const signersOf = async (request: APIRequestContext, requestId: string) => {
  const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
  const byName = Object.fromEntries(
    (status.signers as { name: string; signedAt: string }[]).map((s) => [s.name, s])
  )
  return { status, employee: byName['employee']!, manager: byName['manager']! }
}

/** The send step's verdict for `recordId`: its error code when it failed. */
const probeApp = (base: AppEncoded): AppEncoded => ({
  ...base,
  automations: [
    ...(base.automations ?? []),
    {
      name: 'probe-send',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'send',
          type: 'signature',
          operator: 'send',
          continueOnError: true,
          props: { flow: 'employment_contract', recordId: '{{trigger.data.recordId}}' },
        },
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { code: '{{steps.send.error.code}}' } },
        },
      ],
    },
  ],
})

test.describe('US-SIGNATURES-PLACEMENT-AND-PROOF: Place marks and produce the proof file', () => {
  test(
    'APP-SIGNATURES-PROOF-001: once every signer has signed, the record holds the signed PDF and a proof file naming each signer',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's two-page contract, signed by Ada then Grace
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await completedRequest(request, mailpit, browser, recordId)

      // WHEN: the two output files are downloaded
      const row = await outputsOf(executeQuery, recordId)
      const signed = await fileBytes(request, row.signed_pdf)
      const proof = await fileBytes(request, row.proof_pdf)

      // THEN: the signed PDF keeps the contract's two pages
      expect((await PDFDocument.load(signed)).getPageCount()).toBe(2)

      // THEN: the proof file is a PDF naming both signers and the statement
      const proofText = await textOf(proof)
      expect(proofText).toContain('Ada Lovelace')
      expect(proofText).toContain('Grace Hopper')
      expect(proofText).toContain(
        'I have read and accept the contract "Senior engineer, permanent contract".'
      )
    }
  )

  test(
    'APP-SIGNATURES-PROOF-002: the proof file prints the frozen document fingerprint the request status reports',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed contract
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: the request status and the proof file are read
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      const proof = await fileBytes(request, (await outputsOf(executeQuery, recordId)).proof_pdf)

      // THEN: the fingerprint the status reports is printed in the proof, on one line
      expect(status.documentHash).toMatch(/^[0-9a-f]{64}$/)
      expect(await textOf(proof)).toContain(status.documentHash)
    }
  )

  test(
    'APP-SIGNATURES-PROOF-003: a mark placed by pdfField is drawn inside that field box, and the field stays a plain anchor, not a signature field',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a contract whose PDF holds an unsigned signature field employee_sig, Ada placed into it
      await startServerWithSchema(placedApp({ employee: { pdfField: 'employee_sig' } }))
      await createAuthenticatedAdmin()
      const contract = await corpusBytes('empty-sig-field')
      const box = await fieldBoxOf(contract, 'employee_sig')
      const recordId = await createContract(request, mailpit, contract)

      // WHEN: Ada and Grace sign
      await completedRequest(request, mailpit, browser, recordId)
      const signed = await fileBytes(request, (await outputsOf(executeQuery, recordId)).signed_pdf)

      // THEN: Ada's mark sits inside the field's box, on its page
      const ada = (await marksOf(signed)).filter((mark) => mark.contents.includes('Ada Lovelace'))
      expect(ada).toHaveLength(1)
      expect(ada[0]!.page).toBe(box.page)
      const [x1, y1, x2, y2] = ada[0]!.rect as [number, number, number, number]
      const [bx1, by1, bx2, by2] = box.rect as [number, number, number, number]
      expect(x1).toBeGreaterThanOrEqual(bx1 - 0.5)
      expect(y1).toBeGreaterThanOrEqual(by1 - 0.5)
      expect(x2).toBeLessThanOrEqual(bx2 + 0.5)
      expect(y2).toBeLessThanOrEqual(by2 + 0.5)

      // THEN: the file declares one signature field, the seal's; employee_sig is no longer one
      expect(pdfStructureOf(signed).signatureFields).toBe(1)
      expect(await fieldTypeOf(signed, 'employee_sig')).not.toBe('Sig')
    }
  )

  test(
    'APP-SIGNATURES-PROOF-004: a mark placed at a point is drawn with its top-left corner there, at the declared width, on the page named or the last one',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada placed on page 1 at the default width, Grace on the last page, 150 points wide
      await startServerWithSchema(
        placedApp({
          employee: { page: 1, at: { x: 72, y: 700 } },
          manager: { page: 'last', at: { x: 320, y: 640 }, width: 150 },
        })
      )
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

      // WHEN: both sign
      await completedRequest(request, mailpit, browser, recordId)
      const signed = await fileBytes(request, (await outputsOf(executeQuery, recordId)).signed_pdf)
      const height = (await readPdfDetails(signed)).pageSizes[1]!.height
      const marks = await marksOf(signed)

      // THEN: Ada's mark starts 72 points from the left and 700 from the top of page 1, 180 points wide
      const ada = marks.find((mark) => mark.contents.includes('Ada Lovelace'))!
      expect(ada.page).toBe(1)
      expect(ada.rect[0]).toBeCloseTo(72, 0)
      expect(ada.rect[3]).toBeCloseTo(height - 700, 0)
      expect(ada.rect[2]! - ada.rect[0]!).toBeCloseTo(180, 0)

      // THEN: Grace's mark is on the last page, at 320 by 640, 150 points wide
      const grace = marks.find((mark) => mark.contents.includes('Grace Hopper'))!
      expect(grace.page).toBe(2)
      expect(grace.rect[0]).toBeCloseTo(320, 0)
      expect(grace.rect[3]).toBeCloseTo(height - 640, 0)
      expect(grace.rect[2]! - grace.rect[0]!).toBeCloseTo(150, 0)
    }
  )

  test(
    'APP-SIGNATURES-PROOF-005: a placement the document cannot hold refuses the send with placement-page-missing or placement-field-missing, and starts nothing',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: Grace placed on page 5 of a two-page contract
      await startServerWithSchema(
        probeApp(placedApp({ manager: { page: 5, at: { x: 320, y: 640 } } }))
      )
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

      // WHEN: the contract is sent
      const pageVerdict = await (
        await request.post('/api/automations/probe-send/webhook', { data: { recordId } })
      ).json()

      // THEN: the send fails naming the missing page, no request exists and nobody is mailed
      expect(pageVerdict.code).toBe('placement-page-missing')
      const requests = await executeQuery(
        'SELECT count(*)::int AS n FROM system.signature_requests WHERE record_id = $1',
        [recordId]
      )
      expect(requests.rows[0]?.n).toBe(0)
      expect(await mailpit.getEmailCount()).toBe(0)

      // WHEN: Ada is placed into a field the PDF does not have, and the contract is sent
      await startServerWithSchema(probeApp(placedApp({ employee: { pdfField: 'director_sig' } })), {
        freshDatabase: true,
      })
      await createAuthenticatedAdmin()
      const fieldless = await createContract(request, mailpit, await corpusBytes('empty-sig-field'))
      const fieldVerdict = await (
        await request.post('/api/automations/probe-send/webhook', { data: { recordId: fieldless } })
      ).json()

      // THEN: the send fails naming the missing field
      expect(fieldVerdict.code).toBe('placement-field-missing')
    }
  )

  test(
    'APP-SIGNATURES-PROOF-006: completion adds one revision to the frozen copy, with one mark per signer naming her and her signing day, and no new signature field',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: both signers placed at a point, and no seal key on the server
      await startServerWithSchema(
        placedApp({
          employee: { page: 'last', at: { x: 72, y: 640 } },
          manager: { page: 'last', at: { x: 320, y: 640 } },
        })
      )
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

      // WHEN: both sign, and the frozen copy and the signed file are compared
      const requestId = await completedRequest(request, mailpit, browser, recordId)
      const frozen = await exportFileOf(request, requestId, 'frozen-document')
      const signed = await fileBytes(request, (await outputsOf(executeQuery, recordId)).signed_pdf)
      const { employee, manager } = await signersOf(request, requestId)

      // THEN: the signed file begins with the frozen bytes and adds exactly one revision
      expect(signed.subarray(0, frozen.length).equals(frozen)).toBe(true)
      expect(pdfStructureOf(signed).revisions).toBe(pdfStructureOf(frozen).revisions + 1)
      expect(pdfStructureOf(signed).signatureFields).toBe(pdfStructureOf(frozen).signatureFields)

      // THEN: one mark per signer, each naming her and the day she signed
      const marks = await marksOf(signed)
      expect(marks).toHaveLength(2)
      const ada = marks.filter((mark) => mark.contents.includes('Ada Lovelace'))
      const grace = marks.filter((mark) => mark.contents.includes('Grace Hopper'))
      expect(ada).toHaveLength(1)
      expect(grace).toHaveLength(1)
      expect(ada[0]!.contents).toContain(employee.signedAt.slice(0, 10))
      expect(grace[0]!.contents).toContain(manager.signedAt.slice(0, 10))
    }
  )

  test(
    'APP-SIGNATURES-PROOF-007: the proof file lists each signer, her statement, instant, method and identification, the fingerprint, the events before completion and the head they end on, is kept under the request evidence, and the completed event records its SHA-256',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed contract
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: the record's outputs, the export's proof and the evidence file are read
      const row = await outputsOf(executeQuery, recordId)
      const proof = await fileBytes(request, row.proof_pdf)
      const exported = await exportFileOf(request, requestId, 'proof')
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()
      const { status, employee, manager } = await signersOf(request, requestId)

      // THEN: both outputs are kept under the request's evidence, and the export carries the same proof
      expect(row.signed_pdf.startsWith(`signature-evidence/requests/${requestId}/`)).toBe(true)
      expect(row.proof_pdf.startsWith(`signature-evidence/requests/${requestId}/`)).toBe(true)
      expect(sha256Of(exported)).toBe(sha256Of(proof))

      // THEN: the proof prints each signer with her statement, instant, method and identification
      const text = await textOf(proof)
      for (const [name, signer] of [
        ['Ada Lovelace', employee],
        ['Grace Hopper', manager],
      ] as const) {
        expect(text).toContain(name)
        expect(text).toContain(signer.signedAt)
      }
      expect(text).toContain(
        'I have read and accept the contract "Senior engineer, permanent contract".'
      )
      expect(text).toContain('typed')
      expect(text).toContain('anonymous')

      // THEN: it prints the fingerprint, every event of the log up to completion in order, and the
      // head of the log it was printed from; the `completed` event follows it, links to that head and
      // records the proof's own digest, so the proof cannot print that event's hash
      expect(text).toContain(status.documentHash)
      const events = evidence.events as {
        type: string
        prevHash: string
        data: Record<string, unknown>
      }[]
      const completion = events.findIndex((event) => event.type === 'completed')
      expect(completion).toBeGreaterThan(0)
      let cursor = 0
      for (const { type } of events.slice(0, completion)) {
        const found = text.indexOf(type, cursor)
        expect(found, `event ${type} in order`).toBeGreaterThanOrEqual(0)
        cursor = found
      }
      expect(text).toContain(events[completion]!.prevHash)
      expect(events[completion]!.data.proofSha256).toBe(sha256Of(proof))
    }
  )

  test(
    'APP-SIGNATURES-PROOF-008: a character the proof font cannot draw is printed as its code point, U+XXXX, in the proof and the mark text stays exact',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's name carries a character outside the proof font, and she is placed on page 1
      await startServerWithSchema(placedApp({ employee: { page: 1, at: { x: 72, y: 700 } } }))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { employee_name: 'Ada Lovelace 李' } },
      })

      // WHEN: the contract is signed by both
      await completedRequest(request, mailpit, browser, recordId)
      const row = await outputsOf(executeQuery, recordId)
      const proofText = await textOf(await fileBytes(request, row.proof_pdf))
      const marks = await marksOf(await fileBytes(request, row.signed_pdf))

      // THEN: the proof prints the character as its code point and never the glyph it cannot draw
      expect(proofText).toContain('Ada Lovelace U+674E')
      expect(proofText).not.toContain('李')

      // THEN: the mark's text names her exactly
      expect(marks.some((mark) => mark.contents.includes('Ada Lovelace 李'))).toBe(true)
    }
  )

  test(
    'APP-SIGNATURES-PROOF-009: markup and PDF syntax in a name or a statement is printed as text, and neither file gains a script',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a name and a title written to break out of HTML and of a PDF string
      await startServerWithSchema(placedApp({ employee: { page: 1, at: { x: 72, y: 700 } } }))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const hostileName = '<script>alert(1)</script> Ada'
      const hostileTitle = 'Offer) Tj /S /JavaScript /JS (app.alert(1)'
      await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { employee_name: hostileName, title: hostileTitle } },
      })

      // WHEN: the contract is signed by both
      await completedRequest(request, mailpit, browser, recordId)
      const row = await outputsOf(executeQuery, recordId)
      const signed = await fileBytes(request, row.signed_pdf)
      const proof = await fileBytes(request, row.proof_pdf)

      // THEN: the proof prints both literally
      const text = await textOf(proof)
      expect(text).toContain(hostileName)
      expect(text).toContain(`I have read and accept the contract "${hostileTitle}".`)

      // THEN: neither file declares a script or an open action
      expect(await carriesScript(signed)).toBe(false)
      expect(await carriesScript(proof)).toBe(false)
    }
  )

  test(
    'APP-SIGNATURES-PROOF-010: the frozen copy is served from the request evidence, so a new file in the document field after completion changes nothing signed',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed contract
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: a different file is put into the document field once the request has ended
      const replacement = await request.post('/api/buckets/contracts/files', {
        multipart: {
          file: {
            name: 'contract-v2.pdf',
            mimeType: 'application/pdf',
            buffer: await corpusBytes('clean-pdf-lib'),
          },
        },
      })
      const replaced = await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { draft_pdf: (await replacement.json()).key } },
      })
      expect(replaced.status()).toBe(200)

      // THEN: the export's frozen copy still has the fingerprint every signer signed
      const { status } = await signersOf(request, requestId)
      const frozen = await exportFileOf(request, requestId, 'frozen-document')
      expect(sha256Of(frozen)).toBe(status.documentHash)

      // THEN: the signed document still begins with that frozen copy
      const signed = await fileBytes(request, (await outputsOf(executeQuery, recordId)).signed_pdf)
      expect(signed.subarray(0, frozen.length).equals(frozen)).toBe(true)
    }
  )

  test(
    'APP-SIGNATURES-PROOF-011: should answer the signed document and its proof to whoever reads their contract, and 404 to anyone else signed in',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
      executeQuery,
      mailpit,
      browser,
    }) => {
      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        // GIVEN: a completed contract, in a table members read and viewers do not
        await startServerWithSchema(signingApp(), {
          databaseEngine,
          freshDatabase: true,
          mode: 'spawn',
        })
        await createAuthenticatedAdmin()
        const seen = await mailIdsOf(mailpit)
        const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
        const requestId = await completedRequest(request, mailpit, browser, { recordId, seen })
        const outputs = await outputsOf(executeQuery, recordId)

        // WHEN: a member who reads the contract downloads both files
        await signOut()
        await createAuthenticatedMember()
        expect((await request.get(`/api/tables/contracts/records/${recordId}`)).status()).toBe(200)

        // THEN: she gets the signed document and its proof
        await expectPdf(request, outputs.signed_pdf)
        await expectPdf(request, outputs.proof_pdf)

        // WHEN: a viewer comes, for whom the contract and its request do not exist
        await signOut()
        await createAuthenticatedViewer()
        expect((await request.get(`/api/tables/contracts/records/${recordId}`)).status()).toBe(404)
        expect((await request.get(`/api/signatures/requests/${requestId}`)).status()).toBe(404)

        // THEN: each file is answered as one the bucket does not hold
        await expectNoSuchFile(request, outputs.signed_pdf)
        await expectNoSuchFile(request, outputs.proof_pdf)
      }
    }
  )

  test(
    'APP-SIGNATURES-PROOF-012: should make a link to a signed document for whoever reads its contract, and answer anyone else as for a file that does not exist',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
      executeQuery,
      mailpit,
      browser,
    }) => {
      const linkTo = (path: string) =>
        request.post('/api/buckets/contracts/sign', { data: { path } })
      const linksTo = (...paths: readonly string[]) =>
        request.post('/api/buckets/contracts/sign/batch', {
          data: { files: paths.map((path) => ({ path })) },
        })

      // GIVEN: a completed contract, in a bucket whose links anyone signed in may make
      await startServerWithSchema(
        filedApp({ permissions: { download: 'authenticated', sign: 'authenticated' } })
      )
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await completedRequest(request, mailpit, browser, recordId)
      const { signed_pdf: signedKey, proof_pdf: proofKey } = await outputsOf(executeQuery, recordId)

      // WHEN: a member who reads the contract asks for links
      await signOut()
      await createAuthenticatedMember()
      const single = await linkTo(signedKey)
      const batch = await linksTo(signedKey, proofKey)

      // THEN: she gets them, and the link serves the document
      expect(single.status(), await single.text()).toBe(200)
      expect((await request.get((await single.json()).signedUrl)).status()).toBe(200)
      expect(
        ((await batch.json()).results as { signedUrl?: string }[]).map((r) => typeof r.signedUrl)
      ).toEqual(['string', 'string'])

      // WHEN: a viewer, who does not read the contract, asks for the same links
      await signOut()
      await createAuthenticatedViewer()
      const refused = await linkTo(signedKey)
      const unknown = await linkTo(UNKNOWN_SIGNED_KEY)
      const refusedBatch = await linksTo(signedKey, proofKey, UNKNOWN_SIGNED_KEY)

      // THEN: she is answered as for a file the bucket does not hold
      expect(unknown.status()).toBe(404)
      expect(refused.status()).toBe(404)
      expect(await refused.text()).toBe(await unknown.text())
      expect((await refusedBatch.json()).results).toEqual([
        { path: signedKey, error: 'not_found' },
        { path: proofKey, error: 'not_found' },
        { path: UNKNOWN_SIGNED_KEY, error: 'not_found' },
      ])
    }
  )

  test(
    'APP-SIGNATURES-PROOF-013: should leave signature files out of a bucket listing, and list the other files of the bucket',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signOut,
      mailpit,
      browser,
    }) => {
      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        // GIVEN: a completed contract, in a bucket anyone signed in may list
        const everyPdf = { field: 'mimeType', operator: 'eq', value: 'application/pdf' } as const
        await startServerWithSchema(
          filedApp({
            permissions: {
              download: 'authenticated',
              fileRules: { download: { when: everyPdf } },
            },
          }),
          { databaseEngine, freshDatabase: true, mode: 'spawn' }
        )
        await createAuthenticatedAdmin()
        const seen = await mailIdsOf(mailpit)
        const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
        await completedRequest(request, mailpit, browser, { recordId, seen })

        // WHEN: a viewer lists the bucket, whole, one file a page, and by the folder of signatures
        await signOut()
        await createAuthenticatedViewer()
        const whole = await listingOf(request)
        const firstPage = await listingOf(request, '?limit=1')
        const folder = await listingOf(request, '?prefix=signature-evidence/')

        // THEN: she sees the draft that was uploaded and nothing the signing wrote
        expect(whole.items.map((file) => file.filename)).toEqual(['contract-ada.pdf'])
        expect(firstPage.items.map((file) => file.filename)).toEqual(['contract-ada.pdf'])
        expect(firstPage.nextCursor).toBeNull()
        expect(folder.items).toEqual([])
      }
    }
  )

  test(
    'APP-SIGNATURES-PROOF-014: should let a record name a signing file only when its writer may read that file',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed contract whose signed document only administrators read
      await startServerWithSchema(signedForAdministrators(filedApp({})))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await completedRequest(request, mailpit, browser, recordId)
      const outputs = await outputsOf(executeQuery, recordId)

      // WHEN: a member, who reads the contract without that field, names it in a note
      await signOut()
      await createAuthenticatedMember()
      const refused = await noteNaming(request, outputs.signed_pdf)
      const unknown = await noteNaming(request, UNKNOWN_SIGNED_KEY)

      // THEN: the note is refused as one naming a missing file, and nothing is written
      expect(unknown.status()).toBe(400)
      expect(refused.status()).toBe(400)
      expect(await refused.text()).toBe(await unknown.text())
      expect((await executeQuery('SELECT id FROM notes')).rows).toEqual([])

      // WHEN: she names the proof, which she reads
      const filed = await noteNaming(request, outputs.proof_pdf)

      // THEN: her note is written
      expect(filed.status(), await filed.text()).toBe(201)
    }
  )

  test(
    'APP-SIGNATURES-PROOF-015: should keep a signed document to the readers of its contract when the bucket holding it is public',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed contract whose files go to a public bucket
      await startServerWithSchema(filedApp({ public: true }))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await completedRequest(request, mailpit, browser, recordId)
      const outputs = await outputsOf(executeQuery, recordId)
      const draftKey = String(
        (await executeQuery(`SELECT draft_pdf FROM contracts WHERE id = ${lit(recordId)}`)).rows[0]
          ?.draft_pdf
      )

      // WHEN: a visitor who is not signed in asks for the bucket's files
      await signOut()

      // THEN: the draft someone uploaded there is served, and the signature files are not
      await expectPdf(request, draftKey)
      await expectNoSuchFile(request, outputs.signed_pdf)
      await expectNoSuchFile(request, outputs.proof_pdf)

      // THEN: a member who reads the contract gets both
      await createAuthenticatedMember()
      await expectPdf(request, outputs.signed_pdf)
      await expectPdf(request, outputs.proof_pdf)
    }
  )

  test(
    'APP-SIGNATURES-PROOF-016: should answer 404 for a signed document whose field its reader may not read, and serve the proof whose field she reads',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed contract whose signed document only administrators read
      await startServerWithSchema(signedForAdministrators(signingApp()))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await completedRequest(request, mailpit, browser, recordId)
      const outputs = await outputsOf(executeQuery, recordId)
      await expectPdf(request, outputs.signed_pdf)

      // WHEN: a member who reads the contract without that field asks for both files
      await signOut()
      await createAuthenticatedMember()
      const contract = await request.get(`/api/tables/contracts/records/${recordId}`)
      expect(contract.status()).toBe(200)
      expect(await contract.text()).not.toContain(outputs.signed_pdf)

      // THEN: the signed document does not exist for her, and the proof is served
      await expectNoSuchFile(request, outputs.signed_pdf)
      await expectPdf(request, outputs.proof_pdf)
    }
  )

  test(
    'APP-SIGNATURES-PROOF-017: should keep the folder of signing files to the engine, so an upload naming a path in it is refused and the signed document is the one the signing produced',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
      mailpit,
      browser,
    }) => {
      const uploadAt = async (path: string) =>
        request.post('/api/buckets/contracts/files', {
          multipart: {
            path,
            file: { name: 'other.pdf', mimeType: 'application/pdf', buffer: await otherPdf() },
          },
        })
      const uploadLinksTo = (path: string) =>
        request.post('/api/buckets/contracts/sign', { data: { path, operation: 'upload' } })

      // GIVEN: Ada's contract, sent and waiting for its signers, in a bucket members upload to
      const admin = { email: 'ines@verdier.example', password: 'Pass123!' }
      await startServerWithSchema(
        filedApp({ permissions: { upload: 'authenticated', signUpload: 'authenticated' } })
      )
      await createAuthenticatedAdmin(admin)
      const seen = await mailIdsOf(mailpit)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await sendContract(request, recordId)
      const requestId = String((await sent.json()).output.requestId)
      const signedPath = `signature-evidence/requests/${requestId}/signed.pdf`

      // WHEN: a member uploads a file of hers there, by the form, by a link and in another case
      await signOut()
      await createAuthenticatedMember()
      const elsewhere = await uploadAt('drafts/other.pdf')
      const uploaded = await uploadAt(signedPath)
      const upperCase = await uploadAt(
        signedPath.replace('signature-evidence', 'Signature-Evidence')
      )
      const linked = await uploadLinksTo(signedPath)

      // WHEN: Ada and Grace sign
      await signThroughLink(browser, await signingLinkFor(mailpit, 'ada', seen), 'Ada Lovelace')
      await signThroughLink(browser, await signingLinkFor(mailpit, 'grace', seen), 'Grace Hopper')
      await signIn(admin)
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
          { timeout: 30_000 }
        )
        .toBe('completed')

      // THEN: the signed document is the contract they signed
      const outputs = await outputsOf(executeQuery, recordId)
      const signed = await fileBytes(request, outputs.signed_pdf)
      expect(await textOf(signed)).toContain('Employment contract: Senior engineer')

      // THEN: each upload into the folder was refused, and one elsewhere was stored
      expect(elsewhere.status(), await elsewhere.text()).toBe(201)
      expect(uploaded.status()).toBe(400)
      expect(upperCase.status()).toBe(400)
      expect(linked.status()).toBe(400)

      // WHEN: a member uploads over the finished document
      await signOut()
      await createAuthenticatedMember({ email: 'nadia@verdier.example' })
      const replaced = await uploadAt(outputs.signed_pdf)

      // THEN: that is refused too, and the document stays as it was signed
      expect(replaced.status()).toBe(400)
      expect(sha256Of(await fileBytes(request, outputs.signed_pdf))).toBe(sha256Of(signed))
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-PROOF-REGRESSION: a completed contract carries its signed PDF and its proof',
    { tag: ['@regression', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      signOut,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // One boot: Ada placed into the PDF's own field, Grace on the last page
      await startServerWithSchema(
        placedApp({
          employee: { pdfField: 'employee_sig' },
          manager: { page: 'last', at: { x: 320, y: 640 }, width: 150 },
        })
      )
      await createAuthenticatedAdmin()
      const contract = await corpusBytes('empty-sig-field')
      const recordId = await createContract(request, mailpit, contract)
      const requestId = await completedRequest(request, mailpit, browser, recordId)
      const row = await outputsOf(executeQuery, recordId)
      const signed = await fileBytes(request, row.signed_pdf)
      const proof = await fileBytes(request, row.proof_pdf)
      const { status } = await signersOf(request, requestId)

      await test.step('APP-SIGNATURES-PROOF-001: both output files are written', async () => {
        const text = await textOf(proof)
        expect(text).toContain('Ada Lovelace')
        expect(text).toContain('Grace Hopper')
      })

      await test.step('APP-SIGNATURES-PROOF-002: the proof prints the fingerprint', async () => {
        expect(await textOf(proof)).toContain(status.documentHash)
      })

      await test.step('APP-SIGNATURES-PROOF-003: the field placement lands in the field box', async () => {
        const box = await fieldBoxOf(contract, 'employee_sig')
        const ada = (await marksOf(signed)).find((mark) => mark.contents.includes('Ada Lovelace'))
        expect(ada?.page).toBe(box.page)
      })

      await test.step('APP-SIGNATURES-PROOF-004: the point placement lands on the last page', async () => {
        const grace = (await marksOf(signed)).find((mark) => mark.contents.includes('Grace Hopper'))
        expect(grace?.rect[0]).toBeCloseTo(320, 0)
      })

      await test.step('APP-SIGNATURES-PROOF-006: one revision and one signature field', async () => {
        const frozen = await exportFileOf(request, requestId, 'frozen-document')
        expect(signed.subarray(0, frozen.length).equals(frozen)).toBe(true)
        expect(pdfStructureOf(signed).signatureFields).toBe(1)
      })

      await test.step('APP-SIGNATURES-PROOF-007: the outputs are kept under the evidence', async () => {
        expect(row.proof_pdf.startsWith(`signature-evidence/requests/${requestId}/`)).toBe(true)
      })

      await test.step('APP-SIGNATURES-PROOF-010: a new draft changes nothing signed', async () => {
        const replacement = await request.post('/api/buckets/contracts/files', {
          multipart: {
            file: {
              name: 'contract-v2.pdf',
              mimeType: 'application/pdf',
              buffer: await corpusBytes('clean-pdf-lib'),
            },
          },
        })
        await request.patch(`/api/tables/contracts/records/${recordId}`, {
          data: { fields: { draft_pdf: (await replacement.json()).key } },
        })
        const frozen = await exportFileOf(request, requestId, 'frozen-document')
        expect(sha256Of(frozen)).toBe(status.documentHash)
      })

      await test.step('APP-SIGNATURES-PROOF-008: an undrawable character prints as U+XXXX', async () => {
        const seen = await mailIdsOf(mailpit)
        const id = await createContract(request, mailpit, contract)
        await request.patch(`/api/tables/contracts/records/${id}`, {
          data: { fields: { employee_name: 'Ada Lovelace 李' } },
        })
        await completedRequest(request, mailpit, browser, { recordId: id, seen })
        const outputs = await outputsOf(executeQuery, id)
        expect(await textOf(await fileBytes(request, outputs.proof_pdf))).toContain(
          'Ada Lovelace U+674E'
        )
        const marks = await marksOf(await fileBytes(request, outputs.signed_pdf))
        expect(marks.some((mark) => mark.contents.includes('Ada Lovelace 李'))).toBe(true)
      })

      await test.step('APP-SIGNATURES-PROOF-009: hostile text is printed, never run', async () => {
        const seen = await mailIdsOf(mailpit)
        const id = await createContract(request, mailpit, contract)
        const hostileName = '<script>alert(1)</script> Ada'
        await request.patch(`/api/tables/contracts/records/${id}`, {
          data: { fields: { employee_name: hostileName } },
        })
        await completedRequest(request, mailpit, browser, { recordId: id, seen })
        const outputs = await outputsOf(executeQuery, id)
        const hostileProof = await fileBytes(request, outputs.proof_pdf)
        expect(await textOf(hostileProof)).toContain(hostileName)
        expect(await carriesScript(hostileProof)).toBe(false)
        expect(await carriesScript(await fileBytes(request, outputs.signed_pdf))).toBe(false)
      })

      await test.step('APP-SIGNATURES-PROOF-005: a page past the end refuses the send', async () => {
        await startServerWithSchema(
          probeApp(placedApp({ manager: { page: 5, at: { x: 320, y: 640 } } })),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const id = await createContract(request, mailpit, await CONTRACT_PDF())
        const verdict = await (
          await request.post('/api/automations/probe-send/webhook', { data: { recordId: id } })
        ).json()
        expect(verdict.code).toBe('placement-page-missing')
      })

      // ── Who reads the files a signing keeps: one contract, its bucket opened to anyone signed in
      const admin = { email: 'ines@verdier.example', password: 'Pass123!' }
      const member = { email: 'nadia@verdier.example', password: 'Pass123!' }
      const viewer = { email: 'theo@verdier.example', password: 'Pass123!' }
      const filed = { signed_pdf: '', proof_pdf: '', contract: '', draft: '' }

      await test.step('APP-SIGNATURES-PROOF-017: only the engine writes in the folder of signing files', async () => {
        const everyPdf = { field: 'mimeType', operator: 'eq', value: 'application/pdf' } as const
        await startServerWithSchema(
          filedApp({
            permissions: {
              upload: 'authenticated',
              signUpload: 'authenticated',
              download: 'authenticated',
              sign: 'authenticated',
              fileRules: { download: { when: everyPdf } },
            },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin(admin)
        const seen = await mailIdsOf(mailpit)
        filed.contract = await createContract(request, mailpit, await CONTRACT_PDF())
        const sent = await sendContract(request, filed.contract)
        const filedRequest = String((await sent.json()).output.requestId)
        const path = `signature-evidence/requests/${filedRequest}/signed.pdf`
        const file = { name: 'other.pdf', mimeType: 'application/pdf', buffer: await otherPdf() }
        const uploadAt = (at: string) =>
          request.post('/api/buckets/contracts/files', { multipart: { path: at, file } })

        await signOut()
        await createAuthenticatedMember(member)
        expect((await uploadAt('drafts/other.pdf')).status()).toBe(201)
        expect((await uploadAt(path)).status()).toBe(400)
        expect((await uploadAt(path.replace('signature', 'Signature'))).status()).toBe(400)
        const linked = await request.post('/api/buckets/contracts/sign', {
          data: { path, operation: 'upload' },
        })
        expect(linked.status()).toBe(400)

        await signThroughLink(browser, await signingLinkFor(mailpit, 'ada', seen), 'Ada Lovelace')
        await signThroughLink(browser, await signingLinkFor(mailpit, 'grace', seen), 'Grace Hopper')
        await signIn(admin)
        await expect
          .poll(async () => (await signersOf(request, filedRequest)).status.status, {
            timeout: 30_000,
          })
          .toBe('completed')
        Object.assign(filed, await outputsOf(executeQuery, filed.contract))
        filed.draft = String(
          (await executeQuery(`SELECT draft_pdf FROM contracts WHERE id = ${lit(filed.contract)}`))
            .rows[0]?.draft_pdf
        )
        expect(await textOf(await fileBytes(request, filed.signed_pdf))).toContain(
          'Employment contract: Senior engineer'
        )
      })

      await test.step('APP-SIGNATURES-PROOF-011: the readers of the contract get its files, a viewer 404', async () => {
        await signIn(member)
        await expectPdf(request, filed.signed_pdf)
        await expectPdf(request, filed.proof_pdf)
        await signOut()
        await createAuthenticatedViewer(viewer)
        await expectNoSuchFile(request, filed.signed_pdf)
        await expectNoSuchFile(request, filed.proof_pdf)
      })

      await test.step('APP-SIGNATURES-PROOF-013: a listing leaves the signing files out', async () => {
        const whole = await listingOf(request)
        expect(whole.items.map((file) => file.filename).toSorted()).toEqual([
          'contract-ada.pdf',
          'other.pdf',
        ])
        expect((await listingOf(request, '?prefix=signature-evidence/')).items).toEqual([])
      })

      await test.step('APP-SIGNATURES-PROOF-012: links go to the readers of the contract', async () => {
        const paths = [filed.signed_pdf, filed.proof_pdf]
        const linkTo = (path: string) =>
          request.post('/api/buckets/contracts/sign', { data: { path } })
        const linksTo = async () =>
          (
            await (
              await request.post('/api/buckets/contracts/sign/batch', {
                data: { files: paths.map((path) => ({ path })) },
              })
            ).json()
          ).results
        const [refused, unknown] = [
          await linkTo(filed.signed_pdf),
          await linkTo(UNKNOWN_SIGNED_KEY),
        ]
        expect(refused.status()).toBe(404)
        expect(await refused.text()).toBe(await unknown.text())
        expect(await linksTo()).toEqual(paths.map((path) => ({ path, error: 'not_found' })))

        await signIn(member)
        const single = await linkTo(filed.signed_pdf)
        expect((await request.get((await single.json()).signedUrl)).status()).toBe(200)
        expect(await linksTo()).toEqual(
          paths.map(() => expect.objectContaining({ signedUrl: expect.any(String) }))
        )
      })

      await test.step('APP-SIGNATURES-PROOF-016: a file follows the field it is in', async () => {
        await startServerWithSchema(signedForAdministrators(filedApp({})))
        await signIn(member)
        await expectNoSuchFile(request, filed.signed_pdf)
        await expectPdf(request, filed.proof_pdf)
      })

      await test.step('APP-SIGNATURES-PROOF-014: a record names a signing file its writer may read', async () => {
        const refused = await noteNaming(request, filed.signed_pdf)
        expect(refused.status()).toBe(400)
        expect(await refused.text()).toBe(
          await (await noteNaming(request, UNKNOWN_SIGNED_KEY)).text()
        )
        expect((await noteNaming(request, filed.proof_pdf)).status()).toBe(201)
      })

      await test.step('APP-SIGNATURES-PROOF-015: a public bucket leaves them to their readers', async () => {
        await startServerWithSchema(filedApp({ public: true }))
        await signOut()
        await expectPdf(request, filed.draft)
        await expectNoSuchFile(request, filed.signed_pdf)
        await expectNoSuchFile(request, filed.proof_pdf)
        await signIn(member)
        await expectPdf(request, filed.signed_pdf)
        await expectPdf(request, filed.proof_pdf)
      })
    }
  )
})
