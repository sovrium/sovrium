/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  SidebarActionSchema,
  SidebarSourceLoadingSchema,
  sidebarShellFields,
} from './sidebar-shell'

describe('sidebarShellFields', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(sidebarShellFields))

  test('decodes a folding, floating sidebar on the right with a trigger and a rail', () => {
    const shell = {
      collapsible: 'icon',
      trigger: { label: 'Collapse navigation', shortcut: false },
      side: 'right',
      variant: 'floating',
      railHandle: true,
    } as const
    expect(decode(shell)).toEqual(shell)
  })

  test('refuses persist: a folding sidebar always remembers its fold', () => {
    expect(() =>
      decode({ collapsible: 'icon', persist: 'none' }, { onExcessProperty: 'error' })
    ).toThrow()
  })

  test('refuses an unknown fold and a trigger without a label', () => {
    expect(() => decode({ collapsible: 'drawer' })).toThrow()
    expect(() => decode({ trigger: {} })).toThrow()
  })
})

describe('SidebarActionSchema', () => {
  test('decodes an icon, a label and a destination, and refuses an empty icon', () => {
    const action = { icon: 'plus', label: 'New project', href: '/projects/new' }
    expect(Schema.decodeSync(SidebarActionSchema)(action)).toEqual(action)
    expect(() => Schema.decodeSync(SidebarActionSchema)({ ...action, icon: '' })).toThrow()
  })
})

describe('SidebarSourceLoadingSchema', () => {
  test('accepts the label and the skeleton', () => {
    expect(Schema.decodeSync(SidebarSourceLoadingSchema)('skeleton')).toBe('skeleton')
    expect(() => Schema.decodeUnknownSync(SidebarSourceLoadingSchema)('spinner')).toThrow()
  })
})
