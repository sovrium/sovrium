/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chainLeafKey,
  chainLeavesOf,
  holdsSeveralValues,
  isLookupLeaf,
  isRowRuleChain,
  lookupLeavesOf,
  parseRowRuleChain,
  resolveRowRuleChain,
  withLiveVerdicts,
} from './row-rule-chain-service'

const apps = {
  name: 'apps',
  fields: [
    { name: 'slug', type: 'single-line-text' },
    { name: 'created_by', type: 'created-by' },
  ],
}
const deployments = {
  name: 'deployments',
  fields: [
    { name: 'status', type: 'single-line-text' },
    { name: 'app_ref', type: 'relationship', relatedTable: 'apps' },
    { name: 'apps_list', type: 'relationship', relatedTable: 'apps', relationType: 'many-to-many' },
  ],
}
const tables = [apps, deployments]

describe('parseRowRuleChain', () => {
  test('splits a one-hop chain', () => {
    expect(parseRowRuleChain('app_ref.created_by')).toEqual({
      relation: 'app_ref',
      column: 'created_by',
    })
  })

  test('reads neither a column nor a longer chain as one hop', () => {
    expect(parseRowRuleChain('status')).toBeUndefined()
    expect(parseRowRuleChain('a.b.c')).toBeUndefined()
    expect(isRowRuleChain('status')).toBe(false)
    expect(isRowRuleChain('a.b')).toBe(true)
  })
})

describe('resolveRowRuleChain', () => {
  test('follows a many-to-one relationship to a column of the related table', () => {
    expect(resolveRowRuleChain(deployments, tables, 'app_ref.created_by')).toEqual({
      relation: 'app_ref',
      column: 'created_by',
      relatedTable: 'apps',
    })
    expect(resolveRowRuleChain(deployments, tables, 'app_ref.id')).toMatchObject({
      relatedTable: 'apps',
    })
  })

  test('refuses a first part that is not a relationship', () => {
    expect(resolveRowRuleChain(deployments, tables, 'status.created_by')).toEqual({
      refusal: expect.stringMatching(/"status" is not a relationship/),
    })
  })

  test('refuses a relationship that points to many rows', () => {
    expect(resolveRowRuleChain(deployments, tables, 'apps_list.slug')).toEqual({
      refusal: expect.stringMatching(/many-to-one relationship only/),
    })
  })

  test('refuses a column the related table does not have', () => {
    expect(resolveRowRuleChain(deployments, tables, 'app_ref.owner')).toEqual({
      refusal: expect.stringMatching(/"owner" is not a column of "apps"/),
    })
  })

  test('refuses a chain through two relationships', () => {
    expect(resolveRowRuleChain(deployments, tables, 'app_ref.created_by.email')).toEqual({
      refusal: expect.stringMatching(/at most one relationship/),
    })
  })
})

describe('chainLeavesOf', () => {
  test('collects the chain leaves of every branch of a group', () => {
    const chain = { field: 'app_ref.created_by', operator: 'eq' as const, value: 'u1' }
    const plain = { field: 'status', operator: 'eq' as const, value: 'running' }
    expect(chainLeavesOf({ logic: 'or', conditions: [plain, chain] })).toEqual([chain])
    expect(chainLeavesOf(undefined)).toEqual([])
    expect(chainLeafKey(chain)).toBe(JSON.stringify(['app_ref.created_by', 'eq', 'u1']))
  })
})

describe('holdsSeveralValues / lookup leaves', () => {
  test('a many-to-many relationship and a multi-person user field hold several values', () => {
    expect(holdsSeveralValues(deployments.fields[2])).toBe(true)
    expect(holdsSeveralValues({ name: 'managers', type: 'user', allowMultiple: true })).toBe(true)
    expect(holdsSeveralValues(deployments.fields[1])).toBe(false)
    expect(holdsSeveralValues({ name: 'owner', type: 'user' })).toBe(false)
    expect(holdsSeveralValues(undefined)).toBe(false)
  })

  test('a chain and a contains leaf are answered by a lookup, a column comparison is not', () => {
    expect(isLookupLeaf({ field: 'apps_list', operator: 'contains', value: 1 })).toBe(true)
    expect(isLookupLeaf({ field: 'app_ref.slug', operator: 'eq', value: 'a' })).toBe(true)
    expect(isLookupLeaf({ field: 'status', operator: 'eq', value: 'live' })).toBe(false)
    expect(
      lookupLeavesOf({
        logic: 'or',
        conditions: [
          { field: 'status', operator: 'eq', value: 'live' },
          { field: 'apps_list', operator: 'contains', value: 1 },
        ],
      })
    ).toEqual([{ field: 'apps_list', operator: 'contains', value: 1 }])
  })
  test('a comparison of a many-to-many of the ruled table is, once that table is known', () => {
    const linked = { field: 'apps_list', operator: 'neq' as const, value: 1 }
    const plain = { field: 'status', operator: 'neq' as const, value: 'live' }
    const when = { logic: 'and' as const, conditions: [plain, linked] }
    expect(lookupLeavesOf(when, deployments)).toEqual([linked])
    expect(lookupLeavesOf(when)).toEqual([])
  })
})

describe('withLiveVerdicts — what an open connection may still judge a rule by', () => {
  const entries = {
    name: 'entries',
    fields: [
      { name: 'crew', type: 'user', allowMultiple: true },
      {
        name: 'labels',
        type: 'relationship',
        relatedTable: 'labels',
        relationType: 'many-to-many',
      },
    ],
  }
  const inCrew = { field: 'crew', operator: 'contains', value: '$currentUser.id' } as const
  const throughProject = { field: 'project.owner', operator: 'eq', value: 'ada' } as const
  const labelled = { field: 'labels', operator: 'neq', value: 1 } as const
  const writeOnly = { field: 'site.owner', operator: 'eq', value: 'ada' } as const
  const looked = new Map(
    [inCrew, throughProject, labelled, writeOnly].map((leaf) => [chainLeafKey(leaf), [7]] as const)
  )

  test('keeps the rows of the read rule, less those judged by links', () => {
    const when = { logic: 'or' as const, conditions: [inCrew, throughProject, labelled] }
    const { chainMatches } = withLiveVerdicts({ chainMatches: looked }, when, entries)
    expect([...(chainMatches?.keys() ?? [])]).toEqual([inCrew, throughProject].map(chainLeafKey))
  })

  test('leaves a context with nothing looked up as it is', () => {
    const ctx = {}
    expect(withLiveVerdicts(ctx, inCrew, entries)).toBe(ctx)
  })
})
