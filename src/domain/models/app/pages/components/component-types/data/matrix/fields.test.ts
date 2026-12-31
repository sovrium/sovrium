/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MatrixTypeLiteral, matrixFields } from './fields'

describe('MatrixTypeLiteral', () => {
  test('should decode its own type name and refuse another', () => {
    // GIVEN: the literal that selects this component's arm of the union
    // WHEN / THEN: only its own name decodes
    expect(Schema.decodeSync(MatrixTypeLiteral)('matrix')).toBe('matrix')
    expect(() => Schema.decodeUnknownSync(MatrixTypeLiteral)('not-a-matrix')).toThrow()
  })

  test('should be named so the catalogue and the introspector can find it', () => {
    // GIVEN: `catalogedTypesOf` pulls every `*TypeLiteral` from the category
    // barrel, and `introspectType` pairs `<Base>TypeLiteral` with a bag named
    // `<base>Fields` by convention with NO fallback behind it
    // WHEN / THEN: the literal's value is the exact kebab name of the bag's
    // base, so the pairing resolves. A mismatch makes the type vanish from the
    // design-system console and renders a page of empty cells — neither loud.
    expect(Schema.decodeSync(MatrixTypeLiteral)('matrix')).toBe('matrix')
  })
})

describe('matrixFields', () => {
  test('should declare the matrix component fields', () => {
    // GIVEN: the field record this module exists to hold — a dropped or
    // renamed key silently changes what a config may declare on a `matrix`
    // component, and nothing else in the tree names them
    expect(Object.keys(matrixFields)).toEqual(
      expect.arrayContaining(['dataSource', 'rows', 'columns', 'cell', 'label', 'emptyMessage'])
    )
  })

  test('should spread the shared field modules', () => {
    // GIVEN: `coreFields`, `responsiveFields`, `visibilityFields`, `i18nFields`
    // and `dataBoundFields` are composed in
    // WHEN / THEN: at least one key from each survives the spread, so a renamed
    // module does not silently drop a whole family of options
    const keys = Object.keys(matrixFields)
    expect(keys).toContain('props')
    expect(keys).toContain('responsive')
    expect(keys).toContain('visibility')
    expect(keys).toContain('i18n')
    expect(keys).toContain('autoSave')
  })

  test('should declare EVERY top-level field optional', () => {
    // GIVEN: the convention every sibling follows — a matrix missing its axes
    // renders its empty state rather than refusing to boot the app
    // WHEN / THEN: a component declaring nothing but its type decodes
    const decode = Schema.decodeUnknownSync(Schema.Struct(matrixFields))
    expect(decode({})).toEqual({})
  })
})

describe('matrixFields.dataSource — the OVERRIDE', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(matrixFields))

  test('should accept the graph binding', () => {
    // GIVEN: the matrix-specific GRAPH source, spread AFTER `dataBoundFields`
    // so it replaces the shared rows-list one
    const result = decode({
      dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
    })
    expect(
      result.dataSource !== undefined && 'system' in result.dataSource
        ? result.dataSource.system.endpoint
        : undefined
    ).toBe('/api/admin/organisation/graph')
  })

  test('should REFUSE the DB-table binding the override replaced', () => {
    // The assertion that proves the override took effect at all. Without it,
    // a `dataSource` key spread in the wrong ORDER — before `dataBoundFields`
    // rather than after — would leave the shared union in place, `{ table }`
    // would decode, and nothing would be red until render.
    expect(() => decode({ dataSource: { table: 'invoices' } })).toThrow()
  })

  test('should DROP a shared rows-list key rather than refusing it', () => {
    // The other half of the override, and it is weaker: the app schema is not
    // `strictKeys`, so `rowsKey` — the word an author reaching for the shared
    // vocabulary would write — is silently discarded and the grid reads the
    // default `edges`. Pinned so the refusal above is not read as covering it.
    const result = decode({
      dataSource: { system: { endpoint: '/api/admin/roles', rowsKey: 'roles' } },
    })
    expect(result.dataSource).toEqual({ system: { endpoint: '/api/admin/roles' } })
  })
})

describe('matrixFields — the whole component of the board of record', () => {
  test('should decode the Organisation page’s own declaration', () => {
    // GIVEN: the config the `matrix` type exists to make expressible, written out in full
    const decode = Schema.decodeUnknownSync(Schema.Struct(matrixFields))
    const result = decode({
      dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
      rows: { kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'], groupBy: 'family' },
      columns: { kinds: ['role', 'team', 'open'], sortBy: 'level', sortDirection: 'desc' },
      cell: {
        from: 'edges',
        kind: 'grant',
        glyph: 'quadrant',
        opsField: 'ops',
        flag: { field: 'viaOpenRung', label: 'granted through the open rung' },
      },
      label: 'Who can do what to what',
      emptyMessage: 'No grants declared.',
    })

    // WHEN / THEN: every axis, the cell rule and both accessibility keys survive
    expect(result.rows?.groupBy).toBe('family')
    expect(result.columns?.sortDirection).toBe('desc')
    expect(result.cell?.glyph).toBe('quadrant')
    expect(result.cell?.flag?.label).toBe('granted through the open rung')
    expect(result.label).toBe('Who can do what to what')
    expect(result.emptyMessage).toBe('No grants declared.')
  })

  test('should refuse an empty accessible name and an empty empty-message', () => {
    // `label: ''` is not "unnamed": absence already means the grid is
    // `aria-hidden` and the twin carries the facts alone, so an empty string is
    // a second spelling for a state that already has one.
    const decode = Schema.decodeUnknownSync(Schema.Struct(matrixFields))
    expect(() => decode({ label: '' })).toThrow()
    expect(() => decode({ emptyMessage: '' })).toThrow()
  })
})
