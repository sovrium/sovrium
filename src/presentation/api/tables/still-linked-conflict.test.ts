/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { stillLinkedMessage, stillLinkingTable } from './still-linked-conflict'
import type { App } from '@/domain/models/app'

const relationship = (name: string, relatedTable: string, onDelete?: string) => ({
  id: 2,
  name,
  type: 'relationship',
  relatedTable,
  relationType: 'many-to-one',
  ...(onDelete === undefined ? {} : { onDelete }),
})

const archive = (holdOnDelete?: string) =>
  ({
    name: 'archive',
    tables: [
      { id: 1, name: 'documents', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
      {
        id: 2,
        name: 'legal_holds',
        fields: [relationship('document', 'documents', holdOnDelete)],
      },
    ],
  }) as unknown as App

/** A SQLite foreign-key failure raised by a DELETE, as drizzle wraps it. */
const sqliteDeleteRefusal = {
  name: 'DrizzleQueryError',
  query: 'delete from "documents" where "id" = ?',
  params: [],
  cause: { name: 'SQLiteError', code: 'SQLITE_CONSTRAINT_FOREIGNKEY', errno: 787 },
}

describe('stillLinkingTable', () => {
  test('names the one table whose key refuses the delete when the driver names none', () => {
    expect(stillLinkingTable(archive(), 'documents', sqliteDeleteRefusal)?.name).toBe('legal_holds')
  })

  test('leaves out a key that cascades', () => {
    expect(stillLinkingTable(archive('cascade'), 'documents', sqliteDeleteRefusal)).toBeUndefined()
  })

  test("takes PostgreSQL's own word for the table", () => {
    const pgRefusal = {
      name: 'PostgresError',
      errno: '23503',
      detail: 'Key (id)=(100) is still referenced from table "legal_holds".',
    }
    expect(stillLinkingTable(archive('cascade'), 'documents', pgRefusal)?.name).toBe('legal_holds')
  })
})

describe('stillLinkedMessage', () => {
  const input = { app: archive(), deletedTable: 'documents', error: sqliteDeleteRefusal }

  test('names the linking table to a caller who reads it', async () => {
    const message = Effect.runSync(stillLinkedMessage(input, () => Effect.succeed(true)))
    expect(message).toContain('"legal_holds"')
  })

  test('says the same without the name to a caller who may not read it', async () => {
    const message = Effect.runSync(stillLinkedMessage(input, () => Effect.succeed(false)))
    expect(message).not.toContain('legal_holds')
    expect(message).toContain('still linked from other records')
  })
})
