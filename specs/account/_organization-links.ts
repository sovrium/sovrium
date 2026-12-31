/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer } from 'node:http'
import { expect } from '@/specs/fixtures'
import { makePdf } from '@/specs/fixtures/pdf-tools'
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ScenePerson } from '@/specs/fixtures/organizations'

/**
 * The print shop of `specs/account/organization-closing.spec.ts`: an app
 * whose customers hand out links. What each link still opens once their
 * organisation is closed is what criteria -021 to -026 are about.
 *
 * - `agreements` are sent to one signer by mail, who is reminded every hour;
 *   the office sends one for any shop too, by a call of its own services;
 *   an automation serving every organisation logs each change of status for the
 *   office, and one inside the organisation waits for a cancelled agreement;
 * - `projects` tells the shop's own accounts tool of each new record;
 * - `posters` is a public bucket, `documents` one whose links are signed;
 * - `print-order` is a form whose answer its author changes by a private link.
 */

const MEMBERS = {
  read: ['admin', 'member'],
  create: ['admin', 'member'],
  update: ['admin', 'member'],
  delete: ['admin', 'member'],
} as const

const STAFF = {
  read: ['admin'],
  create: ['admin'],
  update: ['admin'],
  delete: ['admin'],
} as const

/** A signed-in person starts it, and is given back what its steps made. */
const STARTED_BY_HER = {
  type: 'webhook',
  method: 'POST',
  auth: { type: 'session' },
} as const

const OFFICE_SECRET = 'print-office-secret-2026'

/** The call by which the office's own services have an agreement sent. */
export const BY_THE_OFFICE = { Authorization: `Bearer ${OFFICE_SECRET}` }

const SEND_THE_AGREEMENT = {
  name: 'send',
  type: 'signature',
  operator: 'send',
  props: { flow: 'agreement', recordId: '{{trigger.data.agreement}}' },
} as const

/** The print shop, telling `accountsUrl` of each new project when one is given. */
export const printShop = (accountsUrl?: string): AppEncoded => ({
  name: 'print-shop',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    organizations: { creation: 'members', sharedTables: ['office_log'] },
  },
  buckets: [
    {
      name: 'documents',
      permissions: {
        upload: 'authenticated',
        download: 'authenticated',
        sign: 'authenticated',
        signUpload: 'authenticated',
        delete: 'authenticated',
      },
    },
    { name: 'posters', public: true, permissions: { upload: 'authenticated' } },
  ],
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      ...(accountsUrl === undefined
        ? {}
        : {
            webhooks: [
              { name: 'to-accounts', url: accountsUrl, events: ['create'], enabled: true },
            ],
          }),
      permissions: MEMBERS,
    },
    {
      id: 2,
      name: 'agreements',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'signer_name', type: 'single-line-text' },
        { id: 3, name: 'signer_email', type: 'email' },
        { id: 4, name: 'draft', type: 'single-attachment', bucket: 'documents' },
        { id: 5, name: 'signature', type: 'signature', bucket: 'documents' },
        { id: 6, name: 'signed', type: 'single-attachment', bucket: 'documents' },
        { id: 7, name: 'proof', type: 'single-attachment', bucket: 'documents' },
        { id: 8, name: 'signing_status', type: 'single-line-text' },
      ],
      permissions: MEMBERS,
    },
    {
      id: 3,
      name: 'orders',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: MEMBERS,
    },
    {
      id: 4,
      name: 'office_log',
      fields: [{ id: 1, name: 'line', type: 'single-line-text', required: true }],
      permissions: STAFF,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'print-order',
      title: 'Order a print',
      access: { require: ['admin', 'member'] },
      submitTo: { table: 'orders' },
      editAfterSubmit: { window: '48h' },
      fields: [{ kind: 'table-field', column: 'title', required: true }],
    },
  ],
  pages: [
    {
      name: 'signing',
      path: '/sign/:token',
      components: [{ type: 'text', element: 'h1', content: 'Sign the agreement' }],
    },
  ],
  signatures: [
    {
      name: 'agreement',
      table: 'agreements',
      document: { field: 'draft' },
      statement: 'I have read and accept "$record.title".',
      expires: '30d',
      reminders: { every: '1h', max: 2 },
      surface: { page: 'signing', fields: ['title'] },
      signers: [
        {
          name: 'customer',
          email: '$record.signer_email',
          displayName: '$record.signer_name',
          field: 'signature',
        },
      ],
      output: { signedFile: 'signed', proofFile: 'proof', status: 'signing_status' },
      evidence: { keep: '6y', basis: 'legal-obligation' },
    },
  ],
  automations: [
    {
      name: 'send-agreement',
      trigger: STARTED_BY_HER,
      actions: [
        SEND_THE_AGREEMENT,
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { requestId: '{{steps.send.requestId}}' } },
        },
      ],
    },
    {
      name: 'send-for-a-shop',
      organizations: 'all',
      trigger: {
        type: 'webhook',
        method: 'POST',
        auth: { type: 'bearer', token: OFFICE_SECRET },
      },
      actions: [SEND_THE_AGREEMENT],
    },
    {
      name: 'withdraw-agreement',
      trigger: STARTED_BY_HER,
      actions: [
        {
          name: 'withdraw',
          type: 'signature',
          operator: 'cancel',
          props: {
            flow: 'agreement',
            recordId: '{{trigger.data.agreement}}',
            reason: 'The print was ordered elsewhere.',
          },
        },
      ],
    },
    {
      name: 'tell-the-office',
      organizations: 'all',
      trigger: { type: 'record', table: 'agreements', events: ['update'] },
      actions: [
        {
          name: 'log',
          type: 'record',
          operator: 'create',
          props: {
            table: 'office_log',
            data: {
              line: '{{trigger.data.record.signing_status}}: {{trigger.data.record.title}}',
            },
          },
        },
      ],
    },
    {
      name: 'plan-another',
      trigger: { type: 'signature', flow: 'agreement', event: 'cancelled' },
      actions: [
        {
          name: 'plan',
          type: 'record',
          operator: 'create',
          props: { table: 'projects', data: { name: 'Again: {{trigger.record.title}}' } },
        },
      ],
    },
  ],
})

// ─── Signing ───────────────────────────────────────────────────────────────

/** An agreement sent to be signed: its record, its request, and whose mailbox got the link. */
export interface SentAgreement {
  readonly recordId: string
  readonly requestId: string
  readonly mailbox: string
}

/** An agreement to file: what it is called, and whose mailbox its signer reads. */
interface AgreementToSign {
  readonly title: string
  readonly mailbox: string
}

/** File an agreement in the person's organisation, sent to nobody yet; its record id. */
export const fileAgreement = async (
  { request }: ScenePerson,
  mailpit: MailpitHelper,
  { title, mailbox }: AgreementToSign
): Promise<string> => {
  const draft = await request.post('/api/buckets/documents/files', {
    multipart: {
      file: {
        name: 'agreement.pdf',
        mimeType: 'application/pdf',
        buffer: await makePdf([{ text: `Agreement: ${title}` }]),
      },
    },
  })
  expect(draft.status(), await draft.text()).toBe(201)
  const { key } = (await draft.json()) as { readonly key: string }
  const filed = await request.post('/api/tables/agreements/records', {
    data: {
      fields: {
        title,
        signer_name: 'Ada Lovelace',
        signer_email: mailpit.email(mailbox),
        draft: key,
      },
    },
  })
  expect(filed.status(), await filed.text()).toBe(201)
  return String(((await filed.json()) as { readonly id: string }).id)
}

/** File an agreement in the person's organisation and send it to `mailbox`. */
export const sendAgreement = async (
  person: ScenePerson,
  mailpit: MailpitHelper,
  agreement: AgreementToSign
): Promise<SentAgreement> => {
  const { request } = person
  const recordId = await fileAgreement(person, mailpit, agreement)
  const sent = await request.post('/api/automations/send-agreement/webhook', {
    data: { agreement: recordId },
  })
  expect(sent.status(), await sent.text()).toBe(200)
  const { requestId } = (await sent.json()) as { readonly requestId: string }
  return { recordId, requestId, mailbox: agreement.mailbox }
}

/** The address of the signed copy mailed to `mailbox`, as a path. */
export const signedCopyFor = async (
  mailpit: MailpitHelper,
  mailbox: string,
  /** Mail ids already read (`mailIdsOf`): the copy is taken from a newer mail. */
  seen: readonly string[] = []
): Promise<string> => {
  const mail = await mailpit.waitForEmail(
    (email) =>
      !seen.includes(email.ID) &&
      email.To[0]?.Address === mailpit.email(mailbox) &&
      email.Subject.includes('your signed document')
  )
  const path = /\/api\/signatures\/deliveries\/[\w-]{43}\/signed\.pdf/.exec(mail.Text)?.[0]
  expect(path, `no signed copy in the mail to ${mailbox}`).toBeDefined()
  return path as string
}

// ─── The accounts tool ─────────────────────────────────────────────────────

/** The shop's own accounts tool: it hears of each project, when it is up. */
export interface AccountsTool {
  readonly url: string
  /** What it accepted, each message as the text it came in. */
  readonly accepted: () => readonly string[]
  readonly comeBack: () => void
  readonly stop: () => Promise<void>
}

/**
 * Start the accounts tool, down until told otherwise. While down it asks for
 * ten minutes, longer than a delivery waits in the server, so each is parked.
 */
export const startAccountsTool = async (): Promise<AccountsTool> => {
  const accepted: string[] = []
  const state = { up: false }
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      if (state.up) accepted.push(Buffer.concat(chunks).toString('utf8'))
      response.writeHead(state.up ? 200 : 503, state.up ? {} : { 'Retry-After': '600' })
      response.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('it did not start')
  return {
    url: `http://127.0.0.1:${address.port}/projects`,
    accepted: () => [...accepted],
    comeBack: () => {
      state.up = true
    },
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
