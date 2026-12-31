/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'
import {
  EDIT_SELECT_CURRENT_KEY,
  editSelectRecordPatch,
  withEditSelectRecord,
} from './edit-select-record'
import type { Component } from '@/domain/models/app/pages/components'

const picker = (multiple = false) =>
  ({
    type: 'button',
    editSelect: { field: 'stage', label: 'Stage', multiple, options: [{ value: 'won' }] },
    action: {
      type: 'fetch',
      url: '/api/deals/$record.id',
      body: { id: '$record.id', stage: '$record.stage', name: '$record.stageName' },
    },
  }) as unknown as Component

describe('withEditSelectRecord', () => {
  test('keeps the edited field token through the substitution, and only that one', () => {
    const node = withEditSelectRecord(picker(), { id: 7, stage: 'qualified', stageName: 'Q' })
    const body = (node as unknown as { action: { body: Record<string, string> } }).action.body
    const filled = Object.fromEntries(
      Object.entries(body).map(([key, value]) => [key, substituteRecordVars(value, { id: 7 })])
    )
    expect(filled).toEqual({ id: '7', stage: '$record.stage', name: '' })
  })

  test('stamps the record value, a SQLite list read as a list', () => {
    const single = withEditSelectRecord(picker(), { stage: 'qualified' }) as unknown as Record<
      string,
      unknown
    >
    expect(single[EDIT_SELECT_CURRENT_KEY]).toBe('qualified')
    const list = withEditSelectRecord(picker(true), { stage: '["a","b"]' }) as unknown as Record<
      string,
      unknown
    >
    expect(list[EDIT_SELECT_CURRENT_KEY]).toEqual(['a', 'b'])
  })

  test('returns any other node as it is', () => {
    const text = { type: 'text', content: '$record.stage' } as unknown as Component
    expect(withEditSelectRecord(text, { stage: 'won' })).toBe(text)
  })
})

/** The picker's action, filled from `record` by the patch. */
const patched = (record: Record<string, unknown>) =>
  editSelectRecordPatch(picker() as unknown as Record<string, unknown>, record)['action']

describe('editSelectRecordPatch', () => {
  test('fills the record into the address the action requests as one value', () => {
    expect(patched({ id: 7, stage: 'qualified' })).toMatchObject({
      url: '/api/deals/7',
      body: { id: '7', stage: '$record.stage' },
    })
    expect(patched({ id: '7/x', stage: 'qualified' })).toMatchObject({
      url: 'refused:',
      body: { id: '7/x' },
    })
  })

  test('keeps the token of a pick the address itself carries', () => {
    const node = {
      ...picker(),
      action: { type: 'fetch', url: '/api/deals/$record.id/$record.stage' },
    }
    expect(
      editSelectRecordPatch(node as unknown as Record<string, unknown>, { id: 7, stage: 'won' })[
        'action'
      ]
    ).toEqual({ type: 'fetch', url: '/api/deals/7/$record.stage' })
  })
})
