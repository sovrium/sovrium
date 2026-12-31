/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { PAGE_NODE_MAP_FORMAT, pageNodeMapSchema } from './page-node-map'

const HASH = 'b'.repeat(64)

const map = {
  format: PAGE_NODE_MAP_FORMAT,
  version: 1,
  pages: [
    {
      name: 'dashboard',
      path: '/dashboard',
      meta: { title: 'Dashboard' },
      nodes: [
        {
          id: 'dashboard:/components/0',
          type: 'text',
          contentHash: HASH,
          translations: [{ property: 'content', key: '$t:dashboard.title' }],
        },
        {
          id: 'dashboard:/components/1',
          key: 'open-tickets',
          type: 'card',
          contentHash: HASH,
          provenance: {
            kind: 'template',
            name: 'stat-card',
            placement: 'dashboard:/components/1',
            variables: { label: 'Open tickets', count: 12 },
          },
        },
        {
          id: 'dashboard:/components/2',
          type: 'data-table',
          contentHash: HASH,
          dataSource: { table: 'tickets' },
          bindings: [
            {
              property: 'title',
              expression: '$currentUser.name',
              references: ['currentUser.name'],
            },
          ],
          visibility: { roles: ['admin'] },
          island: { seed: 'synthetic' },
        },
      ],
    },
  ],
}

describe('pageNodeMapSchema', () => {
  test('decodes bindings, translations, provenance, a data source and an island', () => {
    expect(decodeSafe(pageNodeMapSchema)(map).success).toBe(true)
  })

  test('decodes a provenance whose variables hold a list and an object, for json inputs', () => {
    const [page] = map.pages
    const [first, second, third] = page?.nodes ?? []
    const structured = {
      ...map,
      pages: [
        {
          ...page,
          nodes: [
            first,
            {
              ...second,
              provenance: {
                kind: 'template',
                name: 'stat-card',
                placement: 'dashboard:/components/1',
                variables: {
                  label: 'Open tickets',
                  trend: [4, 7, 12],
                  threshold: { warn: 10, critical: 20 },
                },
              },
            },
            third,
          ],
        },
      ],
    }
    expect(decodeSafe(pageNodeMapSchema)(structured).success).toBe(true)
  })

  test('refuses a binding that carries a resolved value: the map holds expressions only', () => {
    const [page] = map.pages
    const [first, second, third] = page?.nodes ?? []
    const leaking = {
      ...map,
      pages: [
        {
          ...page,
          nodes: [
            first,
            second,
            {
              ...third,
              bindings: [
                {
                  property: 'title',
                  expression: '$currentUser.name',
                  references: ['currentUser.name'],
                  value: 'Ada Lovelace',
                },
              ],
            },
          ],
        },
      ],
    }
    expect(decodeSafe(pageNodeMapSchema)(leaking).success).toBe(false)
  })

  test('refuses a translation key without its $t: prefix and a short content hash', () => {
    const [page] = map.pages
    const [first] = page?.nodes ?? []
    const badKey = {
      ...map,
      pages: [
        { ...page, nodes: [{ ...first, translations: [{ property: 'content', key: 'x' }] }] },
      ],
    }
    const badHash = { ...map, pages: [{ ...page, nodes: [{ ...first, contentHash: 'abc' }] }] }
    expect(decodeSafe(pageNodeMapSchema)(badKey).success).toBe(false)
    expect(decodeSafe(pageNodeMapSchema)(badHash).success).toBe(false)
  })

  test('refuses an island seed other than the synthetic one or the empty state', () => {
    const [page] = map.pages
    const [, , third] = page?.nodes ?? []
    const live = {
      ...map,
      pages: [{ ...page, nodes: [{ ...third, island: { seed: 'instance' } }] }],
    }
    expect(decodeSafe(pageNodeMapSchema)(live).success).toBe(false)
  })

  test('decodes an island drawn from a named seed folder, with the folder it came from', () => {
    const [page] = map.pages
    const [, , third] = page?.nodes ?? []
    const seeded = {
      ...map,
      pages: [{ ...page, nodes: [{ ...third, island: { seed: 'file', dir: 'seed' } }] }],
    }
    expect(decodeSafe(pageNodeMapSchema)(seeded).success).toBe(true)
  })

  test('decodes the boards of a page with the state each was drawn at', () => {
    const [page] = map.pages
    const withBoards = {
      ...map,
      pages: [
        {
          ...page,
          boards: [
            { file: 'dashboard/Dashboard.dc.html', state: { role: 'admin' } },
            { file: 'dashboard/DashboardDark.dc.html', state: { role: 'admin', theme: 'dark' } },
          ],
        },
      ],
    }
    expect(decodeSafe(pageNodeMapSchema)(withBoards).success).toBe(true)
  })

  test('refuses a board without its file, or a state value that is not text', () => {
    const [page] = map.pages
    const noFile = { ...map, pages: [{ ...page, boards: [{ state: {} }] }] }
    const numeric = {
      ...map,
      pages: [
        { ...page, boards: [{ file: 'dashboard/Dashboard.dc.html', state: { width: 390 } }] },
      ],
    }
    expect(decodeSafe(pageNodeMapSchema)(noFile).success).toBe(false)
    expect(decodeSafe(pageNodeMapSchema)(numeric).success).toBe(false)
  })

  test('decodes the round-trip tables the canvas guide is generated from', () => {
    const withTables = {
      ...map,
      roundTrip: {
        carried: [
          {
            edit: 'A container gap set in its `class` list, on the spacing scale',
            outcome: 'Written as the utility of its token',
          },
        ],
        kept: [{ edit: 'A value off the token scale', outcome: 'Reported with the nearest token' }],
        refused: [{ edit: 'Text a binding fills', outcome: 'Refused, `BINDING_EDIT`' }],
      },
    }
    expect(decodeSafe(pageNodeMapSchema)(withTables).success).toBe(true)
  })

  test('refuses round-trip tables missing one of the three, or a row without its outcome', () => {
    const missing = { ...map, roundTrip: { carried: [], kept: [] } }
    const bare = {
      ...map,
      roundTrip: { carried: [{ edit: 'A literal text' }], kept: [], refused: [] },
    }
    expect(decodeSafe(pageNodeMapSchema)(missing).success).toBe(false)
    expect(decodeSafe(pageNodeMapSchema)(bare).success).toBe(false)
  })
})
