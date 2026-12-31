/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import {
  computedValueType,
  declaredValueType,
  isComputedField,
  planComputedField,
  planComputedRows,
} from './computed-field-service'
import type { CanonicalField } from './canonical-base'
import type { FormulaFieldSource } from './formula/translation-service'

const SIBLINGS: readonly FormulaFieldSource[] = [
  { sourceId: 'fldName', label: 'Name', name: 'name', type: 'single-line-text' },
  { sourceId: 'fldHours', label: 'Hours', name: 'hours', type: 'number' },
  { sourceId: 'fldClient', label: 'Client', name: 'client', type: 'relationship' },
]

const formula = (text: string, result = 'number'): CanonicalField => ({
  sourceId: 'fldF',
  name: 'Cost',
  sourceType: 'formula',
  options: { formula: text, isValid: true, result: { type: result } },
})

const plan = (field: CanonicalField, tool: 'airtable' | 'notion' = 'airtable') =>
  planComputedField({
    tool,
    field,
    siblings: SIBLINGS,
    linkedFieldName: (link, id) =>
      link === 'fldClient' && id === 'fldBudget' ? 'budget' : undefined,
  })

describe('planComputedField: formulas', () => {
  test('a translatable formula is a formula field with its result type', () => {
    expect(plan(formula('{fldHours} * 80'))).toEqual({
      type: 'formula',
      outcome: 'mapped',
      settings: { formula: 'hours * 80', resultType: 'number' },
    })
  })

  test('a translation with notes is degraded, the notes as the reason', () => {
    expect(plan(formula('{Name} & {Hours}', 'singleLineText'))).toMatchObject({
      type: 'formula',
      outcome: 'degraded',
      reason: expect.stringContaining('trailing zeros'),
    })
  })

  test('an untranslatable formula keeps its values in a field of its result type, quoted with names', () => {
    expect(
      plan(formula('REGEX_REPLACE(LOWER({fldName}), "[^a-z0-9]+", "-")', 'singleLineText'))
    ).toMatchObject({
      type: 'single-line-text',
      outcome: 'degraded',
      todo: {
        original: 'REGEX_REPLACE(LOWER({Name}), "[^a-z0-9]+", "-")',
        reason: expect.stringContaining('PostgreSQL only'),
      },
    })
  })

  test('a kept currency result carries its options for the currency setting', () => {
    const field: CanonicalField = {
      ...formula('YEAR(TODAY())'),
      options: {
        formula: 'YEAR(TODAY())',
        result: { type: 'currency', options: { symbol: '€', precision: 2 } },
      },
    }
    expect(plan(field)).toMatchObject({ type: 'currency', valueOptions: { symbol: '€' } })
  })

  test('a formula the source reports invalid is not tried', () => {
    const field: CanonicalField = {
      ...formula('{fldHours}'),
      options: { formula: '{fldHours}', isValid: false },
    }
    expect(plan(field)).toMatchObject({
      type: 'long-text',
      todo: { reason: 'The source reports the formula as invalid' },
    })
  })

  test('a Notion formula is read from its expression; its result from the adapter', () => {
    const field: CanonicalField = {
      sourceId: 'calc',
      name: 'Double',
      sourceType: 'formula',
      options: { expression: 'prop("Hours") * 2', resultType: 'number' },
    }
    expect(plan(field, 'notion')).toMatchObject({
      type: 'formula',
      settings: { formula: 'hours * 2' },
    })
    expect(computedValueType('notion', field)).toBe('number')
  })
})

const rollup = (options: Readonly<Record<string, unknown>>): CanonicalField => ({
  sourceId: 'fldR',
  name: 'Total budget',
  sourceType: 'rollup',
  options,
})

describe('planComputedField: rollups', () => {
  test('a Notion rollup through an imported relationship becomes a rollup', () => {
    expect(
      plan(
        rollup({
          relation_property_id: 'fldClient',
          rollup_property_id: 'fldBudget',
          function: 'sum',
        }),
        'notion'
      )
    ).toEqual({
      type: 'rollup',
      outcome: 'mapped',
      settings: { relationshipField: 'client', relatedField: 'budget', aggregation: 'SUM' },
    })
  })

  test('an Airtable rollup from the API keeps its values, typed by its result', () => {
    expect(
      plan(
        rollup({
          recordLinkFieldId: 'fldClient',
          fieldIdInLinkedTable: 'fldBudget',
          result: { type: 'currency', options: { symbol: '€' } },
        })
      )
    ).toMatchObject({
      type: 'currency',
      outcome: 'degraded',
      todo: { original: 'rollup(Client, budget)' },
    })
  })

  test('a rollup whose link was not imported as a relationship keeps its values', () => {
    expect(
      plan(
        rollup({
          relation_property_id: 'fldName',
          rollup_property_id: 'fldBudget',
          function: 'sum',
        }),
        'notion'
      )
    ).toMatchObject({ type: 'long-text', outcome: 'degraded' })
  })
})

describe('isComputedField and planComputedRows', () => {
  test('only formula and rollup source types are computed', () => {
    expect(isComputedField('airtable', formula('1'))).toBe(true)
    expect(isComputedField('airtable', { ...formula('1'), sourceType: 'number' })).toBe(false)
  })

  test('plans computed rows and leaves the others alone', () => {
    const rows = [
      {
        field: { sourceId: 'fldHours', name: 'Hours', sourceType: 'number' },
        name: 'hours',
        type: 'number' as const,
        outcome: 'mapped' as const,
      },
      {
        field: formula('{fldHours} + 1'),
        name: 'cost',
        type: 'number' as const,
        outcome: 'degraded' as const,
      },
    ]
    const planned = planComputedRows('airtable', rows, () => undefined)
    expect(planned[0]).toBe(rows[0])
    expect(planned[1]).toMatchObject({
      type: 'formula',
      outcome: 'mapped',
      plan: { settings: { formula: 'hours + 1' } },
    })
  })
})

const lookup = (result: unknown): CanonicalField => ({
  sourceId: 'fldLook',
  name: 'Rate lookup',
  sourceType: 'multipleLookupValues',
  options: { recordLinkFieldId: 'fldLink', fieldIdInLinkedTable: 'fldRate', result },
})

describe('declaredValueType', () => {
  test('reads the plain type a lookup declares for its value', () => {
    expect(declaredValueType('airtable', lookup({ type: 'number' }))).toBe('number')
    expect(declaredValueType('airtable', lookup({ type: 'singleLineText' }))).toBe(
      'single-line-text'
    )
  })

  test('is undefined when the source declares none, or a value that is not plain', () => {
    expect(declaredValueType('airtable', lookup(undefined))).toBeUndefined()
    expect(declaredValueType('airtable', lookup({ type: 'multipleAttachments' }))).toBeUndefined()
  })
})
