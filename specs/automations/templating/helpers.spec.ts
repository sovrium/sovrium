/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  ALLOW_PRIVATE_OUTBOUND,
  DOCX_MIME,
  RENDERER_OFF,
  buildDocx,
  readPdf,
  readZip,
  rendererEnv,
  startAssetProject,
  wParagraph,
  wordText,
  writeAssetProject,
} from '@/specs/fixtures/documents'
import { readZipBytes } from '@/specs/fixtures/office'
import { expectFailedStep } from '@/specs/fixtures/pdf-tools'
import {
  PROJECT_ADMIN_ENV,
  signInToProject,
  uploadToProjectBucket,
} from '@/specs/fixtures/project-session'
import {
  countColour,
  decodePng,
  differingPixels,
  hasQrFinderPatterns,
  isColour,
  makeSolidPng,
} from '@/specs/fixtures/raster'
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitEmail } from '@/specs/fixtures/email'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the document template helpers
 *
 * User Story: US-AUTOMATIONS-TEMPLATING-HELPERS
 *
 * Each helper is exercised through the cheapest action that shows its output:
 * an email (the delivered HTML, read from Mailpit, no engine) for HTML-mode
 * helpers; a Word document (its XML, no engine) for the Word forms; an SVG
 * render (its pixels, no engine) for pictures and QR codes; and a PDF through
 * the browser engine only where a page is the thing measured.
 */

/** The company logo: a flat red 300 × 100 picture, so a spec can find it in a render. */
const LOGO = makeSolidPng(300, 100, [255, 0, 0])
const RED: readonly [number, number, number] = [255, 0, 0]
const WHITE: readonly [number, number, number] = [255, 255, 255]

/** Seven shipping labels, for the label-sheet specs. */
const LABELS = [
  { name: 'Atelier Dupont', city: 'Lyon' },
  { name: 'Acme SARL', city: 'Paris' },
  { name: 'Brasserie du Port', city: 'Marseille' },
  { name: 'Café Lumière', city: 'Nantes' },
  { name: 'Garage Martin', city: 'Lille' },
  { name: 'Librairie Océan', city: 'Brest' },
  { name: 'Ferme des Saules', city: 'Tours' },
]

interface MailpitPart {
  readonly FileName: string
  readonly ContentType: string
  readonly ContentID: string
}

const inlinePartsOf = (email: MailpitEmail): readonly MailpitPart[] =>
  (email as MailpitEmail & { readonly Inline?: readonly MailpitPart[] }).Inline ?? []

/** Collapse the narrow and plain no-break spaces locales use for grouping. */
const plainSpaces = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ')

/** The bilingual app every locale spec declares: English (en-US) by default, French (fr-FR). */
const LANGUAGES = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
  ],
}

/** One webhook automation per `[name, step]`, each running its step and answering with it. */
const stepApp = (
  automations: readonly (readonly [string, Record<string, unknown>])[],
  extra: Record<string, unknown> = {}
): AppEncoded =>
  ({
    name: 'templating-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'library' }],
    ...extra,
    automations: automations.map(([name, step]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [{ name: 'step', ...step }, respondWithStepOutput('{{steps.step}}')],
    })),
  }) as AppEncoded

/** An email/send step whose HTML template is written inline. */
const mailStep = (inline: string, extra: Record<string, unknown> = {}) => ({
  type: 'email',
  operator: 'send',
  props: {
    to: '{{trigger.data.to}}',
    subject: 'Labels',
    template: { inline },
    data: { labels: '{{trigger.data.labels}}', invoice: '{{trigger.data.invoice}}' },
    ...extra,
  },
})

/** A generateImage step over an inline SVG template, rendered in the binary. */
const svgStep = (inline: string, data: Record<string, unknown> = {}) => ({
  type: 'document',
  operator: 'generateImage',
  props: { template: { inline }, data, output: { filename: 'render.png' } },
})

/** A 400 × 200 white badge drawing `partner.logo` 120 pixels wide at its top-left corner. */
const LOGO_BADGE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
  '<rect width="400" height="200" fill="#ffffff"/>' +
  '{{image partner.logo x=0 y=0 width=120}}</svg>'

/**
 * An automation whose first step renders the company logo (a flat red
 * 300 × 100 picture) and whose second draws it on the badge: the picture
 * `image` reads is a file THIS run produced, named by `{{steps.logo}}`.
 */
const stepProducedLogoAutomation = (name: string) => ({
  name,
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'logo',
      ...svgStep(
        '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100">' +
          '<rect width="300" height="100" fill="#ff0000"/></svg>'
      ),
    },
    { name: 'step', ...svgStep(LOGO_BADGE_SVG, { partner: { logo: '{{steps.logo}}' } }) },
    respondWithStepOutput('{{steps.step}}'),
  ],
})

/** `app` with more automations after its own. */
const withAutomations = (app: AppEncoded, more: readonly object[]): AppEncoded =>
  ({ ...app, automations: [...(app.automations ?? []), ...more] }) as AppEncoded

/**
 * The partner-onboarding project of the picture-origin specs: a badge (SVG),
 * a welcome letter (Word) and a welcome email, each a declared template
 * asset drawing `partner.logo`. Three automations hand the templates the
 * partner exactly as the request posted it — run data — and one control
 * names the logo in its own configuration, the request filling in the key.
 */
const pictureOriginProject = () => {
  const fromRequest = { partner: '{{trigger.data.partner}}' }
  return writeAssetProject(
    {
      name: 'partners-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      buckets: [{ name: 'library' }],
      assets: [
        { path: 'templates/badge.svg' },
        { path: 'templates/letter.docx' },
        { path: 'templates/welcome.html' },
      ],
      automations: [
        projectAutomation('render-badge', {
          type: 'document',
          operator: 'generateImage',
          props: {
            template: { asset: 'templates/badge.svg' },
            data: fromRequest,
            output: { filename: 'badge.png' },
          },
        }),
        projectAutomation('render-named-badge', {
          type: 'document',
          operator: 'generateImage',
          props: {
            template: { asset: 'templates/badge.svg' },
            data: { partner: { logo: { key: '{{trigger.data.logoKey}}', bucket: 'library' } } },
            output: { filename: 'badge.png' },
          },
        }),
        projectAutomation('fill-letter', {
          type: 'document',
          operator: 'generateDocx',
          props: {
            template: { asset: 'templates/letter.docx' },
            data: fromRequest,
            output: { filename: 'letter.docx' },
          },
        }),
        projectAutomation('mail-welcome', {
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.to}}',
            subject: 'Welcome aboard',
            template: { asset: 'templates/welcome.html' },
            data: fromRequest,
          },
        }),
      ],
    },
    {
      'templates/badge.svg': LOGO_BADGE_SVG,
      'templates/letter.docx': buildDocx({
        body: wParagraph('{{image partner.logo width=120}}') + wParagraph('Dear partner,'),
      }),
      'templates/welcome.html': '{{image partner.logo width=120}}<p>Welcome aboard.</p>',
    }
  )
}

/** POST a webhook on a project server; the HTTP status and the run's step statuses and error. */
const runOnProject = async (
  url: string,
  cookie: string,
  automation: string,
  data: Record<string, unknown>
): Promise<{
  readonly status: number
  readonly output: Record<string, unknown> | undefined
  readonly steps: readonly { readonly name: string; readonly status: string }[]
  readonly error: string
}> => {
  const response = await fetch(`${url}/api/automations/${automation}/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const body = (await response.json()) as { id?: string; output?: Record<string, unknown> }
  if (response.status === 200) return { status: 200, output: body.output, steps: [], error: '' }
  const run = (await fetch(`${url}/api/automations/runs/${String(body.id)}`, {
    headers: { cookie },
  }).then((r) => r.json())) as {
    steps?: { name: string; status: string }[]
    error?: string
  }
  return {
    status: response.status,
    output: undefined,
    steps: run.steps ?? [],
    error: String(run.error),
  }
}

const upload = async (
  request: APIRequestContext,
  name: string,
  bytes: Buffer,
  mimeType: string
): Promise<string> => {
  const response = await request.post('/api/buckets/library/files', {
    multipart: { file: { name, mimeType, buffer: bytes } },
  })
  expect(response.status()).toBe(201)
  return (await response.json()).key
}

/** POST a webhook on a CLI-started project and return the step output and status. */
const postProject = async (
  url: string,
  automation: string,
  data: Record<string, unknown>
): Promise<{ readonly status: number; readonly output: Record<string, unknown> }> => {
  const response = await fetch(`${url}/api/automations/${automation}/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const body = (await response.json()) as { output: Record<string, unknown> }
  return { status: response.status, output: body.output }
}

/** A project automation: one step, answering with its output. */
const projectAutomation = (name: string, step: Record<string, unknown>) => ({
  name,
  trigger: { type: 'webhook', method: 'POST' },
  actions: [{ name: 'step', ...step }, respondWithStepOutput('{{steps.step}}')],
})

/** The `<table>` blocks of an HTML part, and the number of cells in each. */
const cellsPerTable = (html: string): readonly number[] =>
  [...html.matchAll(/<table[\s\S]*?<\/table>/g)].map((t) => [...t[0].matchAll(/<td/g)].length)

/** The text of the first element carrying `class="<name>"` in an HTML part. */
const textOfClass = (html: string, name: string): string =>
  new RegExp(`class="${name}">([^<]*)<`).exec(html)?.[1] ?? ''

/** A generateDocx step filling the uploaded statement, one line per entry of `lines`. */
const statementDocxStep = {
  type: 'document',
  operator: 'generateDocx',
  props: {
    template: { key: '{{trigger.data.templateKey}}', bucket: 'library' },
    data: { lines: '{{trigger.data.lines}}' },
    output: { filename: 'statement.docx' },
  },
}

const STATEMENT_DOCX = buildDocx({
  body: wParagraph('Statement') + wParagraph('{{#each lines}}{{this}} | {{/each}}'),
})

/** A statement line as an accounting export writes it. */
const statementLines = (count: number): readonly string[] =>
  Array.from(
    { length: count },
    (_, i) =>
      `2026-09-${String((i % 28) + 1).padStart(2, '0')} Invoice ${String(1000 + i)} 120.00 EUR`
  )

/** The company's handwritten signature: a flat blue picture, declared beside the logo. */
const SIGNATURE = makeSolidPng(300, 100, [0, 0, 255])

/** A label sheet of `size` slots per group, padded. */
const labelSheet = (size: number) =>
  mailStep(
    `{{#each (chunk labels ${String(size)} pad=true)}}<table>{{#each this}}<td>{{#if this}}{{this.name}}{{else}}(empty slot){{/if}}</td>{{/each}}</table>{{/each}}`
  )

/** The badge SVG drawing `brand.logo`, over `data`. */
const brandBadge = (data: Record<string, unknown>) =>
  svgStep(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
      '<rect width="400" height="200" fill="#ffffff"/>' +
      '{{image brand.logo x=0 y=0 width=120}}</svg>',
    data
  )

/** A statement PDF whose footer is `footer`, the brand as the request posts it. */
const brandStatement = (footer: string) => ({
  type: 'document',
  operator: 'generatePdf',
  props: {
    template: { inline: '<p>Statement of account</p>' },
    footer: { inline: footer },
    data: { brand: '{{trigger.data.brand}}' },
    output: { filename: 'statement.pdf' },
  },
})

/**
 * The billing project of the picture-name specs: the logo and the director's
 * signature are both declared assets. Two automations hand the templates the
 * brand exactly as the request posted it (run data); two controls name the
 * logo themselves, in `data` and in the template.
 */
const assetNameProject = () =>
  writeAssetProject(
    {
      name: 'billing-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      assets: [{ path: 'images/logo.png' }, { path: 'images/signature.png' }],
      automations: [
        projectAutomation('badge-from-request', brandBadge({ brand: '{{trigger.data.brand}}' })),
        projectAutomation('badge-named', brandBadge({ brand: { logo: 'images/logo.png' } })),
        projectAutomation(
          'statement-from-request',
          brandStatement('{{image brand.logo width=40}}')
        ),
        projectAutomation(
          'statement-named',
          brandStatement('{{image "images/logo.png" width=40}}<span>Page {{pageNumber}}</span>')
        ),
      ],
    },
    { 'images/logo.png': LOGO, 'images/signature.png': SIGNATURE }
  )

test.describe('US-AUTOMATIONS-TEMPLATING-HELPERS: Document template helpers', () => {
  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-001: chunk cuts a list into groups of the given size, in order, the last group holding what is left',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A label mailing that lays out three labels per sheet
      await startServerWithSchema(
        stepApp([
          [
            'mail-labels',
            mailStep(
              '{{#each (chunk labels 3)}}<table>{{#each this}}<td>{{this.name}}</td>{{/each}}</table>{{/each}}'
            ),
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('warehouse')

      // WHEN: Seven labels are sent
      const response = await request.post('/api/automations/mail-labels/webhook', {
        data: { to, labels: LABELS },
      })

      // THEN: Three sheets of 3, 3 and 1 labels, in the order given
      expect(response.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(cellsPerTable(email.HTML)).toEqual([3, 3, 1])
      const names = [...email.HTML.matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1])
      expect(names).toEqual(LABELS.map((l) => l.name))
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-002: chunk with pad fills the last group with empty entries, so every group has the same number of slots',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A label sheet whose grid must keep three slots per sheet
      await startServerWithSchema(
        stepApp([
          [
            'mail-labels',
            mailStep(
              '{{#each (chunk labels 3 pad=true)}}<table>{{#each this}}<td>{{#if this}}{{this.name}}{{else}}(empty slot){{/if}}</td>{{/each}}</table>{{/each}}'
            ),
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('warehouse')

      // WHEN: Seven labels are sent
      await request.post('/api/automations/mail-labels/webhook', { data: { to, labels: LABELS } })

      // THEN: Every sheet has three slots, the last two of the final sheet empty
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(cellsPerTable(email.HTML)).toEqual([3, 3, 3])
      expect([...email.HTML.matchAll(/\(empty slot\)/g)]).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-003: pageBreak in an HTML template starts a new page of the PDF',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A label sheet printing two labels per page
      await startServerWithSchema(
        stepApp([
          [
            'print-labels',
            {
              type: 'document',
              operator: 'generatePdf',
              props: {
                template: {
                  inline:
                    '{{#each (chunk labels 2)}}<section>{{#each this}}<p>{{this.name}}</p>{{/each}}</section>{{#unless @last}}{{pageBreak}}{{/unless}}{{/each}}',
                },
                data: { labels: '{{trigger.data.labels}}' },
                output: { filename: 'labels.pdf' },
              },
            },
          ],
        ]),
        { env: rendererEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Six labels are printed — far fewer than fill one page
      const response = await request.post('/api/automations/print-labels/webhook', {
        data: { labels: LABELS.slice(0, 6) },
      })

      // THEN: The PDF has three pages, two labels on each, in order
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageCount).toBe(3)
      expect(pdf.pageTexts[0]).toContain('Atelier Dupont')
      expect(pdf.pageTexts[0]).toContain('Acme SARL')
      expect(pdf.pageTexts[1]).toContain('Brasserie du Port')
      expect(pdf.pageTexts[2]).toContain('Librairie Océan')
      expect(pdf.pageTexts[2]).not.toContain('Atelier Dupont')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-004: pageBreak in a Word template inserts a page break into the document',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A Word letter with a page break between its body and its appendix
      await startServerWithSchema(
        stepApp([
          [
            'fill-letter',
            {
              type: 'document',
              operator: 'generateDocx',
              props: {
                template: { key: '{{trigger.data.templateKey}}', bucket: 'library' },
                data: { client: '{{trigger.data.client}}' },
                output: { filename: 'letter.docx' },
              },
            },
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const templateKey = await upload(
        request,
        'letter.docx',
        buildDocx({
          body:
            wParagraph('Dear {{client.name}},') +
            wParagraph('{{pageBreak}}') +
            wParagraph('Appendix: price list'),
        }),
        DOCX_MIME
      )

      // WHEN: It is filled
      const response = await request.post('/api/automations/fill-letter/webhook', {
        data: { templateKey, client: { name: 'Acme SARL' } },
      })

      // THEN: The body holds one page break, between the letter and the appendix
      expect(response.status()).toBe(200)
      const xml =
        readZip((await storage.getFile((await response.json()).output.key)).content)[
          'word/document.xml'
        ] ?? ''
      expect([...xml.matchAll(/<w:br w:type="page"\/>/g)]).toHaveLength(1)
      expect(xml.indexOf('Dear Acme SARL')).toBeLessThan(xml.indexOf('w:type="page"'))
      expect(xml.indexOf('w:type="page"')).toBeLessThan(xml.indexOf('Appendix: price list'))
      expect(xml).not.toContain('pageBreak')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-005: formatCurrency and formatNumber print in the locale of the step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The same amounts mailed by a French step and by a step with no locale
      const body =
        '<p>{{formatCurrency invoice.total "EUR"}} | {{formatNumber invoice.ratio 2}}</p>'
      await startServerWithSchema(
        stepApp(
          [
            ['mail-fr', mailStep(body, { locale: 'fr' })],
            ['mail-default', mailStep(body)],
          ],
          { languages: LANGUAGES }
        )
      )
      await createAuthenticatedAdmin()
      const french = mailpit.email('compta')
      const english = mailpit.email('accounts')
      const invoice = { total: 1234.5, ratio: 0.4567 }

      // WHEN: Both are sent
      await request.post('/api/automations/mail-fr/webhook', { data: { to: french, invoice } })
      await request.post('/api/automations/mail-default/webhook', {
        data: { to: english, invoice },
      })

      // THEN: The French step groups and separates the French way…
      const fr = await mailpit.waitForEmail((e) => e.To[0]?.Address === french)
      expect(plainSpaces(fr.HTML)).toContain('1 234,50 € | 0,46')

      // AND: …and the step with no locale uses the default language (en-US)
      const en = await mailpit.waitForEmail((e) => e.To[0]?.Address === english)
      expect(en.HTML).toContain('€1,234.50 | 0.46')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-006: A locale passed to formatCurrency or formatNumber wins over the locale of the step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A French step that prints one amount for a German subsidiary
      await startServerWithSchema(
        stepApp(
          [
            [
              'mail-fr',
              mailStep(
                '<p>{{formatCurrency invoice.total "EUR" "de-DE"}} | {{formatNumber invoice.ratio 2 "de-DE"}}</p>',
                { locale: 'fr' }
              ),
            ],
          ],
          { languages: LANGUAGES }
        )
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('gmbh')

      // WHEN: It is sent
      await request.post('/api/automations/mail-fr/webhook', {
        data: { to, invoice: { total: 1234.5, ratio: 0.4567 } },
      })

      // THEN: The named locale wins: German grouping and decimal comma
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(plainSpaces(email.HTML)).toContain('1.234,50 € | 0,46')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-007: A template stored in a bucket can use default and the formatting helpers',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A reminder template a business user uploaded into a bucket
      await startServerWithSchema(
        stepApp([
          [
            'mail-reminder',
            {
              type: 'email',
              operator: 'send',
              props: {
                to: '{{trigger.data.to}}',
                subject: 'Reminder',
                template: { key: '{{trigger.data.templateKey}}', bucket: 'library' },
                data: { invoice: '{{trigger.data.invoice}}' },
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const templateKey = await upload(
        request,
        'reminder.html',
        Buffer.from(
          '<p>VAT number: {{default invoice.vat "not provided"}}</p>' +
            '<p>Due on {{formatDate invoice.due "DD/MM/YYYY"}}</p>' +
            '<p>Amount: {{formatNumber invoice.total 2}}</p>'
        ),
        'text/html'
      )
      const to = mailpit.email('client')

      // WHEN: A reminder is sent for an invoice with no VAT number
      await request.post('/api/automations/mail-reminder/webhook', {
        data: { to, templateKey, invoice: { due: '2026-11-15', total: 980 } },
      })

      // THEN: Every helper rendered in the untrusted template
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.HTML).toContain('VAT number: not provided')
      expect(email.HTML).toContain('Due on 15/11/2026')
      expect(email.HTML).toContain('Amount: 980.00')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-008: A template stored in a bucket that calls regex fails the step naming the helper',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The same regex call in a bucket template and in an inline one
      const regexTemplate = '<p>{{#if (regex invoice.customer "^A")}}Key account{{/if}}</p>'
      await startServerWithSchema(
        stepApp([
          [
            'from-bucket',
            {
              type: 'email',
              operator: 'send',
              props: {
                to: '{{trigger.data.to}}',
                subject: 'Statement',
                template: { key: '{{trigger.data.templateKey}}', bucket: 'library' },
                data: { invoice: '{{trigger.data.invoice}}' },
              },
            },
          ],
          ['inline', mailStep(regexTemplate)],
        ])
      )
      await createAuthenticatedAdmin()
      const templateKey = await upload(
        request,
        'statement.html',
        Buffer.from(regexTemplate),
        'text/html'
      )
      const control = mailpit.email('control')

      // WHEN: Both are sent
      const refused = await request.post('/api/automations/from-bucket/webhook', {
        data: { to: mailpit.email('client'), templateKey, invoice: { customer: 'Acme SARL' } },
      })
      await request.post('/api/automations/inline/webhook', {
        data: { to: control, invoice: { customer: 'Acme SARL' } },
      })

      // THEN: The bucket template is refused, naming the helper
      const error = await expectFailedStep(request, refused, 'step')
      expect(error).toContain('regex is not available in a template stored in a bucket')

      // AND: The operator's inline template may use it (the control)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === control)
      expect(email.HTML).toContain('Key account')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-009: image embeds a declared image asset into an HTML render at the given width, and nothing is fetched',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mockServer }) => {
      // GIVEN: A project shipping its logo as an asset, and an HTML card that
      // places it 120 pixels wide on a white page
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'images/logo.png' }],
          automations: [
            projectAutomation('render-card', {
              type: 'document',
              operator: 'generateImage',
              props: {
                template: {
                  inline:
                    '<body style="margin:0;background:#ffffff">{{image "images/logo.png" width=120}}</body>',
                },
                templateType: 'html',
                width: 400,
                height: 200,
                output: { filename: 'card.png' },
              },
            }),
          ],
        },
        { 'images/logo.png': LOGO }
      )
      const server = await startAssetProject(project, {
        ...storage.getEnv(),
        ...rendererEnv(),
        ...ALLOW_PRIVATE_OUTBOUND,
      })
      try {
        // WHEN: The card is rendered
        const { status, output } = await postProject(server.url, 'render-card', {})

        // THEN: The logo is drawn 120 × 40 at the top-left: red there, white beside it
        expect(status).toBe(200)
        const image = decodePng((await storage.getFile(String(output.key))).content)
        expect(isColour(image.pixel(60, 20), RED)).toBe(true)
        expect(isColour(image.pixel(200, 20), WHITE)).toBe(true)
        const red = countColour(image, RED)
        expect(red).toBeGreaterThan(4000)
        expect(red).toBeLessThan(5600)

        // AND: Nothing went to the network for it
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-010: image draws a declared image asset into an SVG render at the given place',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage }) => {
      // GIVEN: A badge SVG placing the logo at (100, 50), 120 pixels wide
      const project = await writeAssetProject(
        {
          name: 'events-app',
          assets: [{ path: 'images/logo.png' }],
          automations: [
            projectAutomation(
              'render-badge',
              svgStep(
                '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
                  '<rect width="400" height="200" fill="#ffffff"/>' +
                  '{{image "images/logo.png" x=100 y=50 width=120}}</svg>'
              )
            ),
          ],
        },
        { 'images/logo.png': LOGO }
      )
      const server = await startAssetProject(project, { ...storage.getEnv(), ...RENDERER_OFF })
      try {
        // WHEN: The badge is rendered — in the binary, no engine
        const { status, output } = await postProject(server.url, 'render-badge', {})

        // THEN: Red inside the logo's box, white outside it
        expect(status).toBe(200)
        const image = decodePng((await storage.getFile(String(output.key))).content)
        expect(isColour(image.pixel(160, 70), RED)).toBe(true)
        expect(isColour(image.pixel(50, 70), WHITE)).toBe(true)
        expect(isColour(image.pixel(160, 120), WHITE)).toBe(true)
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-011: image in an email template attaches the picture to the message and shows it through its content id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: A project whose invoice email carries the logo
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'images/logo.png' }],
          automations: [
            projectAutomation('mail-invoice', {
              type: 'email',
              operator: 'send',
              props: {
                to: '{{trigger.data.to}}',
                subject: 'Your invoice',
                template: {
                  inline: '{{image "images/logo.png" width=120}}<p>Invoice attached.</p>',
                },
              },
            }),
          ],
        },
        { 'images/logo.png': LOGO }
      )
      const server = await startAssetProject(project, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
      })
      const to = mailpit.email('client')
      try {
        // WHEN: The email is sent
        await postProject(server.url, 'mail-invoice', { to })

        // THEN: The logo travels as an inline part the HTML names by content id
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        const parts = inlinePartsOf(email)
        expect(parts).toHaveLength(1)
        expect(parts[0]?.ContentType).toBe('image/png')
        const cid = /src="cid:([^"]+)"/.exec(email.HTML)?.[1]
        expect(cid).toBe(parts[0]?.ContentID)

        // AND: The picture is not inlined as a data: URL, which mail clients drop
        expect(email.HTML).not.toContain('data:image')
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-012: image in a Word template places the picture in the document at the given width',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage }) => {
      // GIVEN: A letterhead Word template that places the logo 120 pixels wide
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'images/logo.png' }, { path: 'templates/letter.docx' }],
          automations: [
            projectAutomation('fill-letter', {
              type: 'document',
              operator: 'generateDocx',
              props: {
                template: { asset: 'templates/letter.docx' },
                output: { filename: 'letter.docx' },
              },
            }),
          ],
        },
        {
          'images/logo.png': LOGO,
          'templates/letter.docx': buildDocx({
            body: wParagraph('{{image "images/logo.png" width=120}}') + wParagraph('Dear client,'),
          }),
        }
      )
      const server = await startAssetProject(project, { ...storage.getEnv(), ...RENDERER_OFF })
      try {
        // WHEN: The letter is filled
        const { status, output } = await postProject(server.url, 'fill-letter', {})

        // THEN: The body holds a picture 120 × 40 pixels (EMU at 96 dpi)…
        expect(status).toBe(200)
        const parts = readZipBytes((await storage.getFile(String(output.key))).content)
        const xml = parts['word/document.xml']?.toString('utf8') ?? ''
        expect(xml).toContain('<w:drawing>')
        expect(xml).toMatch(/<wp:extent cx="1143000" cy="381000"\/>/)

        // AND: …whose bytes are the logo, through an internal relationship
        const media = Object.entries(parts).filter(([name]) => name.startsWith('word/media/'))
        expect(media).toHaveLength(1)
        expect(media[0]?.[1].equals(LOGO)).toBe(true)
        const rels = parts['word/_rels/document.xml.rels']?.toString('utf8') ?? ''
        expect(rels).toMatch(/Type="[^"]*\/image" Target="media\//)
        expect(rels).not.toContain('TargetMode="External"')
        expect(wordText(xml).join('\n')).not.toContain('{{image')
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-013: image draws a stored file the configuration names, or a picture an earlier step of the run produced',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A badge whose configuration names the partner's logo in the
      // library bucket (the request fills in only which key), and a second
      // badge drawing a logo an earlier step of the same run rendered
      await startServerWithSchema(
        withAutomations(
          stepApp([
            [
              'render-badge',
              svgStep(LOGO_BADGE_SVG, {
                partner: {
                  name: '{{trigger.data.name}}',
                  logo: { key: '{{trigger.data.logoKey}}', bucket: 'library' },
                },
              }),
            ],
          ]),
          [stepProducedLogoAutomation('render-generated-badge')]
        ),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const logoKey = await upload(request, 'partner-logo.png', LOGO, 'image/png')

      // WHEN: The first badge is rendered for the uploaded logo
      const named = await request.post('/api/automations/render-badge/webhook', {
        data: { name: 'Acme SARL', logoKey },
      })

      // THEN: The logo the configuration names is drawn at the top-left
      expect(named.status()).toBe(200)
      const badge = decodePng((await storage.getFile((await named.json()).output.key)).content)
      expect(isColour(badge.pixel(60, 20), RED)).toBe(true)
      expect(isColour(badge.pixel(200, 100), WHITE)).toBe(true)

      // WHEN: The second badge is rendered, its logo drawn by the run's first step
      const generated = await request.post('/api/automations/render-generated-badge/webhook', {
        data: {},
      })

      // THEN: The picture that step produced is drawn the same way
      expect(generated.status()).toBe(200)
      const image = decodePng((await storage.getFile((await generated.json()).output.key)).content)
      expect(isColour(image.pixel(60, 20), RED)).toBe(true)
      expect(isColour(image.pixel(200, 100), WHITE)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-014: image given a URL fails the step naming the helper and the value, and nothing is fetched',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A badge whose logo comes from data, on a posture that allows
      // private outbound calls so only the helper's rule can stop a fetch
      await startServerWithSchema(
        stepApp([
          [
            'render-badge',
            svgStep(
              '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">{{image partner.logo width=120}}</svg>',
              { partner: '{{trigger.data.partner}}' }
            ),
          ],
        ]),
        { env: { ...RENDERER_OFF, ...ALLOW_PRIVATE_OUTBOUND } }
      )
      await createAuthenticatedAdmin()
      const url = mockServer.getFileUrl('logo.png')

      // WHEN: A form submits a URL as the logo
      const response = await request.post('/api/automations/render-badge/webhook', {
        data: { partner: { logo: url } },
      })

      // THEN: The step fails naming the helper and the value…
      const error = await expectFailedStep(request, response, 'step')
      expect(error).toContain('image')
      expect(error).toContain('is not a declared asset or a stored file')
      expect(error).toContain(url)

      // AND: …and the URL was never requested
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-015: qrcode draws a QR code of its value into an SVG render, a different value giving a different code',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A ticket SVG with a 290-pixel QR code: a 21-module code plus a
      // 4-module quiet zone on each side, 10 pixels a module
      await startServerWithSchema(
        stepApp([
          [
            'render-ticket',
            svgStep(
              '<svg xmlns="http://www.w3.org/2000/svg" width="290" height="290">' +
                '<rect width="290" height="290" fill="#ffffff"/>' +
                '{{qrcode ticket.code size=290 margin=4 ecc="M"}}</svg>',
              { ticket: '{{trigger.data}}' }
            ),
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const render = async (code: string) => {
        const response = await request.post('/api/automations/render-ticket/webhook', {
          data: { code },
        })
        expect(response.status()).toBe(200)
        return decodePng((await storage.getFile((await response.json()).output.key)).content)
      }

      // WHEN: Tickets are rendered for two codes
      const first = await render('SOV-0042')
      const second = await render('SOV-0043')

      // THEN: Each holds a QR code: the three finder patterns where the
      // standard puts them, inside a white quiet zone
      const code = { x: 40, y: 40, size: 210 }
      expect(hasQrFinderPatterns(first, code, 21)).toBe(true)
      expect(hasQrFinderPatterns(second, code, 21)).toBe(true)
      expect(countColour(first, WHITE, { x: 0, y: 0, width: 290, height: 35 })).toBe(290 * 35)

      // AND: The two values gave two different codes
      expect(differingPixels(first, second)).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-016: qrcode in an email template attaches the code as a picture and shows it through its content id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A ticket email carrying the QR code of the booking
      await startServerWithSchema(
        stepApp([
          [
            'mail-ticket',
            {
              type: 'email',
              operator: 'send',
              props: {
                to: '{{trigger.data.to}}',
                subject: 'Your ticket',
                template: {
                  inline: '<p>Show this at the door:</p>{{qrcode ticket.code size=200}}',
                },
                data: { ticket: '{{trigger.data.ticket}}' },
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('guest')

      // WHEN: The ticket is mailed
      await request.post('/api/automations/mail-ticket/webhook', {
        data: { to, ticket: { code: 'SOV-0042' } },
      })

      // THEN: The code travels as an inline PNG the HTML names by content id,
      // never as inline SVG, which mail clients do not display
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      const parts = inlinePartsOf(email)
      expect(parts).toHaveLength(1)
      expect(parts[0]?.ContentType).toBe('image/png')
      expect(/src="cid:([^"]+)"/.exec(email.HTML)?.[1]).toBe(parts[0]?.ContentID)
      expect(email.HTML).not.toContain('<svg')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-017: qrcode in a Word template fails the step naming the helper',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A Word ticket template asking for a QR code
      await startServerWithSchema(
        stepApp([
          [
            'fill-ticket',
            {
              type: 'document',
              operator: 'generateDocx',
              props: {
                template: { key: '{{trigger.data.templateKey}}', bucket: 'library' },
                data: { ticket: '{{trigger.data.ticket}}' },
                output: { filename: 'ticket.docx' },
              },
            },
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const templateKey = await upload(
        request,
        'ticket.docx',
        buildDocx({ body: wParagraph('{{qrcode ticket.code}}') }),
        DOCX_MIME
      )

      // WHEN: It is filled
      const response = await request.post('/api/automations/fill-ticket/webhook', {
        data: { templateKey, ticket: { code: 'SOV-0042' } },
      })

      // THEN: The step says the helper is not available in Word, and what to use
      const error = await expectFailedStep(request, response, 'step')
      expect(error).toContain('qrcode is not available in a Word template')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-018: image given a stored file the request posted is refused naming the template and the image, and no document is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage, mailpit }) => {
      // GIVEN: A partner-onboarding project whose badge, letter and welcome email each draw the
      // partner's logo, and a logo stored in its bucket
      const project = await pictureOriginProject()
      const server = await startAssetProject(project, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
        ...RENDERER_OFF,
        ...PROJECT_ADMIN_ENV,
      })
      try {
        const { cookie } = await signInToProject(server.url)
        const logoKey = await uploadToProjectBucket(
          server.url,
          { cookie },
          {
            bucket: 'library',
            name: 'partner-logo.png',
            bytes: LOGO,
            mimeType: 'image/png',
          }
        )
        const posted = { name: 'Acme SARL', logo: { key: logoKey, bucket: 'library' } }
        const storedBefore = (await storage.listFiles()).map((file) => file.key).sort()

        // WHEN: A request posts that stored file as the partner's logo to the badge
        const badge = await runOnProject(server.url, cookie, 'render-badge', { partner: posted })

        // THEN: The step fails, naming the template, the image and why
        expect(badge.status).toBe(500)
        expect(badge.steps.find((step) => step.name === 'step')?.status).toBe('failed')
        expect(badge.error).toContain('templates/badge.svg')
        expect(badge.error).toContain('image')
        expect(badge.error).toContain(logoKey)
        expect(badge.error).toContain('run data')

        // AND: The same file posted to the Word letter is refused the same way
        const letter = await runOnProject(server.url, cookie, 'fill-letter', { partner: posted })
        expect(letter.status).toBe(500)
        expect(letter.error).toContain('templates/letter.docx')
        expect(letter.error).toContain(logoKey)
        expect(letter.error).toContain('run data')

        // AND: …and to the welcome email, which is never sent
        const to = mailpit.email('new-partner')
        const mail = await runOnProject(server.url, cookie, 'mail-welcome', { to, partner: posted })
        expect(mail.status).toBe(500)
        expect(mail.error).toContain('templates/welcome.html')
        expect(mail.error).toContain(logoKey)
        expect((await mailpit.getEmails()).filter((e) => e.To[0]?.Address === to)).toHaveLength(0)

        // AND: No document was written by any of the three
        expect((await storage.listFiles()).map((file) => file.key).sort()).toEqual(storedBefore)

        // WHEN: The control badge, whose configuration names the logo, is
        // rendered for the same key (the positive control: the picture is
        // readable and the template draws it; only the posted shape is refused)
        const named = await runOnProject(server.url, cookie, 'render-named-badge', { logoKey })

        // THEN: The logo is drawn at the top-left of the badge
        expect(named.status).toBe(200)
        const image = decodePng((await storage.getFile(String(named.output?.key))).content)
        expect(isColour(image.pixel(60, 20), RED)).toBe(true)
        expect(isColour(image.pixel(200, 100), WHITE)).toBe(true)
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-019: padStart and padEnd never produce more than 10,000 characters, whatever length they are given',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An invoice email padding its numbers, one of them to a length
      // a template typo made fifty thousand
      await startServerWithSchema(
        stepApp([
          [
            'mail-invoice',
            mailStep(
              '<p class="ref">{{padStart invoice.ref 6 "0"}}</p>' +
                '<p class="start">{{padStart invoice.ref 50000 "0"}}</p>' +
                '<p class="end">{{padEnd invoice.ref 99999999 "."}}</p>'
            ),
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('accounting')

      // WHEN: The invoice is sent
      const response = await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, invoice: { ref: '42' } },
      })

      // THEN: The padded numbers stop at 10,000 characters
      expect(response.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(textOfClass(email.HTML, 'start')).toHaveLength(10_000)
      expect(textOfClass(email.HTML, 'start').endsWith('42')).toBe(true)
      expect(textOfClass(email.HTML, 'end')).toHaveLength(10_000)

      // AND: An ordinary pad is untouched (the positive control)
      expect(textOfClass(email.HTML, 'ref')).toBe('000042')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-020: chunk refuses a group size above 1,000 with an error naming the helper and the limit, while a group of up to 1,000 is always padded to its full size',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A 21-label sheet, and a sheet whose size a typo made 5,000
      await startServerWithSchema(
        stepApp([
          ['mail-sheet', labelSheet(21)],
          ['mail-huge-sheet', labelSheet(5000)],
        ])
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('warehouse')
      const typoTo = mailpit.email('warehouse-typo')

      // WHEN: Five labels are sent to each
      const sheetResponse = await request.post('/api/automations/mail-sheet/webhook', {
        data: { to, labels: LABELS.slice(0, 5) },
      })
      const huge = await request.post('/api/automations/mail-huge-sheet/webhook', {
        data: { to: typoTo, labels: LABELS.slice(0, 5) },
      })

      // THEN: The 21-label sheet holds the 5 labels and 16 empty slots
      expect(sheetResponse.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(cellsPerTable(email.HTML)).toEqual([21])
      expect([...email.HTML.matchAll(/\(empty slot\)/g)]).toHaveLength(16)

      // AND: The 5,000 group is refused, naming chunk and the limit, and no
      // message is sent
      const error = await expectFailedStep(request, huge, 'step')
      expect(error).toContain('chunk')
      expect(error).toContain('1000')
      expect((await mailpit.getEmails()).filter((e) => e.To[0]?.Address === typoTo)).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-021: Rendered template text above RENDERER_MAX_OUTPUT_BYTES fails the step with render_limit_exceeded, and nothing is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An install holding rendered output to 4 KB, and a statement
      // template listing every line it is given
      await startServerWithSchema(stepApp([['fill-statement', statementDocxStep]]), {
        env: { RENDERER_MAX_OUTPUT_BYTES: '4096' },
      })
      await createAuthenticatedAdmin()
      const templateKey = await upload(request, 'statement.docx', STATEMENT_DOCX, DOCX_MIME)
      const filesBefore = (await storage.listFiles()).length

      // WHEN: A statement of 300 lines is filled
      const long = await request.post('/api/automations/fill-statement/webhook', {
        data: { templateKey, lines: statementLines(300) },
      })

      // THEN: The step fails with render_limit_exceeded naming the variable,
      // and no document is written
      const error = await expectFailedStep(request, long, 'step')
      expect(error).toContain('render_limit_exceeded')
      expect(error).toContain('RENDERER_MAX_OUTPUT_BYTES')
      expect(await storage.listFiles()).toHaveLength(filesBefore)

      // AND: A three-line statement fits and is written (the positive control)
      const short = await request.post('/api/automations/fill-statement/webhook', {
        data: { templateKey, lines: statementLines(3) },
      })
      expect(short.status()).toBe(200)
      const { output } = await short.json()
      const document = readZip((await storage.getFile(output.key)).content)['word/document.xml']
      expect(document).toContain('Invoice 1002')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-022: An image source given as a plain string from run data never resolves to a declared asset, in a template or a PDF header or footer',
    { tag: ['@spec', '@domain:automations'] },
    async ({ storage }) => {
      // GIVEN: A billing project declaring its logo and the director's
      // signature as assets, and templates drawing `brand.logo` — handed the
      // brand as the request posts it, or naming the logo themselves
      const project = await assetNameProject()
      const server = await startAssetProject(project, {
        ...storage.getEnv(),
        ...rendererEnv(),
        ...PROJECT_ADMIN_ENV,
      })
      try {
        const { cookie } = await signInToProject(server.url)
        const posted = { brand: { logo: 'images/signature.png' } }
        const storedBefore = (await storage.listFiles()).map((file) => file.key).sort()

        // WHEN: A request names the signature as the logo, for the badge and
        // for the statement footer
        const badge = await runOnProject(server.url, cookie, 'badge-from-request', posted)
        const footer = await runOnProject(server.url, cookie, 'statement-from-request', posted)

        // THEN: Both fail, naming the image and why, and nothing is written
        expect(badge.status).toBe(500)
        expect(badge.error).toContain('images/signature.png')
        expect(badge.error).toContain('cannot name a declared asset')
        expect(footer.status).toBe(500)
        expect(footer.error).toContain('images/signature.png')
        expect(footer.error).toContain('cannot name a declared asset')
        expect((await storage.listFiles()).map((file) => file.key).sort()).toEqual(storedBefore)

        // AND: The controls, which name the logo in data and in the template,
        // draw it (the positive control)
        const named = await runOnProject(server.url, cookie, 'badge-named', {})
        expect(named.status).toBe(200)
        const image = decodePng((await storage.getFile(String(named.output?.key))).content)
        expect(isColour(image.pixel(60, 20), RED)).toBe(true)
        const statement = await runOnProject(server.url, cookie, 'statement-named', {})
        expect(statement.status).toBe(200)
        const pdf = await readPdf((await storage.getFile(String(statement.output?.key))).content)
        expect(pdf.pageTexts[0]).toContain('Statement of account')
        expect(pdf.pageTexts[0]).toContain('Page 1')
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-023: get in a template stored in a bucket reads the fields a value itself holds, and renders empty for a name it does not hold',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A permit notice a business user uploaded into a bucket, reading
      // the permit's reference, its city and its builder with get
      await startServerWithSchema(
        stepApp([
          [
            'mail-permit',
            {
              type: 'email',
              operator: 'send',
              props: {
                to: '{{trigger.data.to}}',
                subject: 'Your permit',
                template: { key: '{{trigger.data.templateKey}}', bucket: 'library' },
                data: { permit: '{{trigger.data.permit}}' },
              },
            },
          ],
        ])
      )
      await createAuthenticatedAdmin()
      const templateKey = await upload(
        request,
        'permit.html',
        Buffer.from(
          '<p class="reference">{{get permit "reference"}}</p>' +
            '<p class="city">{{get permit "site.city"}}</p>' +
            '<p class="builder">{{get permit "constructor"}}</p>'
        ),
        'text/html'
      )

      // WHEN: A permit that names its builder is sent, then one that does not
      const namedTo = mailpit.email('named')
      const unnamedTo = mailpit.email('unnamed')
      const permit = { reference: 'PC-2026-0412', site: { city: 'Nantes' } }
      await request.post('/api/automations/mail-permit/webhook', {
        data: {
          to: namedTo,
          templateKey,
          permit: { ...permit, constructor: 'Atelier Bois' },
        },
      })
      await request.post('/api/automations/mail-permit/webhook', {
        data: { to: unnamedTo, templateKey, permit },
      })

      // THEN: The permit's own fields are read, whatever their name (the control)
      const named = await mailpit.waitForEmail((e) => e.To[0]?.Address === namedTo)
      expect(textOfClass(named.HTML, 'reference')).toBe('PC-2026-0412')
      expect(textOfClass(named.HTML, 'city')).toBe('Nantes')
      expect(textOfClass(named.HTML, 'builder')).toBe('Atelier Bois')

      // AND: The builder the second permit does not name renders empty
      const unnamed = await mailpit.waitForEmail((e) => e.To[0]?.Address === unnamedTo)
      expect(textOfClass(unnamed.HTML, 'reference')).toBe('PC-2026-0412')
      expect(unnamed.HTML).toContain('class="builder"')
      expect(textOfClass(unnamed.HTML, 'builder')).toBe('')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-HELPERS-REGRESSION: A developer prints a padded label sheet with page breaks, an invoice with its logo and a ticket with its QR code',
    { tag: '@regression' },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: One app with every helper in play
      await startServerWithSchema(
        withAutomations(
          stepApp(
            [
              [
                'mail-labels',
                mailStep(
                  '{{#each (chunk labels 3 pad=true)}}<table>{{#each this}}<td>{{#if this}}{{this.name}}{{else}}(empty slot){{/if}}</td>{{/each}}</table>{{/each}}'
                ),
              ],
              [
                'print-labels',
                {
                  type: 'document',
                  operator: 'generatePdf',
                  props: {
                    template: {
                      inline:
                        '{{#each (chunk labels 2)}}<section>{{#each this}}<p>{{this.name}}</p>{{/each}}</section>{{#unless @last}}{{pageBreak}}{{/unless}}{{/each}}',
                    },
                    data: { labels: '{{trigger.data.labels}}' },
                    output: { filename: 'labels.pdf' },
                  },
                },
              ],
              [
                'mail-fr',
                mailStep(
                  '<p>{{formatCurrency invoice.total "EUR"}} | {{formatCurrency invoice.total "EUR" "de-DE"}}</p>',
                  { locale: 'fr' }
                ),
              ],
              [
                'render-ticket',
                svgStep(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="290" height="290">' +
                    '<rect width="290" height="290" fill="#ffffff"/>' +
                    '{{qrcode ticket.code size=290 margin=4 ecc="M"}}</svg>',
                  { ticket: '{{trigger.data}}' }
                ),
              ],
              [
                'render-badge',
                svgStep(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
                    '<rect width="400" height="200" fill="#ffffff"/>' +
                    '{{image partner.logo x=0 y=0 width=120}}</svg>',
                  { partner: '{{trigger.data.partner}}' }
                ),
              ],
              [
                'render-named-badge',
                svgStep(LOGO_BADGE_SVG, {
                  partner: { logo: { key: '{{trigger.data.logoKey}}', bucket: 'library' } },
                }),
              ],
              [
                'fill-docx',
                {
                  type: 'document',
                  operator: 'generateDocx',
                  props: {
                    template: { key: '{{trigger.data.templateKey}}', bucket: 'library' },
                    data: { ticket: '{{trigger.data.ticket}}' },
                    output: { filename: 'filled.docx' },
                  },
                },
              ],
              [
                'from-bucket',
                {
                  type: 'email',
                  operator: 'send',
                  props: {
                    to: '{{trigger.data.to}}',
                    subject: 'Statement',
                    template: { key: '{{trigger.data.templateKey}}', bucket: 'library' },
                    data: { invoice: '{{trigger.data.invoice}}' },
                  },
                },
              ],
              [
                'mail-ticket',
                {
                  type: 'email',
                  operator: 'send',
                  props: {
                    to: '{{trigger.data.to}}',
                    subject: 'Your ticket',
                    template: { inline: '{{qrcode ticket.code size=200}}' },
                    data: { ticket: '{{trigger.data.ticket}}' },
                  },
                },
              ],
            ],
            { languages: LANGUAGES }
          ),
          [stepProducedLogoAutomation('render-generated-badge')]
        ),
        { env: { ...rendererEnv(), ...ALLOW_PRIVATE_OUTBOUND } }
      )
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-001: chunk cuts a list into groups of the given size, in order, the last group holding what is left', async () => {
        const to = mailpit.email('warehouse')
        await request.post('/api/automations/mail-labels/webhook', { data: { to, labels: LABELS } })
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        expect(email.HTML.indexOf('Atelier Dupont')).toBeLessThan(
          email.HTML.indexOf('Ferme des Saules')
        )
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-002: chunk with pad fills the last group with empty entries, so every group has the same number of slots', async () => {
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === mailpit.email('warehouse')
        )
        expect(cellsPerTable(email.HTML)).toEqual([3, 3, 3])
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-003: pageBreak in an HTML template starts a new page of the PDF', async () => {
        const response = await request.post('/api/automations/print-labels/webhook', {
          data: { labels: LABELS.slice(0, 6) },
        })
        const pdf = await readPdf(
          (await storage.getFile((await response.json()).output.key)).content
        )
        expect(pdf.pageCount).toBe(3)
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-005: formatCurrency and formatNumber print in the locale of the step', async () => {
        const to = mailpit.email('compta')
        await request.post('/api/automations/mail-fr/webhook', {
          data: { to, invoice: { total: 1234.5 } },
        })
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        expect(plainSpaces(email.HTML)).toContain('1 234,50 €')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-006: A locale passed to formatCurrency or formatNumber wins over the locale of the step', async () => {
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === mailpit.email('compta')
        )
        expect(plainSpaces(email.HTML)).toContain('1.234,50 €')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-013: image draws a stored file the configuration names, or a picture an earlier step of the run produced', async () => {
        const logoKey = await upload(request, 'partner-logo.png', LOGO, 'image/png')
        const named = await request.post('/api/automations/render-named-badge/webhook', {
          data: { logoKey },
        })
        const badge = decodePng((await storage.getFile((await named.json()).output.key)).content)
        expect(isColour(badge.pixel(60, 20), RED)).toBe(true)
        const generated = await request.post('/api/automations/render-generated-badge/webhook', {
          data: {},
        })
        const image = decodePng(
          (await storage.getFile((await generated.json()).output.key)).content
        )
        expect(isColour(image.pixel(60, 20), RED)).toBe(true)
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-014: image given a URL fails the step naming the helper and the value, and nothing is fetched', async () => {
        const response = await request.post('/api/automations/render-badge/webhook', {
          data: { partner: { logo: mockServer.getFileUrl('logo.png') } },
        })
        expect(await expectFailedStep(request, response, 'step')).toContain(
          'is not a declared asset or a stored file'
        )
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-015: qrcode draws a QR code of its value into an SVG render, a different value giving a different code', async () => {
        const response = await request.post('/api/automations/render-ticket/webhook', {
          data: { code: 'SOV-0042' },
        })
        const image = decodePng((await storage.getFile((await response.json()).output.key)).content)
        expect(hasQrFinderPatterns(image, { x: 40, y: 40, size: 210 }, 21)).toBe(true)
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-004: pageBreak in a Word template inserts a page break into the document', async () => {
        const templateKey = await upload(
          request,
          'letter.docx',
          buildDocx({
            body: wParagraph('Letter') + wParagraph('{{pageBreak}}') + wParagraph('Appendix'),
          }),
          DOCX_MIME
        )
        const response = await request.post('/api/automations/fill-docx/webhook', {
          data: { templateKey },
        })
        const xml =
          readZip((await storage.getFile((await response.json()).output.key)).content)[
            'word/document.xml'
          ] ?? ''
        expect(xml).toContain('<w:br w:type="page"/>')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-007: A template stored in a bucket can use default and the formatting helpers', async () => {
        const to = mailpit.email('client')
        const templateKey = await upload(
          request,
          'reminder.html',
          Buffer.from('<p>VAT number: {{default invoice.vat "not provided"}}</p>'),
          'text/html'
        )
        await request.post('/api/automations/from-bucket/webhook', {
          data: { to, templateKey, invoice: {} },
        })
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        expect(email.HTML).toContain('VAT number: not provided')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-008: A template stored in a bucket that calls regex fails the step naming the helper', async () => {
        const templateKey = await upload(
          request,
          'statement.html',
          Buffer.from('<p>{{#if (regex invoice.customer "^A")}}Key account{{/if}}</p>'),
          'text/html'
        )
        const response = await request.post('/api/automations/from-bucket/webhook', {
          data: { to: mailpit.email('other'), templateKey, invoice: { customer: 'Acme SARL' } },
        })
        expect(await expectFailedStep(request, response, 'step')).toContain(
          'regex is not available in a template stored in a bucket'
        )
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-023: get in a template stored in a bucket reads the fields a value itself holds, and renders empty for a name it does not hold', async () => {
        const templateKey = await upload(
          request,
          'invoice.html',
          Buffer.from(
            '<p class="site">{{get invoice "site.city"}}</p>' +
              '<p class="builder">{{get invoice "constructor"}}</p>'
          ),
          'text/html'
        )
        const site = { city: 'Nantes' }
        const namedTo = mailpit.email('named-builder')
        await request.post('/api/automations/from-bucket/webhook', {
          data: { to: namedTo, templateKey, invoice: { site, constructor: 'Atelier Bois' } },
        })
        const named = await mailpit.waitForEmail((e) => e.To[0]?.Address === namedTo)
        expect(textOfClass(named.HTML, 'builder')).toBe('Atelier Bois')
        const unnamedTo = mailpit.email('unnamed-builder')
        await request.post('/api/automations/from-bucket/webhook', {
          data: { to: unnamedTo, templateKey, invoice: { site } },
        })
        const unnamed = await mailpit.waitForEmail((e) => e.To[0]?.Address === unnamedTo)
        expect(textOfClass(unnamed.HTML, 'site')).toBe('Nantes')
        expect(unnamed.HTML).toContain('class="builder"')
        expect(textOfClass(unnamed.HTML, 'builder')).toBe('')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-016: qrcode in an email template attaches the code as a picture and shows it through its content id', async () => {
        const to = mailpit.email('guest')
        await request.post('/api/automations/mail-ticket/webhook', {
          data: { to, ticket: { code: 'SOV-0042' } },
        })
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        expect(inlinePartsOf(email)[0]?.ContentType).toBe('image/png')
        expect(email.HTML).not.toContain('<svg')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-017: qrcode in a Word template fails the step naming the helper', async () => {
        const templateKey = await upload(
          request,
          'ticket.docx',
          buildDocx({ body: wParagraph('{{qrcode ticket.code}}') }),
          DOCX_MIME
        )
        const response = await request.post('/api/automations/fill-docx/webhook', {
          data: { templateKey, ticket: { code: 'SOV-0042' } },
        })
        expect(await expectFailedStep(request, response, 'step')).toContain(
          'qrcode is not available in a Word template'
        )
      })

      // The logo as a declared asset, in HTML, SVG, email and Word
      const project = await writeAssetProject(
        {
          name: 'billing-app',
          assets: [{ path: 'images/logo.png' }, { path: 'templates/letter.docx' }],
          automations: [
            projectAutomation('html-card', {
              type: 'document',
              operator: 'generateImage',
              props: {
                template: {
                  inline:
                    '<body style="margin:0;background:#ffffff">{{image "images/logo.png" width=120}}</body>',
                },
                templateType: 'html',
                width: 400,
                height: 200,
                output: { filename: 'card.png' },
              },
            }),
            projectAutomation(
              'svg-badge',
              svgStep(
                '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
                  '<rect width="400" height="200" fill="#ffffff"/>' +
                  '{{image "images/logo.png" x=100 y=50 width=120}}</svg>'
              )
            ),
            projectAutomation('mail-invoice', {
              type: 'email',
              operator: 'send',
              props: {
                to: '{{trigger.data.to}}',
                subject: 'Your invoice',
                template: { inline: '{{image "images/logo.png" width=120}}' },
              },
            }),
            projectAutomation('word-letter', {
              type: 'document',
              operator: 'generateDocx',
              props: {
                template: { asset: 'templates/letter.docx' },
                output: { filename: 'letter.docx' },
              },
            }),
          ],
        },
        {
          'images/logo.png': LOGO,
          'templates/letter.docx': buildDocx({
            body: wParagraph('{{image "images/logo.png" width=120}}'),
          }),
        }
      )
      const server = await startAssetProject(project, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
        ...rendererEnv(),
      })
      try {
        await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-009: image embeds a declared image asset into an HTML render at the given width, and nothing is fetched', async () => {
          const { output } = await postProject(server.url, 'html-card', {})
          const image = decodePng((await storage.getFile(String(output.key))).content)
          expect(isColour(image.pixel(60, 20), RED)).toBe(true)
          expect(isColour(image.pixel(200, 20), WHITE)).toBe(true)
        })

        await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-010: image draws a declared image asset into an SVG render at the given place', async () => {
          const { output } = await postProject(server.url, 'svg-badge', {})
          const image = decodePng((await storage.getFile(String(output.key))).content)
          expect(isColour(image.pixel(160, 70), RED)).toBe(true)
        })

        await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-011: image in an email template attaches the picture to the message and shows it through its content id', async () => {
          const to = mailpit.email('invoice-client')
          await postProject(server.url, 'mail-invoice', { to })
          const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
          expect(/src="cid:([^"]+)"/.exec(email.HTML)?.[1]).toBe(inlinePartsOf(email)[0]?.ContentID)
        })

        await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-012: image in a Word template places the picture in the document at the given width', async () => {
          const { output } = await postProject(server.url, 'word-letter', {})
          const parts = readZipBytes((await storage.getFile(String(output.key))).content)
          expect(parts['word/document.xml']?.toString('utf8')).toMatch(
            /<wp:extent cx="1143000" cy="381000"\/>/
          )
        })
      } finally {
        await server.cleanup()
        await project.cleanup()
      }

      // GIVEN: The partner-onboarding project, with the partner's logo stored in its bucket
      const originProject = await pictureOriginProject()
      const originServer = await startAssetProject(originProject, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
        ...RENDERER_OFF,
        ...PROJECT_ADMIN_ENV,
      })
      try {
        const { cookie, logoKey } =
          await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-REGRESSION-2: A webhook caller cannot embed a stored file of the bucket into a generated document', async () => {
            const signedIn = await signInToProject(originServer.url)
            const key = await uploadToProjectBucket(
              originServer.url,
              { cookie: signedIn.cookie },
              {
                bucket: 'library',
                name: 'partner-logo.png',
                bytes: LOGO,
                mimeType: 'image/png',
              }
            )
            return { cookie: signedIn.cookie, logoKey: key }
          })

        const posted = { logo: { key: logoKey, bucket: 'library' } }

        await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-018: image given a stored file the request posted is refused naming the template and the image, and no document is written', async () => {
          const storedBefore = (await storage.listFiles()).map((file) => file.key).sort()
          const badge = await runOnProject(originServer.url, cookie, 'render-badge', {
            partner: posted,
          })
          expect(badge.status).toBe(500)
          expect(badge.error).toContain('templates/badge.svg')
          expect(badge.error).toContain(logoKey)
          const letter = await runOnProject(originServer.url, cookie, 'fill-letter', {
            partner: posted,
          })
          expect(letter.error).toContain('templates/letter.docx')
          const to = mailpit.email('new-partner')
          const mail = await runOnProject(originServer.url, cookie, 'mail-welcome', {
            to,
            partner: posted,
          })
          expect(mail.error).toContain('templates/welcome.html')
          expect((await storage.listFiles()).map((file) => file.key).sort()).toEqual(storedBefore)
          const named = await runOnProject(originServer.url, cookie, 'render-named-badge', {
            logoKey,
          })
          const image = decodePng((await storage.getFile(String(named.output?.key))).content)
          expect(isColour(image.pixel(60, 20), RED)).toBe(true)
        })
      } finally {
        await originServer.cleanup()
        await originProject.cleanup()
      }

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-019: padStart and padEnd never produce more than 10,000 characters, whatever length they are given', async () => {
        await startServerWithSchema(
          stepApp([
            [
              'mail-invoice',
              mailStep(
                '<p class="ref">{{padStart invoice.ref 6 "0"}}</p><p class="start">{{padStart invoice.ref 50000 "0"}}</p>'
              ),
            ],
            [
              'mail-sheet',
              mailStep(
                '{{#each (chunk labels 21 pad=true)}}<table>{{#each this}}<td>{{this.name}}</td>{{/each}}</table>{{/each}}'
              ),
            ],
            ['mail-huge-sheet', mailStep('{{#each (chunk labels 5000)}}<p>x</p>{{/each}}')],
          ])
        )
        await createAuthenticatedAdmin()
        const to = mailpit.email('padded-invoice')
        await request.post('/api/automations/mail-invoice/webhook', {
          data: { to, invoice: { ref: '42' } },
        })
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        expect(textOfClass(email.HTML, 'start')).toHaveLength(10_000)
        expect(textOfClass(email.HTML, 'ref')).toBe('000042')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-020: chunk refuses a group size above 1,000 with an error naming the helper and the limit, while a group of up to 1,000 is always padded to its full size', async () => {
        const to = mailpit.email('sheet-21')
        await request.post('/api/automations/mail-sheet/webhook', {
          data: { to, labels: LABELS.slice(0, 5) },
        })
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        expect(cellsPerTable(email.HTML)).toEqual([21])
        const huge = await request.post('/api/automations/mail-huge-sheet/webhook', {
          data: { to: mailpit.email('sheet-huge'), labels: LABELS },
        })
        expect(await expectFailedStep(request, huge, 'step')).toContain('chunk')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-021: Rendered template text above RENDERER_MAX_OUTPUT_BYTES fails the step with render_limit_exceeded, and nothing is written', async () => {
        await startServerWithSchema(stepApp([['fill-statement', statementDocxStep]]), {
          env: { RENDERER_MAX_OUTPUT_BYTES: '4096' },
        })
        await createAuthenticatedAdmin()
        const templateKey = await upload(request, 'statement.docx', STATEMENT_DOCX, DOCX_MIME)
        const filesBefore = (await storage.listFiles()).length
        const long = await request.post('/api/automations/fill-statement/webhook', {
          data: { templateKey, lines: statementLines(300) },
        })
        expect(await expectFailedStep(request, long, 'step')).toContain('render_limit_exceeded')
        expect(await storage.listFiles()).toHaveLength(filesBefore)
      })

      const nameProject = await assetNameProject()
      const nameServer = await startAssetProject(nameProject, {
        ...storage.getEnv(),
        ...RENDERER_OFF,
        ...PROJECT_ADMIN_ENV,
      })
      try {
        await test.step('APP-AUTOMATION-TEMPLATING-HELPERS-022: An image source given as a plain string from run data never resolves to a declared asset, in a template or a PDF header or footer', async () => {
          const { cookie } = await signInToProject(nameServer.url)
          const posted = { brand: { logo: 'images/signature.png' } }
          const badge = await runOnProject(nameServer.url, cookie, 'badge-from-request', posted)
          expect(badge.error).toContain('cannot name a declared asset')
          const footer = await runOnProject(
            nameServer.url,
            cookie,
            'statement-from-request',
            posted
          )
          expect(footer.error).toContain('cannot name a declared asset')
          const named = await runOnProject(nameServer.url, cookie, 'badge-named', {})
          expect(named.status).toBe(200)
        })
      } finally {
        await nameServer.cleanup()
        await nameProject.cleanup()
      }
    }
  )
})
