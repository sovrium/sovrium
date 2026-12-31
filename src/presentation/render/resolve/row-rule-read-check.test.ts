/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readerRowRule } from '@/domain/models/app/tables/reader-row-rule-service'
import { rowCheckOf, rowClauseOf } from './row-rule-read-check'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'

/** Notes hidden by `when`, each holding several people and several labels. */
const notesRuledBy = (when: unknown): App =>
  ({
    name: 'notes-app',
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [
          { id: 1, name: 'reviewers', type: 'user', allowMultiple: true },
          {
            id: 2,
            name: 'labels',
            type: 'relationship',
            relatedTable: 'labels',
            relationType: 'many-to-many',
          },
        ],
        rowLevelPermissions: { read: { when } },
      },
      { id: 2, name: 'labels', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
    ],
  }) as unknown as App

/** A render with no request reader, a feed's: no loader of the reader's full context. */
const feedDb = { fetchUserAssignments: async () => [] } as unknown as DataSourceDb

const asVisitor = (when: unknown) => {
  const app = notesRuledBy(when)
  const at = { app, tableName: 'notes', db: feedDb }
  return { rule: readerRowRule(app.tables?.[0], undefined, app), at }
}

describe('a row rule read by a render with no request reader', () => {
  test('compares a many-to-many through its links, never as one value', async () => {
    const { rule, at } = asVisitor({ field: 'labels', operator: 'neq', value: '1' })
    expect(await rowClauseOf(rule, undefined, at)).toEqual({
      kind: 'clause',
      node: {
        field: 'labels',
        operator: 'matchesLinkedRecords',
        value: {
          operator: 'notIn',
          sourceTable: 'notes',
          relatedTable: 'labels',
          linkTable: 'notes_labels',
          ids: ['1'],
          stored: true,
        },
      },
    })
  })

  test('compares a list of people by the people it holds', async () => {
    const { rule, at } = asVisitor({ field: 'reviewers', operator: 'neq', value: 'ada' })
    expect(await rowClauseOf(rule, undefined, at)).toEqual({
      kind: 'clause',
      node: { field: 'reviewers', operator: 'holdsNoListMember', value: ['ada'] },
    })
  })

  test('admits no single record its links would have to be looked up for', async () => {
    const { rule, at } = asVisitor({ field: 'labels', operator: 'neq', value: '1' })
    const check = rowCheckOf(rule, undefined, at)
    expect(await check?.({ id: 7, labels: ['1'] })).toBe(false)
    expect(await check?.({ id: 8, labels: 'x' })).toBe(false)
  })
})
