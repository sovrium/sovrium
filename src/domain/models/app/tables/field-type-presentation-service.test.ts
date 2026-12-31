/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  defaultAlignOfFieldType,
  defaultTextFormatOfFieldType,
  presentedFieldType,
  readsInTabularFigures,
} from './field-type-presentation-service'

describe('defaultTextFormatOfFieldType', () => {
  test('formats money, instants, percentages, options and durations', () => {
    expect(defaultTextFormatOfFieldType('currency')).toBe('currency')
    expect(defaultTextFormatOfFieldType('date')).toBe('short-date')
    expect(defaultTextFormatOfFieldType('created-at')).toBe('datetime')
    expect(defaultTextFormatOfFieldType('deleted-at')).toBe('datetime')
    expect(defaultTextFormatOfFieldType('percentage')).toBe('percent')
    expect(defaultTextFormatOfFieldType('multi-select')).toBe('options')
  })

  test('gives a number its decimal mark, and nothing else', () => {
    expect(defaultTextFormatOfFieldType('number')).toBe('decimal')
    expect(defaultTextFormatOfFieldType('decimal')).toBe('decimal')
  })

  test('leaves an integer, an unknown type and no type as stored', () => {
    expect(defaultTextFormatOfFieldType('integer')).toBeUndefined()
    expect(defaultTextFormatOfFieldType('single-line-text')).toBeUndefined()
    expect(defaultTextFormatOfFieldType(undefined)).toBeUndefined()
  })
})

describe('defaultAlignOfFieldType', () => {
  test('right-aligns every quantity', () => {
    for (const type of ['number', 'integer', 'decimal', 'currency', 'percentage', 'autonumber']) {
      expect(defaultAlignOfFieldType(type)).toBe('right')
    }
  })

  test('keeps text, instants and graphic quantities on the leading edge', () => {
    expect(defaultAlignOfFieldType('single-line-text')).toBeUndefined()
    expect(defaultAlignOfFieldType('datetime')).toBeUndefined()
    expect(defaultAlignOfFieldType('rating')).toBeUndefined()
    expect(defaultAlignOfFieldType(undefined)).toBeUndefined()
  })
})

describe('readsInTabularFigures', () => {
  test('sets quantities and instants in tabular figures, and nothing else', () => {
    expect(readsInTabularFigures('integer')).toBe(true)
    expect(readsInTabularFigures('updated-at')).toBe(true)
    expect(readsInTabularFigures('time')).toBe(true)
    expect(readsInTabularFigures('email')).toBe(false)
    expect(readsInTabularFigures(undefined)).toBe(false)
  })
})

describe('presentedFieldType', () => {
  test('a rollup is drawn as what it computes', () => {
    expect(presentedFieldType('rollup', 'currency')).toBe('currency')
    expect(presentedFieldType('rollup', 'number')).toBe('number')
    expect(presentedFieldType('rollup', 'list')).toBe('array')
    expect(presentedFieldType('rollup', 'text')).toBe('single-line-text')
    expect(defaultAlignOfFieldType(presentedFieldType('rollup', 'currency'))).toBe('right')
    expect(defaultAlignOfFieldType(presentedFieldType('rollup', 'text'))).toBeUndefined()
  })

  test('every other type, and a rollup of unknown result, is its own', () => {
    expect(presentedFieldType('count', undefined)).toBe('count')
    expect(presentedFieldType('rollup', undefined)).toBe('rollup')
    expect(presentedFieldType(undefined, 'number')).toBeUndefined()
  })
})
