/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { componentField, componentFields, rewriteComponent } from './component-rewrite'
import { SINGLE_RECORD_NOT_FOUND, UNAUTHORIZED } from './data-source-contracts'
import {
  drawsOwnRows,
  readsRowRecord,
  readsRowsInRow,
  resolveRowNestedLists,
} from './nested-row-lists'
import type { DataSourceSectionResult } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

/** Members pointing at their team: the nested list's copies differ in that one value. */
const app = {
  name: 'studio',
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { name: 'team', type: 'relationship', relatedTable: 'teams', relationType: 'many-to-one' },
      ],
    },
  ],
} as unknown as App

/** A list drawing its own rows from a `children` template: the members of one team. */
const membersOf = (teamId: string): Component =>
  ({
    type: 'container',
    dataSource: { table: 'members', filter: [{ field: 'team', operator: 'eq', value: teamId }] },
    children: [{ type: 'text', content: '$record.email' }],
  }) as unknown as Component

/** An outer list already expanded: one row wrapper per team, each holding the members list. */
const teamsWithRows = (count: number): Component =>
  ({
    type: 'container',
    dataSource: { table: 'teams' },
    children: Array.from({ length: count }, (_, index) => ({
      type: 'div',
      children: [{ type: 'heading', content: `Team ${index}` }, membersOf(`t-${index}`)],
    })),
  }) as unknown as Component

/** A resolver that counts its reads and draws each list with one more own-rows list inside. */
const countingResolver = () => {
  const reads: Component[] = []
  const resolve = async (node: Component): Promise<DataSourceSectionResult> => {
    reads.push(node)
    // What the real resolver hands back: the list drawn, its rows holding a
    // further own-rows list that ITS resolution — not the outer pass — reads.
    return rewriteComponent(node, {
      children: [{ type: 'div', children: [membersOf('deeper')] }],
    })
  }
  return { reads, resolve }
}

describe('drawsOwnRows', () => {
  test('a container bound to a table with a row template draws its own rows', () => {
    expect(drawsOwnRows(membersOf('t-1'))).toBe(true)
  })

  test('a grid, an island list, a single record and an unbound node do not', () => {
    const template = [{ type: 'text', content: '$record.name' }]
    const nodes = [
      { type: 'table', dataSource: { table: 'members' }, children: template },
      {
        type: 'list',
        dataSource: { table: 'members' },
        listDisplay: { itemTemplate: {} },
        children: template,
      },
      { type: 'container', dataSource: { table: 'members', mode: 'single' }, children: template },
      { type: 'container', dataSource: { table: 'members' } },
      { type: 'container', children: template },
    ]
    expect(nodes.map((node) => drawsOwnRows(node as unknown as Component))).toEqual([
      false,
      false,
      false,
      false,
      false,
    ])
  })
})

/** An avatar group naming one person per member row of one team. */
const facesOf = (teamId: string): Component =>
  ({
    type: 'avatar',
    label: 'Members',
    userField: 'person',
    dataSource: { table: 'members', filter: [{ field: 'team', operator: 'eq', value: teamId }] },
  }) as unknown as Component

describe('readsRowsInRow', () => {
  test('a list drawing its own rows and an avatar group naming a person per row read rows', () => {
    expect(readsRowsInRow(membersOf('t-1'))).toBe(true)
    expect(readsRowsInRow(facesOf('t-1'))).toBe(true)
  })

  test('an avatar group with no userField, no table, or listing its people, reads none', () => {
    const nodes = [
      { type: 'avatar', label: 'Members', dataSource: { table: 'members' } },
      { type: 'avatar', label: 'Members', userField: 'person' },
      { type: 'avatar', label: 'Members', items: [{ label: 'Ada Lovelace' }] },
      { type: 'text', userField: 'person', dataSource: { table: 'members' } },
    ]
    expect(nodes.map((node) => readsRowsInRow(node as unknown as Component))).toEqual([
      false,
      false,
      false,
      false,
    ])
  })
})

/** A read gate that keeps every entry: the gate's own answers are tested in `nested-table-gates.test.ts`. */
const ungated = <T>(entries: readonly T[]): readonly T[] => entries

describe('resolveRowNestedLists', () => {
  test('reads are bounded by the outer rows: one per nested list, never more', async () => {
    const { reads, resolve } = countingResolver()
    const rows = 25
    await resolveRowNestedLists(teamsWithRows(rows), resolve, app, ungated)
    // Exactly one read per outer row: the deeper list each read hands back is
    // left to that read's own resolution, so the outer pass never re-walks it.
    expect(reads).toHaveLength(rows)
    expect(
      reads.map((node) => componentFields(componentField(node, 'dataSource') ?? {})['filter'])
    ).toEqual(
      Array.from({ length: rows }, (_, index) => [
        { field: 'team', operator: 'eq', value: `t-${index}` },
      ])
    )
  })

  test('every copy of one nested list is handed the same batch, so its rows are read once', async () => {
    const batches = new Set<unknown>()
    const resolve = async (node: Component, batch?: unknown): Promise<DataSourceSectionResult> => {
      batches.add(batch)
      return node
    }
    await resolveRowNestedLists(teamsWithRows(4), resolve, app, ungated)
    expect(batches.size).toBe(1)
    expect([...batches][0]).toBeFunction()
  })

  test('an avatar group in each row is read for that row, every copy handed the same batch', async () => {
    const batches = new Set<unknown>()
    const reads: Component[] = []
    const resolve = async (node: Component, batch?: unknown): Promise<DataSourceSectionResult> => {
      batches.add(batch)
      reads.push(node)
      return rewriteComponent(node, { items: [{ label: 'Ada Lovelace' }] })
    }
    const host = {
      type: 'container',
      dataSource: { table: 'teams' },
      children: ['t-1', 't-2'].map((team) => ({ type: 'div', children: [facesOf(team)] })),
    } as unknown as Component
    const drawn = (await resolveRowNestedLists(host, resolve, app, ungated)) as Component
    expect(reads).toHaveLength(2)
    expect(batches.size).toBe(1)
    expect([...batches][0]).toBeFunction()
    const firstRow = drawn.children![0] as Component
    expect(componentField(firstRow.children![0] as Component, 'items')).toEqual([
      { label: 'Ada Lovelace' },
    ])
  })

  test('a host with no nested list reads nothing and comes back by reference', async () => {
    const { reads, resolve } = countingResolver()
    const host = {
      type: 'container',
      children: [{ type: 'div', children: [{ type: 'text', content: 'plain' }] }],
    } as unknown as Component
    expect(await resolveRowNestedLists(host, resolve, app, ungated)).toBe(host)
    expect(reads).toHaveLength(0)
  })

  test('another binding under a row is not read here: its own island or walk owns it', async () => {
    const { reads, resolve } = countingResolver()
    const host = {
      type: 'container',
      children: [{ type: 'div', children: [{ type: 'table', dataSource: { table: 'members' } }] }],
    } as unknown as Component
    expect(await resolveRowNestedLists(host, resolve, app, ungated)).toBe(host)
    expect(reads).toHaveLength(0)
  })

  test("every entry of the drawn rows, and of the host's slots, is handed to the read gate", async () => {
    const { resolve } = countingResolver()
    const grid = { type: 'table', dataSource: { table: 'members' } }
    const host = {
      type: 'card',
      children: [{ type: 'div', children: [grid] }],
      footer: [grid],
    } as unknown as Component
    const seen: unknown[] = []
    const dropGrids = (entries: readonly unknown[]): readonly unknown[] => {
      seen.push(...entries)
      return entries.filter((entry) => entry !== grid)
    }
    const gated = (await resolveRowNestedLists(host, resolve, app, dropGrids)) as unknown as {
      readonly footer: readonly unknown[]
    }
    expect(seen).toContain(grid)
    expect(gated.footer).toEqual([])
  })

  test("a nested list in a slot of a row or in a row's breakpoint is read as among children", async () => {
    const { reads, resolve } = countingResolver()
    const host = {
      type: 'container',
      dataSource: { table: 'teams' },
      children: [
        {
          type: 'card',
          children: [{ type: 'text', content: 'k' }],
          footer: [membersOf('in-footer')],
        },
        {
          type: 'div',
          children: [{ type: 'text', content: 'r' }],
          responsive: { md: { children: [membersOf('in-breakpoint')] } },
        },
      ],
    } as unknown as Component
    await resolveRowNestedLists(host, resolve, app, ungated)
    expect(
      reads.map((node) => componentFields(componentField(node, 'dataSource') ?? {})['filter'])
    ).toEqual([
      [{ field: 'team', operator: 'eq', value: 'in-footer' }],
      [{ field: 'team', operator: 'eq', value: 'in-breakpoint' }],
    ])
  })

  test('a page-level answer from one nested list wins over the whole host', async () => {
    const resolve = async (): Promise<DataSourceSectionResult> => UNAUTHORIZED
    expect(await resolveRowNestedLists(teamsWithRows(3), resolve, app, ungated)).toBe(UNAUTHORIZED)
  })
})

/** An edit form in a row, bound to that row by a filter on its id. */
const rowForm = (id: string): Component =>
  ({
    type: 'form',
    dataSource: {
      table: 'members',
      mode: 'single',
      filter: [{ field: 'id', operator: 'eq', value: id }],
    },
  }) as unknown as Component

/** An outer list already expanded, one row wrapper per member, each holding its form. */
const rowsWithForms = (ids: readonly string[]): Component =>
  ({
    type: 'list',
    dataSource: { table: 'members' },
    children: ids.map((id) => ({
      type: 'div',
      children: [{ type: 'text', content: id }, rowForm(id)],
    })),
  }) as unknown as Component

describe('readsRowRecord', () => {
  test('a single-record binding with a filter reads its row; without one it names no row', () => {
    expect(readsRowRecord(rowForm('1'))).toBe(true)
    const unfiltered = { type: 'form', dataSource: { table: 'members', mode: 'single' } }
    expect(readsRowRecord(unfiltered as unknown as Component)).toBe(false)
    expect(readsRowRecord(membersOf('t-1'))).toBe(false)
  })
})

/** A resolver finding every row's record but the second one's. */
const missingSecond = async (node: Component): Promise<DataSourceSectionResult> =>
  JSON.stringify(node).includes('"2"') ? SINGLE_RECORD_NOT_FOUND : node

describe('resolveRowNestedLists, a record form in each row', () => {
  test("each row's form is read, every copy handed the same batch", async () => {
    const read: unknown[] = []
    const batches = new Set<unknown>()
    const resolve = async (node: Component, batch?: unknown): Promise<DataSourceSectionResult> => {
      read.push(componentFields(componentField(node, 'dataSource') ?? {})['filter'])
      batches.add(batch)
      return node
    }
    await resolveRowNestedLists(rowsWithForms(['1', '2', '3']), resolve, app, ungated)
    expect(read).toHaveLength(3)
    expect(batches.size).toBe(1)
    expect([...batches][0]).toBeFunction()
  })

  test('a row whose record is not found draws without its form, and the page is no 404', async () => {
    const drawn = (await resolveRowNestedLists(
      rowsWithForms(['1', '2']),
      missingSecond,
      app,
      ungated
    )) as unknown as { readonly children: readonly { readonly children: readonly unknown[] }[] }
    expect(drawn.children.map((row) => row.children.length)).toEqual([2, 1])
  })
})
