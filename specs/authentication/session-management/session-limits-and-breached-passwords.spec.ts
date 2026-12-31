/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import { SSO_SUCCESS_PATH, signInThroughProvider } from '@/specs/fixtures/sso'
import { createLocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import { createTelemetryCollector, type TelemetryCollector } from '@/specs/fixtures/telemetry'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for session limits and breached passwords
 *
 * User Story: US-AUTH-SESSION-MANAGEMENT-SESSION-LIMITS
 * Source: docs/user-stories/as-developer/authentication/session-management.md
 * Schema: src/domain/models/app/auth/sessions.ts (`auth.sessions`),
 *         src/domain/models/app/auth/strategies/strategy.ts (`rejectBreachedPasswords`)
 *
 * Time is moved by writing the session's timestamps, never by waiting: a
 * session "last used two hours ago" is a session whose `updated_at` says so.
 */

const PRACTICE_DOMAIN = 'cabinet-dumas.example'

/** A password that appears in the breach list every test writes. */
const BREACHED_PASSWORD = 'Printemps2024!'
/** A password in no breach list. */
const FRESH_PASSWORD = 'Fraise-Lavande-Corniche-77'
/** Another password in no breach list, for a second change. */
const OTHER_FRESH_PASSWORD = 'Myrtille-Granit-Phare-58'

const CLAIRE = {
  name: 'Claire Dumas',
  email: `claire@${PRACTICE_DOMAIN}`,
  password: FRESH_PASSWORD,
}
const HUGO = { name: 'Hugo Lemaire', email: `hugo@${PRACTICE_DOMAIN}`, password: FRESH_PASSWORD }
/** More of the practice's staff, for the regression's own steps. */
const LEA = { name: 'Léa Marchand', email: `lea@${PRACTICE_DOMAIN}`, password: FRESH_PASSWORD }
const INES = { name: 'Inès Vidal', email: `ines@${PRACTICE_DOMAIN}`, password: FRESH_PASSWORD }
const MARC = { name: 'Marc Roux', email: `marc@${PRACTICE_DOMAIN}`, password: FRESH_PASSWORD }

/** The engine's sentence for a password found in a breach. */
const BREACHED_SENTENCE = 'This password has appeared in a data breach. Choose another one.'
/** The engine's sentence when the list could not be read. */
const UNAVAILABLE_SENTENCE = 'We could not check this password right now. Try again in a moment.'

interface Limits {
  readonly idleTimeout?: string
  readonly absoluteTimeout?: string
  readonly single?: boolean
}

/** The dental practice: a sign-in page, its agenda, and the appointments its staff read. */
const practiceApp = (
  options: {
    readonly sessions?: Limits
    readonly rejectBreached?: boolean
    readonly magicLink?: boolean
    readonly twoFactor?: boolean
  } = {}
) => ({
  name: 'cabinet-dumas',
  auth: {
    allowSignUp: true,
    loginPage: '/sign-in',
    apiKeys: true,
    ...(options.sessions === undefined ? {} : { sessions: options.sessions }),
    ...(options.twoFactor === true ? { twoFactor: { issuer: 'Cabinet Dumas' } } : {}),
    strategies: [
      {
        type: 'emailAndPassword' as const,
        requireEmailVerification: false,
        ...(options.rejectBreached === true ? { rejectBreachedPasswords: true } : {}),
      },
      ...(options.magicLink === true ? [{ type: 'magicLink' as const }] : []),
    ],
  },
  tables: [
    {
      id: 1,
      name: 'appointments',
      fields: [{ id: 1, name: 'patient', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the practice' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'sign-in-form' },
          action: {
            type: 'auth' as const,
            method: 'login' as const,
            strategy: 'email' as const,
            onSuccess: { navigate: '/agenda' },
          },
        },
      ],
    },
    {
      name: 'sign-up',
      path: '/sign-up',
      meta: { lang: 'en-US', title: 'Join', description: 'Join the practice' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'sign-up-form' },
          action: {
            type: 'auth' as const,
            method: 'signup' as const,
            strategy: 'email' as const,
            onSuccess: { navigate: '/agenda' },
          },
        },
      ],
    },
    {
      name: 'agenda',
      path: '/agenda',
      access: { require: 'authenticated' as const, redirectTo: '/sign-in' },
      meta: { lang: 'en-US', title: 'Agenda', description: 'Today at the practice' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Agenda of $session.name' },
      ],
    },
  ],
})

/** The SHA-1 of a password, in capitals, as the breach lists write it. */
const sha1 = (password: string): string =>
  createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase()

/** A breach list in the Pwned Passwords format, holding `passwords` among others, ordered by hash. */
const breachListLines = (passwords: readonly string[]): readonly string[] =>
  [
    ...passwords.map((password, index) => `${sha1(password)}:${1200 + index}`),
    ...['azerty123', 'motdepasse', 'soleil2023', 'Bonjour!2022', 'marseille13'].map(
      (password, index) => `${sha1(password)}:${90_000 + index}`
    ),
  ].toSorted()

/** Write a breach list to a fresh directory, and return its path. */
const writeBreachList = async (
  passwords: readonly string[],
  order: 'by-hash' | 'reversed' = 'by-hash'
): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-breach-list-'))
  const path = join(dir, 'pwned-passwords-sha1-ordered-by-hash.txt')
  const lines = breachListLines(passwords)
  await writeFile(path, `${(order === 'by-hash' ? lines : lines.toReversed()).join('\r\n')}\r\n`)
  return path
}

/** Sign `person` in on `request` with her password, expecting it to succeed. */
const signInWithPassword = async (
  request: APIRequestContext,
  person: { readonly email: string; readonly password: string }
): Promise<void> => {
  const response = await request.post('/api/auth/sign-in/email', {
    data: { email: person.email, password: person.password },
  })
  expect(response.status(), `${person.email} signs in`).toBe(200)
}

/** Sign `person` up on `request`, expecting it to succeed. */
const signUpWithPassword = async (
  request: APIRequestContext,
  person: { readonly name: string; readonly email: string; readonly password: string }
): Promise<void> => {
  const response = await request.post('/api/auth/sign-up/email', { data: person })
  expect(response.status(), `${person.email} signs up`).toBe(200)
}

/** The address the session on `request` belongs to, or `null` when it holds none. */
const sessionEmail = async (request: APIRequestContext): Promise<string | null> => {
  const response = await request.get('/api/auth/get-session')
  const body = (await response.json()) as { readonly user?: { readonly email?: string } } | null
  return body?.user?.email ?? null
}

/** A browser of its own, at the server `page` reached. */
const anotherBrowser = (browser: Browser, page: Page): Promise<BrowserContext> =>
  browser.newContext({ baseURL: new URL(page.url()).origin })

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

/** Move the clock of `email`'s sessions: last used `usedMinutesAgo`, opened `openedMinutesAgo`. */
const ageSessions = async (
  executeQuery: ExecuteQueryFn,
  email: string,
  ages: { readonly usedMinutesAgo?: number; readonly openedMinutesAgo?: number }
): Promise<void> => {
  if (ages.usedMinutesAgo !== undefined) {
    await executeQuery(
      `UPDATE auth."session" SET updated_at = now() - make_interval(mins => $1)
       WHERE user_id = (SELECT id FROM auth."user" WHERE lower(email) = lower($2))`,
      [ages.usedMinutesAgo, email]
    )
  }
  if (ages.openedMinutesAgo !== undefined) {
    await executeQuery(
      `UPDATE auth."session" SET created_at = now() - make_interval(mins => $1)
       WHERE user_id = (SELECT id FROM auth."user" WHERE lower(email) = lower($2))`,
      [ages.openedMinutesAgo, email]
    )
  }
}

/** How many session rows `email`'s account holds. */
const sessionCount = async (executeQuery: ExecuteQueryFn, email: string): Promise<number> => {
  const result = await executeQuery(
    `SELECT count(*)::int AS n FROM auth."session" s JOIN auth."user" u ON u.id = s.user_id
     WHERE lower(u.email) = lower($1)`,
    [email]
  )
  return (result.rows[0] as { readonly n: number }).n
}

/** How many accounts hold `email`. */
const accountCount = async (executeQuery: ExecuteQueryFn, email: string): Promise<number> => {
  const result = await executeQuery(
    'SELECT count(*)::int AS n FROM auth."user" WHERE lower(email) = lower($1)',
    [email]
  )
  return (result.rows[0] as { readonly n: number }).n
}

/**
 * Assert the session `context` holds has ended: the agenda sends its reader
 * to sign in with the session-ended notice, the records API answers exactly
 * as it answers a visitor, and the session endpoint answers a null body.
 */
const expectSessionEnded = async (
  context: BrowserContext,
  visitor: APIRequestContext,
  label: string
): Promise<void> => {
  const reader = await context.newPage()
  await reader.goto('/agenda')
  await expect(reader, `${label}: the agenda sends to sign-in`).toHaveURL(/\/sign-in/)
  await expect(reader.getByRole('status').filter({ hasText: 'session' })).toHaveText(
    'Your session ended — sign in to continue.'
  )
  await reader.close()
  const asHolder = await context.request.get('/api/tables/appointments/records')
  const asVisitor = await visitor.get('/api/tables/appointments/records')
  expect(asHolder.status(), `${label}: the records API answers as for a visitor`).toBe(
    asVisitor.status()
  )
  expect(await sessionEmail(context.request), `${label}: no session is read`).toBeNull()
}

/** Assert the session `context` holds still works for `email`. */
const expectSessionWorks = async (
  context: BrowserContext,
  email: string,
  label: string
): Promise<void> => {
  expect(await sessionEmail(context.request), `${label}: the session is read`).toBe(email)
  const records = await context.request.get('/api/tables/appointments/records')
  expect(records.status(), `${label}: the records API answers signed in`).toBe(200)
}

/** Every OTLP body the collector received on the security-events path. */
const securityEvents = (collector: TelemetryCollector): string =>
  collector.requests
    .filter((r) => r.path === '/siem/v1/logs')
    .map((r) => r.body)
    .join('\n')

/** The audit entries of `action`, read as an administrator reads them. */
const auditEntries = async (
  admin: APIRequestContext,
  action: string
): Promise<readonly Record<string, unknown>[]> => {
  const response = await admin.get(`/api/admin/audit-log?action=${action}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly items: readonly Record<string, unknown>[] }).items
}

/** Every audit entry of an act (reads of a readback are left out) the administrator on `admin` can read. */
const allAuditEntries = async (
  admin: APIRequestContext
): Promise<readonly Record<string, unknown>[]> => {
  const response = await admin.get('/api/admin/audit-log?limit=200')
  expect(response.status()).toBe(200)
  return (
    (await response.json()) as { readonly items: readonly Record<string, unknown>[] }
  ).items.filter((entry) => !String(entry['action']).endsWith('.queried'))
}

/** Make `email`'s account an administrator. */
const makeAdmin = async (executeQuery: ExecuteQueryFn, email: string): Promise<void> => {
  await executeQuery(`UPDATE auth."user" SET role = 'admin' WHERE lower(email) = lower($1)`, [
    email,
  ])
}

/** Ask for a mailed sign-in link and follow it on `request`. */
const signInByMailedLink = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  email: string
): Promise<void> => {
  const asked = await request.post('/api/auth/sign-in/magic-link', {
    data: { email, callbackURL: '/agenda' },
  })
  expect(asked.status()).toBe(200)
  const mail = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === email && /sign in|magic|link/i.exec(e.Subject) !== null
  )
  const token = (mail.HTML || mail.Text).match(/token=([^"&\s]+)/)?.[1]
  expect(token, 'the mail carries a sign-in link').toBeDefined()
  const followed = await request.get(`/api/auth/magic-link/verify?token=${token}`)
  expect(followed.status()).toBe(200)
}

/** Open a live subscription to the appointments in `page`, recording its frames and close code. */
const openAppointmentsSocket = async (page: Page): Promise<void> => {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const sink = window as unknown as { frames: string; closeCode: number | undefined }
        sink.frames = ''
        const socket = new WebSocket(
          `${location.origin.replace(/^http/, 'ws')}/api/tables/appointments/subscribe`
        )
        socket.addEventListener('message', (event) => {
          sink.frames += `${String(event.data)}\n`
        })
        socket.addEventListener('close', (event) => {
          sink.closeCode = event.code
        })
        socket.addEventListener('open', () => resolve())
        socket.addEventListener('error', () => reject(new Error('WebSocket handshake failed')))
      })
  )
}

const socketFrames = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as { frames: string }).frames)

const socketCloseCode = (page: Page): Promise<number | undefined> =>
  page.evaluate(() => (window as unknown as { closeCode: number | undefined }).closeCode)

/** Move the clock of `email`'s sessions forward by `minutes`: opened, last used and expiry all that much earlier. */
const passTime = async (
  executeQuery: ExecuteQueryFn,
  email: string,
  minutes: number
): Promise<void> => {
  await executeQuery(
    `UPDATE auth."session"
       SET created_at = created_at - make_interval(mins => $1),
           updated_at = updated_at - make_interval(mins => $1),
           expires_at = expires_at - make_interval(mins => $1)
     WHERE user_id = (SELECT id FROM auth."user" WHERE lower(email) = lower($2))`,
    [minutes, email]
  )
}

/** Open the page's app connection, recording its close code. */
const openAppConnection = async (page: Page): Promise<void> => {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const sink = window as unknown as { appCloseCode: number | undefined }
        sink.appCloseCode = undefined
        const socket = new WebSocket(
          `${location.origin.replace(/^http/, 'ws')}/api/realtime/connection`
        )
        socket.addEventListener('close', (event) => {
          sink.appCloseCode = event.code
        })
        socket.addEventListener('open', () => resolve())
        socket.addEventListener('error', () => reject(new Error('WebSocket handshake failed')))
      })
  )
}

const appConnectionCloseCode = (page: Page): Promise<number | undefined> =>
  page.evaluate(() => (window as unknown as { appCloseCode: number | undefined }).appCloseCode)

/** A local range service that records each request and answers from `hashes`. */
const openRangeService = async (
  hashes: readonly string[],
  behaviour: 'answer' | 'fail' = 'answer'
): Promise<{
  readonly url: string
  readonly requests: () => readonly { readonly path: string; readonly padding?: string }[]
  readonly close: () => Promise<void>
}> => {
  const seen: { readonly path: string; readonly padding?: string }[] = []
  const server: Server = createServer((req: IncomingMessage, res) => {
    const padding = req.headers['add-padding']
    seen.push({ path: req.url ?? '', ...(typeof padding === 'string' ? { padding } : {}) })
    if (behaviour === 'fail') {
      res.writeHead(503, { 'content-type': 'text/plain' })
      res.end('unavailable')
      return
    }
    const prefix = (req.url ?? '').split('/').pop()?.toUpperCase() ?? ''
    const suffixes = hashes
      .filter((hash) => hash.startsWith(prefix))
      .map((hash) => `${hash.slice(5)}:3861493`)
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end([...suffixes, '0018A45C4D1DEF81644B54AB7F969B88D65:0'].join('\r\n'))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}/range/`,
    requests: () => [...seen],
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** Assert `response` is the breached-password refusal. */
const expectBreachedRefusal = async (
  response: { status: () => number; json: () => Promise<unknown> },
  road: string
): Promise<void> => {
  expect(response.status(), `${road}: refused`).toBe(400)
  const body = (await response.json()) as { readonly code?: string; readonly message?: string }
  expect(body.code, road).toBe('PASSWORD_BREACHED')
  expect(body.message, road).toBe(BREACHED_SENTENCE)
}

/** -026: a name the password routes do not know opens nothing; rememberMe false is a session the browser forgets. */
const expectUnknownNameOpensNothing = async (shared: BrowserContext): Promise<void> => {
  const signIn = (person: typeof CLAIRE, body: object = {}) =>
    shared.request.post('/api/auth/sign-in/email', {
      data: { email: person.email, password: person.password, ...body },
    })
  const signUp = (body: object) =>
    shared.request.post('/api/auth/sign-up/email', { data: { ...HUGO, ...body } })

  // WHEN: on the front desk's computer, she signs in without being remembered,
  // and Hugo signs up so, under a name the route does not know
  for (const [name, answer] of [
    ['remember', await signIn(CLAIRE, { remember: false })],
    ['remember_me', await signIn(CLAIRE, { remember_me: false })],
    ['remember', await signUp({ remember: false })],
  ] as const) {
    // THEN: 400 naming it, and nobody is signed in there
    await expectRefusedNaming(answer, name)
    expect(await (await shared.request.get('/api/auth/get-session')).text()).toMatch(/^(null)?$/)
  }

  // AND: Hugo has no account
  expect((await signIn(HUGO)).status()).toBe(401)

  // WHEN: each says it under the name the route has, with where to go next
  for (const answer of [
    await signIn(CLAIRE, { rememberMe: false, callbackURL: '/agenda' }),
    await signUp({ rememberMe: false, callbackURL: '/agenda' }),
  ]) {
    // THEN: the session's cookie ends with the browser, and the session within a day
    expect(answer.status()).toBe(200)
    const cookie = answer
      .headersArray()
      .filter(({ name }) => name.toLowerCase() === 'set-cookie')
      .find(({ value }) => /session_token=[^;]/.test(value))
    expect(cookie?.value).toBeDefined()
    expect(cookie?.value).not.toMatch(/max-age/i)
    const { session } = (await (await shared.request.get('/api/auth/get-session')).json()) as {
      readonly session: { readonly expiresAt: string }
    }
    const hoursLeft = (new Date(session.expiresAt).getTime() - Date.now()) / 3_600_000
    expect(hoursLeft).toBeLessThanOrEqual(24)
  }
}

test.describe('US-AUTH-SESSION-MANAGEMENT-SESSION-LIMITS: Session Limits and Breached Passwords', () => {
  test(
    'API-AUTH-SESSION-LIMITS-001: validation refuses a session limit that is not a whole number of minutes, hours or days, an idle timeout under 5 minutes, an absolute timeout under 15 minutes, and an absolute timeout not longer than the idle one, naming the key',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      const refusals: readonly [Limits, string][] = [
        [{ idleTimeout: '30 minutes' }, 'idleTimeout'],
        [{ absoluteTimeout: '1.5h' }, 'absoluteTimeout'],
        [{ idleTimeout: '4m' }, 'idleTimeout'],
        [{ absoluteTimeout: '10m' }, 'absoluteTimeout'],
        [{ idleTimeout: '12h', absoluteTimeout: '8h' }, 'absoluteTimeout'],
      ]
      for (const [sessions, key] of refusals) {
        // GIVEN: the practice writing a session limit it cannot mean
        // WHEN: the config is validated
        const refused = await validateConfig(practiceApp({ sessions }))

        // THEN: it is refused, naming the key
        expect(refused.exitCode, JSON.stringify(sessions)).toBe(1)
        expect(refused.stderr).toContain(key)
      }

      // CONTROL: the limits the practice settles on validate without a word
      const accepted = await validateConfig(
        practiceApp({ sessions: { idleTimeout: '30m', absoluteTimeout: '12h', single: true } })
      )
      expect(accepted.exitCode).toBe(0)
      expect(accepted.stderr).toBe('')
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-002: a session nobody has used for longer than the idle timeout has ended on the page, the records API and the session endpoint, and is deleted, while a session used within the timeout keeps working',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the practice ends a session nobody has used for 30 minutes;
      // Claire and Hugo are signed in, each in a browser of their own
      await startServerWithSchema(practiceApp({ sessions: { idleTimeout: '30m' } }))
      await page.goto('/sign-in')
      const claire = await anotherBrowser(browser, page)
      const hugo = await anotherBrowser(browser, page)
      await signUpWithPassword(claire.request, CLAIRE)
      await signUpWithPassword(hugo.request, HUGO)

      // WHEN: Claire left her browser 31 minutes ago, Hugo used his 29 minutes ago
      await ageSessions(executeQuery, CLAIRE.email, { usedMinutesAgo: 31 })
      await ageSessions(executeQuery, HUGO.email, { usedMinutesAgo: 29 })

      // THEN: Claire's session has ended everywhere, and it is gone
      await expectSessionEnded(claire, request, 'Claire, idle for 31 minutes')
      expect(await sessionCount(executeQuery, CLAIRE.email)).toBe(0)

      // AND: Hugo's still works
      await expectSessionWorks(hugo, HUGO.email, 'Hugo, idle for 29 minutes')

      // AND: Claire signs in again at once
      await signInWithPassword(claire.request, CLAIRE)
      await expectSessionWorks(claire, CLAIRE.email, 'Claire, signed in again')
      await claire.close()
      await hugo.close()
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-003: a session opened longer ago than the absolute timeout has ended however recently it was used, while a session opened within it keeps working',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the practice ends every session 12 hours after it was opened
      await startServerWithSchema(practiceApp({ sessions: { absoluteTimeout: '12h' } }))
      await page.goto('/sign-in')
      const claire = await anotherBrowser(browser, page)
      const hugo = await anotherBrowser(browser, page)
      await signUpWithPassword(claire.request, CLAIRE)
      await signUpWithPassword(hugo.request, HUGO)

      // WHEN: Claire signed in 12 hours and a minute ago and used it a minute
      // ago; Hugo signed in 11 hours ago
      await ageSessions(executeQuery, CLAIRE.email, {
        openedMinutesAgo: 12 * 60 + 1,
        usedMinutesAgo: 1,
      })
      await ageSessions(executeQuery, HUGO.email, { openedMinutesAgo: 11 * 60, usedMinutesAgo: 1 })

      // THEN: Claire's session has ended, however recently she used it
      await expectSessionEnded(claire, request, 'Claire, opened 12h01 ago')

      // AND: Hugo's still works
      await expectSessionWorks(hugo, HUGO.email, 'Hugo, opened 11h ago')
      await claire.close()
      await hugo.close()
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-004: with one session per account, a sign-in in a second browser ends the first browser session, by a password or a mailed sign-in link, and the account own session list then holds one session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the practice keeps one session per account, and offers a
      // password and a mailed sign-in link; Claire signed up at the desk
      await startServerWithSchema(practiceApp({ sessions: { single: true }, magicLink: true }))
      await page.goto('/sign-in')
      const claire = mailpit.email('claire')
      const desk = await anotherBrowser(browser, page)
      await signUpWithPassword(desk.request, { ...CLAIRE, email: claire })

      // WHEN: Claire signs in again with her password on her laptop
      const laptop = await anotherBrowser(browser, page)
      await signInWithPassword(laptop.request, { email: claire, password: CLAIRE.password })

      // THEN: the desk's session has ended, the laptop's works
      await expectSessionEnded(desk, request, 'password sign-in elsewhere')
      await expectSessionWorks(laptop, claire, 'the laptop')

      // WHEN: she signs in with a mailed link on her phone
      const phone = await anotherBrowser(browser, page)
      await signInByMailedLink(phone.request, mailpit, claire)

      // THEN: the laptop's session has ended, the phone's works, and her own list holds one session
      await expectSessionEnded(laptop, request, 'mailed link elsewhere')
      await expectSessionWorks(phone, claire, 'the phone')
      const listed = await phone.request.get('/api/auth/list-sessions')
      expect(listed.status()).toBe(200)
      expect((await listed.json()) as readonly unknown[]).toHaveLength(1)
      expect(await sessionCount(executeQuery, claire)).toBe(1)
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-005: with one session per account and two-step verification, the password alone ends nothing: the first browser session keeps working until the second browser confirms its code, and then ends',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema }) => {
      // GIVEN: Claire, on the desk computer, protects her account with an authenticator app
      await startServerWithSchema(practiceApp({ sessions: { single: true }, twoFactor: true }))
      await page.goto('/sign-in')
      const desk = await anotherBrowser(browser, page)
      await signUpWithPassword(desk.request, CLAIRE)
      const enabled = await desk.request.post('/api/auth/two-factor/enable', {
        data: { password: CLAIRE.password },
      })
      expect(enabled.status()).toBe(200)
      const secret = ((await enabled.json()) as { readonly totpURI: string }).totpURI.match(
        /secret=([A-Z2-7]+)/
      )?.[1]
      expect(secret).toBeDefined()
      expect(
        (
          await desk.request.post('/api/auth/two-factor/verify-totp', {
            data: { code: generateSync({ secret: secret! }) },
          })
        ).status()
      ).toBe(200)

      // WHEN: someone types her password on the laptop, without her code
      const laptop = await anotherBrowser(browser, page)
      const firstStep = await laptop.request.post('/api/auth/sign-in/email', {
        data: { email: CLAIRE.email, password: CLAIRE.password },
      })
      expect(firstStep.status()).toBe(200)
      expect(await firstStep.json()).toMatchObject({ twoFactorRedirect: true })

      // THEN: the desk's session still works
      await expectSessionWorks(desk, CLAIRE.email, 'after the password alone')

      // WHEN: the laptop confirms the code
      const secondStep = await laptop.request.post('/api/auth/two-factor/verify-totp', {
        data: { code: generateSync({ secret: secret! }) },
      })
      expect(secondStep.status()).toBe(200)

      // THEN: the desk's session has ended, the laptop's works
      await expectSessionEnded(desk, request, 'after the code')
      await expectSessionWorks(laptop, CLAIRE.email, 'the laptop after its code')
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-006: with one session per account, an administrator acting as a person neither ends that person session nor has her session ended when the person signs in again',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: Hugo signed in at reception, and Claire, the practice's administrator
      await startServerWithSchema(practiceApp({ sessions: { single: true } }))
      await page.goto('/sign-in')
      const reception = await anotherBrowser(browser, page)
      await signUpWithPassword(reception.request, HUGO)
      const office = await anotherBrowser(browser, page)
      await signUpWithPassword(office.request, CLAIRE)
      await makeAdmin(executeQuery, CLAIRE.email)
      const hugoId = (
        (
          await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [
            HUGO.email,
          ])
        ).rows[0] as { readonly id: string }
      ).id

      // WHEN: Claire acts as Hugo to see what he sees
      const impersonated = await office.request.post('/api/auth/admin/impersonate-user', {
        data: { userId: hugoId },
      })
      expect(impersonated.status()).toBe(200)

      // THEN: Hugo's own session at reception still works
      await expectSessionWorks(reception, HUGO.email, 'Hugo while Claire acts as him')
      await expectSessionWorks(office, HUGO.email, 'Claire acting as Hugo')

      // WHEN: Hugo signs in again on the lab computer
      const lab = await anotherBrowser(browser, page)
      await signInWithPassword(lab.request, HUGO)

      // THEN: Claire still acts as Hugo, while his reception session has ended
      await expectSessionWorks(office, HUGO.email, 'Claire acting as Hugo after his sign-in')
      expect(await sessionEmail(reception.request)).toBeNull()
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-007: an open live connection is closed when its session ends, by a newer sign-in or by the idle timeout, and receives no change made after that',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the practice ends idle sessions after 30 minutes and keeps one
      // per account; Claire watches the appointments live, Hugo books them
      await startServerWithSchema(practiceApp({ sessions: { idleTimeout: '30m', single: true } }))
      await page.goto('/sign-in')
      await signUpWithPassword(page.request, CLAIRE)
      await page.goto('/agenda')
      await openAppointmentsSocket(page)
      const reception = await anotherBrowser(browser, page)
      await signUpWithPassword(reception.request, HUGO)
      const book = async (patient: string) =>
        expect(
          (
            await reception.request.post('/api/tables/appointments/records', {
              data: { fields: { patient } },
            })
          ).status()
        ).toBe(201)

      // CONTROL: a booking reaches Claire's connection
      await book('Mme Fabre, détartrage')
      await expect.poll(() => socketFrames(page)).toContain('Mme Fabre')

      // WHEN: Claire signs in on her phone, and Hugo books again
      const phone = await anotherBrowser(browser, page)
      await signInWithPassword(phone.request, CLAIRE)
      await book('M. Girard, contrôle')

      // THEN: the desk's connection is closed and never carries the second booking
      await expect.poll(() => socketCloseCode(page)).toBeDefined()
      expect(await socketFrames(page)).not.toContain('M. Girard')

      // WHEN: Hugo's own connection sits idle past the timeout, and a booking follows
      const receptionPage = await reception.newPage()
      await receptionPage.goto('/agenda')
      await openAppointmentsSocket(receptionPage)
      await ageSessions(executeQuery, HUGO.email, { usedMinutesAgo: 31 })
      await expectSessionWorks(phone, CLAIRE.email, 'Claire on her phone')
      await phone.request.post('/api/tables/appointments/records', {
        data: { fields: { patient: 'Mlle Roux, urgence' } },
      })

      // THEN: his connection is closed too, and never carries it
      await expect.poll(() => socketCloseCode(receptionPage)).toBeDefined()
      expect(await socketFrames(receptionPage)).not.toContain('Mlle Roux')
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-008: turning the limits on judges sessions opened before them from the next request, ending an account older session and a session idle for two hours, and the person signs in again at once',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the practice as it ran before the limits, Claire signed in on
      // the desk and then on the laptop, and Hugo at reception two hours ago
      await startServerWithSchema(practiceApp())
      await page.goto('/sign-in')
      const desk = await anotherBrowser(browser, page)
      await signUpWithPassword(desk.request, CLAIRE)
      const laptop = await anotherBrowser(browser, page)
      await signInWithPassword(laptop.request, CLAIRE)
      await executeQuery(
        `UPDATE auth."session" SET created_at = now() - interval '3 hours'
         WHERE token = (SELECT token FROM auth."session" s JOIN auth."user" u ON u.id = s.user_id
                        WHERE lower(u.email) = lower($1) ORDER BY s.created_at LIMIT 1)`,
        [CLAIRE.email]
      )
      const reception = await anotherBrowser(browser, page)
      await signUpWithPassword(reception.request, HUGO)
      await ageSessions(executeQuery, HUGO.email, { usedMinutesAgo: 120 })
      expect(await sessionCount(executeQuery, CLAIRE.email)).toBe(2)

      // WHEN: the operator turns the limits on, over the same database
      await startServerWithSchema(practiceApp({ sessions: { idleTimeout: '30m', single: true } }), {
        freshDatabase: false,
      })

      const deskNow = await rehome(browser, page, desk)
      const laptopNow = await rehome(browser, page, laptop)
      const receptionNow = await rehome(browser, page, reception)
      const visitor = await anotherBrowser(browser, page)

      // THEN: Claire's older session has ended and her most recent works
      await expectSessionEnded(deskNow, visitor.request, 'the older session')
      await expectSessionWorks(laptopNow, CLAIRE.email, 'the most recent session')

      // AND: Hugo's session, idle for two hours, has ended, and he signs in again
      await expectSessionEnded(receptionNow, visitor.request, 'idle for two hours')
      await signInWithPassword(receptionNow.request, HUGO)
      await expectSessionWorks(receptionNow, HUGO.email, 'Hugo signed in again')
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-009: an API key keeps working after the session it was created in has ended by the idle timeout or by a newer sign-in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: Claire creates a key for the practice's reminder tool, in a session
      await startServerWithSchema(practiceApp({ sessions: { idleTimeout: '30m', single: true } }))
      await page.goto('/sign-in')
      const desk = await anotherBrowser(browser, page)
      await signUpWithPassword(desk.request, CLAIRE)
      const minted = await desk.request.post('/api/auth/api-key/create', {
        data: { name: 'Rappels SMS' },
      })
      expect(minted.status()).toBe(200)
      const asKey = { 'x-api-key': ((await minted.json()) as { readonly key: string }).key }

      // WHEN: that session sits idle past the timeout
      await ageSessions(executeQuery, CLAIRE.email, { usedMinutesAgo: 31 })
      await expectSessionEnded(desk, request, 'the idle session')

      // THEN: the key still reads the appointments
      expect(
        (await request.get('/api/tables/appointments/records', { headers: asKey })).status()
      ).toBe(200)

      // WHEN: she signs in elsewhere, ending any other session
      const laptop = await anotherBrowser(browser, page)
      await signInWithPassword(laptop.request, CLAIRE)
      const phone = await anotherBrowser(browser, page)
      await signInWithPassword(phone.request, CLAIRE)

      // THEN: the key still reads them
      expect(
        (await request.get('/api/tables/appointments/records', { headers: asKey })).status()
      ).toBe(200)
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-010: a sign-in that ends the account other session is audited as the account own act with the number it ended and then reaches the security event stream, a session that later times out records nothing, and no entry or event holds the password',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      const collector = await createTelemetryCollector()
      try {
        // GIVEN: the practice keeps one session per account, ends idle ones
        // after 30 minutes, and streams its security events to the operator;
        // Claire, its administrator, reads the audit log from her office, and
        // Hugo is signed in at the desk, each in a browser of their own
        await startServerWithSchema(
          practiceApp({ sessions: { idleTimeout: '30m', single: true } }),
          {
            mode: 'spawn',
            env: { SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs` },
          }
        )
        await page.goto('/sign-in')
        const office = await anotherBrowser(browser, page)
        await signUpWithPassword(office.request, CLAIRE)
        await makeAdmin(executeQuery, CLAIRE.email)
        const desk = await anotherBrowser(browser, page)
        await signUpWithPassword(desk.request, HUGO)
        const hugoId = (
          (
            await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [
              HUGO.email,
            ])
          ).rows[0] as { readonly id: string }
        ).id
        expect(await auditEntries(office.request, 'user.sessions.replaced')).toHaveLength(0)

        // WHEN: Hugo signs in on the laptop, which ends the desk's session
        const laptop = await anotherBrowser(browser, page)
        await signInWithPassword(laptop.request, HUGO)

        // THEN: the audit log records Hugo's own act, on his account, and that it ended one session
        const replaced = await auditEntries(office.request, 'user.sessions.replaced')
        expect(replaced).toHaveLength(1)
        expect(replaced[0]).toMatchObject({
          action: 'user.sessions.replaced',
          actor: { id: hugoId },
          resource: { type: 'user', id: hugoId },
          metadata: { ended: 1 },
        })

        // AND: the security event stream then carries the replacement
        await expect
          .poll(() => securityEvents(collector), { timeout: 15_000 })
          .toContain('auth.session.replaced')

        // WHEN: the laptop's session sits idle past the timeout, and is used again
        await ageSessions(executeQuery, HUGO.email, { usedMinutesAgo: 31 })
        expect(await sessionEmail(laptop.request)).toBeNull()

        // THEN: its end records nothing more
        expect(await auditEntries(office.request, 'user.sessions.replaced')).toHaveLength(1)

        // AND: no entry or event holds Hugo's password
        const everything = `${JSON.stringify(replaced)}\n${securityEvents(collector)}`
        expect(everything).not.toContain(HUGO.password)
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-017: a sign-up refused for a breached password reaches the security event stream as a failure, records no audit entry, and neither holds the password, its SHA-1, the first five characters of that SHA-1 or the address typed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      const collector = await createTelemetryCollector()
      const breachList = await writeBreachList([BREACHED_PASSWORD])
      try {
        // GIVEN: the practice checks new passwords against the operator's
        // breach list and streams its security events; Claire, its
        // administrator, reads the audit log from her office
        await startServerWithSchema(practiceApp({ rejectBreached: true }), {
          mode: 'spawn',
          env: {
            SOVRIUM_BREACHED_PASSWORDS_FILE: breachList,
            SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs`,
          },
        })
        await page.goto('/sign-in')
        const office = await anotherBrowser(browser, page)
        await signUpWithPassword(office.request, CLAIRE)
        await makeAdmin(executeQuery, CLAIRE.email)
        const auditBefore = await allAuditEntries(office.request)

        // WHEN: a visitor, in a browser of her own holding no cookie, tries to
        // join with a breached password
        const visitor = await anotherBrowser(browser, page)
        const ines = `ines@${PRACTICE_DOMAIN}`
        const refused = await visitor.request.post('/api/auth/sign-up/email', {
          data: { name: 'Inès Vidal', email: ines, password: BREACHED_PASSWORD },
        })

        // THEN: the sign-up is refused for the breach
        await expectBreachedRefusal(refused, 'the visitor sign-up')

        // AND: the stream carries the refusal as a failure
        await expect
          .poll(() => securityEvents(collector), { timeout: 15_000 })
          .toContain('auth.password.breached')
        expect(securityEvents(collector)).toContain('failure')

        // AND: the audit log gained no entry
        const auditAfter = await allAuditEntries(office.request)
        expect(auditAfter).toHaveLength(auditBefore.length)

        // AND: neither the stream nor the audit log holds the password, its hash, its prefix or the address
        const everything = `${JSON.stringify(auditAfter)}\n${securityEvents(collector)}`
        for (const secret of [
          BREACHED_PASSWORD,
          sha1(BREACHED_PASSWORD),
          sha1(BREACHED_PASSWORD).toLowerCase(),
          sha1(BREACHED_PASSWORD).slice(0, 5),
          ines,
        ]) {
          expect(everything, `"${secret}" must not be recorded`).not.toContain(secret)
        }
      } finally {
        await collector.close()
        await rm(join(breachList, '..'), { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-011: a sign-up with a breached password is refused with PASSWORD_BREACHED and the engine sentence, the same whether or not the address has an account, leaving no account and sending no email, the sign-up page shows the sentence, and a password not on the list signs up',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, executeQuery, mailpit }) => {
      const breachList = await writeBreachList([BREACHED_PASSWORD])
      try {
        // GIVEN: the practice checks new passwords against the operator's breach list
        await startServerWithSchema(practiceApp({ rejectBreached: true }), {
          env: { SOVRIUM_BREACHED_PASSWORDS_FILE: breachList },
        })
        const ines = mailpit.email('ines')
        await signUpWithPassword(request, { ...CLAIRE, email: mailpit.email('claire') })

        // WHEN: Inès joins with a breached password, and someone tries Claire's
        // address with the same password
        const free = await request.post('/api/auth/sign-up/email', {
          data: { name: 'Inès Vidal', email: ines, password: BREACHED_PASSWORD },
        })
        const taken = await request.post('/api/auth/sign-up/email', {
          data: { name: 'Someone', email: mailpit.email('claire'), password: BREACHED_PASSWORD },
        })

        // THEN: both are refused alike, saying why
        await expectBreachedRefusal(free, 'a free address')
        await expectBreachedRefusal(taken, 'a taken address')
        expect(await free.text()).toBe(await taken.text())

        // AND: no account was made and no mail was sent to Inès
        expect(await accountCount(executeQuery, ines)).toBe(0)
        expect(await mailpit.searchMessages(`to:${ines}`)).toHaveLength(0)

        // WHEN: Inès tries the sign-up page with it
        await page.goto('/sign-up')
        await page.locator('#sign-up-form input[type="email"]').fill(ines)
        await page.locator('#sign-up-form input[type="password"]').fill(BREACHED_PASSWORD)
        await page.locator('#sign-up-form button[type="submit"]').click()

        // THEN: the page says the same sentence
        await expect(page.getByRole('alert')).toContainText(BREACHED_SENTENCE)

        // WHEN: she chooses a password no breach holds
        // THEN: she joins
        await signUpWithPassword(request, {
          name: 'Inès Vidal',
          email: ines,
          password: FRESH_PASSWORD,
        })
        expect(await accountCount(executeQuery, ines)).toBe(1)
      } finally {
        await rm(join(breachList, '..'), { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-012: every other road that sets a password refuses a breached one, a password change, a reset, an accepted invitation, an administrator account creation and password reset and the account-creating automation action, while a password set before the check keeps signing in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery, mailpit }) => {
      const breachList = await writeBreachList([BREACHED_PASSWORD])
      try {
        // GIVEN: the practice before the check, where Hugo chose a breached password
        await startServerWithSchema(practiceApp())
        await signUpWithPassword(request, { ...HUGO, password: BREACHED_PASSWORD })

        // WHEN: the check is turned on, with an automation that opens accounts
        const base = practiceApp({ rejectBreached: true })
        await startServerWithSchema(
          {
            ...base,
            automations: [
              {
                name: 'open-locum-account',
                trigger: { type: 'webhook' as const, method: 'POST' as const },
                actions: [
                  {
                    name: 'createLocum',
                    type: 'auth' as const,
                    operator: 'createUser' as const,
                    props: {
                      email: `remplacant@${PRACTICE_DOMAIN}`,
                      name: 'Dr Remplaçant',
                      password: BREACHED_PASSWORD,
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: false, env: { SOVRIUM_BREACHED_PASSWORDS_FILE: breachList } }
        )

        // THEN: Hugo still signs in with the password he set before
        await page.goto('/sign-in')
        const reception = await anotherBrowser(browser, page)
        await signInWithPassword(reception.request, { ...HUGO, password: BREACHED_PASSWORD })

        // WHEN: he changes his password to a breached one
        // THEN: it is refused
        await expectBreachedRefusal(
          await reception.request.post('/api/auth/change-password', {
            data: { currentPassword: BREACHED_PASSWORD, newPassword: 'Printemps2024!' },
          }),
          'a password change'
        )

        // WHEN: Claire resets hers to a breached one
        // THEN: it is refused, and the link is still good
        const claire = mailpit.email('claire')
        await signUpWithPassword(request, { ...CLAIRE, email: claire })
        await request.post('/api/auth/request-password-reset', {
          data: { email: claire, redirectTo: '/sign-in' },
        })
        const resetMail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === claire && /reset/i.exec(e.Subject) !== null
        )
        const resetToken = (resetMail.HTML || resetMail.Text).match(
          /reset-password\/([^"?\s]+)/
        )?.[1]
        expect(resetToken).toBeDefined()
        await expectBreachedRefusal(
          await request.post('/api/auth/reset-password', {
            data: { token: resetToken, newPassword: BREACHED_PASSWORD },
          }),
          'a password reset'
        )
        expect(
          (
            await request.post('/api/auth/reset-password', {
              data: { token: resetToken, newPassword: OTHER_FRESH_PASSWORD },
            })
          ).status()
        ).toBe(200)

        // AND: an administrator's account creation and password reset are refused
        await makeAdmin(executeQuery, claire)
        const office = await anotherBrowser(browser, page)
        await signInWithPassword(office.request, { email: claire, password: OTHER_FRESH_PASSWORD })
        await expectBreachedRefusal(
          await office.request.post('/api/auth/admin/create-user', {
            data: {
              email: `stagiaire@${PRACTICE_DOMAIN}`,
              name: 'Stagiaire',
              password: BREACHED_PASSWORD,
              role: 'member',
            },
          }),
          'an administrator account creation'
        )
        const hugoId = (
          (
            await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [
              HUGO.email,
            ])
          ).rows[0] as { readonly id: string }
        ).id
        await expectBreachedRefusal(
          await office.request.post('/api/auth/admin/set-user-password', {
            data: { userId: hugoId, newPassword: BREACHED_PASSWORD },
          }),
          'an administrator password reset'
        )

        // AND: an invitation cannot be accepted with a breached password
        const invitee = mailpit.email('assistante')
        expect(
          (
            await office.request.post('/api/auth/admin/invite-user', {
              data: { email: invitee, name: 'Assistante', role: 'member' },
            })
          ).status()
        ).toBe(200)
        const inviteMail = await mailpit.waitForEmail((e) => e.To[0]?.Address === invitee)
        const inviteToken = inviteMail.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
        expect(inviteToken).toBeDefined()
        await expectBreachedRefusal(
          await request.post('/api/auth/admin/accept-invitation', {
            data: { token: inviteToken, password: BREACHED_PASSWORD, name: 'Assistante' },
          }),
          'an accepted invitation'
        )
        expect(await accountCount(executeQuery, invitee)).toBeLessThanOrEqual(1)
        expect(
          (
            await executeQuery(
              `SELECT count(*)::int AS n FROM auth.account a JOIN auth."user" u ON u.id = a.user_id
               WHERE lower(u.email) = lower($1) AND a.password IS NOT NULL`,
              [invitee]
            )
          ).rows[0]
        ).toMatchObject({ n: 0 })

        // AND: the automation that opens an account with a breached password fails, opening none
        await request.post('/api/automations/open-locum-account/webhook', { data: {} })
        await expect
          .poll(async () => accountCount(executeQuery, `remplacant@${PRACTICE_DOMAIN}`))
          .toBe(0)
      } finally {
        await rm(join(breachList, '..'), { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-013: with a range service only the first five characters of the password SHA-1 are sent with padding asked for, a listed password is refused, and a service that fails refuses the password with PASSWORD_CHECK_UNAVAILABLE',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const service = await openRangeService([sha1(BREACHED_PASSWORD)])
      const down = await openRangeService([], 'fail')
      try {
        // GIVEN: the practice checks new passwords through the operator's range service
        await startServerWithSchema(practiceApp({ rejectBreached: true }), {
          mode: 'spawn',
          env: { SOVRIUM_BREACHED_PASSWORDS_RANGE_URL: service.url },
        })

        // WHEN: Inès joins with a breached password
        const refused = await request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Inès Vidal',
            email: `ines@${PRACTICE_DOMAIN}`,
            password: BREACHED_PASSWORD,
          },
        })

        // THEN: it is refused, and the service saw only the first five characters, asked for padding
        await expectBreachedRefusal(refused, 'a range service listing it')
        const asked = service.requests()
        expect(asked).toHaveLength(1)
        expect(asked[0]?.path.toUpperCase()).toBe(`/RANGE/${sha1(BREACHED_PASSWORD).slice(0, 5)}`)
        expect(asked[0]?.padding).toBe('true')

        // CONTROL: a password the service does not list signs up
        await signUpWithPassword(request, {
          name: 'Inès Vidal',
          email: `ines@${PRACTICE_DOMAIN}`,
          password: FRESH_PASSWORD,
        })

        // WHEN: the service fails
        await startServerWithSchema(practiceApp({ rejectBreached: true }), {
          mode: 'spawn',
          env: { SOVRIUM_BREACHED_PASSWORDS_RANGE_URL: down.url },
        })
        const unchecked = await request.post('/api/auth/sign-up/email', {
          data: { name: 'Hugo Lemaire', email: HUGO.email, password: FRESH_PASSWORD },
        })

        // THEN: the password is refused, saying it could not be checked, and no account is made
        expect(unchecked.status()).toBe(400)
        expect(await unchecked.json()).toMatchObject({
          code: 'PASSWORD_CHECK_UNAVAILABLE',
          message: UNAVAILABLE_SENTENCE,
        })
        expect(await accountCount(executeQuery, HUGO.email)).toBe(0)
      } finally {
        await service.close()
        await down.close()
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-014: the server refuses to start with the breach check on and no list named, with a list file missing or not ordered by hash, and with a range service that is neither https nor on this machine, naming the variable',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      const ordered = await writeBreachList([BREACHED_PASSWORD])
      const reversed = await writeBreachList([BREACHED_PASSWORD], 'reversed')
      try {
        // GIVEN: the practice turning the breach check on
        const app = practiceApp({ rejectBreached: true })

        // WHEN: the server starts with no list named
        // THEN: it refuses, naming both variables
        const none = await bootRefusal(startServerWithSchema(app, { mode: 'spawn' }))
        expect(none, 'the check without a list should refuse to start').toBeDefined()
        expect(none).toContain('SOVRIUM_BREACHED_PASSWORDS_FILE')
        expect(none).toContain('SOVRIUM_BREACHED_PASSWORDS_RANGE_URL')

        // WHEN: the file is missing, or not ordered by hash
        // THEN: it refuses, naming the file variable
        for (const file of [join(tmpdir(), 'no-such-breach-list.txt'), reversed]) {
          const refusal = await bootRefusal(
            startServerWithSchema(app, {
              mode: 'spawn',
              env: { SOVRIUM_BREACHED_PASSWORDS_FILE: file },
            })
          )
          expect(refusal, `${file} should refuse to start`).toBeDefined()
          expect(refusal).toContain('SOVRIUM_BREACHED_PASSWORDS_FILE')
        }

        // WHEN: the range service is plain http on another machine
        // THEN: it refuses, naming the range variable
        const remote = await bootRefusal(
          startServerWithSchema(app, {
            mode: 'spawn',
            env: { SOVRIUM_BREACHED_PASSWORDS_RANGE_URL: 'http://pwned.example.net/range/' },
          })
        )
        expect(remote).toBeDefined()
        expect(remote).toContain('SOVRIUM_BREACHED_PASSWORDS_RANGE_URL')

        // CONTROL: an ordered file starts
        expect(
          await bootRefusal(
            startServerWithSchema(app, {
              mode: 'spawn',
              env: { SOVRIUM_BREACHED_PASSWORDS_FILE: ordered },
            })
          )
        ).toBeUndefined()
      } finally {
        await rm(join(ordered, '..'), { recursive: true, force: true })
        await rm(join(reversed, '..'), { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-015: a first administrator whose password is on the breach list is created and can sign in, and every start prints a warning naming AUTH_ADMIN_PASSWORD and never its value',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, serverOutput }) => {
      const breachList = await writeBreachList([BREACHED_PASSWORD])
      try {
        // GIVEN: an operator who gives the first administrator a breached password
        const env = {
          SOVRIUM_BREACHED_PASSWORDS_FILE: breachList,
          AUTH_ADMIN_EMAIL: CLAIRE.email,
          AUTH_ADMIN_PASSWORD: BREACHED_PASSWORD,
          AUTH_ADMIN_NAME: CLAIRE.name,
        }

        // WHEN: the server starts
        await startServerWithSchema(practiceApp({ rejectBreached: true }), { mode: 'spawn', env })

        // THEN: the administrator exists and signs in
        await signInWithPassword(request, { email: CLAIRE.email, password: BREACHED_PASSWORD })

        // AND: the start warns, naming the variable and never the password
        const boot = serverOutput()
        expect(boot).toContain('AUTH_ADMIN_PASSWORD')
        expect(boot).toMatch(/breach/i)
        expect(boot).not.toContain(BREACHED_PASSWORD)
      } finally {
        await rm(join(breachList, '..'), { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-016: sovrium seed refuses accounts whose seed password is on the breach list, exiting 1 naming SOVRIUM_SEED_PASSWORD and never its value, and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: the practice as a project, with its staff to seed, and a breach list
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-breach-seed-'))
      const breachList = await writeBreachList([BREACHED_PASSWORD])
      const configPath = join(dir, 'app.yaml')
      await writeFile(
        configPath,
        [
          'name: cabinet-dumas',
          'auth:',
          '  strategies:',
          '    - type: emailAndPassword',
          '      rejectBreachedPasswords: true',
          'tables:',
          '  - id: 1',
          '    name: appointments',
          '    fields:',
          '      - { id: 1, name: patient, type: single-line-text }',
          '',
        ].join('\n')
      )
      await mkdir(join(dir, 'seed'), { recursive: true })
      await writeFile(
        join(dir, 'seed', 'users.yaml'),
        [
          'users:',
          `  - { email: ${CLAIRE.email}, name: Claire Dumas, role: admin }`,
          `  - { email: ${HUGO.email}, name: Hugo Lemaire, role: member }`,
          '',
        ].join('\n')
      )
      const dataDir = join(dir, '.sovrium')
      await mkdir(dataDir, { recursive: true })
      const dbPath = join(dataDir, 'database.db')
      const env = {
        DATABASE_URL: `file:${dbPath}`,
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_BREACHED_PASSWORDS_FILE: breachList,
      }
      try {
        // WHEN: the operator seeds with a breached seed password
        const refused = await captureCliCommand('seed', [configPath], {
          env: { ...env, SOVRIUM_SEED_PASSWORD: BREACHED_PASSWORD },
          timeout: 60_000,
        })

        // THEN: it exits 1, naming the variable and never the password
        expect(refused.exitCode).toBe(1)
        const output = `${refused.stdout}\n${refused.stderr}`
        expect(output).toContain('SOVRIUM_SEED_PASSWORD')
        expect(output).not.toContain(BREACHED_PASSWORD)

        // AND: no account was made
        const sqlite = new SqliteTestManager(dbPath)
        const users = await sqlite
          .executeQuery('SELECT count(*) AS n FROM auth_user')
          .catch(() => ({ rows: [{ n: 0 }] }))
        expect(Number((users.rows[0] as { readonly n: number }).n)).toBe(0)

        // CONTROL: a seed password no breach holds seeds both accounts
        const seeded = await captureCliCommand('seed', [configPath], {
          env: { ...env, SOVRIUM_SEED_PASSWORD: FRESH_PASSWORD },
          timeout: 60_000,
        })
        expect(seeded.exitCode).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
        await rm(join(breachList, '..'), { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-018: with an emailed code configured, a password reset by emailed code refuses a breached password the same way, and the code still resets the password to one not on the list',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, mailpit }) => {
      const breachList = await writeBreachList([BREACHED_PASSWORD])
      try {
        // GIVEN: the practice checks new passwords, and mails a one-time code
        // to reset a forgotten one; Claire has an account
        const base = practiceApp({ rejectBreached: true })
        await startServerWithSchema(
          {
            ...base,
            auth: {
              ...base.auth,
              emailTemplates: {
                emailOtp: { subject: 'Your practice code', text: 'Your code is $otp' },
              },
            },
          },
          { env: { SOVRIUM_BREACHED_PASSWORDS_FILE: breachList } }
        )
        const claire = mailpit.email('claire-otp')
        await signUpWithPassword(request, { ...CLAIRE, email: claire })
        const sent = await request.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: claire, type: 'forget-password' },
        })
        expect(sent.status()).toBe(200)
        const mail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === claire && e.Subject === 'Your practice code'
        )
        const code = (mail.Text || mail.HTML).match(/\b(\d{6})\b/)?.[1]
        expect(code, 'the mail carries a six-digit code').toBeDefined()

        // WHEN: she resets her password by the code, to a breached one
        const refused = await request.post('/api/auth/email-otp/reset-password', {
          data: { email: claire, otp: code, password: BREACHED_PASSWORD },
        })

        // THEN: it is refused like every other road that sets a password
        await expectBreachedRefusal(refused, 'a reset by emailed code')

        // AND: the same code resets it to a password not on the list, which then signs in
        const reset = await request.post('/api/auth/email-otp/reset-password', {
          data: { email: claire, otp: code, password: OTHER_FRESH_PASSWORD },
        })
        expect(reset.status()).toBe(200)
        await signInWithPassword(request, { email: claire, password: OTHER_FRESH_PASSWORD })
      } finally {
        await rm(join(breachList, '..'), { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-019: under an idle timeout, a session opened with do-not-remember-me, by an accepted invitation or a sign-in asking for it, records its use like any other, keeps working past the timeout counted from its sign-in while used, and ends once left unused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the practice ends a session nobody has used for 30 minutes;
      // Claire, its administrator, invites Léa, the new assistant
      await startServerWithSchema(practiceApp({ sessions: { idleTimeout: '30m' } }))
      await page.goto('/sign-in')
      const office = await anotherBrowser(browser, page)
      await signUpWithPassword(office.request, CLAIRE)
      await makeAdmin(executeQuery, CLAIRE.email)
      await signInWithPassword(office.request, CLAIRE)
      const lea = mailpit.email('lea-invited')
      expect(
        (
          await office.request.post('/api/auth/admin/invite-user', {
            data: { email: lea, name: LEA.name, role: 'member' },
          })
        ).status()
      ).toBe(200)
      const invitation = await mailpit.waitForEmail((e) => e.To[0]?.Address === lea)
      const token = invitation.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
      expect(token).toBeDefined()

      // AND: Léa accepts it at the front desk, which signs her in without
      // remembering her; Inès signs in at the lab asking not to be
      // remembered; Hugo signs in at reception the usual way
      const frontDesk = await anotherBrowser(browser, page)
      expect(
        (
          await frontDesk.request.post('/api/auth/admin/accept-invitation', {
            data: { token, password: LEA.password, name: LEA.name },
          })
        ).status()
      ).toBe(200)
      const lab = await anotherBrowser(browser, page)
      await signUpWithPassword(request, INES)
      expect(
        (
          await lab.request.post('/api/auth/sign-in/email', {
            data: { email: INES.email, password: INES.password, rememberMe: false },
          })
        ).status()
      ).toBe(200)
      const reception = await anotherBrowser(browser, page)
      await signUpWithPassword(reception.request, HUGO)
      const people = [
        { context: reception, email: HUGO.email, label: 'Hugo, remembered (control)' },
        { context: frontDesk, email: lea, label: 'Léa, signed in by her invitation' },
        { context: lab, email: INES.email, label: 'Inès, not remembered' },
      ]

      // WHEN: 20 minutes pass, and each of them uses the agenda
      for (const person of people) await passTime(executeQuery, person.email, 20)
      for (const person of people)
        await expectSessionWorks(person.context, person.email, `${person.label}, at 20 minutes`)

      // AND: 11 more minutes pass, 31 since they signed in but 11 since they last used it
      for (const person of people) await passTime(executeQuery, person.email, 11)

      // THEN: each session still works, the ones not remembered included
      for (const person of people)
        await expectSessionWorks(person.context, person.email, `${person.label}, at 31 minutes`)

      // WHEN: they leave it unused for 31 minutes
      for (const person of people) await passTime(executeQuery, person.email, 31)

      // THEN: each session has ended
      for (const person of people)
        await expectSessionEnded(person.context, request, `${person.label}, idle for 31 minutes`)
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-020: a session ended by its absolute timeout closes its open app connection within the 30-second re-check, even when no request carries the session after it ended',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: the practice ends every session 15 minutes after it was opened,
      // and Claire has the agenda open, holding its app connection
      // The re-check every second, as in the regression: the poll then waits on
      // dozens of sweeps rather than on one or two 30-second ticks under load.
      await startServerWithSchema(practiceApp({ sessions: { absoluteTimeout: '15m' } }), {
        env: { SOVRIUM_REALTIME_RECHECK_SECONDS: '1' },
      })
      await page.goto('/sign-in')
      await signUpWithPassword(page.request, CLAIRE)
      await page.goto('/agenda')
      await openAppConnection(page)

      // CONTROL: the connection is open while the session lives
      await page.waitForTimeout(2000)
      expect(await appConnectionCloseCode(page)).toBeUndefined()

      // WHEN: her session was opened 16 minutes ago, and nothing carries it since
      await ageSessions(executeQuery, CLAIRE.email, { openedMinutesAgo: 16, usedMinutesAgo: 1 })

      // THEN: the connection is closed within the 30-second re-check
      await expect
        .poll(() => appConnectionCloseCode(page), { timeout: 45_000, intervals: [1000] })
        .toBeDefined()
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-021: with one session per account, a single sign-on in a second browser ends the account single sign-on session in the first browser, and the account own session list then holds one session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: the practice keeps one session per account, and its staff
        // sign on through the practice's identity provider
        const base = practiceApp({ sessions: { single: true } })
        await startServerWithSchema(
          {
            ...base,
            env: [{ key: 'PRACTICE_IDP_SECRET' }],
            auth: {
              ...base.auth,
              sso: [
                {
                  id: 'practice-idp',
                  type: 'oidc' as const,
                  label: 'Sign in with the practice',
                  domains: [PRACTICE_DOMAIN],
                  oidc: {
                    issuer: provider.issuer,
                    clientId: provider.clientId,
                    clientSecret: '$env.PRACTICE_IDP_SECRET',
                  },
                },
              ],
            },
          },
          { env: { PRACTICE_IDP_SECRET: provider.clientSecret } }
        )
        await page.goto('/sign-in')
        provider.signInAs({
          sub: 'idp|claire',
          email: CLAIRE.email,
          email_verified: true,
          name: CLAIRE.name,
        })

        // AND: Claire signed on at the desk
        const desk = await anotherBrowser(browser, page)
        const deskPage = await desk.newPage()
        expect((await signInThroughProvider(deskPage, { providerId: 'practice-idp' })).path).toBe(
          SSO_SUCCESS_PATH
        )
        await expectSessionWorks(desk, CLAIRE.email, 'the desk after its sign-on')

        // WHEN: she signs on again in the waiting room
        const waitingRoom = await anotherBrowser(browser, page)
        const waitingPage = await waitingRoom.newPage()
        expect(
          (await signInThroughProvider(waitingPage, { providerId: 'practice-idp' })).path
        ).toBe(SSO_SUCCESS_PATH)

        // THEN: the desk's session has ended, the waiting room's works, and her list holds one
        await expectSessionEnded(desk, request, 'single sign-on elsewhere')
        await expectSessionWorks(waitingRoom, CLAIRE.email, 'the waiting room')
        const listed = await waitingRoom.request.get('/api/auth/list-sessions')
        expect(listed.status()).toBe(200)
        expect((await listed.json()) as readonly unknown[]).toHaveLength(1)
        expect(await sessionCount(executeQuery, CLAIRE.email)).toBe(1)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-022: with the breach check on, claiming the first administrator with the one-time token refuses a breached password with PASSWORD_BREACHED and creates no account, and the token still claims with a password not on the list',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startBootstrapServer }) => {
      // GIVEN: a fresh practice server with the breach check on and no
      // administrator, which prints a one-time claim token
      const breachList = await writeBreachList([BREACHED_PASSWORD])
      const before = process.env['SOVRIUM_BREACHED_PASSWORDS_FILE']
      process.env['SOVRIUM_BREACHED_PASSWORDS_FILE'] = breachList
      try {
        const handle = await startBootstrapServer(practiceApp({ rejectBreached: true }))
        try {
          const claim = (password: string) =>
            request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
              headers: { Authorization: `Bearer ${handle.bootstrapToken}` },
              data: { email: CLAIRE.email, password, name: CLAIRE.name },
            })

          // WHEN: Claire claims it with a breached password
          const refused = await claim(BREACHED_PASSWORD)

          // THEN: it is refused for the breach, and no account exists
          await expectBreachedRefusal(refused, 'the first administrator claim')
          expect(
            (
              await request.post(`${handle.serverUrl}/api/auth/sign-in/email`, {
                data: { email: CLAIRE.email, password: BREACHED_PASSWORD },
              })
            ).status()
          ).not.toBe(200)

          // AND: the same token claims with a password not on the list
          expect((await claim(FRESH_PASSWORD)).status()).toBe(200)
          expect(
            (
              await request.post(`${handle.serverUrl}/api/auth/sign-in/email`, {
                data: { email: CLAIRE.email, password: FRESH_PASSWORD },
              })
            ).status()
          ).toBe(200)
        } finally {
          await handle.stop()
        }
      } finally {
        if (before === undefined) delete process.env['SOVRIUM_BREACHED_PASSWORDS_FILE']
        else process.env['SOVRIUM_BREACHED_PASSWORDS_FILE'] = before
        await rm(join(breachList, '..'), { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-023: with the breach check on, sovrium admin create given a breached password creates the administrator and warns that the password has appeared in a data breach, never printing it',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the practice as a project with the breach check on, and a breach list
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-breach-admin-'))
      const breachList = await writeBreachList([BREACHED_PASSWORD])
      const configPath = join(dir, 'app.yaml')
      await writeFile(
        configPath,
        [
          'name: cabinet-dumas',
          'auth:',
          '  strategies:',
          '    - type: emailAndPassword',
          '      rejectBreachedPasswords: true',
          '',
        ].join('\n')
      )
      const dataDir = join(dir, '.sovrium')
      await mkdir(dataDir, { recursive: true })
      const dbPath = join(dataDir, 'database.db')
      try {
        // WHEN: the operator creates Claire's administrator account with a breached password
        const created = await captureCliCommand(
          'admin',
          ['create', CLAIRE.email, configPath, '--password', BREACHED_PASSWORD],
          {
            env: {
              DATABASE_URL: `file:${dbPath}`,
              SOVRIUM_DATA_DIR: dataDir,
              SOVRIUM_BREACHED_PASSWORDS_FILE: breachList,
              PORT: '0',
            },
            timeout: 60_000,
          }
        )

        // THEN: the account is created, as the first administrator's is
        expect(created.exitCode, created.stderr).toBe(0)
        const sqlite = new SqliteTestManager(dbPath)
        const admins = await sqlite.executeQuery(
          `SELECT count(*) AS n FROM auth_user WHERE lower(email) = lower('${CLAIRE.email}') AND role = 'admin'`
        )
        expect(Number((admins.rows[0] as { readonly n: number }).n)).toBe(1)

        // AND: the command warns of the breach, never printing the password
        const output = `${created.stdout}\n${created.stderr}`
        expect(output).toMatch(/appeared in a data breach/i)
        expect(output).not.toContain(BREACHED_PASSWORD)
      } finally {
        await rm(dir, { recursive: true, force: true })
        await rm(join(breachList, '..'), { recursive: true, force: true })
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-024: a range service address written without its trailing slash is read as if it had one, asking for the range path followed by the five characters, and a password it lists is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      const service = await openRangeService([sha1(BREACHED_PASSWORD)])
      try {
        // GIVEN: the operator wrote the range service address without its trailing slash
        await startServerWithSchema(practiceApp({ rejectBreached: true }), {
          mode: 'spawn',
          env: { SOVRIUM_BREACHED_PASSWORDS_RANGE_URL: service.url.replace(/\/$/, '') },
        })

        // WHEN: Inès joins with a breached password
        const refused = await request.post('/api/auth/sign-up/email', {
          data: { name: INES.name, email: INES.email, password: BREACHED_PASSWORD },
        })

        // THEN: the service was asked for the range path, and the password is refused
        expect(service.requests()[0]?.path.toUpperCase()).toBe(
          `/RANGE/${sha1(BREACHED_PASSWORD).slice(0, 5)}`
        )
        await expectBreachedRefusal(refused, 'a range address without its slash')
      } finally {
        await service.close()
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-025: the breach check answers only a caller the endpoint would let through, so a password change with no session and an administrator password reset by a member answer the same whether the password is on the list or not, reaching neither the event stream nor the range service',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery }) => {
      const service = await openRangeService([sha1(BREACHED_PASSWORD)])
      const collector = await createTelemetryCollector()
      try {
        // GIVEN: the practice checks new passwords through the range service,
        // streams its security events, and Hugo is a member at reception
        await startServerWithSchema(practiceApp({ rejectBreached: true }), {
          mode: 'spawn',
          env: {
            SOVRIUM_BREACHED_PASSWORDS_RANGE_URL: service.url,
            SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs`,
          },
        })
        await page.goto('/sign-in')
        const reception = await anotherBrowser(browser, page)
        await signUpWithPassword(reception.request, HUGO)
        const hugoId = (
          (
            await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [
              HUGO.email,
            ])
          ).rows[0] as { readonly id: string }
        ).id
        const asked = service.requests().length

        // WHEN: a visitor with no session changes a password, and Hugo resets
        // his own account's password as if he were an administrator, each
        // with a breached password and with one not on the list
        const change = (newPassword: string) =>
          request.post('/api/auth/change-password', {
            data: { currentPassword: FRESH_PASSWORD, newPassword },
          })
        const adminReset = (newPassword: string) =>
          reception.request.post('/api/auth/admin/set-user-password', {
            data: { userId: hugoId, newPassword },
          })
        const changeBreached = await change(BREACHED_PASSWORD)
        const changeFresh = await change(OTHER_FRESH_PASSWORD)
        const resetBreached = await adminReset(BREACHED_PASSWORD)
        const resetFresh = await adminReset(OTHER_FRESH_PASSWORD)

        // THEN: each answers as the endpoint answers such a caller, whatever the password
        expect(changeBreached.status(), 'a change with no session').toBe(changeFresh.status())
        expect(changeBreached.status()).not.toBe(400)
        expect(resetBreached.status(), 'a member resetting a password').toBe(resetFresh.status())
        expect(resetBreached.status()).not.toBe(400)

        // AND: the range service was never asked, and no breach reached the event stream
        expect(service.requests()).toHaveLength(asked)
        await page.waitForTimeout(2000)
        expect(securityEvents(collector)).not.toContain('auth.password.breached')
      } finally {
        await service.close()
        await collector.close()
      }
    }
  )

  test(
    'API-AUTH-SESSION-LIMITS-026: a password sign-in or sign-up holding a name the route does not know, remember for rememberMe, is refused with 400 naming it and opens no session and no account, and rememberMe false opens a session the browser forgets',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, request, startServerWithSchema }) => {
      // GIVEN: the practice, and Claire's account
      await startServerWithSchema(practiceApp())
      await signUpWithPassword(request, CLAIRE)
      await page.goto('/sign-in')
      const shared = await anotherBrowser(browser, page)
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownNameOpensNothing(shared)
      await shared.close()
    }
  )

  // ============================================================================
  // @regression test: ONE workflow across every criterion
  // ============================================================================

  test(
    'API-AUTH-SESSION-LIMITS-REGRESSION: sessions end on time and one per account, and breached passwords are refused on every road',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      startBootstrapServer,
      executeQuery,
      serverOutput,
      mailpit,
    }) => {
      test.setTimeout(240_000)
      const breachList = await writeBreachList([BREACHED_PASSWORD])
      try {
        await test.step('API-AUTH-SESSION-LIMITS-001: impossible limits are refused at validation', async () => {
          const refused = await validateConfig(practiceApp({ sessions: { idleTimeout: '4m' } }))
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('idleTimeout')
        })

        await test.step('API-AUTH-SESSION-LIMITS-016: sovrium seed refuses a breached seed password', async () => {
          await expectSeedRefusesBreachedPassword(breachList)
        })

        await test.step('API-AUTH-SESSION-LIMITS-022: the first administrator claim refuses a breached password, the token stays valid', async () => {
          const before = process.env['SOVRIUM_BREACHED_PASSWORDS_FILE']
          process.env['SOVRIUM_BREACHED_PASSWORDS_FILE'] = breachList
          try {
            const handle = await startBootstrapServer(practiceApp({ rejectBreached: true }))
            try {
              const claim = (password: string) =>
                request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
                  headers: { Authorization: `Bearer ${handle.bootstrapToken}` },
                  data: { email: CLAIRE.email, password, name: CLAIRE.name },
                })
              await expectBreachedRefusal(await claim(BREACHED_PASSWORD), 'the claim')
              expect((await claim(FRESH_PASSWORD)).status()).toBe(200)
            } finally {
              await handle.stop()
            }
          } finally {
            if (before === undefined) delete process.env['SOVRIUM_BREACHED_PASSWORDS_FILE']
            else process.env['SOVRIUM_BREACHED_PASSWORDS_FILE'] = before
          }
        })

        await test.step('API-AUTH-SESSION-LIMITS-023: sovrium admin create warns of a breached password', async () => {
          await expectAdminCreateWarns(breachList)
        })

        const collector = await createTelemetryCollector()
        try {
          await test.step('API-AUTH-SESSION-LIMITS-015: a breached first-administrator password is warned about, not refused', async () => {
            // A fresh database: the first administrator's claim above made one already.
            await startServerWithSchema(practiceApp({ rejectBreached: true }), {
              mode: 'spawn',
              freshDatabase: true,
              env: {
                SOVRIUM_BREACHED_PASSWORDS_FILE: breachList,
                SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs`,
                AUTH_ADMIN_EMAIL: HUGO.email,
                AUTH_ADMIN_PASSWORD: BREACHED_PASSWORD,
                AUTH_ADMIN_NAME: HUGO.name,
              },
            })
            await signInWithPassword(request, { email: HUGO.email, password: BREACHED_PASSWORD })
            expect(serverOutput()).toContain('AUTH_ADMIN_PASSWORD')
            expect(serverOutput()).not.toContain(BREACHED_PASSWORD)
          })

          await test.step('API-AUTH-SESSION-LIMITS-017: the refusal reaches the stream and holds no secret', async () => {
            await page.goto('/sign-in')
            const visitor = await anotherBrowser(browser, page)
            const ines = `ines@${PRACTICE_DOMAIN}`
            await expectBreachedRefusal(
              await visitor.request.post('/api/auth/sign-up/email', {
                data: { name: 'Inès Vidal', email: ines, password: BREACHED_PASSWORD },
              }),
              'the visitor sign-up'
            )
            await expect
              .poll(() => securityEvents(collector), { timeout: 15_000 })
              .toContain('auth.password.breached')
            for (const secret of [BREACHED_PASSWORD, sha1(BREACHED_PASSWORD), ines]) {
              expect(securityEvents(collector)).not.toContain(secret)
            }
          })
        } finally {
          await collector.close()
        }

        await startServerWithSchema(
          practiceApp({
            sessions: { idleTimeout: '30m', absoluteTimeout: '12h', single: true },
            rejectBreached: true,
          }),
          {
            freshDatabase: true,
            env: {
              SOVRIUM_BREACHED_PASSWORDS_FILE: breachList,
              // The re-check every second, so step 020 waits on dozens of
              // sweeps rather than on one or two 30-second ticks under load.
              SOVRIUM_REALTIME_RECHECK_SECONDS: '1',
            },
          }
        )
        await page.goto('/sign-in')

        await test.step('API-AUTH-SESSION-LIMITS-011: a breached sign-up is refused', async () => {
          const visitor = await anotherBrowser(browser, page)
          await expectBreachedRefusal(
            await visitor.request.post('/api/auth/sign-up/email', {
              data: { ...CLAIRE, password: BREACHED_PASSWORD },
            }),
            'sign-up'
          )
          await visitor.close()
          expect(await accountCount(executeQuery, CLAIRE.email)).toBe(0)
        })

        const desk = await anotherBrowser(browser, page)
        await signUpWithPassword(desk.request, CLAIRE)
        await makeAdmin(executeQuery, CLAIRE.email)
        const laptop = await anotherBrowser(browser, page)

        await test.step('API-AUTH-SESSION-LIMITS-004: a second sign-in ends the first session', async () => {
          await signInWithPassword(laptop.request, CLAIRE)
          await expectSessionEnded(desk, request, 'the desk')
          await expectSessionWorks(laptop, CLAIRE.email, 'the laptop')
        })

        await test.step('API-AUTH-SESSION-LIMITS-010: the sign-in that ended it is audited', async () => {
          const replaced = await auditEntries(laptop.request, 'user.sessions.replaced')
          expect(replaced).toHaveLength(1)
          expect(replaced[0]).toMatchObject({ metadata: { ended: 1 } })
        })

        await test.step('API-AUTH-SESSION-LIMITS-012: a password change and an administrator creation refuse a breached one', async () => {
          await expectBreachedRefusal(
            await laptop.request.post('/api/auth/change-password', {
              data: { currentPassword: CLAIRE.password, newPassword: BREACHED_PASSWORD },
            }),
            'a password change'
          )
          await expectBreachedRefusal(
            await laptop.request.post('/api/auth/admin/create-user', {
              data: {
                email: `stagiaire@${PRACTICE_DOMAIN}`,
                name: 'Stagiaire',
                password: BREACHED_PASSWORD,
                role: 'member',
              },
            }),
            'an administrator account creation'
          )
        })

        await test.step('API-AUTH-SESSION-LIMITS-009: an API key outlives the session it was made in', async () => {
          const own = await anotherBrowser(browser, page)
          await signUpWithPassword(own.request, INES)
          const minted = await own.request.post('/api/auth/api-key/create', {
            data: { name: 'Rappels SMS' },
          })
          expect(minted.status()).toBe(200)
          const asKey = { 'x-api-key': ((await minted.json()) as { readonly key: string }).key }
          await ageSessions(executeQuery, INES.email, { usedMinutesAgo: 31 })
          await expectSessionEnded(own, request, 'the idle session')
          const read = () => request.get('/api/tables/appointments/records', { headers: asKey })
          expect((await read()).status()).toBe(200)
          await signInWithPassword((await anotherBrowser(browser, page)).request, INES)
          await signInWithPassword((await anotherBrowser(browser, page)).request, INES)
          expect((await read()).status()).toBe(200)
        })

        await test.step('API-AUTH-SESSION-LIMITS-007: an open connection closes when its session ends', async () => {
          const watcher = await (await anotherBrowser(browser, page)).newPage()
          await signUpWithPassword(watcher.request, LEA)
          await watcher.goto('/agenda')
          await openAppointmentsSocket(watcher)
          const book = async (patient: string) =>
            expect(
              (
                await laptop.request.post('/api/tables/appointments/records', {
                  data: { fields: { patient } },
                })
              ).status()
            ).toBe(201)
          await book('Mme Fabre, détartrage')
          await expect.poll(() => socketFrames(watcher)).toContain('Mme Fabre')
          await signInWithPassword((await anotherBrowser(browser, page)).request, LEA)
          await book('M. Girard, contrôle')
          await expect.poll(() => socketCloseCode(watcher)).toBeDefined()
          expect(await socketFrames(watcher)).not.toContain('M. Girard')
        })

        await test.step("API-AUTH-SESSION-LIMITS-019: a don't-remember-me session records its use like any other", async () => {
          const zoe = {
            name: 'Zoé Perrin',
            email: `zoe@${PRACTICE_DOMAIN}`,
            password: FRESH_PASSWORD,
          }
          await signUpWithPassword(request, zoe)
          const lab = await anotherBrowser(browser, page)
          expect(
            (
              await lab.request.post('/api/auth/sign-in/email', {
                data: { email: zoe.email, password: zoe.password, rememberMe: false },
              })
            ).status()
          ).toBe(200)
          await passTime(executeQuery, zoe.email, 20)
          await expectSessionWorks(lab, zoe.email, 'not remembered, at 20 minutes')
          await passTime(executeQuery, zoe.email, 11)
          await expectSessionWorks(lab, zoe.email, 'not remembered, at 31 minutes')
          await passTime(executeQuery, zoe.email, 31)
          await expectSessionEnded(lab, request, 'not remembered, idle for 31 minutes')
        })

        await test.step('API-AUTH-SESSION-LIMITS-020: a timed-out session closes its app connection within the re-check', async () => {
          const front = await (await anotherBrowser(browser, page)).newPage()
          const nadia = {
            name: 'Nadia Ferrand',
            email: `nadia@${PRACTICE_DOMAIN}`,
            password: FRESH_PASSWORD,
          }
          await signUpWithPassword(front.request, nadia)
          await front.goto('/agenda')
          await openAppConnection(front)
          await ageSessions(executeQuery, nadia.email, {
            openedMinutesAgo: 12 * 60 + 1,
            usedMinutesAgo: 1,
          })
          await expect
            .poll(() => appConnectionCloseCode(front), { timeout: 45_000, intervals: [1000] })
            .toBeDefined()
        })

        await test.step('API-AUTH-SESSION-LIMITS-002: an idle session ends', async () => {
          const reception = await anotherBrowser(browser, page)
          await signUpWithPassword(reception.request, HUGO)
          await ageSessions(executeQuery, HUGO.email, { usedMinutesAgo: 31 })
          await expectSessionEnded(reception, request, 'idle reception')
        })

        await test.step('API-AUTH-SESSION-LIMITS-003: a session past the absolute timeout ends', async () => {
          const reception = await anotherBrowser(browser, page)
          await signInWithPassword(reception.request, HUGO)
          await ageSessions(executeQuery, HUGO.email, {
            openedMinutesAgo: 12 * 60 + 1,
            usedMinutesAgo: 1,
          })
          await expectSessionEnded(reception, request, 'reception past 12h')
        })

        await test.step('API-AUTH-SESSION-LIMITS-006: acting as a person ends nothing and is ended by nothing', async () => {
          const reception = await anotherBrowser(browser, page)
          await signUpWithPassword(reception.request, MARC)
          const marcId = (
            (
              await executeQuery('SELECT id FROM auth."user" WHERE lower(email) = lower($1)', [
                MARC.email,
              ])
            ).rows[0] as { readonly id: string }
          ).id
          const acting = await laptop.request.post('/api/auth/admin/impersonate-user', {
            data: { userId: marcId },
          })
          expect(acting.status()).toBe(200)
          await expectSessionWorks(reception, MARC.email, 'Marc while Claire acts as him')
          await signInWithPassword((await anotherBrowser(browser, page)).request, MARC)
          await expectSessionWorks(laptop, MARC.email, 'Claire still acting as Marc')
          expect(await sessionEmail(reception.request)).toBeNull()
        })

        await test.step('API-AUTH-SESSION-LIMITS-026: a name the password routes do not know is refused, and opens nothing', async () => {
          // Rebooted: the steps above run under limits that end a session early
          await startServerWithSchema(practiceApp(), { freshDatabase: true })
          await signUpWithPassword(request, CLAIRE)
          await page.goto('/sign-in')
          const shared = await anotherBrowser(browser, page)
          await expectUnknownNameOpensNothing(shared)
          await shared.close()
        })

        await test.step('API-AUTH-SESSION-LIMITS-008: limits turned on judge older sessions from the next request', async () => {
          await startServerWithSchema(practiceApp(), { freshDatabase: true })
          await page.goto('/sign-in')
          const older = await anotherBrowser(browser, page)
          await signUpWithPassword(older.request, CLAIRE)
          const newer = await anotherBrowser(browser, page)
          await signInWithPassword(newer.request, CLAIRE)
          await executeQuery(
            `UPDATE auth."session" SET created_at = now() - interval '3 hours'
           WHERE token = (SELECT token FROM auth."session" s JOIN auth."user" u ON u.id = s.user_id
                          WHERE lower(u.email) = lower($1) ORDER BY s.created_at LIMIT 1)`,
            [CLAIRE.email]
          )
          await startServerWithSchema(
            practiceApp({ sessions: { idleTimeout: '30m', single: true } }),
            { freshDatabase: false }
          )
          const olderNow = await rehome(browser, page, older)
          const newerNow = await rehome(browser, page, newer)
          const visitor = await anotherBrowser(browser, page)
          await expectSessionEnded(olderNow, visitor.request, 'the older session')
          await expectSessionWorks(newerNow, CLAIRE.email, 'the most recent session')
        })

        await test.step('API-AUTH-SESSION-LIMITS-005: the password alone ends nothing until the code is confirmed', async () => {
          await startServerWithSchema(
            practiceApp({ sessions: { single: true }, twoFactor: true }),
            {
              freshDatabase: true,
            }
          )
          await page.goto('/sign-in')
          const first = await anotherBrowser(browser, page)
          await signUpWithPassword(first.request, CLAIRE)
          const enabled = await first.request.post('/api/auth/two-factor/enable', {
            data: { password: CLAIRE.password },
          })
          const secret = ((await enabled.json()) as { readonly totpURI: string }).totpURI.match(
            /secret=([A-Z2-7]+)/
          )?.[1]
          expect(secret).toBeDefined()
          const code = () => generateSync({ secret: secret! })
          expect(
            (
              await first.request.post('/api/auth/two-factor/verify-totp', {
                data: { code: code() },
              })
            ).status()
          ).toBe(200)
          const second = await anotherBrowser(browser, page)
          await second.request.post('/api/auth/sign-in/email', {
            data: { email: CLAIRE.email, password: CLAIRE.password },
          })
          await expectSessionWorks(first, CLAIRE.email, 'after the password alone')
          expect(
            (
              await second.request.post('/api/auth/two-factor/verify-totp', {
                data: { code: code() },
              })
            ).status()
          ).toBe(200)
          await expectSessionEnded(first, request, 'after the code')
        })

        await test.step('API-AUTH-SESSION-LIMITS-021: a second single sign-on ends the first', async () => {
          const provider = await createLocalOidcProvider()
          try {
            const base = practiceApp({ sessions: { single: true } })
            await startServerWithSchema(
              {
                ...base,
                env: [{ key: 'PRACTICE_IDP_SECRET' }],
                auth: {
                  ...base.auth,
                  sso: [
                    {
                      id: 'practice-idp',
                      type: 'oidc' as const,
                      label: 'Sign in with the practice',
                      domains: [PRACTICE_DOMAIN],
                      oidc: {
                        issuer: provider.issuer,
                        clientId: provider.clientId,
                        clientSecret: '$env.PRACTICE_IDP_SECRET',
                      },
                    },
                  ],
                },
              },
              { freshDatabase: true, env: { PRACTICE_IDP_SECRET: provider.clientSecret } }
            )
            await page.goto('/sign-in')
            provider.signInAs({
              sub: 'idp|marc',
              email: MARC.email,
              email_verified: true,
              name: MARC.name,
            })
            const desk = await anotherBrowser(browser, page)
            expect(
              (await signInThroughProvider(await desk.newPage(), { providerId: 'practice-idp' }))
                .path
            ).toBe(SSO_SUCCESS_PATH)
            const waitingRoom = await anotherBrowser(browser, page)
            expect(
              (
                await signInThroughProvider(await waitingRoom.newPage(), {
                  providerId: 'practice-idp',
                })
              ).path
            ).toBe(SSO_SUCCESS_PATH)
            await expectSessionEnded(desk, request, 'single sign-on elsewhere')
            await expectSessionWorks(waitingRoom, MARC.email, 'the waiting room')
          } finally {
            await provider.close()
          }
        })

        await test.step('API-AUTH-SESSION-LIMITS-018: a reset by emailed code refuses a breached password', async () => {
          const otpBase = practiceApp({ rejectBreached: true })
          await startServerWithSchema(
            {
              ...otpBase,
              auth: {
                ...otpBase.auth,
                emailTemplates: {
                  emailOtp: { subject: 'Your practice code', text: 'Your code is $otp' },
                },
              },
            },
            { freshDatabase: true, env: { SOVRIUM_BREACHED_PASSWORDS_FILE: breachList } }
          )
          const claire = mailpit.email('claire-otp')
          await signUpWithPassword(request, { ...CLAIRE, email: claire })
          await request.post('/api/auth/email-otp/send-verification-otp', {
            data: { email: claire, type: 'forget-password' },
          })
          const mail = await mailpit.waitForEmail(
            (e) => e.To[0]?.Address === claire && e.Subject === 'Your practice code'
          )
          const code = (mail.Text || mail.HTML).match(/\b(\d{6})\b/)?.[1]
          await expectBreachedRefusal(
            await request.post('/api/auth/email-otp/reset-password', {
              data: { email: claire, otp: code, password: BREACHED_PASSWORD },
            }),
            'a reset by emailed code'
          )
          expect(
            (
              await request.post('/api/auth/email-otp/reset-password', {
                data: { email: claire, otp: code, password: OTHER_FRESH_PASSWORD },
              })
            ).status()
          ).toBe(200)
        })

        await test.step('API-AUTH-SESSION-LIMITS-014: the check with no list named refuses to start', async () => {
          const none = await bootRefusal(
            startServerWithSchema(practiceApp({ rejectBreached: true }), { mode: 'spawn' })
          )
          expect(none).toContain('SOVRIUM_BREACHED_PASSWORDS_FILE')
          expect(none).toContain('SOVRIUM_BREACHED_PASSWORDS_RANGE_URL')
        })

        await test.step('API-AUTH-SESSION-LIMITS-013: a range service sees five characters and a failing one refuses', async () => {
          const service = await openRangeService([sha1(BREACHED_PASSWORD)])
          try {
            await startServerWithSchema(practiceApp({ rejectBreached: true }), {
              mode: 'spawn',
              env: { SOVRIUM_BREACHED_PASSWORDS_RANGE_URL: service.url },
            })
            await expectBreachedRefusal(
              await request.post('/api/auth/sign-up/email', {
                data: { ...INES, password: BREACHED_PASSWORD },
              }),
              'a range service listing it'
            )
            expect(service.requests().map((asked) => asked.path.toUpperCase())).toEqual([
              `/RANGE/${sha1(BREACHED_PASSWORD).slice(0, 5)}`,
            ])
          } finally {
            await service.close()
          }
        })

        const service = await openRangeService([sha1(BREACHED_PASSWORD)])
        const stream = await createTelemetryCollector()
        try {
          await test.step('API-AUTH-SESSION-LIMITS-024: a range address without its slash is read with one', async () => {
            await startServerWithSchema(practiceApp({ rejectBreached: true }), {
              mode: 'spawn',
              env: {
                SOVRIUM_BREACHED_PASSWORDS_RANGE_URL: service.url.replace(/\/$/, ''),
                SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${stream.url}/siem/v1/logs`,
              },
            })
            await expectBreachedRefusal(
              await request.post('/api/auth/sign-up/email', {
                data: { name: INES.name, email: INES.email, password: BREACHED_PASSWORD },
              }),
              'a range address without its slash'
            )
            expect(service.requests()[0]?.path.toUpperCase()).toBe(
              `/RANGE/${sha1(BREACHED_PASSWORD).slice(0, 5)}`
            )
          })

          await test.step('API-AUTH-SESSION-LIMITS-025: a caller the endpoint refuses reaches neither the list nor the stream', async () => {
            await expect
              .poll(() => securityEvents(stream), { timeout: 15_000 })
              .toContain('auth.password.breached')
            const streamed = securityEvents(stream).split('auth.password.breached').length
            const asked = service.requests().length
            const breached = await changeWithoutSession(request, BREACHED_PASSWORD)
            expect(breached.status()).toBe(
              (await changeWithoutSession(request, OTHER_FRESH_PASSWORD)).status()
            )
            expect(breached.status()).not.toBe(400)
            expect(service.requests()).toHaveLength(asked)
            await page.waitForTimeout(2000)
            expect(securityEvents(stream).split('auth.password.breached')).toHaveLength(streamed)
          })
        } finally {
          await service.close()
          await stream.close()
        }
      } finally {
        await rm(join(breachList, '..'), { recursive: true, force: true })
      }
    }
  )
})

/** `sovrium seed` with a breached seed password: refused, exit 1, naming the variable, creating nothing. */
async function expectSeedRefusesBreachedPassword(breachList: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-breach-seed-'))
  try {
    const configPath = join(dir, 'app.yaml')
    await writeFile(
      configPath,
      [
        'name: cabinet-dumas',
        'auth:',
        '  strategies:',
        '    - type: emailAndPassword',
        '      rejectBreachedPasswords: true',
        '',
      ].join('\n')
    )
    await mkdir(join(dir, 'seed'), { recursive: true })
    await writeFile(
      join(dir, 'seed', 'users.yaml'),
      `users:\n  - { email: ${CLAIRE.email}, name: Claire Dumas, role: admin }\n`
    )
    const dataDir = join(dir, '.sovrium')
    await mkdir(dataDir, { recursive: true })
    const refused = await captureCliCommand('seed', [configPath], {
      env: {
        DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_BREACHED_PASSWORDS_FILE: breachList,
        SOVRIUM_SEED_PASSWORD: BREACHED_PASSWORD,
      },
      timeout: 60_000,
    })
    expect(refused.exitCode).toBe(1)
    const output = `${refused.stdout}\n${refused.stderr}`
    expect(output).toContain('SOVRIUM_SEED_PASSWORD')
    expect(output).not.toContain(BREACHED_PASSWORD)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** A password change on `request`, which carries no session. */
function changeWithoutSession(request: APIRequestContext, newPassword: string) {
  return request.post('/api/auth/change-password', {
    data: { currentPassword: FRESH_PASSWORD, newPassword },
  })
}

/** `sovrium admin create` with a breached password: created, with a warning that never prints it. */
async function expectAdminCreateWarns(breachList: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-breach-admin-'))
  try {
    const configPath = join(dir, 'app.yaml')
    await writeFile(
      configPath,
      [
        'name: cabinet-dumas',
        'auth:',
        '  strategies:',
        '    - type: emailAndPassword',
        '      rejectBreachedPasswords: true',
        '',
      ].join('\n')
    )
    const dataDir = join(dir, '.sovrium')
    await mkdir(dataDir, { recursive: true })
    const created = await captureCliCommand(
      'admin',
      ['create', CLAIRE.email, configPath, '--password', BREACHED_PASSWORD],
      {
        env: {
          DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
          SOVRIUM_DATA_DIR: dataDir,
          SOVRIUM_BREACHED_PASSWORDS_FILE: breachList,
          PORT: '0',
        },
        timeout: 60_000,
      }
    )
    expect(created.exitCode, created.stderr).toBe(0)
    const output = `${created.stdout}\n${created.stderr}`
    expect(output).toMatch(/appeared in a data breach/i)
    expect(output).not.toContain(BREACHED_PASSWORD)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Run `sovrium validate` on `config` and return what it printed and how it exited. */
async function validateConfig(
  config: Record<string, unknown>
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, stderr: result.stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}
