/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { nodeKeyFields, NodeKeySchema } from './node-key'

describe('modules/node-key', () => {
  const decode = Schema.decodeUnknownSync(NodeKeySchema)

  test('accepts kebab-case keys, digits included', () => {
    expect(decode('hero-cta')).toBe('hero-cta')
    expect(decode('pricing-table-2026')).toBe('pricing-table-2026')
    expect(decode('kpi')).toBe('kpi')
  })

  test('refuses every spelling that is not kebab-case, naming the rule', () => {
    for (const bad of ['Hero-CTA', 'hero_cta', 'hero cta', '-hero', 'hero-', 'hero--cta', '']) {
      expect(() => decode(bad)).toThrow(/A node key is kebab-case/)
    }
  })

  test('the field is optional: a node without a key still decodes', () => {
    const decodeFields = Schema.decodeUnknownSync(Schema.Struct(nodeKeyFields))
    expect(decodeFields({})).toEqual({})
    expect(decodeFields({ key: 'hero-cta' })).toEqual({ key: 'hero-cta' })
  })

  test('the key is described for the published manual', () => {
    const annotations = NodeKeySchema.ast.annotations as { description?: string } | undefined
    expect(annotations?.description ?? '').toContain('unique within its page')
  })
})
