/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { interleaveByProvider, isOperationId, rankOperations } from './operations'
import type { LibraryOperationSet } from '@/library/manifest/operations'

const KINDS = ['block', 'connection', 'recipe']

const set = (
  provider: string,
  operations: readonly { readonly name: string; readonly path: string; readonly summary: string }[],
  groups: Readonly<Record<string, readonly string[]>> = {}
): LibraryOperationSet => ({
  format: 1,
  provider,
  title: provider,
  docsUrl: `https://example.com/${provider}`,
  source: { fetchedOn: '2026-09-24', licence: [], files: [] },
  groups,
  operations: operations.map((operation) => ({ ...operation, method: 'GET' as const })),
})

describe('isOperationId', () => {
  test('reads a catalogue id by its kind, anything else of the same shape as an operation', () => {
    expect(isOperationId('connection/lemlist', KINDS)).toBe(false)
    expect(isOperationId('lemlist/get-campaigns', KINDS)).toBe(true)
    expect(isOperationId('lemlist', KINDS)).toBe(false)
    expect(isOperationId(undefined, KINDS)).toBe(false)
  })
})

describe('rankOperations', () => {
  const sets = [
    set(
      'acme',
      [
        { name: 'get-campaigns', path: '/campaigns', summary: 'List campaigns' },
        {
          name: 'get-campaigns-campaign-id-stats',
          path: '/campaigns/{id}/stats',
          summary: 'Stats',
        },
        { name: 'get-users', path: '/users', summary: 'List users' },
      ],
      { campaigns: ['get-campaigns', 'get-campaigns-campaign-id-stats'], users: ['get-users'] }
    ),
  ]

  test('keeps only the operations matching every term', () => {
    const ids = rankOperations(sets, ['campaign', 'stats']).map((hit) => hit.id)
    expect(ids).toEqual(['acme/get-campaigns-campaign-id-stats'])
  })

  test('puts the shorter name first when two operations score the same', () => {
    const ids = rankOperations(sets, ['campaign']).map((hit) => hit.id)
    expect(ids[0]).toBe('acme/get-campaigns')
    expect(ids).not.toContain('acme/get-users')
  })
})

describe('interleaveByProvider', () => {
  test('takes one hit per provider in turn, so no provider fills every slot', () => {
    const hits = rankOperations(
      [
        set('big', [
          { name: 'a-campaign', path: '/a', summary: '' },
          { name: 'b-campaign', path: '/b', summary: '' },
          { name: 'c-campaign', path: '/c', summary: '' },
        ]),
        set('small', [{ name: 'the-campaign', path: '/x', summary: '' }]),
      ],
      ['campaign']
    )
    const ids = interleaveByProvider(hits)
      .slice(0, 2)
      .map((hit) => hit.provider)
    expect(ids).toEqual(['big', 'small'])
  })
})
