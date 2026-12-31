/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseFilterParameter } from './filter-parser'
import type { Context } from 'hono'

const c = {} as Context
const fieldTypeOf = (field: string) =>
  (({ done: 'checkbox', seats: 'integer' }) as Record<string, string>)[field]

const parse = (filterParam: string) => {
  const result = parseFilterParameter({ filterParam, c, fieldTypeOf })
  if (!result.success) throw new Error('expected a parsed filter')
  return result.filter as unknown
}

describe('parseFilterParameter', () => {
  test('reads a checkbox literal in a JSON filter as a boolean, through nested groups', () => {
    const filter = JSON.stringify({
      and: [
        { field: 'done', operator: 'equals', value: 1 },
        { or: [{ field: 'done', operator: 'in', value: ['t', '0'] }] },
        { field: 'seats', operator: 'equals', value: 1 },
      ],
    })
    expect(parse(filter)).toEqual({
      and: [
        { field: 'done', operator: 'equals', value: true },
        { or: [{ field: 'done', operator: 'in', value: [true, false] }] },
        { field: 'seats', operator: 'equals', value: 1 },
      ],
    })
  })

  test('leaves a malformed or value-less JSON filter as written', () => {
    expect(parse('{"done":1}')).toEqual({ done: 1 })
    expect(parse('{"and":[{"field":"done","operator":"isTrue"}]}')).toEqual({
      and: [{ field: 'done', operator: 'isTrue' }],
    })
  })

  test('reads the field:value shorthand through the same coercion', () => {
    expect(parse('done:FALSE')).toEqual({
      and: [{ field: 'done', operator: 'equals', value: false }],
    })
    expect(parse('done:f')).toEqual({ and: [{ field: 'done', operator: 'equals', value: false }] })
    expect(parse('seats:1')).toEqual({ and: [{ field: 'seats', operator: 'equals', value: '1' }] })
  })
})
