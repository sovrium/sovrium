/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataLineItemsActionSchema } from './line-items'

const decode = Schema.decodeUnknownSync(DataLineItemsActionSchema)

const zipLines = (fields: Record<string, string>, separator?: string) => ({
  name: 'zipLines',
  type: 'data',
  operator: 'lineItems',
  props: { fields, ...(separator === undefined ? {} : { separator }) },
})

describe('DataLineItemsActionSchema', () => {
  test('should accept named templated fields and a separator', () => {
    const action = decode(
      zipLines({ sku: '{{trigger.data.body.skus}}', qty: '{{trigger.data.body.qty}}' }, ';')
    )
    expect(Object.keys(action.props.fields)).toEqual(['sku', 'qty'])
    expect(action.props.separator).toBe(';')
  })

  test('should refuse reserved and malformed field names, naming each', () => {
    for (const name of ['result', '__proto__', 'constructor', '1st', 'unit price']) {
      expect(() => decode(zipLines({ [name]: '{{trigger.data.body.x}}' }))).toThrow(name)
    }
  })

  test('should refuse an empty fields map and an empty separator', () => {
    expect(() => decode(zipLines({}))).toThrow('at least one field')
    expect(() => decode(zipLines({ sku: '{{trigger.data.body.skus}}' }, ''))).toThrow()
  })
})
