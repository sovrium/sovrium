/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isUnchangedSeedRow, matchesMergeKey, sameStored } from './seed-replay-service'

describe('sameStored', () => {
  test('reads each engine spelling', () => {
    expect(sameStored(1, true)).toBe(true)
    expect(sameStored(0, true)).toBe(false)
    expect(sameStored('4800', 4800)).toBe(true)
    expect(sameStored('["a"]', ['a'])).toBe(true)
    expect(sameStored(new Date('2026-08-03T00:00:00Z'), '2026-08-03')).toBe(true)
    expect(sameStored(null, undefined)).toBe(true)
  })
})

describe('matchesMergeKey', () => {
  test('compares a scalar key as text and a language map by every language', () => {
    expect(matchesMergeKey({ id: 1, code: 7 }, ['code'], { code: '7' })).toBe(true)
    const row = { slug: '{"fr":"gestion-clients","en":"crm"}' }
    expect(matchesMergeKey(row, ['slug'], { slug: { en: 'crm', fr: 'gestion-clients' } })).toBe(
      true
    )
    expect(matchesMergeKey(row, ['slug'], { slug: { en: 'crm' } })).toBe(false)
  })

  test('a stored cell that does not parse matches nothing', () => {
    expect(matchesMergeKey({ slug: '{not json' }, ['slug'], { slug: { en: 'crm' } })).toBe(false)
  })
})

describe('isUnchangedSeedRow', () => {
  const held = [{ id: 1, source_id: 'a', amount: 10, deleted_at: null }]

  test('is true only when the merged row holds every value', () => {
    expect(isUnchangedSeedRow(held, ['source_id'], { source_id: 'a', amount: 10 })).toBe(true)
    expect(isUnchangedSeedRow(held, ['source_id'], { source_id: 'a', amount: 11 })).toBe(false)
    expect(isUnchangedSeedRow(held, ['source_id'], { source_id: 'b', amount: 10 })).toBe(false)
  })

  test('skips the columns an update never rewrites', () => {
    const fields = { source_id: 'a', amount: 10, created_at: '2026-10-19T22:23:05.000Z', code: 2 }
    expect(isUnchangedSeedRow(held, ['source_id'], fields)).toBe(false)
    expect(isUnchangedSeedRow(held, ['source_id'], fields, ['created_at', 'code'])).toBe(true)
  })

  test('matches a translatable merge key per language, in either engine spelling', () => {
    const fields = { slug: { en: 'crm', fr: 'gestion-clients' }, title: { en: 'CRM' } }
    // SQLite keeps the language map as JSON text, in any key order
    const sqlite = [
      {
        id: 1,
        slug: '{"fr":"gestion-clients","en":"crm"}',
        title: '{"en":"CRM"}',
        deleted_at: null,
      },
    ]
    // PostgreSQL returns the jsonb cell as an object
    const postgres = [
      { id: 1, slug: { en: 'crm', fr: 'gestion-clients' }, title: { en: 'CRM' }, deleted_at: null },
    ]
    expect(isUnchangedSeedRow(sqlite, ['slug'], fields)).toBe(true)
    expect(isUnchangedSeedRow(postgres, ['slug'], fields)).toBe(true)
  })

  test('a translatable merge key that differs in one language matches no row', () => {
    const held = [
      {
        id: 1,
        slug: '{"en":"crm","fr":"gestion-clients"}',
        title: '{"en":"CRM"}',
        deleted_at: null,
      },
    ]
    const fields = { slug: { en: 'crm', fr: 'relation-client' }, title: { en: 'CRM' } }
    expect(isUnchangedSeedRow(held, ['slug'], fields)).toBe(false)
  })

  test('never treats a trashed row as unchanged', () => {
    const trashed = [{ ...held[0], deleted_at: '2026-01-01' }]
    expect(isUnchangedSeedRow(trashed, ['source_id'], { source_id: 'a', amount: 10 })).toBe(false)
  })
})
