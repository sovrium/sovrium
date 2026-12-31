/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import type { Auth } from '@/domain/models/app/auth'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type {
  APIRequestContext,
  APIResponse,
  Browser,
  BrowserContext,
  Page,
} from '@playwright/test'
import type { Server } from 'node:http'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for phone sign-in and the texted second factor
 *
 * User Story: US-AUTH-PHONE-SIGN-IN
 * Source: docs/user-stories/as-developer/authentication/phone-sign-in.md
 * Schema: src/domain/models/app/auth/strategies/strategy.ts, src/domain/models/app/auth/two-factor.ts
 * Decision: DEC-1473
 *
 * The app is a market stall's order book: stallholders sign in from their
 * phones. Gaspard runs the stall; Rosalie is a customer.
 */

const STALL_LABEL = 'Le Carnet du Marché'
const GASPARD = '+33639985678'
const ROSALIE = '+33639985432'
const ARMELLE = {
  name: 'Armelle Vasseur',
  email: 'armelle@carnet-du-marche.example',
  password: 'Marche-Couvert-Armelle-42',
}

/** One request the SMS gateway double received. */
interface GatewayRequest {
  readonly to: string
  readonly body: string
  readonly authorization: string
}

/** The SMS gateway double: its URL, what it received, and the status it answers. */
interface SmsGatewayDouble {
  readonly url: string
  readonly received: () => readonly GatewayRequest[]
  readonly answer: (status: number) => void
  readonly stop: () => Promise<void>
}

/** A `json` gateway on an ephemeral port that records every message it is sent. */
async function startSmsGateway(): Promise<SmsGatewayDouble> {
  const received: GatewayRequest[] = []
  const reply = { status: 200 }
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const message = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}') as {
        readonly to?: string
        readonly body?: string
      }
      received.push({
        to: message.to ?? '',
        body: message.body ?? '',
        authorization: String(req.headers.authorization ?? ''),
      })
      res.writeHead(reply.status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ id: `SM${String(received.length).padStart(4, '0')}` }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('gateway did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/v1/messages`,
    received: () => [...received],
    answer: (status) => {
      reply.status = status
    },
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** The gateway variables, texting French numbers only. */
const gatewayEnv = (gateway: SmsGatewayDouble, extra: Record<string, string> = {}) => ({
  SMS_GATEWAY_URL: gateway.url,
  SMS_GATEWAY_TOKEN: 'gw-token-carnet-5d21',
  SMS_FROM: 'Carnet',
  SMS_ALLOWED_COUNTRY_CODES: '33',
  ...extra,
})

/** The order book: anyone signed in reads the orders. */
const stallApp = (
  options: {
    readonly allowSignUp?: boolean
    readonly extraAuth?: Partial<Auth>
    readonly phoneStrategy?: boolean
  } = {}
) => ({
  name: 'carnet-du-marche',
  displayName: STALL_LABEL,
  auth: {
    allowSignUp: true,
    strategies: [
      { type: 'emailAndPassword' as const, requireEmailVerification: false },
      ...(options.phoneStrategy === false
        ? []
        : [{ type: 'phone' as const, allowSignUp: options.allowSignUp ?? true }]),
    ],
    defaultRole: 'member',
    ...(options.extraAuth ?? {}),
  },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'item', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
  ],
})

/** A browser of its own, at the origin the server answers on. */
const freshBrowser = async (browser: Browser, page: Page): Promise<BrowserContext> => {
  await page.goto('/')
  return browser.newContext({ baseURL: new URL(page.url()).origin })
}

/** Ask a sign-in code for `phoneNumber`. */
const askCode = (request: APIRequestContext, phoneNumber: string): Promise<APIResponse> =>
  request.post('/api/auth/phone-number/send-otp', { data: { phoneNumber } })

/** Confirm `code` for `phoneNumber`. */
const confirmCode = (
  request: APIRequestContext,
  phoneNumber: string,
  code: string,
  extra: Record<string, unknown> = {}
): Promise<APIResponse> =>
  request.post('/api/auth/phone-number/verify', { data: { phoneNumber, code, ...extra } })

/** The six-digit code in the last text `phoneNumber` received. */
const lastCodeTo = (gateway: SmsGatewayDouble, phoneNumber: string): string => {
  const texts = gateway.received().filter((message) => message.to === phoneNumber)
  const code = texts.at(-1)?.body.match(/\b(\d{6})\b/)?.[1]
  expect(code, `a code was texted to ${phoneNumber}`).toBeDefined()
  return code ?? ''
}

/** A six-digit code other than `code`. */
const otherThan = (code: string): string => String((Number(code) + 1) % 1_000_000).padStart(6, '0')

/** How long, in milliseconds, the code asked last is kept for. */
const lastCodeLifetimeMs = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  const result = await executeQuery(
    'SELECT expires_at - created_at AS lifetime FROM auth.phone_code ORDER BY created_at DESC LIMIT 1'
  )
  return Number((result.rows[0] as { readonly lifetime: unknown } | undefined)?.lifetime)
}

/**
 * Let the code asked last run out, without waiting: its end is moved back to
 * the moment it was made. Every other code keeps its own end.
 */
const expireLastCode = (executeQuery: ExecuteQueryFn) =>
  executeQuery(
    'UPDATE auth.phone_code SET expires_at = created_at WHERE id = (SELECT id FROM auth.phone_code ORDER BY created_at DESC LIMIT 1)'
  )

/** The session `request` holds. */
const sessionOf = async (
  request: APIRequestContext
): Promise<{
  readonly id: string
  readonly email: unknown
  readonly role: unknown
  readonly phoneNumber: unknown
  readonly phoneNumberVerified: unknown
} | null> => {
  const body = (await (await request.get('/api/auth/get-session')).json()) as {
    readonly user?: {
      readonly id: string
      readonly email: unknown
      readonly role: unknown
      readonly phoneNumber: unknown
      readonly phoneNumberVerified: unknown
    }
  } | null
  return body?.user ?? null
}

/** How many accounts the store holds. */
const accountCount = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  (
    (await executeQuery('SELECT count(*)::int AS n FROM auth."user"')).rows[0] as {
      readonly n: number
    }
  ).n

/** The audit entries of `action`, read as an administrator reads them. */
const auditEntries = async (
  admin: APIRequestContext,
  action: string
): Promise<readonly Record<string, unknown>[]> => {
  const response = await admin.get(`/api/admin/audit-log?action=${action}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly items: readonly Record<string, unknown>[] }).items
}

const ODILE = {
  email: 'odile@carnet-du-marche.example',
  password: 'Carnet-Odile-Admin-2026',
  name: 'Odile Garnier',
}

/** Odile, the bootstrapped administrator, signed in on a browser of her own. */
const odileSignedIn = async (browser: Browser, page: Page): Promise<BrowserContext> => {
  const context = await freshBrowser(browser, page)
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: ODILE.email, password: ODILE.password },
  })
  expect(signedIn.status(), 'Odile signs in').toBe(200)
  return context
}

/** Armelle, a member with an address and a password, signed in on a browser of her own. */
const armelleSignedIn = async (browser: Browser, page: Page): Promise<BrowserContext> => {
  const context = await freshBrowser(browser, page)
  const signedUp = await context.request.post('/api/auth/sign-up/email', { data: ARMELLE })
  expect(signedUp.status(), 'Armelle signs up').toBe(200)
  return context
}

/** One request an HTTP receiver got: its body as sent. */
interface ReceivedPost {
  readonly body: string
}

/** A plain HTTP receiver on an ephemeral port, standing in for a webhook an automation posts to. */
async function startReceiver(): Promise<{
  readonly url: string
  readonly received: () => readonly ReceivedPost[]
  readonly stop: () => Promise<void>
}> {
  const received: ReceivedPost[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      received.push({ body: Buffer.concat(chunks).toString('utf-8') })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"ok":true}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('receiver did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/front-desk`,
    received: () => [...received],
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** Ask a sign-in code for `phoneNumber` as if from the client at `clientAddress`, behind one proxy. */
const askCodeFrom = (
  request: APIRequestContext,
  phoneNumber: string,
  clientAddress: string
): Promise<APIResponse> =>
  request.post('/api/auth/phone-number/send-otp', {
    data: { phoneNumber },
    headers: { 'X-Forwarded-For': clientAddress },
  })

test.describe('US-AUTH-PHONE-SIGN-IN: Phone sign-in', () => {
  test(
    'API-AUTH-PHONE-001: the server refuses to start naming SMS_GATEWAY_URL or SMS_ALLOWED_COUNTRY_CODES when the phone way in or the texted second factor lacks them, and refuses a phone strategy open to sign-up beside allowedEmailDomains',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: a phone strategy with no gateway, then with no calling codes
        // WHEN: each setting is started
        const noGateway = await bootRefusal(startServerWithSchema(stallApp(), { mode: 'spawn' }))
        const noCodes = await bootRefusal(
          startServerWithSchema(stallApp(), {
            mode: 'spawn',
            env: { SMS_GATEWAY_URL: gateway.url, SMS_GATEWAY_TOKEN: 'gw-token-carnet-5d21' },
          })
        )
        // AND: a texted second factor with no gateway
        const factorNoGateway = await bootRefusal(
          startServerWithSchema(
            stallApp({ phoneStrategy: false, extraAuth: { twoFactor: { phone: true } } }),
            { mode: 'spawn' }
          )
        )
        // AND: an open phone sign-up beside an allowed-domain list
        const beside = await bootRefusal(
          startServerWithSchema(
            stallApp({ extraAuth: { allowedEmailDomains: ['carnet-du-marche.example'] } }),
            {
              mode: 'spawn',
              env: gatewayEnv(gateway),
            }
          )
        )

        // THEN: each refuses, naming what is missing or in conflict
        expect(noGateway).toContain('SMS_GATEWAY_URL')
        expect(noCodes).toContain('SMS_ALLOWED_COUNTRY_CODES')
        expect(factorNoGateway).toContain('SMS_GATEWAY_URL')
        expect(beside).toContain('allowedEmailDomains')
        expect(beside).toContain('phone')
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-002: asking a code for a new number texts it one six-digit code with the app name, and confirming it makes an account with that number confirmed, no address and the default role, and opens its session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the order book on the operator's gateway
        await startServerWithSchema(stallApp(), { env: gatewayEnv(gateway) })
        const phone = await freshBrowser(browser, page)
        const before = await accountCount(executeQuery)

        // WHEN: Gaspard asks a code for his number
        const asked = await askCode(phone.request, GASPARD)

        // THEN: one text reaches his number, holding a code and the app's name
        expect(asked.status(), await asked.text()).toBe(200)
        const texts = gateway.received()
        expect(texts).toHaveLength(1)
        expect(texts[0]?.to).toBe(GASPARD)
        expect(texts[0]?.body).toContain(STALL_LABEL)
        expect(texts[0]?.authorization).toBe('Bearer gw-token-carnet-5d21')

        // WHEN: he gives the code
        const confirmed = await confirmCode(phone.request, GASPARD, lastCodeTo(gateway, GASPARD))

        // THEN: an account is made for his number, with no address, and he is signed in
        expect(confirmed.status(), await confirmed.text()).toBe(200)
        expect(await accountCount(executeQuery)).toBe(before + 1)
        const account = await sessionOf(phone.request)
        expect(account?.phoneNumber).toBe(GASPARD)
        expect(account?.phoneNumberVerified).toBe(true)
        expect(account?.email).toBeNull()
        expect(account?.role).toBe('member')
        expect((await phone.request.get('/api/tables/orders/records')).status()).toBe(200)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-003: a number that already belongs to an account signs in to that same account with a new code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: Gaspard made his account by phone on one browser
        await startServerWithSchema(stallApp(), { env: gatewayEnv(gateway) })
        const first = await freshBrowser(browser, page)
        expect((await askCode(first.request, GASPARD)).status()).toBe(200)
        expect(
          (await confirmCode(first.request, GASPARD, lastCodeTo(gateway, GASPARD))).status()
        ).toBe(200)
        const accountId = (await sessionOf(first.request))?.id
        const before = await accountCount(executeQuery)

        // WHEN: he signs in by phone on another browser (his first code is used, so a new one may be asked)
        const second = await freshBrowser(browser, page)
        expect((await askCode(second.request, GASPARD)).status()).toBe(200)
        const signedIn = await confirmCode(second.request, GASPARD, lastCodeTo(gateway, GASPARD))

        // THEN: it is the same account, and no other is made
        expect(signedIn.status()).toBe(200)
        expect((await sessionOf(second.request))?.id).toBe(accountId)
        expect(await accountCount(executeQuery)).toBe(before)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-004: a wrong code, a used code, a number with no pending code and the right code after three wrong tries all get the same 400 PHONE_CODE_INVALID answer, and none makes an account or a session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: a code texted to Gaspard
        await startServerWithSchema(stallApp(), { env: gatewayEnv(gateway) })
        const phone = await freshBrowser(browser, page)
        expect((await askCode(phone.request, GASPARD)).status()).toBe(200)
        const code = lastCodeTo(gateway, GASPARD)
        const before = await accountCount(executeQuery)

        // WHEN: a wrong code, then a number with no pending code
        const wrong = await confirmCode(phone.request, GASPARD, otherThan(code))
        const noPending = await confirmCode(phone.request, ROSALIE, code)
        // AND: two more wrong tries, then the right code
        await confirmCode(phone.request, GASPARD, otherThan(otherThan(code)))
        await confirmCode(phone.request, GASPARD, otherThan(otherThan(otherThan(code))))
        const rightAfterThree = await confirmCode(phone.request, GASPARD, code)

        // THEN: every answer is the same refusal
        const reference = await wrong.text()
        expect(wrong.status()).toBe(400)
        expect(reference).toContain('PHONE_CODE_INVALID')
        for (const answer of [noPending, rightAfterThree]) {
          expect(answer.status()).toBe(400)
          expect(await answer.text()).toBe(reference)
        }

        // AND: nothing was made
        expect(await accountCount(executeQuery)).toBe(before)
        expect(await sessionOf(phone.request)).toBeNull()

        // WHEN: a fresh code is used once, then given again
        expect((await askCode(phone.request, GASPARD)).status()).toBe(200)
        const fresh = lastCodeTo(gateway, GASPARD)
        expect((await confirmCode(phone.request, GASPARD, fresh)).status()).toBe(200)
        const other = await freshBrowser(browser, page)
        const reused = await confirmCode(other.request, GASPARD, fresh)

        // THEN: the used code gets the same refusal
        expect(reused.status()).toBe(400)
        expect(await reused.text()).toBe(reference)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-005: a code lives 5 minutes, on every app, and a code past them gets the same 400 answer as a wrong code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: a stall app signing in by texted code, and a wrong try for reference
        await startServerWithSchema(stallApp(), { env: gatewayEnv(gateway) })
        const phone = await freshBrowser(browser, page)
        expect((await askCode(phone.request, ROSALIE)).status()).toBe(200)
        const wrong = await confirmCode(
          phone.request,
          ROSALIE,
          otherThan(lastCodeTo(gateway, ROSALIE))
        )

        // WHEN: a code is texted to Gaspard
        expect((await askCode(phone.request, GASPARD)).status()).toBe(200)
        const code = lastCodeTo(gateway, GASPARD)

        // THEN: it is kept for 5 minutes exactly
        expect(await lastCodeLifetimeMs(executeQuery)).toBe(5 * 60 * 1000)

        // WHEN: those 5 minutes run out before he gives it
        await expireLastCode(executeQuery)
        const late = await confirmCode(phone.request, GASPARD, code)

        // THEN: it is refused exactly as a wrong code is, and opens no session
        expect(late.status()).toBe(400)
        expect(await late.text()).toBe(await wrong.text())
        expect(await sessionOf(phone.request)).toBeNull()
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-006: with sign-up closed, asking a code for a number with no account gets the same answer as for a known number and texts nothing, while the known number receives its code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: sign-up open long enough for Gaspard to join
        const app = stallApp({ allowSignUp: true })
        await startServerWithSchema(app, { env: gatewayEnv(gateway) })
        const gaspard = await freshBrowser(browser, page)
        expect((await askCode(gaspard.request, GASPARD)).status()).toBe(200)
        expect(
          (await confirmCode(gaspard.request, GASPARD, lastCodeTo(gateway, GASPARD))).status()
        ).toBe(200)

        // AND: the same app, now closed to new numbers, on the same store
        await startServerWithSchema(stallApp({ allowSignUp: false }), { env: gatewayEnv(gateway) })
        const sent = gateway.received().length
        const visitor = await freshBrowser(browser, page)

        // WHEN: a code is asked for Gaspard's number and for Rosalie's
        const known = await askCode(visitor.request, GASPARD)
        const unknown = await askCode(visitor.request, ROSALIE)

        // THEN: both get the same answer
        expect(unknown.status()).toBe(known.status())
        expect(await unknown.text()).toBe(await known.text())

        // AND: only Gaspard was texted
        const texted = gateway
          .received()
          .slice(sent)
          .map((message) => message.to)
        expect(texted).toEqual([GASPARD])
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-007: a number not in international form is refused with PHONE_NUMBER_INVALID and one outside the allowed calling codes with PHONE_NUMBER_NOT_ALLOWED, both 400 with nothing texted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: a gateway allowed to text French numbers only
        await startServerWithSchema(stallApp(), { env: gatewayEnv(gateway) })
        const visitor = await freshBrowser(browser, page)

        // WHEN: a local number and a number in the United States are asked
        const local = await askCode(visitor.request, '06 39 98 56 78')
        const abroad = await askCode(visitor.request, '+14155550123')

        // THEN: each is refused with its own reason, and nothing is texted
        expect(local.status()).toBe(400)
        expect(await local.text()).toContain('PHONE_NUMBER_INVALID')
        expect(abroad.status()).toBe(400)
        expect(await abroad.text()).toContain('PHONE_NUMBER_NOT_ALLOWED')
        expect(gateway.received()).toHaveLength(0)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-008: a second code asked for the same number from the same client address within a minute is refused with 429 TOO_MANY_CODES, and the gateway received one message',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: a code already asked for Gaspard
        await startServerWithSchema(stallApp(), {
          env: gatewayEnv(gateway),
          rateLimitWindowSeconds: 3600,
        })
        const visitor = await freshBrowser(browser, page)
        expect((await askCode(visitor.request, GASPARD)).status()).toBe(200)

        // WHEN: another is asked at once from the same place
        const again = await askCode(visitor.request, GASPARD)

        // THEN: it is refused, and only one text went out
        expect(again.status()).toBe(429)
        expect(await again.text()).toContain('TOO_MANY_CODES')
        expect(gateway.received()).toHaveLength(1)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-009: the password routes by phone number answer 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the phone way in, with a positive control that the plugin is mounted
        await startServerWithSchema(stallApp(), { env: gatewayEnv(gateway) })
        const visitor = await freshBrowser(browser, page)
        expect((await askCode(visitor.request, GASPARD)).status()).toBe(200)

        // WHEN: the three password routes by number are called
        const signIn = await visitor.request.post('/api/auth/sign-in/phone-number', {
          data: { phoneNumber: GASPARD, password: 'Marche-Couvert-2026' },
        })
        const askReset = await visitor.request.post(
          '/api/auth/phone-number/request-password-reset',
          {
            data: { phoneNumber: GASPARD },
          }
        )
        const reset = await visitor.request.post('/api/auth/phone-number/reset-password', {
          data: { phoneNumber: GASPARD, otp: '123456', newPassword: 'Marche-Couvert-2026' },
        })

        // THEN: none of them exists
        expect(signIn.status()).toBe(404)
        expect(askReset.status()).toBe(404)
        expect(reset.status()).toBe(404)
        expect(gateway.received()).toHaveLength(1)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-010: a signed-in member confirms a number on her account, recorded in the audit log as her act without the number, and a number already confirmed on another account is refused with 409 PHONE_NUMBER_UNAVAILABLE after the right code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: Gaspard's account by phone, and Armelle signed in with her password
        await startServerWithSchema(stallApp(), { env: gatewayEnv(gateway), adminBootstrap: ODILE })
        const gaspard = await freshBrowser(browser, page)
        expect((await askCode(gaspard.request, GASPARD)).status()).toBe(200)
        expect(
          (await confirmCode(gaspard.request, GASPARD, lastCodeTo(gateway, GASPARD))).status()
        ).toBe(200)
        const armelle = await armelleSignedIn(browser, page)
        const armelleId = (await sessionOf(armelle.request))?.id

        // WHEN: Armelle confirms Rosalie's number as hers
        expect((await askCode(armelle.request, ROSALIE)).status()).toBe(200)
        const confirmed = await confirmCode(
          armelle.request,
          ROSALIE,
          lastCodeTo(gateway, ROSALIE),
          {
            updatePhoneNumber: true,
          }
        )

        // THEN: her account holds it, still her account
        expect(confirmed.status(), await confirmed.text()).toBe(200)
        const after = await sessionOf(armelle.request)
        expect(after?.id).toBe(armelleId)
        expect(after?.phoneNumber).toBe(ROSALIE)

        // AND: the audit log records it as her act, without the number
        const odile = await odileSignedIn(browser, page)
        const entries = await auditEntries(odile.request, 'user.phone.confirmed')
        expect(entries).toHaveLength(1)
        expect(entries[0]).toMatchObject({ actor: { id: armelleId } })
        expect(JSON.stringify(entries)).not.toContain('39985432')

        // WHEN: she then asks to take Gaspard's number, and gives its right code
        expect((await askCode(armelle.request, GASPARD)).status()).toBe(200)
        const taken = await confirmCode(armelle.request, GASPARD, lastCodeTo(gateway, GASPARD), {
          updatePhoneNumber: true,
        })

        // THEN: it is refused, and her number is unchanged
        expect(taken.status()).toBe(409)
        expect(await taken.text()).toContain('PHONE_NUMBER_UNAVAILABLE')
        expect((await sessionOf(armelle.request))?.phoneNumber).toBe(ROSALIE)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-011: with a texted second factor, a member with a confirmed number turns it on, and her next password sign-in asks for the second step, texts a code to her number, and opens her session when she gives it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the texted second factor, and Armelle with Rosalie's number confirmed
        await startServerWithSchema(stallApp({ extraAuth: { twoFactor: { phone: true } } }), {
          env: gatewayEnv(gateway),
        })
        const armelle = await armelleSignedIn(browser, page)
        expect((await askCode(armelle.request, ROSALIE)).status()).toBe(200)
        expect(
          (
            await confirmCode(armelle.request, ROSALIE, lastCodeTo(gateway, ROSALIE), {
              updatePhoneNumber: true,
            })
          ).status()
        ).toBe(200)

        // WHEN: she turns on the texted factor and confirms it with a texted code
        const enabled = await armelle.request.post('/api/auth/two-factor/enable', {
          data: { password: ARMELLE.password, method: 'phone' },
        })
        expect(enabled.status(), await enabled.text()).toBe(200)
        const sentBefore = gateway.received().length
        expect((await armelle.request.post('/api/auth/two-factor/send-otp')).status()).toBe(200)
        expect(gateway.received()).toHaveLength(sentBefore + 1)
        const turnedOn = await armelle.request.post('/api/auth/two-factor/verify-otp', {
          data: { code: lastCodeTo(gateway, ROSALIE) },
        })
        expect(turnedOn.status()).toBe(200)

        // AND: she signs in with her password on another browser
        const laptop = await freshBrowser(browser, page)
        const firstStep = await laptop.request.post('/api/auth/sign-in/email', {
          data: { email: ARMELLE.email, password: ARMELLE.password },
        })

        // THEN: the second step is asked, and no session is open yet
        expect(firstStep.status()).toBe(200)
        expect(
          ((await firstStep.json()) as { readonly twoFactorRedirect?: boolean }).twoFactorRedirect
        ).toBe(true)
        expect(await sessionOf(laptop.request)).toBeNull()

        // WHEN: she asks her code and gives it
        expect((await laptop.request.post('/api/auth/two-factor/send-otp')).status()).toBe(200)
        const secondStep = await laptop.request.post('/api/auth/two-factor/verify-otp', {
          data: { code: lastCodeTo(gateway, ROSALIE) },
        })

        // THEN: her session opens
        expect(secondStep.status()).toBe(200)
        expect((await sessionOf(laptop.request))?.phoneNumber).toBe(ROSALIE)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-012: under SOVRIUM_AUTH_SMS_PER_HOUR, the sign-in code past the hourly ceiling is refused with 429 and nothing more reaches the gateway',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the instance may send two sign-in texts an hour
        await startServerWithSchema(stallApp(), {
          env: gatewayEnv(gateway, { SOVRIUM_AUTH_SMS_PER_HOUR: '2' }),
          rateLimitWindowSeconds: 3600,
        })
        const visitor = await freshBrowser(browser, page)

        // WHEN: three numbers ask a code
        expect((await askCode(visitor.request, GASPARD)).status()).toBe(200)
        expect((await askCode(visitor.request, ROSALIE)).status()).toBe(200)
        const third = await askCode(visitor.request, '+33639982345')

        // THEN: the third is refused, and only two texts went out
        expect(third.status()).toBe(429)
        expect(gateway.received()).toHaveLength(2)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-013: neither the number nor the code appears in the audit log, and a gateway that fails answers 503 SMS_UNAVAILABLE without the number or the gateway token in the answer',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: Gaspard joined by phone
        await startServerWithSchema(stallApp(), { env: gatewayEnv(gateway), adminBootstrap: ODILE })
        const gaspard = await freshBrowser(browser, page)
        expect((await askCode(gaspard.request, GASPARD)).status()).toBe(200)
        const code = lastCodeTo(gateway, GASPARD)
        expect((await confirmCode(gaspard.request, GASPARD, code)).status()).toBe(200)

        // WHEN: Odile reads the whole audit log
        const odile = await odileSignedIn(browser, page)
        const log = await odile.request.get('/api/admin/audit-log')
        expect(log.status()).toBe(200)
        const text = await log.text()

        // THEN: neither the number nor the code is in it
        expect(text).not.toContain('39985678')
        expect(text).not.toContain(code)

        // WHEN: the gateway fails and Rosalie asks a code
        gateway.answer(500)
        const failed = await askCode(odile.request, ROSALIE)

        // THEN: the answer says the code could not be sent, and holds no secret
        expect(failed.status()).toBe(503)
        const body = await failed.text()
        expect(body).toContain('SMS_UNAVAILABLE')
        expect(body).not.toContain('39985432')
        expect(body).not.toContain('gw-token-carnet-5d21')
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-014: an app with neither a phone strategy nor a texted second factor answers 404 to the phone routes',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the order book with no phone way in, and a gateway configured anyway
        await startServerWithSchema(stallApp({ phoneStrategy: false }), {
          env: gatewayEnv(gateway),
        })
        const visitor = await freshBrowser(browser, page)

        // WHEN: a code is asked and confirmed
        const asked = await askCode(visitor.request, GASPARD)
        const confirmed = await confirmCode(visitor.request, GASPARD, '123456')

        // THEN: neither route exists, and nothing is texted
        expect(asked.status()).toBe(404)
        expect(confirmed.status()).toBe(404)
        expect(gateway.received()).toHaveLength(0)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    "API-AUTH-PHONE-015: confirming a number on an account from a session signed in longer ago than the fresh-session window is refused with 403 SESSION_NOT_FRESH without spending the code; from a fresh session the same code confirms it, and the account's address receives a notice that holds no number",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: Bérénice signed up with her address, a code texted to Rosalie's number,
        // then her session aged to two days (the fresh-session window is one day)
        await startServerWithSchema(stallApp(), { env: gatewayEnv(gateway) })
        const berenice = {
          name: 'Bérénice Lefort',
          email: mailpit.email('berenice'),
          password: 'Marche-Couvert-Berenice-7',
        }
        const laptop = await freshBrowser(browser, page)
        const signedUp = await laptop.request.post('/api/auth/sign-up/email', { data: berenice })
        expect(signedUp.status(), await signedUp.text()).toBe(200)
        expect((await askCode(laptop.request, ROSALIE)).status()).toBe(200)
        const code = lastCodeTo(gateway, ROSALIE)
        const id = (await sessionOf(laptop.request))?.id
        await executeQuery(
          `UPDATE auth.session SET created_at = NOW() - INTERVAL '2 days' WHERE user_id = $1`,
          [id]
        )

        // WHEN: that old session asks another code for the number
        const staleAsk = await askCode(laptop.request, ROSALIE)

        // THEN: it is refused for want of a recent sign-in
        // 403 OK: the caller is the signed-in owner of the account; this is the fresh-session refusal an address change answers, not an access check on someone else's resource
        expect(staleAsk.status()).toBe(403)
        expect(await staleAsk.text()).toContain('SESSION_NOT_FRESH')

        // WHEN: that old session confirms the number as hers
        const stale = await confirmCode(laptop.request, ROSALIE, code, { updatePhoneNumber: true })

        // THEN: it is refused for want of a recent sign-in, and the number is not hers
        // 403 OK: the caller is the signed-in owner of the account; this is the fresh-session refusal an address change answers, not an access check on someone else's resource
        expect(stale.status()).toBe(403)
        expect(await stale.text()).toContain('SESSION_NOT_FRESH')
        expect((await sessionOf(laptop.request))?.phoneNumber ?? null).toBeNull()

        // WHEN: she signs in again and gives the same code
        const phone = await freshBrowser(browser, page)
        const signedIn = await phone.request.post('/api/auth/sign-in/email', {
          data: { email: berenice.email, password: berenice.password },
        })
        expect(signedIn.status()).toBe(200)
        const confirmed = await confirmCode(phone.request, ROSALIE, code, {
          updatePhoneNumber: true,
        })

        // THEN: the number is hers
        expect(confirmed.status(), await confirmed.text()).toBe(200)
        expect((await sessionOf(phone.request))?.phoneNumber).toBe(ROSALIE)

        // AND: her address is told a number was added, without the number
        const notice = await mailpit.waitForEmail(
          (m) =>
            m.To.some((to) => to.Address === berenice.email) && /phone number/i.test(m.Subject),
          { timeout: 15_000 }
        )
        expect(notice.Subject).toBe(`A phone number was added to your ${STALL_LABEL} account`)
        expect(notice.Text).not.toContain('39985432')
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-016: a fourth code for one number within ten minutes is refused with 429 TOO_MANY_CODES whatever the client address asking, codes ended by wrong tries still count, and a code can be asked again once the oldest is ten minutes old',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the order book behind one trusted proxy, and Gaspard's number asked
        // a code from three different places
        await startServerWithSchema(stallApp(), {
          mode: 'spawn',
          env: gatewayEnv(gateway, { TRUSTED_PROXY_HOPS: '1' }),
          rateLimitWindowSeconds: 3600,
        })
        const visitor = await freshBrowser(browser, page)
        for (const place of ['198.51.100.21', '198.51.100.22', '198.51.100.23']) {
          const asked = await askCodeFrom(visitor.request, GASPARD, place)
          expect(asked.status(), `asked from ${place}`).toBe(200)
        }
        expect(gateway.received()).toHaveLength(3)

        // AND: three wrong codes end all three
        const sent = new Set(
          gateway.received().map((message) => message.body.match(/\b(\d{6})\b/)?.[1])
        )
        const wrong = ['111111', '222222', '333333', '444444'].filter((code) => !sent.has(code))
        for (const code of wrong.slice(0, 3)) {
          expect((await confirmCode(visitor.request, GASPARD, code)).status()).toBe(400)
        }

        // WHEN: a fourth place asks a code for the same number
        const fourth = await askCodeFrom(visitor.request, GASPARD, '198.51.100.24')

        // THEN: it is refused, and nothing more is texted
        expect(fourth.status()).toBe(429)
        expect(await fourth.text()).toContain('TOO_MANY_CODES')
        expect(gateway.received()).toHaveLength(3)

        // WHEN: the three codes are eleven minutes old
        await executeQuery(
          'UPDATE auth.phone_code SET created_at = created_at - 660000, expires_at = expires_at - 660000'
        )
        await executeQuery('UPDATE auth.phone_code_send SET created_at = created_at - 660000')

        // THEN: the number can be texted a code again
        expect((await askCodeFrom(visitor.request, GASPARD, '198.51.100.25')).status()).toBe(200)
        expect(gateway.received()).toHaveLength(4)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-017: SOVRIUM_AUTH_SMS_PER_HOUR=unlimited starts with no cap on sign-in texts, and a value of 0 refuses to start naming the variable',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: an operator who removes the cap
        // WHEN: the order book starts with it
        await startServerWithSchema(stallApp(), {
          env: gatewayEnv(gateway, { SOVRIUM_AUTH_SMS_PER_HOUR: 'unlimited' }),
        })

        // THEN: it serves sign-in codes
        const visitor = await freshBrowser(browser, page)
        expect((await askCode(visitor.request, GASPARD)).status()).toBe(200)
        expect(gateway.received()).toHaveLength(1)

        // WHEN: another operator writes a cap of zero
        const refusal = await bootRefusal(
          startServerWithSchema(stallApp(), {
            mode: 'spawn',
            env: gatewayEnv(gateway, { SOVRIUM_AUTH_SMS_PER_HOUR: '0' }),
          })
        )

        // THEN: the server refuses to start, naming the variable
        expect(refusal).toContain('SOVRIUM_AUTH_SMS_PER_HOUR')
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    "API-AUTH-PHONE-018: an automation on sign-up and sign-in whose HTTP step sends the account's address sends none for an account made by phone, and its runs hold no address",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      const frontDesk = await startReceiver()
      try {
        // GIVEN: the order book tells its front desk of every sign-up and sign-in
        await startServerWithSchema(
          {
            ...stallApp(),
            automations: [
              {
                name: 'front-desk',
                trigger: { type: 'auth' as const, events: ['signUp' as const, 'signIn' as const] },
                actions: [
                  {
                    name: 'tellFrontDesk',
                    type: 'http' as const,
                    operator: 'request' as const,
                    props: {
                      url: frontDesk.url,
                      method: 'POST' as const,
                      body: {
                        event: '{{trigger.data.event}}',
                        email: '{{trigger.data.user.email}}',
                        name: '{{trigger.data.user.name}}',
                      },
                    },
                  },
                ],
              },
            ],
          },
          { env: gatewayEnv(gateway) }
        )

        // WHEN: Gaspard joins by a texted code
        const gaspard = await freshBrowser(browser, page)
        expect((await askCode(gaspard.request, GASPARD)).status()).toBe(200)
        expect(
          (await confirmCode(gaspard.request, GASPARD, lastCodeTo(gateway, GASPARD))).status()
        ).toBe(200)

        // THEN: the front desk hears of his sign-up and sign-in, with no address
        await expect.poll(() => frontDesk.received().length, { timeout: 15_000 }).toBe(2)
        for (const post of frontDesk.received()) {
          expect(post.body).not.toContain('sovrium.invalid')
          expect(post.body).toContain('Member')
          const sentEmail = (JSON.parse(post.body) as { readonly email?: unknown }).email
          expect(sentEmail === '' || sentEmail === null || sentEmail === undefined).toBe(true)
        }

        // AND: the runs the console shows hold no address either
        const runs = await findAutomationRunsByName(executeQuery, 'front-desk')
        expect(runs).toHaveLength(2)
        for (const run of runs) {
          expect(JSON.stringify(run.triggerData)).not.toContain('sovrium.invalid')
        }
      } finally {
        await frontDesk.stop()
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-019: with the texted second factor on, turning on an authenticator answers new backup codes, and a backup code of the earlier set no longer finishes a sign-in while one of the new set does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the texted second factor on Armelle's account, Rosalie's number confirmed on it
        await startServerWithSchema(stallApp({ extraAuth: { twoFactor: { phone: true } } }), {
          env: gatewayEnv(gateway),
        })
        const armelle = await armelleSignedIn(browser, page)
        expect((await askCode(armelle.request, ROSALIE)).status()).toBe(200)
        expect(
          (
            await confirmCode(armelle.request, ROSALIE, lastCodeTo(gateway, ROSALIE), {
              updatePhoneNumber: true,
            })
          ).status()
        ).toBe(200)
        const texted = await armelle.request.post('/api/auth/two-factor/enable', {
          data: { password: ARMELLE.password, method: 'phone' },
        })
        expect(texted.status(), await texted.text()).toBe(200)
        const earlier = ((await texted.json()) as { readonly backupCodes: readonly string[] })
          .backupCodes
        expect(earlier.length).toBeGreaterThan(0)
        expect((await armelle.request.post('/api/auth/two-factor/send-otp')).status()).toBe(200)
        expect(
          (
            await armelle.request.post('/api/auth/two-factor/verify-otp', {
              data: { code: lastCodeTo(gateway, ROSALIE) },
            })
          ).status()
        ).toBe(200)

        // WHEN: she turns on an authenticator as well
        const authenticator = await armelle.request.post('/api/auth/two-factor/enable', {
          data: { password: ARMELLE.password },
        })

        // THEN: the answer holds a new set of backup codes, none of the earlier ones among them
        expect(authenticator.status(), await authenticator.text()).toBe(200)
        const current = (
          (await authenticator.json()) as { readonly backupCodes: readonly string[] }
        ).backupCodes
        expect(current.length).toBeGreaterThan(0)
        expect(current.filter((code) => earlier.includes(code))).toEqual([])

        // WHEN: she signs in with her password on another browser and gives a code of the earlier set
        const laptop = await freshBrowser(browser, page)
        const firstStep = await laptop.request.post('/api/auth/sign-in/email', {
          data: { email: ARMELLE.email, password: ARMELLE.password },
        })
        expect(
          ((await firstStep.json()) as { readonly twoFactorRedirect?: boolean }).twoFactorRedirect
        ).toBe(true)
        const stale = await laptop.request.post('/api/auth/two-factor/verify-backup-code', {
          data: { code: earlier[0] },
        })

        // THEN: the earlier code is refused and no session opens
        expect(stale.status()).toBe(401)
        expect(await sessionOf(laptop.request)).toBeNull()

        // WHEN: she gives a code of the new set instead
        const fresh = await laptop.request.post('/api/auth/two-factor/verify-backup-code', {
          data: { code: current[0] },
        })

        // THEN: her session opens
        expect(fresh.status()).toBe(200)
        expect((await sessionOf(laptop.request))?.phoneNumber).toBe(ROSALIE)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'API-AUTH-PHONE-REGRESSION: a person signs up and back in by texted code through the operator gateway, and the phone routes stay closed where the app does not open them',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, executeQuery, mailpit }) => {
      const gateway = await startSmsGateway()
      // A number of its own for each step, so no step spends another's limits.
      const ARMELLE_PHONE = '+33639985566'
      const NEWCOMER = '+33639982345'
      const LATECOMER = '+33639982233'
      const STRANGER = '+33639988899'
      const MARGUERITE = '+33639984455'
      try {
        await test.step('API-AUTH-PHONE-001: a phone road without its gateway, or an open phone sign-up beside allowedEmailDomains, refuses to start', async () => {
          // Spawned boots, first: none of them starts.
          const noGateway = await bootRefusal(startServerWithSchema(stallApp(), { mode: 'spawn' }))
          const noCodes = await bootRefusal(
            startServerWithSchema(stallApp(), {
              mode: 'spawn',
              env: { SMS_GATEWAY_URL: gateway.url, SMS_GATEWAY_TOKEN: 'gw-token-carnet-5d21' },
            })
          )
          const factorNoGateway = await bootRefusal(
            startServerWithSchema(
              stallApp({ phoneStrategy: false, extraAuth: { twoFactor: { phone: true } } }),
              { mode: 'spawn' }
            )
          )
          const beside = await bootRefusal(
            startServerWithSchema(
              stallApp({ extraAuth: { allowedEmailDomains: ['carnet-du-marche.example'] } }),
              { mode: 'spawn', env: gatewayEnv(gateway) }
            )
          )
          expect(noGateway).toContain('SMS_GATEWAY_URL')
          expect(noCodes).toContain('SMS_ALLOWED_COUNTRY_CODES')
          expect(factorNoGateway).toContain('SMS_GATEWAY_URL')
          expect(beside).toContain('allowedEmailDomains')
          expect(beside).toContain('phone')
        })

        await startServerWithSchema(stallApp({ extraAuth: { twoFactor: { phone: true } } }), {
          env: gatewayEnv(gateway),
          adminBootstrap: ODILE,
        })
        const phone = await freshBrowser(browser, page)
        let accountId: string | undefined

        await test.step('API-AUTH-PHONE-002: a new number joins by texted code', async () => {
          expect((await askCode(phone.request, GASPARD)).status()).toBe(200)
          expect(gateway.received().at(-1)?.body).toContain(STALL_LABEL)
          expect(
            (await confirmCode(phone.request, GASPARD, lastCodeTo(gateway, GASPARD))).status()
          ).toBe(200)
          const account = await sessionOf(phone.request)
          accountId = account?.id
          expect(account?.email).toBeNull()
          expect(account?.phoneNumberVerified).toBe(true)
          expect(account?.role).toBe('member')
        })

        await test.step('API-AUTH-PHONE-004: a wrong code is refused and makes nothing', async () => {
          const other = await freshBrowser(browser, page)
          const before = await accountCount(executeQuery)
          expect((await askCode(other.request, ROSALIE)).status()).toBe(200)
          const wrong = await confirmCode(
            other.request,
            ROSALIE,
            otherThan(lastCodeTo(gateway, ROSALIE))
          )
          expect(wrong.status()).toBe(400)
          expect(await wrong.text()).toContain('PHONE_CODE_INVALID')
          expect(await accountCount(executeQuery)).toBe(before)
        })

        await test.step('API-AUTH-PHONE-003: the same number signs back in to the same account', async () => {
          const again = await freshBrowser(browser, page)
          expect((await askCode(again.request, GASPARD)).status()).toBe(200)
          expect(
            (await confirmCode(again.request, GASPARD, lastCodeTo(gateway, GASPARD))).status()
          ).toBe(200)
          expect((await sessionOf(again.request))?.id).toBe(accountId)
        })

        await test.step('API-AUTH-PHONE-007: a national form and a number outside the calling codes are refused, nothing texted', async () => {
          const sent = gateway.received().length
          const local = await askCode(phone.request, '06 39 98 56 78')
          const abroad = await askCode(phone.request, '+14155550123')
          expect(local.status()).toBe(400)
          expect(await local.text()).toContain('PHONE_NUMBER_INVALID')
          expect(abroad.status()).toBe(400)
          expect(await abroad.text()).toContain('PHONE_NUMBER_NOT_ALLOWED')
          expect(gateway.received()).toHaveLength(sent)
        })

        await test.step('API-AUTH-PHONE-008: a second code for the same number from the same place within a minute is refused', async () => {
          const visitor = await freshBrowser(browser, page)
          expect((await askCode(visitor.request, NEWCOMER)).status()).toBe(200)
          const sent = gateway.received().length
          const again = await askCode(visitor.request, NEWCOMER)
          expect(again.status()).toBe(429)
          expect(await again.text()).toContain('TOO_MANY_CODES')
          expect(gateway.received()).toHaveLength(sent)
        })

        await test.step('API-AUTH-PHONE-009: no password route by number exists', async () => {
          const signIn = await phone.request.post('/api/auth/sign-in/phone-number', {
            data: { phoneNumber: GASPARD, password: 'Marche-Couvert-2026' },
          })
          expect(signIn.status()).toBe(404)
        })

        const armelle = await armelleSignedIn(browser, page)
        /** The backup codes answered with the texted second factor. */
        let earlierCodes: readonly string[] = []

        await test.step('API-AUTH-PHONE-010: a member confirms a number as her own act, and a number held by another account is refused after its right code', async () => {
          const armelleId = (await sessionOf(armelle.request))?.id
          expect((await askCode(armelle.request, ARMELLE_PHONE)).status()).toBe(200)
          const confirmed = await confirmCode(
            armelle.request,
            ARMELLE_PHONE,
            lastCodeTo(gateway, ARMELLE_PHONE),
            { updatePhoneNumber: true }
          )
          expect(confirmed.status()).toBe(200)
          expect((await sessionOf(armelle.request))?.phoneNumber).toBe(ARMELLE_PHONE)
          const odile = await odileSignedIn(browser, page)
          const entries = await auditEntries(odile.request, 'user.phone.confirmed')
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({ actor: { id: armelleId } })
          expect(JSON.stringify(entries)).not.toContain('39985566')
          expect((await askCode(armelle.request, GASPARD)).status()).toBe(200)
          const taken = await confirmCode(armelle.request, GASPARD, lastCodeTo(gateway, GASPARD), {
            updatePhoneNumber: true,
          })
          expect(taken.status()).toBe(409)
          expect(await taken.text()).toContain('PHONE_NUMBER_UNAVAILABLE')
          expect((await sessionOf(armelle.request))?.phoneNumber).toBe(ARMELLE_PHONE)
        })

        await test.step('API-AUTH-PHONE-011: a member turns on the texted second factor, and her next password sign-in finishes with a texted code', async () => {
          const enabled = await armelle.request.post('/api/auth/two-factor/enable', {
            data: { password: ARMELLE.password, method: 'phone' },
          })
          expect(enabled.status()).toBe(200)
          earlierCodes = ((await enabled.json()) as { readonly backupCodes: readonly string[] })
            .backupCodes
          expect((await armelle.request.post('/api/auth/two-factor/send-otp')).status()).toBe(200)
          const turnedOn = await armelle.request.post('/api/auth/two-factor/verify-otp', {
            data: { code: lastCodeTo(gateway, ARMELLE_PHONE) },
          })
          expect(turnedOn.status()).toBe(200)
          const laptop = await freshBrowser(browser, page)
          const firstStep = await laptop.request.post('/api/auth/sign-in/email', {
            data: { email: ARMELLE.email, password: ARMELLE.password },
          })
          expect(
            ((await firstStep.json()) as { readonly twoFactorRedirect?: boolean }).twoFactorRedirect
          ).toBe(true)
          expect(await sessionOf(laptop.request)).toBeNull()
          expect((await laptop.request.post('/api/auth/two-factor/send-otp')).status()).toBe(200)
          const secondStep = await laptop.request.post('/api/auth/two-factor/verify-otp', {
            data: { code: lastCodeTo(gateway, ARMELLE_PHONE) },
          })
          expect(secondStep.status()).toBe(200)
          expect((await sessionOf(laptop.request))?.phoneNumber).toBe(ARMELLE_PHONE)
        })

        await test.step('API-AUTH-PHONE-019: turning on an authenticator beside the texted factor answers new backup codes, and only the new set finishes a sign-in', async () => {
          const authenticator = await armelle.request.post('/api/auth/two-factor/enable', {
            data: { password: ARMELLE.password },
          })
          expect(authenticator.status(), await authenticator.text()).toBe(200)
          const { backupCodes } = (await authenticator.json()) as {
            readonly backupCodes: readonly string[]
          }
          expect(earlierCodes.length).toBeGreaterThan(0)
          expect(backupCodes.length).toBeGreaterThan(0)
          expect(backupCodes.filter((code) => earlierCodes.includes(code))).toEqual([])
          const laptop = await freshBrowser(browser, page)
          expect(
            (
              await laptop.request.post('/api/auth/sign-in/email', {
                data: { email: ARMELLE.email, password: ARMELLE.password },
              })
            ).status()
          ).toBe(200)
          const stale = await laptop.request.post('/api/auth/two-factor/verify-backup-code', {
            data: { code: earlierCodes[0] },
          })
          expect(stale.status()).toBe(401)
          expect(await sessionOf(laptop.request)).toBeNull()
          const fresh = await laptop.request.post('/api/auth/two-factor/verify-backup-code', {
            data: { code: backupCodes[0] },
          })
          expect(fresh.status()).toBe(200)
          expect((await sessionOf(laptop.request))?.phoneNumber).toBe(ARMELLE_PHONE)
        })

        await test.step('API-AUTH-PHONE-013: the audit log holds no number and no code, and a failing gateway answers 503 with no secret', async () => {
          const odile = await odileSignedIn(browser, page)
          const text = await (await odile.request.get('/api/admin/audit-log')).text()
          expect(text).not.toContain('39985678')
          expect(text).not.toContain('39985566')
          gateway.answer(500)
          const failed = await askCode(odile.request, LATECOMER)
          gateway.answer(200)
          expect(failed.status()).toBe(503)
          const body = await failed.text()
          expect(body).toContain('SMS_UNAVAILABLE')
          expect(body).not.toContain('39982233')
          expect(body).not.toContain('gw-token-carnet-5d21')
        })

        await test.step('API-AUTH-PHONE-015: confirming a number from a session older than the fresh-session window is refused without spending the code, and a fresh session confirms it with a notice to the address', async () => {
          const BERENICE_PHONE = '+33639982344'
          const berenice = {
            name: 'Bérénice Lefort',
            email: mailpit.email('berenice-regression'),
            password: 'Marche-Couvert-Berenice-7',
          }
          const laptop = await freshBrowser(browser, page)
          expect(
            (await laptop.request.post('/api/auth/sign-up/email', { data: berenice })).status()
          ).toBe(200)
          expect((await askCode(laptop.request, BERENICE_PHONE)).status()).toBe(200)
          const code = lastCodeTo(gateway, BERENICE_PHONE)
          await executeQuery(
            `UPDATE auth.session SET created_at = NOW() - INTERVAL '2 days' WHERE user_id = $1`,
            [(await sessionOf(laptop.request))?.id]
          )
          const staleAsk = await askCode(laptop.request, BERENICE_PHONE)
          // 403 OK: the caller is the signed-in owner of the account; this is the fresh-session refusal an address change answers
          expect(staleAsk.status()).toBe(403)
          expect(await staleAsk.text()).toContain('SESSION_NOT_FRESH')
          const stale = await confirmCode(laptop.request, BERENICE_PHONE, code, {
            updatePhoneNumber: true,
          })
          // 403 OK: the caller is the signed-in owner of the account; this is the fresh-session refusal an address change answers
          expect(stale.status()).toBe(403)
          expect(await stale.text()).toContain('SESSION_NOT_FRESH')
          const phone = await freshBrowser(browser, page)
          expect(
            (
              await phone.request.post('/api/auth/sign-in/email', {
                data: { email: berenice.email, password: berenice.password },
              })
            ).status()
          ).toBe(200)
          const confirmed = await confirmCode(phone.request, BERENICE_PHONE, code, {
            updatePhoneNumber: true,
          })
          expect(confirmed.status()).toBe(200)
          const notice = await mailpit.waitForEmail(
            (m) =>
              m.To.some((to) => to.Address === berenice.email) && /phone number/i.test(m.Subject),
            { timeout: 15_000 }
          )
          expect(notice.Subject).toBe(`A phone number was added to your ${STALL_LABEL} account`)
          expect(notice.Text).not.toContain('39982344')
        })

        await test.step("API-AUTH-PHONE-006: with sign-up closed, an unknown number gets the known number's answer and nothing is texted to it", async () => {
          // A reboot step on the same store: the same app, closed to new numbers.
          await startServerWithSchema(
            stallApp({ allowSignUp: false, extraAuth: { twoFactor: { phone: true } } }),
            { env: gatewayEnv(gateway), adminBootstrap: ODILE }
          )
          const sent = gateway.received().length
          const visitor = await freshBrowser(browser, page)
          const known = await askCode(visitor.request, ARMELLE_PHONE)
          const unknown = await askCode(visitor.request, STRANGER)
          expect(unknown.status()).toBe(known.status())
          expect(await unknown.text()).toBe(await known.text())
          // The known number is texted after the answer.
          await expect
            .poll(() =>
              gateway
                .received()
                .slice(sent)
                .map((message) => message.to)
            )
            .toEqual([ARMELLE_PHONE])
        })

        await test.step('API-AUTH-PHONE-012: past SOVRIUM_AUTH_SMS_PER_HOUR the next sign-in code is refused, and nothing more is texted', async () => {
          // A reboot step: an instance allowed two sign-in texts an hour.
          await startServerWithSchema(stallApp(), {
            env: gatewayEnv(gateway, { SOVRIUM_AUTH_SMS_PER_HOUR: '2' }),
            freshDatabase: true,
          })
          const sent = gateway.received().length
          const visitor = await freshBrowser(browser, page)
          expect((await askCode(visitor.request, GASPARD)).status()).toBe(200)
          expect((await askCode(visitor.request, ROSALIE)).status()).toBe(200)
          expect((await askCode(visitor.request, NEWCOMER)).status()).toBe(429)
          expect(gateway.received()).toHaveLength(sent + 2)
        })

        await test.step('API-AUTH-PHONE-016 and API-AUTH-PHONE-017: three codes per number in ten minutes from any place, on an instance with no hourly cap, and a cap of 0 refuses to start', async () => {
          // A reboot step: spawned behind one trusted proxy, the instance cap removed.
          await startServerWithSchema(stallApp(), {
            mode: 'spawn',
            env: gatewayEnv(gateway, {
              TRUSTED_PROXY_HOPS: '1',
              SOVRIUM_AUTH_SMS_PER_HOUR: 'unlimited',
            }),
            rateLimitWindowSeconds: 3600,
            freshDatabase: true,
          })
          const sent = gateway.received().length
          const visitor = await freshBrowser(browser, page)
          for (const place of ['198.51.100.21', '198.51.100.22', '198.51.100.23']) {
            expect((await askCodeFrom(visitor.request, STRANGER, place)).status()).toBe(200)
          }
          const fourth = await askCodeFrom(visitor.request, STRANGER, '198.51.100.24')
          expect(fourth.status()).toBe(429)
          expect(await fourth.text()).toContain('TOO_MANY_CODES')
          expect(gateway.received()).toHaveLength(sent + 3)
          await executeQuery(
            'UPDATE auth.phone_code SET created_at = created_at - 660000, expires_at = expires_at - 660000'
          )
          expect((await askCodeFrom(visitor.request, STRANGER, '198.51.100.25')).status()).toBe(200)
          const refusal = await bootRefusal(
            startServerWithSchema(stallApp(), {
              mode: 'spawn',
              env: gatewayEnv(gateway, { SOVRIUM_AUTH_SMS_PER_HOUR: '0' }),
            })
          )
          expect(refusal).toContain('SOVRIUM_AUTH_SMS_PER_HOUR')
        })

        await test.step('API-AUTH-PHONE-014: an app without the phone way in answers 404 to the phone routes', async () => {
          // A reboot step: the same order book, with no phone strategy and no texted factor.
          await startServerWithSchema(stallApp({ phoneStrategy: false }), {
            env: gatewayEnv(gateway),
            freshDatabase: true,
          })
          const sent = gateway.received().length
          const visitor = await freshBrowser(browser, page)
          expect((await askCode(visitor.request, GASPARD)).status()).toBe(404)
          expect(gateway.received()).toHaveLength(sent)
        })

        await test.step('API-AUTH-PHONE-018: an automation on sign-up and sign-in hands on no address for an account made by phone', async () => {
          // A reboot step: the order book telling its front desk of every sign-up and sign-in.
          const frontDesk = await startReceiver()
          try {
            await startServerWithSchema(
              {
                ...stallApp(),
                automations: [
                  {
                    name: 'front-desk',
                    trigger: {
                      type: 'auth' as const,
                      events: ['signUp' as const, 'signIn' as const],
                    },
                    actions: [
                      {
                        name: 'tellFrontDesk',
                        type: 'http' as const,
                        operator: 'request' as const,
                        props: {
                          url: frontDesk.url,
                          method: 'POST' as const,
                          body: { email: '{{trigger.data.user.email}}' },
                        },
                      },
                    ],
                  },
                ],
              },
              { env: gatewayEnv(gateway), freshDatabase: true }
            )
            const visitor = await freshBrowser(browser, page)
            expect((await askCode(visitor.request, LATECOMER)).status()).toBe(200)
            expect(
              (
                await confirmCode(visitor.request, LATECOMER, lastCodeTo(gateway, LATECOMER))
              ).status()
            ).toBe(200)
            await expect.poll(() => frontDesk.received().length, { timeout: 15_000 }).toBe(2)
            for (const post of frontDesk.received()) {
              expect(post.body).not.toContain('sovrium.invalid')
            }
            for (const run of await findAutomationRunsByName(executeQuery, 'front-desk')) {
              expect(JSON.stringify(run.triggerData)).not.toContain('sovrium.invalid')
            }
          } finally {
            await frontDesk.stop()
          }
        })

        await test.step("API-AUTH-PHONE-005: a code lives 5 minutes, and one past them gets the wrong code's answer", async () => {
          // A boot of its own, on a fresh store: the steps above spent this
          // place's hourly allowance of codes.
          await startServerWithSchema(stallApp(), {
            env: gatewayEnv(gateway),
            freshDatabase: true,
          })
          const late = await freshBrowser(browser, page)
          expect((await askCode(late.request, MARGUERITE)).status()).toBe(200)
          const code = lastCodeTo(gateway, MARGUERITE)
          // One wrong try first, for the answer an expired code must match.
          const wrong = await confirmCode(late.request, MARGUERITE, otherThan(code))
          expect(await lastCodeLifetimeMs(executeQuery)).toBe(5 * 60 * 1000)
          await expireLastCode(executeQuery)
          const expired = await confirmCode(late.request, MARGUERITE, code)
          expect(expired.status()).toBe(400)
          expect(await expired.text()).toBe(await wrong.text())
          expect(await sessionOf(late.request)).toBeNull()
        })
      } finally {
        await gateway.stop()
      }
    }
  )
})
