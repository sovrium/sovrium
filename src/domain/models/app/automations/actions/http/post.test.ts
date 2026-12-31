/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpPostActionSchema } from './post'

describe('HttpPostActionSchema', () => {
  const decode = Schema.decodeUnknownSync(HttpPostActionSchema)

  test('accepts valid POST action with body', () => {
    const result = decode({
      name: 'createUser',
      type: 'http',
      operator: 'post',
      props: {
        url: 'https://api.example.com/users',
        body: { name: '{{name}}' },
      },
    })
    expect(result.operator).toBe('post')
    expect(result.props.body).toEqual({ name: '{{name}}' })
  })

  test('accepts POST action with string body', () => {
    const result = decode({
      name: 'sendXml',
      type: 'http',
      operator: 'post',
      props: {
        url: 'https://api.example.com',
        body: '<data>value</data>',
        contentType: 'xml',
      },
    })
    expect(result.props.contentType).toBe('xml')
  })

  test('accepts POST without body', () => {
    const result = decode({
      name: 'trigger',
      type: 'http',
      operator: 'post',
      props: { url: 'https://api.example.com/trigger' },
    })
    expect(result.props.body).toBeUndefined()
  })

  test('rejects invalid contentType', () => {
    expect(() =>
      decode({
        name: 'post',
        type: 'http',
        operator: 'post',
        props: { url: 'https://example.com', contentType: 'html' },
      })
    ).toThrow()
  })
})
