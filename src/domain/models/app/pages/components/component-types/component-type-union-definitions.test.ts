/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The component definitions the union is built from: one entry per type, and
 * the type enum rebuilt from exactly those literals.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { allComponents, ComponentTypeSchema } from './component-type-union-definitions'

const declaredTypes = allComponents.map(([typeLiteral]) => {
  const { ast } = typeLiteral
  if (ast._tag !== 'Literal' || typeof ast.literal !== 'string') {
    throw new Error('every component definition starts with a string type literal')
  }
  return ast.literal
})

describe('allComponents', () => {
  test('declares each component type once', () => {
    // GIVEN: the four definition groups joined into one tuple
    // WHEN: their type names are listed
    // THEN: no name appears twice — a duplicate would build two union branches
    // for one `type` and make the decoder's choice depend on order
    expect(new Set(declaredTypes).size).toBe(declaredTypes.length)
  })

  test('holds the layout, data, display and custom families together', () => {
    // GIVEN: one representative type from the first and the last group
    // WHEN: the joined tuple is read
    // THEN: both ends are present, so no group was dropped from the join
    expect(declaredTypes).toContain('container')
    expect(declaredTypes).toContain('table')
    expect(declaredTypes).toContain('dialog')
    expect(declaredTypes).toContain('customHTML')
  })
})

describe('ComponentTypeSchema', () => {
  test('decodes every type the definitions declare', () => {
    // GIVEN: the type enum and the definitions it mirrors
    // WHEN: each declared type name is decoded
    // THEN: every one is accepted, so the enum and the definitions agree
    const decode = Schema.decodeUnknownSync(ComponentTypeSchema)
    for (const type of declaredTypes) expect<string>(decode(type)).toBe(type)
  })
})
