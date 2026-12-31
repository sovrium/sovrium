/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataParseXmlActionSchema } from './parse-xml'

const decode = Schema.decodeUnknownSync(DataParseXmlActionSchema)

const readOrder = (props: Record<string, unknown>) => ({
  name: 'readOrder',
  type: 'data',
  operator: 'parseXml',
  props: { xml: '{{trigger.data.body}}', ...props },
})

describe('DataParseXmlActionSchema', () => {
  test('should accept a document template with list paths and a size bound', () => {
    // GIVEN: a partner order read from a webhook body, its lines always a list
    // WHEN: it is decoded
    const decoded = decode(readOrder({ arrayPaths: ['order.item'], maxBytes: 65_536 }))

    // THEN: every prop is kept for the handler
    expect(decoded.props).toEqual({
      xml: '{{trigger.data.body}}',
      arrayPaths: ['order.item'],
      maxBytes: 65_536,
    })
  })

  test('should leave maxBytes absent so the handler applies its 1 MiB default', () => {
    // GIVEN / WHEN / THEN: nothing is defaulted in at decode time
    expect(decode(readOrder({})).props.maxBytes).toBeUndefined()
  })

  test('should refuse a size bound of zero, a fraction, or above 10 MiB', () => {
    // GIVEN: bounds that are no byte count, or wider than the step allows
    // WHEN / THEN: each is refused
    for (const maxBytes of [0, 1.5, 10 * 1024 * 1024 + 1]) {
      expect(() => decode(readOrder({ maxBytes }))).toThrow()
    }
  })

  test('should refuse a list path that is empty or has an empty segment', () => {
    // GIVEN: paths that name no element
    // WHEN / THEN: each is refused
    for (const path of ['', 'order..item', '.item']) {
      expect(() => decode(readOrder({ arrayPaths: [path] }))).toThrow()
    }
  })

  test('should refuse a step with no document to read', () => {
    // GIVEN: props without `xml`
    // WHEN / THEN: it is refused
    expect(() => decode({ ...readOrder({}), props: {} })).toThrow()
  })
})
