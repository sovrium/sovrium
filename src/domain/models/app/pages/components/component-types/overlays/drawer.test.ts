/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DrawerTypeLiteral, drawerFields } from './drawer'

describe('DrawerTypeLiteral', () => {
  test('decodes the literal value "sheet"', () => {
    const result = Schema.decodeSync(DrawerTypeLiteral)('sheet')
    expect(result).toBe('sheet')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(DrawerTypeLiteral)('other')).toThrow()
  })
})

describe('drawerFields', () => {
  test('decodes id, drawerSide, drawerSize, canEdit and refuses an invalid drawerSide', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(drawerFields))
    expect(
      decode({ id: 'task-detail', drawerSide: 'right', drawerSize: 'lg', canEdit: true })
    ).toEqual({ id: 'task-detail', drawerSide: 'right', drawerSize: 'lg', canEdit: true })
    expect(() => decode({ drawerSide: 'center' })).toThrow('at ["drawerSide"]')
  })
})

describe('drawer navigation', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(drawerFields))

  test('decodes previous/next through the opening list and a full-page link', () => {
    expect(
      decode({
        dataSource: { table: 'orders' },
        navigation: { siblings: true, fullPage: '/orders/$record.id' },
      }).navigation
    ).toEqual({ siblings: true, fullPage: '/orders/$record.id' })
  })

  test('refuses an empty full-page path', () => {
    expect(() => decode({ navigation: { fullPage: '' } })).toThrow('at ["navigation"]["fullPage"]')
  })
})

describe('sheet title, description and close button', () => {
  test('decodes a titled, described sheet without its close button', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(drawerFields))
    const sheet = {
      title: 'Filter contacts',
      description: 'Narrow the list.',
      showCloseButton: false,
    } as const
    expect(decode(sheet)).toEqual(sheet)
  })
})
