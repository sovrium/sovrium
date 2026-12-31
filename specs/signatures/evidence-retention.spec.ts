/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { activeDialect } from '@/specs/fixtures/default-database'
import { lit, sqlFor } from '@/specs/helpers/account-erasure'
import {
  CONTRACT_PDF,
  completedRequest,
  createContract,
  declineThroughLink,
  mailIdsOf,
  openSigningSession,
  sendContract,
  signThroughLink,
  signingApp,
  signingLinkFor,
  storedSignatureOf,
} from './_signing-app'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext, Browser, Page } from '@playwright/test'

/**
 * E2E Tests for evidence retention, erasure and export coverage
 *
 * Source: docs/user-stories/as-developer/signatures/evidence-retention.md
 * User Story: US-SIGNATURES-EVIDENCE-RETENTION
 * Spec ID prefix: APP-SIGNATURES-RETENTION-NNN
 *
 * TIME. `keep_until` is write-once (an UPDATE on an evidence table is refused),
 * so no criterion here moves it. Years pass through the engine clock instead:
 * the server restarts on the same database with `SOVRIUM_DEV_CLOCK` set past
 * the date, which every signing sweep reads as "now". A dev clock is read at
 * boot, so those boots are spawned.
 *
 * Inline captures (a `signature-pad` signing a table field, outside any flow)
 * keep no retention of their own: their evidence follows the record and the
 * person, and their evidence file carries no `keepUntil`.
 */

test.use({ serverMode: 'inprocess' })

const ADMIN = {
  email: 'hr-admin@example.com',
  password: 'Retention-Admin-2026!',
  name: 'Nadia Admin',
}
const OTP_SECRET = 'otp-secret-for-the-signing-specs-0001'
const DAY = 86_400_000

/** A spawned restart of `app` on the same database, its clock at `at`. */
const restartAt = (
  startServerWithSchema: (
    app: AppEncoded,
    options: { mode: 'spawn'; env: Record<string, string> }
  ) => Promise<unknown>,
  app: AppEncoded,
  at: number,
  env: Readonly<Record<string, string>> = {}
) =>
  startServerWithSchema(app, {
    mode: 'spawn',
    env: { SOVRIUM_DEV_CLOCK: new Date(at).toISOString(), ...env },
  })

/** The acts of a request that each start a run of their own (-015). */
const ACT_EVENTS = ['sent', 'signed', 'declined'] as const

/** One automation per act, keeping what it was told: who acted, and why. */
const ACT_AUTOMATIONS = ACT_EVENTS.map((event) => ({
  name: `on-${event}`,
  trigger: { type: 'signature' as const, flow: 'employment_contract', event },
  actions: [
    {
      name: 'keep',
      type: 'data' as const,
      operator: 'set' as const,
      props: { value: '{{trigger.signature.signer}}: {{trigger.signature.reason}}' },
    },
  ],
}))

/** The status code of a request's evidence file, as the admin reads it. */
const evidenceStatus = async (request: APIRequestContext, requestId: string) =>
  (await request.get(`/api/signatures/requests/${requestId}/evidence`)).status()

/** How many rows each evidence table holds for a request. */
const evidenceRowsOf = async (executeQuery: ExecuteQueryFn, requestId: string) => {
  const count = async (sql: string) =>
    Number((await executeQuery(sql, [requestId])).rows[0]?.n ?? 0)
  return {
    requests: await count('SELECT count(*)::int AS n FROM system.signature_requests WHERE id = $1'),
    signers: await count(
      'SELECT count(*)::int AS n FROM system.signature_signers WHERE request_id = $1'
    ),
    challenges: await count(
      'SELECT count(*)::int AS n FROM system.signature_challenges WHERE signer_id IN (SELECT id FROM system.signature_signers WHERE request_id = $1)'
    ),
    subjects: await count(
      'SELECT count(*)::int AS n FROM system.signature_subjects WHERE request_id = $1'
    ),
    events: await count(
      'SELECT count(*)::int AS n FROM system.signature_evidence WHERE request_id = $1'
    ),
  }
}

/** Sign inside `link` after verifying the code mailed to `mailbox`; the sign answer status. */
const signWithEmailCode = async (
  browser: Browser,
  mailpit: MailpitHelper,
  link: string,
  signer: { readonly mailbox: string; readonly name: string }
): Promise<number> => {
  const { mailbox, name } = signer
  const { context, page } = await openSigningSession(browser, link)
  try {
    // The shared catcher is never emptied: the code is the first mail newer than these.
    const seen = await mailIdsOf(mailpit)
    const { challengeId } = await (
      await page.request.post('/api/signatures/challenge', { data: { channel: 'email' } })
    ).json()
    // The mail list carries no body: match the recipient, read the code once found.
    const mail = await mailpit.waitForEmail(
      (e) => e.To[0]?.Address === mailpit.email(mailbox) && !seen.includes(e.ID)
    )
    const code = /\b(\d{6})\b/.exec(mail.Text)?.[1] as string
    const signed = await page.request.post('/api/signatures/sign', {
      multipart: { consent: 'true', method: 'typed', typedName: name, challengeId, code },
    })
    return signed.status()
  } finally {
    await context.close()
  }
}

/** A quote approval app: a client signs her quote on its page, outside any flow. */
const QUOTE_STATEMENT = 'I approve the quote of 4 120 € for Atelier Rousseau.'
const quotesApp: AppEncoded = {
  name: 'quote-approvals',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' },
        { id: 2, name: 'total', type: 'single-line-text' },
        { id: 3, name: 'client_signature', type: 'signature' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
  pages: [
    {
      name: 'approve',
      path: '/quotes/:id/approve',
      dataSource: { table: 'quotes', mode: 'single', param: 'id' },
      components: [
        {
          type: 'signature-pad',
          field: 'client_signature',
          statement: 'I approve the quote of $record.total for $record.client.',
        },
      ],
    },
  ],
}

/** Create the Rousseau quote and sign it inline as the signed-in caller; the quote id. */
const signQuoteInline = async (request: APIRequestContext): Promise<string> => {
  const created = await request.post('/api/tables/quotes/records', {
    data: { fields: { client: 'Atelier Rousseau', total: '4 120 €' } },
  })
  const id = String((await created.json()).id)
  const signed = await request.post(
    `/api/tables/quotes/records/${id}/signatures/client_signature`,
    {
      multipart: {
        consent: 'true',
        method: 'typed',
        typedName: 'Claude Rousseau',
        page: 'approve',
        statementDigest: new Bun.CryptoHasher('sha256').update(QUOTE_STATEMENT).digest('hex'),
      },
    }
  )
  expect(signed.status(), await signed.text()).toBe(201)
  return id
}

/** Create the Rousseau quote and draw its signature inline as the signed-in caller: its id and the mark's key. */
const drawOnQuote = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<{ readonly id: string; readonly mark: string }> => {
  const created = await request.post('/api/tables/quotes/records', {
    data: { fields: { client: 'Atelier Rousseau', total: '4 120 €' } },
  })
  const id = String((await created.json()).id)
  const signed = await request.post(
    `/api/tables/quotes/records/${id}/signatures/client_signature`,
    {
      multipart: {
        consent: 'true',
        method: 'drawn',
        page: 'approve',
        statementDigest: new Bun.CryptoHasher('sha256').update(QUOTE_STATEMENT).digest('hex'),
        image: { name: 'signature.png', mimeType: 'image/png', buffer: PNG },
      },
    }
  )
  expect(signed.status(), await signed.text()).toBe(201)
  // Written as a literal: the two engines spell a bound value differently.
  const cell = (
    await executeQuery(`SELECT client_signature AS cell FROM quotes WHERE id = ${lit(id)}`)
  ).rows[0]?.cell
  const stored = (typeof cell === 'string' ? JSON.parse(cell) : cell) as { image: string }
  return { id, mark: stored.image }
}

/** The evidence request id an inline capture of quote `id` was recorded under. */
const inlineRequestOf = async (executeQuery: ExecuteQueryFn, id: string): Promise<string> =>
  String(
    (
      await executeQuery(
        "SELECT id FROM system.signature_requests WHERE table_name = 'quotes' AND record_id = $1",
        [id]
      )
    ).rows[0]?.id
  )

/** Contracts the table keeps one day, with automations that delete or move a file by key. */
const fileStepsApp = (): AppEncoded => {
  const base = signingApp({
    automations: [
      {
        name: 'delete-file',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'delete',
            type: 'file',
            operator: 'delete',
            continueOnError: true,
            props: { key: '{{trigger.data.key}}' },
          },
        ],
      },
      {
        name: 'move-file',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'move',
            type: 'file',
            operator: 'move',
            continueOnError: true,
            props: { sourceKey: '{{trigger.data.key}}', destinationKey: 'archive/moved.pdf' },
          },
        ],
      },
    ],
  })
  const app: AppEncoded = {
    ...base,
    tables: (base.tables ?? []).map((table) =>
      table.name === 'contracts'
        ? {
            ...table,
            fields: [...table.fields, { id: 90, name: 'archived_on', type: 'date' as const }],
            retention: { field: 'archived_on', days: 1 },
          }
        : table
    ),
  }
  return app
}

/** A one-pixel PNG: the drawing of an inline signature, and a receipt file. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)

/**
 * The quote app with its marks in a `quotes` bucket, a receipt attachment, and
 * automations that attach a generated file in place of the receipt, delete a
 * file or move one: every road that could reach an inline signature's mark.
 */
const markRoadsApp: AppEncoded = {
  ...quotesApp,
  buckets: [{ name: 'quotes' }],
  tables: (quotesApp.tables ?? []).map((table) => ({
    ...table,
    fields: [
      { id: 1, name: 'client', type: 'single-line-text' as const },
      { id: 2, name: 'total', type: 'single-line-text' as const },
      { id: 3, name: 'client_signature', type: 'signature' as const, bucket: 'quotes' },
      { id: 4, name: 'receipt', type: 'single-attachment' as const, bucket: 'quotes' },
    ],
  })),
  automations: [
    {
      name: 'reprint-receipt',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'render',
          type: 'document',
          operator: 'generateImage',
          continueOnError: true,
          props: {
            template: {
              inline: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
            },
            output: {
              filename: 'receipt.png',
              attachTo: {
                table: 'quotes',
                record: '{{trigger.data.id}}',
                field: 'receipt',
                mode: 'replace',
              },
            },
          },
        },
      ],
    },
    {
      name: 'delete-file',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'delete',
          type: 'file',
          operator: 'delete',
          continueOnError: true,
          props: { key: '{{trigger.data.key}}' },
        },
      ],
    },
    {
      name: 'move-file',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'move',
          type: 'file',
          operator: 'move',
          continueOnError: true,
          props: { sourceKey: '{{trigger.data.key}}', destinationKey: 'archive/mark.png' },
        },
      ],
    },
  ],
}

/** The quotes and their marks, read by members and administrators, not by viewers. */
const memberQuotesApp: AppEncoded = {
  ...markRoadsApp,
  tables: (markRoadsApp.tables ?? []).map((table) => ({
    ...table,
    permissions: { read: ['admin', 'member'], create: 'authenticated', update: 'authenticated' },
  })),
}

/**
 * Quotes administrators alone read, whose marks have a bucket of their own, and an
 * automation members start by hand that fetches a file by its key.
 */
const fetchMarkApp: AppEncoded = {
  ...quotesApp,
  buckets: [{ name: 'marks' }],
  tables: (quotesApp.tables ?? []).map((table) => ({
    ...table,
    fields: [
      { id: 1, name: 'client', type: 'single-line-text' as const },
      { id: 2, name: 'total', type: 'single-line-text' as const },
      { id: 3, name: 'client_signature', type: 'signature' as const, bucket: 'marks' },
    ],
    permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
  })),
  automations: [
    {
      name: 'fetch-mark',
      trigger: { type: 'manual', label: 'Fetch a mark', requiredRole: 'member' },
      actions: [
        {
          name: 'fetch',
          type: 'file',
          operator: 'download',
          props: { key: '{{trigger.data.key}}' },
        },
      ],
    },
  ],
}

/** Start `fetch-mark` by hand on `key`: how the run ended, and whether it holds the file. */
const fetchMark = async (request: APIRequestContext, key: string) => {
  const started = await request.post('/api/automations/fetch-mark/trigger', { data: { key } })
  expect(started.status()).toBe(200)
  const { status, error, output } = (await started.json()) as {
    status: string
    error?: string
    output?: { error?: string; tempKey?: string }
  }
  return { status, error: error ?? output?.error, fetched: output?.tempKey !== undefined }
}

/** The key of the mark of a quote nobody signed. */
const UNKNOWN_MARK_KEY = 'signature-evidence/00000000-0000-4000-8000-000000000000.png'

/**
 * Open a table's change stream from the page, as the page's signed-in reader,
 * and keep everything it sends. The stream stays that reader's after the
 * context signs in as someone else.
 */
const openTableStream = async (page: Page, table: string) => {
  await page.goto('/')
  await page.evaluate(async (path) => {
    const sink = window as unknown as { streamText: string }
    sink.streamText = ''
    const response = await fetch(path, { headers: { Accept: 'text/event-stream' } })
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        sink.streamText += decoder.decode(value)
      }
    })()
  }, `/api/tables/${table}/subscribe/sse`)
  const text = () => page.evaluate(() => (window as unknown as { streamText: string }).streamText)
  await expect.poll(text).toContain('"type":"subscribed"')
  const frames = async () =>
    (await text())
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => JSON.parse(line.slice('data:'.length).trim()) as Record<string, unknown>)
  return { text, frames }
}

/** The stream has heard exactly one `resync` notice for the contracts. */
const expectOneContractsNotice = async (stream: {
  readonly frames: () => Promise<readonly Record<string, unknown>[]>
}) =>
  expect
    .poll(async () =>
      (await stream.frames()).filter(
        (frame) => frame['type'] === 'resync' && frame['table'] === 'contracts'
      )
    )
    .toHaveLength(1)

test.describe('US-SIGNATURES-EVIDENCE-RETENTION: Keep the evidence until its retention ends', () => {
  test(
    'APP-SIGNATURES-RETENTION-001: the retention sweep deletes a request evidence once keep has passed, and not before',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      mailpit,
      browser,
    }) => {
      // GIVEN: a contract completed today, its evidence kept six years
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin(ADMIN)
      const dueRecord = await createContract(request, mailpit, await CONTRACT_PDF())
      const due = await completedRequest(request, mailpit, browser, dueRecord)
      const keepUntil = Date.parse(
        (await (await request.get(`/api/signatures/requests/${due}/evidence`)).json()).request
          .keepUntil
      )

      // WHEN: the server restarts a day after that date, and a second contract is completed then
      await restartAt(startServerWithSchema, signingApp(), keepUntil + DAY)
      await signIn(ADMIN)
      const seen = await mailIdsOf(mailpit)
      const freshRecord = await createContract(request, mailpit, await CONTRACT_PDF())
      const fresh = await completedRequest(request, mailpit, browser, {
        recordId: freshRecord,
        seen,
      })

      // THEN: within the sweep the first one's evidence is gone, and the one completed that day is kept
      await expect
        .poll(() => evidenceStatus(request, due), { timeout: 90_000, intervals: [2000] })
        .toBe(404)
      expect(await evidenceStatus(request, fresh)).toBe(200)
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-002: the evidence file states its deletion date, the end of the request plus keep',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a completed contract whose flow keeps evidence six years
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: the request status and its evidence file are read
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()

      // THEN: the deletion date is the end of the request plus 6 x 365 days, and the basis is recorded
      const days = (Date.parse(evidence.request.keepUntil) - Date.parse(status.endedAt)) / DAY
      expect(Math.round(days)).toBe(6 * 365)
      expect(evidence.request.basis).toBe('legal-obligation')
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-003: the sweep removes every row of the request, codes and contacts included, and its files, and leaves the record',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a contract verified by email codes and completed, so every evidence table holds rows for it
      const app = signingApp({ verify: { email: true } })
      await startServerWithSchema(app, { mode: 'spawn', env: { SIGNATURE_OTP_SECRET: OTP_SECRET } })
      await createAuthenticatedAdmin(ADMIN)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const adaLink = await signingLinkFor(mailpit, 'ada')
      expect(
        await signWithEmailCode(browser, mailpit, adaLink, { mailbox: 'ada', name: 'Ada Lovelace' })
      ).toBe(200)
      const graceLink = await signingLinkFor(mailpit, 'grace')
      expect(
        await signWithEmailCode(browser, mailpit, graceLink, {
          mailbox: 'grace',
          name: 'Grace Hopper',
        })
      ).toBe(200)
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
          { timeout: 30_000 }
        )
        .toBe('completed')
      const before = await evidenceRowsOf(executeQuery, requestId)
      expect(Object.values(before).every((rows) => rows > 0)).toBe(true)
      const outputs = (
        await executeQuery('SELECT signed_pdf, proof_pdf FROM contracts WHERE id = $1', [recordId])
      ).rows[0] as { signed_pdf: string; proof_pdf: string }
      const keepUntil = Date.parse(
        (await (await request.get(`/api/signatures/requests/${requestId}/evidence`)).json()).request
          .keepUntil
      )

      // WHEN: the server restarts past the retention date and the sweep runs
      await restartAt(startServerWithSchema, app, keepUntil + DAY, {
        SIGNATURE_OTP_SECRET: OTP_SECRET,
      })
      await signIn(ADMIN)
      await expect
        .poll(() => evidenceStatus(request, requestId), { timeout: 90_000, intervals: [2000] })
        .toBe(404)

      // THEN: no row of the request is left in any evidence table
      expect(await evidenceRowsOf(executeQuery, requestId)).toEqual({
        requests: 0,
        signers: 0,
        challenges: 0,
        subjects: 0,
        events: 0,
      })

      // THEN: the signed document and the proof file are gone, and the contract record itself remains
      for (const key of [outputs.signed_pdf, outputs.proof_pdf]) {
        expect(
          (await request.get(`/api/buckets/contracts/files/${encodeURIComponent(key)}`)).status()
        ).toBe(404)
      }
      expect((await request.get(`/api/tables/contracts/records/${recordId}`)).status()).toBe(200)
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-004: retention counts from the end of the request, an expired request ending at its expiry',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, mailpit }) => {
      // GIVEN: a contract sent today with a thirty-day expiry, never signed
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin(ADMIN)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const sent = await (await request.get(`/api/signatures/requests/${requestId}`)).json()

      // WHEN: the server restarts six years and two days after it was sent
      await restartAt(
        startServerWithSchema,
        signingApp(),
        Date.parse(sent.sentAt) + (6 * 365 + 2) * DAY
      )
      await signIn(ADMIN)

      // THEN: the request ended expired at its expiry instant, and its evidence is kept six years from then
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
          { timeout: 90_000, intervals: [2000] }
        )
        .toBe('expired')
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      expect(status.endedAt).toBe(status.expiresAt)
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()
      expect(
        Math.round((Date.parse(evidence.request.keepUntil) - Date.parse(status.expiresAt)) / DAY)
      ).toBe(6 * 365)
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-005: erasing a signer without an account removes her codes and contact data and keeps the other signer untouched',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a contract both signers verified by email code and signed
      await startServerWithSchema(signingApp({ verify: { email: true } }), {
        mode: 'spawn',
        env: { SIGNATURE_OTP_SECRET: OTP_SECRET },
      })
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const adaLink = await signingLinkFor(mailpit, 'ada')
      await signWithEmailCode(browser, mailpit, adaLink, { mailbox: 'ada', name: 'Ada Lovelace' })
      const graceLink = await signingLinkFor(mailpit, 'grace')
      await signWithEmailCode(browser, mailpit, graceLink, {
        mailbox: 'grace',
        name: 'Grace Hopper',
      })
      const rowsOf = async (signer: string, table: 'signature_subjects' | 'signature_challenges') =>
        Number(
          (
            await executeQuery(
              `SELECT count(*)::int AS n FROM system.${table} WHERE signer_id IN (SELECT id FROM system.signature_signers WHERE request_id = $1 AND signer_name = $2)`,
              [requestId, signer]
            )
          ).rows[0]?.n
        )
      expect(await rowsOf('employee', 'signature_challenges')).toBeGreaterThan(0)

      // WHEN: the admin erases Ada, on her request
      const erased = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
        data: { signer: 'employee' },
      })

      // THEN: her codes and her contact data are gone; Grace's are untouched
      expect(erased.status()).toBe(200)
      expect(await rowsOf('employee', 'signature_challenges')).toBe(0)
      expect(await rowsOf('employee', 'signature_subjects')).toBe(0)
      expect(await rowsOf('manager', 'signature_challenges')).toBeGreaterThan(0)
      expect(await rowsOf('manager', 'signature_subjects')).toBeGreaterThan(0)

      // THEN: her cell keeps what was signed and how, without her name or her mark
      const cell = await storedSignatureOf(executeQuery, recordId, 'employee_signature')
      expect(cell).toMatchObject({ version: 2, method: 'typed' })
      expect(JSON.stringify(cell)).not.toContain('Ada Lovelace')
      expect(cell?.image ?? '').toBe('')

      // THEN: the evidence file marks her erased, and only her
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()
      const erasedBy = Object.fromEntries(
        (evidence.signers as { name: string; erased: boolean }[]).map((s) => [s.name, s.erased])
      )
      expect(erasedBy).toEqual({ employee: true, manager: false })
      expect(JSON.stringify(evidence)).not.toContain(mailpit.email('ada'))
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-006: the erasure door answers only an admin, only for a signer of that request, and a second erasure adds no event',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed contract
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin(ADMIN)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: a member asks to erase Ada
      await createAuthenticatedMember()
      const byMember = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
        data: { signer: 'employee' },
      })

      // THEN: the door is not found for her
      expect(byMember.status()).toBe(404)

      // WHEN: the admin names a signer the flow does not have, and a request that does not exist
      await signIn(ADMIN)
      const unknownSigner = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
        data: { signer: 'ceo' },
      })
      const unknownRequest = await request.post(
        '/api/signatures/requests/00000000-0000-4000-8000-000000000000/erasures',
        { data: { signer: 'employee' } }
      )

      // THEN: both are not found
      expect([unknownSigner.status(), unknownRequest.status()]).toEqual([404, 404])

      // WHEN: the admin erases Ada twice
      const first = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
        data: { signer: 'employee' },
      })
      const second = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
        data: { signer: 'employee' },
      })

      // THEN: both answer that she is erased, and the log holds one erased event
      expect([first.status(), second.status()]).toEqual([200, 200])
      const events = (
        await (await request.get(`/api/signatures/requests/${requestId}/evidence`)).json()
      ).events as { type: string }[]
      expect(events.filter((event) => event.type === 'erased')).toHaveLength(1)
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-007: a person with an account finds in her data export every signature she gave, her contact data in clear, and none of anyone else',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada has an account under the address the contract sends her link to, and signs it
      await startServerWithSchema(signingApp())
      const ada = { email: mailpit.email('ada'), password: 'Ada-Signs-2026!', name: 'Ada Lovelace' }
      await createAuthenticatedUser(ada)
      await createAuthenticatedAdmin(ADMIN)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: Ada downloads her data export
      await signIn({ email: ada.email, password: ada.password })
      const exported = await request.get('/api/account/export')

      // THEN: it lists her signature on the contract, with what she signed and her address
      expect(exported.status()).toBe(200)
      const body = await exported.json()
      expect(body.signatures).toEqual([
        expect.objectContaining({
          requestId,
          flow: 'employment_contract',
          signer: 'employee',
          table: 'contracts',
          recordId,
          method: 'typed',
          statement: 'I have read and accept the contract "Senior engineer, permanent contract".',
          contact: expect.objectContaining({ email: ada.email }),
        }),
      ])

      // THEN: nothing of Grace's signature is in it
      expect(JSON.stringify(body)).not.toContain(mailpit.email('grace'))
      expect(JSON.stringify(body)).not.toContain('Grace Hopper')
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-008: an inline signature keeps no retention of its own: its evidence file has no deletion date, and purging the record deletes its evidence',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a quote signed inline on its approval page, outside any flow
      await startServerWithSchema(quotesApp)
      await createAuthenticatedAdmin()
      const quoteId = await signQuoteInline(request)
      const requestId = await inlineRequestOf(executeQuery, quoteId)

      // WHEN: its evidence file is read
      const evidence = await request.get(`/api/signatures/requests/${requestId}/evidence`)

      // THEN: it is served, and states neither a deletion date nor a retention basis
      expect(evidence.status()).toBe(200)
      const file = await evidence.json()
      expect(file.request).not.toHaveProperty('keepUntil')
      expect(file.request).not.toHaveProperty('basis')
      expect((await request.get(`/api/signatures/requests/${requestId}/export`)).status()).toBe(200)

      // WHEN: the quote is deleted and purged from the trash
      expect((await request.delete(`/api/tables/quotes/records/${quoteId}`)).status()).toBe(204)
      await request.delete(`/api/tables/quotes/records/${quoteId}?purge=true`)

      // THEN: its evidence is gone with it
      expect(await evidenceStatus(request, requestId)).toBe(404)
      expect(await evidenceRowsOf(executeQuery, requestId)).toEqual({
        requests: 0,
        signers: 0,
        challenges: 0,
        subjects: 0,
        events: 0,
      })
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-009: an inline signature given from an account is in that account export and goes with the account erasure',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Claude, signed in, signs a quote inline
      await startServerWithSchema(quotesApp)
      const claude = await createAuthenticatedUser({
        email: 'claude.rousseau@example.com',
        password: 'Rousseau-Signs-2026!',
        name: 'Claude Rousseau',
      })
      const quoteId = await signQuoteInline(request)
      const requestId = await inlineRequestOf(executeQuery, quoteId)

      // WHEN: Claude downloads her data export
      const body = await (await request.get('/api/account/export')).json()

      // THEN: the quote signature is listed with the field it filled and her identification
      expect(body.signatures).toEqual([
        expect.objectContaining({
          requestId,
          table: 'quotes',
          recordId: quoteId,
          field: 'client_signature',
          statement: QUOTE_STATEMENT,
        }),
      ])

      // WHEN: she deletes her account and the erasure runs
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
        [claude.user.id]
      )
      expect(
        (
          await request.post('/api/account/purge-due', { headers: INTERNAL_SCHEDULER_HEADERS })
        ).status()
      ).toBe(200)

      // THEN: her subject data is gone, the chain records the erasure, and the quote cell no longer names her
      expect(
        Number(
          (
            await executeQuery(
              'SELECT count(*)::int AS n FROM system.signature_subjects WHERE request_id = $1',
              [requestId]
            )
          ).rows[0]?.n
        )
      ).toBe(0)
      const types = (
        await executeQuery(
          'SELECT event_type FROM system.signature_evidence WHERE request_id = $1 ORDER BY seq',
          [requestId]
        )
      ).rows.map((row) => row.event_type)
      expect(types.at(-1)).toBe('erased')
      const cell = (
        await executeQuery('SELECT client_signature FROM quotes WHERE id = $1', [quoteId])
      ).rows[0]?.client_signature
      expect(JSON.stringify(cell)).not.toContain('Claude Rousseau')
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-010: a file step and a table retention purge cannot delete a request evidence before keep',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: contracts kept one day by the table, an automation that deletes or moves a file by key, and a completed contract
      const app = fileStepsApp()
      await startServerWithSchema(app)
      await createAuthenticatedAdmin(ADMIN)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)
      const signedKey = String(
        (await executeQuery('SELECT signed_pdf FROM contracts WHERE id = $1', [recordId])).rows[0]
          ?.signed_pdf
      )
      const download = () =>
        request.get(`/api/buckets/contracts/files/${encodeURIComponent(signedKey)}`)

      // WHEN: the file steps are run on the signed document's key
      await request.post('/api/automations/delete-file/webhook', { data: { key: signedKey } })
      await request.post('/api/automations/move-file/webhook', { data: { key: signedKey } })

      // THEN: the signed document is still where it was
      expect((await download()).status()).toBe(200)

      // WHEN: the contract is archived three days ago and the table's retention sweep runs
      await executeQuery(
        `UPDATE contracts SET archived_on = (CURRENT_DATE - INTERVAL '3 days')::date WHERE id = $1`,
        [recordId]
      )
      const swept = await request.post('/api/internal/tables/retention-due', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(swept.status()).toBe(200)
      expect(
        Number(
          (await executeQuery('SELECT count(*)::int AS n FROM contracts WHERE id = $1', [recordId]))
            .rows[0]?.n
        )
      ).toBe(0)

      // THEN: the request's evidence and its signed document survive the record
      expect(await evidenceStatus(request, requestId)).toBe(200)
      expect((await download()).status()).toBe(200)
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-011: when a signer deletes her account, her flow signature is erased from the evidence and the request files stay until keep',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada, holding an account under her contract address, signed a completed contract
      await startServerWithSchema(signingApp())
      const ada = { email: mailpit.email('ada'), password: 'Ada-Signs-2026!', name: 'Ada Lovelace' }
      const account = await createAuthenticatedUser(ada)
      await createAuthenticatedAdmin(ADMIN)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)
      const signedKey = String(
        (await executeQuery('SELECT signed_pdf FROM contracts WHERE id = $1', [recordId])).rows[0]
          ?.signed_pdf
      )

      // WHEN: Ada deletes her account and the erasure runs
      await signIn({ email: ada.email, password: ada.password })
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
        [account.user.id]
      )
      expect(
        (
          await request.post('/api/account/purge-due', { headers: INTERNAL_SCHEDULER_HEADERS })
        ).status()
      ).toBe(200)

      // THEN: her contact data is gone from the evidence, which records her erasure
      await signIn(ADMIN)
      const subjects = await executeQuery(
        "SELECT count(*)::int AS n FROM system.signature_subjects WHERE signer_id IN (SELECT id FROM system.signature_signers WHERE request_id = $1 AND signer_name = 'employee')",
        [requestId]
      )
      expect(Number(subjects.rows[0]?.n)).toBe(0)
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()
      expect((evidence.events as { type: string }[]).at(-1)?.type).toBe('erased')

      // THEN: the signed document is still there, and the export still carries every file
      expect(
        (
          await request.get(`/api/buckets/contracts/files/${encodeURIComponent(signedKey)}`)
        ).status()
      ).toBe(200)
      expect((await request.get(`/api/signatures/requests/${requestId}/export`)).status()).toBe(200)
    }
  )

  // A run a signer's act started names her by her place in the flow, never by
  // her account, so an erasure reaches it through the signer it erases (DEC-2059).
  test(
    'APP-SIGNATURES-RETENTION-015: when a signer who declined deletes her account, the run her refusal started loses her reason and every other value, and the runs of the other signer and of the request itself stay as they were',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a flow whose sending, signatures and refusals each start a run keeping what it was told
      const events = ACT_EVENTS
      await startServerWithSchema(signingApp({ automations: ACT_AUTOMATIONS }))

      // AND: Grace holds an account under her contract address
      const grace = { email: mailpit.email('grace'), password: 'Grace-Signs-2026!', name: 'Grace' }
      const account = await createAuthenticatedUser(grace)
      await createAuthenticatedAdmin(ADMIN)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      expect((await sendContract(request, recordId)).status()).toBe(200)

      // AND: Ada signs, then Grace declines, saying why
      const reason = 'My lawyer, Maître Laval, asked me to wait.'
      await signThroughLink(browser, await signingLinkFor(mailpit, 'ada'), 'Ada Lovelace')
      const declined = await declineThroughLink(
        browser,
        await signingLinkFor(mailpit, 'grace'),
        reason
      )
      expect(declined.status).toBe(200)

      // AND (control): each act left one run, and the run of the refusal holds the reason
      const runOf = async (event: (typeof events)[number]) => {
        const listed = (await (
          await request.get(`/api/automations/runs?automationName=on-${event}`)
        ).json()) as { runs: ReadonlyArray<{ id: string; status: string }> }
        return listed.runs.filter((run) => run.status === 'completed')
      }
      const detail = async (id: string) =>
        (await (await request.get(`/api/automations/runs/${id}`)).json()) as {
          status: string
          triggerData?: { signature?: { reason?: string } } | null
          valuesErasedAt?: string | null
          steps: ReadonlyArray<{ name: string; status: string; output?: unknown }>
        }
      for (const event of events) {
        await expect.poll(async () => (await runOf(event)).length).toBe(1)
      }
      const [sent, signed, refused] = await Promise.all(
        events.map(async (event) => {
          const { id } = (await runOf(event))[0]!
          return { id, before: await detail(id) }
        })
      )
      expect(refused!.before.triggerData?.signature?.reason).toBe(reason)
      expect(JSON.stringify(refused!.before.steps)).toContain('Maître Laval')

      // WHEN: Grace deletes her account and the erasure runs
      await signIn({ email: grace.email, password: grace.password })
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      const s = sqlFor(activeDialect())
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(account.user.id)}`
      )
      expect(
        (
          await request.post('/api/account/purge-due', { headers: INTERNAL_SCHEDULER_HEADERS })
        ).status()
      ).toBe(200)

      // THEN: the run of her refusal keeps its step and status, and no value
      await signIn(ADMIN)
      const after = await detail(refused!.id)
      expect(after.valuesErasedAt).toEqual(expect.any(String))
      expect(after.triggerData ?? null).toBeNull()
      expect(after.status).toBe('completed')
      expect(after.steps.map((step) => step.name)).toEqual(['keep'])
      expect(JSON.stringify(after)).not.toContain('Maître Laval')

      // AND: the run of the sending and the run of Ada's signature are as they were
      for (const run of [sent!, signed!]) {
        const now = await detail(run.id)
        expect(now.valuesErasedAt ?? null).toBeNull()
        expect(now.triggerData).toEqual(run.before.triggerData)
        expect(now.steps).toEqual(run.before.steps)
      }
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-012: no road deletes the mark of an inline signature: an attach that replaces, a record update that replaces, the bucket route and file steps all leave it',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: quotes with a drawn signature, a receipt attachment, and automations that
      // attach a generated file in place of the receipt, delete a file or move one
      await startServerWithSchema(markRoadsApp)
      await createAuthenticatedAdmin(ADMIN)
      const created = await request.post('/api/tables/quotes/records', {
        data: { fields: { client: 'Atelier Rousseau', total: '4 120 €' } },
      })
      const id = String((await created.json()).id)
      const signed = await request.post(
        `/api/tables/quotes/records/${id}/signatures/client_signature`,
        {
          multipart: {
            consent: 'true',
            method: 'drawn',
            page: 'approve',
            statementDigest: new Bun.CryptoHasher('sha256').update(QUOTE_STATEMENT).digest('hex'),
            image: { name: 'signature.png', mimeType: 'image/png', buffer: PNG },
          },
        }
      )
      expect(signed.status(), await signed.text()).toBe(201)
      const cell = (
        await executeQuery('SELECT client_signature AS cell FROM quotes WHERE id = $1', [id])
      ).rows[0]?.cell
      const mark = String(
        (typeof cell === 'string' ? JSON.parse(cell) : (cell as { image: string })).image
      )
      const markUrl = `/api/buckets/quotes/files/${encodeURIComponent(mark)}`
      expect((await request.get(markUrl)).status()).toBe(200)

      // WHEN: the mark's key is put in the receipt cell (by the record API, if it accepts it),
      // then the receipt is replaced by a record update and by an attach that replaces
      await request.patch(`/api/tables/quotes/records/${id}`, {
        data: { fields: { receipt: mark } },
      })
      const upload = await request.post('/api/buckets/quotes/files', {
        multipart: { file: { name: 'receipt.png', mimeType: 'image/png', buffer: PNG } },
      })
      await request.patch(`/api/tables/quotes/records/${id}`, {
        data: { fields: { receipt: (await upload.json()).key } },
      })
      await executeQuery('UPDATE quotes SET receipt = $1 WHERE id = $2', [mark, id])
      await request.post('/api/automations/reprint-receipt/webhook', { data: { id } })

      // THEN: the mark is still there
      expect((await request.get(markUrl)).status()).toBe(200)

      // WHEN: the bucket route deletes it, and file steps delete and move it
      const deleted = await request.delete(markUrl)
      await request.post('/api/automations/delete-file/webhook', { data: { key: mark } })
      await request.post('/api/automations/move-file/webhook', { data: { key: mark } })

      // THEN: the bucket route answers not found, and the mark is still where it was
      expect(deleted.status()).toBe(404)
      expect((await request.get(markUrl)).status()).toBe(200)
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-013: erasing a signer tells a page open on the record’s table, once, to read it again, by a notice naming neither the record nor the signer, and a second erasure tells it nothing',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      mailpit,
      browser,
    }) => {
      // GIVEN: a contract Ada and Grace both signed
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin(ADMIN)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // AND: Hugo, another admin, has the contracts open on his page
      await createAuthenticatedAdmin({
        email: 'hr-hugo@example.com',
        password: 'Retention-Hugo-2026!',
        name: 'Hugo Reader',
      })
      const stream = await openTableStream(page, 'contracts')

      // WHEN: Nadia erases Grace, the manager, on her request
      await signIn(ADMIN)
      const erased = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
        data: { signer: 'manager' },
      })
      expect(erased.status()).toBe(200)

      // THEN: Hugo's page is told once to read the contracts again
      await expectOneContractsNotice(stream)

      // AND: nothing it received names the record, the signer or Grace
      expect((await stream.frames()).filter((frame) => frame['type'] === 'change')).toEqual([])
      const notice = (await stream.frames()).find((frame) => frame['type'] === 'resync')
      expect(Object.keys(notice ?? {}).sort()).toEqual(['reason', 'table', 'timestamp', 'type'])
      const received = await stream.text()
      for (const trace of ['Grace Hopper', mailpit.email('grace'), requestId]) {
        expect(received).not.toContain(trace)
      }

      // WHEN: Nadia erases Grace again, then retitles the contract
      const again = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
        data: { signer: 'manager' },
      })
      expect(again.status()).toBe(200)
      const retitled = await request.patch(`/api/tables/contracts/records/${recordId}`, {
        data: { fields: { title: 'Employment contract, signed copy' } },
      })
      expect(retitled.status(), await retitled.text()).toBe(200)

      // THEN: the retitle reaches the page as a change, and the second erasure,
      // sent before it on the same stream, told it nothing
      await expect
        .poll(async () => (await stream.frames()).filter((frame) => frame['type'] === 'change'))
        .toHaveLength(1)
      await expectOneContractsNotice(stream)
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-014: a signature captured on a record before its table is renamed under the id its author wrote still goes with the record when it is purged under the new name, and another record keeps its evidence',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two quotes signed inline while the table is called `quotes`:
      // Atelier Rousseau's, then a second one for the same studio
      await startServerWithSchema(quotesApp)
      await createAuthenticatedAdmin()
      const purgedId = await signQuoteInline(request)
      const keptId = await signQuoteInline(request)
      const purgedRequest = await inlineRequestOf(executeQuery, purgedId)
      const keptRequest = await inlineRequestOf(executeQuery, keptId)

      // WHEN: the studio renames the table `estimates`, under the id 1 it wrote,
      // in the table and on its approval page, and the app starts again on the same database
      await startServerWithSchema({
        ...quotesApp,
        tables: (quotesApp.tables ?? []).map((table) =>
          table.id === 1 ? { ...table, name: 'estimates' } : table
        ),
        pages: (quotesApp.pages ?? []).map((page) => ({
          ...page,
          dataSource: { table: 'estimates', mode: 'single' as const, param: 'id' },
        })),
      })

      // THEN (control): both evidence files are still served after the rename
      expect(await evidenceStatus(request, purgedRequest)).toBe(200)
      expect(await evidenceStatus(request, keptRequest)).toBe(200)

      // WHEN: the first quote is deleted and purged from the trash, under the new name
      const deleted = await request.delete(`/api/tables/estimates/records/${purgedId}`)
      expect(deleted.status()).toBe(204)
      await request.delete(`/api/tables/estimates/records/${purgedId}?purge=true`)

      // THEN: its evidence is gone with it, every row of it
      expect(await evidenceStatus(request, purgedRequest)).toBe(404)
      expect(await evidenceRowsOf(executeQuery, purgedRequest)).toEqual({
        requests: 0,
        signers: 0,
        challenges: 0,
        subjects: 0,
        events: 0,
      })

      // AND: the second quote, still in the table, keeps its evidence
      expect(await evidenceStatus(request, keptRequest)).toBe(200)
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-016: should answer the mark of an inline signature to whoever reads its record, and 404 to anyone else signed in',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
      executeQuery,
    }) => {
      const markAt = (key: string) =>
        request.get(`/api/buckets/quotes/files/${encodeURIComponent(key)}`)

      // GIVEN: a quote members read and viewers do not, signed on its page
      await startServerWithSchema(memberQuotesApp)
      await createAuthenticatedAdmin(ADMIN)
      const { id, mark } = await drawOnQuote(request, executeQuery)

      // WHEN: a member who reads the quote asks for its mark
      await signOut()
      await createAuthenticatedMember()

      // THEN: she gets the image
      expect((await markAt(mark)).status()).toBe(200)

      // WHEN: a viewer, for whom the quote does not exist, asks for the same mark
      await signOut()
      await createAuthenticatedViewer()
      expect((await request.get(`/api/tables/quotes/records/${id}`)).status()).toBe(404)
      const refused = await markAt(mark)
      const unknown = await markAt(UNKNOWN_MARK_KEY)

      // THEN: she is answered as for a file the bucket does not hold
      expect(unknown.status()).toBe(404)
      expect(refused.status()).toBe(404)
      expect(await refused.text()).toBe(await unknown.text())
    }
  )

  test(
    'APP-SIGNATURES-RETENTION-017: should give a run someone starts by hand the marks its starter may read, and answer it as for a missing file on the others',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      signOut,
    }) => {
      // GIVEN: quotes administrators alone read, whose marks have a bucket of their own, and an
      // automation members may start that fetches a file by its key
      await startServerWithSchema(fetchMarkApp)
      await createAuthenticatedAdmin(ADMIN)
      const { mark } = await drawOnQuote(request, executeQuery)

      // WHEN: the administrator, who reads the quote, fetches its mark
      // THEN: her run holds the file
      expect(await fetchMark(request, mark)).toMatchObject({ status: 'completed', fetched: true })

      // WHEN: a member, for whom the quote does not exist, fetches it, then a key nothing holds
      await signOut()
      await createAuthenticatedMember()
      const refused = await fetchMark(request, mark)
      const missing = await fetchMark(request, UNKNOWN_MARK_KEY)

      // THEN: both runs answer the same
      expect(missing).toMatchObject({ error: 'Resource not found', fetched: false })
      expect(refused).toEqual(missing)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-RETENTION-REGRESSION: evidence lives exactly as long as declared',
    { tag: ['@regression', '@domain:signatures'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      signIn,
      signOut,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // Boot 1, today: one completed contract, signed by Ada who holds an account, serves 002,
      // 006, 013 (Grace, who holds no account, is erased as a signer), 007 and 011; a second one,
      // which Grace declines once she holds an account, serves 015; and a
      // third contract is sent and never signed; boot 2, past the first one's retention,
      // serves 001 and then 004 (the second expired long before);
      // boot 3, a quote app with every road to a mark, serves 008, 012, 009 then 016;
      // boot 4, quotes administrators alone read, serves 017; boot 5, contracts the table keeps a
      // day, serves 010; boots 6 and 7, the quote app before and after its table is renamed, serve
      // 014; boots 8 and 9, a flow verifying by email, serve 005 then 003
      await startServerWithSchema(signingApp({ automations: ACT_AUTOMATIONS }))
      const ada = { email: mailpit.email('ada'), password: 'Ada-Signs-2026!', name: 'Ada Lovelace' }
      await createAuthenticatedUser(ada)
      await createAuthenticatedAdmin(ADMIN)
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()

      await test.step('APP-SIGNATURES-RETENTION-002: the evidence states its deletion date', async () => {
        const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
        const days = (Date.parse(evidence.request.keepUntil) - Date.parse(status.endedAt)) / DAY
        expect(Math.round(days)).toBe(6 * 365)
      })

      await test.step('APP-SIGNATURES-RETENTION-006: the erasure door is not found for a member', async () => {
        await createAuthenticatedMember()
        const byMember = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
          data: { signer: 'employee' },
        })
        expect(byMember.status()).toBe(404)
        await signIn(ADMIN)
      })

      await test.step('APP-SIGNATURES-RETENTION-013: a signer erasure tells an open page once, naming nothing', async () => {
        await createAuthenticatedAdmin({
          email: 'hr-hugo@example.com',
          password: 'Retention-Hugo-2026!',
          name: 'Hugo Reader',
        })
        const stream = await openTableStream(page, 'contracts')
        await signIn(ADMIN)
        const eraseGrace = () =>
          request.post(`/api/signatures/requests/${requestId}/erasures`, {
            data: { signer: 'manager' },
          })
        expect([(await eraseGrace()).status(), (await eraseGrace()).status()]).toEqual([200, 200])
        await expectOneContractsNotice(stream)
        expect(await stream.text()).not.toContain(mailpit.email('grace'))
        await request.patch(`/api/tables/contracts/records/${recordId}`, {
          data: { fields: { title: 'Employment contract, signed copy' } },
        })
        await expect
          .poll(async () => (await stream.frames()).filter((frame) => frame['type'] === 'change'))
          .toHaveLength(1)
        await expectOneContractsNotice(stream)
      })

      await test.step('APP-SIGNATURES-RETENTION-007: her export lists the signature she gave', async () => {
        await signIn({ email: ada.email, password: ada.password })
        const body = await (await request.get('/api/account/export')).json()
        expect(body.signatures).toEqual([
          expect.objectContaining({
            ...{ requestId, flow: 'employment_contract', signer: 'employee' },
            contact: expect.objectContaining({ email: ada.email }),
          }),
        ])
        await signIn(ADMIN)
      })

      await test.step('APP-SIGNATURES-RETENTION-011: her account erasure erases her, the files stay', async () => {
        const signedKey = String(
          (await executeQuery('SELECT signed_pdf FROM contracts WHERE id = $1', [recordId])).rows[0]
            ?.signed_pdf
        )
        await signIn({ email: ada.email, password: ada.password })
        await request.post('/api/account/delete', { data: { confirm: true } })
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE email = $1`,
          [ada.email]
        )
        await request.post('/api/account/purge-due', { headers: INTERNAL_SCHEDULER_HEADERS })
        await signIn(ADMIN)
        const events = (
          await (await request.get(`/api/signatures/requests/${requestId}/evidence`)).json()
        ).events as { type: string }[]
        expect(events.at(-1)?.type).toBe('erased')
        expect(
          (
            await request.get(`/api/buckets/contracts/files/${encodeURIComponent(signedKey)}`)
          ).status()
        ).toBe(200)
      })

      await test.step('APP-SIGNATURES-RETENTION-015: when a signer who declined deletes her account, the run her refusal started loses her reason and every other value, and the runs of the other signer and of the request itself stay as they were', async () => {
        const grace = {
          email: mailpit.email('grace'),
          password: 'Grace-Signs-2026!',
          name: 'Grace',
        }
        await createAuthenticatedUser(grace)
        await signIn(ADMIN)
        const listed = async (event: (typeof ACT_EVENTS)[number]) =>
          (
            (await (
              await request.get(`/api/automations/runs?automationName=on-${event}`)
            ).json()) as { runs: ReadonlyArray<{ id: string; status: string }> }
          ).runs.filter((run) => run.status === 'completed')
        // The first contract was sent once and signed by both
        await expect.poll(async () => (await listed('signed')).length).toBe(2)
        const earlier = new Set(
          (await Promise.all(ACT_EVENTS.map(listed))).flat().map((run) => run.id)
        )
        const seen = await mailIdsOf(mailpit)
        const refusedRecord = await createContract(request, mailpit, await CONTRACT_PDF())
        expect((await sendContract(request, refusedRecord)).status()).toBe(200)
        const reason = 'My lawyer, Maître Laval, asked me to wait.'
        await signThroughLink(browser, await signingLinkFor(mailpit, 'ada', seen), 'Ada Lovelace')
        const link = await signingLinkFor(mailpit, 'grace', seen)
        expect((await declineThroughLink(browser, link, reason)).status).toBe(200)

        const detail = async (id: string) =>
          (await (await request.get(`/api/automations/runs/${id}`)).json()) as Record<
            string,
            unknown
          > & { readonly steps: ReadonlyArray<{ name: string }> }
        const [sent, signed, refused] = await Promise.all(
          ACT_EVENTS.map(async (event) => {
            const fresh = async () => (await listed(event)).filter((run) => !earlier.has(run.id))
            await expect.poll(async () => (await fresh()).length).toBe(1)
            return detail((await fresh())[0]!.id)
          })
        )
        expect(JSON.stringify(refused!['triggerData'])).toContain('Maître Laval')
        expect(JSON.stringify(refused!.steps)).toContain('Maître Laval')

        await signIn({ email: grace.email, password: grace.password })
        await request.post('/api/account/delete', { data: { confirm: true } })
        const s = sqlFor(activeDialect())
        await executeQuery(
          `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE email = ${lit(grace.email)}`
        )
        await request.post('/api/account/purge-due', { headers: INTERNAL_SCHEDULER_HEADERS })
        await signIn(ADMIN)

        const after = await detail(String(refused!['id']))
        expect(after['valuesErasedAt']).toEqual(expect.any(String))
        expect(after['triggerData'] ?? null).toBeNull()
        expect(after['status']).toBe('completed')
        expect(after.steps.map((step) => step.name)).toEqual(['keep'])
        expect(JSON.stringify(after)).not.toContain('Maître Laval')
        for (const before of [sent!, signed!]) {
          const now = await detail(String(before['id']))
          expect(now['valuesErasedAt'] ?? null).toBeNull()
          expect(now['triggerData']).toEqual(before['triggerData'])
          expect(now.steps).toEqual(before.steps)
        }
      })

      const unsignedRecord = await createContract(request, mailpit, await CONTRACT_PDF())
      const unsigned = String(
        (await (await sendContract(request, unsignedRecord)).json()).output.requestId
      )

      await test.step('APP-SIGNATURES-RETENTION-001: past keep, the evidence is deleted', async () => {
        await restartAt(
          startServerWithSchema,
          signingApp(),
          Date.parse(evidence.request.keepUntil) + DAY
        )
        await signIn(ADMIN)
        await expect
          .poll(() => evidenceStatus(request, requestId), { timeout: 90_000, intervals: [2000] })
          .toBe(404)
      })

      await test.step('APP-SIGNATURES-RETENTION-004: an expired request is kept from its expiry', async () => {
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/signatures/requests/${unsigned}`)).json()).status,
            { timeout: 90_000, intervals: [2000] }
          )
          .toBe('expired')
        const status = await (await request.get(`/api/signatures/requests/${unsigned}`)).json()
        expect(status.endedAt).toBe(status.expiresAt)
        const kept = await (
          await request.get(`/api/signatures/requests/${unsigned}/evidence`)
        ).json()
        expect(
          Math.round((Date.parse(kept.request.keepUntil) - Date.parse(status.expiresAt)) / DAY)
        ).toBe(6 * 365)
      })

      await test.step('APP-SIGNATURES-RETENTION-008: an inline signature follows its record', async () => {
        await startServerWithSchema(memberQuotesApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const quoteId = await signQuoteInline(request)
        const inline = await inlineRequestOf(executeQuery, quoteId)
        await request.delete(`/api/tables/quotes/records/${quoteId}`)
        await request.delete(`/api/tables/quotes/records/${quoteId}?purge=true`)
        expect(await evidenceStatus(request, inline)).toBe(404)
      })

      await test.step('APP-SIGNATURES-RETENTION-012: no road deletes the mark of an inline signature', async () => {
        const created = await request.post('/api/tables/quotes/records', {
          data: { fields: { client: 'Atelier Rousseau', total: '4 120 €' } },
        })
        const id = String((await created.json()).id)
        await request.post(`/api/tables/quotes/records/${id}/signatures/client_signature`, {
          multipart: {
            consent: 'true',
            method: 'drawn',
            page: 'approve',
            statementDigest: new Bun.CryptoHasher('sha256').update(QUOTE_STATEMENT).digest('hex'),
            image: { name: 'signature.png', mimeType: 'image/png', buffer: PNG },
          },
        })
        const cell = (
          await executeQuery('SELECT client_signature AS cell FROM quotes WHERE id = $1', [id])
        ).rows[0]?.cell
        const mark = String(
          (typeof cell === 'string' ? JSON.parse(cell) : (cell as { image: string })).image
        )
        const markUrl = `/api/buckets/quotes/files/${encodeURIComponent(mark)}`
        await request.patch(`/api/tables/quotes/records/${id}`, {
          data: { fields: { receipt: mark } },
        })
        const upload = await request.post('/api/buckets/quotes/files', {
          multipart: { file: { name: 'receipt.png', mimeType: 'image/png', buffer: PNG } },
        })
        await request.patch(`/api/tables/quotes/records/${id}`, {
          data: { fields: { receipt: (await upload.json()).key } },
        })
        await executeQuery('UPDATE quotes SET receipt = $1 WHERE id = $2', [mark, id])
        await request.post('/api/automations/reprint-receipt/webhook', { data: { id } })
        expect((await request.get(markUrl)).status()).toBe(200)
        expect((await request.delete(markUrl)).status()).toBe(404)
        await request.post('/api/automations/delete-file/webhook', { data: { key: mark } })
        await request.post('/api/automations/move-file/webhook', { data: { key: mark } })
        expect((await request.get(markUrl)).status()).toBe(200)
      })

      await test.step('APP-SIGNATURES-RETENTION-009: an inline signature is in the export and goes with the account', async () => {
        const claude = await createAuthenticatedUser({
          email: 'claude.rousseau@example.com',
          password: 'Rousseau-Signs-2026!',
          name: 'Claude Rousseau',
        })
        const quoteId = await signQuoteInline(request)
        const inline = await inlineRequestOf(executeQuery, quoteId)
        const body = await (await request.get('/api/account/export')).json()
        expect(body.signatures).toEqual([
          expect.objectContaining({ requestId: inline, field: 'client_signature' }),
        ])
        await request.post('/api/account/delete', { data: { confirm: true } })
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
          [claude.user.id]
        )
        await request.post('/api/account/purge-due', { headers: INTERNAL_SCHEDULER_HEADERS })
        const types = (
          await executeQuery(
            'SELECT event_type FROM system.signature_evidence WHERE request_id = $1 ORDER BY seq',
            [inline]
          )
        ).rows.map((row) => row.event_type)
        expect(types.at(-1)).toBe('erased')
      })

      await test.step('APP-SIGNATURES-RETENTION-016: a mark opens for the readers of its record', async () => {
        const markAt = (key: string) =>
          request.get(`/api/buckets/quotes/files/${encodeURIComponent(key)}`)
        await signIn(ADMIN)
        const { mark } = await drawOnQuote(request, executeQuery)
        await signOut()
        await createAuthenticatedMember()
        expect((await markAt(mark)).status()).toBe(200)
        await signOut()
        await createAuthenticatedViewer()
        const refused = await markAt(mark)
        expect(refused.status()).toBe(404)
        expect(await refused.text()).toBe(await (await markAt(UNKNOWN_MARK_KEY)).text())
      })

      await test.step('APP-SIGNATURES-RETENTION-017: a run started by hand reads the marks its starter may', async () => {
        await startServerWithSchema(fetchMarkApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const { mark } = await drawOnQuote(request, executeQuery)
        expect(await fetchMark(request, mark)).toMatchObject({ status: 'completed', fetched: true })
        await signOut()
        await createAuthenticatedMember()
        const missing = await fetchMark(request, UNKNOWN_MARK_KEY)
        expect(missing).toMatchObject({ error: 'Resource not found', fetched: false })
        expect(await fetchMark(request, mark)).toEqual(missing)
      })

      await test.step('APP-SIGNATURES-RETENTION-010: no file step or table retention reaches the evidence', async () => {
        await startServerWithSchema(fileStepsApp(), { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const seen = await mailIdsOf(mailpit)
        const contract = await createContract(request, mailpit, await CONTRACT_PDF())
        const kept = await completedRequest(request, mailpit, browser, { recordId: contract, seen })
        const signedKey = String(
          (await executeQuery('SELECT signed_pdf FROM contracts WHERE id = $1', [contract])).rows[0]
            ?.signed_pdf
        )
        await request.post('/api/automations/delete-file/webhook', { data: { key: signedKey } })
        await request.post('/api/automations/move-file/webhook', { data: { key: signedKey } })
        await executeQuery(
          `UPDATE contracts SET archived_on = (CURRENT_DATE - INTERVAL '3 days')::date WHERE id = $1`,
          [contract]
        )
        await request.post('/api/internal/tables/retention-due', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(await evidenceStatus(request, kept)).toBe(200)
        expect(
          (
            await request.get(`/api/buckets/contracts/files/${encodeURIComponent(signedKey)}`)
          ).status()
        ).toBe(200)
      })

      await test.step('APP-SIGNATURES-RETENTION-014: a signature captured before its table is renamed goes with its record purged under the new name', async () => {
        await startServerWithSchema(quotesApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const purgedId = await signQuoteInline(request)
        const keptId = await signQuoteInline(request)
        const purgedRequest = await inlineRequestOf(executeQuery, purgedId)
        const keptRequest = await inlineRequestOf(executeQuery, keptId)
        await startServerWithSchema({
          ...quotesApp,
          tables: (quotesApp.tables ?? []).map((table) =>
            table.id === 1 ? { ...table, name: 'estimates' } : table
          ),
          pages: (quotesApp.pages ?? []).map((page) => ({
            ...page,
            dataSource: { table: 'estimates', mode: 'single' as const, param: 'id' },
          })),
        })
        await signIn(ADMIN)
        expect(await evidenceStatus(request, purgedRequest)).toBe(200)
        expect(await evidenceStatus(request, keptRequest)).toBe(200)
        const deleted = await request.delete(`/api/tables/estimates/records/${purgedId}`)
        expect(deleted.status()).toBe(204)
        await request.delete(`/api/tables/estimates/records/${purgedId}?purge=true`)
        expect(await evidenceStatus(request, purgedRequest)).toBe(404)
        expect(await evidenceRowsOf(executeQuery, purgedRequest)).toEqual({
          requests: 0,
          signers: 0,
          challenges: 0,
          subjects: 0,
          events: 0,
        })
        expect(await evidenceStatus(request, keptRequest)).toBe(200)
      })

      // Boot 8, a flow verifying by email: both signers verify a code and sign; 005 erases Ada,
      // then boot 9, past that request's retention, serves 003
      const verifying = signingApp({ verify: { email: true } })
      await startServerWithSchema(verifying, {
        mode: 'spawn',
        freshDatabase: true,
        env: { SIGNATURE_OTP_SECRET: OTP_SECRET },
      })
      await createAuthenticatedAdmin(ADMIN)
      const seenBeforeVerified = await mailIdsOf(mailpit)
      const verified = await createContract(request, mailpit, await CONTRACT_PDF())
      const verifiedRequest = String(
        (await (await sendContract(request, verified)).json()).output.requestId
      )
      for (const [mailbox, name] of [
        ['ada', 'Ada Lovelace'],
        ['grace', 'Grace Hopper'],
      ] as const) {
        const link = await signingLinkFor(mailpit, mailbox, seenBeforeVerified)
        expect(await signWithEmailCode(browser, mailpit, link, { mailbox, name })).toBe(200)
      }
      const rowsOf = async (signer: string, table: 'signature_subjects' | 'signature_challenges') =>
        Number(
          (
            await executeQuery(
              `SELECT count(*)::int AS n FROM system.${table} WHERE signer_id IN (SELECT id FROM system.signature_signers WHERE request_id = $1 AND signer_name = $2)`,
              [verifiedRequest, signer]
            )
          ).rows[0]?.n
        )

      await test.step('APP-SIGNATURES-RETENTION-005: erasing a signer removes her codes and contact data only', async () => {
        expect(await rowsOf('employee', 'signature_challenges')).toBeGreaterThan(0)
        const erased = await request.post(`/api/signatures/requests/${verifiedRequest}/erasures`, {
          data: { signer: 'employee' },
        })
        expect(erased.status()).toBe(200)
        expect(await rowsOf('employee', 'signature_challenges')).toBe(0)
        expect(await rowsOf('employee', 'signature_subjects')).toBe(0)
        expect(await rowsOf('manager', 'signature_challenges')).toBeGreaterThan(0)
        expect(await rowsOf('manager', 'signature_subjects')).toBeGreaterThan(0)
      })

      await test.step('APP-SIGNATURES-RETENTION-003: past keep, every row of the request goes, codes included', async () => {
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/signatures/requests/${verifiedRequest}`)).json())
                .status,
            { timeout: 30_000 }
          )
          .toBe('completed')
        const keepUntil = Date.parse(
          (await (await request.get(`/api/signatures/requests/${verifiedRequest}/evidence`)).json())
            .request.keepUntil
        )
        await restartAt(startServerWithSchema, verifying, keepUntil + DAY, {
          SIGNATURE_OTP_SECRET: OTP_SECRET,
        })
        await signIn(ADMIN)
        await expect
          .poll(() => evidenceStatus(request, verifiedRequest), {
            timeout: 90_000,
            intervals: [2000],
          })
          .toBe(404)
        expect(await evidenceRowsOf(executeQuery, verifiedRequest)).toEqual({
          requests: 0,
          signers: 0,
          challenges: 0,
          subjects: 0,
          events: 0,
        })
        expect((await request.get(`/api/tables/contracts/records/${verified}`)).status()).toBe(200)
      })
    }
  )
})
