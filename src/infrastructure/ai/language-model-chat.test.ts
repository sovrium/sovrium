/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as AiError from 'effect/ai/AiError'
import { toPortError } from './language-model-chat'

const failure = (reason: AiError.AiErrorReason): AiError.AiError =>
  AiError.make({ module: 'OpenAiClient', method: 'createResponse', reason })

describe('toPortError — a malformed provider reply', () => {
  // An undecodable provider response reaches the port as `InvalidOutputError`
  // or as `InvalidResponseError`: both tags read as the same malformed-reply
  // 502.
  test.each([
    ['InvalidResponseError', new AiError.InvalidResponseError({ description: 'bad body' })],
    ['InvalidOutputError', new AiError.InvalidOutputError({ description: 'bad body' })],
  ])('%s maps to a 502 naming the malformed response', (_tag, reason) => {
    const error = toPortError(failure(reason), 1000)

    expect(error._tag).toBe('AiProviderError')
    expect(error.message).toContain('malformed chat-completion response')
    expect('statusCode' in error ? error.statusCode : undefined).toBe(502)
  })
})

describe('toPortError — a status the provider answered', () => {
  // `toPortError` reads `reason.http.response.status` and `reason.http.body`
  // through a structural cast, so a typecheck cannot see the fields move. These pin
  // those two fields, built the way both adapters build them
  // (`reasonFromHttpStatus` with an HTTP context).
  const statusRows: ReadonlyArray<readonly [number, AiError.AiErrorReason['_tag']]> = [
    [400, 'InvalidRequestError'],
    [401, 'AuthenticationError'],
    [429, 'RateLimitError'],
    [503, 'InternalProviderError'],
  ]

  test.each(statusRows)('HTTP %d keeps its status and body excerpt', (status, tag) => {
    const reason = AiError.reasonFromHttpStatus({
      status,
      http: { response: { status, headers: {} }, body: 'provider said no' },
    })
    expect(reason._tag).toBe(tag)

    const error = toPortError(failure(reason), 1000)

    expect(error._tag).toBe('AiProviderError')
    expect('statusCode' in error ? error.statusCode : undefined).toBe(status)
    expect(error.message).toBe(`AI provider returned HTTP ${String(status)}: provider said no`)
  })

  /** Whether the port error of a refusal says the account has no credit left. */
  const saysNoCredit = (status: number, body: string): boolean => {
    const reason = AiError.reasonFromHttpStatus({
      status,
      http: { response: { status, headers: {} }, body },
    })
    const error = toPortError(failure(reason), 1000)
    return 'noCredit' in error && error.noCredit === true
  }

  test.each([
    [402, ''],
    [
      429,
      `{"error":{"message":"${'You have used all of it. '.repeat(20)}","type":"insufficient_quota"}}`,
    ],
    [400, '{"error":{"message":"Your credit balance is too low to access the API."}}'],
    [429, '{"error":{"message":"Your prepayment credits are depleted."}}'],
  ])('HTTP %d is read as no credit left, however long the answer', (status, body) => {
    expect(saysNoCredit(status, body)).toBe(true)
  })

  test.each([
    [429, 'You exceeded your current quota, please check your plan and billing details.'],
    [429, 'Free models are limited to 50 requests a day. Add 10 credits to unlock 1000.'],
    [429, 'Rate limit reached for requests'],
    [503, 'The model is overloaded. Please try again later.'],
  ])('HTTP %d saying "%s" is not', (status, body) => {
    expect(saysNoCredit(status, body)).toBe(false)
  })

  test('a reason without an HTTP context falls through to a 502', () => {
    const error = toPortError(failure(AiError.reasonFromHttpStatus({ status: 429 })), 1000)

    expect('statusCode' in error ? error.statusCode : undefined).toBe(502)
  })
})

describe('toPortError — a request that never got an answer', () => {
  test('a NetworkError is a 502 naming the transport failure', () => {
    const reason = new AiError.NetworkError({
      reason: 'TransportError',
      method: 'POST',
      url: 'https://provider.example/v1/chat/completions',
      description: 'connection refused',
    })

    const error = toPortError(failure(reason), 1000)

    expect('statusCode' in error ? error.statusCode : undefined).toBe(502)
    expect(error.message).toBe('AI provider request failed: connection refused')
  })
})
