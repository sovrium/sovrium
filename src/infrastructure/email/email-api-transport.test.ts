/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sendThroughEmailApi } from './email-api-transport'

/** A local stand-in for a provider: answers what the path asks for. */
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: (request) => {
    const path = new URL(request.url).pathname
    if (path.startsWith('/refuse')) {
      return Response.json({ message: 'Key xkeysib-revoked not found' }, { status: 401 })
    }
    return Response.json({ messageId: '<1@relay>' }, { status: 201 })
  },
})

afterAll(() => server.stop(true))

const brevo = (base: string) =>
  ({ kind: 'brevo', apiKey: 'xkeysib-revoked', baseUrl: `${server.url.origin}${base}` }) as const

const MESSAGE = { from: 'a@b.test', to: 'c@d.test', subject: 'S', html: '<p>H</p>' }

describe('sendThroughEmailApi', () => {
  test("succeeds with the provider's message id", async () => {
    expect(await Effect.runPromise(sendThroughEmailApi(brevo('/ok'), MESSAGE))).toBe('<1@relay>')
  })

  test('fails naming the provider and the status, with the key redacted', async () => {
    const result = await Effect.runPromise(
      Effect.result(sendThroughEmailApi(brevo('/refuse'), MESSAGE))
    )
    expect(result._tag).toBe('Failure')
    const error = result._tag === 'Failure' ? result.failure : undefined
    expect(error?.status).toBe(401)
    expect(error?.message).toBe('Brevo refused the message with HTTP 401: Key [redacted] not found')
  })

  test('fails naming the provider when it cannot be reached', async () => {
    const result = await Effect.runPromise(
      Effect.result(
        sendThroughEmailApi(
          { kind: 'resend', apiKey: 're_1', baseUrl: 'http://127.0.0.1:1' },
          MESSAGE
        )
      )
    )
    expect(result._tag === 'Failure' ? result.failure.message : '').toMatch(
      /^Resend could not be reached/
    )
  })
})
