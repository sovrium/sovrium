/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fromRecordsApiOperator,
  toRecordsApiFilterParam,
  toRecordsApiOperator,
} from './data-filter-api-service'

describe('toRecordsApiFilterParam', () => {
  test('translates page operators into the records API vocabulary', () => {
    const param = toRecordsApiFilterParam([
      { field: 'environment', operator: 'eq', value: 'production' },
      { field: 'size', operator: 'gte', value: 3 },
      { field: 'note', operator: 'isEmpty' },
    ])
    expect(JSON.parse(param ?? '')).toEqual({
      and: [
        { field: 'environment', operator: 'equals', value: 'production' },
        { field: 'size', operator: 'greaterThanOrEqual', value: 3 },
        { field: 'note', operator: 'isEmpty' },
      ],
    })
  })

  test('is undefined when there is no condition', () => {
    expect(toRecordsApiFilterParam(undefined)).toBeUndefined()
    expect(toRecordsApiFilterParam([])).toBeUndefined()
  })
})

describe('toRecordsApiOperator', () => {
  test('translates a page operator and refuses anything else', () => {
    expect(toRecordsApiOperator('gte')).toBe('greaterThanOrEqual')
    expect(toRecordsApiOperator('between')).toBe('between')
    expect(toRecordsApiOperator('toString')).toBeUndefined()
  })
})

describe('fromRecordsApiOperator', () => {
  test('reads a records-API operator back into the page vocabulary', () => {
    expect(fromRecordsApiOperator('greaterThanOrEqual')).toBe('gte')
    expect(fromRecordsApiOperator('equals')).toBe('eq')
  })

  test('answers undefined for a string that is not one', () => {
    expect(fromRecordsApiOperator('gte')).toBeUndefined()
    expect(fromRecordsApiOperator('constructor')).toBeUndefined()
  })
})
