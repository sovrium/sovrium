/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { gateBoundComponents, gateNestedTableBinding } from './nested-table-gates'
import { isReadWithheld } from './withheld-component'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * A component bound to a table only a typed table password opens is drawn for
 * the visitor who typed it, one container down as at the top of the page, and
 * left out for one who did not.
 */

const PASSWORD = 'tideway-compass-42'

const app = {
  name: 'club',
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'bio', type: 'long-text' },
      ],
      permissions: { readPassword: PASSWORD },
    },
  ],
} as unknown as App

const crews = {
  type: 'list',
  props: { 'aria-label': 'Crews' },
  dataSource: { table: 'members' },
  listDisplay: { itemTemplate: { title: '$record.name', body: '$record.bio' } },
} as unknown as Component

const unlocked = { unlockedReadPasswords: new Set([PASSWORD]) }

describe('the nested read gate over a password-read table', () => {
  test('a visitor who typed the password keeps the list', () => {
    const gated = gateNestedTableBinding(crews, { app, session: undefined, db: unlocked })
    expect(isReadWithheld(gated)).toBe(false)
    expect(gated).toBe(crews)
  })

  test('a visitor who typed no password gets nothing of it', () => {
    expect(isReadWithheld(gateNestedTableBinding(crews, { app, session: undefined }))).toBe(true)
    const wrong = { unlockedReadPasswords: new Set(['another-password-77']) }
    const gated = gateNestedTableBinding(crews, { app, session: undefined, db: wrong })
    expect(isReadWithheld(gated)).toBe(true)
  })

  test('a section hosting the list keeps it for the visitor who typed the password', () => {
    const section = { type: 'section', children: [crews] }
    const [kept] = gateBoundComponents([section], { app, session: undefined, db: unlocked })
    expect((kept as { children: unknown[] }).children).toEqual([crews])
    const [locked] = gateBoundComponents([section], { app, session: undefined })
    expect((locked as { children?: unknown[] }).children ?? []).toHaveLength(0)
  })
})
