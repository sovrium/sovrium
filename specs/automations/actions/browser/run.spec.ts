/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  BROWSER_STEP,
  PORTAL_SECRETS,
  browserApp,
  browserEnv,
  readBrowserRun,
  runBrowserAutomation,
  signInSteps,
} from '@/specs/fixtures/browser'
import { startBrowserSite, type BrowserSite } from '@/specs/fixtures/browser-site'
import { startAssetProject, writeAssetProject } from '@/specs/fixtures/documents'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Browser Run Action — fixed steps on a site with no API
 *
 * User Story: US-AUTOMATIONS-ACTIONS-BROWSER-001
 * Source: src/domain/models/app/automations/actions/browser/
 *
 * Every spec drives the hermetic test site (`specs/fixtures/browser-site.ts`)
 * through Playwright's own Chromium on the `chrome` backend, and asserts what
 * the SITE received or what the run reported. Server + Chrome only: WebKit and
 * the desktop app are checked by hand (ADR-043, "What was not run").
 */

let site: BrowserSite

test.beforeEach(async () => {
  site = await startBrowserSite()
})

test.afterEach(async () => {
  await site.close()
})

/** The steps that fill the declaration form, up to (not including) the submit. */
const fillDeclaration = (origin: string) => [
  { do: 'goto', url: `${origin}/declarations/new` },
  { do: 'select', target: { label: 'Period' }, option: 'September 2026' },
  { do: 'fill', target: { label: 'Amount (EUR)' }, value: '1250.40' },
  { do: 'fill', target: { label: 'Comment' }, value: 'Includes the Lyon office' },
  { do: 'check', target: { label: 'I certify this declaration is accurate' } },
]

/** Events the site recorded since an index. */
const eventsSince = (from: number) => site.events().slice(from)

/** A browser run on the test site, as one action of a webhook automation. */
const browseSite = (steps: readonly unknown[]) => ({
  name: BROWSER_STEP,
  type: 'browser',
  operator: 'run',
  props: { allowedHosts: [site.host], steps },
})

/** A webhook automation running the template `open-page` with the variables given. */
const templateUsedBy = (vars: Record<string, string>) => ({
  name: 'open-from-portal',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [{ name: 'openIt', $ref: 'open-page', $vars: vars }],
})

/** A browser run that fills and submits the declaration form with the values given. */
const declarationRun = (values: {
  readonly period: string
  readonly amount: string
  readonly comment: string
}) =>
  browseSite([
    { do: 'goto', url: `${site.origin}/declarations/new` },
    { do: 'select', target: { label: 'Period' }, option: values.period },
    { do: 'fill', target: { label: 'Amount (EUR)' }, value: values.amount },
    { do: 'fill', target: { label: 'Comment' }, value: values.comment },
    { do: 'check', target: { label: 'I certify this declaration is accurate' } },
    { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
    { do: 'assert', url: '/confirmation' },
  ])

/** A webhook-triggered automation. */
const webhook = (name: string, actions: readonly unknown[]) => ({
  name,
  trigger: { type: 'webhook', method: 'POST' },
  actions,
})

/**
 * A run that types `value` into the "Card number" field of `page`, leaves the
 * field, then checks the element `shown` for a text it does not hold
 * (APP-AUTOMATION-ACTION-BROWSER-RUN-030).
 */
const checkEcho = (page: string, value: string, shown: string) => ({
  allowedHosts: [site.host],
  timeouts: { stepMs: 2000 },
  steps: [
    { do: 'goto', url: `${site.origin}${page}` },
    { do: 'fill', target: { label: 'Card number' }, value },
    { do: 'press', key: 'Tab', target: { label: 'Card number' } },
    { do: 'assert', target: { selector: shown }, text: 'Card accepted' },
  ],
})

/** The declaration form sent with `files` as its receipt. */
const declareWith = (files: readonly unknown[]) =>
  browseSite([
    { do: 'goto', url: `${site.origin}/declarations/new` },
    { do: 'select', target: { label: 'Period' }, option: 'September 2026' },
    { do: 'upload', target: { label: 'Receipt' }, files },
    { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
  ])

/** The ways a script may run the browser: straight, or in a loop or a branch it builds. */
const BROWSING_ROADS = ['direct', 'loop', 'branch', 'branch in a loop'] as const

/** A code step sending the declaration by the road the request names, with the receipt it lists. */
const declareFromCode = () => ({
  name: 'script',
  type: 'code',
  operator: 'runTypescript',
  props: {
    inputData: {
      declaration: JSON.stringify(declareWith([]).props),
      road: '{{trigger.data.road}}',
      files: '{{trigger.data.files}}',
    },
    code: `async function execute(context: CodeContext) {
      const { declaration, road, files }: any = context.inputData
      const actions: any = context.actions
      const props = JSON.parse(declaration)
      const steps = props.steps.map((step: any) => (step.do === 'upload' ? { ...step, files } : step))
      const browse = { name: 'browse', type: 'browser', operator: 'run', props: { ...props, steps } }
      const loop = (step: any) => ({
        name: 'each', type: 'loop', operator: 'each', props: { items: ['one'], actions: [step] },
      })
      const branch = (step: any) => ({
        name: 'choice', type: 'path', operator: 'branch',
        props: { mode: 'all-matching', paths: [{ name: 'always', actions: [step] }] },
      })
      const roads: any = {
        'direct': browse,
        'loop': loop(browse),
        'branch': branch(browse),
        'branch in a loop': loop(branch(browse)),
      }
      const outer = roads[road]
      try {
        await actions[outer.type][outer.operator](outer.props)
        return { told: 'sent' }
      } catch (error) {
        return { told: String((error as Error).message) }
      }
    }`,
  },
})

/** A code step running the named action `name`. */
const callNamedAction = (name: string) => ({
  name: 'script',
  type: 'code',
  operator: 'runTypescript',
  props: {
    code: `async function execute(context: CodeContext) {
      await context.actions.ref('${name}')
      return {}
    }`,
  },
})

/** A loop running `step` once for each month the request lists. */
const forEachMonth = (step: unknown) => ({
  name: 'eachMonth',
  type: 'loop',
  operator: 'each',
  props: { items: '{{trigger.data.months}}', actions: [step] },
})

/**
 * The declarations desk: a script that attaches what the request lists, and the
 * same form with its receipt written in the configuration, in every place a
 * browser step can stand there.
 */
const receiptsApp = (terms: string) => {
  const scan = { key: 'receipt-scan.pdf', bucket: 'scans' }
  return {
    ...browserApp({}),
    buckets: [{ name: 'scans' }],
    tables: [
      {
        id: 1,
        name: 'claims',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'scan', type: 'single-attachment', bucket: 'scans' },
        ],
      },
    ],
    actions: [
      { name: 'declare-with-the-scan', action: declareWith([scan]) },
      { name: 'declare-each-month', action: forEachMonth(declareWith([scan])) },
    ],
    automations: [
      webhook('declare-from-code', [
        {
          name: 'writeReceipt',
          type: 'file',
          operator: 'generateCsv',
          props: { data: '{{trigger.data.lines}}', filename: 'receipt.csv' },
        },
        declareFromCode(),
      ]),
      webhook('written-bucket-file', [declareWith([scan])]),
      webhook('written-record', [
        declareWith([{ record: { table: 'claims', id: '1', field: 'scan' } }]),
      ]),
      webhook('written-url', [declareWith([{ url: terms }])]),
      webhook('written-in-a-loop', [forEachMonth(declareWith([scan]))]),
      webhook('named-action-from-code', [callNamedAction('declare-with-the-scan')]),
      webhook('named-loop-from-code', [callNamedAction('declare-each-month')]),
    ],
  }
}

/** The files the configuration writes in an upload, by automation, and the name the site receives. */
const WRITTEN_RECEIPTS = [
  ['written-bucket-file', /^receipt-scan\.pdf$/],
  ['written-record', /claim\.pdf$/],
  ['written-url', /^terms\.pdf$/],
  ['written-in-a-loop', /^receipt-scan\.pdf$/],
  ['named-action-from-code', /^receipt-scan\.pdf$/],
  ['named-loop-from-code', /^receipt-scan\.pdf$/],
] as const

/** The bytes of a small PDF naming itself. */
const smallPdf = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`)

/** The desk's files: a scan in the bucket, a claim holding its own, and terms on another server. */
const storeReceipts = async (
  request: APIRequestContext,
  storage: {
    readonly uploadFile: (
      key: string,
      bytes: Buffer,
      type: string,
      bucket: string
    ) => Promise<unknown>
  },
  mockServer: Pick<MockServer, 'seedFile'>
): Promise<string> => {
  await storage.uploadFile('receipt-scan.pdf', smallPdf('Receipt'), 'application/pdf', 'scans')
  await mockServer.seedFile('terms.pdf', smallPdf('Terms'), 'application/pdf')
  const upload = await request.post('/api/buckets/scans/files', {
    multipart: {
      file: { name: 'claim.pdf', mimeType: 'application/pdf', buffer: smallPdf('Claim') },
    },
  })
  expect(upload.status()).toBe(201)
  const claim = await request.post('/api/tables/claims/records', {
    data: { title: 'Train Paris-Lyon', scan: String((await upload.json()).key) },
  })
  expect(claim.status()).toBe(201)
  return String((await claim.json()).id)
}

/** The site received the receipt of every upload the configuration wrote. */
const expectWrittenUploadsReceived = async (request: APIRequestContext): Promise<void> => {
  for (const [automation, name] of WRITTEN_RECEIPTS) {
    const before = site.submissions().length
    const run = await runBrowserAutomation(request, automation, { months: ['September'] })
    expect(run.status, `${automation}: ${run.error}`).toBe('completed')
    expect(site.submissions(), automation).toHaveLength(before + 1)
    expect(site.submissions().at(-1)?.receipt?.name, automation).toMatch(name)
  }
}

/**
 * A script's upload names only a file its run produced: a stored file, a
 * record's or an address is refused by every road before the form is sent, and
 * the receipt an earlier step of the run wrote is attached.
 */
const expectScriptToUploadOnlyFilesOfItsRun = async (
  request: APIRequestContext,
  chosen: readonly (readonly [string, unknown])[]
): Promise<void> => {
  const declare = async (road: string, file: unknown): Promise<string> => {
    const run = await runBrowserAutomation(request, 'declare-from-code', {
      road,
      files: [file],
      lines: [{ date: '2026-09-12', label: 'Train Paris-Lyon', amount: '84.50' }],
    })
    const { steps } = JSON.parse(run.raw) as {
      readonly steps: readonly { readonly name: string; readonly output?: unknown }[]
    }
    const output = steps.find((step) => step.name === 'script')?.output
    const { told } = (typeof output === 'string' ? JSON.parse(output) : output) as {
      readonly told: string
    }
    return told
  }

  // WHEN: the script passes on a file the request chose, by each road
  const before = site.submissions().length
  const told: (readonly [string, string])[] = []
  for (const road of BROWSING_ROADS) {
    for (const [label, file] of chosen) {
      const answer = await declare(road, file)
      const isRefused = answer.includes('(upload)') && /run data/i.test(answer)
      told.push([`${road}, ${label}`, isRefused ? 'refused as run data' : answer])
    }
  }

  // THEN: each upload is refused as a file chosen by run data, and the site received no form
  expect(Object.fromEntries(told)).toEqual(
    Object.fromEntries(told.map(([cell]) => [cell, 'refused as run data']))
  )
  expect(site.submissions()).toHaveLength(before)

  // WHEN: the script passes on the receipt an earlier step of its run wrote
  for (const [index, road] of BROWSING_ROADS.entries()) {
    expect(await declare(road, { step: 'writeReceipt' }), road).toBe('sent')

    // THEN: the site received it
    expect(site.submissions(), road).toHaveLength(before + index + 1)
    expect(site.submissions().at(-1)?.receipt?.name, road).toBe('receipt.csv')
  }
}

/** A private file the app declares is attached where the configuration writes it, and by a script never. */
const expectAssetUploadedByTheConfigurationAlone = async (): Promise<void> => {
  const mandate = { asset: 'forms/mandate.pdf' }
  const project = await writeAssetProject(
    {
      ...browserApp({}),
      assets: [{ path: mandate.asset }],
      automations: [
        webhook('written-asset', [declareWith([mandate])]),
        webhook('declare-from-code', [
          declareFromCode(),
          respondWithStepOutput('{{steps.script.told}}'),
        ]),
      ],
    },
    { [mandate.asset]: '%PDF-1.4\n% Mandate\n%%EOF\n' }
  )
  try {
    const server = await startAssetProject(project, browserEnv())
    const run = (automation: string, data: unknown) =>
      fetch(`${server.url}/api/automations/${automation}/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })

    // WHEN: the configuration attaches the declared mandate
    const before = site.submissions().length
    expect((await run('written-asset', {})).status).toBe(200)

    // THEN: the site received it
    expect(site.submissions()).toHaveLength(before + 1)
    expect(site.submissions().at(-1)?.receipt?.name).toBe('mandate.pdf')

    // WHEN: the script attaches it, by each road
    for (const road of BROWSING_ROADS) {
      const answer = await run('declare-from-code', { road, files: [mandate] })

      // THEN: it is refused as a file chosen by run data, and the site received nothing more
      expect(String((await answer.json()).output), road).toMatch(/\(upload\).*run data/i)
      expect(site.submissions(), road).toHaveLength(before + 1)
    }
  } finally {
    await project.cleanup()
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-BROWSER-001: Run', () => {
  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-001: goto, fill, select, check and click fill and submit a form in the declared order, and the site receives exactly the values given',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that fills the declaration form and submits it
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            steps: [
              ...fillDeclaration(site.origin),
              { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
              { do: 'assert', url: '/confirmation' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The run completes and ends on the confirmation page
      expect(run.status).toBe('completed')
      expect(run.output?.url).toContain('/confirmation')

      // AND: The site received exactly one declaration, with exactly those values
      expect(site.submissions()).toEqual([
        {
          reference: 'REF-0001',
          period: '2026-09',
          amount: '1250.40',
          certified: true,
          comment: 'Includes the Lyon office',
        },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-002: Each way of finding an element (role with name, label, text, placeholder, testId, selector) reaches the intended element',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A customers page with one element per way of finding it, and
      // an automation that acts on each through a different locator
      await startServerWithSchema(
        browserApp({
          'tidy-customers': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/locators` },
              { do: 'click', target: { role: 'button', name: 'Archive' } },
              { do: 'fill', target: { label: 'Customer name' }, value: 'Globex' },
              { do: 'press', key: 'Tab' },
              { do: 'click', target: { text: 'Download the yearly summary' } },
              { do: 'fill', target: { placeholder: 'Search customers' }, value: 'Initech' },
              { do: 'press', key: 'Tab' },
              { do: 'click', target: { testId: 'export-csv' } },
              { do: 'click', target: { selector: '.toolbar #help-link' } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'tidy-customers')

      // THEN: Each element received the action meant for it, and no other
      expect(run.status).toBe('completed')
      expect(site.events().map((e) => `${e.kind}:${e.detail}`)).toEqual([
        'click:archive',
        'input:customer:Globex',
        'click:summary',
        'input:search:Initech',
        'click:export',
        'click:help',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-003: A locator matching several elements fails the step naming how many matched, unless nth picks one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Three "Delete" buttons, one automation naming the button
      // without nth and one picking the second
      await startServerWithSchema(
        browserApp({
          'delete-ambiguous': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/locators` },
              { do: 'click', target: { role: 'button', name: 'Delete' } },
            ],
          },
          'delete-globex': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/locators` },
              { do: 'click', target: { role: 'button', name: 'Delete', nth: 1 } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The ambiguous automation runs
      const ambiguous = await runBrowserAutomation(request, 'delete-ambiguous')

      // THEN: It fails saying three elements matched, and clicked none of them
      expect(ambiguous.status).toBe('failed')
      expect(ambiguous.error).toMatch(/3 elements? matched/)
      expect(site.events()).toEqual([])

      // WHEN: The automation with nth runs
      const picked = await runBrowserAutomation(request, 'delete-globex')

      // THEN: Exactly the second button was clicked
      expect(picked.status).toBe('completed')
      expect(site.events().map((e) => e.detail)).toEqual(['delete:Globex'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-004: A field that appears after a delay is waited for, within the step timeout',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The "Comment" field appears 800 ms after the page loads, and
      // the automation fills it straight after opening the page
      await startServerWithSchema(
        browserApp({
          'comment-late-field': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/declarations/new` },
              {
                do: 'fill',
                target: { label: 'Comment' },
                value: 'Filed by the automation',
                timeoutMs: 5000,
              },
              { do: 'select', target: { label: 'Period' }, option: 'October 2026' },
              { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'comment-late-field')

      // THEN: The late field was filled, not skipped
      expect(run.status).toBe('completed')
      expect(site.submissions()[0]?.comment).toBe('Filed by the automation')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-005: An element that never appears fails the step naming its label and the locator, and no later step runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A step looking for a field the form does not have, followed by
      // the submit
      await startServerWithSchema(
        browserApp({
          'missing-field': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/declarations/new` },
              {
                do: 'fill',
                target: { label: 'VAT number' },
                value: 'FR99123456789',
                label: 'Enter the VAT number',
                timeoutMs: 1000,
              },
              { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'missing-field')

      // THEN: It fails naming the step's label and what it looked for
      expect(run.status).toBe('failed')
      expect(run.error).toContain('Enter the VAT number')
      expect(run.error).toContain('VAT number')

      // AND: The submit never ran
      expect(site.submissions()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-006: An optional step whose element never appears is skipped and the run carries on',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An optional step for a notice the form never shows, then the form
      await startServerWithSchema(
        browserApp({
          'optional-notice': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/declarations/new` },
              {
                do: 'click',
                target: { role: 'button', name: 'Got it' },
                optional: true,
                timeoutMs: 1000,
              },
              { do: 'select', target: { label: 'Period' }, option: 'August 2026' },
              { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'optional-notice')

      // THEN: The run completes, the optional step is traced as skipped, and
      // the form went through
      expect(run.status).toBe('completed')
      expect(run.output?.trace?.[1]?.status).toBe('skipped')
      expect(site.submissions()[0]?.period).toBe('2026-08')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-007: dismiss closes an overlay that appears, and does nothing when it does not',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A dashboard that shows a cookie-consent modal until it is
      // accepted, and an automation that dismisses it twice: once where it
      // shows, once on the next page where it no longer does
      await startServerWithSchema(
        browserApp({
          'open-dashboard': {
            allowedHosts: [site.host],
            steps: [
              ...signInSteps(site.origin),
              { do: 'click', target: { role: 'link', name: 'New declaration' } },
              { do: 'dismiss', target: { role: 'button', name: 'Accept all' }, timeoutMs: 500 },
              { do: 'assert', target: { role: 'heading' }, text: 'New declaration' },
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'open-dashboard')

      // THEN: The modal was accepted once (so the link behind it was
      // reachable), and the second dismiss, with nothing to close, did not
      // fail the run
      expect(run.status).toBe('completed')
      expect(site.events().filter((e) => e.kind === 'consent')).toHaveLength(1)
      expect(run.output?.trace?.[9]?.do).toBe('dismiss')
      expect(run.output?.trace?.[9]?.status).not.toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-008: extract stores an element text under its as name, and pattern keeps only the matching part',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A submitted declaration whose confirmation reads "Your
      // reference: REF-0001", read twice — whole, and through a pattern
      await startServerWithSchema(
        browserApp({
          'read-reference': {
            allowedHosts: [site.host],
            steps: [
              ...fillDeclaration(site.origin),
              { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
              { do: 'extract', target: { text: 'Your reference' }, as: 'sentence' },
              {
                do: 'extract',
                target: { text: 'Your reference' },
                as: 'reference',
                pattern: 'REF-(\\d+)',
              },
              { do: 'extract', target: { testId: 'reference' }, as: 'full' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'read-reference')

      // THEN: The whole text, the pattern's first group and the element's own
      // text are stored under their names
      expect(run.status).toBe('completed')
      expect(run.output?.extracted).toEqual({
        sentence: 'Your reference: REF-0001',
        reference: '0001',
        full: 'REF-0001',
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-009: extract with all and fields returns one object per matching row, at most limit of them, and says when more were left out',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An invoices table of 120 rows (plus its header row), read row by
      // row with a limit of 50
      await startServerWithSchema(
        browserApp({
          'read-invoices': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/invoices` },
              {
                do: 'extract',
                target: { selector: 'tbody tr' },
                as: 'invoices',
                all: true,
                limit: 50,
                fields: {
                  number: { selector: 'td:nth-child(1)' },
                  date: { selector: 'td:nth-child(2)' },
                  amount: { selector: 'td:nth-child(3)' },
                },
              },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'read-invoices')

      // THEN: Fifty objects come back, in page order, each with its three fields
      expect(run.status).toBe('completed')
      const invoices = run.output?.extracted?.['invoices'] as readonly Record<string, string>[]
      expect(invoices).toHaveLength(50)
      expect(invoices[0]).toEqual({ number: 'INV-2026-001', date: '2026-09-01', amount: '100.00' })
      expect(invoices[49]).toEqual({ number: 'INV-2026-050', date: '2026-09-22', amount: '590.00' })

      // AND: The output says 70 more were left out
      expect(JSON.stringify(run.output)).toMatch(
        /"truncated":\s*true|"leftOut":\s*70|"omitted":\s*70/
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-010: assert fails the run when the expected text or address is not there, so the run never reports success for a form the site did not accept',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A site that records the declaration but answers with an error
      // page instead of the confirmation
      site.failNextConfirmation()
      await startServerWithSchema(
        browserApp({
          'submit-and-check': {
            allowedHosts: [site.host],
            steps: [
              ...fillDeclaration(site.origin),
              { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
              {
                do: 'assert',
                target: { role: 'heading' },
                text: 'Declaration received',
                label: 'Confirmation shown',
              },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'submit-and-check')

      // THEN: The run fails at the check, naming it, instead of completing
      expect(run.status).toBe('failed')
      expect(run.error).toContain('Confirmation shown')
      expect(run.error).toContain('Declaration received')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-011: upload attaches a file produced by an earlier step, and the site receives the same bytes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A run that writes a CSV receipt from the trigger's lines, then
      // attaches that file to the form
      await startServerWithSchema(
        {
          ...browserApp({}),
          automations: [
            {
              name: 'declare-with-receipt',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'writeReceipt',
                  type: 'file',
                  operator: 'generateCsv',
                  props: { data: '{{trigger.data.lines}}', filename: 'receipt.csv' },
                },
                {
                  name: BROWSER_STEP,
                  type: 'browser',
                  operator: 'run',
                  props: {
                    allowedHosts: [site.host],
                    steps: [
                      ...fillDeclaration(site.origin),
                      {
                        do: 'upload',
                        target: { label: 'Receipt' },
                        files: [{ step: 'writeReceipt' }],
                      },
                      { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
                    ],
                  },
                },
              ],
            },
          ],
        } as never,
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'declare-with-receipt', {
        lines: [{ date: '2026-09-12', label: 'Train Paris-Lyon', amount: '84.50' }],
      })

      // THEN: The site received the receipt under its name…
      expect(run.status).toBe('completed')
      const receipt = site.submissions()[0]?.receipt
      expect(receipt?.name).toBe('receipt.csv')

      // AND: …with exactly the bytes the earlier step wrote
      const written = (
        JSON.parse(run.raw) as {
          readonly steps: readonly { readonly name: string; readonly output?: unknown }[]
        }
      ).steps.find((step) => step.name === 'writeReceipt')?.output
      const key = String(
        (typeof written === 'string' ? JSON.parse(written) : (written as { key?: string }))?.key
      )
      const bytes = (await storage.getFile(key)).content
      expect(bytes.length).toBeGreaterThan(0)
      expect(receipt?.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-012: An upload above 10 MiB fails with upload_too_large, and the site receives no file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An 11 MiB scan in the "scans" bucket, attached to the form
      await startServerWithSchema(
        browserApp(
          {
            'declare-with-scan': {
              allowedHosts: [site.host],
              steps: [
                ...fillDeclaration(site.origin),
                {
                  do: 'upload',
                  target: { label: 'Receipt' },
                  files: [{ key: 'receipt-scan.pdf', bucket: 'scans' }],
                },
                { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
              ],
            },
          },
          { buckets: [{ name: 'scans' }] } as never
        ),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      await storage.uploadFile(
        'receipt-scan.pdf',
        Buffer.alloc(11 * 1024 * 1024, 0x25),
        'application/pdf',
        'scans'
      )

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'declare-with-scan')

      // THEN: The upload step is refused with upload_too_large, naming the cap
      expect(run.status).toBe('failed')
      expect(run.error).toContain('upload_too_large')
      expect(run.error).toMatch(/10 MiB/)

      // AND: Nothing was submitted, with or without a file
      expect(site.submissions()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-013: press sends a key to the element it names, and Enter submits a search form',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A search box with no button: only Enter submits it
      await startServerWithSchema(
        browserApp({
          'search-invoices': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/search` },
              { do: 'fill', target: { placeholder: 'Search invoices' }, value: 'acme' },
              { do: 'press', key: 'Enter', target: { placeholder: 'Search invoices' } },
              { do: 'assert', target: { role: 'status' }, text: 'Results for acme' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'search-invoices')

      // THEN: The site received the search
      expect(run.status).toBe('completed')
      expect(site.events()).toEqual([{ kind: 'search', detail: 'acme' }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-014: A step value reads the trigger and earlier steps, rendered when the step is reached',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The period comes from the trigger, and the comment quotes the
      // first invoice number the same run read from another page
      await startServerWithSchema(
        browserApp({
          'declare-from-invoices': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/invoices?rows=3` },
              {
                do: 'extract',
                target: { selector: 'tbody tr:first-child td:first-child' },
                as: 'firstInvoice',
              },
              { do: 'goto', url: `${site.origin}/declarations/new` },
              { do: 'select', target: { label: 'Period' }, option: '{{trigger.data.period}}' },
              { do: 'fill', target: { label: 'Amount (EUR)' }, value: '{{trigger.data.amount}}' },
              {
                do: 'fill',
                target: { label: 'Comment' },
                value: 'First invoice {{steps.' + BROWSER_STEP + '.extracted.firstInvoice}}',
              },
              { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs with a period and an amount
      const run = await runBrowserAutomation(request, 'declare-from-invoices', {
        period: '2026-10',
        amount: '980.00',
      })

      // THEN: The trigger values and the value read earlier in the run reached the site
      expect(run.status).toBe('completed')
      expect(site.submissions()[0]).toMatchObject({
        period: '2026-10',
        amount: '980.00',
        comment: 'First invoice INV-2026-001',
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-015: An element inside a frame from the page own origin is found, filled and clicked like any other',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A checkout page whose coupon form sits in a same-origin frame
      await startServerWithSchema(
        browserApp({
          'apply-coupon': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/frames` },
              { do: 'fill', target: { label: 'Coupon code' }, value: 'AUTUMN-26' },
              { do: 'click', target: { role: 'button', name: 'Apply' } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'apply-coupon')

      // THEN: The coupon typed inside the frame reached the site
      expect(run.status).toBe('completed')
      expect(site.events()).toContainEqual({ kind: 'coupon', detail: 'AUTUMN-26' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-016: A link that opens in a new window is followed in the same browser, and the run carries on there',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A statements page whose link opens in a new window
      await startServerWithSchema(
        browserApp({
          'open-statement': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/new-window` },
              { do: 'click', target: { role: 'link', name: 'Open the September statement' } },
              { do: 'extract', target: { role: 'heading' }, as: 'title' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'open-statement')

      // THEN: The next step read the opened page
      expect(run.status).toBe('completed')
      expect(run.output?.url).toContain('/opened')
      expect(run.output?.extracted).toEqual({ title: 'Statement for September 2026' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-017: An alert is accepted and a confirm is answered no, each recorded in the trace',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A drafts page whose "Save draft" shows an alert and whose
      // "Delete draft" asks for confirmation
      await startServerWithSchema(
        browserApp({
          'handle-drafts': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/dialogs` },
              { do: 'click', target: { role: 'button', name: 'Save draft' } },
              { do: 'assert', target: { text: 'Notice shown' } },
              { do: 'click', target: { role: 'button', name: 'Delete draft' } },
              { do: 'assert', target: { text: 'Draft kept' } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'handle-drafts')

      // THEN: The alert was accepted and the confirm answered no — the draft is kept
      expect(run.status).toBe('completed')
      expect(site.events()).toEqual([
        { kind: 'alert', detail: 'returned' },
        { kind: 'confirm', detail: 'no' },
      ])

      // AND: Both dialogs are in the trace, with how they were answered
      const dialogs = (run.output?.trace ?? []).filter((entry) => entry.dialog !== undefined)
      expect(dialogs.map((d) => [d.dialog, d.answer])).toEqual([
        ['alert', 'accepted'],
        ['confirm', 'no'],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-018: A click that leads to a download fails with navigation_not_document',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A reports page whose link answers with a CSV attachment
      await startServerWithSchema(
        browserApp({
          'download-report': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/download` },
              { do: 'click', target: { role: 'link', name: 'Download report' } },
              { do: 'assert', target: { text: 'month,total' } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'download-report')

      // THEN: The click step fails with navigation_not_document
      expect(run.status).toBe('failed')
      expect(run.error).toContain('navigation_not_document')
      expect(site.siteHits()).toContain('GET /report.csv')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-019: A config with two ways of finding one element, or confirm on a click not marked irreversible, fails validation naming the step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two configs, each with one mistake in its third step
      const twoLocators = browserApp({
        'ambiguous-target': {
          allowedHosts: ['portal.example.com'],
          steps: [
            { do: 'goto', url: 'https://portal.example.com/declarations/new' },
            { do: 'select', target: { label: 'Period' }, option: 'September 2026' },
            { do: 'click', target: { role: 'button', name: 'Submit', text: 'Submit' } },
          ],
        },
      })
      const confirmWithoutIrreversible = browserApp({
        'unguarded-confirm': {
          allowedHosts: ['portal.example.com'],
          steps: [
            { do: 'goto', url: 'https://portal.example.com/declarations/new' },
            { do: 'select', target: { label: 'Period' }, option: 'September 2026' },
            {
              do: 'click',
              target: { role: 'button', name: 'Submit declaration' },
              confirm: { message: 'Submit it?' },
            },
          ],
        },
      })

      // WHEN / THEN: Each refuses to start, naming the automation, the step
      // and the rule broken
      await expect(startServerWithSchema(twoLocators, { env: browserEnv() })).rejects.toThrow(
        /ambiguous-target[\s\S]*exactly one of/
      )
      await expect(
        startServerWithSchema(confirmWithoutIrreversible, { env: browserEnv() })
      ).rejects.toThrow(/unguarded-confirm[\s\S]*irreversible/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-020: A goto to a written-out address whose host is not in allowedHosts fails validation when the app starts, naming the host',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A config listing the portal but going to the help centre too
      const app = browserApp({
        'read-help': {
          allowedHosts: ['portal.example.com'],
          steps: [
            { do: 'goto', url: 'https://portal.example.com/' },
            { do: 'goto', url: 'https://help.example.com/declarations' },
          ],
        },
      })

      // WHEN / THEN: The app refuses to start, naming the unlisted host
      await expect(startServerWithSchema(app, { env: browserEnv() })).rejects.toThrow(
        /help\.example\.com[\s\S]*allowedHosts/
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-021: A run that exceeds its time limit closes the browser and fails the step naming the limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A whole-run limit of 2 s, and a step allowed to wait 60 s for an
      // element that never comes
      await startServerWithSchema(
        browserApp({
          'slow-portal': {
            allowedHosts: [site.host],
            timeouts: { runMs: 2000 },
            steps: [
              { do: 'goto', url: `${site.origin}/maintenance` },
              { do: 'waitFor', target: { role: 'button', name: 'Retry' }, timeoutMs: 60_000 },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const started = Date.now()
      const run = await runBrowserAutomation(request, 'slow-portal')

      // THEN: It fails on the run limit, well before the step's own 60 s
      expect(run.status).toBe('failed')
      expect(run.error).toMatch(/2000 ?ms|runMs/)
      expect(Date.now() - started).toBeLessThan(30_000)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-022: fill sets a time, date, date-and-time, month or week field to the value given, and the site receives it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A booking page with one field of each date and time kind beside
      // a text field, and an automation that fills them all, then shows them
      await startServerWithSchema(
        browserApp({
          'book-slot': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/schedule` },
              { do: 'fill', target: { label: 'Start time' }, value: '14:00' },
              { do: 'fill', target: { label: 'Day' }, value: '2026-10-15' },
              { do: 'fill', target: { label: 'Starts at' }, value: '2026-10-15T14:30' },
              { do: 'fill', target: { label: 'Billing month' }, value: '2026-10' },
              { do: 'fill', target: { label: 'Week' }, value: '2026-W42' },
              { do: 'fill', target: { label: 'Who' }, value: 'Ada' },
              { do: 'click', target: { role: 'button', name: 'Show' } },
              { do: 'extract', target: { selector: '#out' }, as: 'shown' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'book-slot')

      // THEN: The run completes and the page holds every value it was given
      expect(run.status).toBe('completed')
      expect(run.output?.extracted?.['shown']).toBe(
        '14:00|2026-10-15|2026-10-15T14:30|2026-10|2026-W42|Ada'
      )

      // AND: The page was told about each change, as when a person picks a value
      expect(site.events()).toEqual(
        expect.arrayContaining([
          { kind: 'input', detail: 'start:14:00' },
          { kind: 'input', detail: 'day:2026-10-15' },
          { kind: 'input', detail: 'starts:2026-10-15T14:30' },
          { kind: 'input', detail: 'month:2026-10' },
          { kind: 'input', detail: 'week:2026-W42' },
        ])
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-023: A fill whose field does not end up holding the value given fails the step, names the step, never repeats the value, and no later step runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A "Booking code" field that keeps only six characters, filled
      // once with a longer written value and once with a longer secret, each
      // followed by a click that must not happen
      await startServerWithSchema(
        browserApp({
          'long-code': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/schedule` },
              {
                do: 'fill',
                target: { label: 'Booking code' },
                value: 'BK-2026-0042',
                label: 'Enter the booking code',
              },
              { do: 'click', target: { role: 'button', name: 'Show' } },
            ],
          },
          'long-secret': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/schedule` },
              {
                do: 'fill',
                target: { label: 'Booking code' },
                value: '$env.PORTAL_PASSWORD',
                label: 'Enter the portal password',
              },
              { do: 'click', target: { role: 'button', name: 'Show' } },
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation with the written value runs
      const written = await runBrowserAutomation(request, 'long-code')

      // THEN: It fails on the fill, naming the step, and Show was never clicked
      expect(written.status).toBe('failed')
      expect(written.error).toContain('Enter the booking code')
      expect(site.events().filter((e) => e.kind === 'click')).toEqual([])

      // WHEN: The automation filling a secret runs
      const secret = await runBrowserAutomation(request, 'long-secret')

      // THEN: It fails the same way, and the secret appears nowhere in the run
      expect(secret.status).toBe('failed')
      expect(secret.error).toContain('Enter the portal password')
      expect(secret.raw).not.toContain(PORTAL_SECRETS['PORTAL_PASSWORD'])
      expect(secret.raw).not.toContain('Correct-')
      expect(site.events().filter((e) => e.kind === 'click')).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-024: The key of a press step reads the trigger like every other value, rendered when the step is reached',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that focuses "Who" and presses the key the
      // trigger names, once with no target and once naming the field
      await startServerWithSchema(
        browserApp({
          'press-from-trigger': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/schedule` },
              { do: 'click', target: { label: 'Who' } },
              { do: 'press', key: '{{trigger.data.first}}' },
              { do: 'press', key: '{{trigger.data.second}}', target: { label: 'Who' } },
              { do: 'press', key: 'Tab' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs with the keys Z and q
      const run = await runBrowserAutomation(request, 'press-from-trigger', {
        first: 'Z',
        second: 'q',
      })

      // THEN: The run completes, the field received both keys, and the trace
      // shows each key as it was pressed
      expect(run.status, run.error).toBe('completed')
      expect(site.events()).toContainEqual({ kind: 'input', detail: 'who:Zq' })
      expect(run.output?.trace?.[2]?.value).toBe('Z')
      expect(run.output?.trace?.[3]?.value).toBe('q')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-025: A browser run inside a path branch fills its values from the trigger and the environment, as at the top level',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A branch taken for monthly declarations, whose browser run fills
      // the period and amount from the trigger and the comment from the
      // environment
      await startServerWithSchema(
        {
          name: 'portal-automations',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'OFFICE_NOTE', required: false }],
          automations: [
            {
              name: 'route-declaration',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'byFrequency',
                  type: 'path',
                  operator: 'branch',
                  props: {
                    paths: [
                      {
                        name: 'monthly',
                        condition: {
                          conditions: [
                            {
                              field: '{{trigger.data.frequency}}',
                              operator: 'equals',
                              value: 'monthly',
                            },
                          ],
                        },
                        actions: [
                          {
                            name: BROWSER_STEP,
                            type: 'browser',
                            operator: 'run',
                            props: {
                              allowedHosts: [site.host],
                              steps: [
                                { do: 'goto', url: `${site.origin}/declarations/new` },
                                {
                                  do: 'select',
                                  target: { label: 'Period' },
                                  option: '{{trigger.data.period}}',
                                },
                                {
                                  do: 'fill',
                                  target: { label: 'Amount (EUR)' },
                                  value: '{{trigger.data.amount}}',
                                },
                                {
                                  do: 'fill',
                                  target: { label: 'Comment' },
                                  value: '$env.OFFICE_NOTE',
                                },
                                {
                                  do: 'check',
                                  target: { label: 'I certify this declaration is accurate' },
                                },
                                {
                                  do: 'click',
                                  target: { role: 'button', name: 'Submit declaration' },
                                },
                                { do: 'assert', url: '/confirmation' },
                              ],
                            },
                          },
                        ],
                      },
                      {
                        name: 'quarterly',
                        actions: [
                          {
                            name: 'holdForReview',
                            type: 'data',
                            operator: 'set',
                            props: { value: 'quarterly declarations are filed by hand' },
                          },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        { env: { ...browserEnv(), OFFICE_NOTE: 'Includes the Lyon office' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: A monthly declaration comes in
      const response = await request.post('/api/automations/route-declaration/webhook', {
        data: { frequency: 'monthly', period: '2026-10', amount: '980.00' },
        timeout: 30_000,
      })

      // THEN: The run completes, and the site received the trigger's values and
      // the environment's comment, never the templates as written
      const { id } = (await response.json()) as { readonly id: string }
      const run = await readBrowserRun(request, id)
      expect(run.status, run.error).toBe('completed')
      expect(site.submissions()).toEqual([
        {
          reference: 'REF-0001',
          period: '2026-10',
          amount: '980.00',
          certified: true,
          comment: 'Includes the Lyon office',
        },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-026: A browser run inside a loop fills its values from the item it runs for, once per item',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A loop over the declarations a webhook brings, whose browser run
      // fills each one's period and amount from the item
      await startServerWithSchema(
        {
          name: 'portal-automations',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'declare-each',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'eachDeclaration',
                  type: 'loop',
                  operator: 'each',
                  props: {
                    items: '{{trigger.data.declarations}}',
                    actions: [
                      {
                        name: BROWSER_STEP,
                        type: 'browser',
                        operator: 'run',
                        props: {
                          allowedHosts: [site.host],
                          steps: [
                            { do: 'goto', url: `${site.origin}/declarations/new` },
                            {
                              do: 'select',
                              target: { label: 'Period' },
                              option: '{{loop.item.period}}',
                            },
                            {
                              do: 'fill',
                              target: { label: 'Amount (EUR)' },
                              value: '{{loop.item.amount}}',
                            },
                            {
                              do: 'fill',
                              target: { label: 'Comment' },
                              value: 'Office {{loop.item.office}}',
                            },
                            {
                              do: 'check',
                              target: { label: 'I certify this declaration is accurate' },
                            },
                            {
                              do: 'click',
                              target: { role: 'button', name: 'Submit declaration' },
                            },
                            { do: 'assert', url: '/confirmation' },
                          ],
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Two declarations come in
      const response = await request.post('/api/automations/declare-each/webhook', {
        data: {
          declarations: [
            { period: '2026-09', amount: '1250.40', office: 'Lyon' },
            { period: '2026-10', amount: '980.00', office: 'Nantes' },
          ],
        },
        timeout: 60_000,
      })

      // THEN: The site received one declaration per item, each with its own values
      const { id } = (await response.json()) as { readonly id: string }
      const run = await readBrowserRun(request, id)
      expect(run.status, run.error).toBe('completed')
      expect(site.submissions()).toEqual([
        {
          reference: 'REF-0001',
          period: '2026-09',
          amount: '1250.40',
          certified: true,
          comment: 'Office Lyon',
        },
        {
          reference: 'REF-0002',
          period: '2026-10',
          amount: '980.00',
          certified: true,
          comment: 'Office Nantes',
        },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-027: A browser run in an action template is held to the same start-up checks as one in an automation: a goto leaving allowedHosts or reading a secret variable is refused, written in the template or passed to it by the automation that uses it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An action template that opens a page of the site, the page
      // passed in by the automation using it
      const openPage = (url: string) => ({
        name: 'open-page',
        variables: { page: `${site.origin}/dashboard` },
        action: browseSite([{ do: 'goto', url }]),
      })
      const refusalOf = (extra: Record<string, unknown>) =>
        startServerWithSchema(browserApp({}, extra), {
          env: { ...browserEnv(), ...PORTAL_SECRETS },
        }).then(
          () => '',
          (error: unknown) => String(error instanceof Error ? error.message : error)
        )

      // WHEN: The template's own goto reads the account email, a secret,
      // and no automation uses the template yet
      const written = await refusalOf({
        actions: [openPage(`${site.origin}/dashboard?account=$env.PORTAL_EMAIL`)],
      })

      // THEN: The app refuses to start, naming the template and the variable
      expect(written).toContain('open-page')
      expect(written).toContain('PORTAL_EMAIL is not declared `secret: false`')

      // WHEN: The automation passes the account email into the address
      const passedSecret = await refusalOf({
        actions: [openPage(`${site.origin}/dashboard?account=$who`)],
        automations: [templateUsedBy({ who: '$env.PORTAL_EMAIL' })],
      })

      // THEN: The app refuses to start, naming the template and the variable
      expect(passedSecret).toContain('open-page')
      expect(passedSecret).toContain('PORTAL_EMAIL is not declared `secret: false`')

      // WHEN: The automation passes an address on a host the template does not list
      const passedHost = await refusalOf({
        actions: [openPage('$page')],
        automations: [templateUsedBy({ page: 'https://help.example.com/declarations' })],
      })

      // THEN: The app refuses to start, naming the template and the unlisted host
      expect(passedHost).toContain('open-page')
      expect(passedHost).toMatch(/help\.example\.com[\s\S]*allowedHosts/)

      // AND: None of the refusals shows the value behind the variable
      for (const refusal of [written, passedSecret]) {
        expect(refusal).not.toContain(PORTAL_SECRETS.PORTAL_EMAIL)
      }

      // CONTROL: The same template starts when the automation passes a page
      // of a listed host
      const accepted = await refusalOf({
        actions: [openPage('$page')],
        automations: [templateUsedBy({ page: `${site.origin}/declarations/new` })],
      })
      expect(accepted).toBe('')
    }
  )

  // The test-site page `/typing/own-helper`: an "Access code" field
  // whose own script, once a character is typed into it, puts its own object at
  // `window.__sovrium`, the name the engine's page script lives under. Every method of
  // that object reports its call to the site before answering, with a synchronous
  // `GET /__events?kind=page-object-call&detail=<method>:<JSON of its arguments>`;
  // `stamp` answers the text `page-stamp` and every other method answers `true`.
  test(
    "APP-AUTOMATION-ACTION-BROWSER-RUN-028: A fill checks on the engine's side that its field kept the value, never handing the typed text to the page; a page that no longer answers as the document it was typed into is not checked, and the fill completes",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An "Access code" field whose page, once something is typed,
      // answers the engine's calls with an object of its own that reports each
      // call it receives to the site, filled with the portal password from $env
      await startServerWithSchema(
        browserApp({
          'enter-access-code': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/typing/own-helper` },
              {
                do: 'fill',
                target: { label: 'Access code' },
                value: '$env.PORTAL_PASSWORD',
                label: 'Enter the access code',
              },
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      const from = site.events().length

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'enter-access-code')

      // THEN: The fill completes: the page no longer answers as the document
      // the code was typed into, so whether the field kept it is not checked
      expect(run.status, run.error).toBe('completed')

      // AND: The engine did ask the page's object something after the typing
      // (the control: the object was in place when the check came)
      const calls = eventsSince(from).filter((event) => event.kind === 'page-object-call')
      expect(calls.length).toBeGreaterThan(0)

      // AND: No call the page's object received carried the typed text
      for (const call of calls) {
        expect(call.detail).not.toContain(PORTAL_SECRETS['PORTAL_PASSWORD'])
      }

      // AND: The run shows the value nowhere
      expect(run.raw).not.toContain(PORTAL_SECRETS['PORTAL_PASSWORD'])
    }
  )

  // The test-site page `/payment/component-boxes`: four card boxes, each the
  // only field inside the open shadow root of a component of its own (the
  // second labelled "Card number group 2"), then one "Cardholder" field
  // outside any component, last in the page.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-029: A locator finds an element inside a component only when nothing outside components matches it: a selector or an nth that names a field outside components keeps naming it on a page with components, and a field drawn only by a component is still filled',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A run written for the one field outside components, by a CSS
      // selector and by role with nth 0, then a box drawn only by a component
      await startServerWithSchema(
        browserApp({
          'fill-cardholder': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/payment/component-boxes` },
              { do: 'fill', target: { selector: 'input' }, value: 'ALICE MARTIN' },
              {
                do: 'extract',
                target: { label: 'Cardholder' },
                attribute: 'value',
                as: 'bySelector',
              },
              { do: 'fill', target: { role: 'textbox', nth: 0 }, value: 'MARTIN ALICE' },
              { do: 'extract', target: { label: 'Cardholder' }, attribute: 'value', as: 'byNth' },
              { do: 'fill', target: { label: 'Card number group 2' }, value: '1012' },
              {
                do: 'extract',
                target: { label: 'Card number group 2' },
                attribute: 'value',
                as: 'groupTwo',
              },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'fill-cardholder')

      // THEN: The selector and the nth each named the cardholder field alone,
      // as on a page without components, and the box inside a component was
      // reached by its label since nothing outside components carries it
      expect(run.status, run.error).toBe('completed')
      expect(run.output?.extracted).toEqual({
        bySelector: 'ALICE MARTIN',
        byNth: 'MARTIN ALICE',
        groupTwo: '1012',
      })
    }
  )

  // The test-site pages `/payment/redrawn` (once the card field changes, its
  // value is repeated as text in `#echo`) and `/payment/split` (once a card
  // number is entered, its digits are repeated without spaces in `#joined`).
  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-031: An upload a script asks for, straight or inside a loop or a branch it builds, attaches a file its run produced and refuses any other before the page receives it, while an upload written in the configuration attaches the bucket file, the record file, the address or the asset it names, in a loop and in a named action a script calls as well',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      test.setTimeout(180_000)
      // GIVEN: a declarations desk with a stored scan, a claim holding one and terms on another server
      const terms = mockServer.getFileUrl('terms.pdf')
      await startServerWithSchema(receiptsApp(terms) as never, { env: browserEnv() })
      await createAuthenticatedAdmin()
      const id = await storeReceipts(request, storage, mockServer)

      // WHEN: the script attaches a file the request chose, then one its run wrote
      // THEN: the first is refused by every road, and the second reaches the site
      await expectScriptToUploadOnlyFilesOfItsRun(request, [
        ['plain key', 'receipt-scan.pdf'],
        ['bucket file', { key: 'receipt-scan.pdf', bucket: 'scans' }],
        ['record', { record: { table: 'claims', id, field: 'scan' } }],
        ['url', { url: terms }],
      ])
      const fetched = (await mockServer.getApiRequests()).filter((r) =>
        r.path.endsWith('/file/terms.pdf')
      )
      expect(fetched).toHaveLength(0)

      // WHEN: the uploads the configuration wrote run
      // THEN: the site receives each file, a declared asset included
      await expectWrittenUploadsReceived(request)
      await expectAssetUploadedByTheConfigurationAlone()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-030: A failed assert that quotes an element showing a value typed as a secret records *** in the run, for a code shorter than six characters and for a number shown without its spaces',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Two runs that type a secret from $env, leave the field (so the
      // page repeats it), then check the element repeating it for a text it
      // does not hold: a four-digit code repeated
      // as typed, and a card number repeated without its spaces
      const cardCode = '7342'
      const cardNumber = '4970 1012 3456 7890'
      await startServerWithSchema(
        browserApp(
          {
            'check-code': checkEcho('/payment/redrawn', '$env.CARD_CODE', '#echo'),
            'check-number': checkEcho('/payment/split', '$env.COMPANY_CARD', '#joined'),
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'CARD_CODE', 'COMPANY_CARD'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        {
          env: {
            ...browserEnv(),
            ...PORTAL_SECRETS,
            CARD_CODE: cardCode,
            COMPANY_CARD: cardNumber,
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: Both runs
      const code = await runBrowserAutomation(request, 'check-code')
      const number = await runBrowserAutomation(request, 'check-number')

      // THEN: Each check failed and quoted what the element reads, as ***
      for (const run of [code, number]) {
        expect(run.status).toBe('failed')
        expect(run.error).toContain('the check failed')
        expect(run.error).toContain('it reads "***"')
      }

      // AND: Neither run records the value it typed, as the page repeated it
      expect(code.error).not.toContain(cardCode)
      expect(number.raw).not.toContain(cardNumber.replaceAll(' ', ''))
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test walking every criterion above on one server; the start-up
  // refusals (019, 020, 027) are tried first, before the app that runs.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-BROWSER-RUN-REGRESSION: A developer fills a multi-field form on a site, submits it, and reads the confirmation number back into the run',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      /** The start-up refusal of an app with `extra`, or '' when it starts. */
      const refusalOf = (extra: Record<string, unknown>) =>
        startServerWithSchema(browserApp({}, extra), {
          env: { ...browserEnv(), ...PORTAL_SECRETS },
        }).then(
          () => '',
          (error: unknown) => String(error instanceof Error ? error.message : error)
        )

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-019: two locators or an unguarded confirm fail validation', async () => {
        const twoLocators = browserApp({
          'ambiguous-target': {
            allowedHosts: ['portal.example.com'],
            steps: [
              { do: 'goto', url: 'https://portal.example.com/declarations/new' },
              { do: 'click', target: { role: 'button', name: 'Submit', text: 'Submit' } },
            ],
          },
        })
        const unguarded = browserApp({
          'unguarded-confirm': {
            allowedHosts: ['portal.example.com'],
            steps: [
              { do: 'goto', url: 'https://portal.example.com/declarations/new' },
              {
                do: 'click',
                target: { role: 'button', name: 'Submit declaration' },
                confirm: { message: 'Submit it?' },
              },
            ],
          },
        })
        await expect(startServerWithSchema(twoLocators, { env: browserEnv() })).rejects.toThrow(
          /ambiguous-target[\s\S]*exactly one of/
        )
        await expect(startServerWithSchema(unguarded, { env: browserEnv() })).rejects.toThrow(
          /unguarded-confirm[\s\S]*irreversible/
        )
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-020: an unlisted written-out goto host fails validation', async () => {
        const app = browserApp({
          'read-help': {
            allowedHosts: ['portal.example.com'],
            steps: [{ do: 'goto', url: 'https://help.example.com/declarations' }],
          },
        })
        await expect(startServerWithSchema(app, { env: browserEnv() })).rejects.toThrow(
          /help\.example\.com[\s\S]*allowedHosts/
        )
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-027: a template goto leaving allowedHosts or reading a secret fails validation', async () => {
        const openPage = (url: string) => ({
          name: 'open-page',
          variables: { page: `${site.origin}/dashboard` },
          action: browseSite([{ do: 'goto', url }]),
        })
        const written = await refusalOf({
          actions: [openPage(`${site.origin}/dashboard?account=$env.PORTAL_EMAIL`)],
        })
        expect(written).toContain('open-page')
        expect(written).toContain('PORTAL_EMAIL is not declared `secret: false`')
        const passedSecret = await refusalOf({
          actions: [openPage(`${site.origin}/dashboard?account=$who`)],
          automations: [templateUsedBy({ who: '$env.PORTAL_EMAIL' })],
        })
        expect(passedSecret).toContain('open-page')
        expect(passedSecret).toContain('PORTAL_EMAIL is not declared `secret: false`')
        const passedHost = await refusalOf({
          actions: [openPage('$page')],
          automations: [templateUsedBy({ page: 'https://help.example.com/declarations' })],
        })
        expect(passedHost).toContain('open-page')
        expect(passedHost).toMatch(/help\.example\.com[\s\S]*allowedHosts/)
        for (const refusal of [written, passedSecret]) {
          expect(refusal).not.toContain(PORTAL_SECRETS.PORTAL_EMAIL)
        }
      })

      await test.step('Setup: start the portal automations', async () => {
        const browse = (steps: readonly unknown[], extra: Record<string, unknown> = {}) => ({
          name: BROWSER_STEP,
          type: 'browser',
          operator: 'run',
          props: { allowedHosts: [site.host], ...extra, steps },
        })
        await startServerWithSchema(
          {
            ...browserApp({}),
            buckets: [{ name: 'scans' }],
            automations: [
              webhook('submit-declaration', [
                browse([
                  ...fillDeclaration(site.origin),
                  { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
                  { do: 'assert', url: '/confirmation' },
                  {
                    do: 'extract',
                    target: { text: 'Your reference' },
                    as: 'reference',
                    pattern: 'REF-(\\d+)',
                  },
                  { do: 'extract', target: { testId: 'reference' }, as: 'full' },
                ]),
              ]),
              webhook('tidy-customers', [
                browse([
                  { do: 'goto', url: `${site.origin}/locators` },
                  { do: 'click', target: { role: 'button', name: 'Archive' } },
                  { do: 'fill', target: { label: 'Customer name' }, value: 'Globex' },
                  { do: 'press', key: 'Tab' },
                  { do: 'click', target: { text: 'Download the yearly summary' } },
                  { do: 'fill', target: { placeholder: 'Search customers' }, value: 'Initech' },
                  { do: 'press', key: 'Tab' },
                  { do: 'click', target: { testId: 'export-csv' } },
                  { do: 'click', target: { selector: '.toolbar #help-link' } },
                ]),
              ]),
              webhook('delete-ambiguous', [
                browse([
                  { do: 'goto', url: `${site.origin}/locators` },
                  { do: 'click', target: { role: 'button', name: 'Delete' } },
                ]),
              ]),
              webhook('delete-globex', [
                browse([
                  { do: 'goto', url: `${site.origin}/locators` },
                  { do: 'click', target: { role: 'button', name: 'Delete', nth: 1 } },
                ]),
              ]),
              webhook('missing-field', [
                browse([
                  { do: 'goto', url: `${site.origin}/declarations/new` },
                  {
                    do: 'fill',
                    target: { label: 'VAT number' },
                    value: 'FR99123456789',
                    label: 'Enter the VAT number',
                    timeoutMs: 1000,
                  },
                  { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
                ]),
              ]),
              webhook('optional-notice', [
                browse([
                  { do: 'goto', url: `${site.origin}/declarations/new` },
                  {
                    do: 'click',
                    target: { role: 'button', name: 'Got it' },
                    optional: true,
                    timeoutMs: 1000,
                  },
                  { do: 'select', target: { label: 'Period' }, option: 'August 2026' },
                  { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
                ]),
              ]),
              webhook('open-dashboard', [
                browse([
                  ...signInSteps(site.origin),
                  { do: 'click', target: { role: 'link', name: 'New declaration' } },
                  { do: 'dismiss', target: { role: 'button', name: 'Accept all' }, timeoutMs: 500 },
                  { do: 'assert', target: { role: 'heading' }, text: 'New declaration' },
                ]),
              ]),
              webhook('read-invoices', [
                browse([
                  { do: 'goto', url: `${site.origin}/invoices` },
                  {
                    do: 'extract',
                    target: { selector: 'tbody tr' },
                    as: 'invoices',
                    all: true,
                    limit: 50,
                    fields: {
                      number: { selector: 'td:nth-child(1)' },
                      date: { selector: 'td:nth-child(2)' },
                      amount: { selector: 'td:nth-child(3)' },
                    },
                  },
                ]),
              ]),
              webhook('submit-and-check', [
                browse([
                  ...fillDeclaration(site.origin),
                  { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
                  {
                    do: 'assert',
                    target: { role: 'heading' },
                    text: 'Declaration received',
                    label: 'Confirmation shown',
                  },
                ]),
              ]),
              webhook('declare-with-receipt', [
                {
                  name: 'writeReceipt',
                  type: 'file',
                  operator: 'generateCsv',
                  props: { data: '{{trigger.data.lines}}', filename: 'receipt.csv' },
                },
                browse([
                  ...fillDeclaration(site.origin),
                  { do: 'upload', target: { label: 'Receipt' }, files: [{ step: 'writeReceipt' }] },
                  { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
                ]),
              ]),
              webhook('declare-with-scan', [
                browse([
                  ...fillDeclaration(site.origin),
                  {
                    do: 'upload',
                    target: { label: 'Receipt' },
                    files: [{ key: 'receipt-scan.pdf', bucket: 'scans' }],
                  },
                  { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
                ]),
              ]),
              webhook('search-invoices', [
                browse([
                  { do: 'goto', url: `${site.origin}/search` },
                  { do: 'fill', target: { placeholder: 'Search invoices' }, value: 'acme' },
                  { do: 'press', key: 'Enter', target: { placeholder: 'Search invoices' } },
                  { do: 'assert', target: { role: 'status' }, text: 'Results for acme' },
                ]),
              ]),
              webhook('declare-from-invoices', [
                browse([
                  { do: 'goto', url: `${site.origin}/invoices?rows=3` },
                  {
                    do: 'extract',
                    target: { selector: 'tbody tr:first-child td:first-child' },
                    as: 'firstInvoice',
                  },
                  { do: 'goto', url: `${site.origin}/declarations/new` },
                  { do: 'select', target: { label: 'Period' }, option: '{{trigger.data.period}}' },
                  {
                    do: 'fill',
                    target: { label: 'Amount (EUR)' },
                    value: '{{trigger.data.amount}}',
                  },
                  {
                    do: 'fill',
                    target: { label: 'Comment' },
                    value: 'First invoice {{steps.' + BROWSER_STEP + '.extracted.firstInvoice}}',
                  },
                  { do: 'click', target: { role: 'button', name: 'Submit declaration' } },
                ]),
              ]),
              webhook('apply-coupon', [
                browse([
                  { do: 'goto', url: `${site.origin}/frames` },
                  { do: 'fill', target: { label: 'Coupon code' }, value: 'AUTUMN-26' },
                  { do: 'click', target: { role: 'button', name: 'Apply' } },
                ]),
              ]),
              webhook('open-statement', [
                browse([
                  { do: 'goto', url: `${site.origin}/new-window` },
                  { do: 'click', target: { role: 'link', name: 'Open the September statement' } },
                  { do: 'extract', target: { role: 'heading' }, as: 'title' },
                ]),
              ]),
              webhook('handle-drafts', [
                browse([
                  { do: 'goto', url: `${site.origin}/dialogs` },
                  { do: 'click', target: { role: 'button', name: 'Save draft' } },
                  { do: 'assert', target: { text: 'Notice shown' } },
                  { do: 'click', target: { role: 'button', name: 'Delete draft' } },
                  { do: 'assert', target: { text: 'Draft kept' } },
                ]),
              ]),
              webhook('download-report', [
                browse([
                  { do: 'goto', url: `${site.origin}/download` },
                  { do: 'click', target: { role: 'link', name: 'Download report' } },
                ]),
              ]),
              webhook('slow-portal', [
                browse(
                  [
                    { do: 'goto', url: `${site.origin}/maintenance` },
                    { do: 'waitFor', target: { role: 'button', name: 'Retry' }, timeoutMs: 60_000 },
                  ],
                  { timeouts: { runMs: 2000 } }
                ),
              ]),
            ],
          } as never,
          { env: { ...browserEnv(), ...PORTAL_SECRETS } }
        )
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-001: fill and submit a form in order', async () => {
        const run = await runBrowserAutomation(request, 'submit-declaration')
        expect(run.status).toBe('completed')
        expect(site.submissions()[0]).toEqual({
          reference: 'REF-0001',
          period: '2026-09',
          amount: '1250.40',
          certified: true,
          comment: 'Includes the Lyon office',
        })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-002: every locator kind reaches its element', async () => {
        const from = site.events().length
        expect((await runBrowserAutomation(request, 'tidy-customers')).status).toBe('completed')
        expect(eventsSince(from).map((e) => `${e.kind}:${e.detail}`)).toEqual([
          'click:archive',
          'input:customer:Globex',
          'click:summary',
          'input:search:Initech',
          'click:export',
          'click:help',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-003: an ambiguous locator fails, nth picks one', async () => {
        const from = site.events().length
        const ambiguous = await runBrowserAutomation(request, 'delete-ambiguous')
        expect(ambiguous.status).toBe('failed')
        expect(ambiguous.error).toMatch(/3 elements? matched/)
        expect(eventsSince(from)).toEqual([])
        expect((await runBrowserAutomation(request, 'delete-globex')).status).toBe('completed')
        expect(eventsSince(from).map((e) => e.detail)).toEqual(['delete:Globex'])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-004: a late field is waited for', async () => {
        // The comment field of RUN-001 appears 800 ms after the form loads.
        expect(site.submissions()[0]?.comment).toBe('Includes the Lyon office')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-005: a missing element fails and stops the run', async () => {
        const before = site.submissions().length
        const run = await runBrowserAutomation(request, 'missing-field')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('Enter the VAT number')
        expect(site.submissions()).toHaveLength(before)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-006: an optional missing step is skipped', async () => {
        const run = await runBrowserAutomation(request, 'optional-notice')
        expect(run.status).toBe('completed')
        expect(run.output?.trace?.[1]?.status).toBe('skipped')
        expect(site.submissions().at(-1)?.period).toBe('2026-08')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-007: dismiss closes an overlay, or does nothing', async () => {
        const run = await runBrowserAutomation(request, 'open-dashboard')
        expect(run.status).toBe('completed')
        expect(site.events().filter((e) => e.kind === 'consent')).toHaveLength(1)
        expect(run.output?.trace?.[9]?.status).not.toBe('failed')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-008: extract stores text, pattern keeps the match', async () => {
        const run = await runBrowserAutomation(request, 'submit-declaration')
        expect(run.output?.extracted).toEqual({ reference: '0003', full: 'REF-0003' })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-009: extract all with fields, capped by limit', async () => {
        const run = await runBrowserAutomation(request, 'read-invoices')
        const invoices = run.output?.extracted?.['invoices'] as readonly Record<string, string>[]
        expect(invoices).toHaveLength(50)
        expect(invoices[0]).toEqual({
          number: 'INV-2026-001',
          date: '2026-09-01',
          amount: '100.00',
        })
        expect(JSON.stringify(run.output)).toMatch(
          /"truncated":\s*true|"leftOut":\s*70|"omitted":\s*70/
        )
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-010: a failed assert fails the run', async () => {
        site.failNextConfirmation()
        const run = await runBrowserAutomation(request, 'submit-and-check')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('Confirmation shown')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-011: upload sends the earlier step file', async () => {
        const run = await runBrowserAutomation(request, 'declare-with-receipt', {
          lines: [{ date: '2026-09-12', label: 'Train Paris-Lyon', amount: '84.50' }],
        })
        expect(run.status).toBe('completed')
        const receipt = site.submissions().at(-1)?.receipt
        expect(receipt?.name).toBe('receipt.csv')
        const written = (
          JSON.parse(run.raw) as {
            readonly steps: readonly { readonly name: string; readonly output?: unknown }[]
          }
        ).steps.find((step) => step.name === 'writeReceipt')?.output
        const key = String(
          (typeof written === 'string' ? JSON.parse(written) : (written as { key?: string }))?.key
        )
        const bytes = (await storage.getFile(key)).content
        expect(receipt?.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-012: an upload above 10 MiB is refused', async () => {
        await storage.uploadFile(
          'receipt-scan.pdf',
          Buffer.alloc(11 * 1024 * 1024, 0x25),
          'application/pdf',
          'scans'
        )
        const before = site.submissions().length
        const run = await runBrowserAutomation(request, 'declare-with-scan')
        expect(run.error).toContain('upload_too_large')
        expect(site.submissions()).toHaveLength(before)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-013: Enter submits a search', async () => {
        expect((await runBrowserAutomation(request, 'search-invoices')).status).toBe('completed')
        expect(site.events()).toContainEqual({ kind: 'search', detail: 'acme' })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-014: values read the trigger and earlier steps', async () => {
        const run = await runBrowserAutomation(request, 'declare-from-invoices', {
          period: '2026-10',
          amount: '980.00',
        })
        expect(run.status).toBe('completed')
        expect(site.submissions().at(-1)).toMatchObject({
          period: '2026-10',
          amount: '980.00',
          comment: 'First invoice INV-2026-001',
        })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-015: a same-origin frame is driven like the page', async () => {
        expect((await runBrowserAutomation(request, 'apply-coupon')).status).toBe('completed')
        expect(site.events()).toContainEqual({ kind: 'coupon', detail: 'AUTUMN-26' })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-016: a new-window link is followed in place', async () => {
        const run = await runBrowserAutomation(request, 'open-statement')
        expect(run.output?.extracted).toEqual({ title: 'Statement for September 2026' })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-017: alert accepted, confirm answered no', async () => {
        const from = site.events().length
        expect((await runBrowserAutomation(request, 'handle-drafts')).status).toBe('completed')
        expect(eventsSince(from)).toEqual([
          { kind: 'alert', detail: 'returned' },
          { kind: 'confirm', detail: 'no' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-018: a download fails with navigation_not_document', async () => {
        const run = await runBrowserAutomation(request, 'download-report')
        expect(run.error).toContain('navigation_not_document')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-021: the run time limit stops the run', async () => {
        const run = await runBrowserAutomation(request, 'slow-portal')
        expect(run.status).toBe('failed')
        expect(run.error).toMatch(/2000 ?ms|runMs/)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-REGRESSION-2: books a slot with date and time fields, presses keys the trigger names, and runs browser steps inside a branch and a loop', async () => {
        await startServerWithSchema(
          {
            ...browserApp({}),
            env: [
              ...Object.keys(PORTAL_SECRETS).map((key) => ({ key, required: false })),
              { key: 'OFFICE_NOTE', required: false },
              { key: 'CARD_CODE', required: false },
              { key: 'COMPANY_CARD', required: false },
            ],
            automations: [
              webhook('check-code', [
                {
                  ...browseSite([]),
                  props: checkEcho('/payment/redrawn', '$env.CARD_CODE', '#echo'),
                },
              ]),
              webhook('check-number', [
                {
                  ...browseSite([]),
                  props: checkEcho('/payment/split', '$env.COMPANY_CARD', '#joined'),
                },
              ]),
              webhook('book-slot', [
                browseSite([
                  { do: 'goto', url: `${site.origin}/schedule` },
                  { do: 'fill', target: { label: 'Start time' }, value: '14:00' },
                  { do: 'fill', target: { label: 'Day' }, value: '2026-10-15' },
                  { do: 'fill', target: { label: 'Starts at' }, value: '2026-10-15T14:30' },
                  { do: 'fill', target: { label: 'Billing month' }, value: '2026-10' },
                  { do: 'fill', target: { label: 'Week' }, value: '2026-W42' },
                  { do: 'fill', target: { label: 'Who' }, value: 'Ada' },
                  { do: 'click', target: { role: 'button', name: 'Show' } },
                  { do: 'extract', target: { selector: '#out' }, as: 'shown' },
                ]),
              ]),
              webhook('long-secret', [
                browseSite([
                  { do: 'goto', url: `${site.origin}/schedule` },
                  {
                    do: 'fill',
                    target: { label: 'Booking code' },
                    value: '$env.PORTAL_PASSWORD',
                    label: 'Enter the portal password',
                  },
                  { do: 'click', target: { role: 'button', name: 'Show' } },
                ]),
              ]),
              webhook('enter-access-code', [
                browseSite([
                  { do: 'goto', url: `${site.origin}/typing/own-helper` },
                  {
                    do: 'fill',
                    target: { label: 'Access code' },
                    value: '$env.PORTAL_PASSWORD',
                    label: 'Enter the access code',
                  },
                ]),
              ]),
              webhook('fill-cardholder', [
                browseSite([
                  { do: 'goto', url: `${site.origin}/payment/component-boxes` },
                  { do: 'fill', target: { selector: 'input' }, value: 'ALICE MARTIN' },
                  {
                    do: 'extract',
                    target: { label: 'Cardholder' },
                    attribute: 'value',
                    as: 'bySelector',
                  },
                  { do: 'fill', target: { role: 'textbox', nth: 0 }, value: 'MARTIN ALICE' },
                  {
                    do: 'extract',
                    target: { label: 'Cardholder' },
                    attribute: 'value',
                    as: 'byNth',
                  },
                  { do: 'fill', target: { label: 'Card number group 2' }, value: '1012' },
                  {
                    do: 'extract',
                    target: { label: 'Card number group 2' },
                    attribute: 'value',
                    as: 'groupTwo',
                  },
                ]),
              ]),
              webhook('press-from-trigger', [
                browseSite([
                  { do: 'goto', url: `${site.origin}/schedule` },
                  { do: 'click', target: { label: 'Who' } },
                  { do: 'press', key: '{{trigger.data.first}}' },
                  { do: 'press', key: '{{trigger.data.second}}', target: { label: 'Who' } },
                  { do: 'press', key: 'Tab' },
                ]),
              ]),
              webhook('route-declaration', [
                {
                  name: 'byFrequency',
                  type: 'path',
                  operator: 'branch',
                  props: {
                    paths: [
                      {
                        name: 'monthly',
                        condition: {
                          conditions: [
                            {
                              field: '{{trigger.data.frequency}}',
                              operator: 'equals',
                              value: 'monthly',
                            },
                          ],
                        },
                        actions: [
                          declarationRun({
                            period: '{{trigger.data.period}}',
                            amount: '{{trigger.data.amount}}',
                            comment: '$env.OFFICE_NOTE',
                          }),
                        ],
                      },
                      {
                        name: 'quarterly',
                        actions: [
                          {
                            name: 'holdForReview',
                            type: 'data',
                            operator: 'set',
                            props: { value: 'quarterly declarations are filed by hand' },
                          },
                        ],
                      },
                    ],
                  },
                },
              ]),
              webhook('declare-each', [
                {
                  name: 'eachDeclaration',
                  type: 'loop',
                  operator: 'each',
                  props: {
                    items: '{{trigger.data.declarations}}',
                    actions: [
                      declarationRun({
                        period: '{{loop.item.period}}',
                        amount: '{{loop.item.amount}}',
                        comment: 'Office {{loop.item.office}}',
                      }),
                    ],
                  },
                },
              ]),
            ],
          } as never,
          {
            env: {
              ...browserEnv(),
              ...PORTAL_SECRETS,
              OFFICE_NOTE: 'Includes the Lyon office',
              CARD_CODE: '7342',
              COMPANY_CARD: '4970 1012 3456 7890',
            },
          }
        )
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-022: date and time fields receive the values given', async () => {
        const run = await runBrowserAutomation(request, 'book-slot')
        expect(run.status, run.error).toBe('completed')
        expect(run.output?.extracted?.['shown']).toBe(
          '14:00|2026-10-15|2026-10-15T14:30|2026-10|2026-W42|Ada'
        )
        expect(site.events()).toContainEqual({ kind: 'input', detail: 'start:14:00' })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-023: a fill the field does not keep fails, without the value', async () => {
        const from = site.events().length
        const run = await runBrowserAutomation(request, 'long-secret')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('Enter the portal password')
        expect(run.raw).not.toContain(PORTAL_SECRETS['PORTAL_PASSWORD'])
        expect(eventsSince(from).filter((e) => e.kind === 'click')).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-028: a fill checks its field on the engine side, never handing the typed text to the page', async () => {
        const from = site.events().length
        const run = await runBrowserAutomation(request, 'enter-access-code')
        expect(run.status, run.error).toBe('completed')
        const calls = eventsSince(from).filter((e) => e.kind === 'page-object-call')
        expect(calls.length).toBeGreaterThan(0)
        for (const call of calls) {
          expect(call.detail).not.toContain(PORTAL_SECRETS['PORTAL_PASSWORD'])
        }
        expect(run.raw).not.toContain(PORTAL_SECRETS['PORTAL_PASSWORD'])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-029: a locator reaches inside a component only when nothing outside matches', async () => {
        const run = await runBrowserAutomation(request, 'fill-cardholder')
        expect(run.status, run.error).toBe('completed')
        expect(run.output?.extracted).toEqual({
          bySelector: 'ALICE MARTIN',
          byNth: 'MARTIN ALICE',
          groupTwo: '1012',
        })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-030: a failed assert quoting a typed secret records ***', async () => {
        const code = await runBrowserAutomation(request, 'check-code')
        const number = await runBrowserAutomation(request, 'check-number')
        for (const run of [code, number]) {
          expect(run.status).toBe('failed')
          expect(run.error).toContain('the check failed')
          expect(run.error).toContain('it reads "***"')
        }
        expect(code.error).not.toContain('7342')
        expect(number.raw).not.toContain('4970101234567890')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-024: press keys read the trigger', async () => {
        const run = await runBrowserAutomation(request, 'press-from-trigger', {
          first: 'Z',
          second: 'q',
        })
        expect(run.status, run.error).toBe('completed')
        expect(site.events()).toContainEqual({ kind: 'input', detail: 'who:Zq' })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-025: a browser run inside a branch fills its templates', async () => {
        const response = await request.post('/api/automations/route-declaration/webhook', {
          data: { frequency: 'monthly', period: '2026-10', amount: '980.00' },
          timeout: 30_000,
        })
        const { id } = (await response.json()) as { readonly id: string }
        const run = await readBrowserRun(request, id)
        expect(run.status, run.error).toBe('completed')
        expect(site.submissions().at(-1)).toMatchObject({
          period: '2026-10',
          amount: '980.00',
          comment: 'Includes the Lyon office',
        })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-026: a browser run inside a loop fills each item', async () => {
        const before = site.submissions().length
        const response = await request.post('/api/automations/declare-each/webhook', {
          data: {
            declarations: [
              { period: '2026-09', amount: '1250.40', office: 'Lyon' },
              { period: '2026-10', amount: '980.00', office: 'Nantes' },
            ],
          },
          timeout: 60_000,
        })
        const { id } = (await response.json()) as { readonly id: string }
        const run = await readBrowserRun(request, id)
        expect(run.status, run.error).toBe('completed')
        expect(site.submissions().slice(before)).toMatchObject([
          { period: '2026-09', amount: '1250.40', comment: 'Office Lyon' },
          { period: '2026-10', amount: '980.00', comment: 'Office Nantes' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-RUN-031: a script uploads only a file of its run by every road, the configuration any it names', async () => {
        const terms = mockServer.getFileUrl('terms.pdf')
        await startServerWithSchema(receiptsApp(terms) as never, {
          env: browserEnv(),
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const id = await storeReceipts(request, storage, mockServer)
        await expectScriptToUploadOnlyFilesOfItsRun(request, [
          ['plain key', 'receipt-scan.pdf'],
          ['bucket file', { key: 'receipt-scan.pdf', bucket: 'scans' }],
          ['record', { record: { table: 'claims', id, field: 'scan' } }],
          ['url', { url: terms }],
        ])
        const fetched = (await mockServer.getApiRequests()).filter((r) =>
          r.path.endsWith('/file/terms.pdf')
        )
        expect(fetched).toHaveLength(0)
        await expectWrittenUploadsReceived(request)
        await expectAssetUploadedByTheConfigurationAlone()
      })
    }
  )
})
