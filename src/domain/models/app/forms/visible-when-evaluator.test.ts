/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { conditionValuesOf, evaluateVisibleWhen, type FieldValue } from './visible-when-evaluator'

/** Answers as a condition reads them, on a form asking no time question. */
const answers = (values: Readonly<Record<string, FieldValue>>) => conditionValuesOf(values, [])

describe('evaluateVisibleWhen — simple operators', () => {
  it('eq: matches when field equals value', () => {
    expect(
      evaluateVisibleWhen(
        { field: 'method', operator: 'eq', value: 'shipping' },
        answers({
          method: 'shipping',
        })
      )
    ).toBe(true)
    expect(
      evaluateVisibleWhen(
        { field: 'method', operator: 'eq', value: 'shipping' },
        answers({
          method: 'pickup',
        })
      )
    ).toBe(false)
  })

  it('neq: matches when field differs', () => {
    expect(
      evaluateVisibleWhen(
        { field: 'method', operator: 'neq', value: 'shipping' },
        answers({
          method: 'pickup',
        })
      )
    ).toBe(true)
  })

  it('contains: substring match for strings', () => {
    expect(
      evaluateVisibleWhen(
        { field: 'tags', operator: 'contains', value: 'bar' },
        answers({ tags: 'foobar' })
      )
    ).toBe(true)
  })

  it('contains: membership match for arrays', () => {
    expect(
      evaluateVisibleWhen(
        { field: 'tags', operator: 'contains', value: 'bar' },
        answers({
          tags: ['foo', 'bar'],
        })
      )
    ).toBe(true)
  })

  it('empty / notEmpty: absent values', () => {
    expect(evaluateVisibleWhen({ field: 'a', operator: 'empty' }, answers({ a: '' }))).toBe(true)
    expect(evaluateVisibleWhen({ field: 'a', operator: 'empty' }, answers({}))).toBe(true)
    expect(evaluateVisibleWhen({ field: 'a', operator: 'notEmpty' }, answers({ a: 'x' }))).toBe(
      true
    )
  })

  it('gt / gte / lt / lte: numeric comparison', () => {
    expect(evaluateVisibleWhen({ field: 'q', operator: 'gt', value: 1 }, answers({ q: 2 }))).toBe(
      true
    )
    expect(evaluateVisibleWhen({ field: 'q', operator: 'gte', value: 2 }, answers({ q: 2 }))).toBe(
      true
    )
    expect(evaluateVisibleWhen({ field: 'q', operator: 'lt', value: 5 }, answers({ q: 4 }))).toBe(
      true
    )
    expect(evaluateVisibleWhen({ field: 'q', operator: 'lte', value: 5 }, answers({ q: 5 }))).toBe(
      true
    )
  })

  it('gt: coerces numeric strings', () => {
    expect(evaluateVisibleWhen({ field: 'q', operator: 'gt', value: 1 }, answers({ q: '2' }))).toBe(
      true
    )
  })

  it('in / notIn: array membership', () => {
    expect(
      evaluateVisibleWhen(
        { field: 'method', operator: 'in', value: ['a', 'b'] },
        answers({ method: 'a' })
      )
    ).toBe(true)
    expect(
      evaluateVisibleWhen(
        { field: 'method', operator: 'notIn', value: ['a', 'b'] },
        answers({
          method: 'c',
        })
      )
    ).toBe(true)
  })
})

describe('evaluateVisibleWhen — compound operators', () => {
  it('and: all sub-rules must be true', () => {
    const cond = {
      and: [
        { field: 'm', operator: 'eq', value: 'shipping' },
        { field: 'q', operator: 'gte', value: 2 },
      ],
    } as const
    expect(evaluateVisibleWhen(cond, answers({ m: 'shipping', q: 2 }))).toBe(true)
    expect(evaluateVisibleWhen(cond, answers({ m: 'shipping', q: 1 }))).toBe(false)
    expect(evaluateVisibleWhen(cond, answers({ m: 'pickup', q: 2 }))).toBe(false)
  })

  it('or: any sub-rule may be true', () => {
    const cond = {
      or: [
        { field: 'm', operator: 'eq', value: 'pickup' },
        { field: 'm', operator: 'eq', value: 'local' },
      ],
    } as const
    expect(evaluateVisibleWhen(cond, answers({ m: 'pickup' }))).toBe(true)
    expect(evaluateVisibleWhen(cond, answers({ m: 'local' }))).toBe(true)
    expect(evaluateVisibleWhen(cond, answers({ m: 'shipping' }))).toBe(false)
  })

  it('nested and inside or', () => {
    const cond = {
      or: [
        {
          and: [
            { field: 'pay', operator: 'eq', value: 'invoice' },
            { field: 'size', operator: 'gte', value: 50 },
          ],
        },
        {
          and: [
            { field: 'pay', operator: 'eq', value: 'wire' },
            { field: 'size', operator: 'gte', value: 50 },
          ],
        },
      ],
    } as const
    expect(evaluateVisibleWhen(cond, answers({ pay: 'invoice', size: 60 }))).toBe(true)
    expect(evaluateVisibleWhen(cond, answers({ pay: 'wire', size: 100 }))).toBe(true)
    expect(evaluateVisibleWhen(cond, answers({ pay: 'invoice', size: 10 }))).toBe(false)
    expect(evaluateVisibleWhen(cond, answers({ pay: 'card', size: 100 }))).toBe(false)
  })
})
