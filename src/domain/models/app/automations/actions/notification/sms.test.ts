/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { NotificationActionSchema } from './notification-action'
import { NotificationSmsActionSchema } from './sms'

const decode = Schema.decodeUnknownSync(NotificationSmsActionSchema)
const decodeFamily = Schema.decodeUnknownSync(NotificationActionSchema)

const textCustomer = (to: unknown) => ({
  name: 'textCustomer',
  type: 'notification',
  operator: 'sms',
  props: { to, body: 'Your order {{trigger.record.reference}} has shipped.' },
})

describe('NotificationSmsActionSchema', () => {
  test('should accept one templated number and a templated body', () => {
    const action = decode(textCustomer('{{trigger.record.phone}}'))
    expect(action.props.to).toBe('{{trigger.record.phone}}')
    expect(action.props.body).toContain('{{trigger.record.reference}}')
  })

  test('should accept a list of up to ten numbers', () => {
    const numbers = Array.from({ length: 10 }, (_, i) => `+3363998567${String(i)}`)
    expect(decode(textCustomer(numbers)).props.to).toHaveLength(10)
  })

  test('should refuse an empty list and a list of eleven numbers', () => {
    expect(() => decode(textCustomer([]))).toThrow()
    expect(() =>
      decode(textCustomer(Array.from({ length: 11 }, (_, i) => `+3363998567${String(i)}`)))
    ).toThrow()
  })

  test('should refuse a step without a body', () => {
    expect(() =>
      decode({ ...textCustomer('+33639985678'), props: { to: '+33639985678' } })
    ).toThrow()
  })

  test('should be one operator of the notification family', () => {
    const action = decodeFamily(textCustomer('+33639985678'))
    expect(action.operator).toBe('sms')
  })
})
