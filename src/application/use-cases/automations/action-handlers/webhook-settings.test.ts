/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { decodeDispatchedAction } from './decoded-handler'
import { WebhookResponseSettings, WebhookSendSettings } from './webhook'

const decodeSend = decodeDispatchedAction(WebhookSendSettings)
const decodeResponse = decodeDispatchedAction(WebhookResponseSettings)

const action = (operator: string, props: Readonly<Record<string, unknown>>) => ({
  name: `inline:webhook.${operator}`,
  type: 'webhook',
  operator,
  props,
})

const refusalOf = (result: Result.Result<unknown, { readonly error?: string }>): string =>
  Result.isFailure(result) ? (result.failure.error ?? '') : 'accepted'

describe('webhook/* settings decoded where the action is dispatched', () => {
  test('a method outside the five a webhook sends is refused', () => {
    expect(
      refusalOf(decodeSend(action('send', { url: 'https://x.test', method: 'TRACE' })))
    ).toStartWith('webhook.send refused: `method`')
  })

  test('a send without a url is refused before anything is signed or sent', () => {
    expect(refusalOf(decodeSend(action('send', { body: { ok: true } })))).toStartWith(
      'webhook.send refused: `url` — Required'
    )
  })

  test('a filled-in numeric header, a list body and an empty body are accepted', () => {
    expect(
      Result.isSuccess(
        decodeSend(action('send', { url: 'https://x.test', headers: { 'X-Id': 7 }, body: [1] }))
      )
    ).toBe(true)
    expect(
      Result.isSuccess(decodeSend(action('send', { url: 'https://x.test', body: null })))
    ).toBe(true)
  })

  test('a response status outside 100-599 is refused', () => {
    expect(refusalOf(decodeResponse(action('response', { status: 700 })))).toStartWith(
      'webhook.response refused: `status`'
    )
  })
})
