/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { makePdf } from '@/specs/fixtures/pdf-tools'
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for form signature fields
 *
 * Source: docs/user-stories/as-developer/forms/signature-fields.md
 * User Story: US-FORMS-SIGNATURE-FIELDS
 *
 * The sibling of `fields.spec.ts` (its story is at the criteria cap). A
 * signature is sent as multipart: the drawing as a PNG part named after the
 * field and the consent as `<field>.consent`. What is stored is authored by
 * the server. A field bound to a flow signer signs that flow's request, from
 * inside its signing session only.
 */

test.use({ serverMode: 'inprocess' })

/** A one-pixel PNG: the smallest drawing the server accepts as an image. */
const DRAWING = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)

/** An onboarding app: a charter each new hire signs, stored on her onboarding record. */
const onboardingApp = (field: Record<string, unknown>): AppEncoded =>
  ({
    name: 'onboarding',
    tables: [
      {
        id: 1,
        name: 'onboardings',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { id: 2, name: 'charter_signature', type: 'signature' },
        ],
      },
    ],
    forms: [
      {
        id: 1,
        name: 'charter',
        title: 'Onboarding charter',
        submitTo: { table: 'onboardings', storeSubmission: true },
        fields: [
          { kind: 'table-field', column: 'full_name', label: 'Your full name', required: true },
          { kind: 'signature', name: 'agreement', label: 'Sign the onboarding charter', ...field },
        ],
      },
    ],
  }) as AppEncoded

/** The onboarding charter as a PDF document, for the flow to freeze. */
const CHARTER_PDF = () =>
  makePdf([{ text: 'Onboarding charter' }, { text: 'Signature of the new hire' }])

/**
 * The onboarding app with a charter signing flow: each new hire signs the
 * charter PDF of her onboarding record, through a link to the charter page
 * holding the charter form. The flow writes `signed_pdf`, `proof_pdf` and
 * `charter_status`. `formFields` go before the signature field bound to the
 * flow's signer.
 */
const charterFlowApp = (
  formFields: readonly {
    readonly kind: 'table-field'
    readonly column: string
    readonly label: string
    readonly required?: boolean
  }[]
): AppEncoded =>
  ({
    name: 'onboarding',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'charters' }],
    tables: [
      {
        id: 1,
        name: 'onboardings',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { id: 2, name: 'charter_signature', type: 'signature', bucket: 'charters' },
          { id: 3, name: 'email', type: 'email' },
          { id: 4, name: 'charter_pdf', type: 'single-attachment', bucket: 'charters' },
          { id: 5, name: 'signed_pdf', type: 'single-attachment', bucket: 'charters' },
          { id: 6, name: 'proof_pdf', type: 'single-attachment', bucket: 'charters' },
          { id: 7, name: 'charter_status', type: 'single-line-text' },
        ],
      },
    ],
    forms: [
      {
        id: 1,
        name: 'charter',
        title: 'Onboarding charter',
        submitTo: { table: 'onboardings', storeSubmission: true },
        fields: [
          ...formFields,
          {
            kind: 'signature',
            name: 'agreement',
            label: 'Sign the onboarding charter',
            bind: { flow: 'charter', signer: 'new_hire' },
          },
        ],
      },
    ],
    pages: [
      {
        name: 'charter_signing',
        path: '/charter/:token',
        components: [{ type: 'form', formRef: 'charter' }],
      },
    ],
    signatures: [
      {
        name: 'charter',
        table: 'onboardings',
        document: { field: 'charter_pdf' },
        statement: 'I agree to the onboarding charter.',
        surface: { page: 'charter_signing' },
        signers: [
          {
            name: 'new_hire',
            email: '$record.email',
            displayName: '$record.full_name',
            field: 'charter_signature',
          },
        ],
        output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf', status: 'charter_status' },
        evidence: { keep: '5y', basis: 'contract' },
      },
    ],
    automations: [
      {
        name: 'send-charter',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'send',
            type: 'signature',
            operator: 'send',
            props: { flow: 'charter', recordId: '{{trigger.data.recordId}}' },
          },
          // A webhook answers its run id and status only; this step hands the send's output back.
          {
            name: 'answer',
            type: 'webhook',
            operator: 'response',
            props: {
              status: 200,
              body: {
                output: {
                  requestId: '{{steps.send.requestId}}',
                  status: '{{steps.send.status}}',
                },
              },
            },
          },
        ],
      },
    ],
  }) as AppEncoded

/** The stored signature, parsed whatever the engine's JSON storage. */
const storedSignature = async (
  executeQuery: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
): Promise<Record<string, unknown>> => {
  const cell = (await executeQuery('SELECT charter_signature FROM onboardings')).rows[0]
    ?.charter_signature
  return (typeof cell === 'string' ? JSON.parse(cell) : cell) as Record<string, unknown>
}

/**
 * Ada's onboarding record with its charter, sent for her signature by the
 * flow: the record id, the request id, and her signing link with the origin
 * its mail named. `mailbox` names the inbox the charter goes to, so one test
 * can send more than one.
 */
const sentCharter = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  mailbox = 'ada'
): Promise<{ recordId: string; requestId: string; link: string; origin?: string }> => {
  const upload = await request.post('/api/buckets/charters/files', {
    multipart: {
      file: { name: 'charter.pdf', mimeType: 'application/pdf', buffer: await CHARTER_PDF() },
    },
  })
  const created = await request.post('/api/tables/onboardings/records', {
    data: {
      fields: {
        full_name: 'Ada Lovelace',
        email: mailpit.email(mailbox),
        charter_pdf: (await upload.json()).key,
      },
    },
  })
  const recordId = String((await created.json()).id)
  const sent = await request.post('/api/automations/send-charter/webhook', { data: { recordId } })
  const requestId = String((await sent.json()).output.requestId)
  const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email(mailbox))
  const link = /\/charter\/[A-Za-z0-9_-]{20,}/.exec(mail.Text)?.[0] as string
  const origin = /https?:\/\/[^\s/]+(?=\/charter\/)/.exec(mail.Text)?.[0]
  return { recordId, requestId, link, ...(origin === undefined ? {} : { origin }) }
}

test.describe('US-FORMS-SIGNATURE-FIELDS: Capture a signature the server authors', () => {
  test(
    'APP-FORMS-396: a drawn signature bound to a column is stored as a server-authored value with the declared statement',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a charter form whose signature field states its statement and binds the column
      await startServerWithSchema(
        onboardingApp({
          statement: 'I have read the onboarding charter and agree to follow it.',
          bind: { column: 'charter_signature' },
        })
      )

      // WHEN: Ada submits her name and a drawing, with her consent
      const before = Date.now()
      const submitted = await request.post('/api/forms/charter/submissions', {
        multipart: {
          full_name: 'Ada Lovelace',
          agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
          'agreement.consent': 'true',
        },
      })
      expect(submitted.status()).toBe(201)

      // THEN: the column holds a version 2 value the server wrote
      const value = await storedSignature(executeQuery)
      expect(value).toMatchObject({
        version: 2,
        method: 'drawn',
        statement: 'I have read the onboarding charter and agree to follow it.',
        identity: { kind: 'anonymous' },
      })
      expect(Date.parse(String(value.signedAt))).toBeGreaterThanOrEqual(before - 1000)
      expect(String(value.image)).not.toMatch(/^data:/)
    }
  )

  test(
    'APP-FORMS-391: without a statement the stored statement is the label as rendered',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the charter form with no statement, its label the only sentence shown
      await startServerWithSchema(onboardingApp({ bind: { column: 'charter_signature' } }))

      // WHEN: Ada signs
      await request.post('/api/forms/charter/submissions', {
        multipart: {
          full_name: 'Ada Lovelace',
          agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
          'agreement.consent': 'true',
        },
      })

      // THEN: the label is the statement on record
      expect((await storedSignature(executeQuery)).statement).toBe('Sign the onboarding charter')
    }
  )

  test(
    'APP-FORMS-392: a field bound to a flow signer refuses a submission outside the signing session',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a charter flow whose signer is the new hire, and the form bound to that signer
      const app = onboardingApp({ bind: { flow: 'charter', signer: 'new_hire' } })
      await startServerWithSchema({
        ...app,
        tables: [
          {
            id: 1,
            name: 'onboardings',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' },
              { id: 2, name: 'charter_signature', type: 'signature' },
              { id: 3, name: 'email', type: 'email' },
              { id: 4, name: 'charter_pdf', type: 'single-attachment' },
              { id: 5, name: 'signed_pdf', type: 'single-attachment' },
              { id: 6, name: 'proof_pdf', type: 'single-attachment' },
            ],
          },
        ],
        pages: [
          {
            name: 'charter_signing',
            path: '/charter/:token',
            components: [{ type: 'form', formRef: 'charter' }],
          },
        ],
        signatures: [
          {
            name: 'charter',
            table: 'onboardings',
            document: { field: 'charter_pdf' },
            statement: 'I agree to the onboarding charter.',
            surface: { page: 'charter_signing' },
            signers: [{ name: 'new_hire', email: '$record.email', field: 'charter_signature' }],
            output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf' },
            evidence: { keep: '5y', basis: 'contract' },
          },
        ],
      } as AppEncoded)

      // WHEN: someone posts to the form directly, with no signing session
      const submitted = await request.post('/api/forms/charter/submissions', {
        multipart: {
          full_name: 'Mallory',
          agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
          'agreement.consent': 'true',
        },
      })

      // THEN: the answer is 404 and nothing is stored
      expect(submitted.status()).toBe(404)
      expect((await executeQuery('SELECT COUNT(*)::int AS c FROM onboardings')).rows[0]?.c).toBe(0)
    }
  )

  test(
    'APP-FORMS-397: a form answer mapped onto a column a signing flow writes is refused, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a charter flow writing its status into charter_status, and a form mapping that column
      await startServerWithSchema(
        charterFlowApp([
          { kind: 'table-field', column: 'full_name', label: 'Your full name', required: true },
          { kind: 'table-field', column: 'charter_status', label: 'Status' },
        ])
      )

      // WHEN: a visitor submits the form, setting the status herself
      const submitted = await request.post('/api/forms/charter/submissions', {
        multipart: { full_name: 'Mallory', charter_status: 'completed' },
      })

      // THEN: the submission is refused naming the column, and no row is created
      expect(submitted.status()).toBe(422)
      expect(await submitted.text()).toContain('charter_status')
      expect((await executeQuery('SELECT COUNT(*)::int AS c FROM onboardings')).rows[0]?.c).toBe(0)
    }
  )

  test(
    'APP-FORMS-394: inside the flow signing session, a field bound to the flow signer signs the request record and creates no row',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's onboarding record, its charter sent for her signature by the flow
      await startServerWithSchema(charterFlowApp([]))
      await createAuthenticatedAdmin()
      const upload = await request.post('/api/buckets/charters/files', {
        multipart: {
          file: { name: 'charter.pdf', mimeType: 'application/pdf', buffer: await CHARTER_PDF() },
        },
      })
      const created = await request.post('/api/tables/onboardings/records', {
        data: {
          fields: {
            full_name: 'Ada Lovelace',
            email: mailpit.email('ada'),
            charter_pdf: (await upload.json()).key,
          },
        },
      })
      const recordId = String((await created.json()).id)
      const sent = await request.post('/api/automations/send-charter/webhook', {
        data: { recordId },
      })
      const requestId = String((await sent.json()).output.requestId)
      const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('ada'))
      const link = /\/charter\/[A-Za-z0-9_-]{20,}/.exec(mail.Text)?.[0] as string
      const origin = /https?:\/\/[^\s/]+(?=\/charter\/)/.exec(mail.Text)?.[0]

      // WHEN: Ada opens her link and submits the charter form with her drawing and consent
      const context = await browser.newContext(origin === undefined ? {} : { baseURL: origin })
      const page = await context.newPage()
      await page.goto(link)
      const submitted = await page.request.post('/api/forms/charter/submissions', {
        multipart: {
          agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
          'agreement.consent': 'true',
        },
      })
      await context.close()

      // THEN: the submission is accepted and lands on her record, with no new row
      expect(submitted.status()).toBe(201)
      expect((await executeQuery('SELECT COUNT(*)::int AS c FROM onboardings')).rows[0]?.c).toBe(1)

      // THEN: her field holds the flow's value on the frozen document, under her name, and the request is complete
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      const cell = (
        await executeQuery('SELECT charter_signature FROM onboardings WHERE id = $1', [recordId])
      ).rows[0]?.charter_signature
      const value = (typeof cell === 'string' ? JSON.parse(cell) : cell) as Record<string, unknown>
      expect(value).toMatchObject({
        version: 2,
        method: 'drawn',
        signerName: 'Ada Lovelace',
        statement: 'I agree to the onboarding charter.',
        documentHash: status.documentHash,
      })
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
          { timeout: 30_000 }
        )
        .toBe('completed')
    }
  )

  test(
    'APP-FORMS-410: a flow-bound signature posted to the form from another site, with the signing cookie, is refused and signs nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's charter sent, her signing session open and its cookie in hand
      await startServerWithSchema(charterFlowApp([]))
      await createAuthenticatedAdmin()
      const { recordId, link, origin } = await sentCharter(request, mailpit)
      const context = await browser.newContext(origin === undefined ? {} : { baseURL: origin })
      const page = await context.newPage()
      await page.goto(link)
      const cookie = (await context.cookies())
        .map((entry) => `${entry.name}=${entry.value}`)
        .join('; ')
      await context.close()

      // WHEN: a page on another site posts the charter form with that cookie
      const submitted = await request.post('/api/forms/charter/submissions', {
        headers: { cookie, origin: 'https://forms.example.net' },
        multipart: {
          agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
          'agreement.consent': 'true',
        },
      })

      // THEN: it is refused, and her field is still empty
      // 403 OK: the caller holds the session; the refusal is the cross-site request guard, which reveals no resource
      expect(submitted.status()).toBe(403)
      const cell = (
        await executeQuery('SELECT charter_signature FROM onboardings WHERE id = $1', [recordId])
      ).rows[0]?.charter_signature
      expect(cell ?? null).toBeNull()
    }
  )

  test(
    'APP-FORMS-411: an instant a form submission names is ignored: the signature it stores is dated by the server',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's charter sent and her signing session open
      await startServerWithSchema(charterFlowApp([]))
      await createAuthenticatedAdmin()
      const { recordId, link, origin } = await sentCharter(request, mailpit)
      const context = await browser.newContext(origin === undefined ? {} : { baseURL: origin })
      const page = await context.newPage()
      await page.goto(link)
      const before = Date.now()

      // WHEN: she submits her drawing, the submission naming instants of its own
      const submitted = await page.request.post('/api/forms/charter/submissions', {
        multipart: {
          agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
          'agreement.consent': 'true',
          'agreement.signedAt': '2001-01-01T09:00:00.000Z',
          signedAt: '2001-01-01T09:00:00.000Z',
        },
      })
      await context.close()

      // THEN: the signature is stored, dated by the server
      expect(submitted.status()).toBe(201)
      const cell = (
        await executeQuery('SELECT charter_signature FROM onboardings WHERE id = $1', [recordId])
      ).rows[0]?.charter_signature
      const value = (typeof cell === 'string' ? JSON.parse(cell) : cell) as { signedAt: string }
      expect(Date.parse(value.signedAt)).toBeGreaterThanOrEqual(before - 1000)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-FORMS-412: on the hosted form a visitor draws her signature in the well under the statement, and sending the form stores it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public charter form, whose required signature states what it agrees to
      await startServerWithSchema(
        onboardingApp({
          statement: 'I have read the onboarding charter and agree to follow it.',
          bind: { column: 'charter_signature' },
          required: true,
        })
      )
      const sent: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().includes('/api/forms/charter/submissions'))
          sent.push(request.url())
      })
      await page.goto('/forms/charter')
      await page.getByLabel('Your full name').fill('Ada Lovelace')

      // THEN: the field is a signature well under the statement, not a bare canvas
      const pad = page.getByRole('group', { name: 'Sign the onboarding charter' })
      await expect(
        pad.getByText('I have read the onboarding charter and agree to follow it.')
      ).toBeVisible()
      const well = pad.locator('canvas')
      await expect(well).toBeVisible()

      // WHEN: she sends the form before signing
      await page.locator('form button[type="submit"]').click()

      // THEN: the form is refused in the browser, under the field, and nothing is sent
      await expect(pad.getByText(/required/i)).toBeVisible()
      expect(sent).toHaveLength(0)

      // WHEN: she draws her signature in the well and sends the form
      const box = await well.boundingBox()
      if (box === null) throw new Error('the signature well has no box')
      await page.mouse.move(box.x + 12, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3, { steps: 6 })
      await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2, { steps: 6 })
      await page.mouse.up()
      await page.locator('form button[type="submit"]').click()

      // THEN: one submission is sent, and the column holds the drawn signature the server wrote
      await expect.poll(() => sent.length).toBe(1)
      await expect
        .poll(async () => (await executeQuery('SELECT charter_signature FROM onboardings')).rows)
        .toHaveLength(1)
      const value = await storedSignature(executeQuery)
      expect(value).toMatchObject({
        version: 2,
        method: 'drawn',
        statement: 'I have read the onboarding charter and agree to follow it.',
      })
    }
  )

  test(
    'APP-FORMS-SIGNATURE-FIELDS-REGRESSION: a new hire signs the onboarding charter',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // One boot of the charter flow serves 392, 394, 410 and 411; 397 reboots with a form mapping a flow column;
      // 396, 412 and 391 reboot the onboarding form whose signature field is bound to a column.
      await startServerWithSchema(charterFlowApp([]))

      await test.step('APP-FORMS-392: a flow-bound field refuses a submission outside the signing session', async () => {
        const submitted = await request.post('/api/forms/charter/submissions', {
          multipart: {
            agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
            'agreement.consent': 'true',
          },
        })
        expect(submitted.status()).toBe(404)
        expect((await executeQuery('SELECT COUNT(*)::int AS c FROM onboardings')).rows[0]?.c).toBe(
          0
        )
      })

      await test.step('APP-FORMS-394: inside the signing session the field signs the request record under her name', async () => {
        await createAuthenticatedAdmin()
        const upload = await request.post('/api/buckets/charters/files', {
          multipart: {
            file: { name: 'charter.pdf', mimeType: 'application/pdf', buffer: await CHARTER_PDF() },
          },
        })
        const created = await request.post('/api/tables/onboardings/records', {
          data: {
            fields: {
              full_name: 'Ada Lovelace',
              email: mailpit.email('ada'),
              charter_pdf: (await upload.json()).key,
            },
          },
        })
        const recordId = String((await created.json()).id)
        await request.post('/api/automations/send-charter/webhook', { data: { recordId } })
        const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('ada'))
        const link = /\/charter\/[A-Za-z0-9_-]{20,}/.exec(mail.Text)?.[0] as string
        const origin = /https?:\/\/[^\s/]+(?=\/charter\/)/.exec(mail.Text)?.[0]
        const context = await browser.newContext(origin === undefined ? {} : { baseURL: origin })
        const page = await context.newPage()
        await page.goto(link)
        const submitted = await page.request.post('/api/forms/charter/submissions', {
          multipart: {
            agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
            'agreement.consent': 'true',
          },
        })
        await context.close()
        expect(submitted.status()).toBe(201)
        expect((await executeQuery('SELECT COUNT(*)::int AS c FROM onboardings')).rows[0]?.c).toBe(
          1
        )
        expect((await storedSignature(executeQuery)).signerName).toBe('Ada Lovelace')
      })

      // A second charter, in another inbox, for the cross-site and clock criteria.
      const second = await sentCharter(request, mailpit, 'ada-second')
      const secondCell = async () =>
        (
          await executeQuery('SELECT charter_signature FROM onboardings WHERE id = $1', [
            second.recordId,
          ])
        ).rows[0]?.charter_signature
      const secondContext = await browser.newContext(
        second.origin === undefined ? {} : { baseURL: second.origin }
      )
      const secondPage = await secondContext.newPage()
      await secondPage.goto(second.link)

      await test.step('APP-FORMS-410: a cross-site post carrying the signing cookie is refused and signs nothing', async () => {
        const cookie = (await secondContext.cookies())
          .map((entry) => `${entry.name}=${entry.value}`)
          .join('; ')
        const submitted = await request.post('/api/forms/charter/submissions', {
          headers: { cookie, origin: 'https://forms.example.net' },
          multipart: {
            agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
            'agreement.consent': 'true',
          },
        })
        // 403 OK: the caller holds the session; the refusal is the cross-site request guard, which reveals no resource
        expect(submitted.status()).toBe(403)
        expect((await secondCell()) ?? null).toBeNull()
      })

      await test.step('APP-FORMS-411: an instant the submission names is ignored', async () => {
        const before = Date.now()
        const submitted = await secondPage.request.post('/api/forms/charter/submissions', {
          multipart: {
            agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
            'agreement.consent': 'true',
            'agreement.signedAt': '2001-01-01T09:00:00.000Z',
            signedAt: '2001-01-01T09:00:00.000Z',
          },
        })
        await secondContext.close()
        expect(submitted.status()).toBe(201)
        const cell = await secondCell()
        const value = (typeof cell === 'string' ? JSON.parse(cell) : cell) as { signedAt: string }
        expect(Date.parse(value.signedAt)).toBeGreaterThanOrEqual(before - 1000)
      })

      await test.step('APP-FORMS-397: a mapped answer onto a flow-written column is refused', async () => {
        await startServerWithSchema(
          charterFlowApp([
            { kind: 'table-field', column: 'full_name', label: 'Your full name', required: true },
            { kind: 'table-field', column: 'charter_status', label: 'Status' },
          ]),
          { freshDatabase: true }
        )
        const submitted = await request.post('/api/forms/charter/submissions', {
          multipart: { full_name: 'Mallory', charter_status: 'completed' },
        })
        expect(submitted.status()).toBe(422)
      })

      await test.step('APP-FORMS-396: a drawing bound to a column is stored as a server-authored value', async () => {
        await startServerWithSchema(
          onboardingApp({
            statement: 'I have read the onboarding charter and agree to follow it.',
            bind: { column: 'charter_signature' },
          }),
          { freshDatabase: true }
        )
        const submitted = await request.post('/api/forms/charter/submissions', {
          multipart: {
            full_name: 'Ada Lovelace',
            agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
            'agreement.consent': 'true',
          },
        })
        expect(submitted.status()).toBe(201)
        expect(await storedSignature(executeQuery)).toMatchObject({
          version: 2,
          method: 'drawn',
          statement: 'I have read the onboarding charter and agree to follow it.',
          identity: { kind: 'anonymous' },
        })
      })

      await test.step('APP-FORMS-412: on the hosted form a visitor draws in the well and sending the form stores it', async () => {
        await startServerWithSchema(
          onboardingApp({
            statement: 'I have read the onboarding charter and agree to follow it.',
            bind: { column: 'charter_signature' },
            required: true,
          }),
          { freshDatabase: true }
        )
        await page.goto('/forms/charter')
        await page.getByLabel('Your full name').fill('Ada Lovelace')
        const pad = page.getByRole('group', { name: 'Sign the onboarding charter' })
        await page.locator('form button[type="submit"]').click()
        await expect(pad.getByText(/required/i)).toBeVisible()
        const box = await pad.locator('canvas').boundingBox()
        if (box === null) throw new Error('the signature well has no box')
        await page.mouse.move(box.x + 12, box.y + box.height / 2)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2, { steps: 8 })
        await page.mouse.up()
        await page.locator('form button[type="submit"]').click()
        await expect
          .poll(async () => (await executeQuery('SELECT charter_signature FROM onboardings')).rows)
          .toHaveLength(1)
        expect(await storedSignature(executeQuery)).toMatchObject({ version: 2, method: 'drawn' })
      })

      await test.step('APP-FORMS-391: without a statement the label is the statement on record', async () => {
        await startServerWithSchema(onboardingApp({ bind: { column: 'charter_signature' } }), {
          freshDatabase: true,
        })
        await request.post('/api/forms/charter/submissions', {
          multipart: {
            full_name: 'Ada Lovelace',
            agreement: { name: 'signature.png', mimeType: 'image/png', buffer: DRAWING },
            'agreement.consent': 'true',
          },
        })
        expect((await storedSignature(executeQuery)).statement).toBe('Sign the onboarding charter')
      })
    }
  )
})
