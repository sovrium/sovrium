/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eachDialect, test, expect } from '@/specs/fixtures'
import { followRunToEnd, runIdOfAnswer } from '@/specs/fixtures/automations'
import {
  BROWSER_RUN_REQUEST_TIMEOUT_MS,
  BROWSER_STEP,
  PORTAL_SECRETS,
  browserApp,
  browserEnv,
  databaseText,
  runBrowserAutomation,
  signInSteps,
} from '@/specs/fixtures/browser'
import {
  BROWSER_SITE_ACCOUNT,
  startBrowserSite,
  totpAt,
  type BrowserSite,
} from '@/specs/fixtures/browser-site'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { installEnvOf } from '@/specs/fixtures/install-env'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for browser sessions — signing in from the environment, one-time
 * codes, an identity provider, and a sign-in kept between runs
 *
 * User Story: US-AUTOMATIONS-ACTIONS-BROWSER-002
 * Source: src/domain/models/app/automations/actions/browser/
 *
 * Chrome backend: the stored jar is sealed with the app's key (ADR-043 D5). The
 * WebKit backend keeps its own session directory instead; it is not covered
 * here, and SESSION-006 is worded so it holds on both.
 */

let site: BrowserSite

test.beforeEach(async () => {
  site = await startBrowserSite()
})

test.afterEach(async () => {
  await site.close()
})

/** Signs in (unless a stored session already is), then reads the dashboard greeting. */
const dashboardRun = (origin: string, session?: string) => ({
  allowedHosts: [new URL(origin).host],
  ...(session !== undefined && { session }),
  steps: [...signInSteps(origin), { do: 'extract', target: { role: 'heading' }, as: 'greeting' }],
})

const OFFICE_SECRET = 'office-nightly-secret-2026'

/**
 * One automation of the customers and one of the office, both on the session
 * `portal-desk`, beside `others`: automations of that visit declaring nothing
 * of whom they serve.
 */
const customersPortal = (
  origin: string,
  others: ReadonlyArray<Readonly<Record<string, unknown>>> = []
): AppEncoded => {
  const visit = {
    name: BROWSER_STEP,
    type: 'browser',
    operator: 'run',
    props: dashboardRun(origin, 'portal-desk'),
  }
  return browserApp({}, {
    auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
    automations: [
      {
        name: 'read-dashboard',
        trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
        actions: [visit],
      },
      {
        name: 'read-for-the-office',
        organizations: 'all',
        trigger: {
          type: 'webhook',
          method: 'POST',
          auth: { type: 'bearer', token: OFFICE_SECRET },
        },
        actions: [visit],
      },
      ...others.map((automation) => ({ ...automation, actions: [visit] })),
    ],
  } as unknown as Partial<AppEncoded>)
}

/** Start an automation as someone, and wait for its run on the runs API as staff. */
const visitPortal = async (
  { people }: TenantScene,
  { request }: { readonly request: APIRequestContext },
  automation: string,
  headers: Readonly<Record<string, string>> = {}
): Promise<void> => {
  const started = await request.post(`/api/automations/${automation}/webhook`, {
    data: {},
    headers,
    timeout: BROWSER_RUN_REQUEST_TIMEOUT_MS,
  })
  const runId = runIdOfAnswer(await started.json())
  expect(runId, `${automation} answered ${started.status()}`).toBeTruthy()
  const run = await followRunToEnd(people.admin.request, String(runId), { startedBy: automation })
  expect(run.status, run.raw).toBe('completed')
}

/** 013 */
const expectSessionOfEach = async (scene: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB } = scene.people
  const asCustomer = (person: ScenePerson) => visitPortal(scene, person, 'read-dashboard')
  const asTheOffice = () =>
    visitPortal(scene, { request: scene.visitor }, 'read-for-the-office', {
      Authorization: `Bearer ${OFFICE_SECRET}`,
    })

  await asCustomer(memberA)
  await asCustomer(ownerA)
  expect(site.signIns(), 'the first organisation, its session kept').toBe(1)
  await asCustomer(memberB)
  expect(site.signIns(), 'the second starts signed out').toBe(2)
  await asTheOffice()
  expect(site.signIns(), 'the office starts signed out').toBe(3)

  // Each now finds the session it left.
  await asCustomer(memberA)
  await asCustomer(memberB)
  await asTheOffice()
  expect(site.signIns(), 'nobody signs in again').toBe(3)
}

/** 014 */
const expectNoSessionForNobody = async (scene: TenantScene): Promise<void> => {
  const asTheOffice = () =>
    visitPortal(scene, { request: scene.visitor }, 'read-for-the-office', {
      Authorization: `Bearer ${OFFICE_SECRET}`,
    })
  const asNobodys = () => visitPortal(scene, scene.people.none, 'read-dashboard')

  await asTheOffice()
  expect(site.signIns(), 'the office signs in').toBe(1)
  await asNobodys()
  expect(site.signIns(), 'she starts signed out').toBe(2)
  await asNobodys()
  expect(site.signIns(), 'nothing was kept for her').toBe(3)
  await asTheOffice()
  expect(site.signIns(), 'the office finds the session it left').toBe(3)
}

/** One visit at a time, so each run finds what the one before it left. */
const EVERY_FEW_SECONDS = {
  name: 'read-on-schedule',
  trigger: { type: 'cron', expression: '*/3 * * * * *', timezone: 'UTC' },
  concurrency: { limit: 1 },
}

/** 015 */
const expectScheduleSharesTheOffice = async (scene: TenantScene): Promise<void> => {
  const { admin, none } = scene.people
  const completed = async (): Promise<number> => {
    const listed = await admin.request.get(
      '/api/automations/runs?automationName=read-on-schedule&status=completed'
    )
    expect(listed.status(), await listed.text()).toBe(200)
    return ((await listed.json()) as { runs: readonly unknown[] }).runs.length
  }
  await expect
    .poll(completed, { timeout: BROWSER_RUN_REQUEST_TIMEOUT_MS })
    .toBeGreaterThanOrEqual(2)
  expect(site.signIns(), 'the schedule finds the session it left').toBe(1)

  await visitPortal(scene, { request: scene.visitor }, 'read-for-the-office', {
    Authorization: `Bearer ${OFFICE_SECRET}`,
  })
  expect(site.signIns(), 'the office finds it too').toBe(1)
  await visitPortal(scene, none, 'read-dashboard')
  expect(site.signIns(), 'a person of no organisation does not').toBe(2)
}

const PROVIDER_SECRET = 'supplier-notice-secret-2026'

const CALLED_FROM_OUTSIDE = [
  {
    name: 'read-on-notice',
    trigger: { type: 'webhook', method: 'POST', auth: { type: 'bearer', token: PROVIDER_SECRET } },
  },
  { name: 'read-for-anyone', trigger: { type: 'webhook', method: 'POST' } },
]

/** 016 */
const expectSecretSharesTheOffice = async (scene: TenantScene): Promise<void> => {
  const visitor = { request: scene.visitor }
  const onNotice = () =>
    visitPortal(scene, visitor, 'read-on-notice', { Authorization: `Bearer ${PROVIDER_SECRET}` })

  await onNotice()
  expect(site.signIns(), 'the first notice signs in').toBe(1)
  await onNotice()
  expect(site.signIns(), 'the next finds the session it left').toBe(1)
  await visitPortal(scene, visitor, 'read-for-anyone')
  expect(site.signIns(), 'a call proving nothing starts signed out').toBe(2)
  await visitPortal(scene, visitor, 'read-for-anyone')
  expect(site.signIns(), 'and leaves nothing').toBe(3)
}

/** A schedule that never comes round while the spec runs: only a test starts it. */
const ONCE_A_YEAR = {
  name: 'read-once-a-year',
  trigger: { type: 'cron', expression: '0 0 1 1 *', timezone: 'UTC' },
}

/** 017 */
const expectTestSharesWhatItsTriggerWould = async (
  { server }: TenantScene,
  app: AppEncoded
): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-browser-session-test-'))
  try {
    const config = join(dir, 'portal.json')
    const input = join(dir, 'input.json')
    await writeFile(config, JSON.stringify(app), 'utf-8')
    await writeFile(input, JSON.stringify({ trigger: {} }), 'utf-8')
    const tested = async (automation: string): Promise<void> => {
      const { exitCode, stdout, stderr } = await captureCliCommand(
        'automations',
        ['test', automation, config, '--input', input],
        {
          env: { ...installEnvOf(server), ...browserEnv(), ...PORTAL_SECRETS },
          timeout: BROWSER_RUN_REQUEST_TIMEOUT_MS,
        }
      )
      expect(exitCode, `${automation}\n${stdout}\n${stderr}`).toBe(0)
    }

    await tested('read-for-the-office')
    expect(site.signIns(), 'the office signs in').toBe(1)
    await tested('read-once-a-year')
    expect(site.signIns(), 'a schedule, tested, finds the session of the office').toBe(1)
    await tested('read-on-notice')
    expect(site.signIns(), 'so does a webhook asking for a secret').toBe(1)
    await tested('read-for-anyone')
    expect(site.signIns(), 'a webhook asking for nothing starts signed out').toBe(2)
    await tested('read-for-anyone')
    expect(site.signIns(), 'and leaves nothing').toBe(3)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

eachDialect('US-AUTOMATIONS-ACTIONS-BROWSER-002: The session of each organisation', (dialect) => {
  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-013: In an app serving several organisations, a named session is kept for each of them, and another for the automations serving them all',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: an automation of the customers and one of the office, naming the same session
      const scene = await startTenantApp(customersPortal(site.origin), {
        databaseEngine: dialect,
        people: ['memberA', 'ownerA', 'memberB', 'admin'],
        env: { ...browserEnv(), ...PORTAL_SECRETS },
      })
      // WHEN: two people of one organisation run it, then one of the other, then the office
      // THEN: the site sees one sign-in for each organisation and one for the office
      await expectSessionOfEach(scene)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-014: A run started by a person working in no organisation starts signed out and keeps no session, and leaves the one of the automations serving them all as it was',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: the office signed in under a name an automation of the customers uses too
      const scene = await startTenantApp(customersPortal(site.origin), {
        databaseEngine: dialect,
        people: ['none', 'admin'],
        env: { ...browserEnv(), ...PORTAL_SECRETS },
      })
      // WHEN: a person of no organisation runs the customers' automation twice, then the office its own
      // THEN: the site sees her sign in each time, and the office not again
      await expectNoSessionForNobody(scene)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-015: A scheduled run, which belongs to no organisation, shares the session of the automations serving them all, and a person working in none still does not',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: a schedule that says nothing of whom it serves, on a session other automations name
      const scene = await startTenantApp(customersPortal(site.origin, [EVERY_FEW_SECONDS]), {
        databaseEngine: dialect,
        people: ['none', 'admin'],
        env: { ...browserEnv(), ...PORTAL_SECRETS },
      })
      // WHEN: it has run twice, then the office runs, then a person of no organisation
      // THEN: the site saw one sign-in for the schedule and the office, and one for her
      await expectScheduleSharesTheOffice(scene)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-016: A run started by a call proving the secret of its webhook shares the session of the automations serving them all, and one started by a call that proves nothing keeps none',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: a webhook asking for a secret and one asking for nothing, on the same session
      const scene = await startTenantApp(customersPortal(site.origin, CALLED_FROM_OUTSIDE), {
        databaseEngine: dialect,
        people: ['admin'],
        env: { ...browserEnv(), ...PORTAL_SECRETS },
      })
      // WHEN: each is called twice from outside
      // THEN: the first signs in once, the other each time
      await expectSecretSharesTheOffice(scene)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-017: `sovrium automations test` naming neither an organisation nor an account finds the session a run its trigger starts would find: the one of the automations serving them all for a schedule and a webhook asking for a secret, none for a webhook asking for nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startTenantApp }) => {
      // GIVEN: a schedule, a webhook asking for a secret and one asking for nothing, on the session of the office
      const app = customersPortal(site.origin, [ONCE_A_YEAR, ...CALLED_FROM_OUTSIDE])
      const scene = await startTenantApp(app, {
        databaseEngine: dialect,
        people: ['admin'],
        env: { ...browserEnv(), ...PORTAL_SECRETS },
      })
      // WHEN: the office's automation is tested from the shell, then each of them
      // THEN: the site saw one sign-in for the first three, and one each time for the last
      await expectTestSharesWhatItsTriggerWould(scene, app)
    }
  )
})

test.describe('US-AUTOMATIONS-ACTIONS-BROWSER-002: Session', () => {
  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-001: A sign-in typed from $env values succeeds, and the values appear nowhere in the run stored input, its trace, its output, its errors or the server log',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      serverOutput,
    }) => {
      // GIVEN: The portal credentials and the one-time-code secret live only
      // in the server's environment
      await startServerWithSchema(browserApp({ 'read-dashboard': dashboardRun(site.origin) }), {
        env: { ...browserEnv(), ...PORTAL_SECRETS },
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation signs in
      const run = await runBrowserAutomation(request, 'read-dashboard')

      // THEN: The site saw one successful sign-in, and the run read the greeting
      expect(run.status).toBe('completed')
      expect(site.signIns()).toBe(1)
      expect(run.output?.extracted).toEqual({ greeting: `Welcome ${BROWSER_SITE_ACCOUNT.name}` })

      // AND: Neither the password, the code secret nor a code of the last
      // minutes appears in the run as the API returns it, in anything stored,
      // or in the server's own output
      const now = Date.now() / 1000
      const secrets = [
        BROWSER_SITE_ACCOUNT.password,
        BROWSER_SITE_ACCOUNT.totpSecret,
        ...[-60, -30, 0, 30].map((skew) => totpAt(BROWSER_SITE_ACCOUNT.totpSecret, now + skew)),
      ]
      const stored = await databaseText(executeQuery)
      for (const secret of secrets) {
        expect(run.raw).not.toContain(secret)
        expect(stored).not.toContain(secret)
        expect(serverOutput()).not.toContain(secret)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-002: {{totp $env.NAME}} types the current six-digit one-time code for the secret in that variable, and the site accepts it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A site that asks for a one-time code after the password and
      // refuses any code but the current one (or its neighbours)
      await startServerWithSchema(browserApp({ 'read-dashboard': dashboardRun(site.origin) }), {
        env: { ...browserEnv(), ...PORTAL_SECRETS },
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation signs in with the code computed from the secret
      const run = await runBrowserAutomation(request, 'read-dashboard')

      // THEN: The site accepted the code — the verification was posted once
      // and led to the dashboard
      expect(run.status).toBe('completed')
      expect(site.siteHits().filter((hit) => hit === 'POST /login/code')).toHaveLength(1)
      expect(site.signIns()).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-003: A sign-in that passes through an identity provider on another listed host, and posts back to the site, comes back signed in',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The site's "Continue with Example ID" sends the browser to the
      // identity provider, which posts a code back to the site's callback
      await startServerWithSchema(
        browserApp({
          'sign-in-with-sso': {
            allowedHosts: [site.host, site.idpHost],
            steps: [
              { do: 'goto', url: `${site.origin}/login` },
              { do: 'click', target: { role: 'link', name: 'Continue with Example ID' } },
              { do: 'fill', target: { label: 'Email' }, value: '$env.PORTAL_EMAIL' },
              { do: 'fill', target: { label: 'Password' }, value: '$env.PORTAL_PASSWORD' },
              { do: 'click', target: { role: 'button', name: 'Continue' } },
              { do: 'dismiss', target: { role: 'button', name: 'Accept all' }, timeoutMs: 2000 },
              { do: 'extract', target: { role: 'heading' }, as: 'greeting' },
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'sign-in-with-sso')

      // THEN: The form post reached the site's callback, and the run ended
      // signed in on the site's dashboard
      expect(run.status).toBe('completed')
      expect(site.siteHits()).toContain('POST /callback')
      expect(site.signIns()).toBe(1)
      expect(run.output?.url).toBe(`${site.origin}/dashboard`)
      expect(run.output?.extracted).toEqual({ greeting: `Welcome ${BROWSER_SITE_ACCOUNT.name}` })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-004: With session, a second run starts signed in: its optional sign-in steps are skipped and the site sees no new sign-in',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation keeping its sign-in in the "portal-alice" session
      await startServerWithSchema(
        browserApp({ 'read-dashboard': dashboardRun(site.origin, 'portal-alice') }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      const first = await runBrowserAutomation(request, 'read-dashboard')
      expect(first.status).toBe('completed')
      expect(site.signIns()).toBe(1)
      const postsBefore = site.siteHits().filter((hit) => hit.startsWith('POST /login')).length

      // WHEN: It runs a second time
      const second = await runBrowserAutomation(request, 'read-dashboard')

      // THEN: It reached the dashboard without signing in: no new sign-in, no
      // credential posted, and its sign-in steps traced as skipped
      expect(second.status).toBe('completed')
      expect(site.signIns()).toBe(1)
      expect(site.siteHits().filter((hit) => hit.startsWith('POST /login'))).toHaveLength(
        postsBefore
      )
      expect(second.output?.trace?.slice(1, 6).map((entry) => entry.status)).toEqual([
        'skipped',
        'skipped',
        'skipped',
        'skipped',
        'skipped',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-005: When the stored session has expired, the optional sign-in steps run again and the renewed session is saved',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A stored session the site has since expired
      await startServerWithSchema(
        browserApp({ 'read-dashboard': dashboardRun(site.origin, 'portal-alice') }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')
      site.expireSessions()

      // WHEN: The automation runs again
      const renewed = await runBrowserAutomation(request, 'read-dashboard')

      // THEN: It signed in again and completed
      expect(renewed.status).toBe('completed')
      expect(site.signIns()).toBe(2)

      // AND: The renewed session was saved — a third run needs no sign-in
      expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')
      expect(site.signIns()).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-006: No cookie value of the site can be read from the app database',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that keeps its sign-in in a stored session
      await startServerWithSchema(
        browserApp({ 'read-dashboard': dashboardRun(site.origin, 'portal-alice') }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      // WHEN: It signs in once, then runs again on the stored session
      expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')
      expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')

      // THEN: The session really was stored (the second run did not sign in)…
      expect(site.signIns()).toBe(1)

      // AND: …yet no session cookie the site issued can be read anywhere in
      // the app's database
      const issued = site.issuedSessionIds()
      expect(issued).toHaveLength(1)
      const stored = await databaseText(executeQuery)
      for (const sid of issued) expect(stored).not.toContain(sid)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-007: A run that fails does not overwrite the stored session',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A stored session, then expired by the site; and a second
      // automation on the same session that signs in again and then fails
      await startServerWithSchema(
        browserApp({
          'read-dashboard': dashboardRun(site.origin, 'portal-alice'),
          'check-unknown-page': {
            allowedHosts: [site.host],
            session: 'portal-alice',
            steps: [
              ...signInSteps(site.origin),
              { do: 'assert', target: { role: 'heading' }, text: 'Quarterly statement' },
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')
      site.expireSessions()

      // WHEN: The failing automation signs in afresh and then fails
      const failing = await runBrowserAutomation(request, 'check-unknown-page')
      expect(failing.status).toBe('failed')
      expect(site.signIns()).toBe(2)

      // THEN: Its fresh sign-in was not saved: the next run still finds the
      // expired session and has to sign in again
      expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')
      expect(site.signIns()).toBe(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-008: A run without session starts signed out, even right after a signed-in run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: One automation that signs in, and one that only opens the
      // dashboard, with no session of its own
      await startServerWithSchema(
        browserApp({
          'read-dashboard': dashboardRun(site.origin),
          'peek-dashboard': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/dashboard` },
              { do: 'extract', target: { role: 'heading' }, as: 'page' },
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')

      // WHEN: The other automation runs straight after
      const peek = await runBrowserAutomation(request, 'peek-dashboard')

      // THEN: It was sent to the sign-in page: the previous run's cookies were
      // not left in the browser
      expect(peek.status).toBe('completed')
      expect(peek.output?.url).toBe(`${site.origin}/login`)
      expect(peek.output?.extracted).toEqual({ page: 'Sign in to the portal' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-009: A $env value read anywhere but the value of a fill step or the url of a goto step fails validation when the app starts, naming the step and the field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Credentials in the environment, read once in the option of a
      // drop-down and once in the name of the button to click — two places the
      // run would show
      const app = browserApp({
        'choose-account': {
          allowedHosts: [site.host],
          steps: [
            { do: 'goto', url: `${site.origin}/dashboard` },
            {
              do: 'select',
              target: { label: 'Account' },
              option: '$env.PORTAL_EMAIL',
              label: 'Choose the account',
            },
          ],
        },
        'press-account-button': {
          allowedHosts: [site.host],
          steps: [
            { do: 'goto', url: `${site.origin}/dashboard` },
            { do: 'click', target: { role: 'button', name: '$env.PORTAL_PASSWORD' } },
          ],
        },
      })

      // WHEN: The app is started with those credentials set
      const refusal = await startServerWithSchema(app, {
        env: { ...browserEnv(), ...PORTAL_SECRETS },
      }).then(
        () => '',
        (error: unknown) => String(error instanceof Error ? error.message : error)
      )

      // THEN: It refuses to start, naming each step and the field that reads $env
      expect(refusal).toContain(
        'browser step 2 "Choose the account" (select) reads $env in `option`'
      )
      expect(refusal).toContain('browser step 2 (click) reads $env in `target.name`')

      // AND: The refusal names the reference, never the value behind it
      expect(refusal).not.toContain(BROWSER_SITE_ACCOUNT.email)
      expect(refusal).not.toContain(BROWSER_SITE_ACCOUNT.password)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-010: A goto step opens an address read from a $env variable the app declares secret: false, and the run shows that address unmasked',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The portal's base address in the environment, declared
      // `secret: false` because it changes between environments and is no
      // credential
      await startServerWithSchema(
        browserApp(
          {
            'open-sign-in': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: '$env.PORTAL_BASE_URL/login' },
                { do: 'extract', target: { role: 'heading' }, as: 'page' },
              ],
            },
          },
          {
            env: [
              { key: 'PORTAL_BASE_URL', required: true, secret: false },
              ...Object.keys(PORTAL_SECRETS).map((key) => ({ key, required: false })),
            ],
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, PORTAL_BASE_URL: site.origin } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'open-sign-in')

      // THEN: The browser opened the address the variable holds, and the run
      // shows it as it is: a `secret: false` value is not masked
      expect(run.status).toBe('completed')
      expect(run.output?.url).toBe(`${site.origin}/login`)
      expect(run.output?.extracted).toEqual({ page: 'Sign in to the portal' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-011: A goto step whose url reads a secret or undeclared $env variable fails validation when the app starts, naming the automation, the step and the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: One address reading the account email — declared, but without
      // `secret: false`, so a secret — and one reading a variable the app never
      // declares
      const app = browserApp({
        'open-account': {
          allowedHosts: [site.host],
          steps: [{ do: 'goto', url: `${site.origin}/dashboard?account=$env.PORTAL_EMAIL` }],
        },
        'open-region': {
          allowedHosts: [site.host],
          steps: [
            { do: 'goto', url: `${site.origin}/dashboard` },
            {
              do: 'goto',
              url: `${site.origin}/declarations?region=$env.PORTAL_REGION`,
              label: 'Open the region',
            },
          ],
        },
      })

      // WHEN: The app is started with every variable set
      const refusal = await startServerWithSchema(app, {
        env: { ...browserEnv(), ...PORTAL_SECRETS, PORTAL_REGION: 'north' },
      }).then(
        () => '',
        (error: unknown) => String(error instanceof Error ? error.message : error)
      )

      // THEN: It refuses to start, naming the automation, the step and the
      // variable of the secret read in an address, and saying why
      expect(refusal).toContain(
        "Automation 'open-account', action 'browse', browser step 1 (goto) reads $env.PORTAL_EMAIL in `url`"
      )
      expect(refusal).toContain('PORTAL_EMAIL is not declared `secret: false`')

      // AND: The undeclared variable is named with its automation and step too
      expect(refusal).toContain(
        "Automation 'open-region' action 'browse' props.steps[1].url references $env.PORTAL_REGION, a variable the app does not declare"
      )

      // AND: The refusal names the variable, never the value behind it
      expect(refusal).not.toContain(BROWSER_SITE_ACCOUNT.email)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-012: A secret value the site carries into the page address is masked in the address and the trace, in the answer to the member who started the run and in the stored run, written as typed or percent-encoded',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: An automation any member may start, which types the account
      // email into the site's search box; the search form sends it in the
      // address, where `@` is written `%40`
      const email = BROWSER_SITE_ACCOUNT.email
      const encoded = encodeURIComponent(email)
      await startServerWithSchema(
        browserApp(
          {},
          {
            automations: [
              {
                name: 'search-own-account',
                trigger: { type: 'manual', requiredRole: 'member' },
                actions: [
                  {
                    name: 'browse',
                    type: 'browser',
                    operator: 'run',
                    props: {
                      allowedHosts: [site.host],
                      steps: [
                        { do: 'goto', url: `${site.origin}/search` },
                        { do: 'fill', target: { label: 'Search' }, value: '$env.PORTAL_EMAIL' },
                        { do: 'press', key: 'Enter', target: { label: 'Search' } },
                        { do: 'assert', target: { role: 'status' }, text: 'Results for' },
                      ],
                    },
                  },
                ],
              },
            ],
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedMember()

      // WHEN: A member starts the automation
      const started = await request.post('/api/automations/search-own-account/trigger', {
        data: {},
        timeout: 60_000,
      })
      const answer = await started.text()

      // THEN: The site received the search
      expect(started.ok(), answer).toBe(true)
      expect(site.events()).toContainEqual({ kind: 'search', detail: email })

      // AND: The answer shows the page it reached, with the value masked, in
      // neither its typed nor its percent-encoded form
      const body = JSON.parse(answer) as {
        readonly id: string
        readonly output?: {
          readonly url?: string
          readonly trace?: readonly { readonly url?: string }[]
        }
      }
      expect(body.output?.url).toContain(`${site.origin}/search?q=`)
      expect(answer).not.toContain(email)
      expect(answer).not.toContain(encoded)

      // AND: The stored run holds neither form either
      await createAuthenticatedAdmin()
      const stored = await request.get(`/api/automations/runs/${body.id}`)
      const raw = await stored.text()
      expect(stored.status(), raw).toBe(200)
      expect(raw).toContain('/search?q=')
      expect(raw).not.toContain(email)
      expect(raw).not.toContain(encoded)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test: the start-up refusals (009, 011) first, then one server; the sign-in
  // count is cumulative, so each step states the count it leaves. The member's
  // search (012) comes after them: it signs the request context in as a member. The
  // app of several organisations (013 to 017) comes last, each criterion on a site
  // and a database of its own: each counts the sign-ins from none.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SESSION-REGRESSION: A developer signs in to a site with a password and a one-time code once, and the next run reaches the dashboard without signing in',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      serverOutput,
      startTenantApp,
    }) => {
      // Many browser runs, one after another: a slow machine needs more than the default limit.
      test.setTimeout(300_000)

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-009: $env outside a fill value or a goto url is refused at start-up', async () => {
        const app = browserApp({
          'choose-account': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/dashboard` },
              { do: 'select', target: { label: 'Account' }, option: '$env.PORTAL_EMAIL' },
            ],
          },
        })
        const refusal = await startServerWithSchema(app, {
          env: { ...browserEnv(), ...PORTAL_SECRETS },
        }).then(
          () => '',
          (error: unknown) => String(error instanceof Error ? error.message : error)
        )
        expect(refusal).toContain('browser step 2 (select) reads $env in `option`')
        expect(refusal).not.toContain(BROWSER_SITE_ACCOUNT.email)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-011: a goto url reading a secret $env variable is refused at start-up', async () => {
        const app = browserApp({
          'open-account': {
            allowedHosts: [site.host],
            steps: [{ do: 'goto', url: `${site.origin}/dashboard?account=$env.PORTAL_EMAIL` }],
          },
        })
        // Re-boot: the start-up refusal is a boot outcome
        const refusal = await startServerWithSchema(app, {
          env: { ...browserEnv(), ...PORTAL_SECRETS },
        }).then(
          () => '',
          (error: unknown) => String(error instanceof Error ? error.message : error)
        )
        expect(refusal).toContain(
          "Automation 'open-account', action 'browse', browser step 1 (goto) reads $env.PORTAL_EMAIL in `url`"
        )
        expect(refusal).not.toContain(BROWSER_SITE_ACCOUNT.email)
      })

      await test.step('Setup: start the portal automations', async () => {
        const portal = browserApp(
          {
            'sign-in-with-sso': {
              allowedHosts: [site.host, site.idpHost],
              steps: [
                { do: 'goto', url: `${site.origin}/login` },
                { do: 'click', target: { role: 'link', name: 'Continue with Example ID' } },
                { do: 'fill', target: { label: 'Email' }, value: '$env.PORTAL_EMAIL' },
                { do: 'fill', target: { label: 'Password' }, value: '$env.PORTAL_PASSWORD' },
                { do: 'click', target: { role: 'button', name: 'Continue' } },
                {
                  do: 'dismiss',
                  target: { role: 'button', name: 'Accept all' },
                  timeoutMs: 2000,
                },
              ],
            },
            'peek-dashboard': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: `${site.origin}/dashboard` },
                { do: 'extract', target: { role: 'heading' }, as: 'page' },
              ],
            },
            'read-dashboard': dashboardRun(site.origin, 'portal-alice'),
            'open-sign-in': {
              allowedHosts: [site.host],
              steps: [
                { do: 'goto', url: '$env.PORTAL_BASE_URL/login' },
                { do: 'extract', target: { role: 'heading' }, as: 'page' },
              ],
            },
            'check-unknown-page': {
              allowedHosts: [site.host],
              session: 'portal-alice',
              steps: [
                ...signInSteps(site.origin),
                { do: 'assert', target: { role: 'heading' }, text: 'Quarterly statement' },
              ],
            },
          },
          {
            env: [
              { key: 'PORTAL_BASE_URL', required: true, secret: false },
              ...Object.keys(PORTAL_SECRETS).map((key) => ({ key, required: false })),
            ],
          }
        )
        // A member types the account email into the site's search, which sends it in the address.
        const searchOwnAccount = {
          name: 'search-own-account',
          trigger: { type: 'manual' as const, requiredRole: 'member' },
          actions: [
            {
              name: 'browse',
              type: 'browser',
              operator: 'run',
              props: {
                allowedHosts: [site.host],
                steps: [
                  { do: 'goto', url: `${site.origin}/search` },
                  { do: 'fill', target: { label: 'Search' }, value: '$env.PORTAL_EMAIL' },
                  { do: 'press', key: 'Enter', target: { label: 'Search' } },
                  { do: 'assert', target: { role: 'status' }, text: 'Results for' },
                ],
              },
            },
          ],
        }
        await startServerWithSchema(
          {
            ...portal,
            automations: [...(portal.automations ?? []), searchOwnAccount],
          } as unknown as AppEncoded,
          { env: { ...browserEnv(), ...PORTAL_SECRETS, PORTAL_BASE_URL: site.origin } }
        )
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-010: a goto url reads a secret: false variable, shown unmasked', async () => {
        const run = await runBrowserAutomation(request, 'open-sign-in')
        expect(run.status).toBe('completed')
        expect(run.output?.url).toBe(`${site.origin}/login`)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-003: sign in through the identity provider', async () => {
        const run = await runBrowserAutomation(request, 'sign-in-with-sso')
        expect(run.status).toBe('completed')
        expect(site.siteHits()).toContain('POST /callback')
        expect(site.signIns()).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-008: a run without session starts signed out', async () => {
        const peek = await runBrowserAutomation(request, 'peek-dashboard')
        expect(peek.output?.url).toBe(`${site.origin}/login`)
      })

      let firstRaw = ''

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-001: sign in from $env, no secret recorded', async () => {
        const run = await runBrowserAutomation(request, 'read-dashboard')
        expect(run.status).toBe('completed')
        expect(site.signIns()).toBe(2)
        firstRaw = run.raw
        const now = Date.now() / 1000
        const stored = await databaseText(executeQuery)
        for (const secret of [
          BROWSER_SITE_ACCOUNT.password,
          BROWSER_SITE_ACCOUNT.totpSecret,
          ...[-60, -30, 0, 30].map((skew) => totpAt(BROWSER_SITE_ACCOUNT.totpSecret, now + skew)),
        ]) {
          expect(firstRaw).not.toContain(secret)
          expect(stored).not.toContain(secret)
          expect(serverOutput()).not.toContain(secret)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-002: the one-time code is accepted', async () => {
        expect(site.siteHits().filter((hit) => hit === 'POST /login/code')).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-004: the stored session skips the sign-in', async () => {
        expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')
        expect(site.signIns()).toBe(2)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-006: no site cookie readable from the database', async () => {
        const stored = await databaseText(executeQuery)
        for (const sid of site.issuedSessionIds()) expect(stored).not.toContain(sid)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-005: an expired session is renewed and saved', async () => {
        site.expireSessions()
        expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')
        expect(site.signIns()).toBe(3)
        expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')
        expect(site.signIns()).toBe(3)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-007: a failed run does not overwrite the session', async () => {
        site.expireSessions()
        expect((await runBrowserAutomation(request, 'check-unknown-page')).status).toBe('failed')
        expect(site.signIns()).toBe(4)
        expect((await runBrowserAutomation(request, 'read-dashboard')).status).toBe('completed')
        expect(site.signIns()).toBe(5)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-012: a secret the site carries into the address is masked', async () => {
        const email = BROWSER_SITE_ACCOUNT.email
        const encoded = encodeURIComponent(email)
        await createAuthenticatedMember()
        const started = await request.post('/api/automations/search-own-account/trigger', {
          data: {},
          timeout: 60_000,
        })
        const answer = await started.text()
        expect(started.ok(), answer).toBe(true)
        expect(site.events()).toContainEqual({ kind: 'search', detail: email })
        const body = JSON.parse(answer) as {
          readonly id: string
          readonly output?: { readonly url?: string }
        }
        expect(body.output?.url).toContain(`${site.origin}/search?q=`)
        expect(answer).not.toContain(email)
        expect(answer).not.toContain(encoded)
        await createAuthenticatedAdmin()
        const stored = await request.get(`/api/automations/runs/${body.id}`)
        const raw = await stored.text()
        expect(stored.status(), raw).toBe(200)
        expect(raw).toContain('/search?q=')
        expect(raw).not.toContain(email)
        expect(raw).not.toContain(encoded)
      })

      const scene =
        await test.step('Setup: a site nobody signed in to, and an app serving two organisations', async () => {
          await site.close()
          site = await startBrowserSite()
          return startTenantApp(customersPortal(site.origin), {
            freshDatabase: true,
            people: ['memberA', 'ownerA', 'memberB', 'admin'],
            env: { ...browserEnv(), ...PORTAL_SECRETS },
          })
        })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-013: one session for each organisation, and one for the office', async () => {
        await expectSessionOfEach(scene)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-014: a person of no organisation starts signed out and keeps nothing', async () => {
        await site.close()
        site = await startBrowserSite()
        // Re-boot: the office must start with no session kept, on a site counting from none
        const ofNobody = await startTenantApp(customersPortal(site.origin), {
          freshDatabase: true,
          people: ['none', 'admin'],
          env: { ...browserEnv(), ...PORTAL_SECRETS },
        })
        await expectNoSessionForNobody(ofNobody)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-015: a schedule shares the session of the office, a person of no organisation does not', async () => {
        await site.close()
        site = await startBrowserSite()
        // Re-boot: its own app, whose schedule runs every few seconds from the start
        const onSchedule = await startTenantApp(customersPortal(site.origin, [EVERY_FEW_SECONDS]), {
          freshDatabase: true,
          people: ['none', 'admin'],
          env: { ...browserEnv(), ...PORTAL_SECRETS },
        })
        await expectScheduleSharesTheOffice(onSchedule)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-016: a call proving the secret of its webhook shares it, an open one does not', async () => {
        await site.close()
        site = await startBrowserSite()
        // Re-boot: without the schedule, which would sign in beside the calls
        const fromOutside = await startTenantApp(
          customersPortal(site.origin, CALLED_FROM_OUTSIDE),
          {
            freshDatabase: true,
            people: ['admin'],
            env: { ...browserEnv(), ...PORTAL_SECRETS },
          }
        )
        await expectSecretSharesTheOffice(fromOutside)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SESSION-017: a test from the shell finds the session a run its trigger starts would find', async () => {
        await site.close()
        site = await startBrowserSite()
        // Re-boot: the office must start with no session kept, on a site counting from none
        const app = customersPortal(site.origin, [ONCE_A_YEAR, ...CALLED_FROM_OUTSIDE])
        const fromTheShell = await startTenantApp(app, {
          freshDatabase: true,
          people: ['admin'],
          env: { ...browserEnv(), ...PORTAL_SECRETS },
        })
        await expectTestSharesWhatItsTriggerWould(fromTheShell, app)
      })
    }
  )
})
