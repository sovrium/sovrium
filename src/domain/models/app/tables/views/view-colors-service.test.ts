/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  conditionFieldNames,
  resolveRuleColors,
  resolveViewColors,
  ruleFieldNames,
  rulesForReader,
  scaleColorAt,
  scaleFieldsNeedingBounds,
  scalesForReader,
} from './view-colors-service'
import type { ViewColorRule, ViewColors } from './colors'

const lost: ViewColorRule = {
  when: { field: 'stage', operator: 'equals', value: 'lost' },
  color: '#fecaca',
}
const large: ViewColorRule = {
  when: { field: 'amount', operator: 'greaterThan', value: 10_000 },
  color: '#bbf7d0',
}
const wonCell: ViewColorRule = {
  when: { field: 'stage', operator: 'equals', value: 'won' },
  color: '#16a34a',
  target: 'amount',
}
const secret: ViewColorRule = {
  when: { or: [{ field: 'note', operator: 'equals', value: 'priority' }] },
  color: '#fde68a',
}

/** A judge for the two operators the cases use. */
const matches = (condition: unknown, record: Readonly<Record<string, unknown>>): boolean => {
  const node = condition as Readonly<Record<string, unknown>>
  if (Array.isArray(node['or'])) return node['or'].some((child) => matches(child, record))
  const value = record[String(node['field'])]
  if (node['operator'] === 'equals') return value === node['value']
  return typeof value === 'number' && value > Number(node['value'])
}

describe('conditionFieldNames', () => {
  test('reads every field of a condition tree', () => {
    expect(
      conditionFieldNames({
        and: [{ field: 'a', operator: 'equals' }, { or: [{ field: 'b', operator: 'equals' }] }],
      })
    ).toEqual(['a', 'b'])
    expect(conditionFieldNames(null)).toEqual([])
  })

  test('a cell rule depends on the field it colours too', () => {
    expect(ruleFieldNames(wonCell)).toEqual(['stage', 'amount'])
    expect(ruleFieldNames({ ...lost, target: 'row' })).toEqual(['stage'])
  })
})

describe('rulesForReader', () => {
  test('drops a rule reading or colouring a field the reader may not read, keeping the order', () => {
    const colors: ViewColors = [secret, lost, large, wonCell]
    expect(rulesForReader(colors, (field) => field !== 'note')).toEqual([lost, large, wonCell])
    expect(rulesForReader(colors, (field) => field !== 'amount')).toEqual([secret, lost])
  })

  test('a scale is not a rule', () => {
    expect(
      rulesForReader([{ target: 'amount', scale: { min: '#ffffff', max: '#000000' } }], () => true)
    ).toEqual([])
  })
})

describe('resolveRuleColors', () => {
  const rules = [lost, large, wonCell]

  test('the first row rule that holds wins', () => {
    expect(resolveRuleColors(rules, { stage: 'lost', amount: 30_000 }, matches)).toEqual({
      row: '#fecaca',
    })
  })

  test('a cell rule colours its cell beside the row colour', () => {
    expect(resolveRuleColors(rules, { stage: 'won', amount: 18_000 }, matches)).toEqual({
      row: '#bbf7d0',
      cells: { amount: '#16a34a' },
    })
  })

  test('the first rule targeting a cell wins it', () => {
    const second: ViewColorRule = { ...wonCell, color: '#000000' }
    expect(resolveRuleColors([wonCell, second], { stage: 'won' }, matches)).toEqual({
      cells: { amount: '#16a34a' },
    })
  })

  test('a record no rule matches carries nothing', () => {
    expect(resolveRuleColors(rules, { stage: 'lead', amount: 2000 }, matches)).toBeUndefined()
  })
})

describe('scaleColorAt', () => {
  const whiteToRed = { min: '#ffffff', max: '#ff0000' }
  const ends = { from: 0, to: 100 }

  test('interpolates each channel and rounds half up', () => {
    expect(scaleColorAt(whiteToRed, 0, ends)).toBe('#ffffff')
    expect(scaleColorAt(whiteToRed, 50, ends)).toBe('#ff8080')
    expect(scaleColorAt(whiteToRed, 100, ends)).toBe('#ff0000')
    expect(scaleColorAt(whiteToRed, 100, { from: 0, to: 400 })).toBe('#ffbfbf')
  })

  test('runs through the middle colour, and holds a value outside the ends at the nearer end', () => {
    const banded = { min: '#00ff00', mid: '#ffff00', max: '#ff0000' }
    expect(scaleColorAt(banded, 20, ends)).toBe('#66ff00')
    expect(scaleColorAt(banded, 50, ends)).toBe('#ffff00')
    expect(scaleColorAt(banded, 75, ends)).toBe('#ff8000')
    expect(scaleColorAt(banded, 400, ends)).toBe('#ff0000')
    expect(scaleColorAt(banded, -5, ends)).toBe('#00ff00')
  })

  test('equal ends give every value the min colour', () => {
    expect(scaleColorAt(whiteToRed, 7, { from: 7, to: 7 })).toBe('#ffffff')
  })

  test('the same value read from either engine (a number, or a numeric string) draws the same colour', () => {
    const scale = { target: 'spent', scale: { ...whiteToRed, from: 0, to: 100 } }
    const draw = (spent: unknown) =>
      resolveViewColors({
        record: { spent },
        ruled: undefined,
        scales: [scale],
        bounds: {},
        handColors: undefined,
      })
    expect(draw(50)).toEqual({ cells: { spent: '#ff8080' } })
    expect(draw('50')).toEqual(draw(50))
    expect(draw('50.00')).toEqual(draw(50))
  })
})

const scale = { target: 'spent', scale: { min: '#ffffff', max: '#ff0000' } }
const bounds = { spent: { min: 0, max: 100 } }

/** The colours of a spent cell coloured by hand, a scale on it, and maybe a rule. */
const resolve = (spent: unknown, ruled?: { cells: Record<string, string> }) =>
  resolveViewColors({
    record: { spent },
    ruled,
    scales: [scale],
    bounds,
    handColors: { spent: '#bfdbfe', owner: '#e9d5ff' },
  })

describe('resolveViewColors', () => {
  test('a cell takes a matching rule, then a scale, then its hand colour', () => {
    expect(resolve(100, { cells: { spent: '#7f1d1d' } })).toEqual({
      cells: { spent: '#7f1d1d', owner: '#e9d5ff' },
    })
    expect(resolve(50)).toEqual({ cells: { spent: '#ff8080', owner: '#e9d5ff' } })
    expect(resolve(null)).toEqual({ cells: { spent: '#bfdbfe', owner: '#e9d5ff' } })
  })

  test('nothing colours a record with no rule, no value to scale and no hand colour', () => {
    expect(
      resolveViewColors({
        record: { spent: null },
        ruled: undefined,
        scales: [scale],
        bounds,
        handColors: undefined,
      })
    ).toBeUndefined()
  })

  test('only the ends a scale leaves unset are read, and a scale on an unreadable field is dropped', () => {
    const set = { target: 'risk', scale: { min: '#ffffff', max: '#ff0000', from: 0, to: 9 } }
    expect(scaleFieldsNeedingBounds([scale, set])).toEqual(['spent'])
    expect(scalesForReader([scale, set], (field) => field !== 'risk')).toEqual([scale])
  })
})
