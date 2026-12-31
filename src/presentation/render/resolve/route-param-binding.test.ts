/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { matchRoute } from '@/domain/kernel/matching/route-matcher'
import { REFUSED_ENDPOINT } from '@/domain/kernel/url/endpoint-value'
import { isOwnApiReadAddress } from '@/domain/kernel/url/own-api-read-address'
import { componentField, tableBindingOf } from './component-rewrite'
import { bindRouteParams } from './route-param-binding'
import type { Component } from '@/domain/models/app/pages/components'

const asComponent = (value: object): Component => value as Component

/** The system endpoint a list bound to `/api/tables/:group/records` reads for `value`. */
const systemEndpointFor = (value: string): string => {
  const bound = bindRouteParams(
    asComponent({
      type: 'list',
      dataSource: { system: { endpoint: '/api/tables/:group/records', param: 'group' } },
    }),
    { group: value }
  )
  return (componentField(bound, 'dataSource') as { system: { endpoint: string } }).system.endpoint
}

describe('bindRouteParams', () => {
  test('fills the endpoint placeholder from the matched segment', () => {
    const bound = bindRouteParams(
      asComponent({
        type: 'list',
        dataSource: {
          system: { endpoint: '/api/tables/:group/records', param: 'group', rowsKey: 'records' },
        },
      }),
      { group: 'alpha' }
    )

    const { system } = componentField(bound, 'dataSource') as {
      system: { endpoint: string; rowsKey: string }
    }
    expect(system.endpoint).toBe('/api/tables/alpha/records')
    // Sibling keys survive — the substitution rebuilds the system object.
    expect(system.rowsKey).toBe('records')
  })

  test('leaves a system source with no param untouched, by reference', () => {
    const component = asComponent({
      type: 'list',
      dataSource: { system: { endpoint: '/api/admin/tables' } },
    })
    expect(bindRouteParams(component, { group: 'alpha' })).toBe(component)
  })

  test('leaves the placeholder in place when the route supplied no value', () => {
    const bound = bindRouteParams(
      asComponent({
        type: 'list',
        dataSource: { system: { endpoint: '/api/tables/:group/records', param: 'group' } },
      }),
      {}
    )
    const { system } = componentField(bound, 'dataSource') as { system: { endpoint: string } }
    expect(system.endpoint).toBe('/api/tables/:group/records')
  })

  test('fills the decoded segment as one encoded path segment', () => {
    expect(systemEndpointFor('my group')).toBe('/api/tables/my%20group/records')
    expect(systemEndpointFor('my%20group')).toBe('/api/tables/my%2520group/records')
    expect(systemEndpointFor('enduser@example.com')).toBe(
      '/api/tables/enduser%40example.com/records'
    )
    expect(systemEndpointFor('v1.2')).toBe('/api/tables/v1.2/records')
  })

  test('a value carrying a parameter separator stays one segment', () => {
    ;['x&y=1', 'x=1'].forEach((value) => {
      const endpoint = systemEndpointFor(value)
      expect(endpoint).toBe(`/api/tables/${encodeURIComponent(value)}/records`)
      expect(endpoint.split('/')).toHaveLength(5)
      expect(endpoint.includes('?')).toBe(false)
    })
  })

  test('a value that cannot be one segment leaves the endpoint refused', () => {
    ;['.', '..', '%2e%2e', 'a/b', 'a/../../admin', 'x?y=1', 'x#y', 'x\\y'].forEach((value) => {
      expect(systemEndpointFor(value)).toBe(REFUSED_ENDPOINT)
      expect(isOwnApiReadAddress(systemEndpointFor(value))).toBe(false)
    })
  })

  test.each([
    ['/items/my%20group', '/api/tables/my%20group/records'],
    ['/items/caf%C3%A9', '/api/tables/caf%C3%A9/records'],
    ['/items/a+b', '/api/tables/a%2Bb/records'],
    ['/items/a%2Bb', '/api/tables/a%2Bb/records'],
    ['/items/v1.2', '/api/tables/v1.2/records'],
    ['/items/50%25', '/api/tables/50%25/records'],
  ])('the address %s reads the endpoint naming the same value, %s', (address, endpoint) => {
    const { params } = matchRoute('/items/:group', address)
    const filled = systemEndpointFor(params['group'] ?? '')
    expect(filled).toBe(endpoint)
    // The route the endpoint reaches decodes its segment once: the value the visitor wrote.
    expect(decodeURIComponent(filled.split('/')[3] ?? '')).toBe(params['group'] ?? '')
  })

  test('an address whose segment decodes to a slash reads nothing', () => {
    const { params } = matchRoute('/items/:group', '/items/a%2Fb')
    expect(systemEndpointFor(params['group'] ?? '')).toBe(REFUSED_ENDPOINT)
  })

  test('resolves a $param filter reference to the matched segment', () => {
    const bound = bindRouteParams(
      asComponent({
        type: 'list',
        dataSource: {
          table: 'tasks',
          filter: [
            { field: 'owner', operator: 'eq', value: '$param.owner' },
            { field: 'status', operator: 'eq', value: 'open' },
          ],
        },
      }),
      { owner: 'alice' }
    )

    expect(tableBindingOf(bound)?.filter).toEqual([
      { field: 'owner', operator: 'eq', value: 'alice' },
      { field: 'status', operator: 'eq', value: 'open' },
    ])
  })

  test('resolves the typed object form of the reference too', () => {
    const bound = bindRouteParams(
      asComponent({
        type: 'list',
        dataSource: {
          table: 'tasks',
          filter: [
            { field: 'owner', operator: 'eq', value: { kind: 'routeParam', name: 'owner' } },
          ],
        },
      }),
      { owner: 'bob' }
    )
    expect(tableBindingOf(bound)?.filter?.[0]?.value).toBe('bob')
  })

  test('an unmatched param matches nothing rather than throwing', () => {
    const bound = bindRouteParams(
      asComponent({
        type: 'list',
        dataSource: {
          table: 'tasks',
          filter: [{ field: 'owner', operator: 'eq', value: '$param.owner' }],
        },
      }),
      {}
    )
    expect(tableBindingOf(bound)?.filter?.[0]).toEqual({
      field: 'owner',
      operator: 'in',
      value: [],
    })
  })

  test('leaves literal-only filters untouched, by reference', () => {
    const component = asComponent({
      type: 'list',
      dataSource: {
        table: 'tasks',
        filter: [{ field: 'status', operator: 'eq', value: 'open' }],
      },
    })
    expect(bindRouteParams(component, { owner: 'alice' })).toBe(component)
  })

  test('a component with no dataSource is returned unchanged', () => {
    const component = asComponent({ type: 'text', content: 'hello' })
    expect(bindRouteParams(component, { group: 'alpha' })).toBe(component)
  })

  test('never mutates the input component', () => {
    const component = asComponent({
      type: 'list',
      dataSource: { system: { endpoint: '/api/tables/:group/records', param: 'group' } },
    })
    bindRouteParams(component, { group: 'alpha' })
    const { system } = componentField(component, 'dataSource') as { system: { endpoint: string } }
    expect(system.endpoint).toBe('/api/tables/:group/records')
  })
})
