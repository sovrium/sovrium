/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { startsForOperator, webhookProvesSecret } from './operator-start-service'
import type { Trigger } from '.'

const webhook = (auth?: string) =>
  ({
    type: 'webhook',
    method: 'POST',
    ...(auth === undefined ? {} : { auth: { type: auth } }),
  }) as unknown as Extract<Trigger, { readonly type: 'webhook' }>

const SECRET = ['bearer', 'apiKey', 'basic', 'hmac']

describe('webhookProvesSecret', () => {
  test('is so of every scheme checking a secret of the webhook', () => {
    for (const type of SECRET) expect(webhookProvesSecret(webhook(type))).toBe(true)
  })

  test('is not so of an open webhook, nor of one that asks who is calling', () => {
    for (const type of [undefined, 'public', 'session', 'projectKey']) {
      expect(webhookProvesSecret(webhook(type))).toBe(false)
    }
  })
})

describe('startsForOperator', () => {
  test('is so of a schedule, and of a webhook asking for a secret', () => {
    expect(startsForOperator({ type: 'cron', expression: '0 0 * * *' } as Trigger)).toBe(true)
    for (const type of SECRET) expect(startsForOperator(webhook(type))).toBe(true)
  })

  test('is not so of any other trigger', () => {
    for (const type of [undefined, 'public', 'session', 'projectKey']) {
      expect(startsForOperator(webhook(type))).toBe(false)
    }
    const others = [
      'manual',
      'record',
      'form',
      'comment',
      'signature',
      'auth',
      'email',
      'folder',
      'config-applied',
      'automation-call',
      'automation-failure',
    ]
    for (const type of others) {
      expect(startsForOperator({ type } as unknown as Trigger)).toBe(false)
    }
  })
})
