/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import {
  CONFIG_PATH,
  ROSA,
  THEO,
  apiAs,
  recordBy,
  scaffoldNotes,
  scaffoldTemplate,
  signIn,
  useEditedTemplate,
  useSeededTemplate,
  withBootedCopy,
} from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: administration, sign-on and monitoring (area ADM)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-009)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, ADM-01 to ADM-12
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 *
 * The app boots with a SCIM token and a single sign-on client, so the provisioning and sign-on
 * criteria can call in.
 */

const SCIM_TOKEN = 'alderpine-scim-token-0123456789abcdef'

/**
 * The single sign-on client the operator sets in SSO_CLIENT_ID and
 * SSO_CLIENT_SECRET: a provider whose environment is unset is off, so the single
 * sign-on page routes a work email only once both are set.
 */
const SSO_CLIENT = {
  SSO_CLIENT_ID: 'alderpine-back-office',
  SSO_CLIENT_SECRET: 'alderpine-sso-secret-0123456789abcdef',
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-073 — ADM-01 */
async function expectSingleSignOnPage(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await page.getByRole('link', { name: 'Use single sign-on' }).click()
  await expect(page).toHaveURL(/\/sso$/)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Sign in with single sign-on' })
  ).toBeVisible()
  // A work email sends the person to the company's identity provider
  await expect(page.getByRole('textbox').first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sign in another way' })).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-074 — ADM-02 */
async function expectSignUpClosed(url: string): Promise<void> {
  // Nobody signs themselves up, not even with an address of the company's domain
  const response = await fetch(`${url}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url },
    body: JSON.stringify({
      email: 'newcomer@alderpine.example',
      password: 'A-Long-Enough-Password-1',
      name: 'Newcomer',
    }),
  })
  expect(response.ok).toBe(false)
  const users = (await (await (await apiAs(url, ROSA)).get('/api/admin/users')).json()) as {
    users: readonly { email: string }[]
  }
  expect(users.users.map((u) => u.email)).not.toContain('newcomer@alderpine.example')
  // The single sign-on provider is limited to the company's domain
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    const auth = await readFile(join(scaffold.dir, 'config', 'auth.yaml'), 'utf8')
    expect(auth).toContain('allowSignUp: false')
    expect(auth).toContain('domains: [alderpine.example]')
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-075 — ADM-05 */
async function expectActivityNamesTheo(url: string): Promise<void> {
  const theo = await apiAs(url, THEO)
  const cobalt = await recordBy(theo, 'customers', ['name', 'Cobalt Desk Co'])
  try {
    const patched = await theo.patch(`/api/tables/customers/records/${cobalt.id}`, {
      data: { fields: { notes: 'Asked for a quote on twelve standing desks.' } },
    })
    expect(patched.status()).toBe(200)
  } finally {
    await theo.patch(`/api/tables/customers/records/${cobalt.id}`, {
      data: { fields: { notes: cobalt.fields['notes'] ?? null } },
    })
  }
  const rosa = await apiAs(url, ROSA)
  await expect
    .poll(async () => {
      const body = (await (
        await rosa.get('/api/activity?tableName=customers&action=update&pageSize=100')
      ).json()) as {
        activities: readonly { recordId: string | number; user?: { name?: string } }[]
      }
      return body.activities.some(
        (a) => String(a.recordId) === String(cobalt.id) && a.user?.name === 'Theo Marchand'
      )
    })
    .toBe(true)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-076 — ADM-06 */
async function expectConsoleOverview(page: Page, url: string): Promise<void> {
  await signIn(page, url, ROSA)
  await page.goto(`${url}/_admin`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  await expect(page.getByText('Welcome, Rosa Lindqvist.').first()).toBeVisible()
  const overview = await (await apiAs(url, ROSA)).get('/api/admin/users/overview')
  expect(overview.status()).toBe(200)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-077 — ADM-08 */
async function expectSsoSecretsFromTheEnvironment(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes.env).toContain('# Single sign-on (optional)')
  expect(notes.env).toContain('# SSO_CLIENT_ID=')
  expect(notes.env).toContain('# SSO_CLIENT_SECRET=')
  const variables = await readFile(join(CONFIG_PATH, '..', 'config', 'env.yaml'), 'utf8')
  expect(variables).toContain('key: SSO_CLIENT_ID')
  const auth = await readFile(join(CONFIG_PATH, '..', 'config', 'auth.yaml'), 'utf8')
  expect(auth).toContain('clientSecret: $env.SSO_CLIENT_SECRET')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-078 — ADM-12 */
async function expectRunsFromItsOwnDirectory(url: string, dataDir: string): Promise<void> {
  // The records live in the database file of the app's own data directory
  expect(existsSync(join(dataDir, 'database.db'))).toBe(true)
  expect(await recordBy(await apiAs(url, ROSA), 'orders', ['reference', 'AP-1042'])).toBeTruthy()
  // And the config it runs is a file the host validates before starting it
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-080 — ADM-04 */
async function expectScimLists(url: string): Promise<void> {
  const response = await fetch(`${url}/api/scim/v2/Users`, {
    headers: { authorization: `Bearer ${SCIM_TOKEN}` },
  })
  expect(response.status).toBe(200)
  expect(await response.text()).toContain(THEO)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-081 — ADM-09 */
async function expectSecretsManagerExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes.template).toMatch(/secrets? manager/i)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-082 — ADM-10 */
async function expectAnalyticsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes.template).toMatch(/analytics/i)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-083 — ADM-11 */
async function expectMonitoringOffered(): Promise<void> {
  // The scaffold's .env.example offers the error backend and the OpenTelemetry endpoints
  const { env } = await scaffoldNotes()
  expect(env).toMatch(/^# SENTRY_DSN=/m)
  expect(env).toMatch(/^# SENTRY_TRACES_SAMPLE_RATE=/m)
  expect(env).toMatch(/^# OTEL_EXPORTER_OTLP_ENDPOINT=/m)
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-009: Administration, sign-on and monitoring', () => {
  const app = useSeededTemplate({ SCIM_TOKEN, ...SSO_CLIENT })

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-073: ADM-01 · Use single sign-on opens a page that sends a work email to the company identity provider',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a signed-out visitor on /sign-in
      // WHEN: they choose Use single sign-on
      // THEN: /sso asks for a work email and offers another way back
      await expectSingleSignOnPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-074: ADM-02 · sign-up stays closed, even to a company address, and single sign-on is limited to the company domain',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted
      // WHEN: a newcomer of alderpine.example tries to sign up
      // THEN: the sign-up is refused, and auth.yaml limits single sign-on to that domain
      await expectSignUpClosed(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-075: ADM-05 · the activity log names Theo on the customer he changed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Theo edits the notes of Cobalt Desk Co
      // WHEN: Rosa reads the activity of the customers
      // THEN: the update is there, by Theo Marchand
      await expectActivityNamesTheo(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-076: ADM-06 · the console overview welcomes the admin and counts the people',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Rosa signed in
      // WHEN: she opens the console
      // THEN: Overview, Welcome Rosa Lindqvist, and the users overview answers
      await expectConsoleOverview(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-077: ADM-08 · the single sign-on client is read from SSO_CLIENT_ID and SSO_CLIENT_SECRET, which the scaffold lists',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template and its scaffold
      // WHEN: its .env.example, app.yaml and auth.yaml are read
      // THEN: the two variables are listed and read, no secret written in a file
      await expectSsoSecretsFromTheEnvironment()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-078: ADM-12 · the app keeps its records in its own data directory and validates before it starts',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the booted copy and its data directory
      // WHEN: the directory and the config are checked
      // THEN: database.db holds the orders, and sovrium validate passes
      await expectRunsFromItsOwnDirectory(app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-080: ADM-04 · the template turns on provisioning, so the identity provider lists the people over SCIM',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where auth.scim reads its token from SCIM_TOKEN
      // WHEN: the provider lists the users with that token
      // THEN: Theo is among them
      await expectScimLists(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-ORDER-MANAGEMENT-081: ADM-09 · the template tells, in its own notes, how to read its secrets from a secrets manager',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the secrets note
      // WHEN: the template part of its notes are read
      // THEN: it says how a secrets manager feeds the environment
      await expectSecretsManagerExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-ORDER-MANAGEMENT-082: ADM-10 · the template tells, in its own notes, how to send its page events to the team analytics tool',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the analytics note
      // WHEN: the template part of its notes are read
      // THEN: it speaks of analytics
      await expectAnalyticsExplained()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-083: ADM-11 · the scaffold .env.example offers SENTRY_DSN for errors and performance, and the OpenTelemetry endpoint for logs',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded with sovrium init
      // WHEN: its .env.example is read
      // THEN: it offers SENTRY_DSN, its sample rate and OTEL_EXPORTER_OTLP_ENDPOINT
      await expectMonitoringOffered()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-ADM-REGRESSION: sign-on and administration as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(540_000) // two more copies boot inside it

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-073: the single sign-on page', async () => {
        await expectSingleSignOnPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-074: sign-up closed', async () => {
        await expectSignUpClosed(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-075: the activity log', async () => {
        await expectActivityNamesTheo(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-076: the console overview', async () => {
        await expectConsoleOverview(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-077: secrets from the environment', async () => {
        await expectSsoSecretsFromTheEnvironment()
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-078: its own data directory', async () => {
        await expectRunsFromItsOwnDirectory(app.url(), app.dataDir())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-083: errors, traces and logs', async () => {
        await expectMonitoringOffered()
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-080: the template turns on provisioning, so the identity provider lists the people over SCIM', async () => {
        await expectScimLists(app.url())
      })

      // The criterion whose own describe boots the company identity provider, on a copy of its own
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-115: a session opened through the company identity provider ends eight hours after sign-in, a shift, while a password session goes on', async () => {
        const provider = await companyProvider()
        try {
          await withBootedCopy(
            async () => companyCopy(provider),
            (copy) => expectShiftLongSession(page, copy.url, copy.dataDir, provider)
          )
        } finally {
          await provider.close()
        }
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-079: the directory provisions a person over SCIM and adds her to Finance, her first sign-in through the company identity provider opens that account under the role her group maps to, and a first sign-in alone makes one', async () => {
        const provider = await companyProvider()
        try {
          await withBootedCopy(
            async () => companyCopy(provider),
            (copy) => expectGroupsMakeAnOpsAccount(page, copy.url, provider)
          )
        } finally {
          await provider.close()
        }
      })
      // Not folded: APP-TEMPLATE-ORDER-MANAGEMENT-081 and 082, host rows that stay test.fixme
    }
  )
})

/**
 * Sign in through the company identity provider from the page, the way the
 * single sign-on button does, and answer the session's user once back.
 */
async function signInThroughCompany(
  page: Page,
  url: string
): Promise<{ readonly email: string; readonly role?: string | null } | null> {
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  const started = await page.request.post(`${url}/api/auth/sign-in/sso`, {
    data: { providerId: 'company', callbackURL: '/', errorCallbackURL: '/sign-in' },
  })
  expect(started.status(), await started.text()).toBe(200)
  await page.goto(((await started.json()) as { url: string }).url)
  await page.waitForURL((current) => current.origin === new URL(url).origin, { timeout: 15_000 })
  const session = await page.request.get(`${url}/api/auth/get-session`)
  const body = (await session.json()) as {
    readonly user?: { readonly email: string; readonly role?: string | null }
  } | null
  return body?.user ?? null
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-079 — ADM-03 */
async function expectGroupsMakeAnOpsAccount(
  page: Page,
  url: string,
  provider: LocalOidcProvider
): Promise<void> {
  const ingrid = `ingrid.holm.${Date.now().toString(36)}@alderpine.example`
  const rosa = await apiAs(url, ROSA)
  const listed = async (): Promise<readonly { email: string; role?: string }[]> =>
    (
      (await (await rosa.get('/api/admin/users')).json()) as {
        users: readonly { email: string; role?: string }[]
      }
    ).users
  expect((await listed()).some((u) => u.email === ingrid)).toBe(false)
  const scim = (path: string, init: RequestInit = {}) =>
    fetch(`${url}/api/scim/v2${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${SCIM_TOKEN}`,
        'content-type': 'application/scim+json',
        ...(init.headers ?? {}),
      },
    })
  // The directory provisions Ingrid over SCIM, active
  const made = await scim('/Users', {
    method: 'POST',
    body: JSON.stringify({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: ingrid,
      name: { givenName: 'Ingrid', familyName: 'Holm' },
      emails: [{ value: ingrid, primary: true }],
      active: true,
    }),
  })
  expect(made.status, await made.clone().text()).toBe(201)
  const scimId = ((await made.json()) as { id: string }).id
  // and keeps the declared groups in step: it adds her to finance-team (labelled Finance)
  const groups = (await (await scim('/Groups')).json()) as {
    Resources: readonly { id: string; displayName: string }[]
  }
  const named = (group: string, label: string) =>
    groups.Resources.find((g) => g.displayName === group || g.displayName === label)
  expect(named('ops-team', 'Ops')).toBeDefined()
  const finance = named('finance-team', 'Finance')
  expect(finance).toBeDefined()
  const pushed = await scim(`/Groups/${String(finance?.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'add', path: 'members', value: [{ value: scimId }] }],
    }),
  })
  expect(pushed.status, await pushed.clone().text()).toBeLessThan(300)
  // Her first sign-in through the company identity provider opens that same account,
  // under the role her Ops group maps to
  provider.signInAs({
    sub: ingrid,
    email: ingrid,
    email_verified: true,
    name: 'Ingrid Holm',
    groups: ['Ops'],
  })
  const user = await signInThroughCompany(page, url)
  expect(user?.email).toBe(ingrid)
  expect(user?.role).toBe('ops')
  const hers = (await listed()).filter((u) => u.email === ingrid)
  expect(hers).toHaveLength(1)
  expect(hers[0]?.role).toBe('ops')
  // and she is still a member of Finance in the directory's group
  const members = (await (await scim(`/Groups/${String(finance?.id)}`)).json()) as {
    members?: readonly { value: string }[]
  }
  expect((members.members ?? []).map((m) => m.value)).toContain(scimId)
  // and a person in Finance lands under finance
  const otto = `otto.lind.${Date.now().toString(36)}@alderpine.example`
  provider.signInAs({
    sub: otto,
    email: otto,
    email_verified: true,
    name: 'Otto Lind',
    groups: ['Finance'],
  })
  expect((await signInThroughCompany(page, url))?.role).toBe('finance')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-115 — ADM-02 */
async function expectShiftLongSession(
  page: Page,
  url: string,
  dataDir: string,
  provider: LocalOidcProvider
): Promise<void> {
  const kai = `kai.moreau.${Date.now().toString(36)}@alderpine.example`
  provider.signInAs({
    sub: kai,
    email: kai,
    email_verified: true,
    name: 'Kai Moreau',
    groups: ['Ops'],
  })
  expect((await signInThroughCompany(page, url))?.email).toBe(kai)
  // Seven hours and fifty-nine minutes after sign-in, the session still works
  const ageSessions = (minutes: number): void => {
    const db = new Database(join(dataDir, 'database.db'))
    try {
      const table = db
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%session'"
        )
        .all()
        .map((row) => row.name)
        .find((name) => /(^|_)session$/.test(name))
      const users = db
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%user'"
        )
        .all()
        .map((row) => row.name)
        .find((name) => /(^|_)user$/.test(name))
      if (table === undefined || users === undefined) throw new Error('no session table')
      const opened = Date.now() - minutes * 60_000
      db.run(
        `UPDATE "${table}" SET created_at = CASE typeof(created_at) WHEN 'integer' THEN ? ELSE ? END
          WHERE user_id = (SELECT id FROM "${users}" WHERE lower(email) = lower(?))`,
        [opened, new Date(opened).toISOString(), kai]
      )
    } finally {
      db.close()
    }
  }
  ageSessions(7 * 60 + 59)
  expect((await (await page.request.get(`${url}/api/auth/get-session`)).json())?.user?.email).toBe(
    kai
  )
  // At eight hours and one minute, the shift is over and so is the session
  ageSessions(8 * 60 + 1)
  expect(await (await page.request.get(`${url}/api/auth/get-session`)).json()).toBeNull()
  // while a session opened with a password keeps the app's own limits
  expect((await (await apiAs(url, ROSA)).get('/api/auth/get-session')).status()).toBe(200)
}

/** A local identity provider standing in for the company's, with the client the operator sets. */
const companyProvider = (): Promise<LocalOidcProvider> =>
  createLocalOidcProvider({
    clientId: SSO_CLIENT.SSO_CLIENT_ID,
    clientSecret: SSO_CLIENT.SSO_CLIENT_SECRET,
  })

/** A copy whose company sign-on points at `provider`, its client and SCIM token set. */
const companyCopy = (provider: LocalOidcProvider) => ({
  edits: [
    {
      file: 'config/auth.yaml',
      from: 'issuer: https://idp.alderpine.example',
      to: `issuer: ${provider.issuer}`,
    },
  ],
  env: { ...SSO_CLIENT, SCIM_TOKEN, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
})

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-009: Administration, sign-on and monitoring, through the company identity provider', () => {
  // A local identity provider stands in for the company's: the template's issuer
  // is replaced by its address in a scaffolded copy, and its client set as the
  // operator sets SSO_CLIENT_ID and SSO_CLIENT_SECRET.
  const holder: { provider: LocalOidcProvider | undefined } = { provider: undefined }
  const provider = (): LocalOidcProvider => {
    if (holder.provider === undefined) throw new Error('the identity provider did not start')
    return holder.provider
  }
  const app = useEditedTemplate(async () => {
    holder.provider = await companyProvider()
    return companyCopy(holder.provider)
  })

  test.afterAll(async () => {
    await holder.provider?.close()
  })

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-079: ADM-03 · the directory provisions a person over SCIM and adds her to Finance, her first sign-in through the company identity provider opens that account under the role her group maps to, and a first sign-in alone makes one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ingrid provisioned by the directory, Otto known only to the identity provider, the Ops and Finance groups the template declares
      // WHEN: the directory adds Ingrid to Finance, then each signs in through the company identity provider
      // THEN: Ingrid holds one account, under ops, still in Finance, and Otto's account is made under finance
      await expectGroupsMakeAnOpsAccount(page, app.url(), provider())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-115: ADM-02 · a session opened through the company identity provider ends eight hours after sign-in, a shift, while a password session goes on',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Kai signed in through the company identity provider, whose sessions last 8h
      // WHEN: the session is aged to 7h59, then to 8h01
      // THEN: it works at 7h59 and has ended at 8h01, and Rosa's password session still works
      await expectShiftLongSession(page, app.url(), app.dataDir(), provider())
    }
  )
})
