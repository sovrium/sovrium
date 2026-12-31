/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Unit tests for the Twilio-style SMS double: credentials, the three modes, code reading. */

import { afterEach, describe, expect, test } from 'bun:test'
import { startSmsDouble, type SmsDouble } from './sms-double'

const doubles: SmsDouble[] = []

afterEach(async () => {
  for (const sms of doubles.splice(0)) await sms.stop()
})

const start = async (...args: Parameters<typeof startSmsDouble>): Promise<SmsDouble> => {
  const sms = await startSmsDouble(...args)
  doubles.push(sms)
  return sms
}

const send = (sms: SmsDouble, to: string, body: string, auth = true): Promise<Response> =>
  fetch(`${sms.url}/2010-04-01/Accounts/${sms.accountSid}/Messages.json`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(auth
        ? {
            authorization: `Basic ${Buffer.from(`${sms.accountSid}:${sms.authToken}`).toString('base64')}`,
          }
        : {}),
    },
    body: new URLSearchParams({ To: to, From: '+12025550106', Body: body }).toString(),
  })

describe('startSmsDouble', () => {
  test('ok: answers 201 like Twilio and records per destination', async () => {
    const sms = await start()
    const res = await send(sms, '+33639980001', 'Your signing code is 123456.')
    expect(res.status).toBe(201)
    const json = (await res.json()) as { sid: string; status: string; to: string }
    expect(json.sid).toStartWith('SM')
    expect(json.status).toBe('queued')
    await send(sms, '+33639980002', 'Your signing code is 654321.')
    await send(sms, '+33639980001', 'Your new code: 111222')
    expect(sms.sent()).toHaveLength(3)
    expect(sms.sent('+33639980001')).toHaveLength(2)
    expect(sms.lastCode('+33639980001')).toBe('111222')
    expect(sms.lastCode('+33639980002')).toBe('654321')
    expect(sms.lastCode('+33639980009')).toBeUndefined()
  })

  test('wrong credentials: 401 with error 20003 in every mode', async () => {
    const sms = await start()
    const res = await send(sms, '+33639980001', 'code 123456', false)
    expect(res.status).toBe(401)
    expect(((await res.json()) as { code: number }).code).toBe(20_003)
    expect(sms.sent()).toHaveLength(0)
    expect(sms.rejected).toEqual([{ status: 401, code: 20_003, to: '+33639980001' }])
  })

  test('budget-exhausted: 429 with error 20429, nothing recorded', async () => {
    const sms = await start({ mode: 'budget-exhausted' })
    const res = await send(sms, '+33639980001', 'code 123456')
    expect(res.status).toBe(429)
    expect(((await res.json()) as { code: number }).code).toBe(20_429)
    expect(sms.sent()).toHaveLength(0)
  })

  test('exhaustAfter: accepts n messages, then answers budget-exhausted', async () => {
    const sms = await start({ exhaustAfter: 2 })
    expect((await send(sms, '+33639980001', 'a 000001')).status).toBe(201)
    expect((await send(sms, '+33639980001', 'b 000002')).status).toBe(201)
    expect((await send(sms, '+33639980001', 'c 000003')).status).toBe(429)
    expect(sms.lastCode('+33639980001')).toBe('000002')
  })

  test('failing: 500 with error 20500; setMode recovers', async () => {
    const sms = await start({ mode: 'failing' })
    const res = await send(sms, '+33639980001', 'code 123456')
    expect(res.status).toBe(500)
    expect(((await res.json()) as { code: number }).code).toBe(20_500)
    sms.setMode('ok')
    expect(sms.mode).toBe('ok')
    expect((await send(sms, '+33639980001', 'code 123456')).status).toBe(201)
  })

  test('waitForMessage resolves on arrival and times out otherwise', async () => {
    const sms = await start()
    const waiting = sms.waitForMessage('+33639980001')
    await send(sms, '+33639980001', 'code 987654')
    expect((await waiting).body).toContain('987654')
    await expect(sms.waitForMessage('+33639980002', { timeoutMs: 150 })).rejects.toThrow()
  })
})
