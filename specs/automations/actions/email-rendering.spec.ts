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
import {
  ALLOW_PRIVATE_OUTBOUND,
  startAssetProject,
  writeAssetProject,
} from '@/specs/fixtures/documents'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for email rendering: templated subjects, the derived plain-text
 * part, CSS inlining and shared layouts
 *
 * User Story: US-AUTOMATIONS-ACTIONS-EMAIL-RENDERING
 *
 * Every assertion reads the message Mailpit received — its Subject, its HTML
 * part, its text part — so a spec proves what the recipient's client shows.
 * Templates are `{ inline }` (the trusted tier, which keeps style) unless a
 * spec says otherwise.
 */

/** One email/send automation per `[name, props]`, its data read from the trigger. */
const mailApp = (
  automations: readonly (readonly [string, Record<string, unknown>])[]
): AppEncoded =>
  ({
    name: 'billing-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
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
            subject: 'Your invoice',
            data: { invoice: '{{trigger.data.invoice}}' },
            ...props,
          },
        },
      ],
    })),
  }) as AppEncoded

/** One inline-body email/send automation per `[name, body]`, sent to the trigger's `to`. */
const bodyMailApp = (automations: readonly (readonly [string, string])[]): AppEncoded =>
  ({
    name: 'billing-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    automations: automations.map(([name, body]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: { to: '{{trigger.data.to}}', subject: 'Your workspace is ready', body },
        },
      ],
    })),
  }) as AppEncoded

/**
 * The app with the link-scheme mails beside its own: a templated one offering
 * a desktop deep link (written out, then built from data) beside an https and
 * a mailto link, and two inline bodies, one deep link and one web link. Then
 * the same links with `allowedLinkSchemes: [sovrium]`: a templated one, and an
 * inline body that also carries a video-call link the list leaves out.
 */
const withLinkMails = (app: AppEncoded): AppEncoded => {
  const templated = mailApp([
    [
      'mail-kit',
      {
        subject: 'Your starter kit',
        data: { bundleUrl: '{{trigger.data.bundleUrl}}' },
        template: {
          inline:
            '<p><a href="sovrium://new?bundle=https://kits.atelier-dupont.example/crm.tar.gz">Open in Sovrium</a></p>' +
            '<p><a href="sovrium://new?bundle={{bundleUrl}}">Open the kit in the desktop app</a></p>' +
            '<p><a href="{{bundleUrl}}">Download the kit</a></p>' +
            '<p><a href="mailto:help@atelier-dupont.example">Write to us</a></p>',
        },
      },
    ],
    [
      'mail-kit-allowed',
      {
        subject: 'Your starter kit',
        allowedLinkSchemes: ['sovrium'],
        template: {
          inline:
            '<p><a href="sovrium://new?bundle=https://kits.atelier-dupont.example/crm.tar.gz">Open in Sovrium</a></p>' +
            '<p><a href="https://kits.atelier-dupont.example/crm.tar.gz">Download the kit</a></p>' +
            '<p><a href="mailto:help@atelier-dupont.example">Write to us</a></p>',
        },
      },
    ],
  ])
  const onboarding = {
    name: 'mail-onboarding',
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'mail',
        type: 'email',
        operator: 'send',
        props: {
          to: '{{trigger.data.to}}',
          subject: 'Your workspace is ready',
          allowedLinkSchemes: ['sovrium'],
          body:
            '<p><a href="sovrium://open?app=crm">Open your workspace</a></p>' +
            '<p><a href="zoommtg://zoom.us/join?confno=8412093377">Join the kickoff call</a></p>',
        },
      },
    ],
  }
  const bodies = bodyMailApp([
    ['mail-deep-link', '<p><a href="sovrium://open?app=crm">Open your workspace</a></p>'],
    [
      'mail-web-link',
      '<p><a href="https://crm.atelier-dupont.example">Open your workspace</a></p>',
    ],
  ])
  return {
    ...app,
    automations: [
      ...(app.automations ?? []),
      ...(templated.automations ?? []),
      ...(bodies.automations ?? []),
      onboarding,
    ],
  } as AppEncoded
}

/** A templated email config allowing the given link schemes, for the validate specs. */
const linkSchemesConfig = (schemes: string) =>
  [
    'name: billing-app',
    'automations:',
    '  - name: mail-kit',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: mail',
    '        type: email',
    '        operator: send',
    '        props:',
    "          to: 'prospect@example.com'",
    "          subject: 'Your starter kit'",
    `          allowedLinkSchemes: [${schemes}]`,
    '          template: { inline: \'<p><a href="sovrium://new">Open in Sovrium</a></p>\' }',
  ].join('\n')

const INVOICE = { number: 'INV-2026-042', total: 1234.5, customer: 'Dupont & Fils' }

/** The `style` attribute of the first element carrying `class="<name>"`. */
const styleOf = (html: string, className: string): string =>
  new RegExp(`<[a-z]+[^>]*class="${className}"[^>]*style="([^"]*)"`).exec(html)?.[1] ??
  new RegExp(`<[a-z]+[^>]*style="([^"]*)"[^>]*class="${className}"`).exec(html)?.[1] ??
  ''

/** A mail automation whose body sits inside the shared email layout partial. */
const layoutMail = (name: string, body: string) => ({
  name,
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'mail',
      type: 'email',
      operator: 'send',
      props: {
        to: '{{trigger.data.to}}',
        subject: { inline: '{{invoice.number}}' },
        template: { inline: `{{#> layouts/email}}${body}{{/layouts/email}}` },
        data: { invoice: '{{trigger.data.invoice}}' },
      },
    },
  ],
})

/** An inline-body email config with the given subject line, for the validate specs. */
const inlineBodyConfig = (subjectLine: string) =>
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
    subjectLine,
    "          body: '<p>Your invoice is attached.</p>'",
  ].join('\n')

test.describe('US-AUTOMATIONS-ACTIONS-EMAIL-RENDERING: Email rendering', () => {
  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-001: A subject written as a template is rendered from data with its helpers and is never HTML-escaped',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An invoice email whose subject is a template over `data`
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              subject: {
                inline:
                  'Invoice {{invoice.number}} — {{formatCurrency invoice.total "EUR"}} for {{invoice.customer}}',
              },
              template: { inline: '<p>Your invoice is attached.</p>' },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')

      // WHEN: It is sent to a customer whose name holds an ampersand
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: The subject is filled, formatted and left unescaped
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.Subject).toBe('Invoice INV-2026-042 — €1,234.50 for Dupont & Fils')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-002: A subject written as a string beside a template still reads the values of the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A templated email whose subject is a plain string reading the trigger
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              subject: 'Your invoice {{trigger.data.invoice.number}}',
              template: { inline: '<p>Attached.</p>' },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')

      // WHEN: It is sent
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: The subject is filled from the run
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.Subject).toBe('Your invoice INV-2026-042')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-003: The derived plain-text part writes a link as its label followed by its address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An email with a labelled payment link and a bare address link, and no `text`
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: {
                inline:
                  '<p>Settle invoice {{invoice.number}} online: <a href="https://pay.atelier-dupont.example/inv-42">Pay now</a></p>' +
                  '<p><a href="https://atelier-dupont.example">https://atelier-dupont.example</a></p>',
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')

      // WHEN: It is sent
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: The text part keeps the address a text-only reader needs
      const text = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).Text
      expect(text).toContain('Pay now (https://pay.atelier-dupont.example/inv-42)')

      // AND: A link whose label is its address is written once
      expect(text).toContain('https://atelier-dupont.example')
      expect(text).not.toContain('https://atelier-dupont.example (https://atelier-dupont.example)')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-004: The derived plain-text part writes a simple table as one line per row, its cells joined by a bar',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An invoice email laying its lines out in a table
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: {
                inline:
                  '<table><tr><th>Item</th><th>Qty</th><th>Amount</th></tr>' +
                  '<tr><td>Website redesign</td><td>1</td><td>4 500.00 EUR</td></tr>' +
                  '<tr><td>Hosting (12 months)</td><td>12</td><td>300.00 EUR</td></tr></table>',
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')

      // WHEN: It is sent
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: Each row is one line, its cells joined by " | "
      const lines = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).Text.split(
        /\r?\n/
      ).map((l) => l.trim())
      expect(lines).toContain('Item | Qty | Amount')
      expect(lines).toContain('Website redesign | 1 | 4 500.00 EUR')
      expect(lines).toContain('Hosting (12 months) | 12 | 300.00 EUR')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-005: The derived plain-text part keeps the paragraphs and never shows the content of a style or script block',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An email with a style block and two paragraphs
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: {
                inline:
                  '<style>p { color: #0f172a; }</style>' +
                  '<p>Thank you for your order.</p><p>Your invoice {{invoice.number}} is attached.</p>',
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')

      // WHEN: It is sent
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: The paragraphs are separated by a blank line, and no CSS leaks in
      const text = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).Text
      expect(text).toMatch(
        /Thank you for your order\.\r?\n\r?\nYour invoice INV-2026-042 is attached\./
      )
      expect(text).not.toContain('color')
      expect(text).not.toContain('{')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-006: The rules of a style block are inlined onto the elements they match, and the style block itself is not delivered',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A template styled the way designers write: a style block and classes
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: {
                inline:
                  '<style>.total { color: #0f172a; font-weight: bold; } .note { color: #64748b; }</style>' +
                  '<p class="total">Total due: {{invoice.number}}</p><p class="note">Thank you.</p>',
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')

      // WHEN: It is sent
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: Each element carries its rules as a style attribute
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      expect(styleOf(html, 'total')).toMatch(/color:\s*#0f172a/)
      expect(styleOf(html, 'total')).toMatch(/font-weight:\s*bold/)
      expect(styleOf(html, 'note')).toMatch(/color:\s*#64748b/)

      // AND: The style block itself was not delivered
      expect(html).not.toContain('<style')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-007: inlineCss false delivers the message without the style block and without inlining its rules',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The same styled template with inlining switched off
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              inlineCss: false,
              template: {
                inline:
                  '<style>.total { color: #0f172a; }</style><p class="total">Total due: {{invoice.number}}</p>',
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')

      // WHEN: It is sent
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: Neither the block nor its rules reached the message
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      expect(html).not.toContain('<style')
      expect(html).not.toContain('#0f172a')
      expect(html).toContain('Total due: INV-2026-042')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-008: An inlined declaration the email sanitizer refuses is not delivered, while the allowed ones are',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: A style rule mixing an allowed colour with an overlay position
      // and a background image that would be a tracking pixel
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: {
                inline:
                  `<style>.total { color: #0f172a; position: fixed; background-image: url(${mockServer.getFileUrl('pixel.png')}); }</style>` +
                  '<p class="total">Total due</p>',
              },
            },
          ],
        ]),
        { env: ALLOW_PRIVATE_OUTBOUND }
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')

      // WHEN: It is sent
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: The colour was inlined; the position and the image were dropped
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      const style = styleOf(html, 'total')
      expect(style).toMatch(/color:\s*#0f172a/)
      expect(style).not.toContain('position')
      expect(html).not.toContain('url(')
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-009: A stylesheet the template links to is never requested, and the link is not delivered',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, mockServer }) => {
      // GIVEN: A template linking a remote stylesheet, on a posture that allows
      // private outbound calls so only the inliner's rule can stop the fetch
      await startServerWithSchema(
        mailApp([
          [
            'mail-invoice',
            {
              template: {
                inline: `<link rel="stylesheet" href="${mockServer.getFileUrl('brand.css')}"><p class="total">Total due</p>`,
              },
            },
          ],
        ]),
        { env: ALLOW_PRIVATE_OUTBOUND }
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')

      // WHEN: It is sent
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: The stylesheet was never fetched, and the link is gone
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      expect(html).toContain('Total due')
      expect(html).not.toContain('<link')
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-010: Two automations sharing a layout partial deliver their messages inside the same frame, its styles inlined',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: A project whose invoice and reminder emails both use one layout
      const layout =
        '<style>.frame { background-color: #f8fafc; } .brand { color: #0f172a; }</style>' +
        '<table class="frame" width="600"><tr><td><p class="brand">Atelier Dupont</p>{{> @partial-block}}</td></tr></table>'
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'layouts/email.hbs' }],
          automations: [
            layoutMail('mail-invoice', '<p>Your invoice {{invoice.number}} is attached.</p>'),
            layoutMail('mail-reminder', '<p>Invoice {{invoice.number}} is overdue.</p>'),
          ],
        },
        { 'layouts/email.hbs': layout }
      )
      const server = await startAssetProject(project, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
      })
      const invoiceTo = mailpit.email('invoice')
      const reminderTo = mailpit.email('reminder')
      try {
        // WHEN: Both are sent
        for (const [name, to] of [
          ['mail-invoice', invoiceTo],
          ['mail-reminder', reminderTo],
        ] as const) {
          await fetch(`${server.url}/api/automations/${name}/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to, invoice: INVOICE }),
          })
        }

        // THEN: Each message sits inside the shared frame, its rules inlined
        for (const [to, body] of [
          [invoiceTo, 'Your invoice INV-2026-042 is attached.'],
          [reminderTo, 'Invoice INV-2026-042 is overdue.'],
        ] as const) {
          const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
          expect(styleOf(html, 'frame')).toMatch(/background-color:\s*#f8fafc/)
          expect(styleOf(html, 'brand')).toMatch(/color:\s*#0f172a/)
          expect(html.indexOf('Atelier Dupont')).toBeLessThan(html.indexOf(body))
          expect(html).not.toContain('<style')
        }
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-011: A templated subject, inlineCss or locale without a template is refused by validate',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: An inline-body email given a templated subject, and the same
      // email with a string subject (the control)
      const refusedPath = await createTempConfigFile(
        inlineBodyConfig("          subject: { inline: 'Invoice {{invoice.number}}' }"),
        'yaml'
      )
      const acceptedPath = await createTempConfigFile(
        inlineBodyConfig("          subject: 'Your invoice'"),
        'yaml'
      )
      try {
        // WHEN: Both are validated
        const refused = await captureCliCommand('validate', [refusedPath])
        const accepted = await captureCliCommand('validate', [acceptedPath])

        // THEN: The templated subject is refused, naming what it needs
        expect(refused.exitCode).not.toBe(0)
        expect(`${refused.stdout}\n${refused.stderr}`).toContain('a templated `subject`')
        expect(`${refused.stdout}\n${refused.stderr}`).toContain('require `template`')
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(refusedPath)
        await cleanupTempConfigFile(acceptedPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-012: A link the email cleaner drops for its scheme is named in the run log with its scheme and its text, and the message is still sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A templated email offering the desktop app's deep link twice
      // (written out, and built from data) beside an https and a mailto link
      await startServerWithSchema(
        mailApp([
          [
            'mail-kit',
            {
              subject: 'Your starter kit',
              data: { bundleUrl: '{{trigger.data.bundleUrl}}' },
              template: {
                inline:
                  '<p><a href="sovrium://new?bundle=https://kits.atelier-dupont.example/crm.tar.gz">Open in Sovrium</a></p>' +
                  '<p><a href="sovrium://new?bundle={{bundleUrl}}">Open the kit in the desktop app</a></p>' +
                  '<p><a href="{{bundleUrl}}">Download the kit</a></p>' +
                  '<p><a href="mailto:help@atelier-dupont.example">Write to us</a></p>',
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('prospect')

      // WHEN: It is sent
      const trigger = await request.post('/api/automations/mail-kit/webhook', {
        data: { to, bundleUrl: 'https://kits.atelier-dupont.example/crm.tar.gz' },
      })
      expect(trigger.status()).toBe(200)
      const runId = (await trigger.json()).id

      // THEN: The message goes out, the deep links without an address, the
      // https and mailto links kept (the control)
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      expect(html).not.toContain('sovrium:')
      expect(html).toContain('href="https://kits.atelier-dupont.example/crm.tar.gz"')
      expect(html).toContain('href="mailto:help@atelier-dupont.example"')

      // AND: The step succeeded, and its log names each dropped link by its
      // scheme and its text, once per link and never a kept one
      const detail = await (await request.get(`/api/automations/runs/${runId}`)).json()
      const step = detail.steps[0]
      expect(step.status).toBe('completed')
      const warnings = ((step.logs ?? []) as { level: string; message: string }[]).filter(
        (entry) => entry.level === 'warn'
      )
      expect(warnings).toHaveLength(2)
      expect(warnings[0]?.message).toContain('sovrium:')
      expect(warnings[0]?.message).toContain('Open in Sovrium')
      expect(warnings[1]?.message).toContain('sovrium:')
      expect(warnings[1]?.message).toContain('Open the kit in the desktop app')
      expect(JSON.stringify(warnings)).not.toContain('Download the kit')
      expect(JSON.stringify(warnings)).not.toContain('Write to us')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-013: A link dropped for its scheme from an inline body is named in the run log, and a message whose links are all kept logs nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: One email whose inline body carries a deep link, and one whose
      // body carries only an https link (the control)
      await startServerWithSchema(
        bodyMailApp([
          ['mail-deep-link', '<p><a href="sovrium://open?app=crm">Open your workspace</a></p>'],
          [
            'mail-web-link',
            '<p><a href="https://crm.atelier-dupont.example">Open your workspace</a></p>',
          ],
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: Both are sent
      const warningsOf = async (name: string) => {
        const trigger = await request.post(`/api/automations/${name}/webhook`, {
          data: { to: mailpit.email(name) },
        })
        expect(trigger.status()).toBe(200)
        const detail = await (
          await request.get(`/api/automations/runs/${(await trigger.json()).id}`)
        ).json()
        expect(detail.steps[0].status).toBe('completed')
        return ((detail.steps[0].logs ?? []) as { level: string; message: string }[]).filter(
          (entry) => entry.level === 'warn'
        )
      }
      const deep = await warningsOf('mail-deep-link')
      const web = await warningsOf('mail-web-link')

      // THEN: The deep link is named with its scheme and its text
      expect(deep).toHaveLength(1)
      expect(deep[0]?.message).toContain('sovrium:')
      expect(deep[0]?.message).toContain('Open your workspace')

      // AND: The https link raises no warning
      expect(web).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-014: A scheme named in allowedLinkSchemes keeps its links in the delivered message, beside the default ones',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A templated email allowing the desktop app's scheme, with a deep
      // link, an https link and a mailto link
      await startServerWithSchema(
        mailApp([
          [
            'mail-kit',
            {
              subject: 'Your starter kit',
              allowedLinkSchemes: ['sovrium'],
              template: {
                inline:
                  '<p><a href="sovrium://new?bundle=https://kits.atelier-dupont.example/crm.tar.gz">Open in Sovrium</a></p>' +
                  '<p><a href="https://kits.atelier-dupont.example/crm.tar.gz">Download the kit</a></p>' +
                  '<p><a href="mailto:help@atelier-dupont.example">Write to us</a></p>',
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('prospect')

      // WHEN: It is sent
      const trigger = await request.post('/api/automations/mail-kit/webhook', { data: { to } })
      expect(trigger.status()).toBe(200)

      // THEN: The deep link keeps its address in the HTML and in the text part
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.HTML).toContain(
        'href="sovrium://new?bundle=https://kits.atelier-dupont.example/crm.tar.gz"'
      )
      expect(email.Text).toContain(
        'Open in Sovrium (sovrium://new?bundle=https://kits.atelier-dupont.example/crm.tar.gz)'
      )

      // AND: The default schemes are still kept: the list adds, it does not replace
      expect(email.HTML).toContain('href="https://kits.atelier-dupont.example/crm.tar.gz"')
      expect(email.HTML).toContain('href="mailto:help@atelier-dupont.example"')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-015: allowedLinkSchemes naming javascript, data or vbscript is refused by validate',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A templated email allowing each scripting scheme in turn beside
      // the desktop app's, and one allowing the desktop app's alone (the control)
      const scripting = ['javascript', 'data', 'vbscript'] as const
      const refusedPaths = await Promise.all(
        scripting.map((scheme) =>
          createTempConfigFile(linkSchemesConfig(`sovrium, ${scheme}`), 'yaml')
        )
      )
      const acceptedPath = await createTempConfigFile(linkSchemesConfig('sovrium'), 'yaml')
      try {
        // WHEN: Each is validated
        const refused = await Promise.all(
          refusedPaths.map((path) => captureCliCommand('validate', [path]))
        )
        const accepted = await captureCliCommand('validate', [acceptedPath])

        // THEN: Each scripting scheme is refused by name, and the control validates
        for (const [index, scheme] of scripting.entries()) {
          const output = `${refused[index]?.stdout}\n${refused[index]?.stderr}`
          expect(refused[index]?.exitCode).not.toBe(0)
          expect(output).toContain('allowedLinkSchemes')
          expect(output).toContain(scheme)
        }
        expect(accepted.exitCode).toBe(0)
      } finally {
        await Promise.all(refusedPaths.map((path) => cleanupTempConfigFile(path)))
        await cleanupTempConfigFile(acceptedPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-016: allowedLinkSchemes applies to an inline body too, and a scheme it does not name still loses its address and is named in the run log, while the scheme it names raises no warning',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An inline body allowing the desktop app's scheme, carrying a
      // desktop link and a video-call link whose scheme the list leaves out
      await startServerWithSchema({
        name: 'billing-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'mail-onboarding',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'mail',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.to}}',
                  subject: 'Your workspace is ready',
                  allowedLinkSchemes: ['sovrium'],
                  body:
                    '<p><a href="sovrium://open?app=crm">Open your workspace</a></p>' +
                    '<p><a href="zoommtg://zoom.us/join?confno=8412093377">Join the kickoff call</a></p>',
                },
              },
            ],
          },
        ],
      } as AppEncoded)
      await createAuthenticatedAdmin()
      const to = mailpit.email('onboarding')

      // WHEN: It is sent
      const trigger = await request.post('/api/automations/mail-onboarding/webhook', {
        data: { to },
      })
      expect(trigger.status()).toBe(200)
      const runId = (await trigger.json()).id

      // THEN: The desktop link keeps its address; the call link loses its own
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      expect(html).toContain('href="sovrium://open?app=crm"')
      expect(html).not.toContain('zoommtg:')
      expect(html).toContain('Join the kickoff call')

      // AND: The step succeeded, and its log names the call link alone
      const detail = await (await request.get(`/api/automations/runs/${runId}`)).json()
      expect(detail.steps[0].status).toBe('completed')
      const warnings = (
        (detail.steps[0].logs ?? []) as { level: string; message: string }[]
      ).filter((entry) => entry.level === 'warn')
      expect(warnings).toHaveLength(1)
      expect(warnings[0]?.message).toContain('zoommtg:')
      expect(warnings[0]?.message).toContain('Join the kickoff call')
      expect(JSON.stringify(warnings)).not.toContain('Open your workspace')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-RENDERING-REGRESSION: A developer mails a styled invoice inside a shared layout, with a templated subject and a readable plain-text part',
    { tag: '@regression' },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mailpit,
      mockServer,
      storage,
    }) => {
      // GIVEN: The rendering features on one styled invoice email
      await startServerWithSchema(
        withLinkMails(
          mailApp([
            [
              'mail-invoice',
              {
                subject: {
                  inline:
                    'Invoice {{invoice.number}} — {{formatCurrency invoice.total "EUR"}} for {{invoice.customer}}',
                },
                template: {
                  inline:
                    `<link rel="stylesheet" href="${mockServer.getFileUrl('brand.css')}">` +
                    '<style>.total { color: #0f172a; position: fixed; }</style>' +
                    '<p class="total">Total due</p><p>Second paragraph.</p>' +
                    '<p><a href="https://pay.atelier-dupont.example/inv-42">Pay now</a></p>' +
                    '<table><tr><td>Website redesign</td><td>1</td></tr></table>',
                },
              },
            ],
            [
              'mail-plain',
              {
                subject: 'Your invoice {{trigger.data.invoice.number}}',
                template: { inline: '<p>x</p>' },
              },
            ],
            [
              'mail-raw',
              {
                inlineCss: false,
                template: {
                  inline: '<style>.total { color: #0f172a; }</style><p class="total">Total due</p>',
                },
              },
            ],
          ])
        ),
        { env: ALLOW_PRIVATE_OUTBOUND }
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('client')
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: INVOICE },
      })
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-001: A subject written as a template is rendered from data with its helpers and is never HTML-escaped', async () => {
        expect(email.Subject).toBe('Invoice INV-2026-042 — €1,234.50 for Dupont & Fils')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-002: A subject written as a string beside a template still reads the values of the run', async () => {
        const plainTo = mailpit.email('plain')
        await request.post('/api/automations/mail-plain/webhook', {
          data: { to: plainTo, invoice: INVOICE },
        })
        expect((await mailpit.waitForEmail((e) => e.To[0]?.Address === plainTo)).Subject).toBe(
          'Your invoice INV-2026-042'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-003: The derived plain-text part writes a link as its label followed by its address', async () => {
        expect(email.Text).toContain('Pay now (https://pay.atelier-dupont.example/inv-42)')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-004: The derived plain-text part writes a simple table as one line per row, its cells joined by a bar', async () => {
        expect(email.Text).toContain('Website redesign | 1')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-005: The derived plain-text part keeps the paragraphs and never shows the content of a style or script block', async () => {
        expect(email.Text).toMatch(/Total due\r?\n\r?\nSecond paragraph\./)
        expect(email.Text).not.toContain('color')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-006: The rules of a style block are inlined onto the elements they match, and the style block itself is not delivered', async () => {
        expect(styleOf(email.HTML, 'total')).toMatch(/color:\s*#0f172a/)
        expect(email.HTML).not.toContain('<style')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-007: inlineCss false delivers the message without the style block and without inlining its rules', async () => {
        const rawTo = mailpit.email('raw')
        await request.post('/api/automations/mail-raw/webhook', {
          data: { to: rawTo, invoice: INVOICE },
        })
        const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === rawTo)).HTML
        expect(html).not.toContain('#0f172a')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-008: An inlined declaration the email sanitizer refuses is not delivered, while the allowed ones are', async () => {
        expect(styleOf(email.HTML, 'total')).not.toContain('position')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-009: A stylesheet the template links to is never requested, and the link is not delivered', async () => {
        expect(email.HTML).not.toContain('<link')
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-010: Two automations sharing a layout partial deliver their messages inside the same frame, its styles inlined', async () => {
        const project = await writeAssetProject(
          {
            name: 'billing-app',
            assets: [{ path: 'layouts/email.hbs' }],
            automations: [
              {
                name: 'mail-framed',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'mail',
                    type: 'email',
                    operator: 'send',
                    props: {
                      to: '{{trigger.data.to}}',
                      subject: 'Framed',
                      template: { inline: '{{#> layouts/email}}<p>Body</p>{{/layouts/email}}' },
                    },
                  },
                ],
              },
            ],
          },
          {
            'layouts/email.hbs':
              '<style>.frame { background-color: #f8fafc; }</style><table class="frame"><tr><td>{{> @partial-block}}</td></tr></table>',
          }
        )
        const server = await startAssetProject(project, {
          ...mailpit.getSmtpEnv(),
          ...storage.getEnv(),
        })
        const framedTo = mailpit.email('framed')
        try {
          await fetch(`${server.url}/api/automations/mail-framed/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: framedTo }),
          })
          const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === framedTo)).HTML
          expect(styleOf(html, 'frame')).toMatch(/background-color:\s*#f8fafc/)
        } finally {
          await server.cleanup()
          await project.cleanup()
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-011: A templated subject, inlineCss or locale without a template is refused by validate', async () => {
        const path = await createTempConfigFile(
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
            "          body: '<p>x</p>'",
            '          inlineCss: true',
          ].join('\n'),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [path])
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('require `template`')
        } finally {
          await cleanupTempConfigFile(path)
        }
      })

      /** Send through one automation; its run's single step, which must have completed. */
      const sentStep = async (name: string, data: Record<string, unknown>) => {
        const trigger = await request.post(`/api/automations/${name}/webhook`, { data })
        expect(trigger.status()).toBe(200)
        const detail = await (
          await request.get(`/api/automations/runs/${(await trigger.json()).id}`)
        ).json()
        expect(detail.steps[0].status).toBe('completed')
        return ((detail.steps[0].logs ?? []) as { level: string; message: string }[]).filter(
          (entry) => entry.level === 'warn'
        )
      }

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-012: A link the email cleaner drops for its scheme is named in the run log with its scheme and its text, and the message is still sent', async () => {
        const kitTo = mailpit.email('prospect')
        const warnings = await sentStep('mail-kit', {
          to: kitTo,
          bundleUrl: 'https://kits.atelier-dupont.example/crm.tar.gz',
        })
        const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === kitTo)).HTML
        expect(html).not.toContain('sovrium:')
        expect(html).toContain('href="https://kits.atelier-dupont.example/crm.tar.gz"')
        expect(html).toContain('href="mailto:help@atelier-dupont.example"')
        expect(warnings).toHaveLength(2)
        expect(warnings[0]?.message).toContain('sovrium:')
        expect(warnings[0]?.message).toContain('Open in Sovrium')
        expect(warnings[1]?.message).toContain('sovrium:')
        expect(warnings[1]?.message).toContain('Open the kit in the desktop app')
        expect(JSON.stringify(warnings)).not.toContain('Download the kit')
        expect(JSON.stringify(warnings)).not.toContain('Write to us')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-013: A link dropped for its scheme from an inline body is named in the run log, and a message whose links are all kept logs nothing', async () => {
        const deep = await sentStep('mail-deep-link', { to: mailpit.email('deep-link') })
        expect(deep).toHaveLength(1)
        expect(deep[0]?.message).toContain('sovrium:')
        expect(deep[0]?.message).toContain('Open your workspace')
        expect(await sentStep('mail-web-link', { to: mailpit.email('web-link') })).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-014: A scheme named in allowedLinkSchemes keeps its links in the delivered message, beside the default ones', async () => {
        const allowedTo = mailpit.email('allowed-kit')
        await sentStep('mail-kit-allowed', { to: allowedTo })
        const kit = await mailpit.waitForEmail((e) => e.To[0]?.Address === allowedTo)
        expect(kit.HTML).toContain(
          'href="sovrium://new?bundle=https://kits.atelier-dupont.example/crm.tar.gz"'
        )
        expect(kit.Text).toContain(
          'Open in Sovrium (sovrium://new?bundle=https://kits.atelier-dupont.example/crm.tar.gz)'
        )
        expect(kit.HTML).toContain('href="https://kits.atelier-dupont.example/crm.tar.gz"')
        expect(kit.HTML).toContain('href="mailto:help@atelier-dupont.example"')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-015: allowedLinkSchemes naming javascript, data or vbscript is refused by validate', async () => {
        const refusedPath = await createTempConfigFile(
          linkSchemesConfig('sovrium, javascript'),
          'yaml'
        )
        const acceptedPath = await createTempConfigFile(linkSchemesConfig('sovrium'), 'yaml')
        try {
          const refused = await captureCliCommand('validate', [refusedPath])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('allowedLinkSchemes')
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('javascript')
          expect((await captureCliCommand('validate', [acceptedPath])).exitCode).toBe(0)
        } finally {
          await cleanupTempConfigFile(refusedPath)
          await cleanupTempConfigFile(acceptedPath)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-RENDERING-016: allowedLinkSchemes applies to an inline body too, and a scheme it does not name still loses its address and is named in the run log, while the scheme it names raises no warning', async () => {
        const onboardingTo = mailpit.email('onboarding')
        const warnings = await sentStep('mail-onboarding', { to: onboardingTo })
        const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === onboardingTo)).HTML
        expect(html).toContain('href="sovrium://open?app=crm"')
        expect(html).not.toContain('zoommtg:')
        expect(html).toContain('Join the kickoff call')
        expect(warnings).toHaveLength(1)
        expect(warnings[0]?.message).toContain('zoommtg:')
        expect(warnings[0]?.message).toContain('Join the kickoff call')
        expect(JSON.stringify(warnings)).not.toContain('Open your workspace')
      })
    }
  )
})
