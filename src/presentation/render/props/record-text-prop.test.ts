/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withRecordTextProp } from './record-text-prop'
import type { Tables } from '@/domain/models/app/tables'

const moreTypes = [
  {
    id: 2,
    name: 'deals',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' },
      { id: 3, name: 'won', type: 'checkbox' },
      {
        id: 4,
        name: 'stage',
        type: 'single-select',
        options: [
          { value: 'sent', label: 'Sent to client' },
          { value: 'won', label: 'Closed won' },
        ],
      },
    ],
  },
] as unknown as Tables

describe('withRecordTextProp', () => {
  test('adds the plan of the table the props bind, and leaves other props alone', () => {
    const props = { dataSource: { table: 'deals' }, card: {} }
    const context = { tables: moreTypes, languages: undefined, locale: 'en-US' }
    expect(withRecordTextProp(props, context)).toMatchObject({
      card: {},
      recordText: { won: { format: 'yes-no' } },
    })
    const unbound = { dataSource: { system: 'runs' } }
    expect(withRecordTextProp(unbound, context)).toBe(unbound)
  })

  test('carries only the fields the stamped reader may read, and nothing over a table that refuses her', () => {
    const props = { dataSource: { table: 'deals' } }
    const base = { tables: moreTypes, languages: undefined, locale: 'en-US' }
    const readsStageOnly = {
      views: [],
      permissionMap: {
        table: { read: true, create: false, update: false, delete: false },
        fields: { stage: { read: true, write: false }, won: { read: false, write: false } },
      },
    }
    const narrowed = withRecordTextProp(props, { ...base, callerTable: readsStageOnly })
    expect(Object.keys((narrowed as { recordText?: object }).recordText ?? {})).toEqual(['stage'])
    const refused = { views: [], permissionMap: undefined, refused: true as const }
    expect(withRecordTextProp(props, { ...base, callerTable: refused })).toBe(props)
  })
  test('through a view, carries only what the view serves a reader with no permission map', () => {
    const viewed = moreTypes.map((table) => ({ ...table, views: [{ id: 'open', name: 'Open' }] }))
    const props = { dataSource: { table: 'deals', view: 'open' } }
    const labelsFor = (viewFields: readonly string[] | undefined) => {
      const callerTable = { views: [], permissionMap: undefined, boundView: {}, viewFields }
      const drawn = withRecordTextProp(props, {
        tables: viewed as unknown as Tables,
        languages: undefined,
        locale: 'en-US',
        callerTable,
      })
      return Object.keys((drawn as { recordText?: object }).recordText ?? {})
    }
    expect(labelsFor(['title', 'stage'])).toEqual(['stage'])
    expect(labelsFor(undefined)).toEqual([])
  })
})
