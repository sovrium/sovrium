/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyDataVisibilityGate,
  collectDataGates,
  dataQuestionKey,
  resolveDataGateAnswers,
} from './data-visibility-gate'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const SEATS = { table: 'settings', filter: [{ field: 'seats_left', operator: 'gt', value: 0 }] }

const tree = [
  {
    type: 'container',
    children: [
      { type: 'text', content: 'Next cohort' },
      { type: 'link', content: 'Ask for a seat', visibility: { data: SEATS } },
      {
        type: 'link',
        content: 'Join (paid)',
        props: { visibility: { data: { ...SEATS, exists: false } } },
      },
    ],
  },
] as unknown as Page['components']

const contents = (components: Page['components']): readonly string[] =>
  JSON.stringify(components).match(/"content":"[^"]+"/g) ?? []

describe('collectDataGates', () => {
  test('finds every gate at depth, from both positions', () => {
    const gates = collectDataGates(tree)
    expect(gates).toHaveLength(2)
    expect(new Set(gates.map(dataQuestionKey)).size).toBe(1)
  })

  test('finds a gate in a slot', () => {
    const card = [
      { type: 'card', footer: [{ type: 'link', content: 'x', visibility: { data: SEATS } }] },
    ]
    expect(collectDataGates(card)).toHaveLength(1)
  })
})

describe('applyDataVisibilityGate', () => {
  const key = dataQuestionKey(SEATS as never)

  test('draws the half the answer names', () => {
    expect(contents(applyDataVisibilityGate(tree, new Map([[key, true]])))).toEqual([
      '"content":"Next cohort"',
      '"content":"Ask for a seat"',
    ])
    expect(contents(applyDataVisibilityGate(tree, new Map([[key, false]])))).toEqual([
      '"content":"Next cohort"',
      '"content":"Join (paid)"',
    ])
  })

  test('draws neither half when there is no answer', () => {
    expect(contents(applyDataVisibilityGate(tree, new Map()))).toEqual(['"content":"Next cohort"'])
  })

  test('returns a tree with no gate by reference', () => {
    const plain = [{ type: 'text', content: 'hi' }] as unknown as Page['components']
    expect(applyDataVisibilityGate(plain, new Map())).toBe(plain)
  })
})

describe('a command’s authored rows', () => {
  const key = dataQuestionKey(SEATS as never)
  const command = [
    {
      type: 'command',
      groups: [
        {
          label: 'Seats',
          items: [
            { label: 'Ask for a seat', href: '/apply', visibility: { data: SEATS } },
            {
              label: 'Join (paid)',
              href: '/pay',
              visibility: { data: { ...SEATS, exists: false } },
            },
            { label: 'Home', href: '/' },
          ],
        },
        { label: 'Sealed', visibility: { data: SEATS }, items: [{ label: 'Open', href: '/o' }] },
      ],
    },
  ] as unknown as Page['components']
  const labels = (components: Page['components']): readonly string[] =>
    JSON.stringify(components).match(/"label":"[^"]+"/g) ?? []

  test('are collected', () => {
    expect(collectDataGates(command)).toHaveLength(3)
  })

  test('are judged as components are, neither half drawn without an answer', () => {
    expect(labels(applyDataVisibilityGate(command, new Map()))).toEqual([
      '"label":"Seats"',
      '"label":"Home"',
    ])
    expect(labels(applyDataVisibilityGate(command, new Map([[key, false]])))).toEqual([
      '"label":"Seats"',
      '"label":"Join (paid)"',
      '"label":"Home"',
    ])
  })
})

describe('a kept node', () => {
  const key = dataQuestionKey(SEATS as never)

  test('no longer carries its gate, so the filter never reaches the HTML', () => {
    const kept = JSON.stringify(applyDataVisibilityGate(tree, new Map([[key, true]])))
    expect(kept).toContain('Ask for a seat')
    expect(kept).not.toContain('seats_left')
  })

  test('keeps its other gates', () => {
    const both = [
      { type: 'link', content: 'x', visibility: { when: 'authenticated', data: SEATS } },
    ] as unknown as Page['components']
    expect(applyDataVisibilityGate(both, new Map([[key, true]]))).toEqual([
      { type: 'link', content: 'x', visibility: { when: 'authenticated' } },
    ] as unknown as Page['components'])
  })
})

/** A page's readers, every row admitted unless a test says otherwise. */
const dbWith = (overrides: Partial<DataSourceDb>): DataSourceDb => ({
  fetchRecords: async () => [{ id: 1 }],
  countRecords: async () => 1,
  fetchSingleRecord: async () => undefined,
  fetchUserAssignments: async () => [],
  readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
  ...overrides,
})

describe('resolveDataGateAnswers', () => {
  const key = dataQuestionKey(SEATS as never)
  const app = {
    name: 'gate-probe',
    tables: [
      {
        id: 1,
        name: 'settings',
        fields: [{ id: 1, name: 'seats_left', type: 'integer' }],
        permissions: { read: 'all' },
      },
    ],
  } as unknown as App
  const ask = (db: DataSourceDb) =>
    resolveDataGateAnswers(tree, {
      app,
      session: undefined,
      cookies: undefined,
      db,
      routeParams: {},
    })

  test('answers a question the reader may ask, from her read', async () => {
    expect((await ask(dbWith({}))).get(key)).toBe(true)
    expect((await ask(dbWith({ fetchRecords: async () => [] }))).get(key)).toBe(false)
  })

  test('gives no answer for a table her list admits no row of, never "none matches"', async () => {
    const db = dbWith({
      fetchRecords: async () => [],
      readReaderRows: async () => ({ admission: { kind: 'no-row' }, grants: new Map() }),
    })
    expect((await ask(db)).has(key)).toBe(false)
  })

  test('gives no answer when the read fails', async () => {
    const db = dbWith({
      fetchRecords: async () => {
        throw new Error('down')
      },
    })
    expect((await ask(db)).has(key)).toBe(false)
  })
})
