/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { interpolateTemplateVariables } from './template-variable-service'

describe('the plain substitution of a template text', () => {
  test('a whole or embedded `$name` takes a scalar text', () => {
    expect(interpolateTemplateVariables('$title', { title: 'Hello' })).toBe('Hello')
    expect(interpolateTemplateVariables('$price/month', { price: 49 })).toBe('49/month')
    expect(interpolateTemplateVariables('ca$k', { k: 'rd' })).toBe('card')
    expect(interpolateTemplateVariables('$user.name', { user: { name: 'Alice' } })).toBe('Alice')
  })

  test('a missing or structured value keeps its token, and a name never matches inside a longer one', () => {
    expect(interpolateTemplateVariables('$missing', {})).toBe('$missing')
    expect(interpolateTemplateVariables('$source', { source: { table: 't' } })).toBe('$source')
    expect(interpolateTemplateVariables('$iconColor', { icon: 'star' })).toBe('$iconColor')
  })

  test("`$name | default: '…'` takes the value, or the default when there is none", () => {
    expect(interpolateTemplateVariables("$f | default: 'card'", {})).toBe('card')
    expect(interpolateTemplateVariables('$f | default: "card"', { f: 'company' })).toBe('company')
    expect(interpolateTemplateVariables("$f | default: 'card'", { f: { a: 1 } })).toBe('card')
  })
})
