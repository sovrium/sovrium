/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { findAutomationRunsByName, findRunSteps } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  makeTestPdf,
  pdfDataUri,
  startAssetProject,
  writeAssetProject,
} from '@/specs/fixtures/documents'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitEmail } from '@/specs/fixtures/email'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for email/send templates and attachments
 *
 * User Story: US-AUTOMATIONS-ACTIONS-EMAIL-TEMPLATE-ATTACHMENTS
 *
 * The delivered message is read back from Mailpit — its HTML part, its text
 * part, its attachments — so a spec proves what the RECIPIENT receives, not
 * what the step reported. The escaping of the existing inline `body` is
 * specified in the sibling email story; here a value always reaches the
 * message through a template's `data`.
 */

/** What Mailpit reports for each attachment of a message. */
interface MailpitAttachment {
  readonly FileName: string
  readonly ContentType: string
  readonly Size: number
}

const attachmentsOf = (email: MailpitEmail): readonly MailpitAttachment[] =>
  (email as MailpitEmail & { readonly Attachments?: readonly MailpitAttachment[] }).Attachments ??
  []

/** One `email/send` automation per `[name, props]`, triggered by a webhook. */
const mailApp = (
  automations: readonly (readonly [string, Record<string, unknown>])[]
): AppEncoded =>
  ({
    name: 'billing-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'library' }, { name: 'templates' }],
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text' },
          { id: 2, name: 'pdf', type: 'single-attachment', bucket: 'library' },
        ],
      },
    ],
    automations: automations.map(([name, props]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.to}}',
            subject: 'Your invoice {{trigger.data.number}}',
            ...props,
          },
        },
      ],
    })),
  }) as AppEncoded

const INVOICE = { number: 'INV-2026-0042', customer: 'Acme SARL', total: '1 250.00 EUR' }

/** The email-safe layout a designer writes: inline styles and a layout table. */
const STYLED_TEMPLATE =
  '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#0f172a">' +
  '<tr><td style="color:#ffffff;padding:24px;font-family:Arial,sans-serif">' +
  'Invoice {{invoice.number}} for {{invoice.customer}}' +
  '</td></tr></table>'

/** Six binary megabytes: three such files (18 MB) exceed the 15 MB attachment limit, two (12 MB) do not. */
const SIX_MB = 6 * 1024 * 1024

/** A valid PDF padded with trailing whitespace to exactly `size` bytes. */
const paddedPdf = (size: number): Buffer => {
  const pdf = makeTestPdf(['Signed contract — Atelier Dupont'])
  return Buffer.concat([pdf, Buffer.alloc(size - pdf.length, 0x20)])
}

/** Upload into a bucket and return the key. */
const upload = async (
  request: APIRequestContext,
  file: {
    readonly bucket: string
    readonly name: string
    readonly mimeType: string
    readonly bytes: Buffer
  }
): Promise<string> => {
  const { bucket, name, mimeType, bytes } = file
  const response = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: { file: { name, mimeType, buffer: bytes } },
  })
  expect(response.status()).toBe(201)
  return (await response.json()).key
}

/** A one-step email config in YAML with the given prop lines. */
const emailConfig = (propsLines: readonly string[]): string =>
  [
    'name: billing-app',
    'automations:',
    '  - name: mail-invoice',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: mail',
    '        type: email',
    '        operator: send',
    '        props:',
    "          to: 'accounts@example.com'",
    "          subject: 'Your invoice'",
    ...propsLines,
  ].join('\n')

/**
 * A welcome letter declared once as a named action template. Its inline body
 * reads the `$event` variable; the guest's name reaches it through `data`.
 */
const WELCOME_LETTER = {
  name: 'welcome-letter',
  variables: { email: 'guest@example.com', guest: 'our guest', event: 'the summit' },
  action: {
    name: 'welcome',
    type: 'email',
    operator: 'send',
    props: {
      to: '$email',
      subject: 'Welcome to $event',
      template: { inline: '<p>Welcome to $event, {{guest.name}}.</p>' },
      data: { guest: { name: '$guest' } },
    },
  },
}

/** An automation that calls the welcome letter with the webhook's guest. */
const SEND_WELCOME = {
  name: 'send-welcome',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'sendWelcome',
      type: 'ref',
      $ref: 'welcome-letter',
      $vars: {
        email: '{{trigger.data.email}}',
        guest: '{{trigger.data.name}}',
        event: '{{trigger.data.event}}',
      },
    },
  ],
}

/**
 * The welcome letter started by hand: an admin's AI client reaches the
 * template through this manual automation, since a template is never a tool.
 */
const WELCOME_BY_HAND = {
  name: 'welcome-by-hand',
  description: 'Send the summit welcome letter to a guest.',
  trigger: { type: 'manual', requiredRole: 'admin' },
  actions: [{ ...SEND_WELCOME.actions[0], name: 'sendByHand' }],
}

/** One call of the welcome letter, as a path or a loop names it. */
const callLetter = (name: string, vars: Readonly<Record<string, string>>) => ({
  name,
  type: 'ref',
  $ref: 'welcome-letter',
  $vars: vars,
})

/**
 * An automation that calls the welcome letter from the branch a delegation's
 * lead takes and once for each attendee of a loop, each call passing the event
 * through `$vars`.
 */
const WELCOME_DELEGATION = {
  name: 'welcome-delegation',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'byRole',
      type: 'path',
      operator: 'branch',
      props: {
        mode: 'first-match',
        paths: [
          {
            name: 'speaker',
            condition: {
              conditions: [
                { field: '{{trigger.data.role}}', operator: 'equals', value: 'speaker' },
              ],
            },
            actions: [
              callLetter('welcomeSpeaker', {
                email: '{{trigger.data.lead.email}}',
                guest: '{{trigger.data.lead.name}}',
                event: '{{trigger.data.event}} (speaker track)',
              }),
            ],
          },
          {
            name: 'organiser',
            condition: {
              conditions: [
                {
                  field: '{{trigger.data.role}}',
                  operator: 'equals',
                  value: 'organiser',
                },
              ],
            },
            actions: [
              callLetter('welcomeOrganiser', {
                email: '{{trigger.data.lead.email}}',
                guest: '{{trigger.data.lead.name}}',
                event: '{{trigger.data.event}} (organisers)',
              }),
            ],
          },
        ],
      },
    },
    {
      name: 'eachAttendee',
      type: 'loop',
      operator: 'each',
      props: {
        items: '{{trigger.data.attendees}}',
        actions: [
          callLetter('welcomeAttendee', {
            email: '{{loop.item.email}}',
            guest: '{{loop.item.name}}',
            event: '{{trigger.data.event}}',
          }),
        ],
      },
    },
  ],
}

/** An app with the welcome letter and the automations that call it added. */
const withWelcome = (app: AppEncoded): AppEncoded =>
  ({
    ...app,
    actions: [WELCOME_LETTER],
    automations: [...(app.automations ?? []), SEND_WELCOME, WELCOME_DELEGATION],
  }) as AppEncoded

/** A manual automation any member may start, whose one step mails with `props` (022). */
const handMail = (name: string, props: Record<string, unknown>) => ({
  name,
  trigger: { type: 'manual', label: name, requiredRole: 'member' },
  actions: [
    {
      name: 'mail',
      type: 'email',
      operator: 'send',
      props: { to: '{{trigger.data.to}}', subject: '{{trigger.data.subject}}', ...props },
    },
  ],
})

/** The Friday workshop's invite step. */
const workshopInvite = (name: string) => ({
  name,
  type: 'calendar',
  operator: 'exportIcs',
  props: {
    title: 'Config workshop',
    start: '2026-12-04T13:00:00.000Z',
    end: '2026-12-04T14:00:00.000Z',
    timezone: 'Europe/Paris',
    uid: 'workshop-1204@atelier.example',
  },
})

/** A mail step attaching `attachments` to the workshop invitation. */
const workshopMail = (attachments: readonly unknown[], to = '{{trigger.data.to}}') => ({
  name: 'mail',
  type: 'email',
  operator: 'send',
  props: {
    to,
    subject: 'Your invitation',
    body: '<p>The invite is attached.</p>',
    attachments,
  },
})

test.describe('US-AUTOMATIONS-ACTIONS-EMAIL-TEMPLATE-ATTACHMENTS: Email template attachments', () => {
  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-009: An inline template filled from data becomes the HTML body of the delivered message',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An invoice email written as an inline template over `data`
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: {
                inline:
                  '<h1>Invoice {{invoice.number}}</h1><p>{{invoice.customer}} owes {{invoice.total}}.</p>',
              },
              data: { invoice: '{{trigger.data.invoice}}' },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('accounts')

      // WHEN: The invoice email is sent
      const response = await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, number: INVOICE.number, invoice: INVOICE },
      })

      // THEN: The recipient's HTML part is the filled template
      expect(response.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.Subject).toBe('Your invoice INV-2026-0042')
      expect(email.HTML).toContain('<h1>Invoice INV-2026-0042</h1>')
      expect(email.HTML).toContain('Acme SARL owes 1 250.00 EUR.')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-010: A value from data that contains a link or markup is shown as text in a templated message',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A templated email whose customer name comes from a public form
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: {
                inline: '<p>Hello {{invoice.customer}},</p><p>Your invoice is attached.</p>',
              },
              data: { invoice: '{{trigger.data.invoice}}' },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('victim')

      // WHEN: The name carries a phishing link and a tracking pixel
      await request.post('/api/automations/mail-invoice/webhook', {
        data: {
          to,
          number: '1',
          invoice: {
            customer:
              '<a href="https://pay.evil.example/login">Pay now</a><img src="https://track.evil.example/p.gif">',
          },
        },
      })

      // THEN: The markup is printed as text — no working link, no image
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.HTML).toContain('&lt;a href=')
      expect(email.HTML).not.toContain('href="https://pay.evil.example/login"')
      expect(email.HTML).not.toContain('src="https://track.evil.example/p.gif"')
      expect(email.HTML).toContain('Your invoice is attached.')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-011: A template read from assets keeps its inline style and table layout attributes in the delivered message',
    { tag: ['@spec', '@domain:automations'] },
    async ({ mailpit, storage }) => {
      // GIVEN: A project shipping its invoice email layout as a private asset
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'templates/invoice-email.html' }],
          automations: [
            {
              name: 'mail-invoice',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'mail',
                  type: 'email',
                  operator: 'send',
                  props: {
                    to: '{{trigger.data.to}}',
                    subject: 'Your invoice',
                    template: { asset: 'templates/invoice-email.html' },
                    data: { invoice: '{{trigger.data.invoice}}' },
                  },
                },
              ],
            },
          ],
        },
        { 'templates/invoice-email.html': STYLED_TEMPLATE }
      )
      const server = await startAssetProject(project, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
      })
      const to = mailpit.email('accounts')

      try {
        // WHEN: The invoice email is sent
        const response = await fetch(`${server.url}/api/automations/mail-invoice/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to, invoice: INVOICE }),
        })
        expect(response.status).toBe(200)

        // THEN: The operator's layout survives: inline styles and the layout
        // table's attributes reach the recipient, filled with the data
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        expect(email.HTML).toContain('background-color:#0f172a')
        expect(email.HTML).toMatch(/style="[^"]*padding:\s*24px/)
        expect(email.HTML).toContain('cellpadding="0"')
        expect(email.HTML).toContain('Invoice INV-2026-0042 for Acme SARL')
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-012: A template read from a bucket loses its inline style but keeps its text and structure',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The same layout uploaded into a bucket, where anyone allowed to
      // write to it could have replaced it
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
              data: { invoice: '{{trigger.data.invoice}}' },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const templateKey = await upload(request, {
        bucket: 'templates',
        name: 'invoice-email.html',
        mimeType: 'text/html',
        bytes: Buffer.from(STYLED_TEMPLATE),
      })
      const to = mailpit.email('accounts')

      // WHEN: The invoice email is sent from it
      const response = await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, number: '1', templateKey, invoice: INVOICE },
      })

      // THEN: The text and the table arrive; the inline styles do not
      expect(response.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.HTML).toContain('Invoice INV-2026-0042 for Acme SARL')
      expect(email.HTML).toContain('<table')
      expect(email.HTML).not.toContain('style=')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-013: text renders the plain-text part of the message from the same data',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An HTML template with its own hand-written plain-text part
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: { inline: '<h1>Invoice {{invoice.number}}</h1>' },
              text: { inline: 'Invoice {{invoice.number}} — {{invoice.customer}} & partners' },
              data: { invoice: '{{trigger.data.invoice}}' },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('accounts')

      // WHEN: The email is sent
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, number: '1', invoice: INVOICE },
      })

      // THEN: The plain-text part is the rendered text template, unescaped
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.Text.trim()).toBe('Invoice INV-2026-0042 — Acme SARL & partners')
      expect(email.HTML).toContain('<h1>Invoice INV-2026-0042</h1>')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-014: A file produced by a previous step is attached under its filename and content type with its full size',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An automation that stores the invoice PDF, then mails it
      const invoicePdf = makeTestPdf(['Invoice INV-2026-0042'])
      await startServerWithSchema({
        name: 'billing-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'mail-invoice',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'storeInvoice',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.pdf}}',
                  path: 'invoices/INV-2026-0042.pdf',
                  contentType: 'application/pdf',
                },
              },
              {
                name: 'mail',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.to}}',
                  subject: 'Your invoice',
                  body: '<p>Please find your invoice attached.</p>',
                  attachments: [{ step: 'storeInvoice' }],
                },
              },
            ],
          },
        ],
      } as AppEncoded)
      await createAuthenticatedAdmin()
      const to = mailpit.email('accounts')

      // WHEN: The automation runs
      const response = await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, pdf: pdfDataUri(['Invoice INV-2026-0042']) },
      })

      // THEN: The message carries the PDF whole, named and typed as stored
      expect(response.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      const attachments = await mailpit.getEmailById(email.ID).then(attachmentsOf)
      expect(attachments).toHaveLength(1)
      expect(attachments[0]?.FileName).toBe('INV-2026-0042.pdf')
      expect(attachments[0]?.ContentType).toBe('application/pdf')
      expect(attachments[0]?.Size).toBe(invoicePdf.length)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-015: A file in a bucket and the file in a record attachment field are attached alongside each other',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The standing terms in the library, and an invoice record whose
      // PDF is attached to it
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              body: '<p>Your invoice and our terms are attached.</p>',
              attachments: [
                { record: { table: 'invoices', id: '{{trigger.data.id}}', field: 'pdf' } },
                { key: '{{trigger.data.terms}}', bucket: 'library' },
              ],
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const terms = await upload(request, {
        bucket: 'library',
        name: 'terms-2026.pdf',
        mimeType: 'application/pdf',
        bytes: makeTestPdf(['Terms']),
      })
      const invoiceKey = await upload(request, {
        bucket: 'library',
        name: 'INV-2026-0042.pdf',
        mimeType: 'application/pdf',
        bytes: makeTestPdf(['Invoice']),
      })
      const created = await request.post('/api/tables/invoices/records', {
        data: { number: 'INV-2026-0042', pdf: invoiceKey },
      })
      const id = String((await created.json()).id)
      const to = mailpit.email('accounts')

      // WHEN: The email is sent
      const response = await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, number: 'INV-2026-0042', id, terms },
      })

      // THEN: Both files arrive, in the declared order
      expect(response.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      const names = (await mailpit.getEmailById(email.ID).then(attachmentsOf)).map(
        (a) => a.FileName
      )
      expect(names).toEqual(['INV-2026-0042.pdf', 'terms-2026.pdf'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-016: An attachment that cannot be read fails the step and no message is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An email attaching a readable file and one that does not exist
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              body: '<p>Your documents are attached.</p>',
              attachments: [
                { key: '{{trigger.data.terms}}', bucket: 'library' },
                { key: 'invoices/never-generated.pdf', bucket: 'library' },
              ],
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const terms = await upload(request, {
        bucket: 'library',
        name: 'terms.pdf',
        mimeType: 'application/pdf',
        bytes: makeTestPdf(['Terms']),
      })
      const to = mailpit.email('accounts')

      // WHEN: The email is sent
      const response = await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, number: '1', terms },
      })

      // THEN: The step fails naming the missing file…
      expect(response.status()).toBe(500)
      const run = await request
        .get(`/api/automations/runs/${(await response.json()).id}`)
        .then((r) => r.json())
      expect(run.steps.find((s: { name: string }) => s.name === 'mail')?.status).toBe('failed')
      expect(String(run.error)).toContain('invoices/never-generated.pdf')

      // AND: …and nothing was sent — not even a message with only the terms
      const received = (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === to)
      expect(received).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-017: A step setting both body and template or data without template is refused by validate',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Two ambiguous steps, and a correct one as the control
      const both = await createTempConfigFile(
        emailConfig([
          "          body: '<p>Invoice</p>'",
          "          template: { inline: '<p>Invoice</p>' }",
        ]),
        'yaml'
      )
      const dataOnly = await createTempConfigFile(
        emailConfig(["          body: '<p>Invoice</p>'", "          data: { number: 'INV-1' }"]),
        'yaml'
      )
      const correct = await createTempConfigFile(
        emailConfig([
          "          template: { inline: '<p>Invoice {{number}}</p>' }",
          "          data: { number: 'INV-1' }",
        ]),
        'yaml'
      )

      try {
        // WHEN: Each is validated
        const refusedBoth = await captureCliCommand('validate', [both])
        const refusedData = await captureCliCommand('validate', [dataOnly])
        const accepted = await captureCliCommand('validate', [correct])

        // THEN: The two ambiguous steps are refused, each naming the rule…
        expect(refusedBoth.exitCode).not.toBe(0)
        expect(`${refusedBoth.stdout}\n${refusedBoth.stderr}`).toContain(
          'exactly one of `body` and `template`'
        )
        expect(refusedData.exitCode).not.toBe(0)
        expect(`${refusedData.stdout}\n${refusedData.stderr}`).toContain('require `template`')

        // AND: …while the correct one validates (the control)
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(both)
        await cleanupTempConfigFile(dataOnly)
        await cleanupTempConfigFile(correct)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-018: An inline template keeps its inline style like an asset template while the same layout read from a bucket loses it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The same styled layout written inline in the config, and
      // uploaded into a bucket that any bucket writer could replace
      await startServerWithSchema(
        mailApp([
          [
            'mail-inline',
            {
              template: { inline: STYLED_TEMPLATE },
              data: { invoice: '{{trigger.data.invoice}}' },
            },
          ],
          [
            'mail-stored',
            {
              template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
              data: { invoice: '{{trigger.data.invoice}}' },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const templateKey = await upload(request, {
        bucket: 'templates',
        name: 'invoice-email.html',
        mimeType: 'text/html',
        bytes: Buffer.from(STYLED_TEMPLATE),
      })
      const inlineTo = mailpit.email('inline')
      const storedTo = mailpit.email('stored')

      // WHEN: Both are sent — the inline one with a customer name that tries
      // to bring its own styling
      await request.post('/api/automations/mail-inline/webhook', {
        data: {
          to: inlineTo,
          number: '1',
          invoice: { ...INVOICE, customer: '<span style="font-size:72px">Acme SARL</span>' },
        },
      })
      await request.post('/api/automations/mail-stored/webhook', {
        data: { to: storedTo, number: '1', templateKey, invoice: INVOICE },
      })

      // THEN: The inline layout arrives with its styles and table attributes…
      const inline = await mailpit.waitForEmail((e) => e.To[0]?.Address === inlineTo)
      expect(inline.HTML).toContain('background-color:#0f172a')
      expect(inline.HTML).toMatch(/style="[^"]*padding:\s*24px/)
      expect(inline.HTML).toContain('cellpadding="0"')

      // AND: …while the value from data is still printed as text, not styling
      expect(inline.HTML).toContain('&lt;span')
      expect(inline.HTML).not.toContain('<span style="font-size:72px">')

      // AND: …and the same layout from the bucket loses its styles (the contrast)
      const stored = await mailpit.waitForEmail((e) => e.To[0]?.Address === storedTo)
      expect(stored.HTML).toContain('Invoice INV-2026-0042 for Acme SARL')
      expect(stored.HTML).not.toContain('style=')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-019: Attachments adding up to more than 15 MB fail the step with an error naming the limit and no message is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      test.setTimeout(120_000)

      // GIVEN: Three 6 MB scans of a signed contract — each well under any
      // per-file limit, 18 MB together — and a mail attaching all three, plus
      // one attaching two of them (12 MB) as the control
      const scans = ['contract-part-1.pdf', 'contract-part-2.pdf', 'contract-part-3.pdf']
      const allThree = ['part1', 'part2', 'part3'].map((part) => ({
        key: `{{trigger.data.${part}}}`,
        bucket: 'library',
      }))
      await startServerWithSchema({
        ...mailApp([
          ['mail-full-contract', { body: '<p>Your signed contract.</p>', attachments: allThree }],
          [
            'mail-two-parts',
            { body: '<p>The first two parts.</p>', attachments: allThree.slice(0, 2) },
          ],
        ]),
        buckets: [{ name: 'library', maxFileSize: 10 * 1024 * 1024 }, { name: 'templates' }],
      } as AppEncoded)
      await createAuthenticatedAdmin()
      const [part1, part2, part3] = await Promise.all(
        scans.map((name) =>
          upload(request, {
            bucket: 'library',
            name,
            mimeType: 'application/pdf',
            bytes: paddedPdf(SIX_MB),
          })
        )
      )
      const keys = { part1, part2, part3 }
      const to = mailpit.email('client')
      const controlTo = mailpit.email('control')

      // WHEN: The 18 MB mail is sent
      const response = await request.post('/api/automations/mail-full-contract/webhook', {
        data: { to, number: '1', ...keys },
      })

      // THEN: The step fails with an error naming the 15 MB limit…
      expect(response.status()).toBe(500)
      const run = await request
        .get(`/api/automations/runs/${(await response.json()).id}`)
        .then((r) => r.json())
      expect(run.steps.find((s: { name: string }) => s.name === 'mail')?.status).toBe('failed')
      expect(String(run.error)).toContain('15 MB')

      // AND: …nothing reached the client, not even part of the contract
      expect((await mailpit.getEmails()).filter((e) => e.To[0]?.Address === to)).toHaveLength(0)

      // AND: 12 MB of the same files is delivered whole (the control: the
      // limit is the total, and these files are attachable)
      const control = await request.post('/api/automations/mail-two-parts/webhook', {
        data: { to: controlTo, number: '1', ...keys },
      })
      expect(control.status()).toBe(200)
      const delivered = await mailpit.waitForEmail((e) => e.To[0]?.Address === controlTo)
      const attached = await mailpit.getEmailById(delivered.ID).then(attachmentsOf)
      expect(attached.map((a) => a.FileName)).toEqual(scans.slice(0, 2))
      expect(attached.every((a) => a.Size === SIX_MB)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-020: An inline template inside a named action template renders its name variables whether an automation calls it or an AI client invokes it over MCP',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      mailpit,
    }) => {
      // GIVEN: A welcome letter declared once as a named action template —
      // its inline body reads the `$event` variable — called by a webhook
      // automation and by a manual one an admin's AI client may start (a
      // template itself is never an MCP tool)
      await startServerWithSchema(
        {
          name: 'summit',
          auth: MCP_AUTH,
          actions: [WELCOME_LETTER],
          automations: [SEND_WELCOME, WELCOME_BY_HAND],
        } as AppEncoded,
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))
      const byAutomation = mailpit.email('lyon-guest')
      const byMcp = mailpit.email('bordeaux-guest')

      // WHEN: The automation sends the letter for the Lyon forum…
      const response = await request.post('/api/automations/send-welcome/webhook', {
        data: { email: byAutomation, name: 'Alice Martin', event: 'Lyon Forum 2026' },
      })
      expect(response.status()).toBe(200)

      // …and an AI client sends it for Bordeaux, through the manual automation
      const result = await mcpClient.callTool('summit_automation_welcome-by-hand', {
        email: byMcp,
        name: 'Chloé Garnier',
        event: 'Bordeaux Days 2026',
      })
      expect(result.isError).not.toBe(true)

      // THEN: Each letter's body carries the event its caller passed, beside
      // the guest's name that reached it through `data` (the positive control),
      // under a subject whose own `$event` was always filled
      const lyon = await mailpit.waitForEmail((e) => e.To[0]?.Address === byAutomation)
      expect(lyon.Subject).toBe('Welcome to Lyon Forum 2026')
      expect(lyon.HTML).toContain('Alice Martin')

      const bordeaux = await mailpit.waitForEmail((e) => e.To[0]?.Address === byMcp)
      expect(bordeaux.Subject).toBe('Welcome to Bordeaux Days 2026')
      expect(bordeaux.HTML).toContain('Chloé Garnier')
      expect(bordeaux.HTML).toContain('Welcome to Bordeaux Days 2026, Chloé Garnier.')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-021: An inline template inside a named action template renders its name variables when the template is called from a path branch or a loop body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The welcome letter called twice by one automation — once from
      // the branch a speaker takes, once for each attendee of a loop — each
      // call passing the event through `$vars`
      await startServerWithSchema({
        name: 'summit',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        actions: [WELCOME_LETTER],
        automations: [WELCOME_DELEGATION],
      } as AppEncoded)
      await createAuthenticatedAdmin()
      const speaker = mailpit.email('nantes-speaker')
      const attendee = mailpit.email('nantes-attendee')

      // WHEN: A delegation led by a speaker registers for the Nantes summit
      const response = await request.post('/api/automations/welcome-delegation/webhook', {
        data: {
          role: 'speaker',
          event: 'Nantes Summit 2026',
          lead: { email: speaker, name: 'Inès Moreau' },
          attendees: [{ email: attendee, name: 'Hugo Lefèvre' }],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: Both letters' bodies carry the event their call passed, beside
      // the guest's name that reached them through `data` (the positive
      // control) and under a subject whose own `$event` was always filled
      const fromBranch = await mailpit.waitForEmail((e) => e.To[0]?.Address === speaker)
      expect(fromBranch.Subject).toBe('Welcome to Nantes Summit 2026 (speaker track)')
      expect(fromBranch.HTML).toContain('Inès Moreau')
      expect(fromBranch.HTML).toContain(
        'Welcome to Nantes Summit 2026 (speaker track), Inès Moreau.'
      )

      const fromLoop = await mailpit.waitForEmail((e) => e.To[0]?.Address === attendee)
      expect(fromLoop.Subject).toBe('Welcome to Nantes Summit 2026')
      expect(fromLoop.HTML).toContain('Hugo Lefèvre')
      expect(fromLoop.HTML).toContain('Welcome to Nantes Summit 2026, Hugo Lefèvre.')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-022: A run someone started by hand mails no file a table field stores, as an attachment or as its template, named by key, and a key nothing holds fails alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      mailpit,
    }) => {
      // GIVEN: the billing office, where an invoice's PDF is attached to its
      // record in `library`, and two tools any member may start by hand: one
      // mails a document by its key, one mails a message laid out by a template
      // named by its key
      await startServerWithSchema({
        ...mailApp([]),
        automations: [
          handMail('mail-document', {
            body: 'Please find the document attached.',
            attachments: [{ key: '{{trigger.data.key}}', bucket: 'library' }],
          }),
          handMail('mail-layout', {
            template: { key: '{{trigger.data.key}}', bucket: '{{trigger.data.bucket}}' },
            data: { invoice: INVOICE },
          }),
        ],
      } as AppEncoded)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const invoicePdf = await upload(request, {
        bucket: 'library',
        name: 'INV-2026-0042.pdf',
        mimeType: 'application/pdf',
        bytes: makeTestPdf(['Invoice INV-2026-0042 — Acme SARL — 1 250.00 EUR']),
      })
      const layout = await upload(request, {
        bucket: 'templates',
        name: 'invoice-email.html',
        mimeType: 'text/html',
        bytes: Buffer.from(STYLED_TEMPLATE),
      })
      const created = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'INV-2026-0042', pdf: invoicePdf } },
      })
      expect(created.status()).toBe(201)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
      const to = mailpit.email('nadia-outside')
      const start = async (automation: string, data: Record<string, unknown>) => {
        const response = await request.post(`/api/automations/${automation}/trigger`, {
          data: { to, ...data },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { status: string; error?: string }
        return { status: body.status, error: body.error }
      }

      // WHEN: she mails herself the invoice's PDF by its key, then a key nothing holds
      const attached = await start('mail-document', { subject: 'attached', key: invoicePdf })
      const attachedMissing = await start('mail-document', {
        subject: 'attached-missing',
        key: 'library/nothing-here.pdf',
      })

      // AND: she mails herself a message laid out by the invoice's PDF, then by a key nothing holds
      const laidOut = await start('mail-layout', {
        subject: 'laid-out',
        key: invoicePdf,
        bucket: 'library',
      })
      const laidOutMissing = await start('mail-layout', {
        subject: 'laid-out-missing',
        key: 'library/nothing-here.html',
        bucket: 'library',
      })

      // THEN: the four runs fail with Resource not found, word for word alike
      expect(attached).toEqual({ status: 'failed', error: 'Resource not found' })
      for (const run of [attachedMissing, laidOut, laidOutMissing]) expect(run).toEqual(attached)

      // WHEN (control): she mails herself a message laid out by the shared
      // invoice template, in a bucket no field stores into
      const control = await start('mail-layout', {
        subject: 'control',
        key: layout,
        bucket: 'templates',
      })

      // THEN (control): that message is delivered, and it is the only one she received
      expect(control.status).toBe('completed')
      const delivered = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === to && e.Subject === 'control'
      )
      expect(delivered.HTML).toContain('Invoice INV-2026-0042 for Acme SARL')
      const received = (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === to)
      expect(received.map((e) => e.Subject)).toEqual(['control'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-023: A calendar invite a previous step built is attached when named by its step or by its file template, inside a loop too, and the run history shows it by key and filename',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, executeQuery }) => {
      // GIVEN: the workshop office, which mails an invite for the Friday
      // workshop three ways: naming the invite step, naming its file through a
      // template, and once per guest inside a loop
      const manual = { type: 'manual', label: 'Send the invite', requiredRole: 'admin' }
      await startServerWithSchema({
        name: 'workshop-office',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'invite-by-step',
            trigger: manual,
            actions: [workshopInvite('invite'), workshopMail([{ step: 'invite' }])],
          },
          {
            name: 'invite-by-template',
            trigger: manual,
            actions: [workshopInvite('invite'), workshopMail(['{{steps.invite.file}}'])],
          },
          {
            name: 'invite-each-guest',
            trigger: manual,
            actions: [
              {
                name: 'eachGuest',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.guests}}',
                  actions: [
                    workshopInvite('invite'),
                    workshopMail([{ step: 'invite' }], '{{loop.item}}'),
                  ],
                },
              },
            ],
          },
        ],
      } as AppEncoded)
      await createAuthenticatedAdmin({ email: 'claire@atelier.example', password: 'Pass123!' })
      const start = async (automation: string, data: Record<string, unknown>) => {
        const response = await request.post(`/api/automations/${automation}/trigger`, { data })
        expect(response.status()).toBe(200)
        return ((await response.json()) as { status: string; error?: string }).status
      }
      const inviteOf = async (to: string) => {
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        const attachments = await mailpit.getEmailById(email.ID).then(attachmentsOf)
        expect(attachments).toHaveLength(1)
        return attachments[0]
      }

      // WHEN: the invite is mailed by naming its step
      const byStep = mailpit.email('by-step')
      expect(await start('invite-by-step', { to: byStep })).toBe('completed')

      // THEN: the message carries the invite as a calendar file
      const stepInvite = await inviteOf(byStep)
      expect(stepInvite?.FileName).toBe('invite.ics')
      expect(stepInvite?.ContentType).toMatch(/^text\/calendar/)

      // WHEN: the invite is mailed by naming its file through a template
      const byTemplate = mailpit.email('by-template')
      expect(await start('invite-by-template', { to: byTemplate })).toBe('completed')

      // THEN: the message carries the same invite…
      expect((await inviteOf(byTemplate))?.FileName).toBe('invite.ics')

      // …and the run history shows the attached file by its key and filename,
      // never as the text "[object Object]"
      const [run] = await findAutomationRunsByName(executeQuery, 'invite-by-template')
      const steps = await findRunSteps(executeQuery, String(run?.id))
      const parse = (value: unknown): unknown =>
        typeof value === 'string' ? JSON.parse(value) : value
      const built = parse(steps.find((step) => step.actionName === 'invite')?.output) as {
        readonly file: { readonly key: string }
      }
      const recorded = parse(steps.find((step) => step.actionName === 'mail')?.input) as {
        readonly attachments: readonly unknown[]
      }
      expect(JSON.stringify(recorded)).not.toContain('[object Object]')
      expect(recorded.attachments).toEqual([
        expect.objectContaining({ key: built.file.key, filename: 'invite.ics' }),
      ])

      // WHEN: the loop mails one invite to each of two guests
      const guests = [mailpit.email('guest-amel'), mailpit.email('guest-bruno')]
      expect(await start('invite-each-guest', { guests })).toBe('completed')

      // THEN: each guest receives the invite
      for (const guest of guests) expect((await inviteOf(guest))?.FileName).toBe('invite.ics')
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-REGRESSION-3: A developer mails a client a templated message with a plain-text part and two attached documents and data cannot add markup',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mailpit,
      storage,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      test.setTimeout(180_000)
      await startServerWithSchema({
        ...withWelcome(
          mailApp([
            [
              'mail-invoice',
              {
                template: {
                  inline: '<h1>Invoice {{invoice.number}}</h1><p>Hello {{invoice.customer}}</p>',
                },
                text: { inline: 'Invoice {{invoice.number}} — {{invoice.customer}}' },
                data: { invoice: '{{trigger.data.invoice}}' },
                attachments: [
                  { record: { table: 'invoices', id: '{{trigger.data.id}}', field: 'pdf' } },
                  { key: '{{trigger.data.terms}}', bucket: 'library' },
                ],
              },
            ],
            [
              'mail-stored-template',
              {
                template: { key: '{{trigger.data.templateKey}}', bucket: 'templates' },
                data: { invoice: '{{trigger.data.invoice}}' },
              },
            ],
            [
              'mail-broken-attachment',
              {
                body: '<p>Documents attached.</p>',
                attachments: [{ key: 'invoices/missing.pdf', bucket: 'library' }],
              },
            ],
            [
              'mail-inline-styled',
              {
                template: { inline: STYLED_TEMPLATE },
                data: { invoice: '{{trigger.data.invoice}}' },
              },
            ],
            [
              'mail-oversized',
              {
                body: '<p>Your signed contract.</p>',
                attachments: ['part1', 'part2', 'part3'].map((part) => ({
                  key: `{{trigger.data.${part}}}`,
                  bucket: 'library',
                })),
              },
            ],
          ])
        ),
        buckets: [{ name: 'library', maxFileSize: 10 * 1024 * 1024 }, { name: 'templates' }],
      } as AppEncoded)
      await createAuthenticatedAdmin()
      const termsBytes = makeTestPdf(['Terms'])
      const terms = await upload(request, {
        bucket: 'library',
        name: 'terms-2026.pdf',
        mimeType: 'application/pdf',
        bytes: termsBytes,
      })
      const invoiceKey = await upload(request, {
        bucket: 'library',
        name: 'INV-2026-0042.pdf',
        mimeType: 'application/pdf',
        bytes: makeTestPdf(['Invoice']),
      })
      const created = await request.post('/api/tables/invoices/records', {
        data: { number: 'INV-2026-0042', pdf: invoiceKey },
      })
      const id = String((await created.json()).id)
      const to = mailpit.email('accounts')
      await request.post('/api/automations/mail-invoice/webhook', {
        data: {
          to,
          number: INVOICE.number,
          id,
          terms,
          invoice: { ...INVOICE, customer: '<a href="https://pay.evil.example">Acme</a>' },
        },
      })
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-009: An inline template filled from data becomes the HTML body of the delivered message', async () => {
        expect(email.HTML).toContain('<h1>Invoice INV-2026-0042</h1>')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-010: A value from data that contains a link or markup is shown as text in a templated message', async () => {
        expect(email.HTML).toContain('&lt;a href=')
        expect(email.HTML).not.toContain('href="https://pay.evil.example"')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-013: text renders the plain-text part of the message from the same data', async () => {
        expect(email.Text.trim()).toBe(
          'Invoice INV-2026-0042 — <a href="https://pay.evil.example">Acme</a>'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-014: A file produced by a previous step is attached under its filename and content type with its full size', async () => {
        const attachments = await mailpit.getEmailById(email.ID).then(attachmentsOf)
        const termsAttachment = attachments.find((a) => a.FileName === 'terms-2026.pdf')
        expect(termsAttachment?.ContentType).toBe('application/pdf')
        expect(termsAttachment?.Size).toBe(termsBytes.length)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-015: A file in a bucket and the file in a record attachment field are attached alongside each other', async () => {
        const names = (await mailpit.getEmailById(email.ID).then(attachmentsOf)).map(
          (a) => a.FileName
        )
        expect(names).toEqual(['INV-2026-0042.pdf', 'terms-2026.pdf'])
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-012: A template read from a bucket loses its inline style but keeps its text and structure', async () => {
        const templateKey = await upload(request, {
          bucket: 'templates',
          name: 'invoice-email.html',
          mimeType: 'text/html',
          bytes: Buffer.from(STYLED_TEMPLATE),
        })
        const storedTo = mailpit.email('stored')
        await request.post('/api/automations/mail-stored-template/webhook', {
          data: { to: storedTo, number: '1', templateKey, invoice: INVOICE },
        })
        const stored = await mailpit.waitForEmail((e) => e.To[0]?.Address === storedTo)
        expect(stored.HTML).toContain('Invoice INV-2026-0042 for Acme SARL')
        expect(stored.HTML).not.toContain('style=')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-016: An attachment that cannot be read fails the step and no message is sent', async () => {
        const brokenTo = mailpit.email('broken')
        const response = await request.post('/api/automations/mail-broken-attachment/webhook', {
          data: { to: brokenTo, number: '1' },
        })
        expect(response.status()).toBe(500)
        expect(
          (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === brokenTo)
        ).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-017: A step setting both body and template or data without template is refused by validate', async () => {
        const both = await createTempConfigFile(
          [
            'name: billing-app',
            'automations:',
            '  - name: mail-invoice',
            '    trigger: { type: webhook, method: POST }',
            '    actions:',
            '      - name: mail',
            '        type: email',
            '        operator: send',
            '        props:',
            "          to: 'accounts@example.com'",
            "          subject: 'Your invoice'",
            "          body: '<p>Invoice</p>'",
            "          template: { inline: '<p>Invoice</p>' }",
          ].join('\n'),
          'yaml'
        )
        try {
          expect((await captureCliCommand('validate', [both])).exitCode).not.toBe(0)
        } finally {
          await cleanupTempConfigFile(both)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-018: An inline template keeps its inline style like an asset template while the same layout read from a bucket loses it', async () => {
        const inlineTo = mailpit.email('inline')
        await request.post('/api/automations/mail-inline-styled/webhook', {
          data: { to: inlineTo, number: '1', invoice: INVOICE },
        })
        const inline = await mailpit.waitForEmail((e) => e.To[0]?.Address === inlineTo)
        expect(inline.HTML).toContain('background-color:#0f172a')
        expect(inline.HTML).toContain('cellpadding="0"')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-019: Attachments adding up to more than 15 MB fail the step with an error naming the limit and no message is sent', async () => {
        const [part1, part2, part3] = await Promise.all(
          ['contract-part-1.pdf', 'contract-part-2.pdf', 'contract-part-3.pdf'].map((name) =>
            upload(request, {
              bucket: 'library',
              name,
              mimeType: 'application/pdf',
              bytes: paddedPdf(SIX_MB),
            })
          )
        )
        const oversizedTo = mailpit.email('oversized')
        const response = await request.post('/api/automations/mail-oversized/webhook', {
          data: { to: oversizedTo, number: '1', part1, part2, part3 },
        })
        expect(response.status()).toBe(500)
        const run = await request
          .get(`/api/automations/runs/${(await response.json()).id}`)
          .then((r) => r.json())
        expect(String(run.error)).toContain('15 MB')
        expect(
          (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === oversizedTo)
        ).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-011: A template read from assets keeps its inline style and table layout attributes in the delivered message', async () => {
        const project = await writeAssetProject(
          {
            name: 'billing-app',
            assets: [{ path: 'templates/invoice-email.html' }],
            automations: [
              {
                name: 'mail-invoice',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'mail',
                    type: 'email',
                    operator: 'send',
                    props: {
                      to: '{{trigger.data.to}}',
                      subject: 'Your invoice',
                      template: { asset: 'templates/invoice-email.html' },
                      data: { invoice: '{{trigger.data.invoice}}' },
                    },
                  },
                ],
              },
            ],
          },
          { 'templates/invoice-email.html': STYLED_TEMPLATE }
        )
        const server = await startAssetProject(project, {
          ...mailpit.getSmtpEnv(),
          ...storage.getEnv(),
        })
        const assetTo = mailpit.email('asset')
        try {
          await fetch(`${server.url}/api/automations/mail-invoice/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: assetTo, invoice: INVOICE }),
          })
          const styled = await mailpit.waitForEmail((e) => e.To[0]?.Address === assetTo)
          expect(styled.HTML).toContain('background-color:#0f172a')
          expect(styled.HTML).toContain('cellpadding="0"')
        } finally {
          await server.cleanup()
          await project.cleanup()
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-020: An inline template inside a named action template renders its name variables whether an automation calls it or an AI client invokes it over MCP', async () => {
        const guest = mailpit.email('welcome-guest')
        await request.post('/api/automations/send-welcome/webhook', {
          data: { email: guest, name: 'Alice Martin', event: 'Lyon Forum 2026' },
        })
        const letter = await mailpit.waitForEmail((e) => e.To[0]?.Address === guest)
        expect(letter.HTML).toContain('Welcome to Lyon Forum 2026, Alice Martin.')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-021: An inline template inside a named action template renders its name variables when the template is called from a path branch or a loop body', async () => {
        const lead = mailpit.email('delegation-lead')
        const attendee = mailpit.email('delegation-attendee')
        await request.post('/api/automations/welcome-delegation/webhook', {
          data: {
            role: 'organiser',
            event: 'Lille Meetup 2026',
            lead: { email: lead, name: 'Paul Girard' },
            attendees: [{ email: attendee, name: 'Léa Fontaine' }],
          },
        })
        const fromBranch = await mailpit.waitForEmail((e) => e.To[0]?.Address === lead)
        expect(fromBranch.HTML).toContain('Welcome to Lille Meetup 2026 (organisers), Paul Girard.')
        const fromLoop = await mailpit.waitForEmail((e) => e.To[0]?.Address === attendee)
        expect(fromLoop.HTML).toContain('Welcome to Lille Meetup 2026, Léa Fontaine.')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-022: A run someone started by hand mails no file a table field stores, as an attachment or as its template, named by key, and a key nothing holds fails alike', async () => {
        // GIVEN: the billing office, where an invoice's PDF is attached to its
        // record in `library`, and two tools any member may start by hand: one
        // mails a document by its key, one mails a message laid out by a template
        // named by its key
        await startServerWithSchema(
          {
            ...mailApp([]),
            automations: [
              handMail('mail-document', {
                body: 'Please find the document attached.',
                attachments: [{ key: '{{trigger.data.key}}', bucket: 'library' }],
              }),
              handMail('mail-layout', {
                template: { key: '{{trigger.data.key}}', bucket: '{{trigger.data.bucket}}' },
                data: { invoice: INVOICE },
              }),
            ],
          } as AppEncoded,
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        const invoicePdf = await upload(request, {
          bucket: 'library',
          name: 'INV-2026-0042.pdf',
          mimeType: 'application/pdf',
          bytes: makeTestPdf(['Invoice INV-2026-0042 — Acme SARL — 1 250.00 EUR']),
        })
        const layout = await upload(request, {
          bucket: 'templates',
          name: 'invoice-email.html',
          mimeType: 'text/html',
          bytes: Buffer.from(STYLED_TEMPLATE),
        })
        const created = await request.post('/api/tables/invoices/records', {
          data: { fields: { number: 'INV-2026-0042', pdf: invoicePdf } },
        })
        expect(created.status()).toBe(201)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        const to = mailpit.email('nadia-outside')
        const start = async (automation: string, data: Record<string, unknown>) => {
          const response = await request.post(`/api/automations/${automation}/trigger`, {
            data: { to, ...data },
          })
          expect(response.status()).toBe(200)
          const body = (await response.json()) as { status: string; error?: string }
          return { status: body.status, error: body.error }
        }

        // WHEN: she mails herself the invoice's PDF by its key, then a key nothing holds
        const attached = await start('mail-document', { subject: 'attached', key: invoicePdf })
        const attachedMissing = await start('mail-document', {
          subject: 'attached-missing',
          key: 'library/nothing-here.pdf',
        })

        // AND: she mails herself a message laid out by the invoice's PDF, then by a key nothing holds
        const laidOut = await start('mail-layout', {
          subject: 'laid-out',
          key: invoicePdf,
          bucket: 'library',
        })
        const laidOutMissing = await start('mail-layout', {
          subject: 'laid-out-missing',
          key: 'library/nothing-here.html',
          bucket: 'library',
        })

        // THEN: the four runs fail with Resource not found, word for word alike
        expect(attached).toEqual({ status: 'failed', error: 'Resource not found' })
        for (const run of [attachedMissing, laidOut, laidOutMissing]) expect(run).toEqual(attached)

        // WHEN (control): she mails herself a message laid out by the shared
        // invoice template, in a bucket no field stores into
        const control = await start('mail-layout', {
          subject: 'control',
          key: layout,
          bucket: 'templates',
        })

        // THEN (control): that message is delivered, and it is the only one she received
        expect(control.status).toBe('completed')
        const delivered = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === to && e.Subject === 'control'
        )
        expect(delivered.HTML).toContain('Invoice INV-2026-0042 for Acme SARL')
        const received = (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === to)
        expect(received.map((e) => e.Subject)).toEqual(['control'])
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-023: A calendar invite a previous step built is attached when named by its step or by its file template, inside a loop too, and the run history shows it by key and filename', async () => {
        // GIVEN: the workshop office, which mails an invite for the Friday
        // workshop three ways: naming the invite step, naming its file through a
        // template, and once per guest inside a loop
        const manual = { type: 'manual', label: 'Send the invite', requiredRole: 'admin' }
        await startServerWithSchema(
          {
            name: 'workshop-office',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'invite-by-step',
                trigger: manual,
                actions: [workshopInvite('invite'), workshopMail([{ step: 'invite' }])],
              },
              {
                name: 'invite-by-template',
                trigger: manual,
                actions: [workshopInvite('invite'), workshopMail(['{{steps.invite.file}}'])],
              },
              {
                name: 'invite-each-guest',
                trigger: manual,
                actions: [
                  {
                    name: 'eachGuest',
                    type: 'loop',
                    operator: 'each',
                    props: {
                      items: '{{trigger.data.guests}}',
                      actions: [
                        workshopInvite('invite'),
                        workshopMail([{ step: 'invite' }], '{{loop.item}}'),
                      ],
                    },
                  },
                ],
              },
            ],
          } as AppEncoded,
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'claire@atelier.example', password: 'Pass123!' })
        const start = async (automation: string, data: Record<string, unknown>) => {
          const response = await request.post(`/api/automations/${automation}/trigger`, { data })
          expect(response.status()).toBe(200)
          return ((await response.json()) as { status: string; error?: string }).status
        }
        const inviteOf = async (to: string) => {
          const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
          const attachments = await mailpit.getEmailById(email.ID).then(attachmentsOf)
          expect(attachments).toHaveLength(1)
          return attachments[0]
        }

        // WHEN: the invite is mailed by naming its step
        const byStep = mailpit.email('by-step')
        expect(await start('invite-by-step', { to: byStep })).toBe('completed')

        // THEN: the message carries the invite as a calendar file
        const stepInvite = await inviteOf(byStep)
        expect(stepInvite?.FileName).toBe('invite.ics')
        expect(stepInvite?.ContentType).toMatch(/^text\/calendar/)

        // WHEN: the invite is mailed by naming its file through a template
        const byTemplate = mailpit.email('by-template')
        expect(await start('invite-by-template', { to: byTemplate })).toBe('completed')

        // THEN: the message carries the same invite…
        expect((await inviteOf(byTemplate))?.FileName).toBe('invite.ics')

        // …and the run history shows the attached file by its key and filename,
        // never as the text "[object Object]"
        const [run] = await findAutomationRunsByName(executeQuery, 'invite-by-template')
        const steps = await findRunSteps(executeQuery, String(run?.id))
        const parse = (value: unknown): unknown =>
          typeof value === 'string' ? JSON.parse(value) : value
        const built = parse(steps.find((step) => step.actionName === 'invite')?.output) as {
          readonly file: { readonly key: string }
        }
        const recorded = parse(steps.find((step) => step.actionName === 'mail')?.input) as {
          readonly attachments: readonly unknown[]
        }
        expect(JSON.stringify(recorded)).not.toContain('[object Object]')
        expect(recorded.attachments).toEqual([
          expect.objectContaining({ key: built.file.key, filename: 'invite.ics' }),
        ])

        // WHEN: the loop mails one invite to each of two guests
        const guests = [mailpit.email('guest-amel'), mailpit.email('guest-bruno')]
        expect(await start('invite-each-guest', { guests })).toBe('completed')

        // THEN: each guest receives the invite
        for (const guest of guests) expect((await inviteOf(guest))?.FileName).toBe('invite.ics')
      })
    }
  )
})
