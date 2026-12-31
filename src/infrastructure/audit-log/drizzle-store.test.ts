/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { buildAuditWhere } from './drizzle-store'
import { rowFromEntry, rowToEntry } from './entry-rows'

/**
 * The read side re-nests a stored row into an entry. Its details reach the
 * caller as an object on both engines: PostgreSQL decodes the column itself,
 * SQLite hands back the serialized text.
 */

const row = (metadata: unknown) =>
  ({
    id: 'entry-1',
    createdAt: new Date('2026-10-10T09:00:00.000Z'),
    action: 'user.role.changed',
    actorId: 'admin-1',
    actorType: 'user',
    actorRole: 'admin',
    actorEmail: 'admin@example.com',
    resourceType: 'user',
    resourceId: 'user-2',
    resourceName: null,
    severity: 'info',
    result: 'success',
    transport: 'api',
    metadata,
  }) as unknown as Parameters<typeof rowToEntry>[0]

describe('rowToEntry', () => {
  test('parses the details SQLite stores as text', () => {
    const entry = rowToEntry(row('{"previousRole":"member","role":"viewer"}'))
    expect(entry.metadata).toEqual({ previousRole: 'member', role: 'viewer' })
  })

  test('passes the details PostgreSQL already decoded unchanged', () => {
    const entry = rowToEntry(row({ previousRole: 'member', role: 'viewer' }))
    expect(entry.metadata).toEqual({ previousRole: 'member', role: 'viewer' })
  })

  test('leaves out details that do not read as an object', () => {
    expect('metadata' in rowToEntry(row('{not-json'))).toBe(false)
    expect('metadata' in rowToEntry(row('["a"]'))).toBe(false)
    expect('metadata' in rowToEntry(row('42'))).toBe(false)
    expect('metadata' in rowToEntry(row([1, 2]))).toBe(false)
  })

  test('leaves out the details when the column is empty', () => {
    expect('metadata' in rowToEntry(row(null))).toBe(false)
  })

  test('keeps the rest of the entry as stored', () => {
    const entry = rowToEntry(row(null))
    expect(entry.timestamp).toBe('2026-10-10T09:00:00.000Z')
    expect(entry.actor).toEqual({
      id: 'admin-1',
      type: 'user',
      role: 'admin',
      email: 'admin@example.com',
    })
    expect(entry.resource).toEqual({ type: 'user', id: 'user-2' })
  })
})

describe('an automation acting under its name', () => {
  const entry = {
    ...rowToEntry(row({ reason: 'overdue' })),
    actor: { id: 'close-customer', type: 'automation', role: 'system' },
  } as const

  test('is stored beside the details, since the actor column names an account', () => {
    const bound: unknown[] = []
    const dialect = { sql: { bindJsonb: (value: unknown) => bound.push(value) } }
    const stored = rowFromEntry(dialect as never, entry)
    expect(stored.actorId).toBeNull()
    expect(bound).toEqual([{ reason: 'overdue', actorId: 'close-customer' }])
  })

  test('is read back as the actor, and leaves the details', () => {
    const stored = { ...row({ reason: 'overdue', actorId: 'close-customer' }), actorId: null }
    const read = rowToEntry({ ...stored, actorType: 'automation', actorRole: 'system' })
    expect(read.actor.id).toBe('close-customer')
    expect(read.metadata).toEqual({ reason: 'overdue' })
  })
})

describe('buildAuditWhere, reads left out', () => {
  const where = buildAuditWhere({ withoutReads: true })!

  test('on PostgreSQL leaves out both read endings, each bound', () => {
    const query = new PgDialect().sqlToQuery(where)
    expect(query.sql).toBe(
      '(("system_audit_log"."action" not like $1) and ("system_audit_log"."action" not like $2))'
    )
    expect(query.params).toEqual(['%.queried', '%.read'])
  })

  test('on SQLite keeps what changed and drops what was only looked at', () => {
    const query = new SQLiteDialect().sqlToQuery(where)
    const db = new Database(':memory:')
    db.run('CREATE TABLE system_audit_log (action TEXT NOT NULL)')
    for (const action of [
      'table.record.updated',
      'config.version.queried',
      'table.record.read',
      'user.role.changed',
    ])
      db.run('INSERT INTO system_audit_log (action) VALUES (?)', [action])
    const kept = db
      .query<{ action: string }, string[]>(`SELECT action FROM system_audit_log WHERE ${query.sql}`)
      .all(...(query.params as string[]))
      .map((row) => row.action)
    expect(kept).toEqual(['table.record.updated', 'user.role.changed'])
  })

  test('adds no predicate when the reads are kept', () => {
    expect(buildAuditWhere({ withoutReads: false })).toBeUndefined()
    expect(buildAuditWhere({})).toBeUndefined()
  })
})
