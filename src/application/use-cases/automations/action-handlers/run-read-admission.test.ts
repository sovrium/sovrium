/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { heldToReaderMasks, type AdmittedReadScope } from './run-read-admission'
import type { App } from '@/domain/models/app'

/** A table whose `card` is masked to every reader but `billing`. */
const app = {
  name: 'shop',
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'card', type: 'single-line-text' },
      ],
      dataProtection: [
        { detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['billing'] },
      ],
    },
  ],
} as unknown as App

/** A scope that reads every column. */
const everything: AdmittedReadScope = {
  scope: {
    clause: undefined,
    admits: () => true,
    readsColumn: () => true,
    selectsColumn: () => true,
    project: (row) => row,
  },
  grants: new Map(),
}

const row = { id: 1, name: 'Ada', card: '4242 4242 4242 4242' }

const held = (role: string, readsMasked?: true) =>
  heldToReaderMasks(everything, {
    app,
    tableName: 'customers',
    reader: { session: { userId: 'u' } as never, role, groups: [] },
    automation: readsMasked === true ? { readsMasked } : {},
  }).scope

describe('heldToReaderMasks', () => {
  test("a read model's run neither reads, selects nor returns a field its reader reads masked", () => {
    const scope = held('member', true)
    expect(scope.readsColumn('card')).toBe(false)
    expect(scope.selectsColumn('card')).toBe(false)
    expect(scope.project(row)).toEqual({ id: 1, name: 'Ada' })
    expect(scope.readsColumn('name')).toBe(true)
  })

  test('a reader the rule reveals the value to reads it', () => {
    expect(held('billing', true).project(row)).toEqual(row)
  })

  test('any other run keeps its scope', () => {
    expect(held('member').project(row)).toEqual(row)
  })
})
