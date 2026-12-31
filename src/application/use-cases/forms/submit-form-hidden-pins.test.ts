/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { linkedIdsByRelatedTable } from '@/domain/models/app/tables/linked-records-filter-service'
import { holdsOnlyRenderedValues, type HiddenPin } from './submit-form-hidden-pins'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/** Articles anyone reads, labelled by records only the open ones of which she may read. */
const app = {
  name: 'journal',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' },
        {
          id: 2,
          name: 'labels',
          type: 'relationship',
          relatedTable: 'labels',
          relationType: 'many-to-many',
        },
      ],
    },
    {
      id: 2,
      name: 'labels',
      permissions: { read: 'all' },
      fields: [{ id: 1, name: 'status', type: 'single-line-text' }],
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq', value: 'open' } },
      },
    },
  ],
} as unknown as App

const page = {
  name: 'article',
  path: '/articles/:slug',
  access: 'all',
  collection: {
    table: 'articles',
    slugField: 'slug',
    filter: [{ field: 'labels', operator: 'eq', value: [1, 2] }],
  },
} as unknown as Page

const pin: HiddenPin = {
  column: 'article',
  formSources: [],
  embeddings: [{ page, source: { kind: 'record', column: 'slug' } }],
}

/** The label ids the page's record is looked up by, for a visitor who is not signed in. */
const labelsComparedFor = async (labels: readonly Readonly<Record<string, unknown>>[]) => {
  const compared: (readonly string[])[] = []
  const tables = {
    listRecords: (read: { readonly tableName: string; readonly filter?: unknown }) => {
      if (read.tableName === 'labels') return Effect.succeed(labels)
      compared.push([...(linkedIdsByRelatedTable(read.filter).get('labels') ?? [])])
      return Effect.succeed([])
    },
  }
  await Effect.runPromise(
    holdsOnlyRenderedValues({
      app,
      pin,
      keys: ['first'],
      submitter: { visitor: undefined, userId: undefined, session: undefined },
    }).pipe(
      Effect.provideService(TableRepository, tables as never),
      Effect.provideService(DataSourceRepository, {
        fetchUserAssignments: () => Effect.succeed([]),
      } as never),
      Effect.provideService(AuthRepository, {
        findUserEmailById: () => Effect.undefined,
      } as never),
      withinReach(NEUTRAL_REACH)
    )
  )
  return compared
}

describe('a form filled from the record of a page filtered by its links', () => {
  test('compares the links as the page shows them to her', async () => {
    const labels = [
      { id: 1, status: 'open' },
      { id: 2, status: 'closed' },
    ]
    expect(await labelsComparedFor(labels)).toEqual([['1']])
  })
})
