/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { SmsSender, type SmsConnection } from '@/application/ports/services/sms-sender'
import { SmsSenderLive, twilioAnswer, twilioMessageRequest } from './sms-sender-live'

const CONNECTION: SmsConnection = {
  provider: 'twilio',
  baseUrl: 'https://api.twilio.com/',
  username: 'test-account-id',
  password: 'auth-token',
}

describe('twilioMessageRequest', () => {
  test('posts a form to the account’s Messages resource with Basic auth', () => {
    const request = twilioMessageRequest(CONNECTION, {
      ...{ to: '+33639985678', from: '+33639987000' },
      body: 'HR: your signing code is 042917.',
    })
    expect(request.url).toBe(
      'https://api.twilio.com/2010-04-01/Accounts/test-account-id/Messages.json'
    )
    expect(request.headers['Authorization']).toBe(
      `Basic ${Buffer.from(`${CONNECTION.username}:auth-token`).toString('base64')}`
    )
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({
      To: '+33639985678',
      From: '+33639987000',
      Body: 'HR: your signing code is 042917.',
    })
  })

  test('sends a messaging-service id as one, and no sender when none is set', () => {
    const service = `MG${'a'.repeat(32)}`
    const viaService = twilioMessageRequest(CONNECTION, { to: '+1', from: service, body: 'x' })
    expect(new URLSearchParams(viaService.body).get('MessagingServiceSid')).toBe(service)
    const bare = twilioMessageRequest(CONNECTION, { to: '+1', body: 'x' })
    expect(new URLSearchParams(bare.body).has('From')).toBe(false)
  })
})

describe('twilioAnswer', () => {
  test('a created message is its id', () => {
    expect(twilioAnswer(201, JSON.stringify({ sid: 'SM1' }))).toEqual({ ok: true, id: 'SM1' })
  })

  test('a spent budget is told apart from a failure', () => {
    expect(twilioAnswer(429, JSON.stringify({ code: 20_429 }))).toMatchObject({
      ok: false,
      reason: 'budget-exhausted',
    })
    expect(twilioAnswer(500, JSON.stringify({ code: 20_500 }))).toEqual({
      ok: false,
      reason: 'failed',
      message: 'HTTP 500, provider error 20500',
    })
    expect(twilioAnswer(502, '<html>bad gateway</html>')).toMatchObject({ reason: 'failed' })
  })
})

/** Send one code through the live adapter; the result, success or failure. */
const send = (connection: SmsConnection) =>
  Effect.runPromise(
    Effect.result(
      Effect.gen(function* () {
        return yield* (yield* SmsSender).send(connection, {
          to: '+33639985678',
          body: 'HR: your signing code is 042917.',
        })
      }).pipe(Effect.provide(SmsSenderLive))
    )
  )

describe('SmsSenderLive', () => {
  const ORIGINAL = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
  let mode: 'ok' | 'budget' = 'ok'
  const bodies: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      bodies.push(await req.text())
      return mode === 'ok'
        ? Response.json({ sid: 'SM42' }, { status: 201 })
        : Response.json({ code: 20_429, message: 'Too Many Requests' }, { status: 429 })
    },
  })
  const local = { ...CONNECTION, baseUrl: `http://127.0.0.1:${String(server.port)}` }
  beforeAll(() => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
  })
  afterAll(async () => {
    if (ORIGINAL === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
    else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = ORIGINAL
    await server.stop(true)
  })

  test('answers the provider’s message id', async () => {
    mode = 'ok'
    const sent = await send(local)
    expect(sent._tag === 'Success' && sent.success).toBe('SM42')
    expect(bodies.at(-1)).toContain('Body=HR')
  })

  test('a refusal names the status and provider code, never the code it carried', async () => {
    mode = 'budget'
    const sent = await send(local)
    expect(sent._tag).toBe('Failure')
    if (sent._tag !== 'Failure') return
    expect(sent.failure.reason).toBe('budget-exhausted')
    expect(sent.failure.message).not.toContain('042917')
    expect(sent.failure.message).not.toContain('auth-token')
  })

  test('a connection with no credential sends nothing', async () => {
    const before = bodies.length
    const sent = await send({ ...local, password: '' })
    expect(sent._tag === 'Failure' && sent.failure.reason).toBe('unconfigured')
    expect(bodies).toHaveLength(before)
  })
})
