/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bottomDrawerFields } from './overlays/bottom-drawer'
import {
  migrationHintForRepurposedTypeKey,
  REPURPOSED_TYPE_REFUSED_KEYS,
} from './repurposed-removed-keys'

const SIDE_PANEL_KEYS = [
  'id',
  'drawerSide',
  'drawerSize',
  'dataSource',
  'recordFields',
  'canEdit',
  'actions',
  'role',
  'related',
  'navigation',
]

describe('keys refused on a repurposed type', () => {
  test('the ten side-panel keys are refused on the new drawer', () => {
    expect([...(REPURPOSED_TYPE_REFUSED_KEYS['drawer'] ?? [])].toSorted()).toEqual(
      [...SIDE_PANEL_KEYS].toSorted()
    )
  })

  test('each refusal names sheet, and none is a key the new drawer accepts', () => {
    for (const key of SIDE_PANEL_KEYS) {
      expect(migrationHintForRepurposedTypeKey('drawer', key)).toContain('`type: sheet`')
      expect(key in bottomDrawerFields).toBe(false)
    }
  })

  test('drawerSide also tells a top-edge author to keep the drawer', () => {
    expect(migrationHintForRepurposedTypeKey('drawer', 'drawerSide')).toContain('side: top')
  })

  test('says nothing about other types or keys', () => {
    expect(migrationHintForRepurposedTypeKey('sheet', 'drawerSide')).toBeUndefined()
    expect(migrationHintForRepurposedTypeKey('drawer', 'title')).toBeUndefined()
    expect(migrationHintForRepurposedTypeKey(undefined, 'id')).toBeUndefined()
  })

  test('the thirteen event-view keys are refused on the new calendar, naming event-calendar', () => {
    const keys = REPURPOSED_TYPE_REFUSED_KEYS['calendar'] ?? []
    expect(keys).toHaveLength(13)
    for (const key of keys) {
      expect(migrationHintForRepurposedTypeKey('calendar', key)).toContain('`type: event-calendar`')
    }
  })

  test('maxEventsPerDay, removed since, says to delete it and never to keep every key', () => {
    const hint = migrationHintForRepurposedTypeKey('calendar', 'maxEventsPerDay')
    expect(hint).toContain('delete this key')
    expect(hint).not.toContain('keep every key')
  })
})
