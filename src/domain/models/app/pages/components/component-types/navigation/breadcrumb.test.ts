/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { BreadcrumbTypeLiteral, breadcrumbFields } from './breadcrumb'

describe('BreadcrumbTypeLiteral', () => {
  test('decodes the literal value "breadcrumb"', () => {
    const result = Schema.decodeSync(BreadcrumbTypeLiteral)('breadcrumb')
    expect(result).toBe('breadcrumb')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(BreadcrumbTypeLiteral)('other')).toThrow()
  })
})

describe('breadcrumbFields', () => {
  test('exports a defined object with expected keys', () => {
    expect(breadcrumbFields).toHaveProperty('breadcrumbItems')
    expect(breadcrumbFields).toHaveProperty('separator')
  })
})

describe('breadcrumbFields — derived trail', () => {
  const decodeDerive = Schema.decodeUnknownSync(Schema.Struct({ derive: breadcrumbFields.derive }))
  const decodeLabels = Schema.decodeUnknownSync(Schema.Struct({ labels: breadcrumbFields.labels }))

  test('exposes derive and labels alongside the enumerated trail', () => {
    expect(breadcrumbFields).toHaveProperty('derive')
    expect(breadcrumbFields).toHaveProperty('labels')
  })

  test("accepts derive: 'path'", () => {
    expect(decodeDerive({ derive: 'path' }).derive).toBe('path')
  })

  test('rejects any other derive source — path is the only one a page always has', () => {
    expect(() => decodeDerive({ derive: 'breadcrumbtrail' })).toThrow()
  })

  test('accepts a segment-to-label map, including $t: values', () => {
    const result = decodeLabels({ labels: { 'data-tables': '$t:nav.tables', users: 'Users' } })
    expect(result.labels?.['data-tables']).toBe('$t:nav.tables')
  })

  test('rejects a non-string label value', () => {
    expect(() => decodeLabels({ labels: { users: 3 } })).toThrow()
  })
})

describe('breadcrumbFields — unlinked segments', () => {
  const decodeUnlinked = Schema.decodeUnknownSync(
    Schema.Struct({ unlinked: breadcrumbFields.unlinked })
  )

  test('accepts a list of segment names', () => {
    expect(decodeUnlinked({ unlinked: ['runs'] }).unlinked).toEqual(['runs'])
  })

  test('rejects an empty list and a non-string segment', () => {
    expect(() => decodeUnlinked({ unlinked: [] })).toThrow()
    expect(() => decodeUnlinked({ unlinked: [3] })).toThrow()
  })
})

describe('breadcrumbFields — home crumb', () => {
  const decodeHome = Schema.decodeUnknownSync(Schema.Struct({ home: breadcrumbFields.home }))

  test('exposes home alongside derive', () => {
    expect(breadcrumbFields).toHaveProperty('home')
  })

  test('accepts a literal label', () => {
    expect(decodeHome({ home: { label: 'Home' } }).home?.label).toBe('Home')
  })

  test('accepts $app.name so a preset prints the operator app name', () => {
    expect(decodeHome({ home: { label: '$app.name' } }).home?.label).toBe('$app.name')
  })

  test('rejects an empty label — a crumb with no text is unreachable', () => {
    expect(() => decodeHome({ home: { label: '' } })).toThrow()
  })

  test('carries a label and nothing else — a mounted app root is resolved per request', () => {
    const decoded = decodeHome({ home: { label: 'Home', href: '/' } })
    expect(Object.keys(decoded.home ?? {})).toEqual(['label'])
  })
})

describe('breadcrumb current label', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(breadcrumbFields))

  test('decodes a derived trail whose last crumb names the record', () => {
    expect(decode({ derive: 'path', currentLabel: '$record.title' }).currentLabel).toBe(
      '$record.title'
    )
  })

  test('refuses an empty current label', () => {
    expect(() => decode({ derive: 'path', currentLabel: '' })).toThrow('at ["currentLabel"]')
  })
})

describe('breadcrumb maxItems and collapse', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(breadcrumbFields))

  test('accepts three or more crumbs and a menu collapse', () => {
    expect(decode({ maxItems: 3, collapse: 'menu' })).toEqual({ maxItems: 3, collapse: 'menu' })
  })

  test('refuses fewer than three crumbs, naming the minimum', () => {
    expect(() => decode({ maxItems: 2 })).toThrow('at least 3')
  })
})
