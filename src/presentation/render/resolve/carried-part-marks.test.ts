/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { markedWhereCarried, withoutWrittenMarks } from './carried-part-marks'
import type { Page } from '@/domain/models/app/pages'

const isProfit = (field: string) => field === 'profit'
const gated = (field: string) => ({ type: 'text', visibility: { record: { field, gt: 5 } } })

const pageWith = (card: object) => [
  { type: 'container', children: [{ type: 'gallery', galleryCard: card }] },
]
const marksOf = (part: object) => markedWhereCarried(part, isProfit)
const marksLeftIn = (card: object) =>
  JSON.stringify(withoutWrittenMarks(pageWith(card) as Page['components'])).includes(
    '_onlyWhereCarried'
  )

describe('markedWhereCarried', () => {
  test('carries the conditions of a part on the opened fields', () => {
    const visibleWhen = { field: 'profit', lt: 9 }
    const { visibility } = gated('profit')
    expect(marksOf(gated('profit'))).toMatchObject({ _onlyWhereCarried: [visibility.record] })
    expect(marksOf({ type: 'text', props: { visibility } })).toMatchObject({
      _onlyWhereCarried: [visibility.record],
    })
    expect(marksOf({ type: 'button', visibility, visibleWhen })).toMatchObject({
      _onlyWhereCarried: [visibility.record, visibleWhen],
    })
    expect(marksOf({ ...gated('client'), type: 'button', visibleWhen })).toMatchObject({
      _onlyWhereCarried: [visibleWhen],
    })
  })

  test('returns any other part as it is', () => {
    const parts = [gated('client'), { type: 'text', content: '$record.profit' }]
    parts.forEach((part) => expect(markedWhereCarried(part, isProfit)).toBe(part))
  })
})

describe('withoutWrittenMarks', () => {
  const written = { type: 'text', content: 'x', _onlyWhereCarried: [{ field: 'client', eq: 'x' }] }
  test('takes the mark out of what an author wrote, at any depth', () => {
    expect(marksLeftIn({ children: [written] })).toBe(false)
    expect(marksLeftIn({ children: [{ type: 'flex', children: [written] }] })).toBe(false)
    expect(marksLeftIn({ hoverOverlay: { children: [written] } })).toBe(false)
  })

  test('returns components holding none as they are', () => {
    const components = pageWith({ children: [gated('client')] }) as Page['components']
    expect(withoutWrittenMarks(components)).toBe(components)
  })
})
