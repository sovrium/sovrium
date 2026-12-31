/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  resolveSystemSource,
  SystemSourceCatalogSchema,
  SystemSourceRefSchema,
  SystemSourceSchema,
} from '.'
import type { SystemSourceCatalog } from '.'

describe('SystemSourceSchema (a single catalog entry)', () => {
  test('accepts a minimal entry (name + endpoint)', () => {
    // GIVEN: the smallest valid catalog entry — just a name and an endpoint
    const entry = { name: 'runs', endpoint: '/api/admin/automations/runs' }

    // WHEN: decoded against the entry schema
    const result = Schema.decodeSync(SystemSourceSchema)(entry)

    // THEN: it is accepted unchanged
    expect(result).toEqual(entry)
  })

  test('accepts an entry with the full rows envelope (rowsKey/idKey/totalKey/query)', () => {
    // GIVEN: an entry carrying every optional rows-envelope field, mirroring the
    // inline DataTableSystemSourceSchema shape it is a drop-in for
    const entry = {
      name: 'failed-runs',
      endpoint: '/api/admin/automations/runs',
      rowsKey: 'items',
      idKey: 'id',
      totalKey: 'total',
      query: { status: 'failed', limit: 25, archived: false },
    }

    // WHEN: decoded
    const result = Schema.decodeSync(SystemSourceSchema)(entry)

    // THEN: all fields round-trip
    expect(result).toEqual(entry)
  })

  test('rejects an entry missing the required endpoint', () => {
    // GIVEN: an entry with no endpoint
    const entry = { name: 'runs' }

    // WHEN/THEN: decode throws — endpoint is required
    expect(() => Schema.decodeUnknownSync(SystemSourceSchema)(entry)).toThrow()
  })

  test('rejects an entry with an empty endpoint', () => {
    // GIVEN: an empty-string endpoint
    const entry = { name: 'runs', endpoint: '' }

    // WHEN/THEN: decode throws — endpoint has a minLength(1) guard
    expect(() => Schema.decodeSync(SystemSourceSchema)(entry)).toThrow()
  })

  test('rejects an entry whose name violates the kebab-case pattern', () => {
    // GIVEN: a name with uppercase + spaces (not a valid reference identifier)
    const entry = { name: 'Bad Name', endpoint: '/api/admin/automations/runs' }

    // WHEN/THEN: decode throws — name must match ^[a-z0-9][a-z0-9-]*$
    expect(() => Schema.decodeSync(SystemSourceSchema)(entry)).toThrow()
  })
})

describe('SystemSourceCatalogSchema (app.systemSources)', () => {
  test('accepts a catalog of one source', () => {
    // GIVEN: a single-entry catalog
    const catalog = [{ name: 'runs', endpoint: '/api/admin/automations/runs' }]

    // WHEN: decoded
    const result = Schema.decodeSync(SystemSourceCatalogSchema)(catalog)

    // THEN: accepted
    expect(result).toEqual(catalog)
  })

  test('accepts a catalog of several uniquely-named sources', () => {
    // GIVEN: three distinctly-named sources
    const catalog = [
      { name: 'runs', endpoint: '/api/admin/automations/runs' },
      { name: 'failed-runs', endpoint: '/api/admin/automations/runs', query: { status: 'failed' } },
      { name: 'global-search', endpoint: '/api/admin/search', rowsKey: 'groups' },
    ]

    // WHEN: decoded
    const result = Schema.decodeSync(SystemSourceCatalogSchema)(catalog)

    // THEN: accepted with all three entries
    expect(result).toHaveLength(3)
    expect(result.map((s) => s.name)).toEqual(['runs', 'failed-runs', 'global-search'])
  })

  test('rejects an empty catalog (minItems(1))', () => {
    // GIVEN: an empty array — a catalog with no sources is meaningless
    const catalog: ReadonlyArray<unknown> = []

    // WHEN/THEN: decode throws on the minItems(1) guard
    expect(() => Schema.decodeUnknownSync(SystemSourceCatalogSchema)(catalog)).toThrow()
  })

  test('rejects duplicate source names (a duplicate makes a reference ambiguous)', () => {
    // GIVEN: two entries sharing the name 'runs'
    const catalog = [
      { name: 'runs', endpoint: '/api/admin/automations/runs' },
      { name: 'runs', endpoint: '/api/admin/automations/runs', query: { status: 'failed' } },
    ]

    // WHEN/THEN: decode throws on the uniqueness filter
    expect(() => Schema.decodeSync(SystemSourceCatalogSchema)(catalog)).toThrow(
      /System source names must be unique/
    )
  })
})

describe('SystemSourceRefSchema (the { systemSource } shorthand)', () => {
  test('accepts a reference to a named source', () => {
    // GIVEN: the shorthand binding referencing a catalog name
    const ref = { systemSource: 'runs' }

    // WHEN: decoded
    const result = Schema.decodeSync(SystemSourceRefSchema)(ref)

    // THEN: accepted unchanged
    expect(result).toEqual(ref)
  })

  test('rejects a reference whose name violates the kebab-case pattern', () => {
    // GIVEN: an uppercase/spaced reference name
    const ref = { systemSource: 'Not Valid' }

    // WHEN/THEN: decode throws — the same name pattern guards both sides
    expect(() => Schema.decodeSync(SystemSourceRefSchema)(ref)).toThrow()
  })

  test('rejects a reference missing the systemSource key', () => {
    // GIVEN: an empty object
    const ref = {}

    // WHEN/THEN: decode throws — systemSource is required
    expect(() => Schema.decodeUnknownSync(SystemSourceRefSchema)(ref)).toThrow()
  })
})

describe('resolveSystemSource (reference → catalog entry)', () => {
  const catalog: SystemSourceCatalog = [
    { name: 'runs', endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' },
    { name: 'failed-runs', endpoint: '/api/admin/automations/runs', query: { status: 'failed' } },
  ]

  test('resolves a declared reference to its full catalog entry', () => {
    // GIVEN: a catalog with a 'runs' entry
    // WHEN: resolving the 'runs' name
    const entry = resolveSystemSource('runs', catalog)

    // THEN: the matching entry (envelope config intact) is returned
    expect(entry).toEqual({
      name: 'runs',
      endpoint: '/api/admin/automations/runs',
      rowsKey: 'items',
      idKey: 'id',
    })
  })

  test('resolves an entry carrying a static query so the binding can re-apply it', () => {
    // GIVEN/WHEN: resolving 'failed-runs', whose entry carries query: { status }
    const entry = resolveSystemSource('failed-runs', catalog)

    // THEN: the static query survives resolution (the desugar target preserves it)
    expect(entry?.query).toEqual({ status: 'failed' })
  })

  test('returns undefined for a name not declared in the catalog', () => {
    // GIVEN/WHEN: resolving an undeclared 'ghost' name
    // THEN: no entry — decode-time validation rejects this before runtime
    expect(resolveSystemSource('ghost', catalog)).toBeUndefined()
  })

  test('returns undefined when no catalog is declared (catalog-less app)', () => {
    // GIVEN/WHEN: resolving any name with no catalog present
    // THEN: undefined — caller leaves the reference unchanged
    expect(resolveSystemSource('runs', undefined)).toBeUndefined()
  })
})
