/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpActionSchema } from './http-action'
import { HttpSearchActionSchema } from './search'

const decode = Schema.decodeUnknownSync(HttpSearchActionSchema)

const findCompany = (props: Record<string, unknown>) => ({
  name: 'findCompany',
  type: 'http',
  operator: 'search',
  props: { query: '{{trigger.record.company}} official site', ...props },
})

describe('HttpSearchActionSchema', () => {
  test('should accept a templated query with a limit and a language', () => {
    const action = decode(findCompany({ limit: 3, language: 'fr-FR' }))
    expect(action.props.limit).toBe(3)
    expect(action.props.language).toBe('fr-FR')
  })

  test('should accept a query alone', () => {
    expect(decode(findCompany({})).props.limit).toBeUndefined()
  })

  test('should refuse a limit outside 1 to 20 and a fractional one', () => {
    for (const limit of [0, 21, 2.5]) {
      expect(() => decode(findCompany({ limit }))).toThrow()
    }
  })

  test('should refuse a language that is not a language tag', () => {
    expect(() => decode(findCompany({ language: 'english please' }))).toThrow()
  })

  test('should be one operator of the http family', () => {
    expect(Schema.decodeUnknownSync(HttpActionSchema)(findCompany({})).operator).toBe('search')
  })
})
