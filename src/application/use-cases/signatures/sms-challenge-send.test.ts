/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Logger } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  SmsSendError,
  SmsSender,
  type OutgoingSms,
  type SmsConnection,
} from '@/application/ports/services/sms-sender'
import { smsConnectionOf, textSigningCode } from './sms-challenge-send'
import type { App } from '@/domain/models/app'

const ENV = {
  TWILIO_ACCOUNT_SID: 'AC-env',
  TWILIO_AUTH_TOKEN: 'secret-token',
  SMS_FROM: '+33639987000',
}

const app = {
  name: 'hr-signing',
  env: [
    { key: 'TWILIO_ACCOUNT_SID', required: false },
    { key: 'TWILIO_AUTH_TOKEN', required: false },
    { key: 'SMS_FROM', required: false },
  ],
  connections: [
    {
      name: 'twilio-main',
      type: 'basic',
      props: { username: '$env.TWILIO_ACCOUNT_SID', password: '$env.TWILIO_AUTH_TOKEN' },
    },
    { name: 'stripe', type: 'bearer', props: { token: '$env.STRIPE' } },
  ],
} as unknown as App

const flow = {
  verify: { sms: { connection: 'twilio-main', from: '$env.SMS_FROM' } },
} as never

describe('smsConnectionOf', () => {
  test('reads the credential from the environment, and the provider’s address by default', () => {
    expect(smsConnectionOf(app, 'twilio-main', ENV)).toEqual({
      provider: 'twilio',
      baseUrl: 'https://api.twilio.com',
      username: 'AC-env',
      password: 'secret-token',
    })
  })

  test('refuses a connection that is not a basic one, or not declared', () => {
    expect(smsConnectionOf(app, 'stripe', ENV)).toBeUndefined()
    expect(smsConnectionOf(app, 'missing', ENV)).toBeUndefined()
  })
})

/** Run `textSigningCode` against a sender, the log lines it wrote kept. */
const run = async (send: (connection: SmsConnection, message: OutgoingSms) => unknown) => {
  const lines: string[] = []
  const capture = Logger.make(({ message }) => {
    lines.push(JSON.stringify(message))
  })
  const result = await Effect.runPromise(
    Effect.result(
      textSigningCode({ app, flow, phone: '+33639985678', code: '042917', signer: 'employee' })
    ).pipe(
      Effect.provideService(ProcessEnv, ENV),
      Effect.provideService(SmsSender, {
        send: send as SmsSender['Service']['send'],
      }),
      Effect.provide(Logger.layer([capture]))
    )
  )
  return { result, lines }
}

describe('textSigningCode', () => {
  test('texts the code from the declared sender', async () => {
    const sent: OutgoingSms[] = []
    const { result } = await run((_connection, message) => {
      sent.push(message)
      return Effect.succeed('SM1')
    })
    expect(result._tag).toBe('Success')
    expect(sent).toEqual([
      {
        to: '+33639985678',
        from: '+33639987000',
        body: 'hr-signing: your signing code is 042917. It is valid 10 minutes. Never share it.',
      },
    ])
  })

  test('a provider out of budget is SMS_UNAVAILABLE, logged without the code or the credential', async () => {
    const { result, lines } = await run(() =>
      Effect.fail(
        new SmsSendError({ reason: 'budget-exhausted', message: 'HTTP 429, provider error 20429' })
      )
    )
    expect(result._tag === 'Failure' && result.failure.code).toBe('SMS_UNAVAILABLE')
    expect(lines.join('\n')).toContain('budget-exhausted')
    expect(lines.join('\n')).not.toContain('042917')
    expect(lines.join('\n')).not.toContain('secret-token')
  })
})
