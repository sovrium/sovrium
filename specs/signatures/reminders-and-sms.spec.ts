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
  eventTypesOf,
  mailIdsOf,
  mailsSince,
  openSigningSession,
  sendContract,
  SIGNER_PHONES,
  signingApp,
  signingLinkFor,
  signingLinksServedBy,
  storedSignatureOf,
} from './_signing-app'
import type { AppEncoded } from '@/domain/models/app'
import type { ServerFixtures } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { SmsDouble } from '@/specs/fixtures/sms-double'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for reminders and text messages
 *
 * Source: docs/user-stories/as-developer/signatures/reminders-and-sms.md
 * User Story: US-SIGNATURES-REMINDERS-AND-SMS
 * Spec ID prefix: APP-SIGNATURES-REMINDERS-NNN
 *
 * TIME. Hours pass through the engine clock: the server restarts on the same
 * database with `SOVRIUM_DEV_CLOCK` set later, and the signing sweep that runs
 * at every boot reads that instant as "now". A dev clock is read at boot, so
 * those restarts are spawned. A boot sweep that must send NOTHING is given a
 * few seconds to run before the mailbox is counted.
 */

test.use({ serverMode: 'inprocess' })

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** How long a boot sweep is given to run before a criterion counts what it did NOT send. */
const BOOT_SWEEP_SETTLE_MS = 5000

/** The HR app, reminding every hour, at most twice. */
const remindingApp = (): AppEncoded => {
  const app = signingApp()
  return {
    ...app,
    signatures: app.signatures?.map((flow) => ({ ...flow, reminders: { every: '1h', max: 2 } })),
  }
}

/** A spawned restart of `app` on the same database, its clock at `at`. */
const restartAt = (
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  app: AppEncoded,
  at: number
) =>
  startServerWithSchema(app, {
    mode: 'spawn',
    env: { SOVRIUM_DEV_CLOCK: new Date(at).toISOString() },
  })

/** How many mails `mailbox` has received. */
const mailsTo = async (mailpit: MailpitHelper, mailbox: string): Promise<number> =>
  (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === mailpit.email(mailbox)).length

/** Wait until `mailbox` holds `count` mails. */
const expectMailsTo = (mailpit: MailpitHelper, mailbox: string, count: number) =>
  expect.poll(() => mailsTo(mailpit, mailbox), { timeout: 30_000, intervals: [500] }).toBe(count)

const settleBootSweep = () => new Promise((resolve) => setTimeout(resolve, BOOT_SWEEP_SETTLE_MS))

// ─── Text messages ──────────────────────────────────────────────────────────
//
// The text-message criteria below run against the SMS double
// (`specs/fixtures/sms-double.ts`), a loopback Twilio-shaped provider: every
// boot is spawned with `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` so the engine may
// reach the double, and with `SIGNATURE_OTP_SECRET` since codes are derived
// from it.

const OTP_SECRET = 'otp-secret-for-the-signing-specs-0001'

/** The HR app texting its codes through `sms`, verifying by `channels`. */
const textingApp = (sms: SmsDouble, channels: { readonly email?: boolean } = {}): AppEncoded =>
  signingApp({
    verify: {
      ...channels,
      sms: {
        url: sms.url,
        accountSid: sms.accountSid,
        authToken: sms.authToken,
        from: '+12025550106',
      },
    },
  })

/** Boot `app` spawned, able to reach the loopback SMS double, its clock at `at` when given. */
const bootTexting = async (
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  app: AppEncoded,
  at?: number,
  options: { readonly freshDatabase?: boolean } = {}
) => {
  const server = await startServerWithSchema(app, {
    mode: 'spawn',
    ...options,
    env: {
      SIGNATURE_OTP_SECRET: OTP_SECRET,
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
      ...(at === undefined ? {} : { SOVRIUM_DEV_CLOCK: new Date(at).toISOString() }),
    },
  })
  // A restart binds a new port: links mailed before it open on this server.
  signingLinksServedBy(server.url)
  return server
}

/** A webhook running the send step past its failure, answering the failure's code. */
const PROBE_SEND = {
  name: 'probe-send',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'send',
      type: 'signature' as const,
      operator: 'send' as const,
      continueOnError: true,
      props: { flow: 'employment_contract', recordId: '{{trigger.data.recordId}}' },
    },
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: { status: 200, body: { code: '{{steps.send.error.code}}' } },
    },
  ],
}

/** Ada's contract with her and Grace's phones filled in; its record id. */
const contractWithPhones = async (
  request: APIRequestContext,
  mailpit: MailpitHelper
): Promise<string> => {
  const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
  const patched = await request.patch(`/api/tables/contracts/records/${recordId}`, {
    data: { fields: { employee_phone: SIGNER_PHONES.ada, manager_phone: SIGNER_PHONES.grace } },
  })
  expect(patched.status()).toBe(200)
  return recordId
}

/** Ask a code by `channel` in a signing session, with an answered email code when given. */
const askCode = (
  page: Page,
  channel: 'email' | 'sms',
  answered?: { readonly challengeId: string; readonly code: string }
) =>
  page.request.post('/api/signatures/challenge', {
    data: { channel, ...(answered ?? {}) },
  })

test.describe('US-SIGNATURES-REMINDERS-AND-SMS: Remind signers and send codes by text message', () => {
  test(
    'APP-SIGNATURES-REMINDERS-001: a signer who has not signed is reminded at most max times, and never once the request has ended',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Ada's contract sent with a reminder every hour, at most twice
      const app = remindingApp()
      await startServerWithSchema(app)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sentAt = Date.now()
      expect((await sendContract(request, recordId)).status()).toBe(200)
      await signingLinkFor(mailpit, 'ada')

      // WHEN: the server restarts an hour later, twice: each time a reminder is due
      await restartAt(startServerWithSchema, app, sentAt + 61 * MINUTE)
      await expectMailsTo(mailpit, 'ada', 2)
      await restartAt(startServerWithSchema, app, sentAt + 122 * MINUTE)
      await expectMailsTo(mailpit, 'ada', 3)

      // WHEN: another hour passes, her two reminders spent
      await restartAt(startServerWithSchema, app, sentAt + 183 * MINUTE)
      await settleBootSweep()

      // THEN: she received her link once and two reminders, never a third
      expect(await mailsTo(mailpit, 'ada')).toBe(3)
    }
  )

  test(
    'APP-SIGNATURES-REMINDERS-002: a cancelled request sends no reminder, however long its signer has waited',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Ada's contract sent with hourly reminders, then withdrawn
      const app = remindingApp()
      await startServerWithSchema(app)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sentAt = Date.now()
      expect((await sendContract(request, recordId)).status()).toBe(200)
      await signingLinkFor(mailpit, 'ada')
      await request.post('/api/automations/withdraw-contract/webhook', {
        data: { recordId, reason: 'The position was filled internally.' },
      })

      // WHEN: the server restarts a day later, and its sweep passes
      await restartAt(startServerWithSchema, app, sentAt + DAY)
      await settleBootSweep()

      // THEN: she received her link once, and nothing after it
      expect(await mailsTo(mailpit, 'ada')).toBe(1)
    }
  )

  test(
    'APP-SIGNATURES-REMINDERS-003: a text-message code goes to the phone frozen at send, from the declared sender, and the signature made with it records sms-otp',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a flow verifying by text message only, and Ada's contract sent with her phone
      const sms = await startSmsDouble()
      try {
        await bootTexting(startServerWithSchema, textingApp(sms))
        await createAuthenticatedAdmin()
        const recordId = await contractWithPhones(request, mailpit)
        expect((await sendContract(request, recordId)).status()).toBe(200)
        // The phone is frozen at send: a later edit of the record redirects nothing
        await request.patch(`/api/tables/contracts/records/${recordId}`, {
          data: { fields: { employee_phone: '+33639980000' } },
        })
        const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))

        // WHEN: she asks for a code by text message and signs with it
        const asked = await askCode(ada.page, 'sms')
        expect(asked.status()).toBe(200)
        const { challengeId, destinationHint } = await asked.json()
        const message = await sms.waitForMessage(SIGNER_PHONES.ada)
        const code = sms.lastCode(SIGNER_PHONES.ada) as string
        const signed = await ada.page.request.post('/api/signatures/sign', {
          multipart: {
            consent: 'true',
            method: 'typed',
            typedName: 'Ada Lovelace',
            challengeId,
            code,
          },
        })
        await ada.context.close()

        // THEN: the message went to the frozen phone, from the declared sender, shown masked
        expect(message.from).toBe('+12025550106')
        expect(sms.sent('+33639980000')).toHaveLength(0)
        expect(destinationHint).toContain('78')
        expect(destinationHint).not.toContain(SIGNER_PHONES.ada)

        // THEN: the signature is accepted and her identity is sms-otp
        expect(signed.status()).toBe(200)
        expect(
          (await storedSignatureOf(executeQuery, recordId, 'employee_signature'))?.identity
        ).toEqual({ kind: 'sms-otp' })
      } finally {
        await sms.stop()
      }
    }
  )

  test(
    'APP-SIGNATURES-REMINDERS-004: a provider out of budget answers SMS_UNAVAILABLE and records nothing, and a code asked after the cooldown is sent',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a flow verifying by text message, its provider's sending budget spent
      const sms = await startSmsDouble({ mode: 'budget-exhausted' })
      try {
        const app = textingApp(sms)
        await bootTexting(startServerWithSchema, app)
        await createAuthenticatedAdmin()
        const recordId = await contractWithPhones(request, mailpit)
        const requestId = String(
          (await (await sendContract(request, recordId)).json()).output.requestId
        )
        const link = await signingLinkFor(mailpit, 'ada')
        const askedAt = Date.now()

        // WHEN: Ada asks for a code by text message
        const first = await openSigningSession(browser, link)
        const refused = await askCode(first.page, 'sms')
        const refusal = await refused.json()
        await first.context.close()

        // THEN: it is refused as unavailable, nothing was texted and the evidence holds no code event
        expect(refused.status()).toBe(503)
        expect(refusal.code).toBe('SMS_UNAVAILABLE')
        expect(sms.sent(SIGNER_PHONES.ada)).toHaveLength(0)
        expect(await eventTypesOf(request, requestId)).not.toContain('challenge-sent')

        // WHEN: the provider recovers, and she asks again two minutes later
        sms.setMode('ok')
        await bootTexting(startServerWithSchema, app, askedAt + 2 * MINUTE)
        const second = await openSigningSession(browser, link)
        const retried = await askCode(second.page, 'sms')
        await second.context.close()

        // THEN: the code is sent, and the request stayed open throughout
        expect(retried.status()).toBe(200)
        await sms.waitForMessage(SIGNER_PHONES.ada)
        expect(
          (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status
        ).toBe('sent')
      } finally {
        await sms.stop()
      }
    }
  )

  test(
    'APP-SIGNATURES-REMINDERS-005: with email and text message, no text goes out before the email code is answered, and the answered email code lets it go',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a flow verifying by email and by text message, and Ada's signing session open
      const sms = await startSmsDouble()
      try {
        await bootTexting(startServerWithSchema, textingApp(sms, { email: true }))
        await createAuthenticatedAdmin()
        const recordId = await contractWithPhones(request, mailpit)
        await sendContract(request, recordId)
        const ada = await openSigningSession(browser, await signingLinkFor(mailpit, 'ada'))

        // WHEN: she asks for the text message before any email code
        const early = await askCode(ada.page, 'sms')

        // THEN: it is refused as unverified, and nothing reaches her phone
        // 403 OK: the signing session already proves the link; the refusal names a missing verification step, never a hidden resource
        expect(early.status()).toBe(403)
        expect((await early.json()).code).toBe('VERIFICATION_REQUIRED')
        expect(sms.sent(SIGNER_PHONES.ada)).toHaveLength(0)

        // WHEN: she asks the email code, then the text message carrying that answered code
        const seen = await mailIdsOf(mailpit)
        const emailChallenge = (await (await askCode(ada.page, 'email')).json()).challengeId
        const mail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === mailpit.email('ada') && !seen.includes(e.ID)
        )
        const emailCode = /\b(\d{6})\b/.exec(mail.Text)?.[1] as string
        const texted = await askCode(ada.page, 'sms', {
          challengeId: String(emailChallenge),
          code: emailCode,
        })
        await ada.context.close()

        // THEN: the text message goes out
        expect(texted.status()).toBe(200)
        await sms.waitForMessage(SIGNER_PHONES.ada)
      } finally {
        await sms.stop()
      }
    }
  )

  test(
    'APP-SIGNATURES-REMINDERS-006: a flow verifying by text message refuses to send a contract whose signer has no phone, and mails nothing',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a flow verifying by text message, and a contract whose manager has no phone
      const sms = await startSmsDouble()
      try {
        const app = textingApp(sms)
        await bootTexting(startServerWithSchema, {
          ...app,
          automations: [...(app.automations ?? []), PROBE_SEND],
        })
        await createAuthenticatedAdmin()
        const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
        await request.patch(`/api/tables/contracts/records/${recordId}`, {
          data: { fields: { employee_phone: SIGNER_PHONES.ada } },
        })
        const seen = await mailIdsOf(mailpit)

        // WHEN: the contract is sent
        const sent = await request.post('/api/automations/probe-send/webhook', {
          data: { recordId },
        })

        // THEN: the send fails naming the missing contact, and no signer is mailed or texted
        expect((await sent.json()).code).toBe('signer-contact-missing')
        expect(await mailsSince(mailpit, seen)).toBe(0)
        expect(sms.sent()).toHaveLength(0)
      } finally {
        await sms.stop()
      }
    }
  )

  test(
    'APP-SIGNATURES-REMINDERS-007: a reminder carries a new link, the earlier link answers not found, and the evidence records the reminder with its number',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Ada's contract sent with hourly reminders, her first link in hand
      const app = remindingApp()
      await startServerWithSchema(app)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sentAt = Date.now()
      const requestId = String(
        (await (await sendContract(request, recordId)).json()).output.requestId
      )
      const first = await signingLinkFor(mailpit, 'ada')
      const seen = await mailIdsOf(mailpit)

      // WHEN: the server restarts an hour later and its sweep reminds her
      await restartAt(startServerWithSchema, app, sentAt + 61 * MINUTE)
      const reminded = await signingLinkFor(mailpit, 'ada', seen)

      // THEN: the reminder's link is new and opens the page; the first one answers not found
      expect(reminded).not.toBe(first)
      expect((await request.get(reminded, { maxRedirects: 0 })).status()).toBe(303)
      expect((await request.get(first, { maxRedirects: 0 })).status()).toBe(404)

      // THEN: the evidence records one reminder, numbered 1
      const events = (
        await (await request.get(`/api/signatures/requests/${requestId}/evidence`)).json()
      ).events as { type: string; data: Record<string, unknown> }[]
      const reminders = events.filter((event) => event.type === 'reminded')
      expect(reminders).toHaveLength(1)
      expect(reminders[0]?.data.reminder).toBe(1)
    }
  )

  test(
    'APP-SIGNATURES-REMINDERS-008: no reminder goes to a signer whose turn has not come, nor to anyone once the request has expired',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a sequential contract, reminding hourly and expiring after a day, Ada's link sent
      const base = remindingApp()
      const app: AppEncoded = {
        ...base,
        signatures: base.signatures?.map((flow) => ({ ...flow, expires: '1d' })),
      }
      await startServerWithSchema(app)
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sentAt = Date.now()
      await sendContract(request, recordId)
      await signingLinkFor(mailpit, 'ada')

      // WHEN: an hour later the sweep reminds Ada, Grace's turn not come
      await restartAt(startServerWithSchema, app, sentAt + 61 * MINUTE)
      await expectMailsTo(mailpit, 'ada', 2)

      // THEN: Grace, who has not been invited yet, receives nothing
      expect(await mailsTo(mailpit, 'grace')).toBe(0)

      // WHEN: the server restarts past the request's expiry, a reminder long due
      await restartAt(startServerWithSchema, app, sentAt + DAY + 2 * MINUTE)
      await settleBootSweep()

      // THEN: no reminder went out after the expiry
      expect(await mailsTo(mailpit, 'ada')).toBe(2)
      expect(await mailsTo(mailpit, 'grace')).toBe(0)
    }
  )

  test(
    'APP-SIGNATURES-REMINDERS-009: a code the provider could not deliver does not count toward the signer’s three codes',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a flow verifying by text message, its provider out of budget
      const sms = await startSmsDouble({ mode: 'budget-exhausted' })
      try {
        const app = textingApp(sms)
        await bootTexting(startServerWithSchema, app)
        await createAuthenticatedAdmin()
        const recordId = await contractWithPhones(request, mailpit)
        await sendContract(request, recordId)
        const link = await signingLinkFor(mailpit, 'ada')
        const startedAt = Date.now()

        // WHEN: Ada asks a code three times, two minutes apart, and each fails to go out
        const failed: string[] = []
        for (const minutes of [0, 2, 4]) {
          if (minutes > 0)
            await bootTexting(startServerWithSchema, app, startedAt + minutes * MINUTE)
          const session = await openSigningSession(browser, link)
          failed.push((await (await askCode(session.page, 'sms')).json()).code)
          await session.context.close()
        }

        // WHEN: the provider recovers, and she asks again two minutes later
        sms.setMode('ok')
        await bootTexting(startServerWithSchema, app, startedAt + 6 * MINUTE)
        const session = await openSigningSession(browser, link)
        const asked = await askCode(session.page, 'sms')
        await session.context.close()

        // THEN: the three failures were each SMS_UNAVAILABLE, and the fourth ask is still sent
        expect(failed).toEqual(['SMS_UNAVAILABLE', 'SMS_UNAVAILABLE', 'SMS_UNAVAILABLE'])
        expect(asked.status()).toBe(200)
        await sms.waitForMessage(SIGNER_PHONES.ada)
      } finally {
        await sms.stop()
      }
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-REMINDERS-REGRESSION: a slow signer is reminded, within limits, and texted codes reach her phone only',
    { tag: ['@regression', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // Eight spawned boots, each clock pinned. Minutes 0, 2, 4 and 6: Ada's text-message codes
      // cannot go out, then can (006, 004, 009, 003). Minutes 65 and 125: the reminders (001, 007,
      // 008). A day and two minutes: past the texted request's expiry, not the kept one's (001,
      // 002, 008). Then a fresh database verifying by email and text message (005).
      const sms = await startSmsDouble({ mode: 'budget-exhausted' })
      try {
        const base = textingApp(sms)
        const app: AppEncoded = {
          ...base,
          automations: [...(base.automations ?? []), PROBE_SEND],
          signatures: base.signatures?.map((flow) => ({
            ...flow,
            reminders: { every: '1h', max: 2 },
            expires: '1d',
          })),
        }
        const startedAt = Date.now()
        const at = (minutes: number) =>
          bootTexting(startServerWithSchema, app, startedAt + minutes * MINUTE)
        await at(0)
        await createAuthenticatedAdmin()
        // The texted contract mails its own two mailboxes: Ada's and Grace's count the others only
        const texted = await contractWithPhones(request, mailpit)
        await request.patch(`/api/tables/contracts/records/${texted}`, {
          data: {
            fields: {
              employee_email: mailpit.email('ada-sms'),
              manager_email: mailpit.email('grace-sms'),
            },
          },
        })
        const kept = await contractWithPhones(request, mailpit)
        const withdrawn = await contractWithPhones(request, mailpit)
        const textedRequest = String(
          (await (await sendContract(request, texted)).json()).output.requestId
        )
        // The phone is frozen at send: a later edit of the record redirects nothing
        await request.patch(`/api/tables/contracts/records/${texted}`, {
          data: { fields: { employee_phone: '+33639980000' } },
        })
        const textedLink = await signingLinkFor(mailpit, 'ada-sms')
        const askAdaCode = async () => {
          const session = await openSigningSession(browser, textedLink)
          const asked = await askCode(session.page, 'sms')
          const body = await asked.json()
          await session.context.close()
          return { status: asked.status(), body }
        }

        await test.step('APP-SIGNATURES-REMINDERS-006: a signer without a phone stops the send', async () => {
          const phoneless = await createContract(request, mailpit, await CONTRACT_PDF())
          await request.patch(`/api/tables/contracts/records/${phoneless}`, {
            data: { fields: { employee_phone: SIGNER_PHONES.ada } },
          })
          const seen = await mailIdsOf(mailpit)
          const sent = await request.post('/api/automations/probe-send/webhook', {
            data: { recordId: phoneless },
          })
          expect((await sent.json()).code).toBe('signer-contact-missing')
          expect(await mailsSince(mailpit, seen)).toBe(0)
          expect(sms.sent()).toHaveLength(0)
        })

        const failures: unknown[] = []

        await test.step('APP-SIGNATURES-REMINDERS-004: a provider out of budget answers SMS_UNAVAILABLE and records nothing', async () => {
          const refused = await askAdaCode()
          expect(refused.status).toBe(503)
          failures.push(refused.body.code)
          expect(sms.sent(SIGNER_PHONES.ada)).toHaveLength(0)
          expect(await eventTypesOf(request, textedRequest)).not.toContain('challenge-sent')
        })

        await test.step('APP-SIGNATURES-REMINDERS-002: a withdrawn request is sent, then withdrawn', async () => {
          expect((await sendContract(request, withdrawn)).status()).toBe(200)
          await expectMailsTo(mailpit, 'ada', 1)
          await request.post('/api/automations/withdraw-contract/webhook', {
            data: { recordId: withdrawn, reason: 'The position was filled internally.' },
          })
        })

        await test.step('APP-SIGNATURES-REMINDERS-009: two more codes fail to go out, two minutes apart', async () => {
          await at(2)
          failures.push((await askAdaCode()).body.code)
          await at(4)
          failures.push((await askAdaCode()).body.code)
          expect(failures).toEqual(['SMS_UNAVAILABLE', 'SMS_UNAVAILABLE', 'SMS_UNAVAILABLE'])
        })

        // Sent at minute 4: reminders due at 64 and 124, expiry at a day and four minutes
        const beforeKept = await mailIdsOf(mailpit)
        const keptRequest = String(
          (await (await sendContract(request, kept)).json()).output.requestId
        )
        const keptLink = await signingLinkFor(mailpit, 'ada', beforeKept)

        const delivered: { challengeId?: string; destinationHint?: string } = {}

        await test.step('APP-SIGNATURES-REMINDERS-004: once the provider recovers, a code asked after the cooldown is sent', async () => {
          sms.setMode('ok')
          await at(6)
          const asked = await askAdaCode()
          expect(asked.status).toBe(200)
          Object.assign(delivered, asked.body)
          await sms.waitForMessage(SIGNER_PHONES.ada)
          expect(
            (await (await request.get(`/api/signatures/requests/${textedRequest}`)).json()).status
          ).toBe('sent')
        })

        await test.step('APP-SIGNATURES-REMINDERS-009: the fourth code goes out, three undelivered ones not counted', async () => {
          expect(sms.sent(SIGNER_PHONES.ada)).toHaveLength(1)
        })

        await test.step('APP-SIGNATURES-REMINDERS-003: the code reached the frozen phone from the sender, and signs as sms-otp', async () => {
          expect(sms.sent(SIGNER_PHONES.ada)[0]?.from).toBe('+12025550106')
          expect(sms.sent('+33639980000')).toHaveLength(0)
          expect(delivered.destinationHint).toContain('78')
          expect(delivered.destinationHint).not.toContain(SIGNER_PHONES.ada)
          const session = await openSigningSession(browser, textedLink)
          const signed = await session.page.request.post('/api/signatures/sign', {
            multipart: {
              ...{ consent: 'true', method: 'typed', typedName: 'Ada Lovelace' },
              challengeId: String(delivered.challengeId),
              code: sms.lastCode(SIGNER_PHONES.ada) as string,
            },
          })
          expect(signed.status()).toBe(200)
          await session.context.close()
          expect(
            (await storedSignatureOf(executeQuery, texted, 'employee_signature'))?.identity
          ).toEqual({ kind: 'sms-otp' })
          // Ada signed at minute 6: Grace's turn comes, her first reminder due at 66
          await expectMailsTo(mailpit, 'grace-sms', 1)
        })

        await test.step('APP-SIGNATURES-REMINDERS-007: a reminder carries a new link, the first one is gone', async () => {
          const seen = await mailIdsOf(mailpit)
          await at(65)
          const reminded = await signingLinkFor(mailpit, 'ada', seen)
          expect(reminded).not.toBe(keptLink)
          expect((await request.get(reminded, { maxRedirects: 0 })).status()).toBe(303)
          expect((await request.get(keptLink, { maxRedirects: 0 })).status()).toBe(404)
          const events = (
            await (await request.get(`/api/signatures/requests/${keptRequest}/evidence`)).json()
          ).events as { type: string; data: Record<string, unknown> }[]
          const reminders = events.filter((event) => event.type === 'reminded')
          expect(reminders).toHaveLength(1)
          expect(reminders[0]?.data.reminder).toBe(1)
        })

        await test.step('APP-SIGNATURES-REMINDERS-008: Grace, whose turn has not come, is not reminded', async () => {
          expect(await mailsTo(mailpit, 'grace')).toBe(0)
          expect(await mailsTo(mailpit, 'grace-sms')).toBe(1)
        })

        await test.step('APP-SIGNATURES-REMINDERS-001: an hour later the open contract reminds her again', async () => {
          await at(125)
          await expectMailsTo(mailpit, 'ada', 4)
          // Grace's turn on the texted contract came at minute 6: one reminder of her two
          await expectMailsTo(mailpit, 'grace-sms', 2)
        })

        await test.step('APP-SIGNATURES-REMINDERS-001: never past max, never the withdrawn one, never past expiry', async () => {
          // The texted request expired at a day; the kept one runs to a day and four minutes
          await at(24 * 60 + 2)
          await settleBootSweep()
          expect(await mailsTo(mailpit, 'ada')).toBe(4)
          expect(await mailsTo(mailpit, 'grace')).toBe(0)
          // 008: Grace was due her second reminder, but her request had expired
          expect(await mailsTo(mailpit, 'grace-sms')).toBe(2)
        })

        await test.step('APP-SIGNATURES-REMINDERS-005: no text before the email code is answered', async () => {
          await bootTexting(startServerWithSchema, textingApp(sms, { email: true }), undefined, {
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const recordId = await contractWithPhones(request, mailpit)
          const seenLinks = await mailIdsOf(mailpit)
          await sendContract(request, recordId)
          const ada = await openSigningSession(
            browser,
            await signingLinkFor(mailpit, 'ada', seenLinks)
          )
          const textedBefore = sms.sent(SIGNER_PHONES.ada).length
          const early = await askCode(ada.page, 'sms')
          // 403 OK: the signing session already proves the link; the refusal names a missing verification step, never a hidden resource
          expect(early.status()).toBe(403)
          expect((await early.json()).code).toBe('VERIFICATION_REQUIRED')
          expect(sms.sent(SIGNER_PHONES.ada)).toHaveLength(textedBefore)
          const seen = await mailIdsOf(mailpit)
          const emailChallenge = (await (await askCode(ada.page, 'email')).json()).challengeId
          const mail = await mailpit.waitForEmail(
            (e) => e.To[0]?.Address === mailpit.email('ada') && !seen.includes(e.ID)
          )
          const texting = await askCode(ada.page, 'sms', {
            challengeId: String(emailChallenge),
            code: /\b(\d{6})\b/.exec(mail.Text)?.[1] as string,
          })
          expect(texting.status()).toBe(200)
          await ada.context.close()
          await sms.waitForMessage(SIGNER_PHONES.ada, { count: textedBefore + 1 })
        })
      } finally {
        await sms.stop()
      }
    }
  )
})
