/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit coverage for the `__proto__` config guard.
 *
 * `specs/security/prototype-pollution.spec.ts` covers the two positions that
 * matter end-to-end through `sovrium validate`: the top level and a
 * pattern-keyed record. What that spec cannot reach without a booted CLI per
 * case is the shape space this walk has to survive — arrays, nesting, and the
 * several ways an own `__proto__` property can be constructed.
 *
 * The false-POSITIVE half matters as much as the detection half. This guard
 * runs on every decode of every config, so a walk that flagged an ordinary key
 * would refuse working apps.
 */

import { describe, expect, test } from 'bun:test'
import { findPrototypePollutingKeys, reportPrototypePollutingKeys } from './prototype-key-guard'

/**
 * Build an object carrying a genuine own `__proto__` data property.
 *
 * A literal `{ __proto__: v }` does NOT do this — the spec gives that syntax
 * prototype-setting semantics, so it produces no own key and this whole suite
 * would test nothing. `Object.defineProperty` is what `Bun.YAML.parse` and
 * `JSON.parse` effectively produce, and it is the only construction under test.
 */
const withProtoKey = (value: unknown, rest: Record<string, unknown> = {}): unknown =>
  Object.defineProperty({ ...rest }, '__proto__', {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })

describe('findPrototypePollutingKeys', () => {
  test('finds the key at the top level', () => {
    expect(findPrototypePollutingKeys(withProtoKey({ polluted: true }, { name: 'app' }))).toEqual([
      '__proto__',
    ])
  })

  test('finds the key nested inside a pattern-keyed record', () => {
    // `theme.colors` is a `Schema.Record`: the guard names the key instead of
    // letting the decoder drop the entry.
    const config = { name: 'app', theme: { colors: withProtoKey('#000000') } }

    expect(findPrototypePollutingKeys(config)).toEqual(['theme.colors.__proto__'])
  })

  test('finds the key inside an array element, with the index in the path', () => {
    const config = { tables: [{ name: 'ok' }, { name: 'bad', fields: withProtoKey('x') }] }

    expect(findPrototypePollutingKeys(config)).toEqual(['tables[1].fields.__proto__'])
  })

  test('reports every occurrence, not just the first', () => {
    // An author who wrote it twice should be able to fix both in one pass.
    const config = {
      design: { colors: withProtoKey('#000'), typeScale: { families: withProtoKey('serif') } },
    }

    expect(findPrototypePollutingKeys(config)).toEqual([
      'design.colors.__proto__',
      'design.typeScale.families.__proto__',
    ])
  })

  test('does not descend through the offending key', () => {
    // One report per offending line. Enumerating what hangs beneath a key that
    // has to be deleted outright would bury the line the author must edit.
    const config = { theme: { colors: withProtoKey(withProtoKey('#000')) } }

    expect(findPrototypePollutingKeys(config)).toEqual(['theme.colors.__proto__'])
  })

  test('finds a non-enumerable own key', () => {
    // `Object.keys` would miss this. The two shipped parsers produce enumerable
    // keys, so this pins the walk against a third one behaving differently
    // rather than against today's behaviour.
    const hidden = Object.defineProperty({}, '__proto__', { value: 'x', enumerable: false })

    expect(findPrototypePollutingKeys({ theme: { colors: hidden } })).toEqual([
      'theme.colors.__proto__',
    ])
  })

  test('what `Bun.YAML.parse` actually produces is caught', () => {
    // The guard's whole premise: the parser materialises a real own property
    // rather than reassigning the prototype. If that ever changed, this fails
    // here rather than silently in production.
    const parsed = Bun.YAML.parse(
      ['name: proto-nested-app', 'theme:', '  colors:', '    __proto__: "#000000"'].join('\n')
    )

    expect(findPrototypePollutingKeys(parsed)).toEqual(['theme.colors.__proto__'])
  })
})

describe('findPrototypePollutingKeys — configs it must NOT refuse', () => {
  test('a realistic clean config yields nothing', () => {
    const config = {
      name: 'app',
      design: { colors: { primary: '#000000', 'primary-hover': '#111111' } },
      tables: [{ name: 'notes', fields: [{ name: 'title', type: 'single-line-text' }] }],
    }

    expect(findPrototypePollutingKeys(config)).toEqual([])
  })

  test('`constructor` and `prototype` are ordinary keys and pass', () => {
    // Deliberately narrow: both are legitimate identifiers in a key position —
    // a field, a colour token or a translation key may be called either — and
    // refusing them would invent a rule authors never agreed to.
    const config = { theme: { colors: { constructor: '#000', prototype: '#111' } } }

    expect(findPrototypePollutingKeys(config)).toEqual([])
  })

  test('an object literal spelling `__proto__` sets the prototype and yields nothing', () => {
    // Not an oversight: `{ __proto__: {...} }` creates no own key, so there is
    // nothing in the config for an author to remove. Only a parser-materialised
    // own property is in scope.
    expect(findPrototypePollutingKeys({ theme: { colors: { __proto__: { a: 1 } } } })).toEqual([])
  })

  test('primitives, null and empty containers are walked without incident', () => {
    expect(findPrototypePollutingKeys(undefined)).toEqual([])
    expect(findPrototypePollutingKeys({ a: null, b: 1, c: 'x', d: [], e: {} })).toEqual([])
  })
})

describe('reportPrototypePollutingKeys', () => {
  test('names the key and its path, one line per occurrence', () => {
    const errors = reportPrototypePollutingKeys({ theme: { colors: withProtoKey('#000') } })

    expect(errors).toHaveLength(1)
    // The path is the part an author searches the file for, so the refusal
    // carries it.
    expect(errors[0]).toContain('theme.colors.__proto__')
    expect(errors[0]).toContain('not a valid configuration key')
  })

  test('a clean config produces no errors at all', () => {
    expect(reportPrototypePollutingKeys({ name: 'app' })).toEqual([])
  })
})
