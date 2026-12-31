/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ButtonVariantSchema } from './button-variant'
import { ButtonVariantSchema as ReExported } from './shared-schemas'

describe('ButtonVariantSchema', () => {
  test('accepts every member of the button vocabulary', () => {
    const decode = Schema.decodeUnknownSync(ButtonVariantSchema)
    const variants = ['default', 'destructive', 'outline', 'secondary', 'ghost', 'link', 'fab']
    expect(variants.map((variant) => decode(variant) as string)).toEqual(variants)
  })

  test('refuses a word outside the vocabulary', () => {
    expect(() => Schema.decodeUnknownSync(ButtonVariantSchema)('primary')).toThrow()
  })

  test('decodes the same words through the shared-schemas re-export its readers import', () => {
    expect(Schema.decodeSync(ReExported)('secondary')).toBe('secondary')
    expect(() => Schema.decodeUnknownSync(ReExported)('primary')).toThrow()
  })
})
