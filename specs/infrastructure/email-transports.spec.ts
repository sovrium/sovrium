/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, createHmac } from 'node:crypto'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { test, expect } from '@/specs/fixtures'
import type { MockApiRequest } from '@/specs/fixtures/mock-server'

/**
 * E2E Tests for the email transports
 *
 * Source: docs/user-stories/as-developer/infrastructure/email-transports.md
 * User Story: US-INFRASTRUCTURE-EMAIL-TRANSPORTS
 *
 * `EMAIL_PROVIDER` picks how outgoing email leaves the instance: SMTP (the
 * default), or the HTTP API of Brevo, Resend or Amazon SES. These specs point
 * `EMAIL_API_URL` at the mock server, so no request ever reaches a vendor and
 * no real credential exists anywhere: the mock records each request and the
 * spec asserts its wire shape against the vendor's public API reference.
 *
 * SES is the one transport whose authentication is computed, not copied: the
 * request is signed with AWS Signature Version 4. The spec does not trust the
 * header's SHAPE alone — it recomputes the signature from the recorded request
 * and the test secret, so a signer that hashes the wrong bytes fails here
 * rather than with a 403 in an operator's production.
 */

/** The sender every transport shares (`SMTP_FROM` / `SMTP_FROM_NAME`). */
const SENDER_ENV = {
  SMTP_FROM: 'bonjour@atelier-marceau.example',
  SMTP_FROM_NAME: 'Atelier Marceau',
} as const

/** AWS's documented example credentials — never valid against AWS. */
const SES_ACCESS_KEY_ID = 'AKIAIOSFODNN7EXAMPLE'
const SES_SECRET_ACCESS_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
const SES_REGION = 'eu-west-3'

/** An app whose webhook automation sends one order confirmation by email. */
const ORDER_CONFIRMATION_APP = {
  name: 'atelier-marceau',
  automations: [
    {
      name: 'order-confirmation',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'confirm',
          type: 'email' as const,
          operator: 'send' as const,
          props: {
            to: '{{trigger.data.email}}',
            subject: 'Votre commande {{trigger.data.order}} est confirmée',
            body: '<p>Bonjour {{trigger.data.name}}, votre reliure sera prête sous dix jours.</p>',
          },
        },
      ],
    },
  ],
}

/** The order the specs place, through the automation's webhook. */
const ORDER = { email: 'claire.dumas@example.com', name: 'Claire Dumas', order: 'R-1042' }

/** The path the mock records for a request sent to `EMAIL_API_URL` + `suffix`. */
const endsWithPath =
  (suffix: string) =>
  (recorded: MockApiRequest): boolean =>
    recorded.path.endsWith(suffix)

/** A header of a recorded request, whatever case the mock kept. */
const header = (recorded: MockApiRequest, name: string): string | undefined =>
  Object.entries(recorded.headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]

const sha256Hex = (value: string): string =>
  createHash('sha256').update(value, 'utf8').digest('hex')

const hmac = (key: Buffer | string, value: string): Buffer =>
  createHmac('sha256', key).update(value, 'utf8').digest()

/**
 * Recompute the AWS Signature Version 4 of a recorded request, from the
 * headers its `SignedHeaders` lists, exactly as AWS documents the algorithm.
 */
function expectedSesSignature(recorded: MockApiRequest, signedHeaders: string): string {
  const amzDate = header(recorded, 'x-amz-date') ?? ''
  const day = amzDate.slice(0, 8)
  const canonicalHeaders = signedHeaders
    .split(';')
    .map((name) => `${name}:${(header(recorded, name) ?? '').trim().replace(/\s+/g, ' ')}\n`)
    .join('')
  const canonicalRequest = [
    recorded.method,
    recorded.path,
    recorded.search.replace(/^\?/, ''),
    canonicalHeaders,
    signedHeaders,
    sha256Hex(recorded.rawBody),
  ].join('\n')
  const scope = `${day}/${SES_REGION}/ses/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${SES_SECRET_ACCESS_KEY}`, day), SES_REGION), 'ses'),
    'aws4_request'
  )
  return createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex')
}

/** The SMTP account the plaintext-relay specs configure. */
const SMTP_ACCOUNT = { SMTP_USER: 'atelier', SMTP_PASS: 'Reliure-SMTP-2026' } as const

/**
 * A mail relay that offers no STARTTLS — what a client meets when someone on
 * the path strips the upgrade from the server's greeting. It answers just
 * enough SMTP for a message to go through and records every line it receives.
 *
 * It listens on `0.0.0.0` and the server is pointed at `SMTP_HOST=0.0.0.0`: a
 * host that reaches this machine but is NOT a loopback name, so the server
 * treats it as the remote relay it stands in for. A relay on `127.0.0.1` would
 * be exempt by design — a local mail catcher never needs TLS.
 */
interface PlaintextRelay {
  readonly port: number
  readonly lines: () => readonly string[]
  readonly close: () => Promise<void>
}

const relayReply = (line: string, startData: () => void): string => {
  const verb = line.split(' ')[0]?.toUpperCase() ?? ''
  if (verb === 'EHLO') return '250-relay.example.test\r\n250 AUTH PLAIN LOGIN\r\n'
  if (verb === 'HELO') return '250 relay.example.test\r\n'
  if (verb === 'AUTH') return '235 2.7.0 Authentication successful\r\n'
  if (verb === 'MAIL' || verb === 'RCPT' || verb === 'RSET' || verb === 'NOOP') return '250 OK\r\n'
  if (verb === 'DATA') {
    startData()
    return '354 End data with <CR><LF>.<CR><LF>\r\n'
  }
  if (verb === 'QUIT') return '221 Bye\r\n'
  return '502 Command not implemented\r\n'
}

async function startPlaintextRelay(): Promise<PlaintextRelay> {
  const received: string[] = []
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => sockets.delete(socket))
    let pending = ''
    let inData = false
    socket.write('220 relay.example.test ESMTP\r\n')
    socket.on('data', (chunk: Buffer) => {
      pending += chunk.toString('utf8')
      let end = pending.indexOf('\r\n')
      while (end !== -1) {
        const line = pending.slice(0, end)
        pending = pending.slice(end + 2)
        received.push(line)
        if (inData) {
          if (line === '.') {
            inData = false
            socket.write('250 2.0.0 Queued\r\n')
          }
        } else {
          socket.write(
            relayReply(line, () => {
              inData = true
            })
          )
        }
        end = pending.indexOf('\r\n')
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    lines: () => [...received],
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/** The relay's lines that start with an SMTP verb. */
const relayVerbs = (relay: PlaintextRelay, verb: string): readonly string[] =>
  relay.lines().filter((line) => line.toUpperCase().startsWith(verb))

test.describe('US-INFRASTRUCTURE-EMAIL-TRANSPORTS: Send Email Through SMTP, Brevo, Resend or Amazon SES', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-EMAIL-TRANSPORTS-001: should send an automation email through the Brevo API when EMAIL_PROVIDER is brevo',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An instance whose email leaves through Brevo, with SMTP still
      // configured beside it — the selector, not the presence of a host, decides
      await mockServer.seedResponse(
        'brevo/smtp/email',
        { messageId: '<202610061015.1@smtp-relay.example>' },
        201
      )
      await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
        env: {
          ...SENDER_ENV,
          EMAIL_PROVIDER: 'brevo',
          BREVO_API_KEY: 'xkeysib-test-0123456789abcdef',
          EMAIL_API_URL: mockServer.getApiUrl('brevo'),
        },
      })
      await createAuthenticatedAdmin()

      // WHEN: A customer's order triggers the confirmation email
      const response = await request.post('/api/automations/order-confirmation/webhook', {
        data: ORDER,
      })
      expect(response.status()).toBe(200)

      // THEN: Brevo's transactional endpoint receives one request, keyed with
      // the API key in the `api-key` header
      const sent = await mockServer.waitForApiRequest(endsWithPath('/brevo/smtp/email'))
      expect(sent.method).toBe('POST')
      expect(header(sent, 'api-key')).toBe('xkeysib-test-0123456789abcdef')
      expect(header(sent, 'content-type')).toMatch(/^application\/json/)

      // THEN: Its body is the message in Brevo's own fields
      expect(sent.body).toMatchObject({
        sender: { email: 'bonjour@atelier-marceau.example', name: 'Atelier Marceau' },
        to: [{ email: 'claire.dumas@example.com' }],
        subject: 'Votre commande R-1042 est confirmée',
      })
      expect((sent.body as { htmlContent?: string }).htmlContent).toContain(
        'Bonjour Claire Dumas, votre reliure sera prête sous dix jours.'
      )
    }
  )

  test(
    'APP-EMAIL-TRANSPORTS-002: should send an automation email through the Resend API when EMAIL_PROVIDER is resend',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An instance whose email leaves through Resend
      await mockServer.seedResponse('resend/emails', { id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' })
      await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
        env: {
          ...SENDER_ENV,
          EMAIL_PROVIDER: 'resend',
          RESEND_API_KEY: 're_test_0123456789abcdef',
          EMAIL_API_URL: mockServer.getApiUrl('resend'),
        },
      })
      await createAuthenticatedAdmin()

      // WHEN: A customer's order triggers the confirmation email
      const response = await request.post('/api/automations/order-confirmation/webhook', {
        data: ORDER,
      })
      expect(response.status()).toBe(200)

      // THEN: Resend's `/emails` endpoint receives one request, authenticated
      // with the API key as a bearer token
      const sent = await mockServer.waitForApiRequest(endsWithPath('/resend/emails'))
      expect(sent.method).toBe('POST')
      expect(header(sent, 'authorization')).toBe('Bearer re_test_0123456789abcdef')

      // THEN: The sender is one `Name <address>` string and the recipients a list
      expect(sent.body).toMatchObject({
        from: 'Atelier Marceau <bonjour@atelier-marceau.example>',
        to: ['claire.dumas@example.com'],
        subject: 'Votre commande R-1042 est confirmée',
      })
      expect((sent.body as { html?: string }).html).toContain('Bonjour Claire Dumas')
    }
  )

  test(
    'APP-EMAIL-TRANSPORTS-003: should send an automation email through the Amazon SES v2 API with a valid Signature Version 4 when EMAIL_PROVIDER is ses',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An instance whose email leaves through Amazon SES in Paris
      await mockServer.seedResponse('ses/v2/email/outbound-emails', {
        MessageId: '0102018f2b1c4e5a-1b2c3d4e-5f60-7182-93a4-b5c6d7e8f901-000000',
      })
      await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
        env: {
          ...SENDER_ENV,
          EMAIL_PROVIDER: 'ses',
          EMAIL_SES_REGION: SES_REGION,
          EMAIL_SES_ACCESS_KEY_ID: SES_ACCESS_KEY_ID,
          EMAIL_SES_SECRET_ACCESS_KEY: SES_SECRET_ACCESS_KEY,
          EMAIL_API_URL: mockServer.getApiUrl('ses'),
        },
      })
      await createAuthenticatedAdmin()

      // WHEN: A customer's order triggers the confirmation email
      const response = await request.post('/api/automations/order-confirmation/webhook', {
        data: ORDER,
      })
      expect(response.status()).toBe(200)

      // THEN: The SES v2 SendEmail endpoint receives one request
      const sent = await mockServer.waitForApiRequest(endsWithPath('/ses/v2/email/outbound-emails'))
      expect(sent.method).toBe('POST')

      // THEN: The message is a simple-content email in SES's own fields
      expect(sent.body).toMatchObject({
        Destination: { ToAddresses: ['claire.dumas@example.com'] },
        Content: {
          Simple: { Subject: { Data: 'Votre commande R-1042 est confirmée' } },
        },
      })
      expect((sent.body as { FromEmailAddress?: string }).FromEmailAddress).toContain(
        'bonjour@atelier-marceau.example'
      )
      expect(
        (sent.body as { Content: { Simple: { Body: { Html: { Data: string } } } } }).Content.Simple
          .Body.Html.Data
      ).toContain('Bonjour Claire Dumas')

      // THEN: It is signed with Signature Version 4 for the `ses` service in
      // the configured region, the date header and the host among the
      // signed headers
      const amzDate = header(sent, 'x-amz-date') ?? ''
      expect(amzDate).toMatch(/^\d{8}T\d{6}Z$/)
      const authorization = header(sent, 'authorization') ?? ''
      const parsed =
        /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/ses\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/.exec(
          authorization
        )
      expect(parsed, authorization).not.toBeNull()
      const [, keyId, day, region, signedHeaders, signature] = parsed ?? []
      expect(keyId).toBe(SES_ACCESS_KEY_ID)
      expect(day).toBe(amzDate.slice(0, 8))
      expect(region).toBe(SES_REGION)
      expect(signedHeaders?.split(';')).toEqual(expect.arrayContaining(['host', 'x-amz-date']))

      // THEN: The signature is the one AWS would compute for these exact
      // bytes — the secret never travels, so only a correct signer matches
      expect(signature).toBe(expectedSesSignature(sent, signedHeaders ?? ''))
      expect(authorization).not.toContain(SES_SECRET_ACCESS_KEY)
    }
  )

  test(
    'APP-EMAIL-TRANSPORTS-004: should keep sending through SMTP when EMAIL_PROVIDER is unset, even with an API key configured',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      mailpit,
    }) => {
      // GIVEN: An instance with SMTP configured (by the fixture) and a Brevo
      // key left in its environment for the Brevo connection — but no
      // EMAIL_PROVIDER
      await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
        env: {
          BREVO_API_KEY: 'xkeysib-test-0123456789abcdef',
          EMAIL_API_URL: mockServer.getApiUrl('brevo'),
        },
      })
      await createAuthenticatedAdmin()

      // WHEN: A customer's order triggers the confirmation email
      const recipient = mailpit.email('claire')
      const response = await request.post('/api/automations/order-confirmation/webhook', {
        data: { ...ORDER, email: recipient },
      })
      expect(response.status()).toBe(200)

      // THEN: It arrives over SMTP, unchanged
      const received = await mailpit.waitForEmail((e) => e.To[0]?.Address === recipient)
      expect(received.Subject).toBe('Votre commande R-1042 est confirmée')

      // THEN: No HTTP transport was called — a key alone never switches it
      const apiCalls = await mockServer.getApiRequests()
      expect(apiCalls.filter(endsWithPath('/smtp/email'))).toEqual([])
    }
  )

  test(
    'APP-EMAIL-TRANSPORTS-005: should send authentication emails such as a password reset through the selected transport',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, signUp, mockServer }) => {
      // GIVEN: An app with email-and-password sign-in, sending through Resend
      await mockServer.seedResponse('resend/emails', { id: '7f2c1a90-3b4d-4e5f-8a6b-1c2d3e4f5a6b' })
      await startServerWithSchema(
        {
          name: 'atelier-marceau',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            emailTemplates: {
              resetPassword: {
                subject: 'Réinitialiser votre mot de passe Atelier Marceau',
                text: 'Bonjour $name, choisissez un nouveau mot de passe : $url',
              },
            },
          },
        },
        {
          env: {
            ...SENDER_ENV,
            EMAIL_PROVIDER: 'resend',
            RESEND_API_KEY: 're_test_0123456789abcdef',
            EMAIL_API_URL: mockServer.getApiUrl('resend'),
          },
        }
      )
      await signUp({
        email: 'claire.dumas@example.com',
        password: 'Reliure-2026!',
        name: 'Claire Dumas',
      })

      // WHEN: Claire asks for a password reset
      const response = await page.request.post('/api/auth/request-password-reset', {
        data: { email: 'claire.dumas@example.com' },
      })
      expect(response.status()).toBe(200)

      // THEN: The reset email goes out through Resend with its template and a
      // working reset link — auth email takes the same road as automations
      const sent = await mockServer.waitForApiRequest(
        (recorded) =>
          recorded.path.endsWith('/resend/emails') &&
          JSON.stringify(recorded.body).includes('Réinitialiser')
      )
      expect(sent.body).toMatchObject({
        from: 'Atelier Marceau <bonjour@atelier-marceau.example>',
        to: ['claire.dumas@example.com'],
        subject: 'Réinitialiser votre mot de passe Atelier Marceau',
      })
      expect(JSON.stringify(sent.body)).toMatch(/reset-password|token=/)
    }
  )

  test(
    'APP-EMAIL-TRANSPORTS-006: should refuse to start when EMAIL_PROVIDER names an unknown transport or its credentials are missing',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An operator who mistyped the transport
      // WHEN: The server starts
      // THEN: Startup fails, naming the variable, the value and the accepted ones
      await expect(
        startServerWithSchema(ORDER_CONFIRMATION_APP, { env: { EMAIL_PROVIDER: 'postmark' } })
      ).rejects.toThrow(
        /EMAIL_PROVIDER[\s\S]*postmark[\s\S]*(smtp[\s\S]*brevo[\s\S]*resend[\s\S]*ses)/
      )

      // GIVEN: An operator who selected Brevo but set no key
      // WHEN: The server starts
      // THEN: Startup fails, naming the missing variable — rather than booting
      // and losing every email at the first send
      await expect(
        startServerWithSchema(ORDER_CONFIRMATION_APP, { env: { EMAIL_PROVIDER: 'brevo' } })
      ).rejects.toThrow(/BREVO_API_KEY/)

      // GIVEN: An operator who selected SES with a region but no credentials
      await expect(
        startServerWithSchema(ORDER_CONFIRMATION_APP, {
          env: { EMAIL_PROVIDER: 'ses', EMAIL_SES_REGION: SES_REGION },
        })
      ).rejects.toThrow(/EMAIL_SES_ACCESS_KEY_ID|EMAIL_SES_SECRET_ACCESS_KEY/)
    }
  )

  test(
    'APP-EMAIL-TRANSPORTS-007: should fail the email step with the provider status, never silently, when the API refuses the message',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An instance sending through Brevo, whose key Brevo rejects
      await mockServer.seedResponse(
        'brevo/smtp/email',
        { code: 'unauthorized', message: 'Key not found' },
        401
      )
      await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
        env: {
          ...SENDER_ENV,
          EMAIL_PROVIDER: 'brevo',
          BREVO_API_KEY: 'xkeysib-revoked',
          EMAIL_API_URL: mockServer.getApiUrl('brevo'),
        },
      })
      await createAuthenticatedAdmin()

      // WHEN: A customer's order triggers the confirmation email
      await request.post('/api/automations/order-confirmation/webhook', { data: ORDER })
      await mockServer.waitForApiRequest(endsWithPath('/brevo/smtp/email'))

      // THEN: The run is recorded as failed, its error naming the provider
      // and the status it answered — the operator sees why nothing arrived
      await expect(async () => {
        const runs = await request.get('/api/automations/order-confirmation/runs')
        expect(runs.status()).toBe(200)
        const text = JSON.stringify(await runs.json())
        expect(text).toMatch(/failed/)
        expect(text).toMatch(/Brevo[\s\S]*401|401[\s\S]*Brevo/)
        expect(text).not.toContain('xkeysib-revoked')
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'APP-EMAIL-TRANSPORTS-008: should never send the SMTP credentials or the message to a remote relay that offers no STARTTLS',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An instance sending through an SMTP relay on port 587 with
      // SMTP_SECURE unset — the default shape — whose greeting offers no
      // STARTTLS, as when the upgrade is stripped on the way
      const relay = await startPlaintextRelay()
      try {
        await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
          env: {
            ...SENDER_ENV,
            ...SMTP_ACCOUNT,
            SMTP_HOST: '0.0.0.0',
            SMTP_PORT: String(relay.port),
            SMTP_SECURE: '',
            SMTP_ALLOW_PLAINTEXT: '',
          },
        })
        await createAuthenticatedAdmin()

        // WHEN: A customer's order triggers the confirmation email
        const response = await request.post('/api/automations/order-confirmation/webhook', {
          data: ORDER,
        })
        // A synchronous webhook whose email step fails answers 500 (the same
        // contract specs/automations/actions/email.spec.ts pins): the send was
        // refused, not lost silently
        expect(response.status()).toBe(500)

        // THEN: The server did reach the relay — the control that keeps the
        // absences below from passing on a send that never happened
        await expect
          .poll(() => relayVerbs(relay, 'EHLO').length, { timeout: 15_000 })
          .toBeGreaterThan(0)
        await new Promise((resolve) => setTimeout(resolve, 1500))

        // AND: It stopped there: no AUTH carrying the account in clear text,
        // and no message handed over in clear text either
        expect(relayVerbs(relay, 'AUTH'), relay.lines().join('\n')).toEqual([])
        expect(relayVerbs(relay, 'MAIL'), relay.lines().join('\n')).toEqual([])
        const encodedPassword = Buffer.from(SMTP_ACCOUNT.SMTP_PASS).toString('base64')
        expect(relay.lines().join('\n')).not.toContain(encodedPassword)
      } finally {
        await relay.close()
      }
    }
  )

  test(
    'APP-EMAIL-TRANSPORTS-009: should send over a plaintext relay only when SMTP_ALLOW_PLAINTEXT is 1 or true',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The same relay, and an operator who accepts clear text on
      // purpose — a relay on a private network they control
      const relay = await startPlaintextRelay()
      try {
        await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
          env: {
            ...SENDER_ENV,
            ...SMTP_ACCOUNT,
            SMTP_HOST: '0.0.0.0',
            SMTP_PORT: String(relay.port),
            SMTP_SECURE: '',
            SMTP_ALLOW_PLAINTEXT: '1',
          },
        })
        await createAuthenticatedAdmin()

        // WHEN: A customer's order triggers the confirmation email
        const response = await request.post('/api/automations/order-confirmation/webhook', {
          data: ORDER,
        })
        expect(response.status()).toBe(200)

        // THEN: The message goes through: the account authenticates and the
        // relay is handed the order confirmation for Claire
        await expect
          .poll(() => relayVerbs(relay, 'DATA').length, { timeout: 15_000 })
          .toBeGreaterThan(0)
        expect(relayVerbs(relay, 'AUTH').length).toBeGreaterThan(0)
        expect(relayVerbs(relay, 'RCPT').join('\n')).toContain(ORDER.email)
      } finally {
        await relay.close()
      }
    }
  )

  test(
    'APP-EMAIL-TRANSPORTS-010: should refuse to start when SMTP_ALLOW_PLAINTEXT holds anything but 1, true or nothing',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An operator who wrote the opt-out as a word the server does not
      // read — `0` meant as "off" would otherwise be taken either way
      for (const value of ['yes', '0', 'false']) {
        // WHEN: The server starts
        // THEN: Startup fails, naming the variable and the value it refused
        await expect(
          startServerWithSchema(ORDER_CONFIRMATION_APP, {
            env: { SMTP_HOST: 'smtp.example.com', SMTP_ALLOW_PLAINTEXT: value },
          })
        ).rejects.toThrow(new RegExp(`SMTP_ALLOW_PLAINTEXT[\\s\\S]*"${value}"`))
      }
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-EMAIL-TRANSPORTS-REGRESSION: an operator moves outgoing email from SMTP to Brevo, Resend and SES, and a misconfiguration refuses to boot',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      startServerWithSchema,
      signUp,
      mockServer,
      mailpit,
    }) => {
      const placeOrder = async (email: string) => {
        const response = await request.post('/api/automations/order-confirmation/webhook', {
          data: { ...ORDER, email },
        })
        expect(response.status()).toBe(200)
      }

      await test.step('APP-EMAIL-TRANSPORTS-004: SMTP stays the default even with an API key set', async () => {
        await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
          env: { BREVO_API_KEY: 'xkeysib-test-0123456789abcdef' },
        })
        await createAuthenticatedAdmin()
        const recipient = mailpit.email('claire-regression')
        await placeOrder(recipient)
        const received = await mailpit.waitForEmail((e) => e.To[0]?.Address === recipient)
        expect(received.Subject).toBe('Votre commande R-1042 est confirmée')
      })

      await test.step('APP-EMAIL-TRANSPORTS-001: Brevo receives the message with its api-key header', async () => {
        await mockServer.seedResponse(
          'brevo/smtp/email',
          { messageId: '<1@smtp-relay.example>' },
          201
        )
        await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
          env: {
            ...SENDER_ENV,
            EMAIL_PROVIDER: 'brevo',
            BREVO_API_KEY: 'xkeysib-test-0123456789abcdef',
            EMAIL_API_URL: mockServer.getApiUrl('brevo'),
          },
        })
        await createAuthenticatedAdmin()
        await placeOrder(ORDER.email)
        const sent = await mockServer.waitForApiRequest(endsWithPath('/brevo/smtp/email'))
        expect(header(sent, 'api-key')).toBe('xkeysib-test-0123456789abcdef')
        expect(sent.body).toMatchObject({ to: [{ email: ORDER.email }] })
      })

      await test.step('APP-EMAIL-TRANSPORTS-002: Resend receives the message with a bearer key', async () => {
        await mockServer.seedResponse('resend/emails', {
          id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
        })
        await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
          env: {
            ...SENDER_ENV,
            EMAIL_PROVIDER: 'resend',
            RESEND_API_KEY: 're_test_0123456789abcdef',
            EMAIL_API_URL: mockServer.getApiUrl('resend'),
          },
        })
        await createAuthenticatedAdmin()
        await placeOrder(ORDER.email)
        const sent = await mockServer.waitForApiRequest(endsWithPath('/resend/emails'))
        expect(header(sent, 'authorization')).toBe('Bearer re_test_0123456789abcdef')
        expect(sent.body).toMatchObject({
          from: 'Atelier Marceau <bonjour@atelier-marceau.example>',
        })
      })

      await test.step('APP-EMAIL-TRANSPORTS-003: SES receives a correctly signed SendEmail request', async () => {
        await mockServer.seedResponse('ses/v2/email/outbound-emails', {
          MessageId: '0102018f-0001',
        })
        await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
          env: {
            ...SENDER_ENV,
            EMAIL_PROVIDER: 'ses',
            EMAIL_SES_REGION: SES_REGION,
            EMAIL_SES_ACCESS_KEY_ID: SES_ACCESS_KEY_ID,
            EMAIL_SES_SECRET_ACCESS_KEY: SES_SECRET_ACCESS_KEY,
            EMAIL_API_URL: mockServer.getApiUrl('ses'),
          },
        })
        await createAuthenticatedAdmin()
        await placeOrder(ORDER.email)
        const sent = await mockServer.waitForApiRequest(
          endsWithPath('/ses/v2/email/outbound-emails')
        )
        const authorization = header(sent, 'authorization') ?? ''
        const signedHeaders = /SignedHeaders=([a-z0-9;-]+)/.exec(authorization)?.[1] ?? ''
        const signature = /Signature=([0-9a-f]{64})$/.exec(authorization)?.[1]
        expect(signature).toBe(expectedSesSignature(sent, signedHeaders))
      })

      await test.step('APP-EMAIL-TRANSPORTS-005: A password reset takes the selected transport', async () => {
        await mockServer.seedResponse('resend/emails', {
          id: '7f2c1a90-3b4d-4e5f-8a6b-1c2d3e4f5a6b',
        })
        await startServerWithSchema(
          {
            name: 'atelier-marceau',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              emailTemplates: {
                resetPassword: {
                  subject: 'Réinitialiser votre mot de passe Atelier Marceau',
                  text: 'Bonjour $name, choisissez un nouveau mot de passe : $url',
                },
              },
            },
          },
          {
            env: {
              ...SENDER_ENV,
              EMAIL_PROVIDER: 'resend',
              RESEND_API_KEY: 're_test_0123456789abcdef',
              EMAIL_API_URL: mockServer.getApiUrl('resend'),
            },
          }
        )
        await signUp({
          email: 'claire.dumas@example.com',
          password: 'Reliure-2026!',
          name: 'Claire Dumas',
        })
        await request.post('/api/auth/request-password-reset', {
          data: { email: 'claire.dumas@example.com' },
        })
        const sent = await mockServer.waitForApiRequest(
          (recorded) =>
            recorded.path.endsWith('/resend/emails') &&
            JSON.stringify(recorded.body).includes('Réinitialiser')
        )
        expect(sent.body).toMatchObject({ to: ['claire.dumas@example.com'] })
      })

      await test.step('APP-EMAIL-TRANSPORTS-006: An unknown transport or a missing key refuses to boot', async () => {
        await expect(
          startServerWithSchema(ORDER_CONFIRMATION_APP, { env: { EMAIL_PROVIDER: 'postmark' } })
        ).rejects.toThrow(/EMAIL_PROVIDER[\s\S]*postmark/)
        await expect(
          startServerWithSchema(ORDER_CONFIRMATION_APP, { env: { EMAIL_PROVIDER: 'brevo' } })
        ).rejects.toThrow(/BREVO_API_KEY/)
      })

      await test.step('APP-EMAIL-TRANSPORTS-010: An SMTP_ALLOW_PLAINTEXT that is not 1, true or empty refuses to boot', async () => {
        for (const value of ['yes', '0', 'false']) {
          await expect(
            startServerWithSchema(ORDER_CONFIRMATION_APP, {
              env: { SMTP_HOST: 'smtp.example.com', SMTP_ALLOW_PLAINTEXT: value },
            })
          ).rejects.toThrow(new RegExp(`SMTP_ALLOW_PLAINTEXT[\\s\\S]*"${value}"`))
        }
      })

      await test.step('APP-EMAIL-TRANSPORTS-007: A refused message fails the run with the provider status', async () => {
        await mockServer.seedResponse(
          'brevo/smtp/email',
          { code: 'unauthorized', message: 'Key not found' },
          401
        )
        await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
          env: {
            ...SENDER_ENV,
            EMAIL_PROVIDER: 'brevo',
            BREVO_API_KEY: 'xkeysib-revoked',
            EMAIL_API_URL: mockServer.getApiUrl('brevo'),
          },
        })
        await createAuthenticatedAdmin()
        // A failing synchronous run answers 500 (the webhook surfaces the
        // failure), so the order is posted without asserting a 200.
        await request.post('/api/automations/order-confirmation/webhook', { data: ORDER })
        await expect(async () => {
          const runs = await request.get('/api/automations/order-confirmation/runs')
          const text = JSON.stringify(await runs.json())
          expect(text).toMatch(/failed/)
          expect(text).toMatch(/Brevo[\s\S]*401|401[\s\S]*Brevo/)
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-EMAIL-TRANSPORTS-008: A remote relay without STARTTLS never receives the account or the message', async () => {
        const relay = await startPlaintextRelay()
        try {
          await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
            env: {
              ...SENDER_ENV,
              ...SMTP_ACCOUNT,
              SMTP_HOST: '0.0.0.0',
              SMTP_PORT: String(relay.port),
              SMTP_SECURE: '',
              SMTP_ALLOW_PLAINTEXT: '',
            },
          })
          await createAuthenticatedAdmin()
          const response = await request.post('/api/automations/order-confirmation/webhook', {
            data: ORDER,
          })
          expect(response.status()).toBe(500)
          await expect
            .poll(() => relayVerbs(relay, 'EHLO').length, { timeout: 15_000 })
            .toBeGreaterThan(0)
          await new Promise((resolve) => setTimeout(resolve, 1500))
          expect(relayVerbs(relay, 'AUTH')).toEqual([])
          expect(relayVerbs(relay, 'MAIL')).toEqual([])
          expect(relay.lines().join('\n')).not.toContain(
            Buffer.from(SMTP_ACCOUNT.SMTP_PASS).toString('base64')
          )
        } finally {
          await relay.close()
        }
      })

      await test.step('APP-EMAIL-TRANSPORTS-009: A plaintext relay receives the message only under SMTP_ALLOW_PLAINTEXT=1', async () => {
        const relay = await startPlaintextRelay()
        try {
          await startAuthenticatedServerWithSchema(ORDER_CONFIRMATION_APP, {
            env: {
              ...SENDER_ENV,
              ...SMTP_ACCOUNT,
              SMTP_HOST: '0.0.0.0',
              SMTP_PORT: String(relay.port),
              SMTP_SECURE: '',
              SMTP_ALLOW_PLAINTEXT: '1',
            },
          })
          await createAuthenticatedAdmin()
          await placeOrder(ORDER.email)
          await expect
            .poll(() => relayVerbs(relay, 'DATA').length, { timeout: 15_000 })
            .toBeGreaterThan(0)
          expect(relayVerbs(relay, 'AUTH').length).toBeGreaterThan(0)
          expect(relayVerbs(relay, 'RCPT').join('\n')).toContain(ORDER.email)
        } finally {
          await relay.close()
        }
      })
    }
  )
})
