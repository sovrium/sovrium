/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DateParseActionSchema } from './parse'

describe('DateParseActionSchema', () => {
  test('should accept input + pattern', () => {
    const result = Schema.decodeSync(DateParseActionSchema)({
      name: 'readDueDate',
      type: 'date',
      operator: 'parse',
      props: { input: '{{trigger.data.dueDate}}', pattern: 'dd/MM/yyyy' },
    })
    expect(result.props.pattern).toBe('dd/MM/yyyy')
  })

  test('should accept a timezone for the wall-clock reading', () => {
    const result = Schema.decodeSync(DateParseActionSchema)({
      name: 'readDueDate',
      type: 'date',
      operator: 'parse',
      props: { input: '15/03/2026', pattern: 'dd/MM/yyyy', timezone: 'Europe/Paris' },
    })
    expect(result.props.timezone).toBe('Europe/Paris')
  })

  test('should reject an invalid IANA timezone', () => {
    expect(() =>
      Schema.decodeSync(DateParseActionSchema)({
        name: 'readDueDate',
        type: 'date',
        operator: 'parse',
        props: { input: '15/03/2026', pattern: 'dd/MM/yyyy', timezone: 'Nowhere/Nothing' },
      })
    ).toThrow()
  })

  test('should not carry a `locale` prop — locale name tokens are format-only', () => {
    // Guards the design decision, not just the type: if `locale` is ever added
    // here, `parse` starts implying it can read `mars`/`March`/`mar.`, which
    // `parseWithTokens` explicitly refuses (`TOKENS[].parseable`).
    const decoded = Schema.decodeSync(DateParseActionSchema)({
      name: 'readDueDate',
      type: 'date',
      operator: 'parse',
      props: { input: '15/03/2026', pattern: 'dd/MM/yyyy' },
    })
    expect(Object.keys(decoded.props)).not.toContain('locale')
  })
})
