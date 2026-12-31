/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MessageScrollerTypeLiteral, messageScrollerFields } from './message-scroller'

describe('message-scroller', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(messageScrollerFields))

  test('the literal is message-scroller', () => {
    expect(Schema.decodeSync(MessageScrollerTypeLiteral)('message-scroller')).toBe(
      'message-scroller'
    )
  })

  test('height is a required CSS length', () => {
    expect(() => decode({})).toThrow()
    expect(() => decode({ height: 'tall' })).toThrow()
    expect(decode({ height: '320px' }).height).toBe('320px')
    expect(decode({ height: '60vh' }).height).toBe('60vh')
  })

  test('the scroll options', () => {
    expect(
      decode({
        height: '20rem',
        defaultScrollPosition: 'last-anchor',
        autoScroll: true,
        anchorPeek: 32,
      })
    ).toEqual({
      height: '20rem',
      defaultScrollPosition: 'last-anchor',
      autoScroll: true,
      anchorPeek: 32,
    })
    expect(() => decode({ height: '20rem', defaultScrollPosition: 'middle' })).toThrow()
    expect(() => decode({ height: '20rem', anchorPeek: -1 })).toThrow()
  })

  test('binds a table with the shared data source, its refresh mode included', () => {
    const bound = decode({
      height: '60vh',
      autoScroll: true,
      dataSource: {
        table: 'messages',
        filter: [{ field: 'channel', operator: 'eq', value: 'general' }],
        sort: [{ field: 'created_at', direction: 'asc' }],
      },
      authorField: 'author',
      dayField: 'created_at',
    })
    expect(bound.dataSource?.table).toBe('messages')
    expect(bound.authorField).toBe('author')
    expect(bound.dayField).toBe('created_at')
  })

  test('refuses an empty author or day field, and a system read', () => {
    expect(() => decode({ height: '60vh', authorField: '' })).toThrow()
    expect(() => decode({ height: '60vh', dayField: '' })).toThrow()
    expect(() =>
      decode({ height: '60vh', dataSource: { system: { endpoint: 'automation-runs' } } })
    ).toThrow()
  })
})
