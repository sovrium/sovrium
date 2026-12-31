/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer } from 'node:net'
import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
import {
  BROWSER_STEP,
  PORTAL_SECRETS,
  browserApp,
  browserEnv,
  readBrowserRun,
  runBrowserAutomation,
} from '@/specs/fixtures/browser'
import {
  BROWSER_SITE_ACCOUNT,
  startBrowserSite,
  type BrowserSite,
} from '@/specs/fixtures/browser-site'
import { countColour, decodePng } from '@/specs/fixtures/raster'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for browser run artifacts — screenshots, the trace, masking and
 * retention
 *
 * User Story: US-AUTOMATIONS-ACTIONS-BROWSER-004
 * Source: src/domain/models/app/automations/actions/browser/
 *
 * Screenshots are read back from storage and decoded (`specs/fixtures/raster.ts`):
 * a key that merely exists proves nothing. The masking spec samples fixed boxes
 * of the test site's payment page, drawn in red on white so a single red pixel
 * means the typed text is visible.
 */

let site: BrowserSite

test.beforeEach(async () => {
  site = await startBrowserSite()
})

test.afterEach(async () => {
  await site.close()
})

/** A page that opens fine and then lacks what the automation checks for. */
const failingRun = (origin: string, extra: Record<string, unknown> = {}) => ({
  allowedHosts: [new URL(origin).host],
  ...extra,
  steps: [
    { do: 'goto', url: `${origin}/maintenance` },
    { do: 'assert', target: { role: 'heading' }, text: 'New declaration', label: 'Form is open' },
  ],
})

/** The red the payment page draws typed text in. */
const TYPED_RED = [0xd0, 0x00, 0x00] as const

/**
 * APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-007, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectScreenshotIsRunOwn = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  storage,
}: Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember' | 'storage'
> & { readonly request: APIRequestContext }): Promise<void> => {
  // GIVEN: a manual automation any member may start, which photographs the
  // invoice search, then deletes that picture once the run is done with it;
  // Nadia is a member
  const app = browserApp({})
  await startServerWithSchema(
    {
      ...app,
      automations: [
        {
          name: 'snap-search',
          trigger: { type: 'manual', label: 'Snap the search', requiredRole: 'member' },
          actions: [
            {
              name: BROWSER_STEP,
              type: 'browser',
              operator: 'run',
              props: {
                allowedHosts: [site.host],
                artifacts: { screenshots: 'off' },
                steps: [
                  { do: 'goto', url: `${site.origin}/search` },
                  { do: 'screenshot', name: 'invoice-search' },
                ],
              },
            },
            {
              name: 'tidy',
              type: 'file',
              operator: 'delete',
              props: { key: `{{steps.${BROWSER_STEP}.screenshots.0.key}}` },
            },
          ],
        },
      ],
    },
    { env: browserEnv() }
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she starts it by hand
  const response = await request.post('/api/automations/snap-search/trigger', { data: {} })
  expect([200, 202]).toContain(response.status())
  const run = (await (response.status() === 202
    ? webhookAnswerWithRunOutput(request, response)
    : response.json())) as {
    readonly status: string
    readonly error?: string
    readonly output?: Record<string, unknown>
  }

  // THEN: the run deletes the screenshot it took, and nothing is left in storage
  expect(run.error).toBeUndefined()
  expect(run).toMatchObject({ status: 'completed', output: { deleted: true } })
  const key = String(run.output?.['key'])
  expect(key).toContain('invoice-search')
  await storage.assertFileNotExists(key)
}

/** `-008` — a port nothing listens on yet, so the app's own address can be written into `allowedHosts`. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      probe.close(() => resolve(port))
    })
  })

/** `-008`, `-009` — the refusal every attachment refusal answers with (no existence oracle). */
const CAPTURE_REFUSAL =
  "Attachment must reference a file uploaded to this field's bucket that you can access"

/** `-008`, `-009` — a well-formed key no upload ever produced. */
const NONEXISTENT_CAPTURE = '7b2e9c41-5d3a-4f8e-b6c1-2a9d0e4f7c35-capture-inexistante.png'

/**
 * `-008`, `-009` — the field office's case files: a `captures` bucket only
 * admins read, a `dossiers` table whose `capture` column stores into
 * `captures`, and a page of the app showing the workshop's access plan. Each
 * automation is a webhook, so every run of it writes as nobody: it plays its
 * browser steps, keeping its pictures in `captures`, then files picture
 * number `shot` on the case file the call names. `file-capture` files the key
 * it is handed, for the refusal a key nothing holds earns; `file-contract`
 * stores the signed supplier contract a call sends at
 * `contrats/fournisseur-signe.pdf`, in a run of its own.
 */
const caseFileApp = (
  allowedHosts: readonly string[],
  automations: Readonly<
    Record<
      string,
      {
        readonly steps: readonly Readonly<Record<string, unknown>>[]
        readonly writesReceipt?: true
        /** The hosts this automation's step may open, when not the app-wide list. */
        readonly allowedHosts?: readonly string[]
      }
    >
  >,
  shot = 0
): AppEncoded =>
  ({
    name: 'verdier-field-office',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'captures',
        permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
      },
    ],
    pages: [
      {
        name: 'plan-atelier',
        path: '/plan-atelier',
        meta: { lang: 'fr-FR', title: "Plan d'accès", description: "Plan d'accès de l'atelier" },
        components: [
          { type: 'text', element: 'h1', content: "Plan d'accès de l'atelier Verdier" },
          {
            type: 'text',
            element: 'p',
            content: 'Salle des archives : badge B-214, code 4718.',
          },
        ],
      },
    ],
    tables: [
      {
        id: 1,
        name: 'dossiers',
        fields: [
          { id: 1, name: 'ref', type: 'single-line-text', required: true },
          { id: 2, name: 'capture', type: 'single-attachment', bucket: 'captures' },
        ],
        permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
      },
    ],
    automations: [
      ...Object.entries(automations).map(([name, { steps, writesReceipt, ...own }]) => ({
        name,
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          ...(writesReceipt === true
            ? [
                {
                  name: 'writeReceipt',
                  type: 'file',
                  operator: 'generateCsv',
                  props: { data: '{{trigger.data.lines}}', filename: 'justificatif.csv' },
                },
              ]
            : []),
          {
            name: BROWSER_STEP,
            type: 'browser',
            operator: 'run',
            props: {
              allowedHosts: own.allowedHosts ?? allowedHosts,
              artifacts: { screenshots: 'off', bucket: 'captures' },
              steps,
            },
          },
          fileCaptureStep(`{{steps.${BROWSER_STEP}.screenshots.${String(shot)}.key}}`),
        ],
      })),
      {
        name: 'file-capture',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [fileCaptureStep('{{trigger.data.fileKey}}')],
      },
      {
        name: 'file-contract',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'storeContract',
            type: 'file',
            operator: 'upload',
            props: {
              source: '{{trigger.data.fileData}}',
              bucket: 'captures',
              path: 'contrats/fournisseur-signe.pdf',
              contentType: 'application/pdf',
            },
          },
        ],
      },
    ],
  }) as AppEncoded

/** `-008`, `-009` — a record step writing as nobody: it files `key` (a template) on the case file the call names. */
function fileCaptureStep(key: string) {
  return {
    name: 'fileCapture',
    type: 'record',
    operator: 'update',
    props: {
      table: 'dossiers',
      filter: { conditions: [{ field: 'ref', operator: 'equals', value: '{{trigger.data.ref}}' }] },
      data: { capture: key },
    },
  }
}

/** `-008`, `-009` — open one case file per reference, with no picture. */
const seedCaseFiles = async (
  executeQuery: ExecuteQueryFn,
  refs: readonly string[]
): Promise<void> => {
  for (const ref of refs) await executeQuery('INSERT INTO dossiers (ref) VALUES ($1)', [ref])
}

/** `-008`, `-009` — the picture a case file holds, or `null`. */
const captureOf = async (executeQuery: ExecuteQueryFn, ref: string): Promise<unknown> =>
  (await executeQuery('SELECT capture FROM dossiers WHERE ref = $1', [ref])).capture ?? null

/** `-008`, `-009` — the error run `runId` failed with at its `fileCapture` step. */
const fileCaptureError = async (request: APIRequestContext, runId: string): Promise<string> => {
  const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
    readonly status: string
    readonly steps: readonly {
      readonly name: string
      readonly status: string
      readonly error?: string | null
    }[]
  }
  const step = detail.steps.find((candidate) => candidate.name === 'fileCapture')
  expect(detail.status).toBe('failed')
  expect(step?.status).toBe('failed')
  return String(step?.error)
}

/** `-008`, `-009` — the refusal `file-capture` earns for a key nothing holds: every refusal is compared with it. */
const missingCaptureRefusal = async (request: APIRequestContext, ref: string): Promise<string> => {
  const response = await request.post('/api/automations/file-capture/webhook', {
    data: { ref, fileKey: NONEXISTENT_CAPTURE },
  })
  const body = (await response.json()) as { readonly id?: string; readonly runId?: string }
  const runId = String(body.id ?? body.runId)
  const refusal = await fileCaptureError(request, runId)
  expect(refusal).toContain(CAPTURE_REFUSAL)
  return refusal
}

/** `-008`, `-010` — a photograph step whose page a call names, playing `allowedHosts`. */
const photographNamedPage = (allowedHosts?: readonly string[]) => ({
  ...(allowedHosts === undefined ? {} : { allowedHosts }),
  steps: [
    { do: 'goto', url: '{{trigger.data.url}}' },
    { do: 'screenshot', name: 'page' },
  ],
})

/**
 * `-008`, `-010` — boot the case files on a port written in advance, so the
 * app's own address can be listed: `photograph-page` may open the test site
 * and the app's own address, `photograph-site` only the test site. Answers
 * the app's own host.
 */
const startOwnAddressCaseFiles = async (
  startServerWithSchema: ServerFixtures['startServerWithSchema']
): Promise<string> => {
  const port = await freePort()
  const appHost = `localhost:${String(port)}`
  await startServerWithSchema(
    caseFileApp([site.host, appHost], {
      'photograph-page': photographNamedPage(),
      'photograph-site': photographNamedPage([site.host]),
    }),
    { mode: 'spawn', env: { ...browserEnv(), PORT: String(port) } }
  )
  return appHost
}

/** `-008` — see its test. */
const expectOwnAppPictureRefused = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: { readonly request: APIRequestContext } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: the field office's case files, an app whose browser step may open
  // the test site and the app's own address, where it serves the workshop's
  // access plan, and one whose step may open only the test site
  const appHost = await startOwnAddressCaseFiles(startServerWithSchema)
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedCaseFiles(executeQuery, ['DOS-2026-031', 'DOS-2026-032', 'DOS-2026-099'])

  // WHEN: a call has a run photograph a page of the test site and attach the picture
  const sitePicture = await runBrowserAutomation(request, 'photograph-site', {
    ref: 'DOS-2026-031',
    url: `${site.origin}/search`,
  })

  // THEN: the picture is on the case file — a page of another site brings
  // its pixels in with the run
  expect(sitePicture.status).toBe('completed')
  expect(await captureOf(executeQuery, 'DOS-2026-031')).not.toBeNull()

  // WHEN: a call has a run photograph the access plan at the app's own
  // address, then attach the picture
  const ownPicture = await runBrowserAutomation(request, 'photograph-page', {
    ref: 'DOS-2026-032',
    url: `http://${appHost}/plan-atelier`,
  })

  // THEN: the case file holds no picture, and the run failed with the
  // refusal a key nothing holds earns — the page showed what the app held
  // before the run
  expect(ownPicture.status).toBe('failed')
  expect(await captureOf(executeQuery, 'DOS-2026-032')).toBeNull()
  expect(await fileCaptureError(request, ownPicture.runId)).toBe(
    await missingCaptureRefusal(request, 'DOS-2026-099')
  )
}

/**
 * `-010` — see its test. A step allowed to open the app's own address lends its pictures no
 * standing, whatever page they show.
 */
const expectStepAllowedOnOwnAddressLendsNoStanding = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: { readonly request: APIRequestContext } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: the field office's case files, a webhook automation whose browser
  // step may open the test site and the app's own address, and one whose step
  // may open only the test site
  await startOwnAddressCaseFiles(startServerWithSchema)
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedCaseFiles(executeQuery, ['DOS-2026-051', 'DOS-2026-052', 'DOS-2026-099'])

  // WHEN: a call has the step that may open only the test site photograph its
  // invoice search, and attach the picture
  const siteOnly = await runBrowserAutomation(request, 'photograph-site', {
    ref: 'DOS-2026-051',
    url: `${site.origin}/search`,
  })

  // THEN: the picture is on the case file
  expect(siteOnly.status).toBe('completed')
  expect(await captureOf(executeQuery, 'DOS-2026-051')).not.toBeNull()

  // WHEN: a call has the step that may also open the app's own address
  // photograph the same page of the test site — it never opens the app — and
  // attach the picture
  const ownListed = await runBrowserAutomation(request, 'photograph-page', {
    ref: 'DOS-2026-052',
    url: `${site.origin}/search`,
  })

  // THEN: the case file holds no picture, and the run failed with the refusal
  // a key nothing holds earns — the step could have shown what the app held
  expect(ownListed.status).toBe('failed')
  expect(await captureOf(executeQuery, 'DOS-2026-052')).toBeNull()
  expect(await fileCaptureError(request, ownListed.runId)).toBe(
    await missingCaptureRefusal(request, 'DOS-2026-099')
  )
}

/** `-009` — see its test. */
const expectPictureAfterConfirmationKeepsInputs = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: { readonly request: APIRequestContext } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: the case files, two webhook automations that fill the test
  // site's declaration with a receipt, ask before submitting it, and
  // photograph the acknowledgement once approved — one uploads the signed
  // supplier contract stored in `captures`, the other a receipt it writes
  // itself — and that contract, stored by a run of its own before either
  const declareThenPhotograph = (receipt: Readonly<Record<string, unknown>>) => [
    { do: 'goto', url: `${site.origin}/declarations/new` },
    { do: 'select', target: { label: 'Period' }, option: '2026-09' },
    { do: 'fill', target: { label: 'Amount (EUR)' }, value: '1480.00' },
    { do: 'check', target: { label: 'I certify this declaration is accurate' } },
    { do: 'upload', target: { label: 'Receipt' }, files: [receipt] },
    {
      do: 'click',
      target: { role: 'button', name: 'Submit declaration' },
      irreversible: true,
      confirm: { message: 'Submit the September declaration?' },
    },
    { do: 'assert', url: '/confirmation' },
    { do: 'screenshot', name: 'accuse' },
  ]
  await startServerWithSchema(
    caseFileApp(
      [site.host],
      {
        'declare-with-stored-receipt': {
          steps: declareThenPhotograph({
            key: 'contrats/fournisseur-signe.pdf',
            bucket: 'captures',
          }),
        },
        'declare-with-written-receipt': {
          writesReceipt: true,
          steps: declareThenPhotograph({ step: 'writeReceipt' }),
        },
      },
      // The picture the run attaches is the acknowledgement, taken after
      // the confirmation; the first is the filled form, taken at the pause.
      1
    ),
    { env: browserEnv() }
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedCaseFiles(executeQuery, ['DOS-2026-041', 'DOS-2026-042', 'DOS-2026-099'])
  const contract = await request.post('/api/automations/file-contract/webhook', {
    data: {
      fileData: `data:application/pdf;base64,${Buffer.from(
        '%PDF-1.4\n1 0 obj << /Title (Contrat fournisseur signe - confidentiel) >> endobj\n%%EOF\n'
      ).toString('base64')}`,
    },
  })
  expect(contract.status()).toBe(200)
  const approveAndFinish = async (runId: string): Promise<string> => {
    const pending = await executeQuery(
      `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
      [runId]
    )
    expect(pending.rows).toHaveLength(1)
    const approved = await request.post(
      `/api/automations/runs/${runId}/approvals/${String(pending.rows[0].id)}/approve`
    )
    expect(approved.status()).toBe(200)
    await expect
      .poll(async () => (await readBrowserRun(request, runId)).status, { timeout: 30_000 })
      .not.toBe('waiting-approval')
    return (await readBrowserRun(request, runId)).status
  }

  // WHEN: a call has a run upload a receipt it writes, and an admin approves the submission
  const written = await runBrowserAutomation(request, 'declare-with-written-receipt', {
    ref: 'DOS-2026-041',
    lines: [{ article: 'Déplacement chantier Lyon', montant: '1480.00' }],
  })
  expect(written.status).toBe('waiting-approval')

  // THEN: the run completes, and the acknowledgement is on the case file
  expect(await approveAndFinish(written.runId)).toBe('completed')
  expect(await captureOf(executeQuery, 'DOS-2026-041')).not.toBeNull()

  // WHEN: a call has a run upload the stored contract as the receipt, and
  // an admin approves that submission too
  const stored = await runBrowserAutomation(request, 'declare-with-stored-receipt', {
    ref: 'DOS-2026-042',
  })
  expect(stored.status).toBe('waiting-approval')

  // THEN: the resumed run failed with the refusal a key nothing holds
  // earns, and the case file holds no picture — the step put a file the
  // app held before the run into the page, before and after the pause alike
  expect(await approveAndFinish(stored.runId)).toBe('failed')
  expect(await captureOf(executeQuery, 'DOS-2026-042')).toBeNull()
  expect(await fileCaptureError(request, stored.runId)).toBe(
    await missingCaptureRefusal(request, 'DOS-2026-099')
  )
}

/** The administrator of the portal, who reads every run. */
const INES = { email: 'ines@verdier.example', password: 'Pass123!' }

/** An automation members start by hand, which photographs the invoice search. */
const snapSearch = (): NonNullable<AppEncoded['automations']>[number] => ({
  name: 'snap-search',
  trigger: { type: 'manual', label: 'Snap the search', requiredRole: 'member' },
  actions: [
    {
      name: BROWSER_STEP,
      type: 'browser',
      operator: 'run',
      props: {
        allowedHosts: [site.host],
        artifacts: { screenshots: 'off' },
        steps: [
          { do: 'goto', url: `${site.origin}/search` },
          { do: 'screenshot', name: 'invoice-search' },
        ],
      },
    },
  ],
})

/**
 * APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-019, shared by its @spec test and the
 * regression, on a server holding {@link snapSearch}, Ines signed in. It ends
 * with her signed in again.
 */
const expectPictureOpensToRunReaders = async ({
  request,
  createAuthenticatedMember,
  signIn,
  signOut,
}: Pick<ServerFixtures, 'createAuthenticatedMember' | 'signIn' | 'signOut'> & {
  readonly request: APIRequestContext
}): Promise<void> => {
  const pictureAt = (key: string) =>
    request.get(`/api/buckets/system/files/${encodeURIComponent(key)}`)

  // WHEN: Nadia starts it, and asks for the picture of her run
  await signOut()
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
  const started = await request.post('/api/automations/snap-search/trigger', { data: {} })
  const run = (await (started.status() === 202
    ? webhookAnswerWithRunOutput(request, started)
    : started.json())) as {
    readonly id: string
    readonly output?: { readonly screenshots?: readonly { readonly key: string }[] }
  }
  const key = String(run.output?.screenshots?.[0]?.key)
  expect(key).toContain('invoice-search')

  // THEN: she gets it
  expect((await pictureAt(key)).status()).toBe(200)

  // WHEN: Hugo, another member, for whom that run does not exist, asks for the same picture
  await signOut()
  await createAuthenticatedMember({ email: 'hugo@verdier.example', password: 'Pass123!' })
  expect((await request.get(`/api/automations/runs/${run.id}`)).status()).toBe(404)
  const refused = await pictureAt(key)
  const unknown = await pictureAt(
    'browser-runs/00000000-0000-4000-8000-000000000000/01-invoice-search.png'
  )

  // THEN: he is answered as for a file the bucket does not hold
  expect(unknown.status()).toBe(404)
  expect(refused.status()).toBe(404)
  expect(await refused.text()).toBe(await unknown.text())

  // WHEN (control): an administrator, who reads every run, asks for it
  await signIn(INES)

  // THEN: she gets it
  expect((await pictureAt(key)).status()).toBe(200)
}

test.describe('US-AUTOMATIONS-ACTIONS-BROWSER-004: Artifacts', () => {
  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-001: A failed run stores a screenshot of the page in the system bucket, and the step error names the file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that finds the portal down for maintenance
      await startServerWithSchema(browserApp({ 'open-form': failingRun(site.origin) }), {
        env: browserEnv(),
      })
      await createAuthenticatedAdmin()

      // WHEN: It runs and fails its check
      const run = await runBrowserAutomation(request, 'open-form')
      expect(run.status).toBe('failed')

      // THEN: One screenshot is stored, in the system bucket, and the error names it
      const shots = run.output?.screenshots ?? []
      expect(shots).toHaveLength(1)
      expect(shots[0]?.bucket ?? 'system').toBe('system')
      expect(run.error).toContain(String(shots[0]?.key))

      // AND: It is a real picture of the page, not an empty file
      const image = decodePng((await storage.getFile(String(shots[0]?.key))).content)
      expect(image.width).toBeGreaterThan(300)
      expect(image.height).toBeGreaterThan(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-002: screenshots steps stores one picture per step, off stores none, and a screenshot step always stores its own',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The same three-step search, kept step by step, and with
      // screenshots off but an explicit screenshot step
      const search = [
        { do: 'goto', url: `${site.origin}/search` },
        { do: 'fill', target: { placeholder: 'Search invoices' }, value: 'acme' },
        { do: 'press', key: 'Enter' },
      ]
      await startServerWithSchema(
        browserApp({
          'search-every-step': {
            allowedHosts: [site.host],
            artifacts: { screenshots: 'steps' },
            steps: search,
          },
          'search-silent': {
            allowedHosts: [site.host],
            artifacts: { screenshots: 'off' },
            steps: [...search, { do: 'screenshot', name: 'search-results' }],
          },
          'search-off-failing': {
            ...failingRun(site.origin, { artifacts: { screenshots: 'off' } }),
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The three automations run
      const everyStep = await runBrowserAutomation(request, 'search-every-step')
      const silent = await runBrowserAutomation(request, 'search-silent')
      const offFailing = await runBrowserAutomation(request, 'search-off-failing')

      // THEN: One picture per step; only the explicit one; and none at all,
      // even on failure, when screenshots are off
      expect(everyStep.output?.screenshots).toHaveLength(3)
      expect(silent.output?.screenshots).toHaveLength(1)
      expect(silent.output?.screenshots?.[0]?.key).toContain('search-results')
      expect(offFailing.status).toBe('failed')
      expect(offFailing.output?.screenshots ?? []).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-003: artifacts.bucket writes the screenshots to that declared bucket',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An app with an "evidence" bucket, named as the artifact bucket
      await startServerWithSchema(
        browserApp(
          { 'open-form': failingRun(site.origin, { artifacts: { bucket: 'evidence' } }) },
          { buckets: [{ name: 'evidence' }] } as never
        ),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The run fails
      const run = await runBrowserAutomation(request, 'open-form')

      // THEN: Its screenshot is in the evidence bucket
      const shot = run.output?.screenshots?.[0]
      expect(shot?.bucket).toBe('evidence')
      expect((await storage.getFile(String(shot?.key))).content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-004: The run trace lists every step with its status, duration and address, and shows *** for a value from $env or marked sensitive',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A sign-in typing a value from $env, a value marked sensitive,
      // and an ordinary value — one that is NOT the value of any declared env var,
      // since every env value is masked wherever it appears
      await startServerWithSchema(
        browserApp({
          'fill-sign-in': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/login`, label: 'Open sign-in' },
              { do: 'fill', target: { label: 'Email' }, value: 'claire.dubois@example.test' },
              { do: 'fill', target: { label: 'Password' }, value: '$env.PORTAL_PASSWORD' },
              { do: 'goto', url: `${site.origin}/locators` },
              { do: 'fill', target: { label: 'Customer name' }, value: 'Globex', sensitive: true },
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'fill-sign-in')

      // THEN: The trace has one entry per step, each with a status, a
      // duration and the address it ended on
      const trace = run.output?.trace ?? []
      expect(trace).toHaveLength(5)
      for (const entry of trace) {
        expect(entry.status).toBe('ok')
        expect(typeof entry.ms).toBe('number')
        expect(entry.url).toContain(site.host)
      }
      expect(trace[0]?.label).toBe('Open sign-in')

      // AND: The ordinary value is shown; the $env and the sensitive ones are not
      expect(trace[1]?.value).toBe('claire.dubois@example.test')
      expect(trace[2]?.value).toBe('***')
      expect(trace[4]?.value).toBe('***')
      expect(run.raw).not.toContain(BROWSER_SITE_ACCOUNT.password)
      expect(run.raw).not.toContain('Globex')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-005: A field holding a sensitive value is painted over in screenshots, while a field holding an ordinary value shows its text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A payment page with two fixed boxes drawing typed text in red:
      // the card number (sensitive) and the cardholder (ordinary)
      await startServerWithSchema(
        browserApp({
          'fill-payment': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/payment` },
              {
                do: 'fill',
                target: { label: 'Card number' },
                value: '4970 1012 3456 7890',
                sensitive: true,
              },
              { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
              { do: 'screenshot', name: 'payment-form' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and takes its picture
      const run = await runBrowserAutomation(request, 'fill-payment')
      const key = String(run.output?.screenshots?.[0]?.key)
      const image = decodePng((await storage.getFile(key)).content)

      // THEN: The card box shows no red at all — the typed number is covered
      const cardBox = { x: 48, y: 44, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, cardBox)).toBe(0)

      // AND: The cardholder box shows red text (the control: typed text is
      // visible where nothing asks for it to be hidden)
      const holderBox = { x: 48, y: 184, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, holderBox)).toBeGreaterThan(50)

      // AND: The card box is painted over, not left blank: it is not the
      // page's white
      expect(countColour(image, [0xff, 0xff, 0xff], cardBox)).toBeLessThan(
        cardBox.width * cardBox.height * 0.5
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-006: Screenshots older than the retention period are deleted by the retention sweep, and newer ones are kept',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, executeQuery }) => {
      // GIVEN: Two failed runs with a screenshot each, the first made 31 days
      // old under the default 30-day retention
      await startServerWithSchema(browserApp({ 'open-form': failingRun(site.origin) }), {
        env: browserEnv(),
      })
      await createAuthenticatedAdmin()
      const old = await runBrowserAutomation(request, 'open-form')
      const recent = await runBrowserAutomation(request, 'open-form')
      const oldKey = String(old.output?.screenshots?.[0]?.key)
      const recentKey = String(recent.output?.screenshots?.[0]?.key)
      await executeQuery(
        `UPDATE system.automation_runs SET started_at = now() - INTERVAL '31 days' WHERE id = $1`,
        [old.runId]
      )

      // WHEN: The retention sweep runs
      const sweep = await request.post('/api/internal/automations/sweep-browser-artifacts', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(sweep.status()).toBe(200)

      // THEN: The old screenshot is gone and the recent one is kept
      await storage.assertFileNotExists(oldKey)
      await storage.assertFileExists(recentKey)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-007: A run someone started by hand owns the screenshots its browser step stored, so a later step of the same run may delete them',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: a member's manual automation photographs a page, then deletes the picture
      // WHEN: she starts it by hand
      // THEN: the run deletes its own screenshot
      await expectScreenshotIsRunOwn({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        storage,
      })
    }
  )

  // ==========================================================================
  // -008 to -010 — what a screenshot may be attached as, in a run nobody started
  // ==========================================================================
  //
  // A record step that writes as nobody (a webhook run) attaches only a file
  // whose bytes came in with the run. A picture of a page the app itself
  // serves, or one taken after a confirmation by a step that put a file stored
  // before the run into the page, shows bytes the app already held, and so may
  // any picture of a step allowed to open the app's own address. Each
  // refusal is compared byte for byte with the one a key nothing holds earns,
  // and paired with a picture that still attaches.

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-008: In a run nobody started, a screenshot of a page the app itself serves is not attached to a record, while a screenshot of a page of another site is',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: case files, a webhook automation that may photograph the test site and the app's own address, and one that may photograph only the test site
      // WHEN: a call has a run photograph each page and attach the picture to a case file
      // THEN: the other site's picture is attached; the app's own page is refused like a key nothing holds
      await expectOwnAppPictureRefused({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-009: In a run nobody started, a screenshot taken after a confirmation by a step that uploaded a file stored before the run is not attached to a record, while one from a step that uploaded a file the run wrote is',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: case files, a contract stored before the run, and two webhook automations that upload, confirm, then photograph
      // WHEN: each run is approved and photographs the acknowledgement
      // THEN: the run that uploaded its own receipt attaches the picture; the one that uploaded the stored contract is refused
      await expectPictureAfterConfirmationKeepsInputs({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    "APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-010: In a run nobody started, a screenshot taken by a browser step allowed to open the app's own address is not attached to a record, even of a page of another site, while the same page photographed by a step allowed only that site is",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: case files, and two webhook automations photographing a page a call names — one may open the app's own address too
      // WHEN: each photographs the test site's invoice search and attaches the picture
      // THEN: the site-only step's picture is attached; the other is refused like a key nothing holds
      await expectStepAllowedOnOwnAddressLendsNoStanding({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-011: A sensitive value stays painted over in screenshots when the page redraws its field after the fill, or shows the value again as text, while an ordinary value shows its text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A payment page that redraws its card field once a value is
      // entered (a fresh field holding the same number, the way a framework
      // re-renders it) and repeats the number as text under "Card entered",
      // every box drawing typed text in red on white
      await startServerWithSchema(
        browserApp({
          'fill-redrawn-payment': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/payment/redrawn` },
              {
                do: 'fill',
                target: { label: 'Card number' },
                value: '4970 1012 3456 7890',
                sensitive: true,
              },
              { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
              { do: 'screenshot', name: 'redrawn-payment-form' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and takes its picture
      const run = await runBrowserAutomation(request, 'fill-redrawn-payment')
      expect(run.status, run.error).toBe('completed')
      const key = String(run.output?.screenshots?.[0]?.key)
      const image = decodePng((await storage.getFile(key)).content)

      // THEN: The redrawn card field shows no red: the number is covered
      // although the field the step filled is gone
      const cardBox = { x: 48, y: 44, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, cardBox)).toBe(0)

      // AND: The text repeating the number shows no red either
      const echoBox = { x: 48, y: 294, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, echoBox)).toBe(0)

      // AND: The cardholder box shows red text (the control: typed text is
      // visible where nothing asks for it to be hidden)
      const holderBox = { x: 48, y: 184, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, holderBox)).toBeGreaterThan(50)

      // AND: The card box is painted over, not left blank
      expect(countColour(image, [0xff, 0xff, 0xff], cardBox)).toBeLessThan(
        cardBox.width * cardBox.height * 0.5
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-012: A sensitive value stays painted over in screenshots when the page shows it split across several elements or without its spaces; its last four digits shown alone stay visible',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A payment page that, once the card number is entered, shows it
      // again three ways under the form: one digit per element with no spaces
      // between the groups, as one text with its spaces removed, and as its
      // last four digits alone after four dots; every box draws typed text in
      // red on white
      await startServerWithSchema(
        browserApp({
          'fill-split-payment': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/payment/split` },
              {
                do: 'fill',
                target: { label: 'Card number' },
                value: '4970 1012 3456 7890',
                sensitive: true,
              },
              { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
              { do: 'screenshot', name: 'split-payment-form' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and takes its picture
      const run = await runBrowserAutomation(request, 'fill-split-payment')
      expect(run.status, run.error).toBe('completed')
      const key = String(run.output?.screenshots?.[0]?.key)
      const image = decodePng((await storage.getFile(key)).content)

      // THEN: The number drawn one digit per element shows no red
      const digitsBox = { x: 48, y: 294, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, digitsBox)).toBe(0)

      // AND: The number written without its spaces shows no red
      const joinedBox = { x: 48, y: 404, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, joinedBox)).toBe(0)

      // AND: The last four digits shown alone are not the secret, so they
      // stay visible
      const lastFourBox = { x: 48, y: 514, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, lastFourBox)).toBeGreaterThan(50)

      // AND: The cardholder box shows red text (the control: typed text is
      // visible where nothing asks for it to be hidden)
      const holderBox = { x: 48, y: 184, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, holderBox)).toBeGreaterThan(50)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-013: A sensitive value stays painted over in screenshots when the page spreads it over several fields of one group, each holding a part, while an ordinary value shows its text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A payment page whose card number sits in four fields of one
      // group, four digits each: once a number is entered in the first, the
      // page spreads it over the four, the way a card form moves to the next
      // box; every box draws typed text in red on white
      await startServerWithSchema(
        browserApp({
          'fill-grouped-payment': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/payment/groups` },
              {
                do: 'fill',
                target: { label: 'Card number', exact: true },
                value: '4970 1012 3456 7890',
                sensitive: true,
              },
              { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
              { do: 'screenshot', name: 'grouped-payment-form' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and takes its picture
      const run = await runBrowserAutomation(request, 'fill-grouped-payment')
      expect(run.status, run.error).toBe('completed')
      const key = String(run.output?.screenshots?.[0]?.key)
      const image = decodePng((await storage.getFile(key)).content)

      // THEN: None of the four card fields shows red, the three the step
      // never typed into included
      const groupsBox = { x: 48, y: 44, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, groupsBox)).toBe(0)

      // AND: The cardholder box shows red text (the control)
      const holderBox = { x: 48, y: 184, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, holderBox)).toBeGreaterThan(50)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-014: A secret from $env typed inside a longer value stays painted over in screenshots when the page shows the secret alone, while an ordinary value shows its text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An API settings page with an Authorization field that, once a
      // value is entered, shows the token after "Bearer " alone under "Token
      // saved", next to a Key name field; every box draws typed text in red
      // on white
      await startServerWithSchema(
        browserApp({
          'fill-api-token': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/settings/api` },
              {
                do: 'fill',
                target: { label: 'Authorization' },
                value: 'Bearer {{$env.PORTAL_PASSWORD}}',
              },
              { do: 'fill', target: { label: 'Key name' }, value: 'Invoice export' },
              { do: 'screenshot', name: 'api-settings' },
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and takes its picture
      const run = await runBrowserAutomation(request, 'fill-api-token')
      expect(run.status, run.error).toBe('completed')
      const key = String(run.output?.screenshots?.[0]?.key)
      const image = decodePng((await storage.getFile(key)).content)

      // THEN: The Authorization field shows no red
      const fieldBox = { x: 48, y: 44, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, fieldBox)).toBe(0)

      // AND: The token shown alone shows no red either
      const tokenBox = { x: 48, y: 294, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, tokenBox)).toBe(0)

      // AND: The key name box shows red text (the control)
      const nameBox = { x: 48, y: 184, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, nameBox)).toBeGreaterThan(50)
    }
  )

  // The test-site page `/payment/wrapped-groups`: `/payment/groups` with
  // each of the four card inputs inside a `<div>` of its own (same ids, labels, boxes and
  // spreading script; the four wrappers inside `#card-groups`), and the same "Cardholder"
  // field outside it.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-015: A sensitive value stays painted over in screenshots when the page spreads it over several fields that each sit in an element of their own, while the next field, holding an ordinary value, shows its text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A payment page whose card number sits in four fields, each
      // wrapped in an element of its own, four digits each: once a number is
      // entered in the first, the page spreads it over the four; the
      // Cardholder field follows them; every box draws typed text in red on
      // white
      await startServerWithSchema(
        browserApp({
          'fill-wrapped-payment': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/payment/wrapped-groups` },
              {
                do: 'fill',
                target: { label: 'Card number', exact: true },
                value: '4970 1012 3456 7890',
                sensitive: true,
              },
              { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
              { do: 'screenshot', name: 'wrapped-payment-form' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and takes its picture
      const run = await runBrowserAutomation(request, 'fill-wrapped-payment')
      expect(run.status, run.error).toBe('completed')
      const key = String(run.output?.screenshots?.[0]?.key)
      const image = decodePng((await storage.getFile(key)).content)

      // THEN: None of the four card fields shows red, the three the step
      // never typed into included
      const groupsBox = { x: 48, y: 44, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, groupsBox)).toBe(0)

      // AND: The Cardholder field, the next field in the page, shows red text:
      // only the fields that together hold the number are covered
      const holderBox = { x: 48, y: 184, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, holderBox)).toBeGreaterThan(50)
    }
  )

  // The test-site page `/payment/long`: a page 2400px tall whose
  // "Card number" field (the `/payment/redrawn` box: 560 x 80, 48px monospace, red
  // #d00000 on white, no redraw script) sits at left 40px, top 1800px, and whose
  // "Cardholder" field, the same box, sits at left 40px, top 1950px, both positioned
  // against the document (`position:absolute` in the body), so filling the card scrolls
  // the page down to it.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-016: A full-page screenshot of a page scrolled down to a sensitive field covers the field where the page draws it, while an ordinary value shows its text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A long payment page whose card and cardholder fields sit far
      // below the first screen, so the page is scrolled down when they are
      // filled; every box draws typed text in red on white
      await startServerWithSchema(
        browserApp({
          'fill-long-payment': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/payment/long` },
              {
                do: 'fill',
                target: { label: 'Card number' },
                value: '4970 1012 3456 7890',
                sensitive: true,
              },
              { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
              { do: 'screenshot', name: 'long-payment-form', fullPage: true },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and takes its full-page picture
      const run = await runBrowserAutomation(request, 'fill-long-payment')
      expect(run.status, run.error).toBe('completed')
      const key = String(run.output?.screenshots?.[0]?.key)
      const image = decodePng((await storage.getFile(key)).content)

      // THEN: The picture is the whole page, not the screen the page was
      // scrolled to
      expect(image.height).toBeGreaterThanOrEqual(2400)

      // AND: The card field, where the page draws it, shows no red
      const cardBox = { x: 48, y: 1804, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, cardBox)).toBe(0)

      // AND: The cardholder box shows red text (the control: typed text is
      // visible where nothing asks for it to be hidden)
      const holderBox = { x: 48, y: 1954, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, holderBox)).toBeGreaterThan(50)
    }
  )

  // The test-site page `/payment/component-boxes`: `/payment/wrapped-groups` with each of the
  // four card inputs inside a custom element of its own (`<card-box>`) whose OPEN shadow root
  // holds the input, same boxes and positions (top 40px; left 40, 180, 320, 460px), the first
  // input named "Card number" (aria-label), the others "Card number group 2" to "4", the same
  // spreading script reaching into the four shadow roots, and the same "Cardholder" field in the
  // page itself, after them.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-017: A sensitive value stays painted over in screenshots when the page spreads it over several fields that each sit inside an open component of their own, while the next field shows its text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A payment page whose card number sits in four boxes, each an
      // open component holding one field, four digits each: once a number is
      // entered in the first, the page spreads it over the four; the
      // Cardholder field follows them; every box draws typed text in red on
      // white
      await startServerWithSchema(
        browserApp({
          'fill-component-payment': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/payment/component-boxes` },
              {
                do: 'fill',
                target: { label: 'Card number', exact: true },
                value: '4970 1012 3456 7890',
                sensitive: true,
              },
              { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
              { do: 'screenshot', name: 'component-payment-form' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and takes its picture
      const run = await runBrowserAutomation(request, 'fill-component-payment')
      expect(run.status, run.error).toBe('completed')
      const key = String(run.output?.screenshots?.[0]?.key)
      const image = decodePng((await storage.getFile(key)).content)

      // THEN: None of the four card boxes shows red, the three the step never
      // typed into included
      const groupsBox = { x: 48, y: 44, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, groupsBox)).toBe(0)

      // AND: The Cardholder field shows red text (the control: only the
      // fields that together hold the number are covered)
      const holderBox = { x: 48, y: 184, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, holderBox)).toBeGreaterThan(50)
    }
  )

  // The test-site page `/payment/form-owner`: an empty
  // `<form id="checkout">` at the end of the page, and before it, outside it,
  // the four card fields of `/payment/wrapped-groups` (each in a `<div>` of its
  // own, same ids, labels, boxes and spreading script), each carrying
  // `form="checkout"`, then the same "Cardholder" field, also `form="checkout"`;
  // between the card fields and the Cardholder field, outside any form, a
  // "Reference" field (`id="reference"`, no `form`, the same wide box at top
  // 320px, left 40px, labelled "Reference" at top 290px).
  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-018: A sensitive value stays painted over in screenshots when the page spreads it over fields that belong to their form by its form attribute, sitting outside it, while the other fields show their text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A payment page whose four card fields sit outside their form
      // and belong to it by its id; a Reference field outside any form and the
      // Cardholder field of the same form follow them; every box draws typed
      // text in red on white
      await startServerWithSchema(
        browserApp({
          'fill-owned-payment': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/payment/form-owner` },
              {
                do: 'fill',
                target: { label: 'Card number', exact: true },
                value: '4970 1012 3456 7890',
                sensitive: true,
              },
              { do: 'fill', target: { label: 'Reference' }, value: 'PO-2026-118' },
              { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
              { do: 'screenshot', name: 'owned-payment-form' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and takes its picture
      const run = await runBrowserAutomation(request, 'fill-owned-payment')
      expect(run.status, run.error).toBe('completed')
      const key = String(run.output?.screenshots?.[0]?.key)
      const image = decodePng((await storage.getFile(key)).content)

      // THEN: None of the four card fields shows red
      const groupsBox = { x: 48, y: 44, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, groupsBox)).toBe(0)

      // AND: The Cardholder field, of the same form, and the Reference field,
      // of none, show red text (the controls)
      const holderBox = { x: 48, y: 184, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, holderBox)).toBeGreaterThan(50)
      const referenceBox = { x: 48, y: 324, width: 540, height: 72 }
      expect(countColour(image, TYPED_RED, referenceBox)).toBeGreaterThan(50)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-019: should answer a screenshot kept in the system bucket to whoever reads its run, and 404 to anyone else signed in',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: an automation members start by hand, which photographs the invoice search
      await startServerWithSchema(
        { ...browserApp({}), automations: [snapSearch()] },
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin(INES)

      // WHEN: a member starts it, then she, another member and an administrator ask for its picture
      // THEN: the two who read the run get it, and the other member the answer of a file not held
      await expectPictureOpensToRunReaders({ request, createAuthenticatedMember, signIn, signOut })
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test on one server, every artifact criterion in turn.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-REGRESSION: A developer reads why a run failed from its trace and its failure screenshot, with no secret in either',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      storage,
      executeQuery,
    }) => {
      await test.step('Setup: start the portal automations', async () => {
        const search = [
          { do: 'goto', url: `${site.origin}/search` },
          { do: 'fill', target: { placeholder: 'Search invoices' }, value: 'acme' },
          { do: 'press', key: 'Enter' },
        ]
        const portal = browserApp(
          {
            'open-form': failingRun(site.origin),
            'open-form-evidence': failingRun(site.origin, { artifacts: { bucket: 'evidence' } }),
            'search-every-step': {
              allowedHosts: [site.host],
              artifacts: { screenshots: 'steps' },
              steps: search,
            },
            'search-silent': {
              allowedHosts: [site.host],
              artifacts: { screenshots: 'off' },
              steps: [...search, { do: 'screenshot', name: 'search-results' }],
            },
            'fill-sign-in': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/login`, label: 'Open sign-in' },
                { do: 'fill', target: { label: 'Email' }, value: 'claire.dubois@example.test' },
                { do: 'fill', target: { label: 'Password' }, value: '$env.PORTAL_PASSWORD' },
              ],
            },
            'fill-payment': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/payment` },
                {
                  do: 'fill',
                  target: { label: 'Card number' },
                  value: '4970 1012 3456 7890',
                  sensitive: true,
                },
                { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
                { do: 'screenshot', name: 'payment-form' },
              ],
            },
            'fill-redrawn-payment': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/payment/redrawn` },
                {
                  do: 'fill',
                  target: { label: 'Card number' },
                  value: '4970 1012 3456 7890',
                  sensitive: true,
                },
                { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
                { do: 'screenshot', name: 'redrawn-payment-form' },
              ],
            },
            'fill-split-payment': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/payment/split` },
                {
                  do: 'fill',
                  target: { label: 'Card number' },
                  value: '4970 1012 3456 7890',
                  sensitive: true,
                },
                { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
                { do: 'screenshot', name: 'split-payment-form' },
              ],
            },
            'fill-grouped-payment': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/payment/groups` },
                {
                  do: 'fill',
                  target: { label: 'Card number', exact: true },
                  value: '4970 1012 3456 7890',
                  sensitive: true,
                },
                { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
                { do: 'screenshot', name: 'grouped-payment-form' },
              ],
            },
            'fill-wrapped-payment': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/payment/wrapped-groups` },
                {
                  do: 'fill',
                  target: { label: 'Card number', exact: true },
                  value: '4970 1012 3456 7890',
                  sensitive: true,
                },
                { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
                { do: 'screenshot', name: 'wrapped-payment-form' },
              ],
            },
            'fill-component-payment': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/payment/component-boxes` },
                {
                  do: 'fill',
                  target: { label: 'Card number', exact: true },
                  value: '4970 1012 3456 7890',
                  sensitive: true,
                },
                { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
                { do: 'screenshot', name: 'component-payment-form' },
              ],
            },
            'fill-owned-payment': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/payment/form-owner` },
                {
                  do: 'fill',
                  target: { label: 'Card number', exact: true },
                  value: '4970 1012 3456 7890',
                  sensitive: true,
                },
                { do: 'fill', target: { label: 'Reference' }, value: 'PO-2026-118' },
                { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
                { do: 'screenshot', name: 'owned-payment-form' },
              ],
            },
            'fill-long-payment': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/payment/long` },
                {
                  do: 'fill',
                  target: { label: 'Card number' },
                  value: '4970 1012 3456 7890',
                  sensitive: true,
                },
                { do: 'fill', target: { label: 'Cardholder' }, value: 'ALICE MARTIN' },
                { do: 'screenshot', name: 'long-payment-form', fullPage: true },
              ],
            },
            'fill-api-token': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/settings/api` },
                {
                  do: 'fill',
                  target: { label: 'Authorization' },
                  value: 'Bearer {{$env.PORTAL_PASSWORD}}',
                },
                { do: 'fill', target: { label: 'Key name' }, value: 'Invoice export' },
                { do: 'screenshot', name: 'api-settings' },
              ],
            },
          },
          { buckets: [{ name: 'evidence' }] } as never
        )
        await startServerWithSchema(
          { ...portal, automations: [...(portal.automations ?? []), snapSearch()] },
          { env: { ...browserEnv(), ...PORTAL_SECRETS } }
        )
        await createAuthenticatedAdmin(INES)
      })

      let failed = { runId: '', key: '' }

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-001: a failed run keeps a screenshot', async () => {
        const run = await runBrowserAutomation(request, 'open-form')
        const key = String(run.output?.screenshots?.[0]?.key)
        expect(run.error).toContain(key)
        expect(decodePng((await storage.getFile(key)).content).width).toBeGreaterThan(300)
        failed = { runId: run.runId, key }
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-002: steps keeps one per step, off only explicit ones', async () => {
        expect(
          (await runBrowserAutomation(request, 'search-every-step')).output?.screenshots
        ).toHaveLength(3)
        expect(
          (await runBrowserAutomation(request, 'search-silent')).output?.screenshots
        ).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-003: artifacts.bucket picks the bucket', async () => {
        const run = await runBrowserAutomation(request, 'open-form-evidence')
        expect(run.output?.screenshots?.[0]?.bucket).toBe('evidence')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-004: the trace hides $env values', async () => {
        const run = await runBrowserAutomation(request, 'fill-sign-in')
        const trace = run.output?.trace ?? []
        expect(trace).toHaveLength(3)
        expect(trace[1]?.value).toBe('claire.dubois@example.test')
        expect(trace[2]?.value).toBe('***')
        expect(run.raw).not.toContain(BROWSER_SITE_ACCOUNT.password)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-005: sensitive fields are painted over', async () => {
        const run = await runBrowserAutomation(request, 'fill-payment')
        const image = decodePng(
          (await storage.getFile(String(run.output?.screenshots?.[0]?.key))).content
        )
        expect(countColour(image, TYPED_RED, { x: 48, y: 44, width: 540, height: 72 })).toBe(0)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 184, width: 540, height: 72 })
        ).toBeGreaterThan(50)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-011: a redrawn sensitive field and the text repeating it stay painted over', async () => {
        const run = await runBrowserAutomation(request, 'fill-redrawn-payment')
        expect(run.status, run.error).toBe('completed')
        const image = decodePng(
          (await storage.getFile(String(run.output?.screenshots?.[0]?.key))).content
        )
        const cardBox = { x: 48, y: 44, width: 540, height: 72 }
        expect(countColour(image, TYPED_RED, cardBox)).toBe(0)
        expect(countColour(image, TYPED_RED, { x: 48, y: 294, width: 540, height: 72 })).toBe(0)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 184, width: 540, height: 72 })
        ).toBeGreaterThan(50)
        expect(countColour(image, [0xff, 0xff, 0xff], cardBox)).toBeLessThan(
          cardBox.width * cardBox.height * 0.5
        )
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-012: a value split across elements or shown without its spaces stays painted over, its last four digits alone stay visible', async () => {
        const run = await runBrowserAutomation(request, 'fill-split-payment')
        expect(run.status, run.error).toBe('completed')
        const image = decodePng(
          (await storage.getFile(String(run.output?.screenshots?.[0]?.key))).content
        )
        expect(countColour(image, TYPED_RED, { x: 48, y: 294, width: 540, height: 72 })).toBe(0)
        expect(countColour(image, TYPED_RED, { x: 48, y: 404, width: 540, height: 72 })).toBe(0)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 514, width: 540, height: 72 })
        ).toBeGreaterThan(50)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 184, width: 540, height: 72 })
        ).toBeGreaterThan(50)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-013: a value spread over several fields of one group stays painted over', async () => {
        const run = await runBrowserAutomation(request, 'fill-grouped-payment')
        expect(run.status, run.error).toBe('completed')
        const image = decodePng(
          (await storage.getFile(String(run.output?.screenshots?.[0]?.key))).content
        )
        expect(countColour(image, TYPED_RED, { x: 48, y: 44, width: 540, height: 72 })).toBe(0)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 184, width: 540, height: 72 })
        ).toBeGreaterThan(50)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-015: a value spread over fields each in an element of their own stays painted over, the next field stays visible', async () => {
        const run = await runBrowserAutomation(request, 'fill-wrapped-payment')
        expect(run.status, run.error).toBe('completed')
        const image = decodePng(
          (await storage.getFile(String(run.output?.screenshots?.[0]?.key))).content
        )
        expect(countColour(image, TYPED_RED, { x: 48, y: 44, width: 540, height: 72 })).toBe(0)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 184, width: 540, height: 72 })
        ).toBeGreaterThan(50)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-017: a value spread over fields of open components stays painted over', async () => {
        const run = await runBrowserAutomation(request, 'fill-component-payment')
        expect(run.status, run.error).toBe('completed')
        const image = decodePng(
          (await storage.getFile(String(run.output?.screenshots?.[0]?.key))).content
        )
        expect(countColour(image, TYPED_RED, { x: 48, y: 44, width: 540, height: 72 })).toBe(0)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 184, width: 540, height: 72 })
        ).toBeGreaterThan(50)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-018: a value spread over fields owned by form= stays painted over', async () => {
        const run = await runBrowserAutomation(request, 'fill-owned-payment')
        expect(run.status, run.error).toBe('completed')
        const image = decodePng(
          (await storage.getFile(String(run.output?.screenshots?.[0]?.key))).content
        )
        expect(countColour(image, TYPED_RED, { x: 48, y: 44, width: 540, height: 72 })).toBe(0)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 184, width: 540, height: 72 })
        ).toBeGreaterThan(50)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 324, width: 540, height: 72 })
        ).toBeGreaterThan(50)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-016: a full-page picture of a scrolled page covers the field where the page draws it', async () => {
        const run = await runBrowserAutomation(request, 'fill-long-payment')
        expect(run.status, run.error).toBe('completed')
        const image = decodePng(
          (await storage.getFile(String(run.output?.screenshots?.[0]?.key))).content
        )
        expect(image.height).toBeGreaterThanOrEqual(2400)
        expect(countColour(image, TYPED_RED, { x: 48, y: 1804, width: 540, height: 72 })).toBe(0)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 1954, width: 540, height: 72 })
        ).toBeGreaterThan(50)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-014: a secret typed inside a longer value stays painted over where the page shows it alone', async () => {
        const run = await runBrowserAutomation(request, 'fill-api-token')
        expect(run.status, run.error).toBe('completed')
        const image = decodePng(
          (await storage.getFile(String(run.output?.screenshots?.[0]?.key))).content
        )
        expect(countColour(image, TYPED_RED, { x: 48, y: 44, width: 540, height: 72 })).toBe(0)
        expect(countColour(image, TYPED_RED, { x: 48, y: 294, width: 540, height: 72 })).toBe(0)
        expect(
          countColour(image, TYPED_RED, { x: 48, y: 184, width: 540, height: 72 })
        ).toBeGreaterThan(50)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-019: a picture in the system bucket opens to whoever reads its run', async () => {
        await expectPictureOpensToRunReaders({
          request,
          createAuthenticatedMember,
          signIn,
          signOut,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-006: the sweep deletes old screenshots only', async () => {
        const recent = await runBrowserAutomation(request, 'open-form')
        await executeQuery(
          `UPDATE system.automation_runs SET started_at = now() - INTERVAL '31 days' WHERE id = $1`,
          [failed.runId]
        )
        const sweep = await request.post('/api/internal/automations/sweep-browser-artifacts', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(sweep.status()).toBe(200)
        await storage.assertFileNotExists(failed.key)
        await storage.assertFileExists(String(recent.output?.screenshots?.[0]?.key))
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-REGRESSION-2 + APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-007: A run someone started by hand owns the screenshots its browser step stored, so a later step of the same run may delete them', async () => {
        await expectScreenshotIsRunOwn({
          request,
          startServerWithSchema: (app, options) =>
            startServerWithSchema(app, { ...options, freshDatabase: true }),
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-008: In a run nobody started, a screenshot of a page the app itself serves is not attached to a record, while a screenshot of a page of another site is', async () => {
        await expectOwnAppPictureRefused({
          request,
          startServerWithSchema: (app, options) =>
            startServerWithSchema(app, { ...options, freshDatabase: true }),
          createAuthenticatedAdmin,
          executeQuery,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-009: In a run nobody started, a screenshot taken after a confirmation by a step that uploaded a file stored before the run is not attached to a record, while one from a step that uploaded a file the run wrote is', async () => {
        await expectPictureAfterConfirmationKeepsInputs({
          request,
          startServerWithSchema: (app, options) =>
            startServerWithSchema(app, { ...options, freshDatabase: true }),
          createAuthenticatedAdmin,
          executeQuery,
        })
      })

      await test.step("APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-010: In a run nobody started, a screenshot taken by a browser step allowed to open the app's own address is not attached to a record, even of a page of another site, while the same page photographed by a step allowed only that site is", async () => {
        await expectStepAllowedOnOwnAddressLendsNoStanding({
          request,
          startServerWithSchema: (app, options) =>
            startServerWithSchema(app, { ...options, freshDatabase: true }),
          createAuthenticatedAdmin,
          executeQuery,
        })
      })
    }
  )
})
