/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  closedIn,
  closedMarkOf,
  closedOn,
  isClosedPart,
  withClosedFields,
  withOpenLines,
} from './closed-record-fields'

const CLOSED = new Set(['profit', 'margin'])
const isClosed = closedIn(CLOSED)

const lines = (...items: readonly object[]) => ({ type: 'description-list', items })
const profit = { term: 'Left for us', field: 'profit' }
const crates = { term: 'Boxes', field: 'crates' }

describe('withClosedFields', () => {
  test('marks the closed fields a record does not hold, out of any serialisation of it', () => {
    const marked = withClosedFields({ id: 1, crates: 4 }, CLOSED)
    expect(closedOn(marked)('profit')).toBe(true)
    expect(closedOn({ ...marked })('profit')).toBe(true)
    expect(closedOn(marked)('crates')).toBe(false)
    expect(JSON.stringify(marked)).toBe('{"id":1,"crates":4}')
  })

  test('leaves open a field the record holds for her, empty included', () => {
    const marked = withClosedFields({ id: 1, profit: null }, CLOSED)
    expect(closedOn(marked)('profit')).toBe(false)
    expect(closedOn(marked)('margin')).toBe(true)
  })

  test('hands back the record itself when nothing is closed', () => {
    const record = { id: 1 }
    expect(withClosedFields(record, new Set())).toBe(record)
    expect(closedMarkOf(record)).toEqual({})
  })
})

describe('a part standing on a closed field', () => {
  test('is one gated on it, by its name or a path starting at it', () => {
    expect(isClosedPart({ type: 'text' }, 'profit', isClosed)).toBe(true)
    expect(isClosedPart({ type: 'text' }, 'profit.amount', isClosed)).toBe(true)
    expect(isClosedPart({ type: 'text' }, '_writeOnly.profit', isClosed)).toBe(false)
    expect(isClosedPart({ type: 'text' }, 'crates', isClosed)).toBe(false)
    expect(isClosedPart({ type: 'text' }, undefined, isClosed)).toBe(false)
  })

  test('is a description list with no other line', () => {
    expect(isClosedPart(lines(profit), undefined, isClosed)).toBe(true)
    expect(isClosedPart(lines(profit, crates), undefined, isClosed)).toBe(false)
  })
})

describe('withOpenLines', () => {
  test('drops the lines about a closed field, named or printed', () => {
    const printed = { term: 'Margin', detail: '$record.margin' }
    expect(withOpenLines(lines(profit, printed, crates), isClosed)).toEqual(lines(crates))
  })

  test('keeps a line that says another field too, or none', () => {
    const list = lines(
      { term: 'Both', detail: '$record.crates / $record.profit' },
      { term: 'Us', detail: 'Lille' }
    )
    expect(withOpenLines(list, isClosed)).toBe(list)
  })
})
