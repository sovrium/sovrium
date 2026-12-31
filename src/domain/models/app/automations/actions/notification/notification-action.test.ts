/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { NotificationActionSchema } from './notification-action'
import { MAX_SMS_RECIPIENTS } from './sms'

describe('NotificationActionSchema', () => {
  test('should decode the create operator', () => {
    const action = Schema.decodeSync(NotificationActionSchema)({
      name: 'notify',
      type: 'notification',
      operator: 'create',
      props: { kind: 'mention', recipients: ['{{trigger.user.id}}'], title: 'Hello' },
    })
    expect(action.operator).toBe('create')
  })

  test('should decode the sms operator', () => {
    const action = Schema.decodeSync(NotificationActionSchema)({
      name: 'textCustomer',
      type: 'notification',
      operator: 'sms',
      props: { to: '{{trigger.record.phone}}', body: 'Your order has shipped.' },
    })
    expect(action.operator).toBe('sms')
  })

  test('should refuse an operator that would mark a notification read', () => {
    expect(() =>
      Schema.decodeUnknownSync(NotificationActionSchema)({
        name: 'mark',
        type: 'notification',
        operator: 'markRead',
        props: { notificationId: '{{trigger.record.id}}' },
      })
    ).toThrow()
  })

  test('should refuse an sms step texting more than its recipient ceiling', () => {
    expect(() =>
      Schema.decodeSync(NotificationActionSchema)({
        name: 'textEveryone',
        type: 'notification',
        operator: 'sms',
        props: {
          to: Array.from({ length: MAX_SMS_RECIPIENTS + 1 }, (_, index) => `+3363998123${index}`),
          body: 'Hello',
        },
      })
    ).toThrow()
  })
})
