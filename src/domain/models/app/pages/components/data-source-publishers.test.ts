/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  SharedFilterLeafPublisherSchema,
  SharedFilterParamPublisherSchema,
  SharedFilterPublisherSchema,
  SharedFilterRangePublisherSchema,
} from './data-source-publishers'

describe('SharedFilterPublisherSchema', () => {
  const decode = Schema.decodeUnknownSync(SharedFilterPublisherSchema)

  test('accepts a channel and the param it contributes', () => {
    expect(decode({ bindTo: 'runs-filter', param: 'automationName' })).toEqual({
      bindTo: 'runs-filter',
      param: 'automationName',
    })
  })

  test('names the channel with the same key a subscriber uses, in both forms', () => {
    // Deliberately the same word, because it is deliberately the same string —
    // a validator comparing `bindTo` to `bindTo` is one a reader can check by
    // eye. It is NOT the publisher's own component id: two selectors drive one
    // grid, and a subscriber's `bindTo` names a single channel.
    expect(Object.keys(SharedFilterParamPublisherSchema.fields).toSorted()).toEqual([
      'bindTo',
      'param',
      'url',
    ])
    expect(Object.keys(SharedFilterLeafPublisherSchema.fields).toSorted()).toEqual([
      'bindTo',
      'field',
      'operator',
      'url',
      'value',
    ])
  })

  test('accepts a condition: a field and an operator instead of a param', () => {
    expect(decode({ bindTo: 'deals', field: 'stage', operator: 'eq' })).toEqual({
      bindTo: 'deals',
      field: 'stage',
      operator: 'eq',
    })
  })

  test('a switch or toggle condition may name the value it compares while on', () => {
    expect(
      decode({ bindTo: 'tickets', field: 'status', operator: 'eq', value: 'open' })
    ).toMatchObject({ value: 'open' })
    expect(
      decode({ bindTo: 'tickets', field: 'archived', operator: 'eq', value: true })
    ).toMatchObject({ value: true })
  })

  test('refuses a condition with no operator, and an operator the filter vocabulary lacks', () => {
    expect(() => decode({ bindTo: 'deals', field: 'stage' })).toThrow()
    expect(() => decode({ bindTo: 'deals', field: 'stage', operator: 'like' })).toThrow()
  })

  test('takes an opt-in address mirror on either form', () => {
    expect(decode({ bindTo: 'deals', param: 'stage', url: true })).toMatchObject({ url: true })
    expect(decode({ bindTo: 'deals', field: 'stage', operator: 'eq', url: true })).toMatchObject({
      url: true,
    })
  })

  test('requires both keys', () => {
    expect(() => decode({ bindTo: 'runs-filter' })).toThrow()
    expect(() => decode({ param: 'status' })).toThrow()
  })

  test('refuses an empty channel or param', () => {
    expect(() => decode({ bindTo: '', param: 'status' })).toThrow()
    expect(() => decode({ bindTo: 'runs-filter', param: '' })).toThrow()
  })
})

describe('SharedFilterRangePublisherSchema', () => {
  const decode = Schema.decodeUnknownSync(SharedFilterRangePublisherSchema)

  test('a period publishes as two conditions on one date field', () => {
    expect(decode({ bindTo: 'deals', field: 'closing' })).toEqual({
      bindTo: 'deals',
      field: 'closing',
    })
  })

  test('or as two request params', () => {
    expect(decode({ bindTo: 'period', params: { from: 'from', to: 'to' }, url: true })).toEqual({
      bindTo: 'period',
      params: { from: 'from', to: 'to' },
      url: true,
    })
  })

  test('refuses a period with one end only', () => {
    expect(() => decode({ bindTo: 'period', params: { to: 'to' } })).toThrow()
  })
})
