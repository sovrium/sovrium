/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  RENDERER_OFF,
  buildDocx,
  readPdf,
  rendererEnv,
  startAssetProject,
  wParagraph,
  writeAssetProject,
} from '@/specs/fixtures/documents'
import {
  PROJECT_ADMIN_ENV,
  signInToProject,
  uploadToProjectBucket,
} from '@/specs/fixtures/project-session'
import type { AssetProject } from '@/specs/fixtures/documents'

/**
 * E2E Tests for template partials and layouts
 *
 * User Story: US-AUTOMATIONS-TEMPLATING-PARTIALS-AND-LAYOUTS
 *
 * Partials are `partial` assets — files on disk beside the config — so every
 * spec lays out a real project (`writeAssetProject`) and boots it the way an
 * operator does. Emails are read back from Mailpit; documents from the stored
 * PDF.
 */

const LETTERHEAD =
  '<header>Atelier Dupont · 12 rue des Parapluies Bavards, Lyon · ref {{invoice.number}}</header>'
const LETTER_LAYOUT =
  '<main class="letter">{{> partials/letterhead}}<section>{{> @partial-block}}</section>' +
  '<footer>Atelier Dupont SAS · SIRET 123 456 789 00012</footer></main>'

/** The partial files every project ships. */
const PARTIAL_FILES = {
  'partials/letterhead.hbs': LETTERHEAD,
  'layouts/letter.hbs': LETTER_LAYOUT,
  'partials/address.hbs': '<p class="address">{{name}}, {{city}}</p>',
  'partials/party.hbs': '<p class="party">{{who.name}} ({{role}})</p>',
}

const PARTIAL_ASSETS = Object.keys(PARTIAL_FILES).map((path) => ({ path }))

/** A one-step automation answering with its step output. */
const automation = (name: string, step: Record<string, unknown>) => ({
  name,
  trigger: { type: 'webhook', method: 'POST' },
  actions: [{ name: 'step', ...step }, respondWithStepOutput('{{steps.step}}')],
})

/** An email/send step over an inline template, reading `invoice` and `customer` from the trigger. */
const mailStep = (template: Record<string, unknown>) => ({
  type: 'email',
  operator: 'send',
  props: {
    to: '{{trigger.data.to}}',
    subject: 'Reminder',
    template,
    data: { invoice: '{{trigger.data.invoice}}', customer: '{{trigger.data.customer}}' },
  },
})

/** Write a project with the shared partials, plus extra assets and files. */
const project = (
  automations: readonly Record<string, unknown>[],
  extra: {
    readonly assets?: readonly { path: string }[]
    readonly files?: Record<string, string | Buffer>
  } = {}
): Promise<AssetProject> =>
  writeAssetProject(
    {
      name: 'billing-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      buckets: [{ name: 'library' }],
      assets: [...PARTIAL_ASSETS, ...(extra.assets ?? [])],
      automations,
    },
    { ...PARTIAL_FILES, ...(extra.files ?? {}) }
  )

const post = async (url: string, name: string, data: Record<string, unknown>) => {
  const response = await fetch(`${url}/api/automations/${name}/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

/** The run error of a failed webhook run on a project server. */
const runError = async (url: string, cookie: string, runId: unknown): Promise<string> => {
  const run = await fetch(`${url}/api/automations/runs/${String(runId)}`, {
    headers: { cookie },
  }).then((r) => r.json() as Promise<{ error?: string }>)
  return String(run.error)
}

const INVOICE = { number: 'INV-2026-042', total: '980.00 EUR' }

test.describe('US-AUTOMATIONS-TEMPLATING-PARTIALS-AND-LAYOUTS: Partials and layouts', () => {
  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-001: A partial asset is included by its path in a document template and rendered with the same data',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage }) => {
      // GIVEN: A reminder PDF whose template includes the shared letterhead
      const p = await project(
        [
          automation('render-reminder', {
            type: 'document',
            operator: 'generatePdf',
            props: {
              template: { asset: 'templates/reminder.html' },
              data: { invoice: '{{trigger.data.invoice}}' },
              output: { filename: 'reminder.pdf' },
            },
          }),
        ],
        {
          assets: [{ path: 'templates/reminder.html' }],
          files: {
            'templates/reminder.html':
              '{{> partials/letterhead}}<p>Invoice {{invoice.number}} is overdue.</p>',
          },
        }
      )
      const server = await startAssetProject(p, { ...storage.getEnv(), ...rendererEnv() })
      try {
        // WHEN: A reminder is rendered
        const { status, body } = await post(server.url, 'render-reminder', { invoice: INVOICE })

        // THEN: The page carries the letterhead, filled with the same invoice
        expect(status).toBe(200)
        const output = body.output as { key: string }
        const pdf = await readPdf((await storage.getFile(output.key)).content)
        expect(pdf.pageTexts[0]).toContain(
          'Atelier Dupont · 12 rue des Parapluies Bavards, Lyon · ref INV-2026-042'
        )
        expect(pdf.pageTexts[0]).toContain('Invoice INV-2026-042 is overdue.')
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-002: A partial asset is included by its path in an email template',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: A reminder email including the same letterhead
      const p = await project([
        automation(
          'mail-reminder',
          mailStep({
            inline: '{{> partials/letterhead}}<p>Invoice {{invoice.number}} is overdue.</p>',
          })
        ),
      ])
      const server = await startAssetProject(p, { ...mailpit.getSmtpEnv(), ...storage.getEnv() })
      const to = mailpit.email('client')
      try {
        // WHEN: It is sent
        await post(server.url, 'mail-reminder', { to, invoice: INVOICE })

        // THEN: The delivered HTML starts with the letterhead
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        expect(email.HTML).toContain(
          '<header>Atelier Dupont · 12 rue des Parapluies Bavards, Lyon · ref INV-2026-042</header>'
        )
        expect(email.HTML).not.toContain('{{>')
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-003: A layout partial wraps the content of the block that names it where it writes the partial block',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: A reminder email written inside the letter layout
      const p = await project([
        automation(
          'mail-reminder',
          mailStep({
            inline:
              '{{#> layouts/letter}}<p>Invoice {{invoice.number}} is overdue.</p>{{/layouts/letter}}',
          })
        ),
      ])
      const server = await startAssetProject(p, { ...mailpit.getSmtpEnv(), ...storage.getEnv() })
      const to = mailpit.email('client')
      try {
        // WHEN: It is sent
        await post(server.url, 'mail-reminder', { to, invoice: INVOICE })

        // THEN: The body sits inside the layout — letterhead, then the body, then the footer
        const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
        const letterhead = html.indexOf('ref INV-2026-042')
        const content = html.indexOf('Invoice INV-2026-042 is overdue.')
        const footer = html.indexOf('SIRET 123 456 789 00012')
        expect(letterhead).toBeGreaterThan(-1)
        expect(content).toBeGreaterThan(letterhead)
        expect(footer).toBeGreaterThan(content)
        expect(html).toMatch(/<section><p>Invoice INV-2026-042 is overdue\.<\/p><\/section>/)
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-004: A partial given a context or hash arguments renders those values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: An email that prints the customer's address through a partial
      // given a context, and the parties through one given hash arguments
      const p = await project([
        automation(
          'mail-quote',
          mailStep({
            inline:
              '{{> partials/address customer}}' + '{{> partials/party who=customer role="client"}}',
          })
        ),
      ])
      const server = await startAssetProject(p, { ...mailpit.getSmtpEnv(), ...storage.getEnv() })
      const to = mailpit.email('client')
      try {
        // WHEN: It is sent
        await post(server.url, 'mail-quote', {
          to,
          customer: { name: 'Acme SARL', city: 'Paris' },
        })

        // THEN: Each partial printed the values it was given
        const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
        expect(html).toContain('<p class="address">Acme SARL, Paris</p>')
        expect(html).toContain('<p class="party">Acme SARL (client)</p>')
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-005: A value from data that contains markup is escaped inside a partial as in the template itself',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: The address partial, and a customer name submitted through a form
      const p = await project([
        automation('mail-quote', mailStep({ inline: '{{> partials/address customer}}' })),
      ])
      const server = await startAssetProject(p, { ...mailpit.getSmtpEnv(), ...storage.getEnv() })
      const to = mailpit.email('client')
      try {
        // WHEN: The name carries a link
        await post(server.url, 'mail-quote', {
          to,
          customer: { name: '<a href="https://phish.example">Acme</a>', city: 'Paris' },
        })

        // THEN: The partial printed it as text — no link was delivered
        const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
        expect(html).toContain('&lt;a href=')
        expect(html).not.toContain('<a href="https://phish.example"')
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-006: An asset or inline template naming an undeclared partial is refused by validate, naming the template and the partial',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A project whose email includes a partial nobody declared, and
      // the same project with it declared (the control)
      const step = mailStep({ inline: '{{> partials/footer}}<p>Hello</p>' })
      const missing = await project([automation('mail-reminder', step)])
      const declared = await project([automation('mail-reminder', step)], {
        assets: [{ path: 'partials/footer.hbs' }],
        files: { 'partials/footer.hbs': '<footer>Atelier Dupont</footer>' },
      })
      try {
        // WHEN: Both are validated
        const refused = await captureCliCommand('validate', [missing.configPath])
        const accepted = await captureCliCommand('validate', [declared.configPath])

        // THEN: The refusal names the partial and says no partial asset declares it
        expect(refused.exitCode).not.toBe(0)
        const message = `${refused.stdout}\n${refused.stderr}`
        expect(message).toContain(
          'includes partial "partials/footer", which no partial asset declares'
        )
        expect(message).toContain('mail-reminder')

        // AND: Declared, it validates
        expect(accepted.exitCode).toBe(0)
      } finally {
        await missing.cleanup()
        await declared.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-007: A template stored in a bucket can include a declared partial',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: A reminder template a business user uploads into a bucket,
      // including the operator's declared letterhead
      const p = await project([
        automation(
          'mail-reminder',
          mailStep({ key: '{{trigger.data.templateKey}}', bucket: 'library' })
        ),
      ])
      const server = await startAssetProject(p, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
        ...PROJECT_ADMIN_ENV,
      })
      const to = mailpit.email('client')
      try {
        const session = await signInToProject(server.url)
        const templateKey = await uploadToProjectBucket(server.url, session, {
          bucket: 'library',
          name: 'reminder.html',
          bytes: Buffer.from('{{> partials/letterhead}}<p>Please settle {{invoice.total}}.</p>'),
          mimeType: 'text/html',
        })

        // WHEN: It is sent
        await post(server.url, 'mail-reminder', { to, templateKey, invoice: INVOICE })

        // THEN: The declared partial was included
        const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
        expect(html).toContain('ref INV-2026-042')
        expect(html).toContain('Please settle 980.00 EUR.')
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-008: A template stored in a bucket naming an undeclared partial fails the step naming the partial',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: A bucket template naming a partial the config never declared
      const p = await project([
        automation(
          'mail-reminder',
          mailStep({ key: '{{trigger.data.templateKey}}', bucket: 'library' })
        ),
      ])
      const server = await startAssetProject(p, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
        ...PROJECT_ADMIN_ENV,
      })
      try {
        const session = await signInToProject(server.url)
        const templateKey = await uploadToProjectBucket(server.url, session, {
          bucket: 'library',
          name: 'reminder.html',
          bytes: Buffer.from('{{> partials/secret-footer}}<p>Hello</p>'),
          mimeType: 'text/html',
        })

        // WHEN: It is sent
        const { status, body } = await post(server.url, 'mail-reminder', {
          to: mailpit.email('client'),
          templateKey,
        })

        // THEN: The step fails naming the partial — nothing is read from elsewhere
        expect(status).toBe(500)
        expect(await runError(server.url, session.cookie, body.id)).toContain(
          'partial "partials/secret-footer" is not declared in assets'
        )
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-009: A partial including itself fails the step naming the partial and the depth, and the server keeps answering',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: A partial that includes itself
      const p = await project(
        [automation('mail-tree', mailStep({ inline: '{{> partials/tree}}' }))],
        {
          assets: [{ path: 'partials/tree.hbs' }],
          files: { 'partials/tree.hbs': '<ul><li>{{> partials/tree}}</li></ul>' },
        }
      )
      const server = await startAssetProject(p, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
        ...PROJECT_ADMIN_ENV,
      })
      try {
        const session = await signInToProject(server.url)

        // WHEN: It is rendered
        const { status, body } = await post(server.url, 'mail-tree', {
          to: mailpit.email('client'),
        })

        // THEN: The step fails naming the partial and the limit
        expect(status).toBe(500)
        expect(await runError(server.url, session.cookie, body.id)).toContain(
          'partial "partials/tree" nests more than 10 levels deep'
        )

        // AND: The server still answers
        expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-010: A Word template using a partial fails the step saying partials are not available in Word',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage }) => {
      // GIVEN: A Word letter that tries to include the letterhead
      const p = await project(
        [
          automation('fill-letter', {
            type: 'document',
            operator: 'generateDocx',
            props: {
              template: { asset: 'templates/letter.docx' },
              data: { invoice: '{{trigger.data.invoice}}' },
              output: { filename: 'letter.docx' },
            },
          }),
        ],
        {
          assets: [{ path: 'templates/letter.docx' }],
          files: {
            'templates/letter.docx': buildDocx({
              body: wParagraph('{{> partials/letterhead}}') + wParagraph('Dear client,'),
            }),
          },
        }
      )
      const server = await startAssetProject(p, {
        ...storage.getEnv(),
        ...RENDERER_OFF,
        ...PROJECT_ADMIN_ENV,
      })
      try {
        const session = await signInToProject(server.url)

        // WHEN: It is filled
        const { status, body } = await post(server.url, 'fill-letter', { invoice: INVOICE })

        // THEN: The step says partials are not available in Word
        expect(status).toBe(500)
        expect(await runError(server.url, session.cookie, body.id)).toContain(
          'partials are not available in a Word template'
        )
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-PARTIALS-REGRESSION: A developer renders a letter and an email through one shared letterhead and layout',
    { tag: '@regression' },
    async ({ storage, mailpit }) => {
      // GIVEN: One project using the partials in a document, two emails, a
      // bucket template, a recursive partial and a Word template
      const p = await project(
        [
          automation('render-reminder', {
            type: 'document',
            operator: 'generatePdf',
            props: {
              template: {
                inline: '{{> partials/letterhead}}<p>Invoice {{invoice.number}} is overdue.</p>',
              },
              data: { invoice: '{{trigger.data.invoice}}' },
              output: { filename: 'reminder.pdf' },
            },
          }),
          automation(
            'mail-reminder',
            mailStep({
              inline:
                '{{#> layouts/letter}}<p>Invoice {{invoice.number}} is overdue.</p>{{/layouts/letter}}',
            })
          ),
          automation(
            'mail-quote',
            mailStep({
              inline:
                '{{> partials/address customer}}{{> partials/party who=customer role="client"}}',
            })
          ),
          automation(
            'mail-bucket',
            mailStep({ key: '{{trigger.data.templateKey}}', bucket: 'library' })
          ),
          automation('mail-tree', mailStep({ inline: '{{> partials/tree}}' })),
          automation('fill-letter', {
            type: 'document',
            operator: 'generateDocx',
            props: {
              template: { asset: 'templates/letter.docx' },
              output: { filename: 'letter.docx' },
            },
          }),
        ],
        {
          assets: [{ path: 'partials/tree.hbs' }, { path: 'templates/letter.docx' }],
          files: {
            'partials/tree.hbs': '<ul><li>{{> partials/tree}}</li></ul>',
            'templates/letter.docx': buildDocx({ body: wParagraph('{{> partials/letterhead}}') }),
          },
        }
      )
      const server = await startAssetProject(p, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
        ...rendererEnv(),
        ...PROJECT_ADMIN_ENV,
      })
      try {
        const session = await signInToProject(server.url)

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-001: A partial asset is included by its path in a document template and rendered with the same data', async () => {
          const { body } = await post(server.url, 'render-reminder', { invoice: INVOICE })
          const pdf = await readPdf(
            (await storage.getFile((body.output as { key: string }).key)).content
          )
          expect(pdf.pageTexts[0]).toContain('ref INV-2026-042')
        })

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-002: A partial asset is included by its path in an email template', async () => {
          const to = mailpit.email('reminder')
          await post(server.url, 'mail-reminder', { to, invoice: INVOICE })
          expect((await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML).toContain(
            'ref INV-2026-042'
          )
        })

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-003: A layout partial wraps the content of the block that names it where it writes the partial block', async () => {
          const html = (
            await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('reminder'))
          ).HTML
          expect(html).toMatch(/<section><p>Invoice INV-2026-042 is overdue\.<\/p><\/section>/)
          expect(html.indexOf('SIRET')).toBeGreaterThan(html.indexOf('is overdue'))
        })

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-004: A partial given a context or hash arguments renders those values', async () => {
          const to = mailpit.email('quote')
          await post(server.url, 'mail-quote', {
            to,
            customer: { name: 'Acme SARL', city: 'Paris' },
          })
          const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
          expect(html).toContain('<p class="party">Acme SARL (client)</p>')
        })

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-005: A value from data that contains markup is escaped inside a partial as in the template itself', async () => {
          const to = mailpit.email('quote-evil')
          await post(server.url, 'mail-quote', {
            to,
            customer: { name: '<b>Evil</b>', city: 'Paris' },
          })
          expect((await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML).toContain(
            '&lt;b&gt;Evil&lt;/b&gt;'
          )
        })

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-006: An asset or inline template naming an undeclared partial is refused by validate, naming the template and the partial', async () => {
          const missing = await project([
            automation('mail-reminder', mailStep({ inline: '{{> partials/footer}}' })),
          ])
          try {
            const refused = await captureCliCommand('validate', [missing.configPath])
            expect(`${refused.stdout}\n${refused.stderr}`).toContain(
              'includes partial "partials/footer", which no partial asset declares'
            )
          } finally {
            await missing.cleanup()
          }
        })

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-007: A template stored in a bucket can include a declared partial', async () => {
          const to = mailpit.email('bucket')
          const templateKey = await uploadToProjectBucket(server.url, session, {
            bucket: 'library',
            name: 'reminder.html',
            bytes: Buffer.from('{{> partials/letterhead}}'),
            mimeType: 'text/html',
          })
          await post(server.url, 'mail-bucket', { to, templateKey, invoice: INVOICE })
          expect((await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML).toContain(
            'ref INV-2026-042'
          )
        })

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-008: A template stored in a bucket naming an undeclared partial fails the step naming the partial', async () => {
          const templateKey = await uploadToProjectBucket(server.url, session, {
            bucket: 'library',
            name: 'other.html',
            bytes: Buffer.from('{{> partials/secret-footer}}'),
            mimeType: 'text/html',
          })
          const { body } = await post(server.url, 'mail-bucket', {
            to: mailpit.email('x'),
            templateKey,
          })
          expect(await runError(server.url, session.cookie, body.id)).toContain(
            'partial "partials/secret-footer" is not declared in assets'
          )
        })

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-009: A partial including itself fails the step naming the partial and the depth, and the server keeps answering', async () => {
          const { body } = await post(server.url, 'mail-tree', { to: mailpit.email('tree') })
          expect(await runError(server.url, session.cookie, body.id)).toContain(
            'nests more than 10 levels deep'
          )
          expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
        })

        await test.step('APP-AUTOMATION-TEMPLATING-PARTIALS-010: A Word template using a partial fails the step saying partials are not available in Word', async () => {
          const { body } = await post(server.url, 'fill-letter', {})
          expect(await runError(server.url, session.cookie, body.id)).toContain(
            'partials are not available in a Word template'
          )
        })
      } finally {
        await server.cleanup()
        await p.cleanup()
      }
    }
  )
})
