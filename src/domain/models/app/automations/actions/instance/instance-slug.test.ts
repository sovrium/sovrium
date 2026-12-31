/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  INSTANCE_RESERVED_SLUGS,
  INSTANCE_SLUG_PATTERN,
  InstanceSlugSchema,
  isWholeTemplate,
  wholeTemplate,
} from './instance-slug'

describe('INSTANCE_SLUG_PATTERN', () => {
  test('accepts 2 to 28 lowercase letters, digits and dashes', () => {
    for (const slug of ['ab', 'crm', 'crm-demo', 'a1', 'x'.repeat(28)]) {
      expect(INSTANCE_SLUG_PATTERN.test(slug)).toBe(true)
    }
  })

  test('refuses everything that could reach outside one unit name', () => {
    for (const slug of ['a', '-crm', 'crm-', 'Crm', 'a_b', '../etc', 'a b', 'x'.repeat(29)]) {
      expect(INSTANCE_SLUG_PATTERN.test(slug)).toBe(false)
    }
  })
})

describe('isWholeTemplate', () => {
  test('is true only for one whole {{…}} expression', () => {
    expect(isWholeTemplate('{{loop.item.slug}}')).toBe(true)
    expect(isWholeTemplate('app-{{x}}')).toBe(false)
    expect(isWholeTemplate('{{a}}{{b}}')).toBe(false)
  })
})

describe('InstanceSlugSchema', () => {
  test('names the rule in its refusal', () => {
    expect(() => Schema.decodeSync(InstanceSlugSchema)('../etc')).toThrow(/slug/)
  })
})

describe('wholeTemplate', () => {
  test('refuses a literal value', () => {
    expect(() => Schema.decodeSync(wholeTemplate('x'))('literal')).toThrow()
  })
})

describe('INSTANCE_RESERVED_SLUGS', () => {
  test('refuses every slug the host reserves, which would name its engine store', () => {
    for (const slug of INSTANCE_RESERVED_SLUGS) {
      expect(INSTANCE_SLUG_PATTERN.test(slug)).toBe(false)
    }
    expect(INSTANCE_SLUG_PATTERN.test('engines-crm')).toBe(true)
  })
})
