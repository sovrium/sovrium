/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { checkReadModelParams, isParamRefusal } from './read-model-params-service'
import type { ReadModelParam } from './read-model'

const PARAMS: readonly ReadModelParam[] = [
  { name: 'client', type: 'id', required: true },
  { name: 'status', type: 'text' },
  { name: 'minimum', type: 'number', default: 10 },
  { name: 'from', type: 'date' },
  { name: 'open', type: 'boolean' },
]

describe('checkReadModelParams', () => {
  test('types each given value and fills a default', () => {
    const checked = checkReadModelParams(PARAMS, {
      client: '12',
      from: '2026-01-31',
      open: 'true',
      limit: '5',
    })
    expect(isParamRefusal(checked)).toBe(false)
    if (isParamRefusal(checked)) return
    expect([...checked.values]).toEqual([
      ['client', 12],
      ['minimum', 10],
      ['from', '2026-01-31'],
      ['open', true],
    ])
  })

  test('keeps SQL text as a text value', () => {
    const checked = checkReadModelParams(PARAMS, { client: '1', status: "x' OR '1'='1" })
    expect(isParamRefusal(checked) ? undefined : checked.values.get('status')).toBe("x' OR '1'='1")
  })

  test('holds a text value to 1,000 characters, naming the limit', () => {
    const atBound = checkReadModelParams(PARAMS, { client: '1', status: 's'.repeat(1000) })
    expect(isParamRefusal(atBound)).toBe(false)
    expect(checkReadModelParams(PARAMS, { client: '1', status: 's'.repeat(1001) })).toMatchObject({
      param: 'status',
      error: expect.stringContaining('1000 characters'),
    })
  })

  test('refuses an undeclared param first, then a missing one, then a mistyped one', () => {
    expect(checkReadModelParams(PARAMS, { colour: 'red' })).toMatchObject({ param: 'colour' })
    expect(checkReadModelParams(PARAMS, {})).toMatchObject({ param: 'client' })
    expect(checkReadModelParams(PARAMS, { client: 'northwind' })).toMatchObject({
      param: 'client',
      error: expect.stringContaining('client'),
    })
    expect(checkReadModelParams(PARAMS, { client: '1', minimum: 'a lot' })).toMatchObject({
      param: 'minimum',
    })
    expect(checkReadModelParams(PARAMS, { client: '1', from: '31/01/2026' })).toMatchObject({
      param: 'from',
    })
    expect(checkReadModelParams(PARAMS, { client: '1', open: 'yes' })).toMatchObject({
      param: 'open',
    })
  })

  test('refuses a number the engines cannot hold and an id past the exact integers', () => {
    expect(checkReadModelParams(PARAMS, { client: '1', minimum: '1e400' })).toMatchObject({
      param: 'minimum',
    })
    expect(checkReadModelParams(PARAMS, { client: '9999999999999999' })).toMatchObject({
      param: 'client',
    })
    const exact = checkReadModelParams(PARAMS, { client: '9007199254740991' })
    expect(isParamRefusal(exact) ? undefined : exact.values.get('client')).toBe(
      9_007_199_254_740_991
    )
  })

  test('never judges the API words limit, offset and sort', () => {
    expect(isParamRefusal(checkReadModelParams(undefined, { limit: 'x', sort: 'y' }))).toBe(false)
  })
})
