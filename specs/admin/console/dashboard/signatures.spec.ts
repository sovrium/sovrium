/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  bootAndSignInConsole,
  CONSOLE_VIEWER,
  consolePath,
  DEFAULT_CONSOLE_ADMIN,
  signInConsoleAdmin,
  signInConsoleViewer,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { makePdf } from '@/specs/fixtures/pdf-tools'
import {
  CONTRACT_PDF,
  createContract,
  sendContract,
  signingApp,
} from '@/specs/signatures/_signing-app'
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the console's signatures page
 *
 * Source: docs/user-stories/as-business-admin/admin/console/dashboard/signatures.md
 * User Story: US-ADMIN-CONSOLE-DASHBOARD-SIGNATURES
 * Spec ID prefix: ADMIN-DASHBOARD-SIGNATURES-NNN
 *
 * The console reads signing requests and never edits them; its record
 * browser never offers the evidence tables.
 */

test.use({ serverMode: 'inprocess' })

/**
 * The HR app with its contracts restricted to administrators, beside an offer
 * letters table every signed-in account may read, signed through a flow of its
 * own (`offer_letter`, one signer: the candidate) and sent by `send-offer`.
 */
const hrOnlyContractsApp = (): AppEncoded => {
  const app = signingApp()
  const [contracts] = app.tables ?? []
  return {
    ...app,
    buckets: [...(app.buckets ?? []), { name: 'offers' }],
    tables: [
      {
        ...(contracts as NonNullable<AppEncoded['tables']>[number]),
        permissions: { read: ['admin'] },
      },
      {
        id: 2,
        name: 'offer_letters',
        permissions: { read: 'authenticated' },
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'candidate_name', type: 'single-line-text' },
          { id: 3, name: 'candidate_email', type: 'email' },
          { id: 4, name: 'draft_pdf', type: 'single-attachment', bucket: 'offers' },
          { id: 5, name: 'candidate_signature', type: 'signature', bucket: 'offers' },
          { id: 6, name: 'signed_pdf', type: 'single-attachment', bucket: 'offers' },
          { id: 7, name: 'proof_pdf', type: 'single-attachment', bucket: 'offers' },
          { id: 8, name: 'signing_status', type: 'single-line-text' },
        ],
      },
    ],
    signatures: [
      ...(app.signatures ?? []),
      {
        name: 'offer_letter',
        table: 'offer_letters',
        document: { field: 'draft_pdf' },
        statement: 'I accept the offer "$record.title".',
        order: 'sequential',
        expires: '30d',
        surface: { page: 'contract_signing', fields: ['title'] },
        signers: [
          {
            name: 'candidate',
            email: '$record.candidate_email',
            displayName: '$record.candidate_name',
            field: 'candidate_signature',
          },
        ],
        output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf', status: 'signing_status' },
        evidence: { keep: '6y', basis: 'legal-obligation' },
      },
    ],
    automations: [
      ...(app.automations ?? []),
      {
        name: 'send-offer',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'send',
            type: 'signature',
            operator: 'send',
            props: { flow: 'offer_letter', recordId: '{{trigger.data.recordId}}' },
          },
          {
            name: 'answer',
            type: 'webhook',
            operator: 'response',
            props: { status: 200, body: { output: { requestId: '{{steps.send.requestId}}' } } },
          },
        ],
      },
    ],
  }
}

/** A candidate an offer letter is written for. */
interface Candidate {
  readonly title: string
  readonly name: string
  readonly mailbox: string
  readonly extra?: Readonly<Record<string, string>>
}

const KATHERINE: Candidate = {
  title: 'Flight research analyst',
  name: 'Katherine Johnson',
  mailbox: 'katherine',
}

const DOROTHY: Candidate = {
  title: 'Computing section supervisor',
  name: 'Dorothy Vaughan',
  mailbox: 'dorothy',
}

/** Upload an offer letter PDF and create the offer for a candidate (Katherine Johnson by default); the record id. */
const createOfferLetter = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  candidate: Candidate = KATHERINE
): Promise<string> => {
  const pdf = await makePdf([{ text: `Offer letter: ${candidate.title}` }])
  const upload = await request.post('/api/buckets/offers/files', {
    multipart: {
      file: { name: `offer-${candidate.mailbox}.pdf`, mimeType: 'application/pdf', buffer: pdf },
    },
  })
  expect(upload.status()).toBe(201)
  const created = await request.post('/api/tables/offer_letters/records', {
    data: {
      fields: {
        title: candidate.title,
        candidate_name: candidate.name,
        candidate_email: mailpit.email(candidate.mailbox),
        draft_pdf: (await upload.json()).key,
        ...candidate.extra,
      },
    },
  })
  expect(created.status()).toBe(201)
  return String((await created.json()).id)
}

/** Every declared field of the offer letters, by name. */
const OFFER_FIELDS = [
  'title',
  'candidate_name',
  'candidate_email',
  'draft_pdf',
  'candidate_signature',
  'signed_pdf',
  'proof_pdf',
  'signing_status',
] as const

type DeclaredTable = NonNullable<AppEncoded['tables']>[number]

/**
 * The HR app whose offer letters every signed-in account may open, but whose
 * every field only an admin and an offer reviewer may read; letters are
 * granted one by one to reviewers. A console reader whose own role reads no
 * field of them reads only the letters a grant opens to her.
 */
const fieldClosedOffersApp = (): AppEncoded => {
  const app = hrOnlyContractsApp()
  const [contracts, offers] = (app.tables ?? []) as readonly DeclaredTable[]
  return {
    ...app,
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'offer-reviewer', level: 20 }],
      scopeTables: ['offer_letters'],
    },
    tables: [
      contracts as DeclaredTable,
      {
        ...(offers as DeclaredTable),
        permissions: {
          read: 'authenticated',
          fields: OFFER_FIELDS.map((field) => ({ field, read: ['admin', 'offer-reviewer'] })),
        },
      },
    ],
  }
}

/**
 * The HR app whose offer letters only an admin and an offer reviewer may open
 * and read, through a rule admitting the Research letters, each granted one by
 * one to reviewers. A console reader whose own role may not open them opens
 * the letters a grant names under the reviewer role, as her records list does.
 */
const reviewerOnlyOffersApp = (): AppEncoded => {
  const app = fieldClosedOffersApp()
  const [contracts, offers] = (app.tables ?? []) as readonly DeclaredTable[]
  const offerTable = offers as DeclaredTable
  return {
    ...app,
    tables: [
      contracts as DeclaredTable,
      {
        ...offerTable,
        fields: [...offerTable.fields, { id: 9, name: 'department', type: 'single-line-text' }],
        permissions: {
          read: ['admin', 'offer-reviewer'],
          fields: [...OFFER_FIELDS, 'department'].map((field) => ({
            field,
            read: ['admin', 'offer-reviewer'],
          })),
        },
        rowLevelPermissions: {
          read: { when: { field: 'department', operator: 'eq', value: 'Research' } },
        },
      },
    ],
  }
}

/**
 * Grant a console operator (the read-only one by default) the offer letter
 * `recordId` as an offer reviewer.
 */
const grantOfferToViewer = async (
  executeQuery: (sql: string) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>,
  recordId: string,
  email: string = CONSOLE_VIEWER.email
): Promise<void> => {
  const [viewer] = (await executeQuery(`SELECT id FROM auth."user" WHERE email = '${email}'`)).rows
  await executeQuery(
    `INSERT INTO system.user_access (user_id, table_slug, record_ids, role)
       VALUES ('${String(viewer?.id)}', 'offer_letters', ARRAY['${recordId}'], 'offer-reviewer')`
  )
}

/** A console operator who may make the console's operational changes, but is not an administrator. */
const CONSOLE_EDITOR = {
  email: 'console-editor@example.com',
  password: 'EditorPass123!',
  name: 'Console Editor',
} as const

/**
 * Sign up the console editor, give the account the console's editing tier
 * (`admin-editor`), and sign in as it. The tier is written in SQL, as no route
 * grants one.
 */
const signInConsoleEditor = async (fixtures: {
  readonly signUp: (data: { email: string; password: string; name: string }) => Promise<unknown>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
  readonly executeQuery: (sql: string) => Promise<unknown>
}): Promise<void> => {
  await fixtures.signUp(CONSOLE_EDITOR)
  await fixtures.executeQuery(
    `UPDATE auth."user" SET role = 'admin-editor' WHERE email = '${CONSOLE_EDITOR.email}'`
  )
  await fixtures.signIn({ email: CONSOLE_EDITOR.email, password: CONSOLE_EDITOR.password })
}

/** Mary Jackson, the third candidate of the offers an editor may erase on. */
const MARY: Candidate = {
  title: 'Aerospace engineer',
  name: 'Mary Jackson',
  mailbox: 'mary',
}

/** Ask to erase the candidate who signs `requestId`. */
const eraseCandidate = (request: APIRequestContext, requestId: string) =>
  request.post(`/api/signatures/requests/${requestId}/erasures`, {
    data: { signer: 'candidate' },
  })

/**
 * What an erasure of `requestId` leaves a trace of: the `erased` events of its
 * evidence chain, and the contact rows its candidate still has.
 */
const erasureTraceOf = async (
  executeQuery: (sql: string) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>,
  requestId: string
): Promise<{ readonly erasedEvents: number; readonly contactRows: number }> => {
  const count = async (sql: string) => Number((await executeQuery(sql)).rows[0]?.n)
  return {
    erasedEvents: await count(
      `SELECT count(*)::int AS n FROM system.signature_evidence WHERE request_id = '${requestId}' AND event_type = 'erased'`
    ),
    contactRows: await count(
      `SELECT count(*)::int AS n FROM system.signature_subjects WHERE signer_id IN (SELECT id FROM system.signature_signers WHERE request_id = '${requestId}')`
    ),
  }
}

/** Send the offer letter `recordId` for signature; the request id. */
const sendOffer = async (request: APIRequestContext, recordId: string): Promise<string> => {
  const sent = await request.post('/api/automations/send-offer/webhook', { data: { recordId } })
  expect(sent.status()).toBe(200)
  return String((await sent.json()).output.requestId)
}

/**
 * The read-only operator's records list of the offer letters, her signatures
 * list, and each request's detail, held against each other: the list carries,
 * and the detail opens, exactly the requests whose record her records list
 * returns.
 */
const expectSignaturesMatchRecords = async (
  request: APIRequestContext,
  sent: readonly { readonly recordId: string; readonly requestId: string; readonly name: string }[],
  expected: { readonly listedRecordIds: readonly string[] }
): Promise<void> => {
  // AND (control): her records list returns exactly the letters expected
  const records = await request.get('/api/tables/offer_letters/records')
  const listedIds =
    records.status() === 200
      ? ((await records.json()).records as readonly { readonly id: unknown }[]).map((r) =>
          String(r.id)
        )
      : []
  expect([...listedIds].sort()).toEqual([...expected.listedRecordIds].sort())

  // WHEN: she lists the signing requests
  const list = await request.get('/api/admin/signatures')
  expect(list.status()).toBe(200)
  const body = await list.text()

  for (const offer of sent) {
    const opened = await request.get(`/api/signatures/requests/${offer.requestId}`)
    if (listedIds.includes(offer.recordId)) {
      // THEN: a request on a letter her list returns is listed, and its detail opens
      expect(body).toContain(offer.requestId)
      expect(opened.status()).toBe(200)
    } else {
      // THEN: a request on a letter her list does not return is not listed, nor its
      // candidate's name, and its detail is not found
      expect(body).not.toContain(offer.requestId)
      expect(body).not.toContain(offer.name)
      expect(opened.status()).toBe(404)
    }
  }
}

/**
 * Offers for Katherine Johnson and Dorothy Vaughan, each with `extra`, both sent
 * for signature; each with its record and request ids.
 */
const sendKatherineAndDorothyOffers = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  extra?: Readonly<Record<string, string>>
) => {
  const katherineId = await createOfferLetter(request, mailpit, { ...KATHERINE, extra })
  const dorothyId = await createOfferLetter(request, mailpit, { ...DOROTHY, extra })
  return {
    katherineId,
    sent: [
      { recordId: katherineId, requestId: await sendOffer(request, katherineId), ...KATHERINE },
      { recordId: dorothyId, requestId: await sendOffer(request, dorothyId), ...DOROTHY },
    ],
  }
}

/** The read the list of requests sends, and nothing under it. */
const SIGNATURES_READ = /\/api\/admin\/signatures(\?|$)/

/**
 * `-010`: the list whose read fails, first while the server draws the page, then
 * when the reader sorts it. The first failure is a real one: the table the read
 * needs is away, so the server's own read fails and so does the browser's.
 */
const expectFailedReadsTold = async (
  page: Page,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> => {
  const content = page.locator('#admin-surface-content')
  const notice = content.getByRole('alert')
  const row = page.getByRole('row', { name: /employment_contract/ })

  await executeQuery('ALTER TABLE system.signature_requests RENAME TO signature_requests_away')
  const opened = await page.goto(consolePath('signatures'))
  expect(opened?.status()).toBe(200)
  await expect(notice).toContainText('Signing requests couldn’t load.')
  await expect(row).toHaveCount(0)
  await expect(content.getByText(/^No (signing )?request/)).toHaveCount(0)
  await expect(content.locator('[data-slot="data-table-pagination"]')).toHaveCount(0)

  await executeQuery('ALTER TABLE system.signature_requests_away RENAME TO signature_requests')
  await content.getByRole('button', { name: 'Retry' }).click()
  await expect(row).toBeVisible()
  await expect(notice).toHaveCount(0)

  // A later read: the list came with the page, and its sort is refused.
  await page.goto(consolePath('signatures'))
  await expect(row).toBeVisible()
  await page.route(SIGNATURES_READ, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"success":false,"message":"Internal server error","code":"INTERNAL_ERROR"}',
    })
  )
  const flow = page.getByRole('columnheader', { name: 'Flow' })
  await flow.click()
  await expect(notice).toContainText('Couldn’t sort by Flow.')
  await expect(flow).toHaveAttribute('aria-sort', 'none')
  await expect(row).toBeVisible()
  await page.unroute(SIGNATURES_READ)
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-SIGNATURES: Read signing requests and their evidence, never edit them', () => {
  test(
    'ADMIN-DASHBOARD-SIGNATURES-001: the signatures page lists each request with its flow, status and signers, and offers no edit or delete',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: the HR app with Ada's contract sent for signature
      await bootAndSignInConsole({ startServerWithSchema, signIn }, signingApp())
      const recordId = await createContract(page.request, mailpit, await CONTRACT_PDF())
      await page.request.post('/api/automations/send-contract/webhook', { data: { recordId } })

      // WHEN: the operator opens the signatures page
      await page.goto(consolePath('signatures'))

      // THEN: the request is listed with its flow, status and each signer's status
      const row = page.getByRole('row', { name: /employment_contract/ })
      await expect(row).toContainText('sent')
      await expect(row).toContainText('Ada Lovelace')
      await expect(row).toContainText('Grace Hopper')

      // THEN: nothing on the page edits or deletes a request
      await expect(page.getByRole('button', { name: /edit|delete|remove/i })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-SIGNATURES-002: the evidence tables are absent from the record browser, and opening one by address is not found',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the HR app, whose contracts table the console browses
      await bootAndSignInConsole({ startServerWithSchema, signIn }, signingApp())

      // WHEN: the operator opens the record browser
      await page.goto(consolePath('records', 'contracts'))

      // THEN: contracts is offered, and no signature evidence table is
      await expect(page.getByRole('link', { name: /contracts/i }).first()).toBeVisible()
      await expect(
        page.getByRole('link', {
          name: /signature_(requests|signers|challenges|evidence|subjects)/,
        })
      ).toHaveCount(0)

      // WHEN: the operator types the address of an evidence table
      const response = await page.goto(consolePath('records', 'signature_evidence'))

      // THEN: it is not found
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-SIGNATURES-003: no console read and no admin tool reaches a code digest, a link token digest or a salt',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mailpit }) => {
      // GIVEN: the HR app with Ada's contract sent, so a signer, her subject row and her link exist
      await bootAndSignInConsole({ startServerWithSchema, signIn }, signingApp())
      const recordId = await createContract(page.request, mailpit, await CONTRACT_PDF())
      await page.request.post('/api/automations/send-contract/webhook', { data: { recordId } })

      // GIVEN: every long value the evidence tables hold besides row ids: digests, HMACs, salts
      const secrets = new Set<string>()
      for (const table of ['signature_signers', 'signature_challenges', 'signature_subjects']) {
        for (const row of (await executeQuery(`SELECT * FROM system.${table}`)).rows) {
          // Row ids name what the console may list; every other long value is a secret
          for (const [column, value] of Object.entries(row)) {
            if (column === 'id' || column.endsWith('_id')) continue
            const text = typeof value === 'string' ? value : JSON.stringify(value ?? '')
            for (const token of text.match(/[A-Za-z0-9_-]{32,}/g) ?? []) secrets.add(token)
          }
        }
      }
      expect(secrets.size).toBeGreaterThan(0)

      // WHEN: the operator reads what the console and its admin tools read: the tables
      // overview, a search for Ada's address, and the signatures page
      const reads = [
        await page.request.get('/api/admin/tables/overview'),
        await page.request.get(`/api/admin/search?q=${encodeURIComponent(mailpit.email('ada'))}`),
      ]
      await page.goto(consolePath('signatures'))
      const bodies = [
        ...(await Promise.all(reads.map((read) => read.text()))),
        await page.content(),
      ]

      // THEN: each answered, none names an evidence table, and none holds a secret value
      for (const read of reads) expect(read.status()).toBe(200)
      for (const body of bodies) {
        expect(body).not.toMatch(/signature_(signers|challenges|subjects|evidence)/)
        for (const secret of secrets) expect(body).not.toContain(secret)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-SIGNATURES-004: a request opened from the list shows its signers, its evidence log from sent onward and the evidence download, offers nothing that changes it, and the list answers 404 to a non-admin',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, mailpit, createAuthenticatedMember }) => {
      // GIVEN: the HR app with Ada's contract sent for signature
      await bootAndSignInConsole({ startServerWithSchema, signIn }, signingApp())
      const recordId = await createContract(page.request, mailpit, await CONTRACT_PDF())
      const sent = await sendContract(page.request, recordId)
      const requestId = String((await sent.json()).output.requestId)

      // WHEN: the operator opens the request from the signatures page
      await page.goto(consolePath('signatures'))
      await page.getByRole('row', { name: /employment_contract/ }).click()

      // THEN: the detail page of that request opens
      await expect(page).toHaveURL(new RegExp(`${consolePath('signatures', requestId)}$`))

      // THEN: both signers are listed, Ada first
      const signers = page.locator('#admin-signature-signers-grid').getByRole('row')
      await expect(signers.filter({ hasText: 'Ada Lovelace' })).toHaveCount(1)
      await expect(signers.filter({ hasText: 'Grace Hopper' })).toHaveCount(1)

      // THEN: the evidence log is in chain order, opening with the sending of the request
      const events = page.locator('#admin-signature-events-grid').getByRole('row')
      await expect(events.nth(1)).toContainText('1')
      await expect(events.nth(1)).toContainText('Request sent')

      // THEN: the evidence downloads from the export route, and that route answers the operator
      const download = page.getByTestId('signature-export')
      await expect(download).toHaveAttribute('href', `/api/signatures/requests/${requestId}/export`)
      await expect(download).toHaveAttribute('download', /.+/)
      expect(
        (await page.request.get(`/api/signatures/requests/${requestId}/export`)).status()
      ).toBe(200)

      // THEN: nothing on the page edits, withdraws, erases or deletes the request
      await expect(
        page
          .locator('#admin-surface-content')
          .getByRole('button', { name: /edit|cancel|withdraw|erase|delete|remove/i })
      ).toHaveCount(0)

      // CONTROL: the operator's own read of the list answers, and carries the request
      const asOperator = await page.request.get('/api/admin/signatures')
      expect(asOperator.status()).toBe(200)
      expect(JSON.stringify(await asOperator.json())).toContain(requestId)

      // WHEN: a member of the app asks for the same list
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Plain Member',
      })
      const asMember = await page.request.get('/api/admin/signatures')

      // THEN: not found, never forbidden, and nothing of the request in the answer
      expect(asMember.status()).toBe(404)
      expect(await asMember.text()).not.toContain(requestId)
    }
  )

  test(
    'ADMIN-DASHBOARD-SIGNATURES-005: the list shows a console reader only the requests whose table her role may read, the same ones their detail opens for her, and a request whose record is gone leaves the list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery, mailpit }) => {
      // GIVEN: the HR app, whose contracts table only an admin may read, beside an offer
      // letters table every signed-in account may read, each with its own signing flow
      await bootAndSignInConsole({ startServerWithSchema, signIn }, hrOnlyContractsApp())
      const contractId = await createContract(page.request, mailpit, await CONTRACT_PDF())
      const contract = await sendContract(page.request, contractId)
      const contractRequestId = String((await contract.json()).output.requestId)
      const offerId = await createOfferLetter(page.request, mailpit)
      const offer = await page.request.post('/api/automations/send-offer/webhook', {
        data: { recordId: offerId },
      })
      const offerRequestId = String((await offer.json()).output.requestId)

      // CONTROL: the administrator's list carries both requests
      const asAdmin = JSON.stringify(await (await page.request.get('/api/admin/signatures')).json())
      expect(asAdmin).toContain(contractRequestId)
      expect(asAdmin).toContain(offerRequestId)

      // WHEN: a read-only console operator, whose role may not read contracts, lists the requests
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      const list = await page.request.get('/api/admin/signatures')

      // THEN: the list answers and carries the offer letter, which its detail opens for her
      expect(list.status()).toBe(200)
      const body = await list.text()
      expect(body).toContain(offerRequestId)
      expect((await page.request.get(`/api/signatures/requests/${offerRequestId}`)).status()).toBe(
        200
      )

      // THEN: the contract is not listed, nor its signers' names, as its detail is not found to her
      expect(body).not.toContain(contractRequestId)
      expect(body).not.toContain('Ada Lovelace')
      expect(body).not.toContain('Grace Hopper')
      expect(
        (await page.request.get(`/api/signatures/requests/${contractRequestId}`)).status()
      ).toBe(404)

      // THEN: the signatures page draws the offer letter and not the contract
      await page.goto(consolePath('signatures'))
      await expect(page.getByRole('row', { name: /offer_letter/ })).toBeVisible()
      await expect(page.getByRole('row', { name: /employment_contract/ })).toHaveCount(0)

      // WHEN: the administrator deletes the offer letter record
      await signInConsoleAdmin({ signIn })
      expect((await page.request.delete(`/api/tables/offer_letters/records/${offerId}`)).ok()).toBe(
        true
      )

      // THEN: its request, whose detail is now not found, leaves her list too
      expect((await page.request.get(`/api/signatures/requests/${offerRequestId}`)).status()).toBe(
        404
      )
      const afterDelete = await (await page.request.get('/api/admin/signatures')).text()
      expect(afterDelete).not.toContain(offerRequestId)
      expect(afterDelete).toContain(contractRequestId)
    }
  )

  test(
    'ADMIN-DASHBOARD-SIGNATURES-006: a console reader whose own role reads no field of a table is listed, and opens, the requests on the records a grant opens to her and none other, as her records list returns them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery, mailpit }) => {
      // GIVEN: the HR app whose offer letters show their fields only to an admin
      // and to the offer reviewers a grant names; offers for Katherine Johnson and
      // Dorothy Vaughan, both sent for signature
      await bootAndSignInConsole({ startServerWithSchema, signIn }, fieldClosedOffersApp())
      const katherineId = await createOfferLetter(page.request, mailpit, KATHERINE)
      const dorothyId = await createOfferLetter(page.request, mailpit, DOROTHY)
      const sent = [
        {
          recordId: katherineId,
          requestId: await sendOffer(page.request, katherineId),
          ...KATHERINE,
        },
        { recordId: dorothyId, requestId: await sendOffer(page.request, dorothyId), ...DOROTHY },
      ]

      // CONTROL: the administrator's list carries both requests
      const asAdmin = await (await page.request.get('/api/admin/signatures')).text()
      for (const offer of sent) expect(asAdmin).toContain(offer.requestId)

      // GIVEN: the read-only console operator, granted Katherine's offer alone as a reviewer
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await grantOfferToViewer(executeQuery, katherineId)

      // WHEN: she lists the signing requests and opens each
      // THEN: Katherine's request is listed and opens, Dorothy's is neither,
      // exactly as her records list returns Katherine's offer alone
      await expectSignaturesMatchRecords(page.request, sent, { listedRecordIds: [katherineId] })
    }
  )

  test(
    'ADMIN-DASHBOARD-SIGNATURES-007: a console reader whose own role may not open a table, but a grant gives her a role that may, is listed, and opens, the requests on the records that grant opens to her, as her records list returns them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery, mailpit }) => {
      // GIVEN: the HR app whose Research offer letters only an admin and an offer
      // reviewer may open; Research offers for Katherine Johnson and Dorothy
      // Vaughan, both sent for signature
      await bootAndSignInConsole({ startServerWithSchema, signIn }, reviewerOnlyOffersApp())
      const research = { department: 'Research' }
      const katherineId = await createOfferLetter(page.request, mailpit, {
        ...KATHERINE,
        extra: research,
      })
      const dorothyId = await createOfferLetter(page.request, mailpit, {
        ...DOROTHY,
        extra: research,
      })
      const sent = [
        {
          recordId: katherineId,
          requestId: await sendOffer(page.request, katherineId),
          ...KATHERINE,
        },
        { recordId: dorothyId, requestId: await sendOffer(page.request, dorothyId), ...DOROTHY },
      ]

      // GIVEN: the read-only console operator, granted Katherine's offer alone as a reviewer
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await grantOfferToViewer(executeQuery, katherineId)

      // WHEN: she lists the signing requests and opens each
      // THEN: Katherine's request is listed and opens, Dorothy's is neither,
      // exactly as her records list returns Katherine's offer alone
      await expectSignaturesMatchRecords(page.request, sent, { listedRecordIds: [katherineId] })
    }
  )

  test(
    'ADMIN-DASHBOARD-SIGNATURES-008: a request’s evidence and its evidence download answer a console reader exactly when the request’s own page opens for her, and are not found otherwise',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery, mailpit }) => {
      // GIVEN: the HR app whose offer letters show their fields only to an admin
      // and to the offer reviewers a grant names; offers for Katherine Johnson and
      // Dorothy Vaughan, both sent for signature
      await bootAndSignInConsole({ startServerWithSchema, signIn }, fieldClosedOffersApp())
      const { katherineId, sent } = await sendKatherineAndDorothyOffers(page.request, mailpit)
      const [katherine, dorothy] = sent as [(typeof sent)[number], (typeof sent)[number]]

      // CONTROL: the administrator reads the evidence and downloads it for both requests
      for (const offer of sent) {
        const base = `/api/signatures/requests/${offer.requestId}`
        expect((await page.request.get(`${base}/evidence`)).status()).toBe(200)
        expect((await page.request.get(`${base}/export`)).status()).toBe(200)
      }

      // GIVEN: the read-only console operator, granted Katherine's offer alone as a reviewer
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await grantOfferToViewer(executeQuery, katherineId)

      // WHEN: she asks for the evidence and the evidence download of Katherine's request,
      // whose page opens for her
      const katherineBase = `/api/signatures/requests/${katherine.requestId}`
      expect((await page.request.get(katherineBase)).status()).toBe(200)
      const katherineEvidence = await page.request.get(`${katherineBase}/evidence`)
      const katherineExport = await page.request.get(`${katherineBase}/export`)

      // THEN: both answer her
      expect(katherineEvidence.status()).toBe(200)
      expect(katherineExport.status()).toBe(200)

      // WHEN: she asks for the same of Dorothy's request, whose page is not found to her
      const dorothyBase = `/api/signatures/requests/${dorothy.requestId}`
      expect((await page.request.get(dorothyBase)).status()).toBe(404)
      const dorothyEvidence = await page.request.get(`${dorothyBase}/evidence`)
      const dorothyExport = await page.request.get(`${dorothyBase}/export`)

      // THEN: both are not found, as a request that does not exist is, and
      // neither names Dorothy
      expect(dorothyEvidence.status()).toBe(404)
      expect(dorothyExport.status()).toBe(404)
      expect(await dorothyEvidence.text()).not.toContain(DOROTHY.name)
      expect(await dorothyExport.text()).not.toContain(DOROTHY.name)
      const unknown = '00000000-0000-4000-8000-000000000008'
      expect(
        (await page.request.get(`/api/signatures/requests/${unknown}/evidence`)).status()
      ).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-SIGNATURES-009: an editor who is not an administrator erases a signer only on a request whose page she may open, is answered as for a request that does not exist on any other, a deleted record’s included, and erases nothing there, while an administrator erases on every request',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery, mailpit }) => {
      // GIVEN: the HR app whose offer letters show their fields only to an admin
      // and to the offer reviewers a grant names; offers for Katherine Johnson,
      // Dorothy Vaughan and Mary Jackson, each sent for signature
      await bootAndSignInConsole({ startServerWithSchema, signIn }, fieldClosedOffersApp())
      const offers = []
      for (const candidate of [KATHERINE, DOROTHY, MARY]) {
        const recordId = await createOfferLetter(page.request, mailpit, candidate)
        offers.push({ recordId, requestId: await sendOffer(page.request, recordId) })
      }
      const [katherine, dorothy, mary] = offers as [
        (typeof offers)[number],
        (typeof offers)[number],
        (typeof offers)[number],
      ]

      // GIVEN: a console editor, who is not an administrator, granted the offers
      // of Katherine and Mary as a reviewer, and not Dorothy's
      await signInConsoleEditor({ signUp, signIn, executeQuery })
      await grantOfferToViewer(executeQuery, katherine.recordId, CONSOLE_EDITOR.email)
      await grantOfferToViewer(executeQuery, mary.recordId, CONSOLE_EDITOR.email)

      // AND (control): Katherine's request opens for her, Dorothy's is not found
      // to her, and Dorothy has her contact data on file, never erased
      const pageOf = (requestId: string) =>
        page.request.get(`/api/signatures/requests/${requestId}`)
      expect((await pageOf(katherine.requestId)).status()).toBe(200)
      expect((await pageOf(dorothy.requestId)).status()).toBe(404)
      const dorothyBefore = await erasureTraceOf(executeQuery, dorothy.requestId)
      expect(dorothyBefore.contactRows).toBeGreaterThan(0)
      expect(dorothyBefore.erasedEvents).toBe(0)

      // WHEN: she asks to erase the candidate of Dorothy's request, and of a
      // request that does not exist
      const onDorothy = await eraseCandidate(page.request, dorothy.requestId)
      const unknown = '00000000-0000-4000-8000-000000000009'
      const onUnknown = await eraseCandidate(page.request, unknown)

      // THEN: Dorothy's is answered exactly as the request that does not exist
      expect(onDorothy.status()).toBe(404)
      expect(onUnknown.status()).toBe(404)
      expect((await onDorothy.text()).replaceAll(dorothy.requestId, unknown)).toBe(
        await onUnknown.text()
      )
      expect(await onDorothy.text()).not.toContain(DOROTHY.name)

      // AND: nothing of Dorothy is erased
      expect(await erasureTraceOf(executeQuery, dorothy.requestId)).toEqual(dorothyBefore)

      // WHEN: she erases the candidate of Katherine's request, whose page she may open
      const onKatherine = await eraseCandidate(page.request, katherine.requestId)

      // THEN: Katherine is erased
      expect(onKatherine.status()).toBe(200)
      expect((await erasureTraceOf(executeQuery, katherine.requestId)).erasedEvents).toBe(1)

      // WHEN: the administrator deletes Mary's offer letter, and the editor then
      // asks to erase Mary
      await signInConsoleAdmin({ signIn })
      expect(
        (await page.request.delete(`/api/tables/offer_letters/records/${mary.recordId}`)).ok()
      ).toBe(true)
      const maryBefore = await erasureTraceOf(executeQuery, mary.requestId)
      await signIn({ email: CONSOLE_EDITOR.email, password: CONSOLE_EDITOR.password })
      const onMary = await eraseCandidate(page.request, mary.requestId)

      // THEN: she is answered as for a request that does not exist, and nothing of Mary is erased
      expect(onMary.status()).toBe(404)
      expect(await onMary.text()).not.toContain(MARY.name)
      expect(await erasureTraceOf(executeQuery, mary.requestId)).toEqual(maryBefore)

      // WHEN: the administrator erases the candidate of Mary's request, whose
      // record is gone, and of Dorothy's
      await signInConsoleAdmin({ signIn })
      const byAdminOnMary = await eraseCandidate(page.request, mary.requestId)
      const byAdminOnDorothy = await eraseCandidate(page.request, dorothy.requestId)

      // THEN: both are erased
      expect([byAdminOnMary.status(), byAdminOnDorothy.status()]).toEqual([200, 200])
      expect((await erasureTraceOf(executeQuery, mary.requestId)).erasedEvents).toBe(1)
      expect((await erasureTraceOf(executeQuery, dorothy.requestId)).erasedEvents).toBe(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-SIGNATURES-010: when the requests cannot be read, the page says so by the list’s name and claims neither an empty list nor a count, Retry draws them, and a sort that fails keeps the rows and the header as they were',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mailpit }) => {
      // GIVEN: the HR app with Ada's contract sent for signature
      await bootAndSignInConsole({ startServerWithSchema, signIn }, signingApp())
      const recordId = await createContract(page.request, mailpit, await CONTRACT_PDF())
      expect((await sendContract(page.request, recordId)).status()).toBe(200)

      // WHEN: the operator opens the signatures page while its read fails, on the
      // server first, then sorts a list whose next read fails
      // THEN: each failure is told, and nothing is claimed about the requests
      await expectFailedReadsTold(page, executeQuery)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'ADMIN-DASHBOARD-SIGNATURES-REGRESSION: an operator reads a signing request without being able to touch it',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      mailpit,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      await bootAndSignInConsole({ startServerWithSchema, signIn }, signingApp())
      const recordId = await createContract(page.request, mailpit, await CONTRACT_PDF())
      await page.request.post('/api/automations/send-contract/webhook', { data: { recordId } })

      await test.step('ADMIN-DASHBOARD-SIGNATURES-001: the request is listed read-only', async () => {
        await page.goto(consolePath('signatures'))
        await expect(page.getByRole('row', { name: /employment_contract/ })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-SIGNATURES-010: a list that cannot be read says so, and Retry draws it', async () => {
        await expectFailedReadsTold(page, executeQuery)
      })

      await test.step('ADMIN-DASHBOARD-SIGNATURES-002: evidence tables are not browsable', async () => {
        const response = await page.goto(consolePath('records', 'signature_evidence'))
        expect(response?.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-SIGNATURES-003: the list carries no link token digest', async () => {
        const digests = (await executeQuery('SELECT token_hash FROM system.signature_signers')).rows
          .map((row) => String(row.token_hash ?? ''))
          .filter((digest) => digest.length >= 32)
        expect(digests.length).toBeGreaterThan(0)
        const list = await page.request.get('/api/admin/signatures')
        expect(list.status()).toBe(200)
        const body = await list.text()
        expect(body).not.toMatch(/signature_(signers|challenges|subjects|evidence)/)
        for (const digest of digests) expect(body).not.toContain(digest)
      })

      await test.step('ADMIN-DASHBOARD-SIGNATURES-004: the request reads in full, read-only', async () => {
        await page.goto(consolePath('signatures'))
        await page.getByRole('row', { name: /employment_contract/ }).click()
        await expect(
          page.locator('#admin-signature-events-grid').getByRole('row').nth(1)
        ).toContainText('Request sent')
        await expect(page.getByTestId('signature-export')).toHaveAttribute(
          'href',
          /^\/api\/signatures\/requests\/[0-9a-f-]{36}\/export$/
        )
        await createAuthenticatedMember({
          email: 'member@example.com',
          password: 'MemberPass123!',
          name: 'Plain Member',
        })
        expect((await page.request.get('/api/admin/signatures')).status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-SIGNATURES-005: the list holds only what the request page opens for its reader', async () => {
        await startServerWithSchema(hrOnlyContractsApp(), {
          freshDatabase: true,
          adminBootstrap: DEFAULT_CONSOLE_ADMIN,
        })
        await signInConsoleAdmin({ signIn })
        const contractId = await createContract(page.request, mailpit, await CONTRACT_PDF())
        const contract = await sendContract(page.request, contractId)
        const contractRequestId = String((await contract.json()).output.requestId)
        const offerId = await createOfferLetter(page.request, mailpit)
        const offer = await page.request.post('/api/automations/send-offer/webhook', {
          data: { recordId: offerId },
        })
        const offerRequestId = String((await offer.json()).output.requestId)

        await signInConsoleViewer({ signUp, signIn, executeQuery })
        const list = await page.request.get('/api/admin/signatures')
        expect(list.status()).toBe(200)
        const body = await list.text()
        expect(body).toContain(offerRequestId)
        expect(body).not.toContain(contractRequestId)
        expect(body).not.toContain('Ada Lovelace')
        expect(
          (await page.request.get(`/api/signatures/requests/${contractRequestId}`)).status()
        ).toBe(404)

        await signInConsoleAdmin({ signIn })
        expect(
          (await page.request.delete(`/api/tables/offer_letters/records/${offerId}`)).ok()
        ).toBe(true)
        const afterDelete = await (await page.request.get('/api/admin/signatures')).text()
        expect(afterDelete).not.toContain(offerRequestId)
        expect(afterDelete).toContain(contractRequestId)
      })

      const offers =
        await test.step('ADMIN-DASHBOARD-SIGNATURES-006: a reader whose role reads no field of a table opens the requests on the records a grant opens to her', async () => {
          await startServerWithSchema(fieldClosedOffersApp(), {
            freshDatabase: true,
            adminBootstrap: DEFAULT_CONSOLE_ADMIN,
          })
          await signInConsoleAdmin({ signIn })
          const { katherineId, sent } = await sendKatherineAndDorothyOffers(page.request, mailpit)
          await signInConsoleViewer({ signUp, signIn, executeQuery })
          await grantOfferToViewer(executeQuery, katherineId)
          await expectSignaturesMatchRecords(page.request, sent, { listedRecordIds: [katherineId] })
          return sent
        })

      await test.step('ADMIN-DASHBOARD-SIGNATURES-008: a request’s evidence and its download answer a console reader exactly when the request’s own page opens for her', async () => {
        const [katherine, dorothy] = offers as [(typeof offers)[number], (typeof offers)[number]]
        const katherineBase = `/api/signatures/requests/${katherine.requestId}`
        expect((await page.request.get(`${katherineBase}/evidence`)).status()).toBe(200)
        expect((await page.request.get(`${katherineBase}/export`)).status()).toBe(200)
        const dorothyBase = `/api/signatures/requests/${dorothy.requestId}`
        const dorothyEvidence = await page.request.get(`${dorothyBase}/evidence`)
        const dorothyExport = await page.request.get(`${dorothyBase}/export`)
        expect(dorothyEvidence.status()).toBe(404)
        expect(dorothyExport.status()).toBe(404)
        expect(await dorothyEvidence.text()).not.toContain(DOROTHY.name)
        expect(await dorothyExport.text()).not.toContain(DOROTHY.name)
        await signInConsoleAdmin({ signIn })
        expect((await page.request.get(`${dorothyBase}/evidence`)).status()).toBe(200)
        expect((await page.request.get(`${dorothyBase}/export`)).status()).toBe(200)
      })

      await test.step('ADMIN-DASHBOARD-SIGNATURES-009: an editor who is not an administrator erases a signer only on a request whose page she may open, while an administrator erases on every request', async () => {
        const [katherine, dorothy] = offers as [(typeof offers)[number], (typeof offers)[number]]
        const maryRecordId = await createOfferLetter(page.request, mailpit, MARY)
        const mary = {
          recordId: maryRecordId,
          requestId: await sendOffer(page.request, maryRecordId),
        }
        await signInConsoleEditor({ signUp, signIn, executeQuery })
        await grantOfferToViewer(executeQuery, katherine.recordId, CONSOLE_EDITOR.email)
        await grantOfferToViewer(executeQuery, mary.recordId, CONSOLE_EDITOR.email)
        const dorothyBefore = await erasureTraceOf(executeQuery, dorothy.requestId)
        const onDorothy = await eraseCandidate(page.request, dorothy.requestId)
        const unknown = '00000000-0000-4000-8000-000000000009'
        const onUnknown = await eraseCandidate(page.request, unknown)
        expect([onDorothy.status(), onUnknown.status()]).toEqual([404, 404])
        expect((await onDorothy.text()).replaceAll(dorothy.requestId, unknown)).toBe(
          await onUnknown.text()
        )
        expect(await erasureTraceOf(executeQuery, dorothy.requestId)).toEqual(dorothyBefore)
        expect((await eraseCandidate(page.request, katherine.requestId)).status()).toBe(200)
        expect((await erasureTraceOf(executeQuery, katherine.requestId)).erasedEvents).toBe(1)
        await signInConsoleAdmin({ signIn })
        expect(
          (await page.request.delete(`/api/tables/offer_letters/records/${mary.recordId}`)).ok()
        ).toBe(true)
        const maryBefore = await erasureTraceOf(executeQuery, mary.requestId)
        await signIn({ email: CONSOLE_EDITOR.email, password: CONSOLE_EDITOR.password })
        expect((await eraseCandidate(page.request, mary.requestId)).status()).toBe(404)
        expect(await erasureTraceOf(executeQuery, mary.requestId)).toEqual(maryBefore)
        await signInConsoleAdmin({ signIn })
        const byAdmin = [
          await eraseCandidate(page.request, mary.requestId),
          await eraseCandidate(page.request, dorothy.requestId),
        ]
        expect(byAdmin.map((response) => response.status())).toEqual([200, 200])
      })

      await test.step('ADMIN-DASHBOARD-SIGNATURES-007: a reader whose role may not open a table opens the requests on the records a grant opens to her under a role that may', async () => {
        await startServerWithSchema(reviewerOnlyOffersApp(), {
          freshDatabase: true,
          adminBootstrap: DEFAULT_CONSOLE_ADMIN,
        })
        await signInConsoleAdmin({ signIn })
        const { katherineId, sent } = await sendKatherineAndDorothyOffers(page.request, mailpit, {
          department: 'Research',
        })
        await signInConsoleViewer({ signUp, signIn, executeQuery })
        await grantOfferToViewer(executeQuery, katherineId)
        await expectSignaturesMatchRecords(page.request, sent, { listedRecordIds: [katherineId] })
      })
    }
  )
})
