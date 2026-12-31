/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { catalogedFieldTypes } from '@/domain/models/app/tables/fields/field-types/catalog'
import { FIELD_TYPE_MAPPINGS, UNMAPPED_FIELD_TYPE, lookupFieldType } from './field-type-mappings'

describe('FIELD_TYPE_MAPPINGS', () => {
  test('every target is a field type the table schema catalogues', () => {
    const catalogued = new Set(catalogedFieldTypes())
    for (const rows of Object.values(FIELD_TYPE_MAPPINGS))
      for (const row of rows) expect(catalogued.has(row.sovrium)).toBe(true)
  })

  test('a source type appears once per tool, so a lookup has one answer', () => {
    for (const rows of Object.values(FIELD_TYPE_MAPPINGS)) {
      const sources = rows.map((row) => row.source)
      expect(new Set(sources).size).toBe(sources.length)
    }
  })

  test('the fallback is long-text, which keeps any value as text', () => {
    expect(UNMAPPED_FIELD_TYPE).toBe('long-text')
  })
})

describe('lookupFieldType', () => {
  test('maps an Airtable link field to a relationship', () => {
    expect(lookupFieldType('airtable', 'multipleRecordLinks')).toEqual({
      outcome: 'mapped',
      sovrium: 'relationship',
    })
  })

  test('marks a lossy mapping as degraded with its reason', () => {
    const result = lookupFieldType('notion', 'rich_text')
    expect(result.outcome).toBe('degraded')
    expect(result.sovrium).toBe('long-text')
  })

  test('falls an unlisted type back to long-text as unmapped', () => {
    expect(lookupFieldType('airtable', 'externalSyncSource')).toEqual({
      outcome: 'unmapped',
      sovrium: 'long-text',
    })
  })

  test('schemaless sources share one inference table', () => {
    expect(FIELD_TYPE_MAPPINGS.csv).toBe(FIELD_TYPE_MAPPINGS['google-sheets'])
    expect(lookupFieldType('xlsx', 'percent').sovrium).toBe('percentage')
  })
})

describe('Zite field types', () => {
  test('map the documented types in their own spelling', () => {
    expect(lookupFieldType('zite', 'single_line_text')).toEqual({
      outcome: 'mapped',
      sovrium: 'single-line-text',
    })
    expect(lookupFieldType('zite', 'multiple_select').sovrium).toBe('multi-select')
    expect(lookupFieldType('zite', 'percent').sovrium).toBe('percentage')
    expect(lookupFieldType('zite', 'attachments').sovrium).toBe('multiple-attachments')
    expect(lookupFieldType('zite', 'linked_record')).toEqual({
      outcome: 'mapped',
      sovrium: 'relationship',
    })
    expect(lookupFieldType('zite', 'duration').sovrium).toBe('duration')
  })

  test('a formula is degraded, since no Zite formula is translated yet', () => {
    const result = lookupFieldType('zite', 'formula')
    expect(result.outcome).toBe('degraded')
    expect(result.sovrium).toBe('formula')
  })

  test('the system source field and the platform-managed types stay unmapped', () => {
    for (const sourceType of ['source', 'rich_text', 'rollup', 'created_at', 'updated_at', 'user'])
      expect(lookupFieldType('zite', sourceType)).toEqual({
        outcome: 'unmapped',
        sovrium: UNMAPPED_FIELD_TYPE,
      })
  })

  test('another tool spelling is not a Zite type', () => {
    expect(lookupFieldType('zite', 'singleLineText').outcome).toBe('unmapped')
  })
})

describe('Supabase field types', () => {
  test('read PostgreSQL types as Retool Database does', () => {
    expect(lookupFieldType('supabase', 'jsonb').sovrium).toBe('json')
    expect(lookupFieldType('supabase', 'timestamp with time zone').sovrium).toBe('datetime')
    expect(lookupFieldType('supabase', 'FOREIGN KEY').sovrium).toBe('relationship')
  })

  test('an enum becomes a single-select and a key to auth.users a user field', () => {
    expect(lookupFieldType('supabase', 'enum')).toEqual({
      outcome: 'mapped',
      sovrium: 'single-select',
    })
    expect(lookupFieldType('supabase', 'auth.users')).toEqual({
      outcome: 'mapped',
      sovrium: 'user',
    })
  })

  test('another user-defined type is kept as text and reported', () => {
    expect(lookupFieldType('supabase', 'USER-DEFINED').outcome).toBe('unmapped')
  })
})
