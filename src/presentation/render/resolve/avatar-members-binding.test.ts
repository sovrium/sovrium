/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withAvatarMembers } from './avatar-members-binding'
import { componentField } from './component-rewrite'
import { LABELS_READ } from './record-display-labels'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const app = { name: 'events' } as unknown as App

const group = {
  type: 'avatar',
  label: 'Attendees',
  userField: 'attendee',
  dataSource: { table: 'attendances' },
} as unknown as Component

const NAMES: Readonly<Record<string, string>> = { u1: 'Ada Lovelace', u2: 'Grace Hopper' }

/** A label reader naming each row's attendee, counting its reads. */
const countingDb = () => {
  const calls: number[] = []
  const db = {
    readRecordLabels: async (
      _app: App,
      _table: string,
      rows: readonly Readonly<Record<string, unknown>>[]
    ) => {
      calls.push(rows.length)
      return rows.map((row) => ({ attendee: NAMES[String(row['attendee'])] ?? '' }))
    },
  } as unknown as DataSourceDb
  return { calls, db }
}

describe('withAvatarMembers', () => {
  test('each person once, named by the label reader read once for the group', async () => {
    const { calls, db } = countingDb()
    const rows = [
      { id: 1, attendee: 'u1' },
      { id: 2, attendee: 'u2' },
      { id: 3, attendee: 'u1' },
    ]
    const drawn = await withAvatarMembers(group, rows, { app, session: undefined, db })
    expect(componentField(drawn, 'items')).toEqual([
      { label: 'Ada Lovelace' },
      { label: 'Grace Hopper' },
    ])
    expect(calls).toEqual([2])
  })

  test('rows read with their labels are named from those, never read again', async () => {
    const { calls, db } = countingDb()
    const rows = [
      { id: 1, attendee: 'u1', _display: { attendee: 'Ada Lovelace' }, [LABELS_READ]: true },
      { id: 2, attendee: 'u2', [LABELS_READ]: true },
    ]
    const drawn = await withAvatarMembers(group, rows, { app, session: undefined, db })
    // A row whose person the reader may not name is not drawn.
    expect(componentField(drawn, 'items')).toEqual([{ label: 'Ada Lovelace' }])
    expect(calls).toEqual([])
  })

  test('a group that lists its people, or another type, comes back as it is', async () => {
    const { db } = countingDb()
    const listed = { type: 'avatar', label: 'Team', items: [] } as unknown as Component
    expect(await withAvatarMembers(listed, [], { app, session: undefined, db })).toBe(listed)
  })
})
