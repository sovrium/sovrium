/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpRequestActionSchema } from './request'

describe('HttpRequestActionSchema', () => {
  test('should accept valid HTTP request action', () => {
    const input = {
      name: 'fetchData',
      type: 'http',
      operator: 'request',
      props: {
        url: 'https://api.example.com/users',
        method: 'GET',
      },
    }
    const result = Schema.decodeUnknownSync(HttpRequestActionSchema)(input)
    expect(result.type).toBe('http')
    expect(result.operator).toBe('request')
    expect(result.props.method).toBe('GET')
  })

  test('should accept with all optional fields', () => {
    const input = {
      name: 'postData',
      type: 'http',
      operator: 'request',
      props: {
        url: 'https://api.example.com/webhooks',
        method: 'POST',
        headers: { Authorization: 'Bearer $env.API_KEY' },
        body: { event: 'user_created' },
        contentType: 'json',
        timeout: 10_000,
      },
    }
    const result = Schema.decodeUnknownSync(HttpRequestActionSchema)(input)
    expect(result.props.headers).toEqual({ Authorization: 'Bearer $env.API_KEY' })
    expect(result.props.contentType).toBe('json')
    expect(result.props.timeout).toBe(10_000)
  })

  test('should accept string body', () => {
    const input = {
      name: 'sendXml',
      type: 'http',
      operator: 'request',
      props: {
        url: 'https://api.example.com',
        method: 'POST',
        body: '<xml>data</xml>',
        contentType: 'xml',
      },
    }
    const result = Schema.decodeUnknownSync(HttpRequestActionSchema)(input)
    expect(result.props.body).toBe('<xml>data</xml>')
  })

  test('should reject missing url', () => {
    const input = {
      name: 'bad',
      type: 'http',
      operator: 'request',
      props: { method: 'GET' },
    }
    expect(() => Schema.decodeUnknownSync(HttpRequestActionSchema)(input)).toThrow()
  })

  test('should reject invalid method', () => {
    const input = {
      name: 'bad',
      type: 'http',
      operator: 'request',
      props: { url: 'https://example.com', method: 'OPTIONS' },
    }
    expect(() => Schema.decodeUnknownSync(HttpRequestActionSchema)(input)).toThrow()
  })

  test('should reject timeout below minimum', () => {
    const input = {
      name: 'bad',
      type: 'http',
      operator: 'request',
      props: { url: 'https://example.com', method: 'GET', timeout: 500 },
    }
    expect(() => Schema.decodeUnknownSync(HttpRequestActionSchema)(input)).toThrow()
  })
})
