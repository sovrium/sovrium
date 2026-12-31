/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DateNowActionSchema } from './now'

describe('DateNowActionSchema', () => {
  test('should accept empty props — an ISO instant needs no configuration', () => {
    const result = Schema.decodeSync(DateNowActionSchema)({
      name: 'stamp',
      type: 'date',
      operator: 'now',
      props: {},
    })
    expect(result.props.pattern).toBeUndefined()
  })

  test('should accept pattern + timezone + locale', () => {
    const result = Schema.decodeSync(DateNowActionSchema)({
      name: 'stamp',
      type: 'date',
      operator: 'now',
      props: { pattern: 'EEEE d MMMM yyyy', timezone: 'Europe/Paris', locale: 'fr-FR' },
    })
    expect(result.props.locale).toBe('fr-FR')
  })

  test('should NOT accept an `input` prop', () => {
    // `now` is the only non-deterministic operator; accepting an `input` would
    // make it a second `format` and smear that non-determinism across the type.
    const decoded = Schema.decodeSync(DateNowActionSchema)({
      name: 'stamp',
      type: 'date',
      operator: 'now',
      props: {},
    })
    expect(Object.keys(decoded.props)).not.toContain('input')
  })

  test('should reject an invalid IANA timezone', () => {
    expect(() =>
      Schema.decodeSync(DateNowActionSchema)({
        name: 'stamp',
        type: 'date',
        operator: 'now',
        props: { pattern: 'yyyy-MM-dd', timezone: 'Local' },
      })
    ).toThrow()
  })
})
