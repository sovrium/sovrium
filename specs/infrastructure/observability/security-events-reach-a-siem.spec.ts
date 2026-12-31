/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createSocket as createUdpSocket } from 'node:dgram'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import { createTelemetryCollector, type TelemetryCollector } from '@/specs/fixtures/telemetry'

/**
 * E2E specs for security events streamed to the operator's SIEM
 *
 * User Story: US-INFRASTRUCTURE-OBSERVABILITY-SECURITY-EVENTS
 * Source: docs/user-stories/as-developer/infrastructure/observability.md
 * Schema: src/domain/models/process-env/telemetry/security-events.ts
 *
 * The destinations are read at start, so every boot is spawned; the file
 * stays in the default spawn mode for that reason. The OTLP destination is the
 * shared in-spec collector; the syslog destination is a TCP listener opened
 * here, which reads octet-counted RFC 5424 frames.
 */

/** Events are queued and sent in the background, so allow a generous window. */
const DELIVERY_MS = 15_000

const booksApp = {
  name: 'atelier-books',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [
    {
      name: 'ledger',
      fields: [{ name: 'entry', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
  ],
} as const

const PAUL = {
  name: 'Paul Comptable',
  email: 'paul@atelier-books.example',
  password: 'Paul-Ledger-Secret-2026!',
} as const
const WRONG_PASSWORD = 'Not-Pauls-Password-7!'

const OPERATOR = {
  name: 'Adèle Robert',
  email: 'adele.robert@atelier-books.example',
  password: 'Mimosa-Rive-63!',
} as const

/** A TCP syslog listener that splits octet-counted frames (RFC 6587). */
const openSyslogListener = async (): Promise<{
  readonly port: number
  readonly messages: () => readonly string[]
  readonly close: () => Promise<void>
}> => {
  const frames: string[] = []
  const sockets = new Set<Socket>()
  const server: Server = createServer((socket) => {
    sockets.add(socket)
    let buffer = Buffer.alloc(0)
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        const space = buffer.indexOf(0x20)
        if (space === -1) return
        const length = Number(buffer.subarray(0, space).toString('ascii'))
        if (!Number.isInteger(length) || buffer.length < space + 1 + length) return
        frames.push(buffer.subarray(space + 1, space + 1 + length).toString('utf8'))
        buffer = buffer.subarray(space + 1 + length)
      }
    })
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    messages: () => [...frames],
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/** Every OTLP body the collector received on the security-events path. */
const otlpBodies = (collector: TelemetryCollector): readonly string[] =>
  collector.requests.filter((r) => r.path === '/siem/v1/logs').map((r) => r.body)

/** How many OTLP log records the collector received whose body is the event `name`. */
const otlpRecordsNamed = (collector: TelemetryCollector, name: string): number =>
  otlpBodies(collector)
    .flatMap((body) => {
      const parsed = JSON.parse(body) as {
        readonly resourceLogs?: ReadonlyArray<{
          readonly scopeLogs?: ReadonlyArray<{
            readonly logRecords?: ReadonlyArray<{
              readonly body?: { readonly stringValue?: string }
            }>
          }>
        }>
      }
      return (parsed.resourceLogs ?? []).flatMap((resource) =>
        (resource.scopeLogs ?? []).flatMap((scope) => scope.logRecords ?? [])
      )
    })
    .filter((record) => record.body?.stringValue === name).length

/** Sign Paul in with a wrong password, then with his own. */
const failThenSucceed = async (request: {
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
}) => {
  const failed = await request.post('/api/auth/sign-in/email', {
    data: { email: PAUL.email, password: WRONG_PASSWORD },
  })
  expect(failed.status()).toBe(401)
  const succeeded = await request.post('/api/auth/sign-in/email', {
    data: { email: PAUL.email, password: PAUL.password },
  })
  expect(succeeded.status()).toBe(200)
}

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-SECURITY-EVENTS: Security events reach a SIEM', () => {
  test(
    'OBS-SECURITY-EVENT-001: with an OTLP endpoint set, a failed and a successful password sign-in each reach it as one record naming the event, the outcome, the account and the client address, and no record holds the password',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: the books, whose security events go to the operator's collector
      const collector = await createTelemetryCollector()
      try {
        await startServerWithSchema(booksApp, {
          mode: 'spawn',
          env: {
            SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs`,
            SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS: 'authorization=Bearer siem-ingest-token',
          },
        })
        await signUp(PAUL)
        await request.post('/api/auth/sign-out')

        // WHEN: Paul mistypes his password, then signs in
        await failThenSucceed(request)

        // THEN: the collector receives a failure and a success, each naming Paul
        // and the client address
        await expect
          .poll(() => otlpBodies(collector).join('\n'), { timeout: DELIVERY_MS })
          .toContain('auth.sign_in.succeeded')
        const all = otlpBodies(collector).join('\n')
        expect(all).toContain('auth.sign_in.failed')
        expect(all).toContain(PAUL.email)
        expect(all).toContain('failure')
        expect(all).toContain('success')
        expect(all).toMatch(/127\.0\.0\.1|::1/)

        // AND: the destination's own header is sent, and no record holds a password
        const sent = collector.requests.find((r) => r.path === '/siem/v1/logs')
        expect(sent?.headers['authorization']).toBe('Bearer siem-ingest-token')
        expect(all).not.toContain(PAUL.password)
        expect(all).not.toContain(WRONG_PASSWORD)
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'OBS-SECURITY-EVENT-002: with a syslog destination on TCP, the same sign-ins reach it as octet-counted RFC 5424 messages of facility authpriv, notice for the success and warning for the failure, with the event as message id',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: the books, whose security events go to the operator's syslog
      const syslog = await openSyslogListener()
      try {
        await startServerWithSchema(booksApp, {
          mode: 'spawn',
          env: { SOVRIUM_SECURITY_EVENTS_SYSLOG: `tcp://127.0.0.1:${syslog.port}` },
        })
        await signUp(PAUL)
        await request.post('/api/auth/sign-out')

        // WHEN: Paul mistypes his password, then signs in
        await failThenSucceed(request)

        // THEN: two RFC 5424 messages arrive: authpriv (10) × 8 + warning (4) = 84
        // for the failure, + notice (5) = 85 for the success, app sovrium, the
        // event as message id
        const find = (msgid: string) =>
          syslog
            .messages()
            .find((m) => new RegExp(`^<\\d+>1 \\S+ \\S+ sovrium \\S+ ${msgid} `).test(m))
        await expect
          .poll(() => find('auth.sign_in.succeeded'), { timeout: DELIVERY_MS })
          .toBeDefined()
        const succeeded = find('auth.sign_in.succeeded')!
        const failed = find('auth.sign_in.failed')
        expect(succeeded.startsWith('<85>1 ')).toBe(true)
        expect(failed?.startsWith('<84>1 ')).toBe(true)
        expect(succeeded).toContain(PAUL.email)

        // AND: no message holds a password
        const all = syslog.messages().join('\n')
        expect(all).not.toContain(PAUL.password)
        expect(all).not.toContain(WRONG_PASSWORD)
      } finally {
        await syslog.close()
      }
    }
  )

  test(
    'OBS-SECURITY-EVENT-003: an administrator banning an account and a person creating an API key each reach the SIEM as an event, and no event holds the key, a session id or a cookie',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the books with their administrator, sending events to the collector
      const collector = await createTelemetryCollector()
      try {
        await startServerWithSchema(booksApp, {
          mode: 'spawn',
          adminBootstrap: OPERATOR,
          env: { SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs` },
        })
        await signUp(PAUL)
        await signIn({ email: PAUL.email, password: PAUL.password })

        // WHEN: Paul creates a key for his export script
        const created = await page.request.post('/api/auth/api-key/create', {
          data: { name: 'Month-end export' },
        })
        expect(created.status()).toBe(200)
        const key = ((await created.json()) as { readonly key: string }).key
        const sessions = await executeQuery(
          'SELECT s.token FROM auth."session" s JOIN auth."user" u ON u.id = s.user_id WHERE u.email = $1',
          [PAUL.email]
        )
        const sessionTokens = (sessions.rows as ReadonlyArray<{ readonly token: string }>).map(
          (row) => row.token
        )

        // AND: the administrator bans him
        await page.goto('/')
        const adele = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })
        expect(
          (
            await adele.post('/api/auth/sign-in/email', {
              data: { email: OPERATOR.email, password: OPERATOR.password },
            })
          ).status()
        ).toBe(200)
        const paulId = (
          (await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [PAUL.email]))
            .rows[0] as { readonly id: string }
        ).id
        expect(
          (
            await adele.post('/api/auth/admin/ban-user', {
              data: { userId: paulId, banReason: 'Left the workshop' },
            })
          ).status()
        ).toBe(200)

        // THEN: both events reach the collector
        await expect
          .poll(() => otlpBodies(collector).join('\n'), { timeout: DELIVERY_MS })
          .toContain('user.banned')
        const all = otlpBodies(collector).join('\n')
        expect(all).toContain('auth.api_key.created')

        // AND: none holds the key, a session token or a cookie
        expect(all).not.toContain(key)
        for (const token of sessionTokens) expect(all).not.toContain(token)
        expect(all.toLowerCase()).not.toContain('set-cookie')
        expect(all).not.toContain('better-auth.session_token')
        await adele.dispose()
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'OBS-SECURITY-EVENT-004: a destination that does not answer delays no sign-in, and a destination that cannot be read refuses to start naming the variable but never the header values or password it carries',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: a syslog destination on a port where nothing listens
      const silent = await openSyslogListener()
      const deadPort = silent.port
      await silent.close()
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        env: { SOVRIUM_SECURITY_EVENTS_SYSLOG: `tcp://127.0.0.1:${deadPort}` },
      })
      await signUp(PAUL)
      await request.post('/api/auth/sign-out')

      // WHEN: Paul signs in ten times in a row
      const started = Date.now()
      for (let attempt = 0; attempt < 10; attempt++) {
        const signedIn = await request.post('/api/auth/sign-in/email', {
          data: { email: PAUL.email, password: PAUL.password },
        })
        expect(signedIn.status()).toBe(200)
        await request.post('/api/auth/sign-out')
      }

      // THEN: none waited on the silent destination
      expect(Date.now() - started).toBeLessThan(10_000)

      // WHEN: the destinations cannot be read
      const refusalOf = (env: Record<string, string>) =>
        startServerWithSchema(booksApp, { mode: 'spawn', env, freshDatabase: true }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
      const badSyslog = await refusalOf({
        SOVRIUM_SECURITY_EVENTS_SYSLOG: 'tls://ops:hunter2@siem.atelier-books.example',
      })
      const badHeaders = await refusalOf({
        SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: 'https://otel.atelier-books.example/v1/logs',
        SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS: 'authorization=Bearer s3cr3t-ingest,=orphan',
      })

      // THEN: each refuses to start, naming its variable and never its secret
      expect(badSyslog).toContain('SOVRIUM_SECURITY_EVENTS_SYSLOG')
      expect(badSyslog).not.toContain('hunter2')
      expect(badHeaders).toContain('SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS')
      expect(badHeaders).not.toContain('s3cr3t-ingest')
    }
  )

  test(
    'OBS-SECURITY-EVENT-005: a udp destination named by its hostname receives the sign-ins as RFC 5424 messages, as the same destination named by its address does',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: the operator's SIEM listening for syslog datagrams on both
      // address families, so the name resolves to it whichever comes first
      const datagrams: string[] = []
      const listener = createUdpSocket({ type: 'udp6', ipv6Only: false })
      listener.on('message', (message) => datagrams.push(message.toString('utf8')))
      await new Promise<void>((resolve) => listener.bind(0, '::', resolve))
      const port = listener.address().port
      try {
        // AND: the books, whose security events go to the SIEM by its host name
        await startServerWithSchema(booksApp, {
          mode: 'spawn',
          env: { SOVRIUM_SECURITY_EVENTS_SYSLOG: `udp://localhost:${port}` },
        })
        await signUp(PAUL)
        await request.post('/api/auth/sign-out')

        // WHEN: Paul mistypes his password, then signs in
        await failThenSucceed(request)

        // THEN: both reach the SIEM, one datagram each, as RFC 5424 authpriv messages
        await expect
          .poll(() => datagrams.find((m) => m.includes(' auth.sign_in.succeeded ')), {
            timeout: DELIVERY_MS,
          })
          .toMatch(/^<85>1 /)
        expect(datagrams.find((m) => m.includes(' auth.sign_in.failed '))).toMatch(/^<84>1 /)
        expect(datagrams.join('\n')).not.toContain(PAUL.password)
      } finally {
        listener.close()
      }
    }
  )

  test(
    'OBS-SECURITY-EVENT-006: a failed sign-in whose typed address holds a carriage return, a line feed and a null character reaches the syslog destination as one message with each of them escaped',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the books, sending their security events to the operator's syslog
      const syslog = await openSyslogListener()
      try {
        await startServerWithSchema(booksApp, {
          mode: 'spawn',
          env: { SOVRIUM_SECURITY_EVENTS_SYSLOG: `tcp://127.0.0.1:${syslog.port}` },
        })

        // WHEN: someone types an address carrying a line break, a forged
        // second message and a null character into the sign-in form
        const typed = `paul@atelier-books.example\r\n<85>1 - - sovrium - auth.sign_in.succeeded\u0000`
        const failed = await request.post('/api/auth/sign-in/email', {
          data: { email: typed, password: WRONG_PASSWORD },
        })
        expect(failed.ok()).toBe(false)

        // THEN: the failed sign-in arrives as one message
        const failedMessage = () =>
          syslog.messages().find((m) => / auth\.sign_in\.failed /.test(m) && m.includes('paul@'))
        await expect.poll(failedMessage, { timeout: DELIVERY_MS }).toBeDefined()

        // AND: no message holds a raw carriage return, line feed or null
        // character, and no success was ever reported
        for (const message of syslog.messages()) {
          for (const control of ['\r', '\n', '\u0000']) {
            expect(message.includes(control), JSON.stringify(control)).toBe(false)
          }
        }
        expect(syslog.messages().some((m) => m.includes(' auth.sign_in.succeeded '))).toBe(false)
      } finally {
        await syslog.close()
      }
    }
  )

  test(
    'OBS-SECURITY-EVENT-007: starting a two-factor enrolment sends no auth.two_factor.enabled event, and confirming it with a valid code sends exactly one',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: the books with an authenticator second factor, sending events
      // to the operator's collector, and Paul signed in
      const collector = await createTelemetryCollector()
      try {
        await startServerWithSchema(
          { ...booksApp, auth: { ...booksApp.auth, twoFactor: { issuer: 'Atelier Books' } } },
          {
            mode: 'spawn',
            env: { SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs` },
          }
        )
        await signUp(PAUL)
        await signIn({ email: PAUL.email, password: PAUL.password })
        const enabledEvents = () => otlpRecordsNamed(collector, 'auth.two_factor.enabled')

        // WHEN: he starts enrolling his authenticator app, then signs out
        // before confirming it
        const started = await page.request.post('/api/auth/two-factor/enable', {
          data: { password: PAUL.password },
        })
        expect(started.status()).toBe(200)
        const secret = ((await started.json()).totpURI as string).match(/secret=([A-Z2-7]+)/)?.[1]
        expect(secret).toBeDefined()
        await page.request.post('/api/auth/sign-out')
        // (the sign-out is streamed after the enrolment start, so once it has
        // arrived, an event the start sent would have arrived too)
        await expect
          .poll(() => otlpBodies(collector).join('\n'), { timeout: DELIVERY_MS })
          .toContain('auth.sign_out')

        // THEN: nothing says his second factor is on
        expect(enabledEvents()).toBe(0)

        // WHEN: he signs in again and confirms the first code of the app
        await signIn({ email: PAUL.email, password: PAUL.password })
        const confirmed = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: generateSync({ secret: secret! }) },
        })
        expect(confirmed.status()).toBe(200)

        // THEN: exactly one event says it is on
        await expect.poll(enabledEvents, { timeout: DELIVERY_MS }).toBe(1)
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'OBS-SECURITY-EVENT-REGRESSION: an operator receives the sign-ins of the books in her SIEM, and a destination she mistyped stops the start',
    { tag: '@regression' },
    async ({ request, page, startServerWithSchema, signUp, signIn }) => {
      const collector = await createTelemetryCollector()
      try {
        await startServerWithSchema(booksApp, {
          mode: 'spawn',
          env: { SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs` },
        })
        await signUp(PAUL)
        await request.post('/api/auth/sign-out')

        await test.step('OBS-SECURITY-EVENT-001: a failed and a successful sign-in reach the collector', async () => {
          await failThenSucceed(request)
          await expect
            .poll(() => otlpBodies(collector).join('\n'), { timeout: DELIVERY_MS })
            .toContain('auth.sign_in.succeeded')
          expect(otlpBodies(collector).join('\n')).not.toContain(PAUL.password)
        })

        await test.step('OBS-SECURITY-EVENT-003: an API key created reaches the collector, without the key', async () => {
          await signIn({ email: PAUL.email, password: PAUL.password })
          const created = await page.request.post('/api/auth/api-key/create', {
            data: { name: 'Month-end export' },
          })
          expect(created.status()).toBe(200)
          const key = ((await created.json()) as { readonly key: string }).key
          await expect
            .poll(() => otlpBodies(collector).join('\n'), { timeout: DELIVERY_MS })
            .toContain('auth.api_key.created')
          expect(otlpBodies(collector).join('\n')).not.toContain(key)
        })

        const syslog = await openSyslogListener()
        try {
          await test.step('OBS-SECURITY-EVENT-002: a sign-in reaches a TCP syslog as an RFC 5424 authpriv message', async () => {
            await startServerWithSchema(booksApp, {
              mode: 'spawn',
              env: { SOVRIUM_SECURITY_EVENTS_SYSLOG: `tcp://127.0.0.1:${syslog.port}` },
            })
            await request.post('/api/auth/sign-in/email', {
              data: { email: PAUL.email, password: PAUL.password },
            })
            await expect
              .poll(() => syslog.messages().find((m) => m.includes(' auth.sign_in.succeeded ')), {
                timeout: DELIVERY_MS,
              })
              .toMatch(/^<85>1 /)
          })

          await test.step('OBS-SECURITY-EVENT-006: a typed address with a line break reaches syslog as one escaped message', async () => {
            await request.post('/api/auth/sign-in/email', {
              data: {
                email: `paul@atelier-books.example\r\n<85>1 - - sovrium - forged\u0000`,
                password: WRONG_PASSWORD,
              },
            })
            await expect
              .poll(
                () =>
                  syslog
                    .messages()
                    .find((m) => / auth\.sign_in\.failed /.test(m) && m.includes('paul@')),
                { timeout: DELIVERY_MS }
              )
              .toBeDefined()
            for (const message of syslog.messages()) {
              for (const control of ['\r', '\n', '\u0000']) {
                expect(message.includes(control), JSON.stringify(control)).toBe(false)
              }
            }
          })
        } finally {
          await syslog.close()
        }

        await test.step('OBS-SECURITY-EVENT-005: a udp destination named by its host name receives the sign-ins', async () => {
          const datagrams: string[] = []
          const listener = createUdpSocket({ type: 'udp6', ipv6Only: false })
          listener.on('message', (message) => datagrams.push(message.toString('utf8')))
          await new Promise<void>((resolve) => listener.bind(0, '::', resolve))
          try {
            await startServerWithSchema(booksApp, {
              mode: 'spawn',
              env: { SOVRIUM_SECURITY_EVENTS_SYSLOG: `udp://localhost:${listener.address().port}` },
            })
            await request.post('/api/auth/sign-in/email', {
              data: { email: PAUL.email, password: PAUL.password },
            })
            await expect
              .poll(() => datagrams.find((m) => m.includes(' auth.sign_in.succeeded ')), {
                timeout: DELIVERY_MS,
              })
              .toMatch(/^<85>1 /)
          } finally {
            listener.close()
          }
        })

        await test.step('OBS-SECURITY-EVENT-007: two-factor is reported on when its enrolment is confirmed', async () => {
          await startServerWithSchema(
            { ...booksApp, auth: { ...booksApp.auth, twoFactor: { issuer: 'Atelier Books' } } },
            {
              mode: 'spawn',
              env: { SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs` },
            }
          )
          await signIn({ email: PAUL.email, password: PAUL.password })
          const before = otlpRecordsNamed(collector, 'auth.two_factor.enabled')
          const started = await page.request.post('/api/auth/two-factor/enable', {
            data: { password: PAUL.password },
          })
          expect(started.status()).toBe(200)
          const secret = ((await started.json()).totpURI as string).match(/secret=([A-Z2-7]+)/)?.[1]
          const confirmed = await page.request.post('/api/auth/two-factor/verify-totp', {
            data: { code: generateSync({ secret: secret! }) },
          })
          expect(confirmed.status()).toBe(200)
          await expect
            .poll(() => otlpRecordsNamed(collector, 'auth.two_factor.enabled'), {
              timeout: DELIVERY_MS,
            })
            .toBe(before + 1)
        })

        await test.step('OBS-SECURITY-EVENT-004: a mistyped destination refuses to start', async () => {
          const refusal = await startServerWithSchema(booksApp, {
            mode: 'spawn',
            freshDatabase: true,
            env: { SOVRIUM_SECURITY_EVENTS_SYSLOG: 'syslog.atelier-books.example:514' },
          }).then(
            () => undefined,
            (error: unknown) => (error instanceof Error ? error.message : String(error))
          )
          expect(refusal).toContain('SOVRIUM_SECURITY_EVENTS_SYSLOG')
        })
      } finally {
        await collector.close()
      }
    }
  )
})
