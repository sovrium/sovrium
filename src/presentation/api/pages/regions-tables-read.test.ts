/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tablesReaderReads } from './regions-tables-read'
import type { ReadReaderRows } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' })

const app = {
  name: 'workshop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { id: 1, name: 'projects', fields: [text(1, 'name')], permissions: { read: 'authenticated' } },
    { id: 2, name: 'vault', fields: [text(1, 'secret')], permissions: { read: ['admin'] } },
    { id: 3, name: 'news', fields: [text(1, 'headline')], permissions: { read: 'all' } },
    { id: 4, name: 'Ledger', fields: [text(1, 'entry')], permissions: { read: 'authenticated' } },
  ],
} as unknown as App

const member: SessionInfo = { userId: 'user-ines', role: 'member' }
const admin: SessionInfo = { userId: 'user-ada', role: 'admin' }

/** A records list admitting every row of every table but `none`, and the tables it was asked for. */
const listing = (none: readonly string[] = []) => {
  const asked: string[] = []
  const readReaderRows: ReadReaderRows = async (_app, tableName) => {
    asked.push(tableName)
    return {
      admission: none.includes(tableName) ? { kind: 'no-row' } : { kind: 'every-row' },
      grants: new Map(),
    }
  }
  return { asked, readReaderRows }
}

describe('the tables a regions request names that its reader may read', () => {
  test('a table she may read is kept, by its declared name', async () => {
    const { readReaderRows } = listing()
    expect(
      await tablesReaderReads(app, ['projects', 'ledger'], { session: member, readReaderRows })
    ).toEqual(['projects', 'Ledger'])
  })

  test('a table she may not read and a name the app does not declare are dropped alike', async () => {
    const { asked, readReaderRows } = listing()
    const reader = { session: member, readReaderRows }
    expect(await tablesReaderReads(app, ['vault'], reader)).toEqual([])
    expect(await tablesReaderReads(app, ['no-such-table'], reader)).toEqual([])
    expect(await tablesReaderReads(app, ['vault', 'no-such-table', 'projects'], reader)).toEqual([
      'projects',
    ])
    // Neither costs a read: only a table her read gate opens is asked for its rows.
    expect(asked).toEqual(['projects'])
  })

  test('the same name is kept for the reader the table opens to', async () => {
    const { readReaderRows } = listing()
    expect(await tablesReaderReads(app, ['vault'], { session: admin, readReaderRows })).toEqual([
      'vault',
    ])
  })

  test('a visitor keeps only the tables open to everyone', async () => {
    const { asked, readReaderRows } = listing()
    expect(await tablesReaderReads(app, ['news', 'projects', 'vault'], { readReaderRows })).toEqual(
      ['news']
    )
    expect(asked).toEqual(['news'])
  })

  test('a table whose records list admits her no row is one she may not read', async () => {
    const { readReaderRows } = listing(['projects'])
    expect(
      await tablesReaderReads(app, ['projects', 'Ledger'], { session: member, readReaderRows })
    ).toEqual(['Ledger'])
  })

  test('no table asked, or no way to ask her rows, keeps none and reads nothing', async () => {
    const { asked, readReaderRows } = listing()
    expect(await tablesReaderReads(app, [], { session: admin, readReaderRows })).toEqual([])
    expect(await tablesReaderReads(app, ['projects'], { session: admin })).toEqual([])
    expect(asked).toEqual([])
  })
})
