/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { generateAppJsonSchema } from '../../app-json-schema'
import { RETIRED_ACTION_OPERATORS } from './retired-operators'

type JsonNode = Record<string, unknown>

/** Every `type/operator` the published action union declares. */
const declarableKeys = (): ReadonlySet<string> => {
  const defs = generateAppJsonSchema()['$defs'] as Record<string, JsonNode>
  const seen = new Set<string>()
  const literals = (node: unknown): readonly string[] => {
    const obj = (node ?? {}) as JsonNode
    if (Array.isArray(obj['enum']))
      return obj['enum'].filter((v): v is string => typeof v === 'string')
    return typeof obj['const'] === 'string' ? [obj['const']] : []
  }
  const walk = (node: unknown): readonly string[] => {
    if (node === null || typeof node !== 'object') return []
    const obj = node as JsonNode
    const ref = obj['$ref']
    if (typeof ref === 'string') {
      const name = ref.split('/').pop() ?? ''
      if (seen.has(name)) return []
      seen.add(name)
      return walk(defs[name])
    }
    const properties = (obj['properties'] ?? {}) as JsonNode
    const own = literals(properties['type']).flatMap((type) =>
      literals(properties['operator']).map((operator) => `${type}/${operator}`)
    )
    const arms = ['anyOf', 'oneOf'].flatMap((key) =>
      Array.isArray(obj[key]) ? (obj[key] as unknown[]) : []
    )
    return [...own, ...arms.flatMap(walk)]
  }
  return new Set(walk(defs['AutomationAction']))
}

describe('RETIRED_ACTION_OPERATORS', () => {
  const declarable = declarableKeys()

  test('the walker reaches the union', () => {
    expect(declarable.has('document/generateImage')).toBe(true)
  })

  test.each(Object.entries(RETIRED_ACTION_OPERATORS))(
    '%s is no longer declarable and points at one that is',
    (key, retired) => {
      expect(declarable.has(key)).toBe(false)
      expect(declarable.has(retired.replacement)).toBe(true)
      const [type, operator] = retired.replacement.split('/')
      expect(retired.message).toContain(retired.replacement)
      expect(retired.message).toContain(`type: ${type}, operator: ${operator}`)
      expect(retired.message).toContain('output')
    }
  )
})
