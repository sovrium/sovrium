/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PostgresFunctionsSchema, PostgresSchema } from '..'

const decode = Schema.decodeUnknownSync(PostgresFunctionsSchema)

const revenue = {
  name: 'customer_revenue',
  arguments: [{ name: 'customer', type: 'integer' }],
  returns: 'numeric',
  language: 'sql',
  body: 'SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer',
  call: ['admin', 'member'],
} as const

describe('PostgresFunctionsSchema', () => {
  test('accepts a scalar function called by two roles and a function returning rows', () => {
    const functions = [
      revenue,
      {
        name: 'top_customers',
        returns: {
          table: [
            { name: 'customer', type: 'text' },
            { name: 'revenue', type: 'numeric(12,2)' },
          ],
        },
        language: 'plpgsql',
        volatility: 'stable',
        body: 'BEGIN RETURN QUERY SELECT name, 0::numeric(12,2) FROM customers; END',
        call: 'authenticated',
      },
    ] as const
    expect(decode(functions)).toEqual(functions)
  })

  test('is read under postgres.functions', () => {
    expect(Schema.decodeSync(PostgresSchema)({ functions: [revenue] })).toEqual({
      functions: [revenue],
    })
  })

  test('refuses a name holding a quote, a dot, an upper-case letter, or more than 63 characters', () => {
    for (const name of ['revenue"x', 'public.revenue', 'Revenue', `f${'x'.repeat(63)}`]) {
      expect(() => decode([{ ...revenue, name }])).toThrow(
        `"${name}" cannot name a function: a name is a lower-case letter or underscore, then up to 62 lower-case letters, digits or underscores.`
      )
    }
    expect(decode([{ ...revenue, name: `f${'x'.repeat(62)}` }])[0]?.name).toHaveLength(63)
  })

  test('refuses an argument name the identifier rule refuses', () => {
    expect(() => decode([{ ...revenue, arguments: [{ name: 'a-b', type: 'integer' }] }])).toThrow(
      '"a-b" cannot name a function argument'
    )
  })

  test('refuses a type spelled with a semicolon or a quote', () => {
    expect(() =>
      decode([{ ...revenue, arguments: [{ name: 'customer', type: 'integer; DROP TABLE x' }] }])
    ).toThrow()
    expect(() => decode([{ ...revenue, returns: "text'" }])).toThrow()
  })

  test('refuses another language, an empty body and a body over 16,000 characters', () => {
    expect(() => decode([{ ...revenue, language: 'plpython3u' }])).toThrow()
    expect(() => decode([{ ...revenue, body: '' }])).toThrow()
    expect(() => decode([{ ...revenue, body: 'x'.repeat(16_001) }])).toThrow()
    expect(decode([{ ...revenue, body: 'x'.repeat(16_000) }])).toHaveLength(1)
  })

  test('refuses more than 20 arguments and an empty call list', () => {
    const arguments_ = Array.from({ length: 21 }, (_, index) => ({
      name: `a${index}`,
      type: 'integer',
    }))
    expect(() => decode([{ ...revenue, arguments: arguments_ }])).toThrow()
    expect(() => decode([{ ...revenue, call: [] }])).toThrow()
  })

  test('refuses the same name declared twice, whatever the arguments', () => {
    expect(() => decode([revenue, { ...revenue, arguments: [] }])).toThrow(
      'postgres.functions declares "customer_revenue" twice'
    )
  })
})
