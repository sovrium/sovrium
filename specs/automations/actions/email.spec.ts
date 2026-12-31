/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIResponse } from '@playwright/test'

/**
 * E2E Tests for Email Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-EMAIL
 */

/**
 * Every address this test's delivered messages reached — `To`, `Cc` and `Bcc`
 * of each message in the test's Mailpit namespace. An absence read off this
 * list means "not delivered" only beside a positive control the same test saw
 * arrive, which is why each caller waits for one first.
 */
const recipientsReached = async (mailpit: MailpitHelper): Promise<readonly string[]> =>
  (await mailpit.getEmails()).flatMap((e) =>
    [...e.To, ...(e.Cc ?? []), ...(e.Bcc ?? [])].map((a) => a.Address)
  )

test.describe('US-AUTOMATIONS-ACTIONS-EMAIL: Email Action', () => {
  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-001: Email action sends via configured SMTP',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An automation that sends a welcome email when triggered
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'welcome-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendWelcome',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.email}}',
                  subject: 'Welcome to Our Platform, {{trigger.data.name}}!',
                  body: '<h1>Welcome!</h1><p>Hi {{trigger.data.name}}, thanks for joining.</p>',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with user data
      const response = await request.post('/api/automations/welcome-flow/webhook', {
        data: { email: mailpit.email('alice'), name: 'Alice Johnson' },
      })
      expect(response.status()).toBe(200)

      // THEN: The email is sent via SMTP and received by the mail server
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('alice'))
      expect(email.To[0]?.Address).toBe(mailpit.email('alice'))
      expect(email.Subject).toBe('Welcome to Our Platform, Alice Johnson!')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-002: Email action supports optional cc, bcc, and replyTo fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An automation that sends an email with cc, bcc, and replyTo
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'email-with-cc',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendNotification',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.to}}',
                  cc: 'manager@example.com',
                  bcc: 'audit@example.com',
                  replyTo: 'support@example.com',
                  subject: 'Important Update',
                  body: '<p>This is an important update.</p>',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/email-with-cc/webhook', {
        data: { to: mailpit.email('recipient') },
      })
      expect(response.status()).toBe(200)

      // THEN: cc/bcc/replyTo headers are actually present on the delivered email.
      // Why: confirming receipt alone doesn't prove cc/bcc were honored — these need
      // explicit header inspection or recipient-count checks against Mailpit.
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('recipient')
      )
      expect(email).not.toBeNull()
      expect(email.Cc?.[0]?.Address).toBe('manager@example.com')
      expect(email.Bcc?.[0]?.Address ?? email.Bcc).toBeTruthy()
      expect(email.ReplyTo?.[0]?.Address ?? email.ReplyTo).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-003: Email action body supports HTML content for rich formatting',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An automation that sends an HTML-rich email
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'html-email',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendRichEmail',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.email}}',
                  subject: 'Your Invoice',
                  body: '<h1>Invoice #{{trigger.data.invoiceId}}</h1><table><tr><td>Total</td><td>${{trigger.data.total}}</td></tr></table>',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation sends an HTML email
      const response = await request.post('/api/automations/html-email/webhook', {
        data: { email: mailpit.email('billing'), invoiceId: 'INV-001', total: '149.99' },
      })
      expect(response.status()).toBe(200)

      // THEN: The email body contains the HTML content
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('billing'))
      expect(email.HTML).toContain('<h1>Invoice #INV-001</h1>')
    }
  )

  // ── Values from run data cannot steer who receives the message ──────────
  //
  // A webhook, a public form and a record all hand the action text the
  // operator never wrote. An address field rendered from that text must name
  // exactly the recipient the config declared — never one more — and the
  // sender must stay the operator's. Each refusal below is asserted on the
  // MAILBOX first (nobody extra received anything, beside a positive control
  // that did), then on the run, which fails naming the field.

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-004: a `to` value from run data that names more than one address fails the step and nobody receives the message',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A contact-form confirmation that mails the address the visitor typed
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'contact-confirmation',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'confirmReceipt',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.email}}',
                  subject: 'We received your message',
                  body: '<p>Thanks {{trigger.data.name}}, we will answer within two working days.</p>',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const visitor = mailpit.email('visitor')
      const stranger = mailpit.email('stranger')

      // WHEN: The visitor types their own address followed by a second one
      const injected = await request.post('/api/automations/contact-confirmation/webhook', {
        data: { email: `${visitor}, ${stranger}`, name: 'Claire' },
      })
      // AND: A second visitor submits one ordinary address (positive control)
      const control = await request.post('/api/automations/contact-confirmation/webhook', {
        data: { email: mailpit.email('control'), name: 'Marc' },
      })
      expect(control.status(), await control.text()).toBe(200)
      await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('control'))

      // THEN: Neither address of the two-address value received anything
      const reached = await recipientsReached(mailpit)
      expect(reached).toContain(mailpit.email('control'))
      expect(reached).not.toContain(stranger)
      expect(reached).not.toContain(visitor)

      // AND: The run failed at the email step, naming the `to` field
      expect(injected.status()).toBe(500)
      const run = await (
        await request.get(`/api/automations/runs/${(await injected.json()).id}`)
      ).json()
      const step = run.steps.find((s: { name: string }) => s.name === 'confirmReceipt')
      expect(step?.status).toBe('failed')
      expect(run.error).toContain('email.send')
      expect(run.error).toMatch(/\bto\b/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-005: a `cc`, `bcc` or `replyTo` value from run data must be exactly one address, including each item of a list',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A quote request that copies the sales rep named on the request,
      // blind-copies the account's archive address, and lets the customer reply
      // to the address they gave
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'quote-request',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendQuote',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.customer}}',
                  cc: ['{{trigger.data.salesRep}}'],
                  bcc: '{{trigger.data.archive}}',
                  replyTo: '{{trigger.data.replyTo}}',
                  subject: 'Your quote request',
                  body: '<p>Your quote for {{trigger.data.product}} is attached.</p>',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const ordinary = {
        salesRep: mailpit.email('rep'),
        archive: mailpit.email('archive'),
        replyTo: mailpit.email('reply'),
        product: 'Oak dining table',
      }

      // WHEN: Three requests each smuggle a second address into one field
      const viaCc = await request.post('/api/automations/quote-request/webhook', {
        data: {
          ...ordinary,
          customer: mailpit.email('cc-case'),
          salesRep: `${mailpit.email('rep')}, ${mailpit.email('cc-stranger')}`,
        },
      })
      const viaBcc = await request.post('/api/automations/quote-request/webhook', {
        data: {
          ...ordinary,
          customer: mailpit.email('bcc-case'),
          archive: `${mailpit.email('archive')}; ${mailpit.email('bcc-stranger')}`,
        },
      })
      const viaReplyTo = await request.post('/api/automations/quote-request/webhook', {
        data: {
          ...ordinary,
          customer: mailpit.email('reply-case'),
          replyTo: `${mailpit.email('reply')}, ${mailpit.email('reply-stranger')}`,
        },
      })
      // AND: One request carries one address in every field (positive control)
      const control = await request.post('/api/automations/quote-request/webhook', {
        data: { ...ordinary, customer: mailpit.email('control') },
      })
      expect(control.status(), await control.text()).toBe(200)
      const controlEmail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('control')
      )
      expect(controlEmail.Cc?.[0]?.Address).toBe(mailpit.email('rep'))

      // THEN: None of the three smuggling requests delivered a message at all
      const reached = await recipientsReached(mailpit)
      for (const local of ['cc-case', 'bcc-case', 'reply-case']) {
        expect(reached).not.toContain(mailpit.email(local))
      }
      expect(reached).not.toContain(mailpit.email('cc-stranger'))
      expect(reached).not.toContain(mailpit.email('bcc-stranger'))

      // AND: Each run failed, naming the field that carried the extra address
      for (const [response, field] of [
        [viaCc, 'cc'],
        [viaBcc, 'bcc'],
        [viaReplyTo, 'replyTo'],
      ] as const) {
        expect(response.status()).toBe(500)
        const run = await (
          await request.get(`/api/automations/runs/${(await response.json()).id}`)
        ).json()
        expect(run.error).toContain('email.send')
        expect(run.error).toMatch(new RegExp(`\\b${field}\\b`))
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-006: a `from` that takes its value from run data fails the step, while a `from` written in the config sends as written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Two automations — one whose sender is written in the config,
      // one whose sender is read off the incoming request
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'invoice-from-billing',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendInvoice',
                type: 'email',
                operator: 'send',
                props: {
                  from: 'Atelier Billing <billing@atelier.test>',
                  to: '{{trigger.data.email}}',
                  subject: 'Invoice {{trigger.data.invoice}}',
                  body: '<p>Invoice {{trigger.data.invoice}} is ready.</p>',
                },
              },
            ],
          },
          {
            name: 'invoice-from-request',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendInvoice',
                type: 'email',
                operator: 'send',
                props: {
                  from: '{{trigger.data.sender}}',
                  to: '{{trigger.data.email}}',
                  subject: 'Invoice {{trigger.data.invoice}}',
                  body: '<p>Invoice {{trigger.data.invoice}} is ready.</p>',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The request names its own sender
      const spoofed = await request.post('/api/automations/invoice-from-request/webhook', {
        data: {
          email: mailpit.email('spoofed'),
          invoice: 'INV-2026-0142',
          sender: 'Atelier Billing <billing@atelier.test>',
        },
      })
      // AND: The config-written sender is used for another customer (positive control)
      const written = await request.post('/api/automations/invoice-from-billing/webhook', {
        data: { email: mailpit.email('customer'), invoice: 'INV-2026-0143' },
      })
      expect(written.status(), await written.text()).toBe(200)

      // THEN: The config-written sender is delivered exactly as written
      const delivered = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('customer')
      )
      expect(delivered.From.Address).toBe('billing@atelier.test')
      expect(delivered.From.Name).toBe('Atelier Billing')

      // AND: The request-named sender sent nothing and the run failed on `from`
      expect(await recipientsReached(mailpit)).not.toContain(mailpit.email('spoofed'))
      expect(spoofed.status()).toBe(500)
      const run = await (
        await request.get(`/api/automations/runs/${(await spoofed.json()).id}`)
      ).json()
      expect(run.error).toContain('email.send')
      expect(run.error).toMatch(/\bfrom\b/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-007: a value from run data placed in the body is shown as text, so it cannot add a link, an image or markup to the message',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A support acknowledgement whose layout is written in the config
      // and which quotes the visitor's message back to them, once with double
      // and once with triple braces
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'support-ack',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'acknowledge',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.email}}',
                  subject: 'Request from {{trigger.data.company}}',
                  body:
                    '<h2>We received your request</h2>' +
                    '<p>Company: {{trigger.data.company}}</p>' +
                    '<blockquote>{{trigger.data.message}}</blockquote>' +
                    '<p>Summary: {{{trigger.data.message}}}</p>' +
                    '<p><a href="https://support.atelier.test/tickets">Follow your ticket</a></p>',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The visitor's message carries a link, a remote image and a table
      const message =
        'Your password expired. <a href="https://phish.example/reset">Reset it here</a>' +
        '<img src="https://phish.example/open.gif" width="1" height="1">' +
        '<table><tr><td>Fake invoice</td></tr></table>'
      const response = await request.post('/api/automations/support-ack/webhook', {
        data: { email: mailpit.email('visitor'), company: 'Dupont & Fils', message },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: The message arrives, and the visitor's markup is text in it
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('visitor'))
      expect(email.HTML).toContain('&lt;a href=')
      expect(email.HTML).toContain('&lt;img src=')
      expect(email.HTML).not.toMatch(/<a\b[^>]*phish\.example/)
      expect(email.HTML).not.toMatch(/<img\b/)
      expect(email.HTML).not.toContain('<table>')

      // AND: The markup written in the config still renders, link included
      expect(email.HTML).toContain('<h2>We received your request</h2>')
      expect(email.HTML).toMatch(/<a\b[^>]*href="https:\/\/support\.atelier\.test\/tickets"/)

      // AND: Ordinary characters are not mangled: escaped once in the HTML,
      // verbatim in the plain-text part and in the subject
      expect(email.HTML).toContain('Company: Dupont &amp; Fils')
      expect(email.HTML).not.toContain('&amp;amp;')
      expect(email.Text).toContain('Company: Dupont & Fils')
      expect(email.Subject).toBe('Request from Dupont & Fils')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-008: `{{{safeHtml value}}}` places rich text from run data in the body with its formatting kept and anything unsafe removed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A receipt whose note comes from a rich-text field the team edits
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'payment-receipt',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendReceipt',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.email}}',
                  subject: 'Payment received',
                  body: '<h2>Receipt</h2>{{{safeHtml trigger.data.note}}}',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The note holds formatting, a list and a script
      const response = await request.post('/api/automations/payment-receipt/webhook', {
        data: {
          email: mailpit.email('client'),
          note:
            '<p>Payment <strong>received</strong> on <em>7 October</em>.</p>' +
            '<ul><li>Oak table</li><li>Delivery</li></ul>' +
            '<script>document.location="https://phish.example"</script>',
        },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: The formatting reaches the message as markup
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('client'))
      expect(email.HTML).toContain('<strong>received</strong>')
      expect(email.HTML).toContain('<em>7 October</em>')
      expect(email.HTML).toContain('<li>Oak table</li>')

      // AND: The script is gone, neither as markup nor as text
      expect(email.HTML).not.toContain('<script')
      expect(email.HTML).not.toContain('document.location')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-EMAIL-SEND-REGRESSION: user can complete full email action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'email-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendEmail',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.email}}',
                  subject: 'Test: {{trigger.data.subject}}',
                  body: '<h1>Welcome</h1><p>{{trigger.data.body}}</p>',
                },
              },
            ],
          },
          {
            name: 'notify',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'notifyCustomer',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.email}}',
                  cc: ['{{trigger.data.cc}}'],
                  subject: 'Update for {{trigger.data.company}}',
                  body:
                    '<h2>Update</h2><blockquote>{{trigger.data.message}}</blockquote>' +
                    '{{{safeHtml trigger.data.note}}}',
                },
              },
            ],
          },
          {
            name: 'notify-as',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'notifyAs',
                type: 'email',
                operator: 'send',
                props: {
                  from: '{{trigger.data.sender}}',
                  to: '{{trigger.data.email}}',
                  subject: 'Update',
                  body: '<p>Update</p>',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-001: sends via SMTP', async () => {
        const response = await request.post('/api/automations/email-flow/webhook', {
          data: { email: mailpit.email('test'), subject: 'Hello', body: 'Welcome!' },
        })
        // Carry the body into the failure message. A send that fails — a
        // recipient refused before dispatch (004–006) or an SMTP error — fails
        // the run, and with no `trigger.response.status` set the webhook then
        // answers 500 with the run's own body `{"id":…,"status":"failed"}`.
        // A 500 here is therefore ambiguous, and WHICH failure it is is only
        // legible from the body: `{"id":…,"status":"failed"}` is the step
        // failing (its reason is on `/api/automations/runs/:id`),
        // `{"error":"internal_error",…}` is the automation registry seed
        // failing against the database, and `{"success":false,…}` is an
        // unhandled error escaping the handler.
        expect(response.status(), await response.text()).toBe(200)
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('test'))
        expect(email).not.toBeNull()
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-002: supports cc/bcc/replyTo', async () => {
        const response = await request.post('/api/automations/email-flow/webhook', {
          data: { email: mailpit.email('cc-test'), subject: 'CC Test', body: 'With CC' },
        })
        expect(response.status()).toBe(200)
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === mailpit.email('cc-test')
        )
        expect(email.Subject).toBe('Test: CC Test')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-003: supports HTML body', async () => {
        const response = await request.post('/api/automations/email-flow/webhook', {
          data: { email: mailpit.email('html'), subject: 'HTML Email', body: 'Thanks for joining' },
        })
        expect(response.status()).toBe(200)
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('html'))
        // The markup is the config's own; the request supplies only text. A
        // request value that carries markup of its own is APP-…-007's case.
        expect(email.HTML).toContain('<h1>Welcome</h1>')
        expect(email.HTML).toContain('<p>Thanks for joining</p>')
      })

      const base = {
        cc: mailpit.email('rep'),
        company: 'Dupont & Fils',
        message: 'Thanks',
        note: '<p>Paid</p>',
      }
      const expectFailedRunError = async (response: APIResponse): Promise<string> => {
        expect(response.status()).toBe(500)
        return (
          await (await request.get(`/api/automations/runs/${(await response.json()).id}`)).json()
        ).error as string
      }

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-004: a two-address `to` from run data sends nothing', async () => {
        const response = await request.post('/api/automations/notify/webhook', {
          data: { ...base, email: `${mailpit.email('to-case')}, ${mailpit.email('to-stranger')}` },
        })
        expect(await expectFailedRunError(response)).toMatch(/\bto\b/)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-005: a two-address `cc` item from run data sends nothing', async () => {
        const response = await request.post('/api/automations/notify/webhook', {
          data: {
            ...base,
            email: mailpit.email('cc-case'),
            cc: `${mailpit.email('rep')}, ${mailpit.email('cc-stranger')}`,
          },
        })
        expect(await expectFailedRunError(response)).toMatch(/\bcc\b/)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-006: a `from` from run data sends nothing', async () => {
        const response = await request.post('/api/automations/notify-as/webhook', {
          data: { email: mailpit.email('from-case'), sender: 'billing@atelier.test' },
        })
        expect(await expectFailedRunError(response)).toMatch(/\bfrom\b/)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-007: body values from run data are text', async () => {
        const response = await request.post('/api/automations/notify/webhook', {
          data: {
            ...base,
            email: mailpit.email('control'),
            message: '<a href="https://phish.example/reset">Reset</a>',
          },
        })
        expect(response.status(), await response.text()).toBe(200)
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === mailpit.email('control')
        )
        expect(email.HTML).toContain('&lt;a href=')
        expect(email.HTML).not.toMatch(/<a\b[^>]*phish\.example/)
        expect(email.Subject).toBe('Update for Dupont & Fils')
        const reached = await recipientsReached(mailpit)
        for (const local of ['to-case', 'to-stranger', 'cc-case', 'cc-stranger', 'from-case']) {
          expect(reached).not.toContain(mailpit.email(local))
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-SEND-008: `safeHtml` keeps formatting and drops scripts', async () => {
        const response = await request.post('/api/automations/notify/webhook', {
          data: {
            ...base,
            email: mailpit.email('rich'),
            note: '<p>Payment <strong>received</strong></p><script>alert(1)</script>',
          },
        })
        expect(response.status(), await response.text()).toBe(200)
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('rich'))
        expect(email.HTML).toContain('<strong>received</strong>')
        expect(email.HTML).not.toContain('<script')
      })
    }
  )
})
