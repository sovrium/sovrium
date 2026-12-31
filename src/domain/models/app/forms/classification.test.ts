/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormClassificationSchema } from './classification'

const decode = Schema.decodeUnknownSync(FormClassificationSchema)

describe('FormClassificationSchema', () => {
  test('accepts a label alone, and a label with a description and a column', () => {
    expect(decode({ label: 'Confidential' })).toEqual({ label: 'Confidential' })
    expect(
      decode({
        label: '$t:forms.classification.internal',
        description: 'Answers are read by the people team only.',
        column: 'classification',
      }).column
    ).toBe('classification')
  })

  test('refuses an empty label and a label over 60 characters', () => {
    expect(() => decode({ label: '' })).toThrow()
    expect(() => decode({ label: 'x'.repeat(61) })).toThrow()
    expect(decode({ label: 'x'.repeat(60) }).label).toHaveLength(60)
  })

  test('refuses a description over 500 characters and an empty column', () => {
    expect(() => decode({ label: 'Internal', description: 'x'.repeat(501) })).toThrow()
    expect(() => decode({ label: 'Internal', column: '' })).toThrow()
  })
})
