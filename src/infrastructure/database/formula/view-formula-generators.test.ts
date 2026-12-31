/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  formulaReferencesViewOnlyField,
  getViewComputedFormulaFields,
  isViewComputedFormula,
} from './formula-utils'
import { buildLayeredViewSQL, getViewFormulaLayers } from './view-formula-generators'
import type { Fields } from '@/domain/models/app/tables/fields'

/**
 * Pure-function unit tests for the view-computed-formula predicates and the
 * layered-CTE VIEW builder. These isolate the transitive (formula-over-formula)
 * dependency logic and the SQL-assembly shape that the cross-dialect
 * `formula-rollup.spec.ts` E2E exercises end-to-end.
 */

// A projects table: two rollups over its risks, a formula over the rollups, and a
// formula-over-formula referencing that first formula.
const projectFields = [
  { id: 1, name: 'total', type: 'decimal' },
  {
    id: 2,
    name: 'risks',
    type: 'relationship',
    relatedTable: 'project_risks',
    relationType: 'one-to-many',
    foreignKey: 'project_id',
  },
  {
    id: 3,
    name: 'value',
    type: 'rollup',
    relationshipField: 'risks',
    relatedField: 'value',
    aggregation: 'sum',
  },
  {
    id: 4,
    name: 'probability',
    type: 'rollup',
    relationshipField: 'risks',
    relatedField: 'probability',
    aggregation: 'avg',
  },
  { id: 5, name: 'cost', type: 'formula', formula: 'value * probability / 100' },
  { id: 6, name: 'remaining', type: 'formula', formula: 'total - cost' },
] as unknown as readonly Fields[number][]

describe('formulaReferencesViewOnlyField', () => {
  test('true when the formula references a rollup field', () => {
    expect(formulaReferencesViewOnlyField('value + 1', projectFields)).toBe(true)
  })

  test('false when the formula references only plain columns', () => {
    expect(formulaReferencesViewOnlyField('total * 2', projectFields)).toBe(false)
  })
})

describe('getViewComputedFormulaFields', () => {
  test('includes a formula that directly references a rollup', () => {
    const names = getViewComputedFormulaFields(projectFields)
    expect(names.has('cost')).toBe(true)
  })

  test('transitively includes a formula-over-formula (remaining -> cost -> rollup)', () => {
    const names = getViewComputedFormulaFields(projectFields)
    expect(names.has('remaining')).toBe(true)
  })

  test('a plain formula over only base columns is NOT view-computed', () => {
    const fields = [
      { id: 1, name: 'price', type: 'decimal' },
      { id: 2, name: 'qty', type: 'integer' },
      { id: 3, name: 'total', type: 'formula', formula: 'price * qty' },
    ] as unknown as readonly Fields[number][]
    expect(getViewComputedFormulaFields(fields).size).toBe(0)
  })
})

describe('isViewComputedFormula', () => {
  test('rollup-referencing formula is view-computed', () => {
    const total = projectFields[4]!
    expect(isViewComputedFormula(total, projectFields)).toBe(true)
  })

  test('non-formula field is never view-computed', () => {
    const rollup = projectFields[2]!
    expect(isViewComputedFormula(rollup, projectFields)).toBe(false)
  })
})

describe('getViewFormulaLayers', () => {
  test('orders formula-over-formula AFTER its dependency', () => {
    const layers = getViewFormulaLayers(projectFields, 'sqlite')
    const names = layers.map((l) => l.name)
    expect(names).toEqual(['cost', 'remaining'])
  })

  test('casts numeric operands so division is non-truncating', () => {
    const layers = getViewFormulaLayers(projectFields, 'sqlite')
    const totalExpr = layers[0]!.render('computed')
    // probability is numeric -> wrapped in a CAST so /100 is float division
    expect(totalExpr).toContain('CAST(computed.probability AS')
    expect(totalExpr).toContain('AS cost')
  })

  test('leaves a string literal that spells a field name as written', () => {
    const fields = [
      ...projectFields,
      { id: 7, name: 'label', type: 'formula', formula: "'remaining: ' || remaining" },
    ] as unknown as readonly Fields[number][]
    const label = getViewFormulaLayers(fields, 'sqlite').find((l) => l.name === 'label')!
    expect(label.render('computed')).toContain("'remaining: ' || computed.remaining")
  })
})

describe('buildLayeredViewSQL', () => {
  test('emits one CTE layer per formula, final SELECT over the outermost layer', () => {
    const layers = getViewFormulaLayers(projectFields, 'sqlite')
    const sql = buildLayeredViewSQL({
      createView: 'CREATE OR REPLACE VIEW',
      viewName: 'projects',
      computedSelectClause: 'base.*',
      fromClause: 'FROM projects_base AS base',
      formulaLayers: layers,
    })
    expect(sql).toContain('WITH computed AS (')
    expect(sql).toContain('computed_1 AS (')
    expect(sql).toContain('computed_2 AS (')
    expect(sql.trim().endsWith('SELECT * FROM computed_2')).toBe(true)
  })
})
