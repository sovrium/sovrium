/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isOwnApiReadAddress } from '@/domain/kernel/url/own-api-read-address'
import { substituteRecordInDataSource } from './record-substitution'
import { substituteRecordInTypedFields } from './record-typed-fields'
import type { ComponentBinding } from './component-rewrite'
import type { Component } from '@/domain/models/app/pages/components'

const systemBinding = (endpoint: string): ComponentBinding =>
  ({ system: { endpoint, rowsKey: 'items', query: { label: '$record.name' } } }) as ComponentBinding

const endpointOf = (binding: ComponentBinding): string =>
  (binding as { system: { endpoint: string } }).system.endpoint

describe('a record value filled into an endpoint is one value', () => {
  test('in the path, a record value is one encoded segment', () => {
    ;['Acme Inc', 'a&b=1', 'café', 'report.final'].forEach((id) => {
      const bound = substituteRecordInDataSource(systemBinding('/api/items/$record.id/usage'), {
        id,
        name: 'n',
      })
      expect(endpointOf(bound)).toBe(`/api/items/${encodeURIComponent(id)}/usage`)
    })
  })

  test('in the query, a record value is one query value and adds no parameter', () => {
    const bound = substituteRecordInDataSource(systemBinding('/api/usage?name=$record.name'), {
      name: 'a&admin=1',
    })
    const endpoint = endpointOf(bound)
    const params = new URLSearchParams(endpoint.split('?')[1])
    expect([...params.keys()]).toEqual(['name'])
    expect(params.get('name')).toBe('a&admin=1')
  })

  test('a non-endpoint string of the binding keeps the value as written', () => {
    const bound = substituteRecordInDataSource(systemBinding('/api/usage'), { name: 'a/b' })
    expect((bound as unknown as { system: { query: { label: string } } }).system.query.label).toBe(
      'a/b'
    )
  })

  test('a record value that cannot be one segment leaves the endpoint refused', () => {
    ;['', '.', '..', 'a/b', '../../admin', 'x?y=1', 'x#y', 'x\\y'].forEach((id) => {
      const bound = substituteRecordInDataSource(systemBinding('/api/items/$record.id/usage'), {
        id,
      })
      expect(isOwnApiReadAddress(endpointOf(bound))).toBe(false)
    })
  })

  test('a typed field endpoint takes a record value as one value', () => {
    const fields = substituteRecordInTypedFields(
      {
        type: 'code',
        contentFrom: {
          endpoint: '/api/admin/tables/$record.name/fields',
          template: '$record.name',
        },
      } as unknown as Component,
      { name: 'a b&c' }
    ) as { contentFrom: { endpoint: string; template: string } }
    expect(fields.contentFrom.endpoint).toBe('/api/admin/tables/a%20b%26c/fields')
    expect(fields.contentFrom.template).toBe('a b&c')
  })

  test('a typed field endpoint a record value cannot stay one segment in is refused', () => {
    const fields = substituteRecordInTypedFields(
      {
        type: 'code',
        contentFrom: { endpoint: '/api/admin/tables/$record.name/fields', template: 'x' },
      } as unknown as Component,
      { name: 'a/../b' }
    ) as { contentFrom: { endpoint: string } }
    expect(isOwnApiReadAddress(fields.contentFrom.endpoint)).toBe(false)
  })
})
