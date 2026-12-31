/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { appTablesOf } from './match-app-service'
import { choiceTexts, isChoiceField, planChoices } from './match-choices-service'

const fieldWith = (options: readonly unknown[], type = 'single-select') =>
  appTablesOf(
    { tables: [{ name: 'deals', fields: [{ name: 'stage', type, options }] }] },
    { deals: { choices: { stage: { Won: ['signed'] } } } }
  )[0]!.fields[0]!

const source = { sourceId: 'Stage', name: 'Stage', sourceType: 'text' }

describe('planChoices', () => {
  test('places a choice by name or listed word, and adds the others after the app’s', () => {
    const plan = planChoices({
      tool: 'csv',
      source,
      target: fieldWith(['Lead', 'Won']),
      values: ['LEAD', 'Signed', 'Tasting', undefined, ''],
    })
    expect(Object.fromEntries(plan.placed)).toEqual({
      LEAD: 'Lead',
      Signed: 'Won',
      Tasting: 'Tasting',
    })
    expect(plan.added).toEqual(['Tasting'])
  })

  test('adds a choice written two ways once, as an option of the shape the field has', () => {
    const { added, placed } = planChoices({
      tool: 'csv',
      source,
      target: fieldWith([{ value: 'Lead', color: '#fff' }]),
      values: ['Tasting', 'tasting'],
    })
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ value: 'Tasting' })
    expect(placed.get('tasting')).toBe('Tasting')
  })

  test('follows what a person decided', () => {
    const plan = planChoices({
      tool: 'csv',
      source,
      target: fieldWith(['Lead', 'Won']),
      values: ['Tasting'],
      decided: { Tasting: 'Lead' },
    })
    expect(plan.placed.get('Tasting')).toBe('Lead')
    expect(plan.added).toEqual([])
  })
})

describe('the choices of a cell', () => {
  test('are its texts, an empty one being none', () => {
    expect(choiceTexts([' a ', '', 2, null])).toEqual(['a', '2'])
    expect(choiceTexts(undefined)).toEqual([])
  })

  test('are those of a choice field alone', () => {
    expect(isChoiceField(fieldWith([]))).toBe(true)
    expect(isChoiceField(fieldWith([], 'single-line-text'))).toBe(false)
  })
})
