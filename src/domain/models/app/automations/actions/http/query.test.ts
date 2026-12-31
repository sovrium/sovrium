/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpGetActionSchema } from './get'
import { HttpQuerySchema } from './query'

describe('HttpQuerySchema', () => {
  test('accepts template strings, numbers, booleans and arrays of them', () => {
    const query = Schema.decodeSync(HttpQuerySchema)({
      email: '{{trigger.data.email}}',
      limit: 50,
      archived: false,
      status: ['open', 'pending'],
    })
    expect(query['status']).toEqual(['open', 'pending'])
    expect(query['limit']).toBe(50)
  })

  test('rejects a nested object, which has no single encoding', () => {
    expect(() =>
      Schema.decodeUnknownSync(HttpQuerySchema)({ filter: { status: 'open' } })
    ).toThrow()
  })

  test('rejects null', () => {
    expect(() => Schema.decodeUnknownSync(HttpQuerySchema)({ cursor: null })).toThrow()
  })

  test('is accepted on an HTTP GET action beside the url', () => {
    const action = Schema.decodeSync(HttpGetActionSchema)({
      name: 'findLead',
      type: 'http',
      operator: 'get',
      props: {
        url: 'https://api.lemlist.com/api/leads',
        connection: 'lemlist',
        query: { email: 'claire+test@atelier.example' },
      },
    })
    expect(action.props.query?.['email']).toBe('claire+test@atelier.example')
  })
})
