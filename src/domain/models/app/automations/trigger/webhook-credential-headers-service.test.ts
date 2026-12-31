/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  automationWebhookCredentialHeaderNames,
  DEFAULT_WEBHOOK_API_KEY_HEADER,
  DEFAULT_WEBHOOK_SIGNATURE_HEADER,
  redactRunTriggerData,
  webhookCredentialHeaderNames,
} from './webhook-credential-headers-service'
import type { Trigger } from './trigger'

describe('webhookCredentialHeaderNames', () => {
  test('an apiKey webhook names the header it reads, or the default', () => {
    expect(
      webhookCredentialHeaderNames({ auth: { type: 'apiKey', header: 'X-Partner-Access' } })
    ).toEqual(['X-Partner-Access'])
    expect(webhookCredentialHeaderNames({ auth: { type: 'apiKey' } })).toEqual([
      DEFAULT_WEBHOOK_API_KEY_HEADER,
    ])
  })

  test('an hmac webhook names its signature header, or the default', () => {
    expect(
      webhookCredentialHeaderNames({ auth: { type: 'hmac', header: 'X-Shop-Digest' } })
    ).toEqual(['X-Shop-Digest'])
    expect(webhookCredentialHeaderNames({ auth: { type: 'hmac' } })).toEqual([
      DEFAULT_WEBHOOK_SIGNATURE_HEADER,
    ])
  })

  test('bearer, basic, session and an open webhook name nothing beyond the standard headers', () => {
    for (const type of ['bearer', 'basic', 'session'] as const) {
      expect(webhookCredentialHeaderNames({ auth: { type } })).toEqual([])
    }
    expect(webhookCredentialHeaderNames({})).toEqual([])
  })
})

describe('automationWebhookCredentialHeaderNames', () => {
  test('collects every webhook entry and ignores the other types', () => {
    const triggers = [
      { type: 'webhook', name: 'a', auth: { type: 'apiKey', header: 'X-One' } },
      { type: 'cron', schedule: '0 * * * *' },
      { type: 'webhook', name: 'b', auth: { type: 'hmac' } },
    ] as unknown as ReadonlyArray<Trigger>
    expect(automationWebhookCredentialHeaderNames({ triggers })).toEqual([
      'X-One',
      DEFAULT_WEBHOOK_SIGNATURE_HEADER,
    ])
  })

  test('an automation no longer in the config names nothing', () => {
    expect(automationWebhookCredentialHeaderNames(undefined)).toEqual([])
  })
})

describe('redactRunTriggerData', () => {
  test("hides the header the automation's webhook names, and the standard ones", () => {
    const triggers = [
      { type: 'webhook', auth: { type: 'apiKey', header: 'X-Partner-Access' } },
    ] as unknown as ReadonlyArray<Trigger>
    expect(
      redactRunTriggerData(
        {
          body: { orderId: 'A' },
          headers: { 'x-partner-access': 'pk_1', cookie: 's', accept: 'x' },
        },
        { triggers }
      )
    ).toEqual({
      body: { orderId: 'A' },
      headers: { 'x-partner-access': '***', cookie: '***', accept: 'x' },
    })
  })

  test('a run of an automation no longer in the config still hides the standard headers', () => {
    expect(redactRunTriggerData({ headers: { authorization: 'Bearer t' } }, undefined)).toEqual({
      headers: { authorization: '***' },
    })
  })
})
