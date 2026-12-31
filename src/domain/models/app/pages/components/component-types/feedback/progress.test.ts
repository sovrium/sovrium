/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ProgressTypeLiteral, progressFields } from './progress'

describe('progress', () => {
  test('ProgressTypeLiteral decodes "progress"', () => {
    const decode = Schema.decodeUnknownSync(ProgressTypeLiteral)
    expect(decode('progress')).toBe('progress')
  })

  test('ProgressTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(ProgressTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes progressValue, progressMax, progressVariant, showLabel and refuses an invalid progressVariant', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(progressFields))
    expect(
      decode({ progressValue: 40, progressMax: 100, progressVariant: 'circle', showLabel: true })
    ).toEqual({ progressValue: 40, progressMax: 100, progressVariant: 'circle', showLabel: true })
    expect(() => decode({ progressVariant: 'ring' })).toThrow('at ["progressVariant"]')
  })

  test('decodes a bar bound to records through a ratio and a label template', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(progressFields))
    const bound = decode({
      dataSource: {
        table: 'lessons',
        filter: [{ field: 'course', operator: 'eq', value: '$record.id' }],
        mine: { table: 'completions', link: 'lesson', user: 'member', as: 'done' },
      },
      kpiAggregate: {
        function: 'ratio',
        numerator: { filter: [{ field: 'done', operator: 'isNotEmpty' }] },
        denominator: { filter: [{ field: 'id', operator: 'isNotEmpty' }] },
      },
      labelTemplate: '{numerator} of {denominator} completed',
    })
    expect(bound.kpiAggregate?.function).toBe('ratio')
    expect(bound.dataSource?.mine?.as).toBe('done')
    expect(bound.labelTemplate).toBe('{numerator} of {denominator} completed')
  })

  test('refuses a bound bar whose aggregate is not a ratio', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(progressFields))
    expect(() =>
      decode({ dataSource: { table: 'lessons' }, kpiAggregate: { function: 'count' } })
    ).toThrow('a progress bar draws a share')
  })

  test('refuses a ratio side with no condition', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(progressFields))
    expect(() =>
      decode({
        kpiAggregate: {
          function: 'ratio',
          numerator: { filter: [] },
          denominator: { filter: [{ field: 'id', operator: 'isNotEmpty' }] },
        },
      })
    ).toThrow()
  })

  test('progressFields contains expected keys', () => {
    expect('progressValue' in progressFields).toBe(true)
    expect('progressMax' in progressFields).toBe(true)
    expect('showLabel' in progressFields).toBe(true)
    expect('size' in progressFields).toBe(true)
    expect('progressVariant' in progressFields).toBe(true)
    expect('props' in progressFields).toBe(true)
  })
})
