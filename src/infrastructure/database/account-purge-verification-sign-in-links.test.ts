/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { deleteVerificationRows, isSignInLinkTo } from './account-purge-verification'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

describe('isSignInLinkTo', () => {
  test('matches the address the link was sent to, whatever its case', () => {
    expect(isSignInLinkTo('{"email":"Mia@Desk.example","name":""}', 'mia@desk.example')).toBe(true)
  })

  test('matches whatever the key order', () => {
    expect(isSignInLinkTo('{"attempt":0,"email":"mia@desk.example"}', 'mia@desk.example')).toBe(
      true
    )
  })

  test("leaves a colleague's link", () => {
    expect(isSignInLinkTo('{"email":"noah@desk.example"}', 'mia@desk.example')).toBe(false)
  })

  test('leaves a value that is not a link envelope', () => {
    expect(isSignInLinkTo('mia@desk.example', 'mia@desk.example')).toBe(false)
    expect(isSignInLinkTo('{"email":42}', 'mia@desk.example')).toBe(false)
  })

  test('folds letter case only: a plus-address or another spelling is another address', () => {
    expect(isSignInLinkTo('{"email":"mia+news@desk.example"}', 'mia@desk.example')).toBe(false)
  })
})

let originalDatabaseUrl: string | undefined

beforeEach(() => {
  originalDatabaseUrl = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
})

afterEach(() => {
  if (originalDatabaseUrl !== undefined) process.env.DATABASE_URL = originalDatabaseUrl
})

/** The value the sign-in link plugin stores for a link sent to `email`. */
const linkValue = (email: string): string => JSON.stringify({ type: 'magic-link', email, name: '' })

/** A migrated in-memory SQLite holding `count` pending sign-in links, ids in insertion order. */
const withSignInLinks = (count: number, emailOf: (index: number) => string) => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  const insert = client.prepare(
    `INSERT INTO auth_verification (id, identifier, value, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, 0, 0, 0)`
  )
  client.transaction(() => {
    for (let index = 0; index < count; index++) {
      const id = `link-${String(index).padStart(5, '0')}`
      insert.run(id, `magic-link:digest-${index}`, linkValue(emailOf(index)))
    }
  })()
  return { client, insert, tx: orm as unknown as PortableTx }
}

/** The most values any one statement on `client` binds, from now on. */
const watchBoundValues = (client: SqliteDatabase) => {
  const counts: number[] = []
  const query = client.query.bind(client)
  client.query = ((statement: string, ...rest: unknown[]) => {
    counts.push(statement.split('?').length - 1)
    return (query as (...args: unknown[]) => unknown)(statement, ...rest)
  }) as typeof client.query
  return () => Math.max(0, ...counts)
}

const idsLeft = (client: SqliteDatabase): readonly string[] =>
  (client.query('SELECT id FROM auth_verification ORDER BY id').all() as { id: string }[]).map(
    (row) => row.id
  )

describe('deleteVerificationRows on pending sign-in links', () => {
  test('deletes her links on every page, in any letter case, and keeps every other row', async () => {
    // Hers on the first, second and third page of 500, the rest a colleague's.
    const hers = new Map([
      [3, 'Mia@Desk.example'],
      [750, 'mia@desk.example'],
      [1200, 'MIA@DESK.EXAMPLE'],
    ])
    const { client, insert, tx } = withSignInLinks(
      1201,
      (index) => hers.get(index) ?? `colleague-${index}@desk.example`
    )
    insert.run('link-zz-not-json', 'magic-link:digest-bad', 'not json')
    // Another kind of row whose value names her: not this step's to read.
    insert.run('other-kind', 'oauth-state:abc', linkValue('mia@desk.example'))
    const mostBound = watchBoundValues(client)

    await deleteVerificationRows(
      { tx, dialect: dialectOf('sqlite') },
      'user-mia',
      'Mia@Desk.example'
    )

    const left = idsLeft(client)
    expect(left).toHaveLength(1201 - 3 + 2)
    expect(left).not.toContain('link-00003')
    expect(left).not.toContain('link-00750')
    expect(left).not.toContain('link-01200')
    expect(left).toContain('link-00004')
    expect(left).toContain('link-zz-not-json')
    expect(left).toContain('other-kind')
    expect(mostBound()).toBeLessThanOrEqual(510)
  })

  test('without her address, no sign-in link is read or deleted', async () => {
    const { client, tx } = withSignInLinks(3, () => 'mia@desk.example')

    await deleteVerificationRows({ tx, dialect: dialectOf('sqlite') }, 'user-mia', undefined)

    expect(idsLeft(client)).toHaveLength(3)
  })
})
