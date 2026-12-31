/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chromium, expect } from '@playwright/test'
import { RUN_FOLLOW_TIMEOUT_MS, followRunToEnd, runIdOfAnswer } from './automations'
import { BROWSER_SITE_ACCOUNT } from './browser-site'
import { databaseTextQuery, sqliteDatabaseText, type TableRef } from './database-text-query'
import { activeDialect } from './default-database'
import type { ExecuteQueryFn } from './types'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * Test helpers for the `browser/*` specs.
 *
 * Specs drive the hermetic site of `browser-site.ts` and assert what THAT SITE
 * received — submissions, bytes, sign-ins, hits on the off-list host — plus
 * what the run reports. They never assert how the driver did it, so the
 * adapter can change without re-speccing.
 *
 * What these specs cover is a server with Chrome (ADR-043): the macOS WebKit
 * backend, Windows, Chrome with its sandbox on and a remote browser are
 * checked by hand, never claimed here.
 */

// ─── Timeouts ──────────────────────────────────────────────────────────────

/**
 * The longest one step waits in these specs, set through
 * `BROWSER_STEP_TIMEOUT_MS` (the product default is 15000). The test site
 * answers in milliseconds, so a step that has not found its element after
 * this long never will — and the specs that EXPECT a step to fail (a missing
 * heading, a refused click) finish in seconds instead of in fifteen.
 */
export const BROWSER_TEST_STEP_TIMEOUT_MS = 5000

/**
 * How long an optional step waits before it is skipped. The sign-in steps are
 * optional so a stored session skips them, and every skip costs this long: five
 * of them at the product's step timeout would spend most of a run waiting.
 */
export const OPTIONAL_STEP_TIMEOUT_MS = 1500

/**
 * How long one browser run may take, from the webhook call to its end, in
 * these specs: the bound every run-starting helper uses
 * ({@link RUN_FOLLOW_TIMEOUT_MS}). The synchronous webhook answers with the
 * run's end only when the run ends within the server's answer budget; a slower
 * run is answered `202` while it is still `running` (or `queued`), and
 * {@link runBrowserAutomation} follows it on the runs API until it ends. This
 * bounds both the request (Playwright's default is 10s locally, 30s in CI) and
 * that follow, counted together from the call.
 */
export const BROWSER_RUN_REQUEST_TIMEOUT_MS = RUN_FOLLOW_TIMEOUT_MS

// ─── Environments ──────────────────────────────────────────────────────────

/**
 * The browser switched on: Playwright's own installed Chromium, the `chrome`
 * backend. The suite already downloads that browser, so nothing else is
 * installed.
 *
 * `BROWSER_NO_SANDBOX` is NOT set here: `buildServerEnv` forwards it, with
 * `RENDERER_NO_SANDBOX`, from the harness to every spawned server (CI sets
 * both, a local run keeps the sandbox), so the two never disagree (a
 * disagreement is a boot conflict, ADR-043 D1).
 *
 * The harness opts every server into private outbound calls
 * (`specs/global-setup.ts`), which is what lets the browser reach the loopback
 * test site. A spec that needs the guard ACTIVE adds `GUARDED_OUTBOUND`.
 */
export const browserEnv = (): Record<string, string> => ({
  BROWSER_PROVIDER: 'webview',
  BROWSER_BACKEND: 'chrome',
  BROWSER_CHROME_PATH: chromium.executablePath(),
  BROWSER_STEP_TIMEOUT_MS: String(BROWSER_TEST_STEP_TIMEOUT_MS),
})

/** The product default on a server: nothing set. Blanked, because a child inherits the harness env. */
export const BROWSER_UNSET: Readonly<Record<string, string>> = {
  BROWSER_PROVIDER: '',
  BROWSER_BACKEND: '',
  BROWSER_CHROME_PATH: '',
  BROWSER_CDP_URL: '',
}

/** The browser switched off explicitly. */
export const BROWSER_OFF: Readonly<Record<string, string>> = { BROWSER_PROVIDER: 'off' }

/**
 * The default outbound posture, with the harness's private-network opt-out
 * blanked: a loopback address is refused again, as on a real server.
 */
export const GUARDED_OUTBOUND: Readonly<Record<string, string>> = {
  SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
}

/** The site account's credentials, as the server's environment holds them. */
export const PORTAL_SECRETS: Readonly<Record<string, string>> = {
  PORTAL_EMAIL: BROWSER_SITE_ACCOUNT.email,
  PORTAL_PASSWORD: BROWSER_SITE_ACCOUNT.password,
  PORTAL_TOTP_SECRET: BROWSER_SITE_ACCOUNT.totpSecret,
}

// ─── Apps ──────────────────────────────────────────────────────────────────

/** The step name every browser automation built here uses. */
export const BROWSER_STEP = 'browse'

/**
 * An app whose automations are webhook-triggered browser runs, one per entry
 * of `automations` (`name` → `browser/run` props). Auth is on so the specs can
 * read run details as an admin; the portal credentials are declared in `env`.
 */
export const browserApp = (
  automations: Readonly<Record<string, Record<string, unknown>>>,
  extra: Partial<AppEncoded> = {}
): AppEncoded =>
  ({
    name: 'portal-automations',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    env: Object.keys(PORTAL_SECRETS).map((key) => ({ key, required: false })),
    automations: Object.entries(automations).map(([name, props]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [{ name: BROWSER_STEP, type: 'browser', operator: 'run', props }],
    })),
    ...extra,
  }) as AppEncoded

/** The three sign-in steps, optional so a stored session skips them. */
export const signInSteps = (origin: string) => [
  { do: 'goto', url: `${origin}/dashboard` },
  {
    do: 'fill',
    target: { label: 'Email' },
    value: '$env.PORTAL_EMAIL',
    optional: true,
    timeoutMs: OPTIONAL_STEP_TIMEOUT_MS,
  },
  {
    do: 'fill',
    target: { label: 'Password' },
    value: '$env.PORTAL_PASSWORD',
    optional: true,
    timeoutMs: OPTIONAL_STEP_TIMEOUT_MS,
  },
  {
    do: 'click',
    target: { role: 'button', name: 'Sign in' },
    optional: true,
    timeoutMs: OPTIONAL_STEP_TIMEOUT_MS,
  },
  {
    do: 'fill',
    target: { label: 'One-time code' },
    value: '{{totp $env.PORTAL_TOTP_SECRET}}',
    optional: true,
    timeoutMs: OPTIONAL_STEP_TIMEOUT_MS,
  },
  {
    do: 'click',
    target: { role: 'button', name: 'Verify' },
    optional: true,
    timeoutMs: OPTIONAL_STEP_TIMEOUT_MS,
  },
  { do: 'dismiss', target: { role: 'button', name: 'Accept all' }, timeoutMs: 2000 },
  { do: 'assert', target: { role: 'heading' }, text: `Welcome ${BROWSER_SITE_ACCOUNT.name}` },
]

// ─── Runs ──────────────────────────────────────────────────────────────────

/** What the browser step returns (ADR-043, the stories' Output section). */
export interface BrowserStepOutput {
  readonly url?: string
  readonly extracted?: Readonly<Record<string, unknown>>
  readonly reference?: string
  readonly skipped?: string
  readonly screenshots?: readonly { readonly key: string; readonly bucket?: string }[]
  readonly trace?: readonly {
    readonly step?: number
    readonly label?: string
    readonly do?: string
    readonly status?: string
    readonly ms?: number
    readonly url?: string
    readonly value?: string
    readonly dialog?: string
    readonly answer?: string
  }[]
}

export interface BrowserRunResult {
  readonly runId: string
  readonly status: string
  readonly error: string
  readonly output: BrowserStepOutput | undefined
  /** The run detail exactly as the runs API returned it, for "appears nowhere" scans. */
  readonly raw: string
}

/** Read one run through the runs API (the caller must be signed in as an admin). */
export async function readBrowserRun(
  request: APIRequestContext,
  runId: string
): Promise<BrowserRunResult> {
  const detail = await request.get(`/api/automations/runs/${runId}`)
  expect(detail.status()).toBe(200)
  return browserRunOf(runId, await detail.text())
}

/** A run's detail, as the runs API returned it, read as a browser run. */
function browserRunOf(runId: string, raw: string): BrowserRunResult {
  const run = JSON.parse(raw) as {
    readonly status: string
    readonly error?: string | null
    readonly steps?: readonly { readonly name: string; readonly output?: unknown }[]
  }
  const step = (run.steps ?? []).find((s) => s.name === BROWSER_STEP)
  const output =
    typeof step?.output === 'string'
      ? (JSON.parse(step.output) as BrowserStepOutput)
      : (step?.output as BrowserStepOutput | undefined)
  return { runId, status: run.status, error: String(run.error ?? ''), output, raw }
}

/**
 * Fire a browser automation through its webhook and read its run back once it
 * has ended. A run that fails answers the webhook 500 with its id; one parked
 * on a `confirm` answers 200 with `waiting-approval`, which counts as ended
 * here (the spec decides it). A run that outlasts the server's answer budget
 * is answered `202` with its id while still `running` or `queued`: it is then
 * followed ({@link followRunToEnd}) until it ends, within
 * {@link BROWSER_RUN_REQUEST_TIMEOUT_MS} of the call. A run still unfinished
 * at that bound throws, naming its id and last status, rather than handing the
 * spec a `running` run to assert on.
 */
export async function runBrowserAutomation(
  request: APIRequestContext,
  automation: string,
  data: Readonly<Record<string, unknown>> = {}
): Promise<BrowserRunResult> {
  const deadline = Date.now() + BROWSER_RUN_REQUEST_TIMEOUT_MS
  const response = await request.post(`/api/automations/${automation}/webhook`, {
    data,
    timeout: BROWSER_RUN_REQUEST_TIMEOUT_MS,
  })
  const runId = runIdOfAnswer(await response.json())
  expect(runId, `the webhook answered ${response.status()} with no run id`).toBeTruthy()
  const run = await followRunToEnd(request, String(runId), { deadline, startedBy: automation })
  return browserRunOf(run.id, run.raw)
}

/**
 * Every row of every table the app owns — its `system` schema and its own
 * tables — as one string. A spec that proves a value is stored NOWHERE
 * searches this rather than guessing the table the runtime chose. On SQLite,
 * which has no schemas, it is every table of the file.
 */
export async function databaseText(executeQuery: ExecuteQueryFn): Promise<string> {
  if (activeDialect() === 'sqlite') return sqliteDatabaseText(executeQuery)
  const tables = await executeQuery(
    "SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema IN ('system', 'public') AND table_type = 'BASE TABLE'"
  )
  // One statement for every table, so one connection: a query per table opened
  // a connection per table in one burst (`./database-text-query`).
  const query = databaseTextQuery(tables.rows as readonly TableRef[])
  if (query === undefined) return ''
  const rows = await executeQuery(query)
  return (rows.rows as readonly { readonly text?: string }[])
    .map((row) => String(row.text ?? ''))
    .join('\n')
}
