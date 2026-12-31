/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { startSmsDouble } from '@/specs/fixtures/sms-double'
import {
  CONTRACT_PDF,
  createContract,
  mailIdsOf,
  openSigningSession,
  sendContract,
  SIGNER_PHONES,
  signingApp,
  signingLinkFor,
  signingLinksServedBy,
  storedSignatureOf,
} from './_signing-app'
import type { ServerFixtures } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for one-time codes
 *
 * Source: docs/user-stories/as-developer/signatures/otp-verification.md
 * User Story: US-SIGNATURES-OTP-VERIFICATION
 * Spec ID prefix: APP-SIGNATURES-OTP-NNN
 *
 * Every boot here is spawned: `SIGNATURE_OTP_SECRET`, `SOVRIUM_DEV_CLOCK` and
 * `TRUSTED_PROXY_HOPS` are read once at boot. Time is moved forward by a
 * restart on the same database with `SOVRIUM_DEV_CLOCK` set later, which is
 * also what proves a counter survives a restart. A session opened before a
 * restart is not reused after it: the link is opened again in a new context.
 *
 * The limits these criteria pin: a code is six digits and valid ten minutes;
 * a new code waits sixty seconds; five wrong codes per signer and channel lock
 * her verification for the life of the request, across every resend and
 * restart; three codes per signer per request; ten codes per hour from one
 * network address; twenty invalid links per hour from one address close the
 * link road to that address for the rest of the hour.
 */

test.use({ serverMode: 'inprocess' })

const OTP_SECRET = 'otp-secret-for-the-signing-specs-0001'

/** Boot the HR app verifying by email, spawned so the boot-time variables apply. */
const bootVerifying = (
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  env: Readonly<Record<string, string>> = {},
  order: 'sequential' | 'parallel' = 'sequential'
) =>
  startServerWithSchema(signingApp({ verify: { email: true }, order }), {
    mode: 'spawn',
    env: { SIGNATURE_OTP_SECRET: OTP_SECRET, ...env },
  }).then((server) => {
    // A restart binds a new port: links mailed before it open on this server.
    signingLinksServedBy(server.url)
    return server
  })

/** An ISO instant `minutes` after `from`, for `SOVRIUM_DEV_CLOCK`. */
const minutesAfter = (from: number, minutes: number): string =>
  new Date(from + minutes * 60_000).toISOString()

/** Ask for an email code inside a signing session; the raw answer. */
const askCode = (page: Page) =>
  page.request.post('/api/signatures/challenge', { data: { channel: 'email' } })

/** Sign by typing `name` with a code inside a signing session; the raw answer. */
const signWithCode = (page: Page, challengeId: string, code: string, name = 'Ada Lovelace') =>
  page.request.post('/api/signatures/sign', {
    multipart: { consent: 'true', method: 'typed', typedName: name, challengeId, code },
  })

/**
 * The six-digit code of the first mail to `mailbox` that is not in `seen` (the
 * mail ids read before asking, `mailIdsOf`): the mail list carries no body, so
 * the body is read once found. The shared catcher is never emptied, since other runs read it at the
 * same time.
 */
const codeMailedTo = async (
  mailpit: MailpitHelper,
  mailbox: string,
  seen: readonly string[] = []
): Promise<string> => {
  const mail = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === mailpit.email(mailbox) && !seen.includes(e.ID)
  )
  const code = /\b(\d{6})\b/.exec(mail.Text)?.[1]
  expect(code, `no code in the mail to ${mailbox}`).toBeDefined()
  return code as string
}

/** How many mails `mailbox` has received since the ids in `seen` were read. */
const mailsTo = async (
  mailpit: MailpitHelper,
  mailbox: string,
  seen: readonly string[] = []
): Promise<number> =>
  (await mailpit.getEmails()).filter(
    (e) => e.To[0]?.Address === mailpit.email(mailbox) && !seen.includes(e.ID)
  ).length

/** A wrong code that cannot be the right one. */
const wrongCodeFor = (right: string): string => (right === '000000' ? '111111' : '000000')

/**
 * Open `link` from network address `ip` with no browser: the signing cookie the
 * engine sets on the redirect. Needs `TRUSTED_PROXY_HOPS=1` on the server.
 */
const sessionCookieFrom = async (
  request: APIRequestContext,
  link: string,
  ip: string
): Promise<string> => {
  const opened = await request.get(link, { maxRedirects: 0, headers: { 'x-forwarded-for': ip } })
  expect(opened.status(), `opening ${link} from ${ip}`).toBe(303)
  const cookie = opened
    .headersArray()
    .find((h) => h.name.toLowerCase() === 'set-cookie')
    ?.value.split(';')[0]
  expect(cookie, 'the link set no signing cookie').toBeDefined()
  return cookie as string
}

test.describe('US-SIGNATURES-OTP-VERIFICATION: Verify signers by one-time code', () => {
  test(
    'APP-SIGNATURES-OTP-001: without a verified code a signature is refused, and the fifth wrong code locks the challenge',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a flow verifying by email, and Ada's contract sent
      await startServerWithSchema(signingApp({ verify: { email: true } }), {
        mode: 'spawn',
        env: { SIGNATURE_OTP_SECRET: 'otp-secret-for-the-signing-specs-0001' },
      })
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await request.post('/api/automations/send-contract/webhook', { data: { recordId } })
      const { context, page } = await openSigningSession(
        browser,
        await signingLinkFor(mailpit, 'ada')
      )

      // WHEN: Ada signs before asking for a code
      const unverified = await page.request.post('/api/signatures/sign', {
        multipart: { consent: 'true', method: 'typed', typedName: 'Ada Lovelace' },
      })

      // THEN: the signature is refused as unverified
      // 403 OK: the signing session already proves the link; the refusal names a missing verification step, never a hidden resource
      expect(unverified.status()).toBe(403)
      expect((await unverified.json()).code).toBe('VERIFICATION_REQUIRED')

      // WHEN: she asks for a code and enters a wrong one five times
      const challenge = await (
        await page.request.post('/api/signatures/challenge', { data: { channel: 'email' } })
      ).json()
      const answers = []
      for (const attempt of ['000001', '000002', '000003', '000004', '000005']) {
        const answer = await page.request.post('/api/signatures/sign', {
          multipart: {
            consent: 'true',
            method: 'typed',
            typedName: 'Ada Lovelace',
            challengeId: challenge.challengeId,
            code: attempt,
          },
        })
        answers.push((await answer.json()).code)
      }

      // THEN: the first four are invalid codes and the fifth locks the challenge
      expect(answers).toEqual([
        'CODE_INVALID',
        'CODE_INVALID',
        'CODE_INVALID',
        'CODE_INVALID',
        'TOO_MANY_CODE_ATTEMPTS',
      ])
      await context.close()
    }
  )

  test(
    'APP-SIGNATURES-OTP-002: a code goes only to the address frozen on the request, shown masked, whatever the body names',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a flow verifying by email, and Ada's contract sent
      await startServerWithSchema(signingApp({ verify: { email: true } }), {
        mode: 'spawn',
        env: { SIGNATURE_OTP_SECRET: 'otp-secret-for-the-signing-specs-0001' },
      })
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await request.post('/api/automations/send-contract/webhook', { data: { recordId } })
      const { context, page } = await openSigningSession(
        browser,
        await signingLinkFor(mailpit, 'ada')
      )
      const seen = await mailIdsOf(mailpit)

      // WHEN: the code is asked for, the body naming another address
      const challenge = await page.request.post('/api/signatures/challenge', {
        data: { channel: 'email', email: mailpit.email('mallory') },
      })

      // THEN: the answer masks Ada's address, never the one in the body
      expect(challenge.status()).toBe(200)
      const hint = (await challenge.json()).destinationHint as string
      expect(hint).toContain('•')
      expect(hint).not.toContain('mallory')

      // THEN: the code reached Ada and nobody else
      await codeMailedTo(mailpit, 'ada', seen)
      expect(await mailsTo(mailpit, 'mallory', seen)).toBe(0)
      await context.close()
    }
  )

  test(
    'APP-SIGNATURES-OTP-003: the right code verifies the signer, the evidence records it before the signature, and her identity is email-otp',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's contract sent by a flow verifying by email, and her signing session open
      await bootVerifying(startServerWithSchema)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))
      const seen = await mailIdsOf(mailpit)

      // WHEN: she asks for a code and signs with the six digits she received
      const challenge = await askCode(ada.page)
      expect(challenge.status()).toBe(200)
      const { challengeId, expiresAt } = await challenge.json()
      const code = await codeMailedTo(mailpit, 'ada', seen)
      const signed = await signWithCode(ada.page, challengeId, code)
      await ada.context.close()

      // THEN: the signature is accepted, and the code was valid ten minutes
      expect(signed.status()).toBe(200)
      expect(code).toMatch(/^\d{6}$/)
      const issuedFor = (Date.parse(expiresAt) - Date.now()) / 60_000
      expect(issuedFor).toBeGreaterThan(8)
      expect(issuedFor).toBeLessThanOrEqual(10)

      // THEN: her stored signature says she was identified by an email code
      const cell = (
        await executeQuery('SELECT employee_signature AS cell FROM contracts WHERE id = $1', [
          recordId,
        ])
      ).rows[0]?.cell
      const value = typeof cell === 'string' ? JSON.parse(cell) : cell
      expect(value.identity).toEqual({ kind: 'email-otp' })

      // THEN: the evidence records the verification before the signature, and the status lists it
      const events = (
        await (await request.get(`/api/signatures/requests/${requestId}/evidence`)).json()
      ).events.map((event: { type: string }) => event.type)
      expect(events.indexOf('challenge-verified')).toBeGreaterThan(-1)
      expect(events.indexOf('challenge-verified')).toBeLessThan(events.indexOf('signed'))
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      expect(status.signers[0].verifiedBy).toEqual(['email'])
    }
  )

  test(
    'APP-SIGNATURES-OTP-004: a code ten minutes old is refused as expired, even across a restart',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada received a code
      await bootVerifying(startServerWithSchema)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const link = await signingLinkFor(mailpit, 'ada')
      const first = await openSigningSession(browser, link)
      const seen = await mailIdsOf(mailpit)
      const issuedAt = Date.now()
      const { challengeId } = await (await askCode(first.page)).json()
      const code = await codeMailedTo(mailpit, 'ada', seen)
      await first.context.close()

      // WHEN: the server restarts eleven minutes later and she signs with that code
      await bootVerifying(startServerWithSchema, {
        SOVRIUM_DEV_CLOCK: minutesAfter(issuedAt, 11),
      })
      const later = await openSigningSession(browser, link)
      const signed = await signWithCode(later.page, challengeId, code)

      // THEN: the code is refused as expired and nothing is signed
      expect(signed.status()).toBe(400)
      expect((await signed.json()).code).toBe('CODE_EXPIRED')
      await later.context.close()
    }
  )

  test(
    'APP-SIGNATURES-OTP-005: five wrong codes lock the signer for the request, counted across resends and a restart, and the right code no longer helps',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's contract sent, her first code received
      await bootVerifying(startServerWithSchema)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const link = await signingLinkFor(mailpit, 'ada')
      const startedAt = Date.now()
      const first = await openSigningSession(browser, link)
      const seenFirst = await mailIdsOf(mailpit)
      const firstChallenge = (await (await askCode(first.page)).json()).challengeId
      const firstCode = await codeMailedTo(mailpit, 'ada', seenFirst)

      // WHEN: she enters three wrong codes
      const before = []
      for (let attempt = 0; attempt < 3; attempt++) {
        before.push(
          (await (await signWithCode(first.page, firstChallenge, wrongCodeFor(firstCode))).json())
            .code
        )
      }
      await first.context.close()

      // WHEN: the server restarts two minutes later, she asks a new code and enters two wrong ones
      await bootVerifying(startServerWithSchema, {
        SOVRIUM_DEV_CLOCK: minutesAfter(startedAt, 2),
      })
      const second = await openSigningSession(browser, link)
      const seenSecond = await mailIdsOf(mailpit)
      const resent = await askCode(second.page)
      expect(resent.status()).toBe(200)
      const secondChallenge = (await resent.json()).challengeId
      const secondCode = await codeMailedTo(mailpit, 'ada', seenSecond)
      const after = []
      for (let attempt = 0; attempt < 2; attempt++) {
        after.push(
          (
            await (
              await signWithCode(second.page, secondChallenge, wrongCodeFor(secondCode))
            ).json()
          ).code
        )
      }

      // THEN: the fifth wrong code overall locks her, though it was only the second on this code
      expect([...before, ...after]).toEqual([
        'CODE_INVALID',
        'CODE_INVALID',
        'CODE_INVALID',
        'CODE_INVALID',
        'TOO_MANY_CODE_ATTEMPTS',
      ])

      // WHEN: she then enters the right code of the new challenge
      const right = await signWithCode(second.page, secondChallenge, secondCode)

      // THEN: it is refused too, and asking another code is refused without sending one
      expect(right.status()).toBe(429)
      expect((await right.json()).code).toBe('TOO_MANY_CODE_ATTEMPTS')
      const seenThird = await mailIdsOf(mailpit)
      const third = await askCode(second.page)
      expect(third.status()).toBe(429)
      expect((await third.json()).code).toBe('TOO_MANY_CODE_ATTEMPTS')
      expect(await mailsTo(mailpit, 'ada', seenThird)).toBe(0)
      await second.context.close()

      // THEN: her signature field is still empty
      expect(await storedSignatureOf(executeQuery, recordId, 'employee_signature')).toBeNull()
    }
  )

  test(
    'APP-SIGNATURES-OTP-006: a new code within sixty seconds of the last is refused with the instant it may be asked again, and no mail goes out',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada received a code moments ago
      await bootVerifying(startServerWithSchema)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))
      const seen = await mailIdsOf(mailpit)
      const first = await (await askCode(ada.page)).json()
      await codeMailedTo(mailpit, 'ada', seen)

      // WHEN: she asks for another one straight away
      const again = await askCode(ada.page)

      // THEN: it is refused, naming the earliest instant, at least a minute after the first
      expect(again.status()).toBe(429)
      const refusal = await again.json()
      expect(refusal.code).toBe('RESEND_TOO_SOON')
      expect(Date.parse(first.resendAfter) - Date.now()).toBeGreaterThan(50_000)
      expect(await mailsTo(mailpit, 'ada', seen)).toBe(1)
      await ada.context.close()
    }
  )

  test(
    'APP-SIGNATURES-OTP-007: a signer receives at most three codes for one request, a fourth is refused and not sent',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract sent
      await bootVerifying(startServerWithSchema)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const link = await signingLinkFor(mailpit, 'ada')
      const startedAt = Date.now()
      const seen = await mailIdsOf(mailpit)

      // WHEN: she asks a code, then again after each of three restarts two minutes apart
      const answers: number[] = []
      for (const minutes of [0, 2, 4, 6]) {
        if (minutes > 0) {
          await bootVerifying(startServerWithSchema, {
            SOVRIUM_DEV_CLOCK: minutesAfter(startedAt, minutes),
          })
        }
        const session = await openSigningSession(browser, link)
        const asked = await askCode(session.page)
        answers.push(asked.status())
        if (asked.status() === 429) {
          expect((await asked.json()).code).toBe('TOO_MANY_CODES_SENT')
        }
        await session.context.close()
      }

      // THEN: three codes were sent and the fourth was refused
      expect(answers).toEqual([200, 200, 200, 429])
      await expect.poll(() => mailsTo(mailpit, 'ada', seen)).toBe(3)
    }
  )

  test(
    'APP-SIGNATURES-OTP-008: one network address receives at most ten codes an hour across every request, another address is still served',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: six contracts sent in parallel, each to its own employee and manager: twelve open links
      await bootVerifying(startServerWithSchema, { TRUSTED_PROXY_HOPS: '1' }, 'parallel')
      await createAuthenticatedAdmin()
      const mailboxes: string[] = []
      for (let contract = 1; contract <= 6; contract++) {
        const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
        await request.patch(`/api/tables/contracts/records/${recordId}`, {
          data: {
            fields: {
              employee_email: mailpit.email(`employee-${contract}`),
              manager_email: mailpit.email(`manager-${contract}`),
            },
          },
        })
        await sendContract(request, recordId)
        mailboxes.push(`employee-${contract}`, `manager-${contract}`)
      }
      const links = []
      for (const mailbox of mailboxes) links.push(await signingLinkFor(mailpit, mailbox))
      const eleventhMails = await mailsTo(mailpit, mailboxes[10] as string)

      // WHEN: eleven of the signers ask for their first code from one address
      const sameAddress = '203.0.113.7'
      const answers: { status: number; code?: string }[] = []
      for (const link of links.slice(0, 11)) {
        const cookie = await sessionCookieFrom(request, link, sameAddress)
        const asked = await request.post('/api/signatures/challenge', {
          headers: { cookie, 'x-forwarded-for': sameAddress },
          data: { channel: 'email' },
        })
        answers.push({
          status: asked.status(),
          ...(asked.status() === 429 ? { code: (await asked.json()).code } : {}),
        })
      }

      // WHEN: the twelfth asks from another address
      const otherAddress = '198.51.100.4'
      const otherCookie = await sessionCookieFrom(request, links[11] as string, otherAddress)
      const other = await request.post('/api/signatures/challenge', {
        headers: { cookie: otherCookie, 'x-forwarded-for': otherAddress },
        data: { channel: 'email' },
      })

      // THEN: the first ten are served, the eleventh is refused and not sent, the other address is served
      expect(answers.slice(0, 10).map((answer) => answer.status)).toEqual(Array(10).fill(200))
      expect(answers[10]).toEqual({ status: 429, code: 'TOO_MANY_CODES_SENT' })
      expect(await mailsTo(mailpit, mailboxes[10] as string)).toBe(eleventhMails)
      expect(other.status()).toBe(200)
    }
  )

  test(
    'APP-SIGNATURES-OTP-009: a code verifies only the request it was sent for',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: two contracts for Ada, each sent, and a code received on the first
      await bootVerifying(startServerWithSchema)
      await createAuthenticatedAdmin()
      const firstRecord = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, firstRecord)
      const firstLink = await signingLinkFor(mailpit, 'ada')
      const seenFirst = await mailIdsOf(mailpit)
      const secondRecord = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, secondRecord)
      const secondLink = await signingLinkFor(mailpit, 'ada', seenFirst)
      const first = await openSigningSession(browser, firstLink)
      const seenSecond = await mailIdsOf(mailpit)
      const { challengeId } = await (await askCode(first.page)).json()
      const code = await codeMailedTo(mailpit, 'ada', seenSecond)
      await first.context.close()

      // WHEN: she signs the second contract with the first contract's challenge and code
      const second = await openSigningSession(browser, secondLink)
      const signed = await signWithCode(second.page, challengeId, code)

      // THEN: it is refused and the second contract stays unsigned
      expect(signed.status()).toBe(400)
      expect((await signed.json()).code).toBe('CODE_INVALID')
      await second.context.close()
      expect(await storedSignatureOf(executeQuery, secondRecord, 'employee_signature')).toBeNull()
    }
  )

  test(
    'APP-SIGNATURES-OTP-010: a code request or a signature posted from another site is refused, sends nothing and signs nothing',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: Ada's signing session open, its cookie in hand
      await bootVerifying(startServerWithSchema)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))
      const cookie = (await ada.context.cookies())
        .map((entry) => `${entry.name}=${entry.value}`)
        .join('; ')
      await ada.context.close()
      const seen = await mailIdsOf(mailpit)

      // WHEN: a page on another site posts a code request and a signature with that cookie
      const crossSite = { cookie, origin: 'https://forms.example.net' }
      const asked = await request.post('/api/signatures/challenge', {
        headers: crossSite,
        data: { channel: 'email' },
      })
      const signed = await request.post('/api/signatures/sign', {
        headers: crossSite,
        multipart: { consent: 'true', method: 'typed', typedName: 'Ada Lovelace' },
      })

      // THEN: both are refused, no code is mailed and the contract stays unsigned
      // 403 OK: the caller holds the session; the refusal is the cross-site request guard, which reveals no resource
      expect([asked.status(), signed.status()]).toEqual([403, 403])
      expect(await mailsTo(mailpit, 'ada', seen)).toBe(0)
      expect(await storedSignatureOf(executeQuery, recordId, 'employee_signature')).toBeNull()
    }
  )

  test(
    'APP-SIGNATURES-OTP-011: twenty invalid links from one address close the link road to it for an hour, with the same not-found answer, while other addresses are served',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Ada's contract sent, her valid link in hand
      await bootVerifying(startServerWithSchema, { TRUSTED_PROXY_HOPS: '1' })
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await sendContract(request, recordId)
      const link = await signingLinkFor(mailpit, 'ada')
      const guesser = { 'x-forwarded-for': '203.0.113.7' }

      // WHEN: one address tries twenty links nobody issued
      const guesses = []
      for (let guess = 0; guess < 20; guess++) {
        const token = `${'g'.repeat(40)}${String(guess).padStart(3, '0')}`
        guesses.push(
          (await request.get(`/sign/${token}`, { maxRedirects: 0, headers: guesser })).status()
        )
      }

      // WHEN: that address then opens Ada's valid link, and another address does too
      const blocked = await request.get(link, { maxRedirects: 0, headers: guesser })
      const elsewhere = await request.get(link, {
        maxRedirects: 0,
        headers: { 'x-forwarded-for': '198.51.100.4' },
      })

      // THEN: the guesses and the valid link all answer the one not-found page, and the other address is let in
      expect(new Set(guesses)).toEqual(new Set([404]))
      expect(blocked.status()).toBe(404)
      const unknown = await request.get(`/sign/${'h'.repeat(43)}`, {
        maxRedirects: 0,
        headers: { 'x-forwarded-for': '192.0.2.9' },
      })
      expect(await blocked.text()).toBe(await unknown.text())
      expect(elsewhere.status()).toBe(303)
    }
  )

  test(
    'APP-SIGNATURES-OTP-012: no code and no link token reaches the server log, a run, the evidence or the export',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      serverOutput,
      mailpit,
      browser,
    }) => {
      // GIVEN: a flow verifying by email; Ada and Grace each verify a code and sign
      await bootVerifying(startServerWithSchema)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const secrets: string[] = []
      for (const [mailbox, name] of [
        ['ada', 'Ada Lovelace'],
        ['grace', 'Grace Hopper'],
      ] as const) {
        const link = await signingLinkFor(mailpit, mailbox)
        secrets.push(link.split('/').at(-1) as string)
        const session = await openSigningSession(browser, link)
        const seen = await mailIdsOf(mailpit)
        const { challengeId } = await (await askCode(session.page)).json()
        const code = await codeMailedTo(mailpit, mailbox, seen)
        secrets.push(code)
        expect((await signWithCode(session.page, challengeId, code, name)).status()).toBe(200)
        await session.context.close()
      }
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status,
          {
            timeout: 30_000,
          }
        )
        .toBe('completed')

      // WHEN: the server log, the stored runs, the evidence file and the export are read
      const log = serverOutput()
      // A run's step outputs are stored beside it, one row per step.
      const runs = JSON.stringify([
        ...(await executeQuery('SELECT * FROM system.automation_runs')).rows,
        ...(await executeQuery('SELECT * FROM system.automation_run_steps')).rows,
      ])
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).text()
      const exported = await (
        await request.get(`/api/signatures/requests/${requestId}/export`)
      ).text()

      // THEN: each was really read (the run and the export name the request), and none holds a code or a token
      expect(log.length).toBeGreaterThan(0)
      expect(runs).toContain(requestId)
      expect(exported).toContain(requestId)
      for (const secret of secrets) {
        expect(log).not.toContain(secret)
        expect(runs).not.toContain(secret)
        expect(evidence).not.toContain(secret)
        expect(exported).not.toContain(secret)
      }
    }
  )

  test(
    'APP-SIGNATURES-OTP-013: a code sent by text message reaches the server log, a run, the evidence and the export no more than an email code does',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      serverOutput,
      mailpit,
      browser,
    }) => {
      // GIVEN: a flow verifying by email then text message, through the SMS double
      const sms = await startSmsDouble()
      try {
        await startServerWithSchema(
          signingApp({
            verify: {
              email: true,
              sms: { url: sms.url, accountSid: sms.accountSid, authToken: sms.authToken },
            },
          }),
          {
            mode: 'spawn',
            env: { SIGNATURE_OTP_SECRET: OTP_SECRET, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
          }
        )
        await createAuthenticatedAdmin()
        const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
        await request.patch(`/api/tables/contracts/records/${recordId}`, {
          data: {
            fields: { employee_phone: SIGNER_PHONES.ada, manager_phone: SIGNER_PHONES.grace },
          },
        })
        const requestId = String(
          (await (await sendContract(request, recordId)).json()).output.requestId
        )
        const link = await signingLinkFor(mailpit, 'ada')
        const ada = await openSigningSession(browser, link)

        // WHEN: Ada answers her email code, receives a text message and signs with its code
        const seen = await mailIdsOf(mailpit)
        const emailChallenge = (await (await askCode(ada.page)).json()).challengeId as string
        const emailCode = await codeMailedTo(mailpit, 'ada', seen)
        const texted = await ada.page.request.post('/api/signatures/challenge', {
          data: { channel: 'sms', challengeId: emailChallenge, code: emailCode },
        })
        const smsChallenge = (await texted.json()).challengeId as string
        const message = await sms.waitForMessage(SIGNER_PHONES.ada)
        const smsCode = /\b(\d{6})\b/.exec(message.body)?.[1] as string
        expect((await signWithCode(ada.page, smsChallenge, smsCode)).status()).toBe(200)
        await ada.context.close()

        // WHEN: the server log, the stored runs, the evidence file and the export are read
        const log = serverOutput()
        const runs = JSON.stringify([
          ...(await executeQuery('SELECT * FROM system.automation_runs')).rows,
          ...(await executeQuery('SELECT * FROM system.automation_run_steps')).rows,
        ])
        const evidence = await (
          await request.get(`/api/signatures/requests/${requestId}/evidence`)
        ).text()
        const exported = await (
          await request.get(`/api/signatures/requests/${requestId}/export`)
        ).text()

        // THEN: the code arrived in the message body, and none of the secrets is anywhere else
        expect(smsCode).toMatch(/^\d{6}$/)
        expect(runs).toContain(requestId)
        expect(exported).toContain(requestId)
        for (const secret of [link.split('/').at(-1) as string, emailCode, smsCode]) {
          expect(log).not.toContain(secret)
          expect(runs).not.toContain(secret)
          expect(evidence).not.toContain(secret)
          expect(exported).not.toContain(secret)
        }
        expect(evidence).not.toContain(SIGNER_PHONES.ada)
      } finally {
        await sms.stop()
      }
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-OTP-REGRESSION: a signer must verify her code before signing',
    { tag: ['@regression', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      serverOutput,
      mailpit,
      browser,
    }) => {
      // One spawned boot verifying by email serves the steps up to 012; 003, 007 and 004 move the clock by restarting it,
      // and a fifth, parallel, behind a trusted proxy and texting on a fresh database, serves 008, 011 and 013 (five boots)
      await bootVerifying(startServerWithSchema)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const link = await signingLinkFor(mailpit, 'ada')
      const startedAt = Date.now()
      const secrets: string[] = [link.split('/').at(-1) as string]
      const lastCodeC: { value?: { challengeId: string; code: string } } = {}

      /** A further contract for Ada, sent: its link. */
      const anotherContract = async (): Promise<{ readonly id: string; readonly link: string }> => {
        const seen = await mailIdsOf(mailpit)
        const id = await createContract(request, mailpit, await CONTRACT_PDF())
        await sendContract(request, id)
        const mailed = await signingLinkFor(mailpit, 'ada', seen)
        secrets.push(mailed.split('/').at(-1) as string)
        return { id, link: mailed }
      }

      /** Ask a code in a fresh session of `contractLink`; the challenge id and the code mailed. */
      const codeFor = async (contractLink: string) => {
        const session = await openSigningSession(browser, contractLink)
        const seen = await mailIdsOf(mailpit)
        const asked = await askCode(session.page)
        expect(asked.status()).toBe(200)
        const { challengeId } = await asked.json()
        const code = await codeMailedTo(mailpit, 'ada', seen)
        secrets.push(code)
        await session.context.close()
        return { challengeId: String(challengeId), code }
      }

      await test.step('APP-SIGNATURES-OTP-001: an unverified signature is refused', async () => {
        const session = await openSigningSession(browser, link)
        const answer = await session.page.request.post('/api/signatures/sign', {
          multipart: { consent: 'true', method: 'typed', typedName: 'Ada Lovelace' },
        })
        expect((await answer.json()).code).toBe('VERIFICATION_REQUIRED')
        await session.context.close()
      })

      await test.step('APP-SIGNATURES-OTP-002: the code goes to the frozen address only', async () => {
        const session = await openSigningSession(browser, link)
        const seen = await mailIdsOf(mailpit)
        const asked = await session.page.request.post('/api/signatures/challenge', {
          data: { channel: 'email', email: mailpit.email('mallory') },
        })
        expect((await asked.json()).destinationHint).not.toContain('mallory')
        secrets.push(await codeMailedTo(mailpit, 'ada', seen))
        expect(await mailsTo(mailpit, 'mallory', seen)).toBe(0)
        await session.context.close()
      })

      await test.step('APP-SIGNATURES-OTP-006: a second code within a minute is refused', async () => {
        const session = await openSigningSession(browser, link)
        const again = await askCode(session.page)
        expect((await again.json()).code).toBe('RESEND_TOO_SOON')
        await session.context.close()
      })

      await test.step('APP-SIGNATURES-OTP-010: a cross-site code request is refused', async () => {
        const session = await openSigningSession(browser, link)
        const cookie = (await session.context.cookies())
          .map((entry) => `${entry.name}=${entry.value}`)
          .join('; ')
        await session.context.close()
        const asked = await request.post('/api/signatures/challenge', {
          headers: { cookie, origin: 'https://forms.example.net' },
          data: { channel: 'email' },
        })
        // 403 OK: the caller holds the session; the refusal is the cross-site request guard, which reveals no resource
        expect(asked.status()).toBe(403)
      })

      // Two more contracts for Ada: B is locked by 005, C counts her codes in 007 and 004
      const contractB = await anotherContract()
      const contractC = await anotherContract()
      const codeB = await codeFor(contractB.link)
      const firstCodeC = await codeFor(contractC.link)
      expect(firstCodeC.code).toMatch(/^\d{6}$/)

      await test.step('APP-SIGNATURES-OTP-009: a code verifies only its own request', async () => {
        const session = await openSigningSession(browser, contractC.link)
        const signed = await signWithCode(session.page, codeB.challengeId, codeB.code)
        expect(signed.status()).toBe(400)
        expect((await signed.json()).code).toBe('CODE_INVALID')
        await session.context.close()
        expect(await storedSignatureOf(executeQuery, contractC.id, 'employee_signature')).toBeNull()
      })

      await test.step('APP-SIGNATURES-OTP-005: five wrong codes lock the signer', async () => {
        const session = await openSigningSession(browser, contractB.link)
        const answers = []
        for (let attempt = 0; attempt < 5; attempt++) {
          answers.push(
            (
              await (
                await signWithCode(session.page, codeB.challengeId, wrongCodeFor(codeB.code))
              ).json()
            ).code
          )
        }
        expect(answers.at(-1)).toBe('TOO_MANY_CODE_ATTEMPTS')
        const right = await signWithCode(session.page, codeB.challengeId, codeB.code)
        expect(right.status()).toBe(429)
        const another = await askCode(session.page)
        expect((await another.json()).code).toBe('TOO_MANY_CODE_ATTEMPTS')
        await session.context.close()
      })

      await test.step('APP-SIGNATURES-OTP-012: no code and no token in the log, the runs or the evidence', async () => {
        const log = serverOutput()
        const runs = JSON.stringify([
          ...(await executeQuery('SELECT * FROM system.automation_runs')).rows,
          ...(await executeQuery('SELECT * FROM system.automation_run_steps')).rows,
        ])
        const evidence = await (
          await request.get(`/api/signatures/requests/${requestId}/evidence`)
        ).text()
        expect(runs).toContain(requestId)
        expect(evidence).toContain(requestId)
        for (const secret of secrets) {
          expect(log).not.toContain(secret)
          expect(runs).not.toContain(secret)
          expect(evidence).not.toContain(secret)
        }
      })

      await test.step('APP-SIGNATURES-OTP-003: the right code verifies and signs as email-otp', async () => {
        await bootVerifying(startServerWithSchema, {
          SOVRIUM_DEV_CLOCK: minutesAfter(startedAt, 2),
        })
        const session = await openSigningSession(browser, link)
        const seen = await mailIdsOf(mailpit)
        const { challengeId } = await (await askCode(session.page)).json()
        const code = await codeMailedTo(mailpit, 'ada', seen)
        expect((await signWithCode(session.page, challengeId, code)).status()).toBe(200)
        await session.context.close()
        const value = await storedSignatureOf(executeQuery, recordId, 'employee_signature')
        expect(value?.identity).toEqual({ kind: 'email-otp' })
      })

      await test.step('APP-SIGNATURES-OTP-007: a fourth code for one request is refused', async () => {
        // C's first code was sent at the start; the second now, two minutes in
        await codeFor(contractC.link)
        await bootVerifying(startServerWithSchema, {
          SOVRIUM_DEV_CLOCK: minutesAfter(startedAt, 4),
        })
        lastCodeC.value = await codeFor(contractC.link)
        await bootVerifying(startServerWithSchema, {
          SOVRIUM_DEV_CLOCK: minutesAfter(startedAt, 15),
        })
        const seen = await mailIdsOf(mailpit)
        const session = await openSigningSession(browser, contractC.link)
        const fourth = await askCode(session.page)
        expect(fourth.status()).toBe(429)
        expect((await fourth.json()).code).toBe('TOO_MANY_CODES_SENT')
        expect(await mailsTo(mailpit, 'ada', seen)).toBe(0)
        await session.context.close()
      })

      await test.step('APP-SIGNATURES-OTP-004: a code ten minutes old is refused as expired', async () => {
        // The third code of C was sent at minute 4; the server now reads minute 15
        const { challengeId, code } = lastCodeC.value as { challengeId: string; code: string }
        const session = await openSigningSession(browser, contractC.link)
        const signed = await signWithCode(session.page, challengeId, code)
        expect(signed.status()).toBe(400)
        expect((await signed.json()).code).toBe('CODE_EXPIRED')
        await session.context.close()
      })

      // Boot 5: parallel, behind one trusted proxy hop, so each request names its network address,
      // and verifying by email then text message through the SMS double for 013
      const sms = await startSmsDouble()
      const proxied = await startServerWithSchema(
        signingApp({
          verify: {
            email: true,
            sms: { url: sms.url, accountSid: sms.accountSid, authToken: sms.authToken },
          },
          order: 'parallel',
        }),
        {
          mode: 'spawn',
          freshDatabase: true,
          env: {
            SIGNATURE_OTP_SECRET: OTP_SECRET,
            TRUSTED_PROXY_HOPS: '1',
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
          },
        }
      )
      signingLinksServedBy(proxied.url)
      await createAuthenticatedAdmin()
      const signers: string[] = []
      const phones = { employee_phone: SIGNER_PHONES.ada, manager_phone: SIGNER_PHONES.grace }
      for (let contract = 1; contract <= 6; contract++) {
        const id = await createContract(request, mailpit, await CONTRACT_PDF())
        await request.patch(`/api/tables/contracts/records/${id}`, {
          data: {
            fields: {
              employee_email: mailpit.email(`employee-${contract}`),
              manager_email: mailpit.email(`manager-${contract}`),
              ...phones,
            },
          },
        })
        await sendContract(request, id)
        signers.push(`employee-${contract}`, `manager-${contract}`)
      }
      const proxiedLinks: string[] = []
      for (const mailbox of signers) proxiedLinks.push(await signingLinkFor(mailpit, mailbox))

      await test.step('APP-SIGNATURES-OTP-008: one address receives ten codes an hour, another is still served', async () => {
        const sameAddress = '203.0.113.7'
        const statuses: number[] = []
        for (const proxiedLink of proxiedLinks.slice(0, 11)) {
          const cookie = await sessionCookieFrom(request, proxiedLink, sameAddress)
          const asked = await request.post('/api/signatures/challenge', {
            headers: { cookie, 'x-forwarded-for': sameAddress },
            data: { channel: 'email' },
          })
          statuses.push(asked.status())
        }
        expect(statuses).toEqual([...Array(10).fill(200), 429])
        const otherCookie = await sessionCookieFrom(
          request,
          proxiedLinks[11] as string,
          '198.51.100.4'
        )
        const other = await request.post('/api/signatures/challenge', {
          headers: { cookie: otherCookie, 'x-forwarded-for': '198.51.100.4' },
          data: { channel: 'email' },
        })
        expect(other.status()).toBe(200)
      })

      await test.step('APP-SIGNATURES-OTP-011: twenty invalid links close the link road to one address for the hour', async () => {
        const guesser = { 'x-forwarded-for': '192.0.2.33' }
        for (let guess = 0; guess < 20; guess++) {
          const token = `${'g'.repeat(40)}${String(guess).padStart(3, '0')}`
          expect(
            (await request.get(`/sign/${token}`, { maxRedirects: 0, headers: guesser })).status()
          ).toBe(404)
        }
        const valid = proxiedLinks[0] as string
        expect((await request.get(valid, { maxRedirects: 0, headers: guesser })).status()).toBe(404)
        const elsewhere = await request.get(valid, {
          maxRedirects: 0,
          headers: { 'x-forwarded-for': '192.0.2.44' },
        })
        expect(elsewhere.status()).toBe(303)
      })

      await test.step('APP-SIGNATURES-OTP-013: a texted code reaches no log, run, evidence or export', async () => {
        try {
          const id = await createContract(request, mailpit, await CONTRACT_PDF())
          await request.patch(`/api/tables/contracts/records/${id}`, { data: { fields: phones } })
          const seenLinks = await mailIdsOf(mailpit)
          const textedRequest = String(
            (await (await sendContract(request, id)).json()).output.requestId
          )
          const textedLink = await signingLinkFor(mailpit, 'ada', seenLinks)
          const ada = await openSigningSession(browser, textedLink)
          const seen = await mailIdsOf(mailpit)
          const emailChallenge = (await (await askCode(ada.page)).json()).challengeId as string
          const emailCode = await codeMailedTo(mailpit, 'ada', seen)
          const texted = await ada.page.request.post('/api/signatures/challenge', {
            data: { channel: 'sms', challengeId: emailChallenge, code: emailCode },
          })
          const smsChallenge = (await texted.json()).challengeId as string
          const message = await sms.waitForMessage(SIGNER_PHONES.ada)
          const smsCode = /\b(\d{6})\b/.exec(message.body)?.[1] as string
          expect(smsCode).toMatch(/^\d{6}$/)
          expect((await signWithCode(ada.page, smsChallenge, smsCode)).status()).toBe(200)
          await ada.context.close()
          const log = serverOutput()
          const runs = JSON.stringify([
            ...(await executeQuery('SELECT * FROM system.automation_runs')).rows,
            ...(await executeQuery('SELECT * FROM system.automation_run_steps')).rows,
          ])
          const evidence = await (
            await request.get(`/api/signatures/requests/${textedRequest}/evidence`)
          ).text()
          const exported = await (
            await request.get(`/api/signatures/requests/${textedRequest}/export`)
          ).text()
          expect(runs).toContain(textedRequest)
          expect(exported).toContain(textedRequest)
          for (const secret of [textedLink.split('/').at(-1) as string, emailCode, smsCode]) {
            expect(log).not.toContain(secret)
            expect(runs).not.toContain(secret)
            expect(evidence).not.toContain(secret)
            expect(exported).not.toContain(secret)
          }
          expect(evidence).not.toContain(SIGNER_PHONES.ada)
        } finally {
          await sms.stop()
        }
      })
    }
  )
})
