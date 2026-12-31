/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { inlineSignRequestFieldsSchema } from './signatures'

const decode = (value: unknown) => Schema.decodeUnknownSync(inlineSignRequestFieldsSchema)(value)

describe('inlineSignRequestFieldsSchema', () => {
  test('names the page and the digest of the statement shown, never the statement', () => {
    const fields = decode({
      consent: 'true',
      method: 'typed',
      typedName: 'Ada Lovelace',
      page: 'quote_detail',
      statementDigest: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      statement: 'I accept anything',
    })
    expect('statement' in fields).toBe(false)
    expect(fields.page).toBe('quote_detail')
  })

  test('refuses a digest that is not SHA-256 hex', () => {
    expect(() =>
      decode({ consent: 'true', method: 'drawn', page: 'quote_detail', statementDigest: 'abc' })
    ).toThrow()
  })
})
