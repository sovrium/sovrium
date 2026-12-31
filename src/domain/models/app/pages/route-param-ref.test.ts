/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isRouteParamRef, normalizeRouteParamRef, parseRouteParamRef } from './route-param-ref'

describe('parseRouteParamRef', () => {
  test('parses the $param.<name> template into a typed reference', () => {
    expect(parseRouteParamRef('$param.group')).toEqual({ kind: 'routeParam', name: 'group' })
  })

  test('accepts a name carrying digits and hyphens', () => {
    expect(parseRouteParamRef('$param.link-id2')).toEqual({
      kind: 'routeParam',
      name: 'link-id2',
    })
  })

  test('returns undefined for a bare $param. with no name', () => {
    expect(parseRouteParamRef('$param.')).toBeUndefined()
  })

  test('returns undefined for a dotted suffix — a route param has no nested path', () => {
    expect(parseRouteParamRef('$param.a.b')).toBeUndefined()
  })

  test.each([
    ['a plain literal', 'published'],
    ['a $currentUser reference', '$currentUser.id'],
    ['a $record reference', '$record.title'],
    ['a near-miss prefix', '$params.group'],
  ])('returns undefined for %s', (_label, value) => {
    expect(parseRouteParamRef(value)).toBeUndefined()
  })

  test.each([
    ['a number', 42],
    ['a boolean', true],
    ['null', null],
    ['an object', { kind: 'routeParam', name: 'group' }],
  ])('returns undefined for %s (strings only)', (_label, value) => {
    expect(parseRouteParamRef(value)).toBeUndefined()
  })
})

describe('normalizeRouteParamRef', () => {
  test('passes an already-typed reference object through unchanged', () => {
    const ref = { kind: 'routeParam', name: 'table' } as const
    expect(normalizeRouteParamRef(ref)).toBe(ref)
  })

  test('normalizes the string template to the typed reference', () => {
    expect(normalizeRouteParamRef('$param.table')).toEqual({ kind: 'routeParam', name: 'table' })
  })

  test('rejects an object shaped like a reference but missing name', () => {
    expect(normalizeRouteParamRef({ kind: 'routeParam' })).toBeUndefined()
  })

  test('rejects an object whose name is not a string', () => {
    expect(normalizeRouteParamRef({ kind: 'routeParam', name: 7 })).toBeUndefined()
  })

  test('does not confuse a $currentUser reference for a route param', () => {
    expect(
      normalizeRouteParamRef({ kind: 'currentUser', path: { kind: 'scalar', name: 'id' } })
    ).toBeUndefined()
  })
})

describe('isRouteParamRef', () => {
  test.each([
    ['the typed object form', { kind: 'routeParam', name: 'group' }],
    ['the string template form', '$param.group'],
  ])('is true for %s', (_label, value) => {
    expect(isRouteParamRef(value)).toBe(true)
  })

  test.each([
    ['a literal', 'published'],
    ['a $currentUser template', '$currentUser.role'],
  ])('is false for %s', (_label, value) => {
    expect(isRouteParamRef(value)).toBe(false)
  })
})
