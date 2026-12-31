/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { expect } from '@/specs/fixtures'
import { pdfCorpus } from '@/specs/fixtures/pdf-corpus/corpus'
import { makePdf } from '@/specs/fixtures/pdf-tools'
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'

/**
 * Shared test helpers for the signing spec area (`specs/signatures/`).
 *
 * One HR app every signing criterion boots: a contracts table holding the
 * draft PDF, two signature fields and the engine-written outputs, a signing
 * page at `/sign/:token`, the `employment_contract` flow (Ada the employee,
 * then Grace her manager), and two webhooks that send and withdraw a
 * contract. Options only vary what a criterion is about. The send webhook
 * answers the send step's output (`{ output: { requestId, status } }`), since
 * a webhook's own answer names its run and status only.
 */

/** What a criterion may vary in the HR app. */
export interface SigningAppOptions {
  readonly order?: 'sequential' | 'parallel'
  readonly expires?: string
  /** `verify` of the flow; left out, holding the link is the only check. */
  readonly verify?: { readonly email?: boolean; readonly sms?: SigningSmsOptions }
  /** Extra automations, beside the send and withdraw webhooks. */
  readonly automations?: NonNullable<AppEncoded['automations']>
}

/**
 * Text-message verification for the HR app: the provider the codes go
 * through (the SMS double's `url`, `accountSid` and `authToken`) and the
 * sender. With it the table gains `employee_phone` and `manager_phone`, each
 * signer is texted at hers, and the app declares the `sms-main` connection.
 * Reaching a loopback provider needs `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` on the
 * server, so a criterion boots it spawned with that variable.
 */
export interface SigningSmsOptions {
  readonly url: string
  readonly accountSid: string
  readonly authToken: string
  /** `verify.sms.from`; left out, the flow names no sender. */
  readonly from?: string
}

/** The phones the HR app texts Ada and Grace at, in international format. */
export const SIGNER_PHONES = { ada: '+33639985678', grace: '+33639985432' } as const

/** The `verify` a flow declares for `options`, the SMS half naming the `sms-main` connection. */
const flowVerify = (verify: NonNullable<SigningAppOptions['verify']>) => ({
  ...(verify.email === undefined ? {} : { email: verify.email }),
  ...(verify.sms === undefined
    ? {}
    : {
        sms: {
          connection: 'sms-main',
          ...(verify.sms.from === undefined ? {} : { from: verify.sms.from }),
        },
      }),
})

/** The employment-contract app: one table, one signing page, one flow, two webhooks. */
export const signingApp = (overrides: SigningAppOptions = {}): AppEncoded => ({
  name: 'hr-signing',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'contracts' }],
  tables: [
    {
      id: 1,
      name: 'contracts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'employee_name', type: 'single-line-text' },
        { id: 3, name: 'employee_email', type: 'email' },
        { id: 4, name: 'manager_name', type: 'single-line-text' },
        { id: 5, name: 'manager_email', type: 'email' },
        { id: 6, name: 'draft_pdf', type: 'single-attachment', bucket: 'contracts' },
        { id: 7, name: 'employee_signature', type: 'signature', bucket: 'contracts' },
        { id: 8, name: 'manager_signature', type: 'signature', bucket: 'contracts' },
        { id: 9, name: 'signed_pdf', type: 'single-attachment', bucket: 'contracts' },
        { id: 10, name: 'proof_pdf', type: 'single-attachment', bucket: 'contracts' },
        { id: 11, name: 'signing_status', type: 'single-line-text' },
        ...(overrides.verify?.sms === undefined
          ? []
          : [
              { id: 12, name: 'employee_phone', type: 'phone-number' as const },
              { id: 13, name: 'manager_phone', type: 'phone-number' as const },
            ]),
      ],
    },
  ],
  ...(overrides.verify?.sms === undefined
    ? {}
    : {
        connections: [
          {
            name: 'sms-main',
            type: 'basic' as const,
            provider: 'twilio' as const,
            baseUrl: overrides.verify.sms.url,
            props: {
              username: overrides.verify.sms.accountSid,
              password: overrides.verify.sms.authToken,
            },
          },
        ],
      }),
  pages: [
    {
      name: 'contract_signing',
      path: '/sign/:token',
      components: [{ type: 'text', element: 'h1', content: 'Sign your employment contract' }],
    },
  ],
  signatures: [
    {
      name: 'employment_contract',
      table: 'contracts',
      document: { field: 'draft_pdf' },
      statement: 'I have read and accept the contract "$record.title".',
      order: overrides.order ?? 'sequential',
      ...(overrides.verify === undefined ? {} : { verify: flowVerify(overrides.verify) }),
      expires: overrides.expires ?? '30d',
      surface: { page: 'contract_signing', fields: ['title'] },
      signers: [
        {
          name: 'employee',
          email: '$record.employee_email',
          ...(overrides.verify?.sms === undefined ? {} : { phone: '$record.employee_phone' }),
          displayName: '$record.employee_name',
          field: 'employee_signature',
        },
        {
          name: 'manager',
          email: '$record.manager_email',
          ...(overrides.verify?.sms === undefined ? {} : { phone: '$record.manager_phone' }),
          displayName: '$record.manager_name',
          field: 'manager_signature',
        },
      ],
      output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf', status: 'signing_status' },
      evidence: { keep: '6y', basis: 'legal-obligation' },
    },
  ],
  automations: [
    {
      name: 'send-contract',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'send',
          type: 'signature',
          operator: 'send',
          props: { flow: 'employment_contract', recordId: '{{trigger.data.recordId}}' },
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
    {
      name: 'withdraw-contract',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'withdraw',
          type: 'signature',
          operator: 'cancel',
          props: {
            flow: 'employment_contract',
            recordId: '{{trigger.data.recordId}}',
            reason: '{{trigger.data.reason}}',
          },
        },
      ],
    },
    ...(overrides.automations ?? []),
  ],
})

/** Upload `pdf` and create the contract record for Ada (employee) and Grace (manager). */
export const createContract = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  pdf: Buffer
): Promise<string> => {
  const upload = await request.post('/api/buckets/contracts/files', {
    multipart: { file: { name: 'contract-ada.pdf', mimeType: 'application/pdf', buffer: pdf } },
  })
  expect(upload.status()).toBe(201)
  const created = await request.post('/api/tables/contracts/records', {
    data: {
      fields: {
        title: 'Senior engineer, permanent contract',
        employee_name: 'Ada Lovelace',
        employee_email: mailpit.email('ada'),
        manager_name: 'Grace Hopper',
        manager_email: mailpit.email('grace'),
        draft_pdf: (await upload.json()).key,
      },
    },
  })
  expect(created.status()).toBe(201)
  return String((await created.json()).id)
}

/** The ids of every mail received so far, for a later wait to skip. */
export const mailIdsOf = async (mailpit: MailpitHelper): Promise<readonly string[]> =>
  (await mailpit.getEmails()).map((e) => e.ID)

/**
 * How many mails this criterion received since `seen` (`mailIdsOf`) was read.
 * The catcher is shared by every worker and worktree, so a criterion never
 * empties it: "no mail went out" is "no new mail since".
 */
export const mailsSince = async (
  mailpit: MailpitHelper,
  seen: readonly string[]
): Promise<number> => (await mailpit.getEmails()).filter((e) => !seen.includes(e.ID)).length

/**
 * The server each mailed link points at, by its path: a context a criterion
 * opens with `browser.newContext()` has no base URL of its own, so the
 * session helpers below open a link on the origin its mail named.
 */
const linkOrigins = new Map<string, string>()

/** The signing link the engine mailed to `mailbox`, as a path. */
export const signingLinkFor = async (
  mailpit: MailpitHelper,
  mailbox: string,
  /** Mail ids already read (`mailIdsOf`): the link is taken from a newer mail. */
  seen: readonly string[] = []
): Promise<string> => {
  const email = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === mailpit.email(mailbox) && !seen.includes(e.ID)
  )
  const url = /(https?:\/\/[^\s/]+)?(\/sign\/[A-Za-z0-9_-]{20,})/.exec(email.Text)
  const link = url?.[2]
  expect(link, `no signing link in the mail to ${mailbox}`).toBeDefined()
  if (url?.[1] !== undefined) linkOrigins.set(link as string, url[1])
  return link as string
}

/**
 * Point every link already mailed at `origin`: a restart binds a new port, and
 * a link mailed before it opens on the server that now holds its database.
 */
export const signingLinksServedBy = (origin: string): void => {
  linkOrigins.forEach((_, link) => linkOrigins.set(link, origin))
}

/** A fresh browser context on the server `link` was mailed from. */
export const contextFor = (browser: Browser, link: string): Promise<BrowserContext> => {
  const baseURL = linkOrigins.get(link)
  return browser.newContext(baseURL === undefined ? {} : { baseURL })
}

/** The contract record as stored. */
export const contractRow = async (
  executeQuery: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>,
  id: string
) => (await executeQuery('SELECT signing_status FROM contracts WHERE id = $1', [id])).rows[0]

export const CONTRACT_PDF = () =>
  makePdf([{ text: 'Employment contract: Senior engineer' }, { text: 'Signatures' }])

/** Open `link` in a fresh browser context and sign by typing `name`; the sign answer. */
export const signThroughLink = async (
  browser: Browser,
  link: string,
  name: string
): Promise<{ status: number; body: Record<string, unknown> }> => {
  const context = await contextFor(browser, link)
  try {
    const page = await context.newPage()
    await page.goto(link)
    const signed = await page.request.post('/api/signatures/sign', {
      multipart: { consent: 'true', method: 'typed', typedName: name },
    })
    return { status: signed.status(), body: (await signed.json()) as Record<string, unknown> }
  } finally {
    await context.close()
  }
}

/** The documents of the harness PDF corpus the intake criteria send (`specs/fixtures/pdf-corpus/`). */
export type CorpusName =
  | 'clean-chrome'
  | 'clean-pdf-lib'
  | 'already-signed'
  | 'empty-sig-field'
  | 'encrypted'
  | 'openaction-js'
  | 'objstm-js'
  | 'shadow-attack'
  | 'truncated'

/** The bytes of one file of the harness PDF corpus (`specs/fixtures/pdf-corpus/`). */
export const corpusBytes = (name: CorpusName): Promise<Buffer> => readFile(pdfCorpus(name))

/** Run the `send-contract` webhook for `recordId`; its answer. */
export const sendContract = (request: APIRequestContext, recordId: string) =>
  request.post('/api/automations/send-contract/webhook', { data: { recordId } })

/** Open `link` in a fresh browser context: the signing session it starts, to close when done. */
export const openSigningSession = async (
  browser: Browser,
  link: string
): Promise<{ readonly context: BrowserContext; readonly page: Page }> => {
  const context = await contextFor(browser, link)
  const page = await context.newPage()
  await page.goto(link)
  return { context, page }
}

/** Sign by typing `name` inside an open signing session; the raw answer. */
export const signInSession = (page: Page, name: string) =>
  page.request.post('/api/signatures/sign', {
    multipart: { consent: 'true', method: 'typed', typedName: name },
  })

/** Open `link` in a fresh browser context and decline, with `reason` when given; the decline answer. */
export const declineThroughLink = async (
  browser: Browser,
  link: string,
  reason?: string
): Promise<{ status: number; body: Record<string, unknown> }> => {
  const { context, page } = await openSigningSession(browser, link)
  try {
    const declined = await page.request.post('/api/signatures/decline', {
      data: reason === undefined ? {} : { reason },
    })
    return { status: declined.status(), body: (await declined.json()) as Record<string, unknown> }
  } finally {
    await context.close()
  }
}

/** SHA-256 of `bytes`, lowercase hexadecimal: the fingerprint the request status reports. */
export const sha256Of = (bytes: Uint8Array): string =>
  new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

/** The bytes of a file of the request's export, by its role. */
export const exportFileOf = async (
  request: APIRequestContext,
  requestId: string,
  role: 'frozen-document' | 'signed-document' | 'proof'
): Promise<Buffer> => {
  const exported = await request.get(`/api/signatures/requests/${requestId}/export`)
  expect(exported.status()).toBe(200)
  const files = (
    (await exported.json()) as {
      files: ReadonlyArray<{ role: string; contentBase64: string }>
    }
  ).files
  const file = files.find((entry) => entry.role === role)
  expect(file, `no ${role} in the export of ${requestId}`).toBeDefined()
  return Buffer.from((file as { contentBase64: string }).contentBase64, 'base64')
}

/**
 * What a PDF's bytes say about its structure, read without a parser: how many
 * revisions it carries (one `%%EOF` each), how many object streams, and how
 * many signature fields it declares. Readable as text because a file without
 * object streams keeps every dictionary in the clear.
 */
export const pdfStructureOf = (bytes: Uint8Array) => {
  const text = Buffer.from(bytes).toString('latin1')
  return {
    revisions: (text.match(/%%EOF/g) ?? []).length,
    objectStreams: (text.match(/\/Type\s*\/ObjStm/g) ?? []).length,
    signatureFields: (text.match(/\/FT\s*\/Sig\b/g) ?? []).length,
  }
}

/** The event types of a request's evidence, in chain order. */
export const eventTypesOf = async (
  request: APIRequestContext,
  requestId: string
): Promise<readonly string[]> =>
  (
    (await (await request.get(`/api/signatures/requests/${requestId}/evidence`)).json()) as {
      events: ReadonlyArray<{ type: string }>
    }
  ).events.map((event) => event.type)

/** The stored signature cell of `field` on contract `id`, parsed: JSONB on PostgreSQL, JSON text on SQLite. */
export const storedSignatureOf = async (
  executeQuery: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>,
  id: string,
  field: 'employee_signature' | 'manager_signature'
): Promise<Record<string, unknown> | null> => {
  const value = (await executeQuery(`SELECT ${field} AS cell FROM contracts WHERE id = $1`, [id]))
    .rows[0]?.cell
  if (value === null || value === undefined) return null
  return (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>
}

/**
 * Send Ada's contract, let Ada then Grace sign it, and return the request id
 * once completed. A contract given as `{ recordId, seen }` skips the mails in
 * `seen` (`mailIdsOf`, read before it was created): the links of contracts
 * sent earlier in the same criterion.
 */
export const completedRequest = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  browser: Browser,
  contract: string | { readonly recordId: string; readonly seen: readonly string[] }
): Promise<string> => {
  const { recordId, seen } =
    typeof contract === 'string' ? { recordId: contract, seen: [] as readonly string[] } : contract
  const sent = await request.post('/api/automations/send-contract/webhook', { data: { recordId } })
  const requestId = String((await sent.json()).output.requestId)
  await signThroughLink(browser, await signingLinkFor(mailpit, 'ada', seen), 'Ada Lovelace')
  await signThroughLink(browser, await signingLinkFor(mailpit, 'grace', seen), 'Grace Hopper')
  await expect
    .poll(
      async () =>
        (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
      { timeout: 30_000 }
    )
    .toBe('completed')
  return requestId
}
