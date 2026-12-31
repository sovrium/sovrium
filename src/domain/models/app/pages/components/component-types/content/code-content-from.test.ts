/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { CodeContentFromSchema } from './code-content-from'

const decode = Schema.decodeUnknownSync(CodeContentFromSchema)

const MINIMAL = {
  endpoint: '/api/admin/tables/overview',
  template: 'GET /api/tables/$record.name/records',
}

describe('CodeContentFromSchema', () => {
  test('accepts the minimal binding — an endpoint and a per-row template', () => {
    const parsed = decode(MINIMAL)
    expect(parsed.endpoint).toBe('/api/admin/tables/overview')
    expect(parsed.template).toBe('GET /api/tables/$record.name/records')
  })

  test('leaves the separator absent when the author omits it, for the resolver to read as a newline', () => {
    // A plain optional, not a decoding default: the domain layer may not name
    // `Effect`, and every `withDecodingDefault*` spelling takes one. The
    // newline lives in the resolver and in the field's own description, exactly
    // as `rowsKey`'s 'items' default does in the shared rows envelope.
    expect(decode(MINIMAL).separator).toBeUndefined()
  })

  test('honours a declared separator, including an inline one', () => {
    expect(decode({ ...MINIMAL, separator: ', ' }).separator).toBe(', ')
  })

  test('accepts an empty-result fallback, the rows key, and static query params', () => {
    const parsed = decode({
      ...MINIMAL,
      rowsKey: 'by_table',
      query: { limit: 4, includeSystem: false, sort: 'name' },
      empty: 'GET /api/tables/{table}/records',
    })
    expect(parsed.rowsKey).toBe('by_table')
    expect(parsed.query).toEqual({ limit: 4, includeSystem: false, sort: 'name' })
    expect(parsed.empty).toBe('GET /api/tables/{table}/records')
  })

  test('rejects a binding with no endpoint', () => {
    expect(() => decode({ template: '$record.name' })).toThrow()
  })

  test('rejects an empty endpoint string', () => {
    // An empty string would resolve to the page's own URL and fold the HTML
    // document into a code block, which is a far stranger failure than a
    // decode error naming the field.
    expect(() => decode({ ...MINIMAL, endpoint: '' })).toThrow()
  })

  test('rejects a binding with no template', () => {
    expect(() => decode({ endpoint: '/api/admin/tables/overview' })).toThrow()
  })

  test('rejects an empty template string', () => {
    expect(() => decode({ ...MINIMAL, template: '' })).toThrow()
  })

  test('rejects a query param whose value is neither string, number, nor boolean', () => {
    // The value is percent-encoded into a query string; an object would
    // stringify to `[object Object]` and silently request the wrong rows.
    expect(() => decode({ ...MINIMAL, query: { filter: { eq: 'x' } } })).toThrow()
  })

  test('carries no field that would duplicate a rows-envelope option it cannot honour', () => {
    // Structural guard on the SPECIALIZED-source decision. `idKey`, `totalKey`,
    // `param`, `bindTo` and `sharedFilter` all have referents in
    // `SystemSourceSchema` and NONE in a string fold: there is no row identity
    // to key, no count to display, no route segment to inject, and no sibling
    // selector to subscribe to. Admitting any of them would publish an option
    // that validates and does nothing.
    const fields = Object.keys(CodeContentFromSchema.fields).sort()
    expect(fields).toEqual(['empty', 'endpoint', 'query', 'rowsKey', 'separator', 'template'])
  })
})
