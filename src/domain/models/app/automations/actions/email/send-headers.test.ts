/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EmailCategorySchema, EmailHeadersSchema, emailHeaderNameRefusal } from './send-headers'

describe('emailHeaderNameRefusal', () => {
  test('accepts X- headers, the List- headers and the threading headers, in any case', () => {
    for (const name of [
      'X-Campaign',
      'x-mailer-id',
      'List-Id',
      'List-Unsubscribe',
      'In-Reply-To',
      'Precedence',
      'Feedback-ID',
    ]) {
      expect(emailHeaderNameRefusal(name)).toBeUndefined()
    }
  })

  test('refuses a header the action owns, pointing at its prop', () => {
    expect(emailHeaderNameRefusal('From')).toContain('use `from`')
    expect(emailHeaderNameRefusal('BCC')).toContain('use `bcc`')
    expect(emailHeaderNameRefusal('Reply-To')).toContain('use `replyTo`')
    expect(emailHeaderNameRefusal('subject')).toContain('use `subject`')
  })

  test('refuses any other known header and a name that is not a header name', () => {
    expect(emailHeaderNameRefusal('Content-Type')).toContain('is not allowed')
    expect(emailHeaderNameRefusal('DKIM-Signature')).toContain('is not allowed')
    expect(emailHeaderNameRefusal('X Campaign')).toContain('is not a header name')
    expect(emailHeaderNameRefusal('X-Injected\r\nBcc')).toContain('is not a header name')
  })
})

describe('EmailHeadersSchema', () => {
  const decode = Schema.decodeUnknownSync(EmailHeadersSchema)

  test('keeps accepted headers and their template values', () => {
    expect(
      decode({ 'X-Campaign': '{{trigger.data.campaign}}', 'List-Id': 'News <news.example.com>' })
    ).toEqual({
      'X-Campaign': '{{trigger.data.campaign}}',
      'List-Id': 'News <news.example.com>',
    })
  })

  test('refuses the whole map when one name is refused, instead of dropping the key', () => {
    expect(() => decode({ 'X-Campaign': 'spring', To: 'someone@example.com' })).toThrow('use `to`')
  })

  test('refuses the same header written twice in different case', () => {
    expect(() => decode({ 'X-Campaign': 'a', 'x-campaign': 'b' })).toThrow('set twice')
  })

  test('refuses more than twenty headers', () => {
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`X-H${i}`, 'v']))
    expect(() => decode(many)).toThrow('at most 20')
  })
})

describe('EmailCategorySchema', () => {
  const decode = Schema.decodeUnknownSync(EmailCategorySchema)

  test('accepts a lower-case slug', () => {
    expect(decode('newsletter')).toBe('newsletter')
    expect(decode('product-updates-2026')).toBe('product-updates-2026')
  })

  test('refuses a template, upper case and spaces', () => {
    expect(() => decode('{{trigger.data.list}}')).toThrow()
    expect(() => decode('Newsletter')).toThrow()
    expect(() => decode('news letter')).toThrow()
  })
})
