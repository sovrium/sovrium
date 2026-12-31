/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { makeEncryptedPdf, makePdf, pageTextsOf, readPdfDetails } from '@/specs/fixtures/pdf-tools'
import {
  CONTRACT_PDF,
  contractRow,
  createContract,
  declineThroughLink,
  eventTypesOf,
  exportFileOf,
  mailIdsOf,
  mailsSince,
  openSigningSession,
  corpusBytes,
  pdfStructureOf,
  sendContract,
  sha256Of,
  signInSession,
  signingApp,
  signingLinkFor,
  signingLinksServedBy,
  signThroughLink,
  storedSignatureOf,
} from './_signing-app'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the life of a signing request
 *
 * Source: docs/user-stories/as-developer/signatures/request-lifecycle.md
 * User Story: US-SIGNATURES-REQUEST-LIFECYCLE
 * Spec ID prefix: APP-SIGNATURES-LIFECYCLE-NNN
 *
 * An HR team sends an employment contract to the employee, then to her
 * manager. Every criterion boots the same app and drives the request through
 * the `send-contract` and `withdraw-contract` webhooks; links are read from the
 * mail the engine sends.
 *
 * Intake criteria (019 onwards) read the PDF corpus of the harness
 * (`specs/fixtures/pdf-corpus/`, read through `corpusBytes`), and say which code the send step fails with by reading it
 * from a `probe-send` automation that goes past the failure and answers it.
 * The frozen copy is read from the request's export, after the request ends,
 * so no criterion depends on the export of an open request.
 */

test.use({ serverMode: 'inprocess' })

/** The largest document a request accepts, and the most pages. */
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024
const MAX_DOCUMENT_PAGES = 500

/**
 * The HR app plus `probe-send`: a webhook whose send step goes on past a
 * failure and answers what the step reported, so a criterion reads the code
 * and the request id without the run failing.
 */
const probeApp = (base: AppEncoded = signingApp()): AppEncoded => ({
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
          props: {
            status: 200,
            body: {
              code: '{{steps.send.error.code}}',
              requestId: '{{steps.send.requestId}}',
            },
          },
        },
      ],
    },
  ],
})

/**
 * What the send step reported for `recordId`: its error code when it failed, or
 * the request it started. A template naming nothing is left out of the answer,
 * so a success carries no `code` and a failure no `requestId`.
 */
const sendVerdict = async (
  request: APIRequestContext,
  recordId: string
): Promise<{ readonly code?: string; readonly requestId?: string }> => {
  const answer = await request.post('/api/automations/probe-send/webhook', { data: { recordId } })
  expect(answer.status()).toBe(200)
  return (await answer.json()) as { code?: string; requestId?: string }
}

/** A contract of `count` pages, one clause each. */
const clausesPdf = (count: number) =>
  makePdf(Array.from({ length: count }, (_, index) => ({ text: `Clause ${index + 1}` })))

/** Cancel the open request of `recordId`, so its evidence can be exported. */
const withdraw = (request: APIRequestContext, recordId: string) =>
  request.post('/api/automations/withdraw-contract/webhook', {
    data: { recordId, reason: 'Checked by the intake criteria.' },
  })

/** Open the change stream of `table` in the page, keeping every `data:` frame it carries. */
const openChangeStream = async (page: Page, table: string): Promise<void> => {
  await page.evaluate(async (tableName) => {
    const sink = window as unknown as { streamText: string }
    sink.streamText = ''
    const response = await fetch(`/api/tables/${tableName}/subscribe/sse`, {
      headers: { Accept: 'text/event-stream' },
    })
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        sink.streamText += decoder.decode(value)
      }
    })()
  }, table)
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { streamText: string }).streamText))
    .toContain('"type":"subscribed"')
}

/** The signing statuses the page's change stream has announced for `recordId`, in order. */
const announcedStatuses = async (page: Page, recordId: string): Promise<readonly unknown[]> =>
  (await page.evaluate(() => (window as unknown as { streamText: string }).streamText))
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map(
      (line) =>
        JSON.parse(line.slice('data:'.length).trim()) as {
          type: string
          event?: string
          recordId?: string
          record?: { fields?: Record<string, unknown> }
        }
    )
    .filter(
      (message) =>
        message.type === 'change' && message.event === 'update' && message.recordId === recordId
    )
    .map((message) => message.record?.fields?.['signing_status'])

test.describe('US-SIGNATURES-REQUEST-LIFECYCLE: Send, sign in order, expire and cancel a request', () => {
  test(
    'APP-SIGNATURES-LIFECYCLE-001: a send step starts one request, writes sent into the record and outputs the request id',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: Ada's contract, uploaded as a two-page PDF
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

      // WHEN: the send-contract webhook runs the signature/send step for it
      const run = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })

      // THEN: the step outputs the request id and the status sent
      expect(run.status()).toBe(200)
      const output = (await run.json()).output as { requestId: string; status: string }
      expect(output.status).toBe('sent')
      expect(output.requestId).toMatch(/^[0-9a-f-]{36}$/)

      // THEN: the record's status field reads sent, written by the engine
      expect((await contractRow(executeQuery, recordId))?.signing_status).toBe('sent')

      // THEN: the request reads sent, for the record and the flow it was started for
      const status = await request.get(`/api/signatures/requests/${output.requestId}`)
      expect(status.status()).toBe(200)
      expect(await status.json()).toMatchObject({
        flow: 'employment_contract',
        table: 'contracts',
        recordId,
        status: 'sent',
      })
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-002: in sequential order only the first signer gets a link, and her signature opens the next',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a sent request for Ada's contract
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await request.post('/api/automations/send-contract/webhook', { data: { recordId } })

      // THEN: Ada, the employee, received her link; Grace, the manager, received nothing yet
      const adaLink = await signingLinkFor(mailpit, 'ada')
      expect(
        (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === mailpit.email('grace'))
      ).toHaveLength(0)

      // WHEN: Ada opens her link in a fresh browser and signs by typing her name
      const signed = await signThroughLink(browser, adaLink, 'Ada Lovelace')
      expect(signed.status).toBe(200)
      expect(signed.body.status).toBe('in-progress')

      // THEN: Grace now receives her link
      expect(await signingLinkFor(mailpit, 'grace')).toMatch(/^\/sign\//)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-003: a second send while a request is open fails the step and keeps the open request',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a sent request for Ada's contract
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const first = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })
      const firstId = (await first.json()).output.requestId as string
      const adaLink = await signingLinkFor(mailpit, 'ada')

      // WHEN: the contract is sent again
      const second = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })

      // THEN: the run fails at the send step, saying a request is already open
      expect(second.status()).toBe(500)
      const run = await (
        await request.get(`/api/automations/runs/${(await second.json()).id}`)
      ).json()
      expect(run.steps.find((s: { name: string }) => s.name === 'send')?.status).toBe('failed')
      expect(String(run.error)).toMatch(/already has an open signing request/)

      // THEN: the first request and Ada's link are unchanged
      expect((await (await request.get(`/api/signatures/requests/${firstId}`)).json()).status).toBe(
        'sent'
      )
      expect((await request.get(adaLink, { maxRedirects: 0 })).status()).not.toBe(404)
      expect(
        (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === mailpit.email('ada'))
      ).toHaveLength(1)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-004: cancelling ends the request cancelled with its reason and closes every unused link',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: a parallel request, both links sent
      await startServerWithSchema(signingApp({ order: 'parallel' }))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })
      const requestId = (await sent.json()).output.requestId as string
      const adaLink = await signingLinkFor(mailpit, 'ada')
      const graceLink = await signingLinkFor(mailpit, 'grace')

      // WHEN: HR withdraws the contract
      const withdrawn = await request.post('/api/automations/withdraw-contract/webhook', {
        data: { recordId, reason: 'The position was filled internally.' },
      })
      expect(withdrawn.status()).toBe(200)

      // THEN: the request and the record read cancelled
      expect(
        (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status
      ).toBe('cancelled')
      expect((await contractRow(executeQuery, recordId))?.signing_status).toBe('cancelled')

      // THEN: both links now answer the same not-found page
      const adaAnswer = await request.get(adaLink, { maxRedirects: 0 })
      const graceAnswer = await request.get(graceLink, { maxRedirects: 0 })
      expect(adaAnswer.status()).toBe(404)
      expect(graceAnswer.status()).toBe(404)
      expect(await adaAnswer.text()).toBe(await graceAnswer.text())
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-005: a request past its expiry ends expired within a minute and its links stop working',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: a request whose links last one hour, sent for Ada's contract
      await startServerWithSchema(signingApp({ expires: '1h' }))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })
      const requestId = (await sent.json()).output.requestId as string
      const adaLink = await signingLinkFor(mailpit, 'ada')

      // WHEN: the request's expiry is moved two hours into the past, as if the hour had passed
      await executeQuery(
        "UPDATE system.signature_requests SET expires_at = NOW() - INTERVAL '2 hours' WHERE id = $1",
        [requestId]
      )

      // THEN: within the sweep's minute the request and the record read expired
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
          { timeout: 90_000, intervals: [2000] }
        )
        .toBe('expired')
      expect((await contractRow(executeQuery, recordId))?.signing_status).toBe('expired')

      // THEN: Ada's link no longer opens the signing page
      expect((await request.get(adaLink, { maxRedirects: 0 })).status()).toBe(404)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-006: an encrypted document is refused when the request is sent, and no link goes out',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Ada's contract uploaded as a password-protected PDF
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(
        request,
        mailpit,
        await makeEncryptedPdf(['Employment contract: Senior engineer'])
      )

      // WHEN: the contract is sent
      const sent = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })

      // THEN: the send step fails, naming the encryption
      expect(sent.status()).toBe(500)
      const run = await (
        await request.get(`/api/automations/runs/${(await sent.json()).id}`)
      ).json()
      expect(String(run.error)).toMatch(/encrypted/)

      // THEN: no signer was mailed
      expect(await mailpit.getEmailCount()).toBe(0)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-007: the request status lists signer statuses without contact data, and answers 404 to someone who cannot read the record',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      mailpit,
      signOut,
    }) => {
      // GIVEN: a sent request for Ada's contract
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })
      const requestId = (await sent.json()).output.requestId as string

      // WHEN: the admin reads the request
      const read = await request.get(`/api/signatures/requests/${requestId}`)

      // THEN: each signer's status is listed, and no address appears anywhere in the body
      const body = await read.text()
      expect(JSON.parse(body).signers).toEqual([
        expect.objectContaining({ name: 'employee', displayName: 'Ada Lovelace', status: 'sent' }),
        expect.objectContaining({
          name: 'manager',
          displayName: 'Grace Hopper',
          status: 'waiting',
        }),
      ])
      expect(body).not.toContain(mailpit.email('ada'))
      expect(body).not.toContain(mailpit.email('grace'))

      // WHEN: a viewer the contracts table does not admit reads the same request
      await signOut()
      await createAuthenticatedViewer()
      const denied = await request.get(`/api/signatures/requests/${requestId}`)

      // THEN: the answer is 404, as for a request that does not exist
      const unknown = await request.get(
        '/api/signatures/requests/00000000-0000-4000-8000-000000000000'
      )
      expect(denied.status()).toBe(404)
      expect(await denied.text()).toBe(await unknown.text())
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-008: sending freezes one rewritten copy of the document, fingerprinted once, with the seal field declared and no object stream',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: Ada's two-page contract, as uploaded
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const uploaded = await CONTRACT_PDF()
      const recordId = await createContract(request, mailpit, uploaded)

      // WHEN: the contract is sent, then withdrawn so its evidence can be exported
      const sent = await sendContract(request, recordId)
      const requestId = (await sent.json()).output.requestId as string
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      await withdraw(request, recordId)
      const frozen = await exportFileOf(request, requestId, 'frozen-document')

      // THEN: the fingerprint the request reports is that of the frozen copy
      expect(status.documentHash).toBe(sha256Of(frozen))

      // THEN: the frozen copy is a rewrite, not the uploaded bytes
      expect(sha256Of(frozen)).not.toBe(sha256Of(uploaded))

      // THEN: it carries one revision, no object stream, and exactly one signature field: the seal's
      expect(pdfStructureOf(frozen)).toEqual({ revisions: 1, objectStreams: 0, signatureFields: 1 })

      // THEN: it shows the same two pages as the upload
      expect(pageTextsOf(await readPdfDetails(frozen))).toEqual([
        'Employment contract: Senior engineer',
        'Signatures',
      ])

      // THEN: the record still holds the file that was uploaded
      const draft = await executeQuery('SELECT draft_pdf FROM contracts WHERE id = $1', [recordId])
      expect(draft.rows[0]?.draft_pdf).not.toBeNull()
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-009: while a request is open a client write to the document field is refused, and once it has ended the field takes a new file',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Ada's contract sent, and a second PDF uploaded beside it
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await sendContract(request, recordId)
      const requestId = (await sent.json()).output.requestId as string
      const before = (await (await request.get(`/api/signatures/requests/${requestId}`)).json())
        .documentHash as string
      const upload = await request.post('/api/buckets/contracts/files', {
        multipart: {
          file: {
            name: 'contract-ada-v2.pdf',
            mimeType: 'application/pdf',
            buffer: await makePdf([{ text: 'Employment contract: Junior engineer' }]),
          },
        },
      })
      const otherKey = (await upload.json()).key as string

      // WHEN: an admin replaces the document while the request is open
      const swapped = await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { draft_pdf: otherKey } },
      })

      // THEN: the write is refused naming the field, and the request's fingerprint is unchanged
      expect(swapped.status()).toBe(400)
      expect(await swapped.text()).toContain('draft_pdf')
      expect(
        (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).documentHash
      ).toBe(before)

      // WHEN: the request is withdrawn, and the admin replaces the document again
      await withdraw(request, recordId)
      const replaced = await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { draft_pdf: otherKey } },
      })

      // THEN: the new file is accepted, ready for a new request
      expect(replaced.status()).toBe(200)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-010: a document swapped behind an open request does not reach the signers, who sign the frozen copy',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's contract sent, a second contract holding another PDF, and Ada's signing session open
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const otherId = await createContract(
        request,
        mailpit,
        await makePdf([{ text: 'Employment contract: Junior engineer' }])
      )
      const sent = await sendContract(request, recordId)
      const requestId = (await sent.json()).output.requestId as string
      const frozenHash = (await (await request.get(`/api/signatures/requests/${requestId}`)).json())
        .documentHash as string
      const session = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))

      // WHEN: the record's document is pointed at the other file behind every client road
      await executeQuery(
        'UPDATE contracts SET draft_pdf = (SELECT draft_pdf FROM contracts WHERE id = $2) WHERE id = $1',
        [recordId, otherId]
      )

      // WHEN: Ada signs in the session she opened before the swap
      const signed = await signInSession(session.page, 'Ada Lovelace')
      await session.context.close()
      expect(signed.status()).toBe(200)

      // THEN: her stored signature names the frozen fingerprint, and so does the request
      expect(
        (await storedSignatureOf(executeQuery, recordId, 'employee_signature'))?.documentHash
      ).toBe(frozenHash)
      expect(
        (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).documentHash
      ).toBe(frozenHash)

      // THEN: the frozen copy still shows the senior contract
      await withdraw(request, recordId)
      const frozen = await exportFileOf(request, requestId, 'frozen-document')
      expect(sha256Of(frozen)).toBe(frozenHash)
      expect(pageTextsOf(await readPdfDetails(frozen))[0]).toBe(
        'Employment contract: Senior engineer'
      )
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-011: a record with no document fails the send step with document-missing, and starts nothing',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: Ada's contract record, created before its PDF was attached
      await startServerWithSchema(probeApp())
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/contracts/records', {
        data: {
          fields: {
            title: 'Senior engineer, permanent contract',
            employee_name: 'Ada Lovelace',
            employee_email: mailpit.email('ada'),
            manager_name: 'Grace Hopper',
            manager_email: mailpit.email('grace'),
          },
        },
      })
      const recordId = String((await created.json()).id)

      // WHEN: the contract is sent
      const verdict = await sendVerdict(request, recordId)

      // THEN: the step reports document-missing, no request exists, and nobody was mailed
      expect(verdict.code).toBe('document-missing')
      const requests = await executeQuery(
        'SELECT count(*)::int AS n FROM system.signature_requests WHERE record_id = $1',
        [recordId]
      )
      expect(requests.rows[0]?.n).toBe(0)
      expect(await mailpit.getEmailCount()).toBe(0)
      expect((await contractRow(executeQuery, recordId))?.signing_status).toBeNull()
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-012: the statement is resolved in the app language when the request is sent, and a later edit of the record does not change what is signed',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: the HR app in French, its statement a translation key carrying the contract title
      const base = signingApp()
      await startServerWithSchema({
        ...base,
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
          translations: {
            fr: { 'contract.statement': 'J’ai lu et j’accepte le contrat « $record.title ».' },
          },
        },
        signatures: (base.signatures ?? []).map((flow) => ({
          ...flow,
          statement: '$t:contract.statement',
        })),
      })
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)

      // WHEN: HR retitles the contract after sending it, then Ada signs
      const retitled = await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { title: 'Junior engineer, fixed-term contract' } },
      })
      expect(retitled.status()).toBe(200)
      await signThroughLink(browser, await signingLinkFor(mailpit, 'ada'), 'Ada Lovelace')

      // THEN: her signature stores the French sentence with the title as it was sent
      expect(
        (await storedSignatureOf(executeQuery, recordId, 'employee_signature'))?.statement
      ).toBe('J’ai lu et j’accepte le contrat « Senior engineer, permanent contract ».')
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-013: a signer who declines ends the request declined with her reason, and the other signer’s link closes',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a parallel request, both links sent
      await startServerWithSchema(signingApp({ order: 'parallel' }))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await sendContract(request, recordId)
      const requestId = (await sent.json()).output.requestId as string
      const adaLink = await signingLinkFor(mailpit, 'ada')
      const graceLink = await signingLinkFor(mailpit, 'grace')

      // WHEN: Grace declines, saying why
      const declined = await declineThroughLink(
        browser,
        graceLink,
        'The probation period is not the one we agreed.'
      )

      // THEN: the answer, the request and the record read declined
      expect(declined).toEqual({ status: 200, body: { status: 'declined' } })
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      expect(status.status).toBe('declined')
      expect(status.signers.find((s: { name: string }) => s.name === 'manager')?.status).toBe(
        'declined'
      )
      expect((await contractRow(executeQuery, recordId))?.signing_status).toBe('declined')

      // THEN: the evidence records her decline, its reason only as a salted commitment
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()
      const event = evidence.events.find((e: { type: string }) => e.type === 'declined')
      expect(event).toMatchObject({
        signer: 'manager',
        data: { commitments: { reason: expect.stringMatching(/^[0-9a-f]{64}$/) } },
      })
      expect(JSON.stringify(event)).not.toContain('The probation period')

      // THEN: Ada's unused link now answers not found
      expect((await request.get(adaLink, { maxRedirects: 0 })).status()).toBe(404)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-014: a decline without a reason is accepted and records no reason',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract sent
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = (await (await sendContract(request, recordId)).json()).output
        .requestId as string

      // WHEN: Ada declines without saying why
      const declined = await declineThroughLink(browser, await signingLinkFor(mailpit, 'ada'))

      // THEN: the request ends declined, and its decline event carries no reason
      expect(declined.status).toBe(200)
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()
      const event = evidence.events.find((e: { type: string }) => e.type === 'declined')
      expect(event?.signer).toBe('employee')
      expect(event?.data).not.toHaveProperty('reason')

      // THEN: Grace, whose turn never came, was never mailed
      expect(
        (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === mailpit.email('grace'))
      ).toHaveLength(0)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-015: once every signer has signed the request completes, the engine writes completed into the record, and no client can write an output field',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's contract, sent and signed by Ada then Grace
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = (await (await sendContract(request, recordId)).json()).output
        .requestId as string
      await signThroughLink(browser, await signingLinkFor(mailpit, 'ada'), 'Ada Lovelace')
      await signThroughLink(browser, await signingLinkFor(mailpit, 'grace'), 'Grace Hopper')

      // THEN: the request completes, and the engine wrote completed into the record
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
          { timeout: 30_000 }
        )
        .toBe('completed')
      expect((await contractRow(executeQuery, recordId))?.signing_status).toBe('completed')
      const before = (
        await executeQuery(
          'SELECT signed_pdf, proof_pdf, signing_status FROM contracts WHERE id = $1',
          [recordId]
        )
      ).rows[0]

      // WHEN: an admin writes each output field of the completed request
      const upload = await request.post('/api/buckets/contracts/files', {
        multipart: {
          file: { name: 'forged.pdf', mimeType: 'application/pdf', buffer: await CONTRACT_PDF() },
        },
      })
      const forgedKey = (await upload.json()).key as string
      const writes = await Promise.all(
        [{ signed_pdf: forgedKey }, { proof_pdf: forgedKey }, { signing_status: 'sent' }].map(
          (fields) =>
            request.patch(`/api/tables/contracts/records/${recordId}`, { data: { fields } })
        )
      )

      // THEN: each write is refused naming its field, and the record is unchanged
      const named = ['signed_pdf', 'proof_pdf', 'signing_status']
      for (const [index, write] of writes.entries()) {
        expect(write.status()).toBe(400)
        expect(await write.text()).toContain(named[index])
      }
      const after = (
        await executeQuery(
          'SELECT signed_pdf, proof_pdf, signing_status FROM contracts WHERE id = $1',
          [recordId]
        )
      ).rows[0]
      expect(after).toEqual(before)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-016: a signer field of a flow is filled only by the flow: the field signing route answers 404, and the signed link stores a server-authored value',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's contract sent
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = (await (await sendContract(request, recordId)).json()).output
        .requestId as string
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()

      // WHEN: an admin signs Ada's field through the field signing route
      const inline = await request.post(
        `/api/tables/contracts/records/${recordId}/signatures/employee_signature`,
        { multipart: { consent: 'true', method: 'typed', typedName: 'Ada Lovelace' } }
      )

      // THEN: the route answers 404, and the field is still empty
      expect(inline.status()).toBe(404)
      expect(await storedSignatureOf(executeQuery, recordId, 'employee_signature')).toBeNull()

      // WHEN: Ada signs through her link
      const signed = await signThroughLink(
        browser,
        await signingLinkFor(mailpit, 'ada'),
        'Ada Lovelace'
      )

      // THEN: her field holds a version 2 value the server wrote, tied to the frozen document
      const stored = await storedSignatureOf(executeQuery, recordId, 'employee_signature')
      expect(stored).toMatchObject({
        version: 2,
        evidenceId: signed.body.evidenceId,
        signerName: 'Ada Lovelace',
        statement: 'I have read and accept the contract "Senior engineer, permanent contract".',
        method: 'typed',
        documentHash: status.documentHash,
        identity: { kind: 'anonymous' },
      })
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-017: in parallel order two signers signing at the same instant each advance the request once, and it completes once',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a parallel request, Ada's and Grace's sessions both open
      await startServerWithSchema(signingApp({ order: 'parallel' }))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = (await (await sendContract(request, recordId)).json()).output
        .requestId as string
      const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))
      const grace = await openSigningSession(browser, await signingLinkFor(mailpit, 'grace'))

      // WHEN: both sign at once
      const [adaSigned, graceSigned] = await Promise.all([
        signInSession(ada.page, 'Ada Lovelace'),
        signInSession(grace.page, 'Grace Hopper'),
      ])
      await ada.context.close()
      await grace.context.close()

      // THEN: both signatures are accepted
      expect([adaSigned.status(), graceSigned.status()]).toEqual([200, 200])

      // THEN: the request completes, with one signed event per signer and one completed event
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
          { timeout: 30_000 }
        )
        .toBe('completed')
      const types = await eventTypesOf(request, requestId)
      expect(types.filter((type) => type === 'signed')).toHaveLength(2)
      expect(types.filter((type) => type === 'completed')).toHaveLength(1)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-018: the same signature posted twice in one session is stored once, both answers name the same evidence, and the next signer is mailed once',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract sent, her session open
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = (await (await sendContract(request, recordId)).json()).output
        .requestId as string
      const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))

      // WHEN: her browser posts the same signature twice at once
      const answers = await Promise.all([
        signInSession(ada.page, 'Ada Lovelace'),
        signInSession(ada.page, 'Ada Lovelace'),
      ])
      const bodies = await Promise.all(answers.map((answer) => answer.json()))
      await ada.context.close()

      // THEN: both answers are 200 and name the same evidence entry
      expect(answers.map((answer) => answer.status())).toEqual([200, 200])
      expect(bodies[0].evidenceId).toBe(bodies[1].evidenceId)

      // THEN: one signed event exists, and Grace received exactly one link
      await signingLinkFor(mailpit, 'grace')
      expect((await eventTypesOf(request, requestId)).filter((t) => t === 'signed')).toHaveLength(1)
      expect(
        (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === mailpit.email('grace'))
      ).toHaveLength(1)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-019: a PDF printed from Chrome and one written by pdf-lib are both accepted, each frozen as one revision with the seal field declared',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: two contracts, one printed from Chrome, one generated by pdf-lib
      await startServerWithSchema(probeApp())
      await createAuthenticatedAdmin()
      const sources = {
        chrome: await corpusBytes('clean-chrome'),
        pdfLib: await corpusBytes('clean-pdf-lib'),
      }
      const chromeId = await createContract(request, mailpit, sources.chrome)
      const pdfLibId = await createContract(request, mailpit, sources.pdfLib)

      // WHEN: both are sent
      const chrome = await sendVerdict(request, chromeId)
      const pdfLib = await sendVerdict(request, pdfLibId)

      // THEN: both start a request, and the step reports no error
      expect(chrome.code).toBeUndefined()
      expect(pdfLib.code).toBeUndefined()
      expect(chrome.requestId).toMatch(/^[0-9a-f-]{36}$/)
      expect(pdfLib.requestId).toMatch(/^[0-9a-f-]{36}$/)

      // THEN: each frozen copy has one revision, no object stream, one signature field, and its pages
      for (const [recordId, verdict, source] of [
        [chromeId, chrome, sources.chrome],
        [pdfLibId, pdfLib, sources.pdfLib],
      ] as const) {
        await withdraw(request, recordId)
        const frozen = await exportFileOf(request, verdict.requestId as string, 'frozen-document')
        expect(pdfStructureOf(frozen)).toEqual({
          revisions: 1,
          objectStreams: 0,
          signatureFields: 1,
        })
        expect((await readPdfDetails(frozen)).pageCount).toBe(
          (await readPdfDetails(source)).pageCount
        )
      }
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-020: a PDF that already carries a signature is refused with document-signed, while one with an unsigned signature field is accepted and frozen with that field kept as a plain named box beside the one seal field',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a contract signed elsewhere, and one prepared with an empty signature field employee_sig
      await startServerWithSchema(probeApp())
      await createAuthenticatedAdmin()
      const signedId = await createContract(request, mailpit, await corpusBytes('already-signed'))
      const fieldSource = await corpusBytes('empty-sig-field')
      expect(pdfStructureOf(fieldSource).signatureFields).toBe(1)
      const fieldId = await createContract(request, mailpit, fieldSource)

      // WHEN: both are sent
      const signed = await sendVerdict(request, signedId)
      const field = await sendVerdict(request, fieldId)

      // THEN: the signed one is refused, and starts no request
      expect(signed).toEqual({ code: 'document-signed' })

      // THEN: the one with an empty field starts a request
      expect(field.code).toBeUndefined()
      expect(field.requestId).toMatch(/^[0-9a-f-]{36}$/)

      // THEN: its frozen copy declares exactly one signature field, the seal's, and still names employee_sig
      await withdraw(request, fieldId)
      const frozen = await exportFileOf(request, field.requestId as string, 'frozen-document')
      expect(pdfStructureOf(frozen)).toEqual({ revisions: 1, objectStreams: 0, signatureFields: 1 })
      expect(Buffer.from(frozen).toString('latin1')).toMatch(/\/T\s*\(employee_sig\)/)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-021: a PDF that runs a script when opened is refused with document-active-content, even when the script hides in an object stream',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a contract whose open action runs JavaScript, and one hiding its script in an object stream
      await startServerWithSchema(probeApp())
      await createAuthenticatedAdmin()
      const openActionId = await createContract(
        request,
        mailpit,
        await corpusBytes('openaction-js')
      )
      const hiddenId = await createContract(request, mailpit, await corpusBytes('objstm-js'))

      // WHEN: both are sent
      const openAction = await sendVerdict(request, openActionId)
      const hidden = await sendVerdict(request, hiddenId)

      // THEN: both are refused for their active content, and nobody is mailed
      expect(openAction).toEqual({ code: 'document-active-content' })
      expect(hidden).toEqual({ code: 'document-active-content' })
      expect(await mailpit.getEmailCount()).toBe(0)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-022: an encrypted PDF is refused with document-encrypted, and a truncated one with document-malformed',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a password-protected contract, and one cut off before its end
      await startServerWithSchema(probeApp())
      await createAuthenticatedAdmin()
      const encryptedId = await createContract(request, mailpit, await corpusBytes('encrypted'))
      const truncatedId = await createContract(request, mailpit, await corpusBytes('truncated'))

      // WHEN: both are sent
      const encrypted = await sendVerdict(request, encryptedId)
      const truncated = await sendVerdict(request, truncatedId)

      // THEN: each is refused with its own code, and nobody is mailed
      expect(encrypted).toEqual({ code: 'document-encrypted' })
      expect(truncated).toEqual({ code: 'document-malformed' })
      expect(await mailpit.getEmailCount()).toBe(0)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-023: a PDF whose content sits in layers a reader can switch is refused with document-hidden-content, since what it shows is not fixed',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a contract showing "Pay 100 EUR" over a hidden layer reading "Pay 100000 EUR"
      await startServerWithSchema(probeApp())
      await createAuthenticatedAdmin()
      const layeredId = await createContract(request, mailpit, await corpusBytes('shadow-attack'))

      // GIVEN (control): a plain contract sent beside it
      const plainId = await createContract(request, mailpit, await corpusBytes('clean-pdf-lib'))

      // WHEN: both are sent
      const layered = await sendVerdict(request, layeredId)
      const plain = await sendVerdict(request, plainId)

      // THEN: the layered one is refused for its hidden content, and no link went to its signer
      expect(layered).toEqual({ code: 'document-hidden-content' })

      // THEN: the plain one starts a request, so the refusal is about the layers alone
      expect(plain.code).toBeUndefined()
      expect(plain.requestId).toMatch(/^[0-9a-f-]{36}$/)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-024: a document past 500 pages or 25 MiB is refused with document-too-many-pages or document-too-large, and one of exactly 500 pages is accepted',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a 501-page contract, a 500-page one, and a one-page contract padded past 25 MiB
      await startServerWithSchema(probeApp())
      await createAuthenticatedAdmin()
      const longId = await createContract(
        request,
        mailpit,
        await clausesPdf(MAX_DOCUMENT_PAGES + 1)
      )
      const limitId = await createContract(request, mailpit, await clausesPdf(MAX_DOCUMENT_PAGES))
      const heavy = Buffer.concat([
        await CONTRACT_PDF(),
        Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 0x20),
      ])
      const heavyId = await createContract(request, mailpit, heavy)

      // WHEN: all three are sent
      const long = await sendVerdict(request, longId)
      const limit = await sendVerdict(request, limitId)
      const tooHeavy = await sendVerdict(request, heavyId)

      // THEN: the long and the heavy one are refused with their codes, and the 500-page one starts a request
      expect(long).toEqual({ code: 'document-too-many-pages' })
      expect(tooHeavy).toEqual({ code: 'document-too-large' })
      expect(limit.code).toBeUndefined()
      expect(limit.requestId).toMatch(/^[0-9a-f-]{36}$/)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-025: an instant the signer sends with her signature or decline is ignored: the stored value and every event carry the server clock',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a parallel contract sent, Ada's and Grace's signing sessions open
      await startServerWithSchema(signingApp({ order: 'parallel' }))
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))
      const grace = await openSigningSession(browser, await signingLinkFor(mailpit, 'grace'))
      const before = Date.now()

      // WHEN: Ada signs and Grace declines, each request naming instants of its own
      const forged = { signedAt: '2001-01-01T09:00:00.000Z', at: '2001-01-01T09:00:00.000Z' }
      const signed = await ada.page.request.post('/api/signatures/sign', {
        multipart: { consent: 'true', method: 'typed', typedName: 'Ada Lovelace', ...forged },
      })
      const declined = await grace.page.request.post('/api/signatures/decline', {
        data: { reason: 'Not agreed.', ...forged },
      })
      await ada.context.close()
      await grace.context.close()

      // THEN: both are accepted, her stored value is dated by the server
      expect([signed.status(), declined.status()]).toEqual([200, 200])
      const signedAt = Date.parse(
        String((await storedSignatureOf(executeQuery, recordId, 'employee_signature'))?.signedAt)
      )
      expect(signedAt).toBeGreaterThanOrEqual(before - 1000)

      // THEN: no event of the request is dated before the requests were made
      const events = (
        await (await request.get(`/api/signatures/requests/${requestId}/evidence`)).json()
      ).events as { type: string; at: string }[]
      for (const event of events.filter((entry) => ['signed', 'declined'].includes(entry.type))) {
        expect(Date.parse(event.at), `${event.type} at`).toBeGreaterThanOrEqual(before - 1000)
      }
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-026: a decline reason enters the evidence only as a salted commitment, and erasing the signer leaves no trace of it',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract sent, and Ada declining with a reason that names her situation
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const reason = 'I am on sick leave until March and cannot sign before then.'
      const declined = await declineThroughLink(
        browser,
        await signingLinkFor(mailpit, 'ada'),
        reason
      )
      expect(declined.status).toBe(200)

      // WHEN: the evidence and the export are read
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).text()
      const exported = await (
        await request.get(`/api/signatures/requests/${requestId}/export`)
      ).text()

      // THEN: neither holds the reason in clear, and the declined event carries a commitment for it
      expect(evidence).not.toContain(reason)
      expect(exported).not.toContain(reason)
      const declinedEvent = (
        JSON.parse(evidence) as { events: { type: string; data: Record<string, unknown> }[] }
      ).events.find((event) => event.type === 'declined')
      expect(JSON.stringify(declinedEvent?.data)).toMatch(/[0-9a-f]{64}/)

      // WHEN: Ada is erased
      const erased = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
        data: { signer: 'employee' },
      })
      expect(erased.status()).toBe(200)

      // THEN: the request's status and export no longer hold the reason either
      expect(
        await (await request.get(`/api/signatures/requests/${requestId}`)).text()
      ).not.toContain(reason)
      expect(
        await (await request.get(`/api/signatures/requests/${requestId}/export`)).text()
      ).not.toContain(reason)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-027: the signing invitation is headed with the app display name, never its identifier',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: the HR app, named meridian-people, which its employees know as Meridian People
      await startServerWithSchema({
        ...signingApp(),
        name: 'meridian-people',
        displayName: 'Meridian People',
      })
      await createAuthenticatedAdmin()
      const seen = await mailIdsOf(mailpit)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

      // WHEN: Ada's contract is sent for signature
      expect((await sendContract(request, recordId)).status()).toBe(200)

      // THEN: Ada's invitation is headed with the name she knows, and not with the identifier
      const invitation = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('ada') && !seen.includes(e.ID)
      )
      expect(invitation.Subject).toBe('Meridian People: a document is waiting for your signature')
      expect(invitation.Subject).not.toContain('meridian-people')
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-028: the signing status a signature writes into the record reaches a page that has the record open, without a reload',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's contract sent for signature, and the HR admin's page open
      // on the contracts stream
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      expect((await sendContract(request, recordId)).status()).toBe(200)
      await page.goto('/')
      await openChangeStream(page, 'contracts')

      // WHEN: Ada signs through her link, in a browser of her own
      const signed = await signThroughLink(
        browser,
        await signingLinkFor(mailpit, 'ada'),
        'Ada Lovelace'
      )
      expect(signed.status).toBe(200)

      // THEN: the admin's open page hears the record's new status, in-progress
      await expect.poll(() => announcedStatuses(page, recordId)).toContain('in-progress')

      // WHEN: Grace, the manager, signs in turn
      await signThroughLink(browser, await signingLinkFor(mailpit, 'grace'), 'Grace Hopper')

      // THEN: the open page hears the request complete
      await expect
        .poll(() => announcedStatuses(page, recordId), { timeout: 30_000 })
        .toContain('completed')
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-029: a request sent before its table is renamed under the id its author wrote is signed afterwards: the status lands in the renamed record, the request is still listed, and a second send for the record is still refused',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's contract sent for signature while the table is called `contracts`
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })
      const requestId = (await sent.json()).output.requestId as string
      const adaLink = await signingLinkFor(mailpit, 'ada')

      // WHEN: HR renames the table `agreements`, under the id 1 it wrote, in the
      // table and in the flow, and the app starts again on the same database
      const base = signingApp()
      const restarted = await startServerWithSchema({
        ...base,
        tables: (base.tables ?? []).map((table) =>
          table.id === 1 ? { ...table, name: 'agreements' } : table
        ),
        signatures: (base.signatures ?? []).map((flow) => ({ ...flow, table: 'agreements' })),
      })
      signingLinksServedBy(restarted.url)

      // AND: Ada signs through the link she was sent before the rename
      const signed = await signThroughLink(browser, adaLink, 'Ada Lovelace')

      // THEN: her signature is accepted and the request moves on
      expect(signed.status, JSON.stringify(signed.body)).toBe(200)
      expect(signed.body.status).toBe('in-progress')

      // AND: the status lands in the record, under the table's new name
      const row = await executeQuery('SELECT signing_status FROM agreements WHERE id = $1', [
        recordId,
      ])
      expect(row.rows[0]?.signing_status).toBe('in-progress')

      // AND: the request reads its record under the new name, and the operator still
      // lists it, under the table's new name
      const status = await request.get(`/api/signatures/requests/${requestId}`)
      expect(status.status()).toBe(200)
      expect(await status.json()).toMatchObject({ table: 'agreements', recordId })
      const list = await request.get('/api/admin/signatures')
      expect(list.status()).toBe(200)
      const listed = ((await list.json()) as { requests: ReadonlyArray<{ id: string }> }).requests
      expect(listed.find((row) => row.id === requestId)).toMatchObject({
        table: 'agreements',
        recordId,
      })

      // AND: a second send for the same contract still finds the open request and fails
      const second = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })
      expect(second.status()).toBe(500)
      const run = await (
        await request.get(`/api/automations/runs/${(await second.json()).id}`)
      ).json()
      expect(String(run.error)).toMatch(/already has an open signing request/)
    }
  )

  test(
    'APP-SIGNATURES-LIFECYCLE-030: should keep a request on the table it was sent for when that table, declared without an id, is replaced at the same place by another table without an id',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: the HR app with its contracts table declared WITHOUT an id, and
      // Ada's contract signed by Ada and then by Grace, so its request is
      // completed and its evidence kept for six years
      const base = signingApp()
      const withoutIds = (name: string) =>
        (base.tables ?? []).map(({ id: _written, ...table }) => ({ ...table, name }))
      const first = await startServerWithSchema({ ...base, tables: withoutIds('contracts') })
      await createAuthenticatedAdmin()
      const contractId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await sendContract(request, contractId)
      expect(sent.status()).toBe(200)
      const requestId = (await sent.json()).output.requestId as string
      await signThroughLink(browser, await signingLinkFor(mailpit, 'ada'), 'Ada Lovelace')
      const signed = await signThroughLink(
        browser,
        await signingLinkFor(mailpit, 'grace'),
        'Grace Hopper'
      )
      expect(signed.status).toBe(200)
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
          { timeout: 30_000 }
        )
        .toBe('completed')
      const before = await request.get(`/api/signatures/requests/${requestId}`)
      expect(await before.json()).toMatchObject({ table: 'contracts', recordId: contractId })

      // WHEN: in one config change HR removes `contracts` and declares, at the
      // same place and also without an id, a new `offer_letters` table that the
      // flow now signs; the operator applies the drop of the populated table
      // with the one-shot consent, and the app starts again on the same database
      const replaced: AppEncoded = {
        ...base,
        tables: withoutIds('offer_letters'),
        signatures: (base.signatures ?? []).map((flow) => ({ ...flow, table: 'offer_letters' })),
      }
      const configPath = await createTempConfigFile(JSON.stringify(replaced), 'json')
      try {
        const migrated = await captureCliCommand('migrate', [configPath, '--allow-destructive'], {
          env: {
            DATABASE_URL: first.databaseUrl ?? '',
            AUTH_SECRET: 'spec-auth-secret-spec-auth-secret-000000',
            BASE_URL: first.url,
          },
        })
        expect(migrated.exitCode, migrated.stderr).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
      await startServerWithSchema(replaced)

      // AND: HR enters the first offer letter, which takes the same record id
      // as the deleted contract
      const upload = await request.post('/api/buckets/contracts/files', {
        multipart: {
          file: {
            name: 'offer-ada.pdf',
            mimeType: 'application/pdf',
            buffer: await CONTRACT_PDF(),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const created = await request.post('/api/tables/offer_letters/records', {
        data: {
          fields: {
            title: 'Offer letter, senior engineer',
            employee_name: 'Ada Lovelace',
            employee_email: mailpit.email('ada'),
            manager_name: 'Grace Hopper',
            manager_email: mailpit.email('grace'),
            draft_pdf: (await upload.json()).key,
          },
        },
      })
      expect(created.status()).toBe(201)
      const offerId = String((await created.json()).id)
      expect(offerId).toBe(contractId)

      // THEN: the offer letter is sent for signature in its own request
      const offerSent = await sendContract(request, offerId)
      expect(offerSent.status(), JSON.stringify(await offerSent.json())).toBe(200)
      const offerRequestId = (await offerSent.json()).output.requestId as string
      expect(offerRequestId).not.toBe(requestId)

      // AND: the new request reads the offer letter, while the contract's
      // request never reads it: its page answers 404
      const offerStatus = await request.get(`/api/signatures/requests/${offerRequestId}`)
      expect(offerStatus.status()).toBe(200)
      expect(await offerStatus.json()).toMatchObject({ table: 'offer_letters', recordId: offerId })
      expect((await request.get(`/api/signatures/requests/${requestId}`)).status()).toBe(404)

      // AND: the operator's list shows the offer letter's request, and not the
      // contract's request dressed as one
      const list = await request.get('/api/admin/signatures')
      expect(list.status()).toBe(200)
      const listed = ((await list.json()) as { requests: ReadonlyArray<{ id: string }> }).requests
      expect(listed.find((row) => row.id === offerRequestId)).toMatchObject({
        table: 'offer_letters',
        recordId: offerId,
      })
      expect(listed.map((row) => row.id)).not.toContain(requestId)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-LIFECYCLE-REGRESSION: HR sends contracts, signers sign, decline or let them lapse, and the documents stay frozen',
    { tag: ['@regression', '@domain:signatures'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // Boot 1 of 9: the sequential HR app
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      // HR keeps the contracts open on a page while the request runs (-028)
      await page.goto('/')
      await openChangeStream(page, 'contracts')
      let requestId = ''
      let documentHash = ''

      await test.step('APP-SIGNATURES-LIFECYCLE-001: the send step starts a request', async () => {
        const run = await sendContract(request, recordId)
        requestId = (await run.json()).output.requestId as string
        expect((await contractRow(executeQuery, recordId))?.signing_status).toBe('sent')
        documentHash = (await (await request.get(`/api/signatures/requests/${requestId}`)).json())
          .documentHash as string
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-007: the status carries no contact data', async () => {
        const body = await (await request.get(`/api/signatures/requests/${requestId}`)).text()
        expect(body).not.toContain(mailpit.email('ada'))
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-003: a second send fails and keeps the request', async () => {
        expect((await sendContract(request, recordId)).status()).toBe(500)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-009: the document field refuses a client write while open', async () => {
        const upload = await request.post('/api/buckets/contracts/files', {
          multipart: {
            file: { name: 'v2.pdf', mimeType: 'application/pdf', buffer: await CONTRACT_PDF() },
          },
        })
        const swapped = await request.patch(`/api/tables/contracts/records/${recordId}`, {
          data: { fields: { draft_pdf: (await upload.json()).key } },
        })
        expect(swapped.status()).toBe(400)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-016: the field signing route refuses a flow signer field', async () => {
        const inline = await request.post(
          `/api/tables/contracts/records/${recordId}/signatures/employee_signature`,
          { multipart: { consent: 'true', method: 'typed', typedName: 'Ada Lovelace' } }
        )
        expect(inline.status()).toBe(404)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-018: a double post stores one signature', async () => {
        const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))
        const answers = await Promise.all([
          signInSession(ada.page, 'Ada Lovelace'),
          signInSession(ada.page, 'Ada Lovelace'),
        ])
        const bodies = await Promise.all(answers.map((answer) => answer.json()))
        await ada.context.close()
        expect(bodies[0].evidenceId).toBe(bodies[1].evidenceId)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-002: the employee signed, the manager is mailed', async () => {
        expect(await signingLinkFor(mailpit, 'grace')).toMatch(/^\/sign\//)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-028: the open page heard the record turn in-progress', async () => {
        await expect.poll(() => announcedStatuses(page, recordId)).toContain('in-progress')
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-016: her field holds the server-authored value on the frozen document', async () => {
        const stored = await storedSignatureOf(executeQuery, recordId, 'employee_signature')
        expect(stored).toMatchObject({ version: 2, documentHash, identity: { kind: 'anonymous' } })
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-004: withdrawing closes the manager link', async () => {
        const graceLink = await signingLinkFor(mailpit, 'grace')
        await request.post('/api/automations/withdraw-contract/webhook', {
          data: { recordId, reason: 'The position was filled internally.' },
        })
        expect((await request.get(graceLink, { maxRedirects: 0 })).status()).toBe(404)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-008: the frozen copy is one rewritten revision with the seal field', async () => {
        const frozen = await exportFileOf(request, requestId, 'frozen-document')
        expect(sha256Of(frozen)).toBe(documentHash)
        expect(pdfStructureOf(frozen)).toEqual({
          revisions: 1,
          objectStreams: 0,
          signatureFields: 1,
        })
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-010: a swapped document does not reach the signer', async () => {
        const seen = await mailIdsOf(mailpit)
        const swapId = await createContract(request, mailpit, await CONTRACT_PDF())
        const otherId = await createContract(
          request,
          mailpit,
          await makePdf([{ text: 'Employment contract: Junior engineer' }])
        )
        const swapRequest = (await (await sendContract(request, swapId)).json()).output
          .requestId as string
        const hash = (await (await request.get(`/api/signatures/requests/${swapRequest}`)).json())
          .documentHash as string
        const session = await openSigningSession(
          browser,
          await signingLinkFor(mailpit, 'ada', seen)
        )
        await executeQuery(
          'UPDATE contracts SET draft_pdf = (SELECT draft_pdf FROM contracts WHERE id = $2) WHERE id = $1',
          [swapId, otherId]
        )
        await signInSession(session.page, 'Ada Lovelace')
        await session.context.close()
        expect(
          (await storedSignatureOf(executeQuery, swapId, 'employee_signature'))?.documentHash
        ).toBe(hash)
        await withdraw(request, swapId)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-015: a fully signed request completes and its outputs refuse clients', async () => {
        const seen = await mailIdsOf(mailpit)
        const doneId = await createContract(request, mailpit, await CONTRACT_PDF())
        const doneRequest = (await (await sendContract(request, doneId)).json()).output
          .requestId as string
        await signThroughLink(browser, await signingLinkFor(mailpit, 'ada', seen), 'Ada Lovelace')
        await signThroughLink(browser, await signingLinkFor(mailpit, 'grace', seen), 'Grace Hopper')
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/signatures/requests/${doneRequest}`)).json()).status,
            { timeout: 30_000 }
          )
          .toBe('completed')
        const forged = await request.patch(`/api/tables/contracts/records/${doneId}`, {
          data: { fields: { signing_status: 'sent' } },
        })
        expect(forged.status()).toBe(400)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-014: a decline without a reason is accepted', async () => {
        const seen = await mailIdsOf(mailpit)
        const quietId = await createContract(request, mailpit, await CONTRACT_PDF())
        await sendContract(request, quietId)
        const declined = await declineThroughLink(
          browser,
          await signingLinkFor(mailpit, 'ada', seen)
        )
        expect(declined.status).toBe(200)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-005: a request past its expiry ends expired', async () => {
        const lapsedId = await createContract(request, mailpit, await CONTRACT_PDF())
        const lapsed = (await (await sendContract(request, lapsedId)).json()).output
          .requestId as string
        await executeQuery(
          "UPDATE system.signature_requests SET expires_at = NOW() - INTERVAL '2 hours' WHERE id = $1",
          [lapsed]
        )
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/signatures/requests/${lapsed}`)).json()).status,
            { timeout: 90_000, intervals: [2000] }
          )
          .toBe('expired')
      })

      // Boot 2 of 9: the same app in parallel order
      await test.step('APP-SIGNATURES-LIFECYCLE-013: a signer who declines ends the request declined', async () => {
        await startServerWithSchema(signingApp({ order: 'parallel' }), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const seen = await mailIdsOf(mailpit)
        const parallelId = await createContract(request, mailpit, await CONTRACT_PDF())
        const parallel = (await (await sendContract(request, parallelId)).json()).output
          .requestId as string
        const adaLink = await signingLinkFor(mailpit, 'ada', seen)
        await declineThroughLink(
          browser,
          await signingLinkFor(mailpit, 'grace', seen),
          'Not agreed.'
        )
        expect(
          (await (await request.get(`/api/signatures/requests/${parallel}`)).json()).status
        ).toBe('declined')
        expect((await request.get(adaLink, { maxRedirects: 0 })).status()).toBe(404)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-017: two signers at the same instant complete the request once', async () => {
        const seen = await mailIdsOf(mailpit)
        const bothId = await createContract(request, mailpit, await CONTRACT_PDF())
        const both = (await (await sendContract(request, bothId)).json()).output.requestId as string
        const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada', seen))
        const grace = await openSigningSession(
          browser,
          await signingLinkFor(mailpit, 'grace', seen)
        )
        await Promise.all([
          signInSession(ada.page, 'Ada Lovelace'),
          signInSession(grace.page, 'Grace Hopper'),
        ])
        await ada.context.close()
        await grace.context.close()
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/signatures/requests/${both}`)).json()).status,
            { timeout: 30_000 }
          )
          .toBe('completed')
        const types = await eventTypesOf(request, both)
        expect(types.filter((type) => type === 'completed')).toHaveLength(1)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-025: a client-sent instant is ignored on sign and decline', async () => {
        const seen = await mailIdsOf(mailpit)
        const clockId = await createContract(request, mailpit, await CONTRACT_PDF())
        const clocked = (await (await sendContract(request, clockId)).json()).output
          .requestId as string
        const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada', seen))
        const grace = await openSigningSession(
          browser,
          await signingLinkFor(mailpit, 'grace', seen)
        )
        const before = Date.now()
        const forged = { signedAt: '2001-01-01T09:00:00.000Z', at: '2001-01-01T09:00:00.000Z' }
        await ada.page.request.post('/api/signatures/sign', {
          multipart: { consent: 'true', method: 'typed', typedName: 'Ada Lovelace', ...forged },
        })
        await grace.page.request.post('/api/signatures/decline', {
          data: { reason: 'Not agreed.', ...forged },
        })
        await ada.context.close()
        await grace.context.close()
        const stored = await storedSignatureOf(executeQuery, clockId, 'employee_signature')
        expect(Date.parse(String(stored?.signedAt))).toBeGreaterThanOrEqual(before - 1000)
        const events = (
          await (await request.get(`/api/signatures/requests/${clocked}/evidence`)).json()
        ).events as { type: string; at: string }[]
        for (const event of events.filter((e) => ['signed', 'declined'].includes(e.type))) {
          expect(Date.parse(event.at)).toBeGreaterThanOrEqual(before - 1000)
        }
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-026: a decline reason is only a commitment, gone after erasure', async () => {
        const seen = await mailIdsOf(mailpit)
        const sickId = await createContract(request, mailpit, await CONTRACT_PDF())
        const sick = (await (await sendContract(request, sickId)).json()).output.requestId as string
        const reason = 'I am on sick leave until March and cannot sign before then.'
        await declineThroughLink(browser, await signingLinkFor(mailpit, 'ada', seen), reason)
        const evidence = await (
          await request.get(`/api/signatures/requests/${sick}/evidence`)
        ).text()
        expect(evidence).not.toContain(reason)
        expect(
          await (await request.get(`/api/signatures/requests/${sick}/export`)).text()
        ).not.toContain(reason)
        const declinedEvent = (
          JSON.parse(evidence) as { events: { type: string; data: Record<string, unknown> }[] }
        ).events.find((event) => event.type === 'declined')
        expect(JSON.stringify(declinedEvent?.data)).toMatch(/[0-9a-f]{64}/)
        const erased = await request.post(`/api/signatures/requests/${sick}/erasures`, {
          data: { signer: 'employee' },
        })
        expect(erased.status()).toBe(200)
        expect(
          await (await request.get(`/api/signatures/requests/${sick}/export`)).text()
        ).not.toContain(reason)
      })

      // Boot 3 of 9: the HR app with the probe that answers the send step's code
      await test.step('APP-SIGNATURES-LIFECYCLE-011: a record with no document fails with document-missing', async () => {
        await startServerWithSchema(probeApp(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const created = await request.post('/api/tables/contracts/records', {
          data: { fields: { title: 'Senior engineer', employee_email: mailpit.email('ada') } },
        })
        expect(await sendVerdict(request, String((await created.json()).id))).toEqual({
          code: 'document-missing',
        })
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-006: an encrypted document is refused', async () => {
        const seenAtBoot3 = await mailIdsOf(mailpit)
        const lockedId = await createContract(
          request,
          mailpit,
          await makeEncryptedPdf(['Employment contract: Senior engineer'])
        )
        expect(await sendVerdict(request, lockedId)).toEqual({ code: 'document-encrypted' })
        expect(await mailsSince(mailpit, seenAtBoot3)).toBe(0)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-019: clean Chrome and pdf-lib files are accepted', async () => {
        for (const name of ['clean-chrome', 'clean-pdf-lib'] as const) {
          const cleanId = await createContract(request, mailpit, await corpusBytes(name))
          const verdict = await sendVerdict(request, cleanId)
          expect(verdict.code).toBeUndefined()
          await withdraw(request, cleanId)
          const frozen = await exportFileOf(request, verdict.requestId as string, 'frozen-document')
          expect(pdfStructureOf(frozen).revisions).toBe(1)
        }
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-020: signed files are refused, empty signature fields kept as boxes', async () => {
        const signedId = await createContract(request, mailpit, await corpusBytes('already-signed'))
        const fieldId = await createContract(request, mailpit, await corpusBytes('empty-sig-field'))
        expect(await sendVerdict(request, signedId)).toEqual({ code: 'document-signed' })
        const field = await sendVerdict(request, fieldId)
        expect(field.code).toBeUndefined()
        await withdraw(request, fieldId)
        const frozen = await exportFileOf(request, field.requestId as string, 'frozen-document')
        expect(pdfStructureOf(frozen).signatureFields).toBe(1)
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-021: scripts are refused, object streams included', async () => {
        for (const name of ['openaction-js', 'objstm-js'] as const) {
          const scriptedId = await createContract(request, mailpit, await corpusBytes(name))
          expect(await sendVerdict(request, scriptedId)).toEqual({
            code: 'document-active-content',
          })
        }
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-022: encrypted and truncated files are refused', async () => {
        const encryptedId = await createContract(request, mailpit, await corpusBytes('encrypted'))
        const truncatedId = await createContract(request, mailpit, await corpusBytes('truncated'))
        expect(await sendVerdict(request, encryptedId)).toEqual({ code: 'document-encrypted' })
        expect(await sendVerdict(request, truncatedId)).toEqual({ code: 'document-malformed' })
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-023: switchable layers are refused', async () => {
        const layeredId = await createContract(request, mailpit, await corpusBytes('shadow-attack'))
        expect(await sendVerdict(request, layeredId)).toEqual({ code: 'document-hidden-content' })
      })

      await test.step('APP-SIGNATURES-LIFECYCLE-024: page and size caps are enforced', async () => {
        const longId = await createContract(
          request,
          mailpit,
          await makePdf(
            Array.from({ length: MAX_DOCUMENT_PAGES + 1 }, (_, index) => ({
              text: `Clause ${index + 1}`,
            }))
          )
        )
        expect(await sendVerdict(request, longId)).toEqual({ code: 'document-too-many-pages' })
        const heavyId = await createContract(
          request,
          mailpit,
          Buffer.concat([await CONTRACT_PDF(), Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 0x20)])
        )
        expect(await sendVerdict(request, heavyId)).toEqual({ code: 'document-too-large' })
      })

      // Boot 4 of 9: the HR app in French, its statement a translation key
      await test.step('APP-SIGNATURES-LIFECYCLE-012: the statement is frozen in the app language at send', async () => {
        const base = signingApp()
        await startServerWithSchema(
          {
            ...base,
            languages: {
              default: 'fr',
              supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
              translations: {
                fr: { 'contract.statement': 'J’ai lu et j’accepte le contrat « $record.title ».' },
              },
            },
            signatures: (base.signatures ?? []).map((flow) => ({
              ...flow,
              statement: '$t:contract.statement',
            })),
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const seen = await mailIdsOf(mailpit)
        const frenchId = await createContract(request, mailpit, await CONTRACT_PDF())
        await sendContract(request, frenchId)
        await request.patch(`/api/tables/contracts/records/${frenchId}`, {
          data: { fields: { title: 'Junior engineer, fixed-term contract' } },
        })
        await signThroughLink(browser, await signingLinkFor(mailpit, 'ada', seen), 'Ada Lovelace')
        expect(
          (await storedSignatureOf(executeQuery, frenchId, 'employee_signature'))?.statement
        ).toBe('J’ai lu et j’accepte le contrat « Senior engineer, permanent contract ».')
      })

      // Boot 5 of 9: the HR app declaring the display name its people know it by
      await test.step('APP-SIGNATURES-LIFECYCLE-027: the invitation is headed with the display name', async () => {
        await startServerWithSchema(
          { ...signingApp(), name: 'meridian-people', displayName: 'Meridian People' },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const seen = await mailIdsOf(mailpit)
        const namedId = await createContract(request, mailpit, await CONTRACT_PDF())
        expect((await sendContract(request, namedId)).status()).toBe(200)
        const invitation = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === mailpit.email('ada') && !seen.includes(e.ID)
        )
        expect(invitation.Subject).toBe('Meridian People: a document is waiting for your signature')
      })

      // Boots 6 and 7 of 9: the HR app, then the same database after HR renames the table
      await test.step('APP-SIGNATURES-LIFECYCLE-029: a request sent before its table is renamed is signed afterwards, still listed, and a second send is still refused', async () => {
        await startServerWithSchema(signingApp(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const seen = await mailIdsOf(mailpit)
        const renamedId = await createContract(request, mailpit, await CONTRACT_PDF())
        const sent = await sendContract(request, renamedId)
        const renamedRequestId = (await sent.json()).output.requestId as string
        const adaLink = await signingLinkFor(mailpit, 'ada', seen)
        const base = signingApp()
        const restarted = await startServerWithSchema({
          ...base,
          tables: (base.tables ?? []).map((table) =>
            table.id === 1 ? { ...table, name: 'agreements' } : table
          ),
          signatures: (base.signatures ?? []).map((flow) => ({ ...flow, table: 'agreements' })),
        })
        signingLinksServedBy(restarted.url)
        const signed = await signThroughLink(browser, adaLink, 'Ada Lovelace')
        expect(signed.status, JSON.stringify(signed.body)).toBe(200)
        expect(signed.body.status).toBe('in-progress')
        const row = await executeQuery('SELECT signing_status FROM agreements WHERE id = $1', [
          renamedId,
        ])
        expect(row.rows[0]?.signing_status).toBe('in-progress')
        const status = await request.get(`/api/signatures/requests/${renamedRequestId}`)
        expect(await status.json()).toMatchObject({ table: 'agreements', recordId: renamedId })
        const listed = (
          (await (await request.get('/api/admin/signatures')).json()) as {
            requests: ReadonlyArray<{ id: string }>
          }
        ).requests
        expect(listed.find((one) => one.id === renamedRequestId)).toMatchObject({
          table: 'agreements',
          recordId: renamedId,
        })
        const second = await request.post('/api/automations/send-contract/webhook', {
          data: { recordId: renamedId },
        })
        expect(second.status()).toBe(500)
        const run = await (
          await request.get(`/api/automations/runs/${(await second.json()).id}`)
        ).json()
        expect(String(run.error)).toMatch(/already has an open signing request/)
      })

      // Boots 8 and 9 of 9: the HR app without table ids, then the same database
      // after its table is replaced at the same place by another without an id
      await test.step('APP-SIGNATURES-LIFECYCLE-030: a completed request stays on its table when that table, declared without an id, is replaced at the same place', async () => {
        const base = signingApp()
        const withoutIds = (name: string) =>
          (base.tables ?? []).map(({ id: _written, ...table }) => ({ ...table, name }))
        const first = await startServerWithSchema(
          { ...base, tables: withoutIds('contracts') },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const seen = await mailIdsOf(mailpit)
        const contractId = await createContract(request, mailpit, await CONTRACT_PDF())
        const sent = await sendContract(request, contractId)
        const contractRequestId = (await sent.json()).output.requestId as string
        await signThroughLink(browser, await signingLinkFor(mailpit, 'ada', seen), 'Ada Lovelace')
        await signThroughLink(browser, await signingLinkFor(mailpit, 'grace', seen), 'Grace Hopper')
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/signatures/requests/${contractRequestId}`)).json())
                .status,
            { timeout: 30_000 }
          )
          .toBe('completed')
        const replaced: AppEncoded = {
          ...base,
          tables: withoutIds('offer_letters'),
          signatures: (base.signatures ?? []).map((flow) => ({ ...flow, table: 'offer_letters' })),
        }
        const configPath = await createTempConfigFile(JSON.stringify(replaced), 'json')
        try {
          const migrated = await captureCliCommand('migrate', [configPath, '--allow-destructive'], {
            env: {
              DATABASE_URL: first.databaseUrl ?? '',
              AUTH_SECRET: 'spec-auth-secret-spec-auth-secret-000000',
              BASE_URL: first.url,
            },
          })
          expect(migrated.exitCode, migrated.stderr).toBe(0)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
        await startServerWithSchema(replaced)
        const upload = await request.post('/api/buckets/contracts/files', {
          multipart: {
            file: {
              name: 'offer-ada.pdf',
              mimeType: 'application/pdf',
              buffer: await CONTRACT_PDF(),
            },
          },
        })
        const created = await request.post('/api/tables/offer_letters/records', {
          data: {
            fields: {
              title: 'Offer letter, senior engineer',
              employee_name: 'Ada Lovelace',
              employee_email: mailpit.email('ada'),
              manager_name: 'Grace Hopper',
              manager_email: mailpit.email('grace'),
              draft_pdf: (await upload.json()).key,
            },
          },
        })
        const offerId = String((await created.json()).id)
        expect(offerId).toBe(contractId)
        const offerSent = await sendContract(request, offerId)
        expect(offerSent.status()).toBe(200)
        const offerRequestId = (await offerSent.json()).output.requestId as string
        expect(offerRequestId).not.toBe(contractRequestId)
        const offerStatus = await request.get(`/api/signatures/requests/${offerRequestId}`)
        expect(await offerStatus.json()).toMatchObject({
          table: 'offer_letters',
          recordId: offerId,
        })
        expect((await request.get(`/api/signatures/requests/${contractRequestId}`)).status()).toBe(
          404
        )
        const listed = (
          (await (await request.get('/api/admin/signatures')).json()) as {
            requests: ReadonlyArray<{ id: string }>
          }
        ).requests
        expect(listed.find((one) => one.id === offerRequestId)).toMatchObject({
          table: 'offer_letters',
          recordId: offerId,
        })
        expect(listed.map((one) => one.id)).not.toContain(contractRequestId)
      })
    }
  )
})
