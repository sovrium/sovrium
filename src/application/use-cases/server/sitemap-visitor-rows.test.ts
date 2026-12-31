/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pageReadFilterOf } from '@/domain/models/app/tables/linked-records-filter-service'
import { withVisitorsLinks } from './sitemap-visitor-rows'
import type { FetchSitemapRecords } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

/** Articles labelled by records of a table `labels` ruled by `when`. */
const journal = (when?: unknown): App =>
  ({
    name: 'journal',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'articles',
        permissions: { read: 'all' },
        fields: [
          {
            id: 1,
            name: 'labels',
            type: 'relationship',
            relatedTable: 'labels',
            relationType: 'many-to-many',
          },
          {
            ...{ id: 2, name: 'filed', type: 'relationship', relatedTable: 'labels' },
            ...{ relationType: 'one-to-many', reciprocalField: 'article' },
          },
        ],
      },
      {
        id: 2,
        name: 'labels',
        permissions: { read: 'all' },
        fields: [{ id: 1, name: 'status', type: 'single-line-text' }],
        ...(when === undefined ? {} : { rowLevelPermissions: { read: { when } } }),
      },
    ],
  }) as unknown as App

const notLinkedTo = (app: App, ids: readonly number[]) =>
  pageReadFilterOf([{ field: 'labels', operator: 'neq', value: ids } as unknown as DataFilter], {
    app,
    tableName: 'articles',
  })

const readNone = () => Promise.reject(new Error('no linked record is read'))

/** Which records of `labels` count for a visitor when a page keeps the articles with none filed. */
const countedIn = async (when?: unknown) => {
  const app = journal(when)
  const condition = { field: 'filed', operator: 'isEmpty' } as DataFilter
  const asked = pageReadFilterOf([condition], { app, tableName: 'articles' })
  const [leaf] = await withVisitorsLinks({ app, fetchRecords: readNone }, asked)
  return (leaf?.value as unknown as { readonly counted: unknown }).counted
}

/** The ids the filter compares once read for a visitor, and the reads that took. */
const comparedFor = async (app: App, ids: readonly number[], readable: readonly number[]) => {
  const reads: Parameters<FetchSitemapRecords>[] = []
  const fetchRecords: FetchSitemapRecords = async (...read) => {
    reads.push(read)
    return readable.map((id) => ({ id }))
  }
  const [leaf] = await withVisitorsLinks({ app, fetchRecords }, notLinkedTo(app, ids))
  return { ids: (leaf?.value as unknown as { readonly ids: unknown }).ids, reads }
}

describe('withVisitorsLinks', () => {
  test('compares every id of a table that hides no record, and reads nothing', async () => {
    const { ids, reads } = await comparedFor(journal(), [1, 2], [])
    expect(ids).toEqual(['1', '2'])
    expect(reads).toEqual([])
  })

  test('counts a link to a record the visitor may not read as none', async () => {
    const app = journal({ field: 'status', operator: 'eq', value: 'open' })
    const { ids, reads } = await comparedFor(app, [1, 2], [2])
    expect(ids).toEqual(['2'])
    expect(reads[0]?.[0]).toBe('labels')
    expect(reads[0]?.[1]).toMatchObject({
      filter: [{ field: 'id', operator: 'in', value: ['1', '2'] }],
      rowRule: { field: 'status', operator: 'equals', value: 'open' },
    })
  })

  test('counts every link as none under a rule naming the signed-in person', async () => {
    const app = journal({ field: 'status', operator: 'eq', value: '$currentUser.id' })
    const { ids, reads } = await comparedFor(app, [1], [1])
    expect(ids).toEqual([])
    expect(reads).toEqual([])
  })

  test('counts only the linked records a visitor may read, and reads none for it', async () => {
    expect(await countedIn()).toBe('every-row')
    expect(await countedIn({ field: 'status', operator: 'eq', value: 'open' })).toEqual({
      rule: { and: [{ field: 'status', operator: 'equals', value: 'open' }] },
    })
    expect(await countedIn({ field: 'status', operator: 'eq', value: '$currentUser.id' })).toBe(
      'no-row'
    )
  })
})
