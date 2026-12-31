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
import { revalidateInlinePrefillParent } from './inline-prefill-revalidation'
import type { App } from '@/domain/models/app'

/**
 * A directory page addressed by a person's email, embedding a locked inline
 * form. `emailRead` decides who reads the email column; the table itself is
 * open to everyone, so a signed-out submitter reads its other columns.
 */
const directoryApp = (emailRead: 'all' | readonly string[]): App =>
  ({
    name: 'directory',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'people',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'email', type: 'email' },
        ],
        permissions: {
          read: 'all',
          fields: [
            { field: 'name', read: 'all' },
            { field: 'email', read: emailRead },
          ],
        },
      },
    ],
    pages: [
      {
        name: 'person',
        path: '/people/:email',
        dataSource: { table: 'people', mode: 'single', param: 'email' },
        components: [
          {
            type: 'form',
            formRef: 'note',
            inlinePrefill: { prefill: { person: '$parent.id' }, lockPrefill: true },
          },
        ],
      },
    ],
  }) as unknown as App

/** Run the revalidation against a record store that holds nothing, recording each read. */
const revalidate = async (app: App) => {
  const reads: (readonly unknown[])[] = []
  const store = {
    fetchSingleRecord: (...args: readonly unknown[]) => {
      reads.push(args)
      return Effect.void
    },
  }
  const result = await Effect.runPromise(
    revalidateInlinePrefillParent({
      app,
      formName: 'note',
      referer: '/people/ada@staff.example',
    }).pipe(
      Effect.provideService(DataSourceRepository, store as never),
      Effect.provideService(AuthRepository, {} as never),
      Effect.provideService(TableRepository, {} as never),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { result, reads }
}

describe('revalidateInlinePrefillParent — the column a route segment is compared with', () => {
  test('a column the submitter may not read names no parent, and nothing is read', async () => {
    const { result, reads } = await revalidate(directoryApp(['admin']))
    expect(result.kind).toBe('parent-missing')
    expect(reads).toEqual([])
  })

  test('a column the submitter may read is looked up by its value', async () => {
    const { result, reads } = await revalidate(directoryApp('all'))
    expect(result.kind).toBe('parent-missing')
    expect(reads.map((args) => args.slice(0, 3))).toEqual([
      ['people', 'email', 'ada@staff.example'],
    ])
  })
})
