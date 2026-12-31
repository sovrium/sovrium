/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageParamPropSchema, PageParamsSchema } from './params'

describe('PageParamPropSchema', () => {
  test('accepts a system-backed allow-list with an explicit value key', () => {
    const result = Schema.decodeSync(PageParamPropSchema)({
      system: { endpoint: '/api/admin/schema/component-types' },
      valueKey: 'type',
    })
    expect(result.system.endpoint).toBe('/api/admin/schema/component-types')
    expect(result.valueKey).toBe('type')
  })

  test('accepts the envelope alone — valueKey falls back to the envelope idKey', () => {
    const result = Schema.decodeSync(PageParamPropSchema)({
      system: { endpoint: '/api/admin/tables', rowsKey: 'tables', idKey: 'name' },
    })
    expect(result.valueKey).toBeUndefined()
    expect(result.system.idKey).toBe('name')
  })

  test('requires the endpoint — a constraint with no source constrains nothing', () => {
    expect(() => Schema.decodeUnknownSync(PageParamPropSchema)({ system: {} })).toThrow()
  })

  test('refuses an empty valueKey rather than reading `row[""]`', () => {
    expect(() =>
      Schema.decodeSync(PageParamPropSchema)({
        system: { endpoint: '/api/admin/tables' },
        valueKey: '',
      })
    ).toThrow()
  })

  test('publishes no `limit` — a truncated allow-list would 404 URLs that exist', () => {
    // The node schema is not `strictKeys`, so it DROPS an undeclared key rather
    // than refusing it; the boot-time excess-property reporter is what names a
    // misplaced key to the author. What this pins is that nothing downstream can
    // read a `limit` into existence — a silently-honoured one would answer 404
    // for whichever entries happened to sort last, and look exactly like those
    // pages never having been built.
    const result = Schema.decodeUnknownSync(PageParamPropSchema)({
      system: { endpoint: '/api/admin/tables' },
      limit: 50,
    })
    expect(result).not.toHaveProperty('limit')
  })
})

describe('PageParamsSchema', () => {
  test('keys by parameter name, and keeps a malformed key for the page rule to name', () => {
    // Effect 4's `Schema.Record` DROPS an entry whose key fails its key schema,
    // so the key schema is deliberately unrefined and the grammar is a page-level
    // rule. This is the assertion that the entry SURVIVES decode — without it,
    // `routeParamAllowListViolations` would have nothing to refuse.
    const result = Schema.decodeSync(PageParamsSchema)({
      'ui-kit type': { system: { endpoint: '/api/admin/schema/component-types' } },
    })
    expect(Object.keys(result)).toEqual(['ui-kit type'])
  })

  test('decodes several constrained parameters on one page', () => {
    const result = Schema.decodeSync(PageParamsSchema)({
      category: { system: { endpoint: '/api/admin/schema/categories' }, valueKey: 'slug' },
      type: { system: { endpoint: '/api/admin/schema/component-types' }, valueKey: 'type' },
    })
    expect(Object.keys(result).toSorted()).toEqual(['category', 'type'])
  })
})
