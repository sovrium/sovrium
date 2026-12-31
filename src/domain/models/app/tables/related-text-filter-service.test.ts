/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isRelatedTextValue,
  RELATED_TEXT_OPERATOR,
  ruledRelatedTablesIn,
  withRelatedTextConditions,
  withRelatedTextRules,
} from './related-text-filter-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'budget', type: 'single-line-text' },
      ],
      permissions: { read: ['admin', 'member'], fields: [{ field: 'budget', read: ['admin'] }] },
    },
    {
      name: 'requests',
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          name: 'priced',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
          displayField: 'budget',
        },
      ],
      permissions: { read: ['admin', 'member'] },
    },
  ],
} as unknown as App

const member = { role: 'member', groups: [], signedOut: false }
const rewrite = (filter: unknown) =>
  withRelatedTextConditions(filter, { app, tableName: 'requests', reader: member })

describe('withRelatedTextConditions', () => {
  test('reads a text condition on a link against the linked display field', () => {
    const out = rewrite({ and: [{ field: 'project', operator: 'contains', value: 'atla' }] })
    expect(out).toEqual({
      and: [
        {
          field: 'project',
          operator: RELATED_TEXT_OPERATOR,
          value: {
            operator: 'contains',
            text: 'atla',
            table: 'projects',
            displayField: 'name',
            readable: true,
          },
        },
      ],
    })
    expect(isRelatedTextValue((out as { and: { value: unknown }[] }).and[0]!.value)).toBe(true)
  })

  test('marks a display field the reader may not read as matching nothing by name', () => {
    const out = rewrite({ and: [{ field: 'priced', operator: 'equals', value: '100' }] }) as {
      and: { value: { readable: boolean } }[]
    }
    expect(out.and[0]!.value.readable).toBe(false)
  })

  test('marks a link through a related table with row rules as ruled, except for an admin', () => {
    const ruled = {
      ...app,
      tables: app.tables!.map((table) =>
        table.name === 'projects'
          ? { ...table, rowLevelPermissions: { read: { when: { owner: '$currentUser.id' } } } }
          : table
      ),
    } as unknown as App
    const valueFor = (reader: typeof member) =>
      (
        withRelatedTextConditions<unknown>(
          { and: [{ field: 'project', operator: 'contains', value: 'atla' }] },
          { app: ruled, tableName: 'requests', reader }
        ) as { and: { value: { readable: boolean; ruled?: boolean } }[] }
      ).and[0]!.value
    expect(valueFor(member)).toMatchObject({ readable: true, ruled: true })
    expect(valueFor({ ...member, role: 'admin' }).ruled).toBeUndefined()
  })

  test('leaves every other condition as it came, through or groups', () => {
    const filter = {
      and: [
        { field: 'title', operator: 'contains', value: 'login' },
        { or: [{ field: 'project', operator: 'isNull', value: null }] },
      ],
    }
    expect(rewrite(filter)).toEqual(filter)
  })
})

const ruledLeaf = (table: string, readable = true) => ({
  field: 'project',
  operator: RELATED_TEXT_OPERATOR,
  value: { operator: 'contains', text: 'a', table, displayField: 'name', readable, ruled: true },
})

describe('withRelatedTextRules', () => {
  test('names each ruled related table once, and skips a field the reader may not read', () => {
    const filter = {
      and: [ruledLeaf('projects'), { or: [ruledLeaf('projects'), ruledLeaf('sites', false)] }],
    }
    expect(ruledRelatedTablesIn(filter)).toEqual(['projects'])
  })

  test('attaches the projected rule to each ruled condition of its table', () => {
    const rule = { field: 'owner', operator: 'equals', value: 'u1' }
    const out = withRelatedTextRules(
      { and: [ruledLeaf('projects'), ruledLeaf('sites')] },
      new Map([['projects', rule]])
    )
    expect(out.and[0]!.value).toMatchObject({ ruled: true, rule })
    expect('rule' in out.and[1]!.value).toBe(false)
  })
})
