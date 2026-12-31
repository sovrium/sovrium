/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataBuildXmlActionSchema } from './build-xml'

const decode = Schema.decodeUnknownSync(DataBuildXmlActionSchema)

const writeInvoice = (props: Record<string, unknown>) => ({
  name: 'writeInvoice',
  type: 'data',
  operator: 'buildXml',
  props: { value: '{{readOrder.result.order}}', root: 'invoice', ...props },
})

describe('DataBuildXmlActionSchema', () => {
  test('should accept a template or an object as the data to write', () => {
    // GIVEN: an invoice built from a parsed order, and one written out in the config
    // WHEN: each is decoded
    // THEN: the value is kept as written
    expect(decode(writeInvoice({})).props.value).toBe('{{readOrder.result.order}}')
    expect(
      decode(writeInvoice({ value: { '@number': 'INV-7', total: '{{trigger.data.total}}' } })).props
        .value
    ).toEqual({ '@number': 'INV-7', total: '{{trigger.data.total}}' })
  })

  test('should keep the declaration switch and leave it absent by default', () => {
    // GIVEN / WHEN / THEN: false is kept, absent stays absent (the handler defaults to true)
    expect(decode(writeInvoice({ declaration: false })).props.declaration).toBe(false)
    expect(decode(writeInvoice({})).props.declaration).toBeUndefined()
  })

  test('should refuse a root that is not an XML element name', () => {
    // GIVEN: roots no XML document can open with
    // WHEN / THEN: each is refused
    for (const root of ['', '1invoice', 'in voice', '<invoice>']) {
      expect(() => decode(writeInvoice({ root }))).toThrow()
    }
  })

  test('should refuse a step with no root', () => {
    // GIVEN: props without `root`
    const { root: _dropped, ...withoutRoot } = writeInvoice({}).props
    // WHEN / THEN: it is refused
    expect(() => decode({ ...writeInvoice({}), props: withoutRoot })).toThrow()
  })
})
