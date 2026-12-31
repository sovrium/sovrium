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
import { SSO_SUCCESS_PATH, signInThroughProvider } from '@/specs/fixtures/sso'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a session length per identity provider (`auth.sso[].sessionLength`)
 *
 * Source story: docs/user-stories/as-developer/authentication/sso.md (US-AUTH-SSO-007)
 * Schema: src/domain/models/app/auth/sso/sso.ts (`sessionLength`)
 * Decision: DEC-1548
 *
 * The app is a clinic's shift planner. The nursing staff sign in through the
 * clinic's identity provider, whose sessions must end with a shift; outside
 * contractors keep a password account. Time is moved by writing the session's
 * timestamps, never by waiting.
 */

const CLINIC_DOMAIN = 'clinique-saint-roch.example'

const NADIA = {
  sub: 'entra|9f2c-nadia',
  email: `nadia.benali@${CLINIC_DOMAIN}`,
  name: 'Nadia Benali',
}
const KARIM = {
  sub: 'entra|9f2c-karim',
  email: `karim.ouedraogo@${CLINIC_DOMAIN}`,
  name: 'Karim Ouedraogo',
}
const PAUL = {
  name: 'Paul Verdier',
  email: 'paul.verdier@maintenance-verdier.example',
  password: 'Chaudiere-Verdier-2026!',
}

interface Lengths {
  readonly sessionLength?: string
  readonly absoluteTimeout?: string
  /** The provider's id, `entra-id` by default. */
  readonly providerId?: string
  /** The clinic after it stopped using its identity provider. */
  readonly withoutSso?: boolean
}

/** The shift planner: staff through the identity provider, contractors with a password. */
const plannerApp = (provider: LocalOidcProvider, lengths: Lengths = {}) =>
  ({
    name: 'planning-saint-roch',
    env: [{ key: 'ENTRA_CLIENT_SECRET' }],
    auth: {
      allowSignUp: true,
      loginPage: '/sign-in',
      ...(lengths.absoluteTimeout === undefined
        ? {}
        : { sessions: { absoluteTimeout: lengths.absoluteTimeout } }),
      strategies: [{ type: 'emailAndPassword' as const, requireEmailVerification: false }],
      sso: (lengths.withoutSso === true ? [] : [{ id: lengths.providerId ?? 'entra-id' }]).map(
        ({ id }) => ({
          id,
          type: 'oidc' as const,
          label: 'Clinic account',
          allowSignUp: true,
          ...(lengths.sessionLength === undefined ? {} : { sessionLength: lengths.sessionLength }),
          oidc: {
            issuer: provider.issuer,
            clientId: provider.clientId,
            clientSecret: '$env.ENTRA_CLIENT_SECRET',
          },
        })
      ),
    },
    tables: [
      {
        id: 1,
        name: 'shifts',
        fields: [
          { id: 1, name: 'ward', type: 'single-line-text' as const },
          { id: 2, name: 'starts_at', type: 'datetime' as const },
        ],
        permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      },
    ],
    pages: [
      {
        name: 'sign-in',
        path: '/sign-in',
        meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the shift planner' },
        components: [
          {
            type: 'form' as const,
            props: { id: 'sign-in-form' },
            action: {
              type: 'auth' as const,
              method: 'login' as const,
              strategy: 'email' as const,
              onSuccess: { navigate: '/planning' },
            },
          },
        ],
      },
      {
        name: 'planning',
        path: '/planning',
        access: { require: 'authenticated' as const, redirectTo: '/sign-in' },
        meta: { lang: 'en-US', title: 'Planning', description: 'This week on the wards' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Planning of $session.name' },
        ],
      },
      {
        name: 'welcome',
        path: SSO_SUCCESS_PATH,
        meta: { lang: 'en-US', title: 'Welcome', description: 'Signed in' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Welcome' }],
      },
    ],
  }) as const

const envFor = (provider: LocalOidcProvider) => ({ ENTRA_CLIENT_SECRET: provider.clientSecret })

const withProvider = async (run: (provider: LocalOidcProvider) => Promise<void>) => {
  const provider = await createLocalOidcProvider()
  try {
    await run(provider)
  } finally {
    await provider.close()
  }
}

/** A browser of its own, at the server `page` reached. */
const anotherBrowser = async (browser: Browser, page: Page): Promise<BrowserContext> => {
  await page.goto('/sign-in')
  return browser.newContext({ baseURL: new URL(page.url()).origin })
}

/** Sign `person` in through the clinic's provider in a browser of her own. */
const signInThroughClinic = async (
  browser: Browser,
  page: Page,
  provider: LocalOidcProvider,
  person: {
    readonly sub: string
    readonly email: string
    readonly name: string
    /** The provider she signs in through, `entra-id` by default. */
    readonly through?: string
  }
): Promise<BrowserContext> => {
  const { through: providerId = 'entra-id', ...claims } = person
  const context = await anotherBrowser(browser, page)
  const tab = await context.newPage()
  provider.signInAs(claims)
  expect((await signInThroughProvider(tab, { providerId })).path).toBe(SSO_SUCCESS_PATH)
  await tab.close()
  return context
}

/** Sign a contractor up with her password in a browser of her own. */
const signUpWithPassword = async (
  browser: Browser,
  page: Page,
  person: typeof PAUL
): Promise<BrowserContext> => {
  const context = await anotherBrowser(browser, page)
  const response = await context.request.post('/api/auth/sign-up/email', { data: person })
  expect(response.status(), `${person.email} signs up`).toBe(200)
  return context
}

/** Move the clock of `email`'s sessions: opened `openedMinutesAgo`, last used a minute ago. */
const openSessionsAgo = async (
  executeQuery: ExecuteQueryFn,
  email: string,
  openedMinutesAgo: number
): Promise<void> => {
  await executeQuery(
    `UPDATE auth."session"
        SET created_at = now() - make_interval(mins => $1),
            updated_at = now() - make_interval(mins => 1)
      WHERE user_id = (SELECT id FROM auth."user" WHERE lower(email) = lower($2))`,
    [openedMinutesAgo, email]
  )
}

const sessionCount = async (executeQuery: ExecuteQueryFn, email: string): Promise<number> => {
  const result = await executeQuery(
    `SELECT count(*)::int AS n FROM auth."session" s JOIN auth."user" u ON u.id = s.user_id
     WHERE lower(u.email) = lower($1)`,
    [email]
  )
  return (result.rows[0] as { readonly n: number }).n
}

const sessionEmail = async (request: APIRequestContext): Promise<string | null> => {
  const response = await request.get('/api/auth/get-session')
  const body = (await response.json()) as { readonly user?: { readonly email?: string } } | null
  return body?.user?.email ?? null
}

/** The session `context` holds has ended on the page, the records API and the session endpoint. */
const expectSessionEnded = async (
  context: BrowserContext,
  visitor: APIRequestContext,
  label: string
): Promise<void> => {
  const reader = await context.newPage()
  await reader.goto('/planning')
  await expect(reader, `${label}: the planning sends to sign-in`).toHaveURL(/\/sign-in/)
  await expect(reader.getByRole('status').filter({ hasText: 'session' })).toHaveText(
    'Your session ended — sign in to continue.'
  )
  await reader.close()
  const asHolder = await context.request.get('/api/tables/shifts/records')
  const asVisitor = await visitor.get('/api/tables/shifts/records')
  expect(asHolder.status(), `${label}: the records API answers as for a visitor`).toBe(
    asVisitor.status()
  )
  expect(await sessionEmail(context.request), `${label}: no session is read`).toBeNull()
}

/** The session `context` holds still works for `email`. */
const expectSessionWorks = async (
  context: BrowserContext,
  email: string,
  label: string
): Promise<void> => {
  expect(await sessionEmail(context.request), `${label}: the session is read`).toBe(email)
  const records = await context.request.get('/api/tables/shifts/records')
  expect(records.status(), `${label}: the records API answers signed in`).toBe(200)
}

async function validateConfig(
  config: unknown
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, stderr: result.stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** A provider stand-in for validation, which reaches no provider. */
const VALIDATION_PROVIDER = {
  issuer: 'https://login.clinique-saint-roch.example',
  clientId: 'planning-saint-roch',
  clientSecret: 'unused',
} as unknown as LocalOidcProvider

/**
 * The same browser after the server restarted on another port: its cookies,
 * kept for the host whatever the port, at the new address `page` now reaches.
 */
const rehome = async (
  browser: Browser,
  page: Page,
  context: BrowserContext
): Promise<BrowserContext> => {
  await page.goto('/sign-in')
  const moved = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: await context.storageState(),
  })
  await context.close()
  return moved
}

// ── The criteria ─────────────────────────────────────────────────────────────

/** -001: what validation refuses, naming the key. */
async function expectSessionLengthChecked(): Promise<void> {
  for (const [sessionLength, words] of [
    ['8 hours', 'is not a duration'],
    ['1.5h', 'is not a duration'],
    ['10m', 'shorter than 15m'],
  ] as const) {
    const refused = await validateConfig(plannerApp(VALIDATION_PROVIDER, { sessionLength }))
    expect(refused.exitCode, sessionLength).toBe(1)
    expect(refused.stderr, sessionLength).toContain('sessionLength')
    expect(refused.stderr, sessionLength).toContain(words)
  }
  const accepted = await validateConfig(plannerApp(VALIDATION_PROVIDER, { sessionLength: '8h' }))
  expect(accepted.exitCode).toBe(0)
  expect(accepted.stderr).toBe('')
}

/** -002: a session opened through the provider ends with its length; a password one does not. */
async function expectProviderSessionEnds(
  browser: Browser,
  page: Page,
  provider: LocalOidcProvider,
  executeQuery: ExecuteQueryFn
): Promise<void> {
  const nadia = await signInThroughClinic(browser, page, provider, NADIA)
  const karim = await signInThroughClinic(browser, page, provider, KARIM)
  const paul = await signUpWithPassword(browser, page, PAUL)

  // Nadia opened hers 8 hours and a minute ago, and used it a minute ago; Karim 7 hours
  // 59 minutes ago; Paul's password session is as old as Nadia's
  await openSessionsAgo(executeQuery, NADIA.email, 481)
  await openSessionsAgo(executeQuery, KARIM.email, 479)
  await openSessionsAgo(executeQuery, PAUL.email, 481)

  await expectSessionEnded(nadia, page.request, 'Nadia, opened 8h01 ago')
  expect(await sessionCount(executeQuery, NADIA.email)).toBe(0)
  await expectSessionWorks(karim, KARIM.email, 'Karim, opened 7h59 ago')
  await expectSessionWorks(paul, PAUL.email, 'Paul, a password session opened 8h01 ago')

  // Nadia signs in through the provider again, and works on
  const again = await signInThroughClinic(browser, page, provider, NADIA)
  await expectSessionWorks(again, NADIA.email, 'Nadia, signed in again')
  for (const context of [nadia, karim, paul, again]) await context.close()
}

/** -003: the shorter of the provider's length and the app-wide absolute timeout ends it. */
async function expectShorterLengthWins(
  world: {
    readonly browser: Browser
    readonly page: Page
    readonly provider: LocalOidcProvider
    readonly executeQuery: ExecuteQueryFn
  },
  opened: { readonly minutesAgo: number; readonly label: string }
): Promise<void> {
  const { browser, page, provider, executeQuery } = world
  const nadia = await signInThroughClinic(browser, page, provider, NADIA)
  await openSessionsAgo(executeQuery, NADIA.email, opened.minutesAgo)
  await expectSessionEnded(nadia, page.request, opened.label)
  await nadia.close()
}

// ── The specs ────────────────────────────────────────────────────────────────

test.describe('US-AUTH-SSO-007: Session Length per Provider', () => {
  test(
    'API-AUTH-SSO-SESSION-001: validation refuses a provider sessionLength that is not a whole number of minutes, hours or days, or is under 15 minutes, naming the key',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: the clinic writing session lengths it cannot mean
      // WHEN: each config is validated
      // THEN: each is refused naming sessionLength, and 8h validates
      await expectSessionLengthChecked()
    }
  )

  test(
    'API-AUTH-SSO-SESSION-002: a session opened through a provider with a sessionLength has ended once that long has passed since sign-in, however recently it was used, and is deleted, while a younger session through the same provider and an equally old password session keep working',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      await withProvider(async (provider) => {
        // GIVEN: the clinic's provider ends its sessions after an 8-hour shift
        await startServerWithSchema(plannerApp(provider, { sessionLength: '8h' }), {
          env: envFor(provider),
        })

        // WHEN: Nadia's session through the provider was opened 8h01 ago, Karim's 7h59 ago,
        //       and Paul's password session 8h01 ago, each used a minute ago
        // THEN: Nadia's has ended everywhere and is gone, Karim's and Paul's still work,
        //       and Nadia signs in again at once
        await expectProviderSessionEnds(browser, page, provider, executeQuery)
      })
    }
  )

  test(
    'API-AUTH-SSO-SESSION-003: beside auth.sessions.absoluteTimeout, a session through the provider ends at the shorter of the two: a 1-hour provider length ends it under a 12-hour app timeout, and an 8-hour one does not extend a 4-hour app timeout',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      await withProvider(async (provider) => {
        // GIVEN: the provider's sessions last an hour, the app ends every session after 12
        await startServerWithSchema(
          plannerApp(provider, { sessionLength: '1h', absoluteTimeout: '12h' }),
          { env: envFor(provider) }
        )

        // WHEN: Nadia's session through the provider was opened 1h01 ago
        // THEN: it has ended, at the provider's length
        await expectShorterLengthWins(
          { browser, page, provider, executeQuery },
          {
            minutesAgo: 61,
            label: 'Nadia, opened 1h01 ago under a 1h provider length',
          }
        )

        // GIVEN: the provider's shift is 8 hours, the app ends every session after 4
        await startServerWithSchema(
          plannerApp(provider, { sessionLength: '8h', absoluteTimeout: '4h' }),
          { env: envFor(provider), freshDatabase: true }
        )

        // WHEN: her session through the provider was opened 4h01 ago
        // THEN: it has ended: the provider's length does not extend the app's timeout
        await expectShorterLengthWins(
          { browser, page, provider, executeQuery },
          {
            minutesAgo: 241,
            label: 'Nadia, opened 4h01 ago under a 4h app timeout',
          }
        )
      })
    }
  )

  test(
    "API-AUTH-SSO-SESSION-004: an identity provider's sign-on ends only at its own callback: the shared callback address answers 404 to a GET and a POST, so every session opened through a provider names it",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await withProvider(async (provider) => {
        // GIVEN: the clinic's provider, with its own callback address
        await startServerWithSchema(plannerApp(provider, { sessionLength: '8h' }), {
          env: envFor(provider),
        })
        await page.goto('/sign-in')

        // WHEN: the callback address with no provider in it is reached
        const shared = await page.request.get('/api/auth/sso/callback?code=c0ffee&state=s7a8e', {
          maxRedirects: 0,
        })
        const sharedPost = await page.request.post('/api/auth/sso/callback', {
          form: { code: 'c0ffee', state: 's7a8e' },
          maxRedirects: 0,
        })
        const undeclared = await page.request.get('/api/auth/sso/nothing-here', { maxRedirects: 0 })

        // THEN: it answers as an address that does not exist
        expect(undeclared.status()).toBe(404)
        expect(shared.status()).toBe(404)
        expect(sharedPost.status()).toBe(404)

        // CONTROL: the provider's own callback is there, refusing a sign-on it did not start
        const own = await page.request.get(
          '/api/auth/sso/callback/entra-id?code=c0ffee&state=s7a8e',
          { maxRedirects: 0 }
        )
        expect(own.status()).not.toBe(404)
      })
    }
  )

  test(
    'API-AUTH-SSO-SESSION-005: a session opened through an identity provider has ended once the config no longer declares that provider under its id, renamed or removed, while a password session keeps working',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      await withProvider(async (provider) => {
        // GIVEN: Nadia signed in through entra-id and Paul with his password
        await startServerWithSchema(plannerApp(provider, { sessionLength: '8h' }), {
          env: envFor(provider),
        })
        const nadia = await signInThroughClinic(browser, page, provider, NADIA)
        const paul = await signUpWithPassword(browser, page, PAUL)

        // WHEN: the clinic renames the provider clinic-entra, on the same database
        await startServerWithSchema(
          plannerApp(provider, { sessionLength: '8h', providerId: 'clinic-entra' }),
          { env: envFor(provider) }
        )
        const movedNadia = await rehome(browser, page, nadia)
        const movedPaul = await rehome(browser, page, paul)

        // THEN: Nadia's session has ended and is gone, Paul's works
        await expectSessionEnded(movedNadia, page.request, 'Nadia, provider renamed')
        expect(await sessionCount(executeQuery, NADIA.email)).toBe(0)
        await expectSessionWorks(movedPaul, PAUL.email, 'Paul, provider renamed')

        // WHEN: Karim signs in through clinic-entra, then the clinic removes its provider
        const karim = await signInThroughClinic(browser, page, provider, {
          ...KARIM,
          through: 'clinic-entra',
        })
        await expectSessionWorks(karim, KARIM.email, 'Karim, signed in through clinic-entra')
        await startServerWithSchema(plannerApp(provider, { withoutSso: true }), {
          env: envFor(provider),
        })
        const movedKarim = await rehome(browser, page, karim)
        const paulAgain = await rehome(browser, page, movedPaul)

        // THEN: Karim's session has ended, Paul's still works
        await expectSessionEnded(movedKarim, page.request, 'Karim, provider removed')
        await expectSessionWorks(paulAgain, PAUL.email, 'Paul, provider removed')
        for (const context of [movedNadia, movedKarim, paulAgain]) await context.close()
      })
    }
  )

  test(
    'API-AUTH-SSO-SESSION-REGRESSION: a clinic ends its staff sessions with the shift while contractors keep theirs',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      await test.step('API-AUTH-SSO-SESSION-001: validation names the key', async () => {
        await expectSessionLengthChecked()
      })

      await withProvider(async (provider) => {
        await startServerWithSchema(plannerApp(provider, { sessionLength: '8h' }), {
          env: envFor(provider),
        })

        await test.step('API-AUTH-SSO-SESSION-002: the provider session ends with its length', async () => {
          await expectProviderSessionEnds(browser, page, provider, executeQuery)
        })

        await test.step('API-AUTH-SSO-SESSION-004: the shared callback address is not there', async () => {
          await page.goto('/sign-in')
          const shared = await page.request.get('/api/auth/sso/callback?code=c0ffee&state=s7a8e', {
            maxRedirects: 0,
          })
          const sharedPost = await page.request.post('/api/auth/sso/callback', {
            form: { code: 'c0ffee', state: 's7a8e' },
            maxRedirects: 0,
          })
          expect(shared.status()).toBe(404)
          expect(sharedPost.status()).toBe(404)
          const own = await page.request.get(
            '/api/auth/sso/callback/entra-id?code=c0ffee&state=s7a8e',
            { maxRedirects: 0 }
          )
          expect(own.status()).not.toBe(404)
        })

        await test.step('API-AUTH-SSO-SESSION-003: the shorter of the two ends it', async () => {
          // A reboot step: the same clinic, with a 1-hour provider length under a 12-hour timeout
          await startServerWithSchema(
            plannerApp(provider, { sessionLength: '1h', absoluteTimeout: '12h' }),
            { env: envFor(provider), freshDatabase: true }
          )
          await expectShorterLengthWins(
            { browser, page, provider, executeQuery },
            {
              minutesAgo: 61,
              label: 'Nadia, opened 1h01 ago under a 1h provider length',
            }
          )
        })

        await test.step('API-AUTH-SSO-SESSION-005: a provider renamed or removed ends its sessions', async () => {
          // Reboot steps: the clinic with its 8-hour shift on a clean database, then renamed, then removed
          await startServerWithSchema(plannerApp(provider, { sessionLength: '8h' }), {
            env: envFor(provider),
            freshDatabase: true,
          })
          const nadia = await signInThroughClinic(browser, page, provider, NADIA)
          const paul = await signUpWithPassword(browser, page, PAUL)
          await startServerWithSchema(
            plannerApp(provider, { sessionLength: '8h', providerId: 'clinic-entra' }),
            { env: envFor(provider) }
          )
          const movedNadia = await rehome(browser, page, nadia)
          const movedPaul = await rehome(browser, page, paul)
          await expectSessionEnded(movedNadia, page.request, 'Nadia, provider renamed')
          expect(await sessionCount(executeQuery, NADIA.email)).toBe(0)
          await expectSessionWorks(movedPaul, PAUL.email, 'Paul, provider renamed')
          const karim = await signInThroughClinic(browser, page, provider, {
            ...KARIM,
            through: 'clinic-entra',
          })
          await startServerWithSchema(plannerApp(provider, { withoutSso: true }), {
            env: envFor(provider),
          })
          const movedKarim = await rehome(browser, page, karim)
          const paulAgain = await rehome(browser, page, movedPaul)
          await expectSessionEnded(movedKarim, page.request, 'Karim, provider removed')
          await expectSessionWorks(paulAgain, PAUL.email, 'Paul, provider removed')
          for (const context of [movedNadia, movedKarim, paulAgain]) await context.close()
        })
      })
    }
  )
})
