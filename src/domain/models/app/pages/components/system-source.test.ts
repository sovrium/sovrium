/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SystemSourceSchema } from './system-source'

describe('SystemSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(SystemSourceSchema)

  test('accepts a fully-specified rows-envelope source', () => {
    const result = decode({
      endpoint: '/api/admin/automations/runs',
      rowsKey: 'items',
      idKey: 'id',
      totalKey: 'total',
      query: { status: 'failed' },
    })
    expect(result.endpoint).toBe('/api/admin/automations/runs')
    expect(result.rowsKey).toBe('items')
    expect(result.idKey).toBe('id')
    expect(result.totalKey).toBe('total')
    expect(result.query).toEqual({ status: 'failed' })
  })

  test('accepts a minimal source (endpoint only) with envelope keys resolved at runtime', () => {
    const result = decode({ endpoint: '/api/admin/automations/runs' })
    expect(result.endpoint).toBe('/api/admin/automations/runs')
    expect(result.rowsKey).toBeUndefined()
    expect(result.idKey).toBeUndefined()
    expect(result.totalKey).toBeUndefined()
  })

  test('accepts mixed-type static query params', () => {
    const result = decode({
      endpoint: '/api/admin/automations/runs',
      query: { status: 'failed', limit: 25, includeArchived: false },
    })
    expect(result.query).toEqual({ status: 'failed', limit: 25, includeArchived: false })
  })

  test('rejects a missing endpoint', () => {
    expect(() => decode({ rowsKey: 'items' })).toThrow()
  })

  test('rejects an empty endpoint', () => {
    expect(() => decode({ endpoint: '' })).toThrow()
  })

  test('accepts an inline system source with no shared-filter binding', () => {
    const result = decode({ endpoint: '/api/admin/automations/runs', rowsKey: 'items' })
    expect(result.bindTo).toBeUndefined()
    expect(result.sharedFilter).toBeUndefined()
  })

  test('accepts a shared-filter binding (bindTo + sharedFilter, dynamic counterpart to query)', () => {
    const result = decode({
      endpoint: '/api/admin/automations/runs',
      rowsKey: 'items',
      bindTo: 'runs-filter',
      sharedFilter: { params: ['automationName', 'status'] },
    })
    expect(result.bindTo).toBe('runs-filter')
    expect(result.sharedFilter?.params).toEqual(['automationName', 'status'])
  })

  test('accepts a bindTo with a verbatim (no-params) shared-filter binding', () => {
    const result = decode({
      endpoint: '/api/admin/automations/runs',
      bindTo: 'runs-filter',
      sharedFilter: {},
    })
    expect(result.bindTo).toBe('runs-filter')
    expect(result.sharedFilter).toEqual({})
  })

  test('accepts the static query and the dynamic shared filter side by side', () => {
    const result = decode({
      endpoint: '/api/admin/automations/runs',
      query: { status: 'failed' },
      bindTo: 'runs-filter',
      sharedFilter: { params: ['automationName'] },
    })
    expect(result.query).toEqual({ status: 'failed' })
    expect(result.sharedFilter?.params).toEqual(['automationName'])
  })

  test('rejects a shared-filter binding with an empty params array', () => {
    expect(() =>
      decode({
        endpoint: '/api/admin/automations/runs',
        bindTo: 'runs-filter',
        sharedFilter: { params: [] },
      })
    ).toThrow()
  })
})

describe('SystemSourceSchema — route parameter binding', () => {
  const decode = Schema.decodeUnknownSync(SystemSourceSchema)

  test('accepts a param naming the route segment substituted into the endpoint', () => {
    const result = decode({
      endpoint: '/api/tables/:group/records',
      param: 'group',
      rowsKey: 'records',
    })
    expect(result.param).toBe('group')
  })

  test('leaves param absent for a static endpoint (every existing source is untouched)', () => {
    expect(decode({ endpoint: '/api/admin/automations/runs' }).param).toBeUndefined()
  })

  test('rejects an empty param — it would substitute nothing into the placeholder', () => {
    expect(() => decode({ endpoint: '/api/tables/:group/records', param: '' })).toThrow()
  })

  test('rejects a non-string param', () => {
    expect(() => decode({ endpoint: '/api/tables/:group/records', param: 3 })).toThrow()
  })

  test('combines the route param with the static query and the shared filter', () => {
    const result = decode({
      endpoint: '/api/tables/:group/records',
      param: 'group',
      query: { status: 'active' },
      bindTo: 'period',
    })
    expect(result.param).toBe('group')
    expect(result.query).toEqual({ status: 'active' })
    expect(result.bindTo).toBe('period')
  })

  test('accepts a pollIntervalMs in range, and refuses refreshMode as an unknown key', () => {
    const endpoint = '/api/admin/automations/runs'
    expect(decode({ endpoint, pollIntervalMs: 5000 }).pollIntervalMs).toBe(5000)
    expect(() => decode({ endpoint, refreshMode: 'poll' }, { onExcessProperty: 'error' })).toThrow()
  })

  test('refuses a pollIntervalMs out of range', () => {
    const endpoint = '/api/admin/automations/runs'
    expect(() => decode({ endpoint, pollIntervalMs: 999 })).toThrow()
    expect(() => decode({ endpoint, pollIntervalMs: 300_001 })).toThrow()
  })
})
