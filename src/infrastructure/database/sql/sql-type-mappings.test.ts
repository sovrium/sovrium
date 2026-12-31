/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { catalogedFieldTypes } from '@/domain/models/app/tables/fields/field-types/catalog'
import { keepsWrittenJson } from '@/domain/models/app/tables/left-out-numbers-write-validation'
import {
  formulaStoredKind,
  plainStoredKind,
} from '@/domain/models/app/tables/worked-out-kind-service'
import { formulaResultTypeMap, mapFieldTypeToPostgres } from './sql-type-mappings'
import type { Fields } from '@/domain/models/app/tables/fields'

type Declared = { readonly name: string; readonly type: string; readonly allowMultiple?: boolean }

const columnTypeOf = (field: Declared): string =>
  mapFieldTypeToPostgres(field as unknown as Fields[number])

/** The types whose column type depends on what the field declares: no single answer to walk. */
const DECIDED_BY_THE_FIELD: ReadonlySet<string> = new Set(['array'])

/** Written only by its own operations, never as a value a write carries. */
const WRITTEN_BY_OPERATIONS: ReadonlySet<string> = new Set(['sheet'])

const declared = catalogedFieldTypes().map((type): Declared => ({ name: 'value', type }))

describe('the fields whose JSON a write is judged on', () => {
  test('are every field type stored as JSON or as a list, the sheet aside', () => {
    // A floor, so a catalogue read wrongly cannot pass on an empty walk.
    expect(declared.length).toBeGreaterThan(40)
    const stored = declared
      .filter(({ type }) => !DECIDED_BY_THE_FIELD.has(type))
      .filter((field) => /JSONB|\[\]/.test(columnTypeOf(field)))
      .map(({ type }) => type)
    expect(stored.length).toBeGreaterThanOrEqual(8)
    expect(stored).toContain('sheet')
    const unjudged = stored.filter((type) => !keepsWrittenJson({ name: 'value', type }))
    expect(unjudged).toEqual([...WRITTEN_BY_OPERATIONS])
  })

  test('are also the fields whose own declaration makes them a list', () => {
    const crew = { name: 'crew', type: 'user', allowMultiple: true }
    expect(columnTypeOf(crew)).toBe('TEXT[]')
    expect(keepsWrittenJson(crew)).toBe(true)
    expect(keepsWrittenJson({ name: 'parts', type: 'array' })).toBe(true)
    expect(keepsWrittenJson({ name: 'lead', type: 'user' })).toBe(false)
  })
})

const kindOfColumn = (column: string): string => {
  if (/^(DECIMAL|INTEGER)/.test(column)) return 'number'
  if (/^(TEXT|VARCHAR\(\d+\))$/.test(column)) return 'text'
  return (
    { BOOLEAN: 'yes-no', DATE: 'day', TIMESTAMPTZ: 'instant', TIME: 'time' }[column] ?? 'unknown'
  )
}

describe('the kind a rule on a worked out field compares and the column type stay together', () => {
  test('for every result type of a formula, in any letter case', () => {
    const types = Object.entries(formulaResultTypeMap)
    expect(types.length).toBeGreaterThanOrEqual(14)
    for (const [type, column] of types) {
      expect([type, formulaStoredKind(type)]).toEqual([type, kindOfColumn(column) as never])
      expect(formulaStoredKind(type.toUpperCase())).toBe(formulaStoredKind(type))
    }
  })

  test('for every plain field type a rollup or a lookup may read', () => {
    const throughALink = new Set(['relationship', 'lookup', 'rollup', 'formula'])
    const plain = declared.filter(
      ({ type }) => !throughALink.has(type) && !DECIDED_BY_THE_FIELD.has(type)
    )
    const apart = plain
      .map((field) => [field.type, plainStoredKind(field), kindOfColumn(columnTypeOf(field))])
      .filter(([, kind, column]) => kind !== column)
    expect(apart).toEqual([])
    expect(plainStoredKind({ name: 'parts', type: 'array' })).toBe('unknown')
  })
})
