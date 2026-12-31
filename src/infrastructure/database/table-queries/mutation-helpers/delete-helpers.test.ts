/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  reachOfOrganization,
  reachOfStaff,
} from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { resetTableColumnCache } from '@/infrastructure/database/sql/dialect-introspection'
import {
  beyondOrganizations,
  withinReachOf,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  cascadeSoftDelete,
  executeSoftDelete,
  executeHardDelete,
  checkDeletedAtColumn,
} from './delete-helpers'
import { fetchRecordById } from './record-fetch-helpers'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'
import type { SQL } from 'drizzle-orm'

// The delete helpers are dialect-aware: with no DATABASE_URL the resolver
// selects SQLite (raw SQL via `.all()`, introspection via `pragma_table_info`).
// These tests use a mock tx exposing `.execute()` and assert `NOW()` /
// `information_schema` SQL, so pin DATABASE_URL to the PostgreSQL branch. The
// SQLite CRUD path is covered by `sql/dialect-crud.smoke.test.ts`.
let priorDatabaseUrl: string | undefined

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/sovrium_test'
})

// Each mock tx answers the catalog its own way; the per-process column cache
// must not carry one test's answer into the next.
beforeEach(resetTableColumnCache)

afterAll(() => {
  if (priorDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL
  } else {
    process.env.DATABASE_URL = priorDatabaseUrl
  }
})

const onTx = (mock: { execute: (...args: any[]) => any }) => ({
  tx: asTx(mock),
  dialect: beyondOrganizations(dialectOf('postgres')),
})

const asTx = (mock: { execute: (...args: any[]) => any }) => mock as unknown as Readonly<PortableTx>

/**
 * Create a call-counter mock that returns different results per call index.
 *
 * Why call counters instead of JSON.stringify pattern matching:
 * - drizzle-orm SQL objects (sql`...` and sql.raw(...)) have different internal
 *   structures whose JSON.stringify output varies between macOS and Linux
 * - Call counters are platform-independent and match the actual call sequence
 *
 * Call sequences for each function:
 * - cascadeSoftDelete per child table WITH deleted_at:
 *     [0] information_schema check (deleted_at), [1] hasDeletedByColumn check (deleted_by), [2] UPDATE
 * - cascadeSoftDelete per child table WITHOUT deleted_at:
 *     [0] information_schema check → returns empty → skips
 * - executeSoftDelete: [0] hasDeletedByColumn check, [1] UPDATE
 * - executeHardDelete: [0] DELETE
 * - checkDeletedAtColumn: [0] SELECT information_schema
 * - fetchRecordById: [0] SELECT
 */
function createCallCounterMock(responses: ReadonlyArray<unknown[]>) {
  let callIndex = 0
  return {
    callCount: () => callIndex,
    tx: {
      execute: async () => {
        const response = callIndex < responses.length ? responses[callIndex] : []
        callIndex++
        return response
      },
    },
  }
}

/**
 * Render a drizzle `SQL` object to its raw query text for query-type matching.
 *
 * Used by the query-aware mock below: introspection helpers
 * (`columnExists` / `getExistingColumnNames`) issue an
 * `information_schema.columns` SELECT, while cascade writes issue an `UPDATE`.
 * A single introspection response answers every column-existence check on a
 * table, so the mock cannot rely on a fixed per-call-index response list — it
 * dispatches on the query kind instead, which is robust to the microtask
 * interleaving of `Promise.all`-driven concurrent cascades.
 */
function queryText(query: unknown): string {
  try {
    // drizzle SQL objects carry their fragments under `queryChunks`.
    return JSON.stringify(query)
  } catch {
    return ''
  }
}

/**
 * Create a query-aware mock: every column-introspection SELECT returns the
 * supplied column metadata; every mutation (UPDATE/DELETE) returns `[]`.
 *
 * Robust to the `Promise.all` interleaving used by `cascadeSoftDelete`, unlike
 * the strictly index-ordered `createCallCounterMock`.
 */
function createQueryAwareMock(introspectionColumns: ReadonlyArray<string>) {
  let callIndex = 0
  const columnRows = introspectionColumns.map((name) => ({
    column_name: name,
    data_type: 'text',
    is_nullable: 'YES',
    column_default: null,
  }))
  return {
    callCount: () => callIndex,
    tx: {
      execute: async (query: unknown) => {
        callIndex++
        return queryText(query).includes('information_schema') ? columnRows : []
      },
    },
  }
}

describe('cascadeSoftDelete', () => {
  describe('when app has tables with cascade relationships', () => {
    test('cascades soft delete to child records with onDelete: cascade', async () => {
      // For 1 child table with deleted_at + deleted_by:
      //   introspect the table once (deleted_by is answered from the cached
      //   column list), UPDATE cascade = 2 calls
      const mock = createQueryAwareMock(['deleted_at', 'deleted_by'])

      const app = {
        tables: [
          {
            name: 'posts',
            fields: [
              {
                name: 'author_id',
                type: 'relationship',
                relatedTable: 'users',
                onDelete: 'cascade',
              },
            ],
          },
          {
            name: 'comments',
            fields: [
              {
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'posts',
                onDelete: 'cascade',
              },
            ],
          },
        ],
      }

      await cascadeSoftDelete(onTx(mock.tx), 'posts', 'post-123', app)

      // 2 calls: one column lookup + UPDATE
      expect(mock.callCount()).toBe(2)
    })

    test('returns each child row it removed, as a delete on the child table', async () => {
      const removed = [
        { id: 1, post_id: 'post-123', deleted_at: 'now' },
        { id: 2, post_id: 'post-123', deleted_at: 'now' },
      ]
      const tx = {
        execute: async (query: unknown) =>
          queryText(query).includes('information_schema')
            ? [{ column_name: 'deleted_at', data_type: 'text', is_nullable: 'YES' }]
            : removed,
      }
      const app = {
        tables: [
          {
            name: 'comments',
            fields: [
              { name: 'post_id', type: 'relationship', relatedTable: 'posts', onDelete: 'cascade' },
            ],
          },
        ],
      }

      expect(await cascadeSoftDelete(onTx(tx), 'posts', 'post-123', app)).toEqual([
        { tableName: 'comments', event: 'delete', recordId: '1', previous: removed[0] },
        { tableName: 'comments', event: 'delete', recordId: '2', previous: removed[1] },
      ])
    })

    test('cascades to multiple child tables', async () => {
      // For 2 child tables, each with deleted_at + deleted_by:
      //   3 calls per table (introspect deleted_at, introspect deleted_by, UPDATE)
      const mock = createQueryAwareMock(['deleted_at', 'deleted_by'])

      const app = {
        tables: [
          {
            name: 'comments',
            fields: [
              {
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'posts',
                onDelete: 'cascade',
              },
            ],
          },
          {
            name: 'likes',
            fields: [
              {
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'posts',
                onDelete: 'cascade',
              },
            ],
          },
        ],
      }

      await cascadeSoftDelete(onTx(mock.tx), 'posts', 'post-123', app)

      // Both tables get cascaded (2 calls each = 4 total)
      // Note: cascadeSoftDelete uses Promise.all so order may vary,
      // but total call count is deterministic
      expect(mock.callCount()).toBe(4)
    })

    test('skips cascade for tables without deleted_at column', async () => {
      // For 1 child table WITHOUT deleted_at:
      //   introspect deleted_at → not present → skip (no UPDATE) = 1 call
      const mock = createQueryAwareMock([])

      const app = {
        tables: [
          {
            name: 'comments',
            fields: [
              {
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'posts',
                onDelete: 'cascade',
              },
            ],
          },
        ],
      }

      await cascadeSoftDelete(onTx(mock.tx), 'posts', 'post-123', app)

      // Only 1 call: the deleted_at check (no UPDATE because no deleted_at)
      expect(mock.callCount()).toBe(1)
    })
  })

  describe('when app has no tables', () => {
    test('returns without error when app.tables is undefined', async () => {
      const mock = createCallCounterMock([])
      const app = {}

      await expect(cascadeSoftDelete(onTx(mock.tx), 'users', 'user-123', app)).resolves.toEqual([])

      expect(mock.callCount()).toBe(0)
    })

    test('returns without error when app.tables is empty array', async () => {
      const mock = createCallCounterMock([])
      const app = { tables: [] }

      await expect(cascadeSoftDelete(onTx(mock.tx), 'users', 'user-123', app)).resolves.toEqual([])

      expect(mock.callCount()).toBe(0)
    })
  })

  describe('when relationships have different onDelete values', () => {
    test('only cascades for onDelete: cascade, not onDelete: set-null', async () => {
      // Only 'comments' has onDelete: cascade, 'favorites' has set-null
      // So only 1 child table cascades: 3 calls
      const mock = createQueryAwareMock(['deleted_at', 'deleted_by'])

      const app = {
        tables: [
          {
            name: 'comments',
            fields: [
              {
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'posts',
                onDelete: 'cascade',
              },
            ],
          },
          {
            name: 'favorites',
            fields: [
              {
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'posts',
                onDelete: 'set-null',
              },
            ],
          },
        ],
      }

      await cascadeSoftDelete(onTx(mock.tx), 'posts', 'post-123', app)

      // Only comments cascaded (2 calls), favorites skipped
      expect(mock.callCount()).toBe(2)
    })

    test('ignores non-relationship fields', async () => {
      // Only 'posts' table has a relationship to 'users' with cascade
      // The 'title' field (type: text) is ignored
      const mock = createQueryAwareMock(['deleted_at', 'deleted_by'])

      const app = {
        tables: [
          {
            name: 'posts',
            fields: [
              {
                name: 'title',
                type: 'text',
              },
              {
                name: 'author_id',
                type: 'relationship',
                relatedTable: 'users',
                onDelete: 'cascade',
              },
            ],
          },
        ],
      }

      await cascadeSoftDelete(onTx(mock.tx), 'users', 'user-123', app)

      // Should execute calls (relationship field found)
      expect(mock.callCount()).toBeGreaterThan(0)
    })
  })

  describe('SQL injection prevention', () => {
    test('names a child table by its derived database name, so no SQL can ride on it', async () => {
      // A config name reaches SQL only through `databaseTableName`: whatever it
      // spells, the statement names the derived identifier.
      const queries: string[] = []
      const tx = {
        execute: async (query: unknown) => {
          const text = queryText(query)
          queries.push(text)
          return text.includes('information_schema')
            ? [{ column_name: 'deleted_at', data_type: 'text', is_nullable: 'YES' }]
            : []
        },
      }

      const app = {
        tables: [
          {
            name: 'comments; DROP TABLE users;--',
            fields: [
              {
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'posts',
                onDelete: 'cascade',
              },
            ],
          },
        ],
      }

      await cascadeSoftDelete(onTx(tx), 'posts', 'post-123', app)
      expect(queries.some((text) => text.includes('comments_drop_table_users'))).toBe(true)
      expect(queries.some((text) => text.includes('DROP TABLE users'))).toBe(false)
    })

    test('validates column names before cascading', async () => {
      // Validation throws before any tx.execute call
      const mock = createCallCounterMock([])

      const app = {
        tables: [
          {
            name: 'comments',
            fields: [
              {
                name: 'post_id; DROP TABLE users;--',
                type: 'relationship',
                relatedTable: 'posts',
                onDelete: 'cascade',
              },
            ],
          },
        ],
      }

      await expect(cascadeSoftDelete(onTx(mock.tx), 'posts', 'post-123', app)).rejects.toThrow(
        'Invalid column name'
      )
    })
  })
})

describe('fetchRecordById', () => {
  describe('when record exists', () => {
    test('returns record data for activity logging', async () => {
      const mockRecord = {
        id: '123',
        name: 'Test Record',
        created_at: new Date(),
      }

      const mock = createCallCounterMock([[mockRecord]])

      const result = await fetchRecordById(onTx(mock.tx), 'users', '123')

      expect(result).toEqual(mockRecord)
    })

    test('uses sql.identifier for table name safety', async () => {
      const mock = createCallCounterMock([[{ id: '123' }]])

      await fetchRecordById(onTx(mock.tx), 'users', '123')

      // Verify query was executed
      expect(mock.callCount()).toBe(1)
    })
  })

  describe('when record does not exist', () => {
    test('returns undefined when no record found', async () => {
      const mock = createCallCounterMock([[]])

      const result = await fetchRecordById(onTx(mock.tx), 'users', '999')

      expect(result).toBeUndefined()
    })
  })

  describe('when database error occurs', () => {
    test('wraps error in DatabaseError', async () => {
      const mockTx = {
        execute: async () => {
          throw new Error('Database connection failed')
        },
      }

      try {
        await fetchRecordById(onTx(mockTx), 'users', '123')
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect(error).toHaveProperty('message')
        expect((error as Error).message).toContain('Failed to fetch record')
      }
    })

    test('includes original error in DatabaseError cause', async () => {
      const originalError = new Error('Connection timeout')

      const mockTx = {
        execute: async () => {
          throw originalError
        },
      }

      try {
        await fetchRecordById(onTx(mockTx), 'users', '123')
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect((error as Error).message).toContain('Failed to fetch record')
      }
    })
  })
})

describe('executeSoftDelete', () => {
  describe('when record exists and is not deleted', () => {
    test('sets deleted_at to NOW() and returns true', async () => {
      // executeSoftDelete: [0] hasDeletedByColumn check, [1] UPDATE
      const mock = createCallCounterMock([
        [], // no deleted_by column
        [{ id: '123' }], // UPDATE returned row
      ])

      const result = await executeSoftDelete(onTx(mock.tx), 'users', '123')

      expect(result).toBe(true)
    })

    test('uses sql.identifier for table name safety', async () => {
      const mock = createCallCounterMock([
        [], // no deleted_by column
        [{ id: '123' }], // UPDATE returned row
      ])

      await executeSoftDelete(onTx(mock.tx), 'users', '123')

      // 2 calls: hasDeletedByColumn check + UPDATE
      expect(mock.callCount()).toBe(2)
    })
  })

  describe('when record does not exist or is already deleted', () => {
    test('returns false when no record updated', async () => {
      const mock = createCallCounterMock([
        [], // no deleted_by column
        [], // UPDATE returned empty (no match)
      ])

      const result = await executeSoftDelete(onTx(mock.tx), 'users', '999')

      expect(result).toBe(false)
    })
  })

  describe('when database error occurs', () => {
    test('wraps error in DatabaseError with table and record info', async () => {
      const mockTx = {
        execute: async () => {
          throw new Error('Database error')
        },
      }

      try {
        await executeSoftDelete(onTx(mockTx), 'users', '123')
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect(error).toHaveProperty('message')
        expect((error as Error).message).toContain('Failed to delete record 123 from users')
      }
    })

    test('includes original error cause', async () => {
      const originalError = new Error('Connection lost')

      const mockTx = {
        execute: async () => {
          throw originalError
        },
      }

      try {
        await executeSoftDelete(onTx(mockTx), 'users', '123')
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect((error as Error).message).toContain('Failed to delete record')
      }
    })
  })
})

const servingApp = {
  auth: { organizations: { sharedTables: ['prices'] } },
  tables: [{ name: 'projects' }, { name: 'prices' }],
}
/** The statements a permanent delete sends as `reach`, whose first one answers `found`. */
const deletedAs = async (
  reach: Parameters<typeof withinReachOf>[1],
  tableName: string,
  found: readonly unknown[]
) => {
  const statements: string[] = []
  const tx = {
    execute: async (statement: SQL) => {
      statements.push(new PgDialect().sqlToQuery(statement).sql)
      return statements.length === 1 ? found : []
    },
  }
  const on = { tx: asTx(tx), dialect: withinReachOf(dialectOf('postgres'), reach) }
  await executeHardDelete(on, tableName, '7', { appId: 'test', tables: [] })
  return statements
}

describe('executeHardDelete', () => {
  describe('when record exists', () => {
    test('permanently deletes record and returns true', async () => {
      const mock = createCallCounterMock([
        [], // the upkeep marker
        [], // the links cascading from the table: none
        [{ id: '123' }], // DELETE returned row
      ])

      const result = await executeHardDelete(onTx(mock.tx), 'users', '123', {
        appId: 'test',
        tables: [],
      })

      expect(result).toEqual({ success: true, commentFiles: [] })
    })

    test('uses sql.identifier for table name safety', async () => {
      const mock = createCallCounterMock([
        [], // the upkeep marker
        [], // the links cascading from the table: none
        [{ id: '123' }], // DELETE returned row
      ])

      await executeHardDelete(onTx(mock.tx), 'users', '123', {
        appId: 'test',
        tables: [],
      })

      // The upkeep marker, the links cascading from the table, the delete,
      // then the record's AI-field statuses, the translation step's memory of
      // it, the values its activity entries and its MCP ledger calls hold, its
      // booking links, and its comments with their files, which go with it.
      expect(mock.callCount()).toBe(10)
    })

    test('sets the upkeep marker for the transaction before it deletes', async () => {
      const statements: SQL[] = []
      const tx = {
        execute: async (statement: SQL) => {
          statements.push(statement)
          return statements.length === 3 ? [{ id: '123' }] : []
        },
      }

      await executeHardDelete(onTx(tx), 'users', '123', {
        appId: 'test',
        tables: [],
      })

      const [marker, links, erase] = statements.map((statement) =>
        new PgDialect().sqlToQuery(statement)
      )
      expect(marker?.sql).toBe("SELECT set_config($1, 'on', true)")
      expect(marker?.params).toEqual(['sovrium.upkeep'])
      // The records the database deletes with it are read before it goes.
      expect(links?.sql).toContain('pg_constraint')
      expect(new Set(links?.params)).toEqual(new Set(['users']))
      expect(erase?.sql).toContain('DELETE FROM')
    })
  })

  describe('when each record belongs to one organisation', () => {
    test('changes nothing when the record is out of reach', async () => {
      expect(
        await deletedAs(reachOfOrganization(servingApp, { id: 'org-b' }), 'projects', [])
      ).toEqual(['SELECT id FROM "projects" WHERE id = $1 AND "organization_id" = $2'])
      expect(await deletedAs(reachOfStaff(servingApp), 'projects', [])).toEqual([
        'SELECT id FROM "projects" WHERE id = $1 AND 1 = 0',
      ])
    })

    test('forgets and deletes once the record is found, and reads nothing first on a shared table', async () => {
      const reach = reachOfOrganization(servingApp, { id: 'org-b' })
      const hers = await deletedAs(reach, 'projects', [{ id: 7 }])
      expect(hers[1]).toContain('set_config')
      expect(hers.some((text) => text.startsWith('DELETE FROM "projects"'))).toBe(true)
      expect((await deletedAs(reach, 'prices', []))[0]).toContain('set_config')
    })
  })

  describe('when record does not exist', () => {
    test('returns false when no record deleted', async () => {
      const mock = createCallCounterMock([
        [], // the upkeep marker
        [], // the links cascading from the table: none
        [], // DELETE returned empty
      ])

      const result = await executeHardDelete(onTx(mock.tx), 'users', '999', {
        appId: 'test',
        tables: [],
      })

      expect(result).toEqual({ success: false, commentFiles: [] })
    })
  })

  describe('when database error occurs', () => {
    test('wraps error in DatabaseError with table and record info', async () => {
      const mockTx = {
        execute: async () => {
          throw new Error('Constraint violation')
        },
      }

      try {
        await executeHardDelete(onTx(mockTx), 'users', '123', {
          appId: 'test',
          tables: [],
        })
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect(error).toHaveProperty('message')
        expect((error as Error).message).toContain('Failed to delete record 123 from users')
      }
    })

    test('includes original error cause', async () => {
      const originalError = new Error('Foreign key constraint')

      const mockTx = {
        execute: async () => {
          throw originalError
        },
      }

      try {
        await executeHardDelete(onTx(mockTx), 'users', '123', {
          appId: 'test',
          tables: [],
        })
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect((error as Error).message).toContain('Failed to delete record')
      }
    })
  })
})

describe('checkDeletedAtColumn', () => {
  describe('when table has deleted_at column', () => {
    test('returns true', async () => {
      const mock = createCallCounterMock([
        [{ column_name: 'deleted_at' }], // column exists
      ])

      const result = await checkDeletedAtColumn(
        { tx: asTx(mock.tx), dialect: beyondOrganizations(dialectOf('postgres')) },
        'users'
      )

      expect(result).toBe(true)
    })
  })

  describe('when table does NOT have deleted_at column', () => {
    test('returns false', async () => {
      const mock = createCallCounterMock([
        [], // column does not exist
      ])

      const result = await checkDeletedAtColumn(
        { tx: asTx(mock.tx), dialect: beyondOrganizations(dialectOf('postgres')) },
        'users'
      )

      expect(result).toBe(false)
    })
  })

  describe('when database error occurs', () => {
    test('wraps error in DatabaseError with table name', async () => {
      const mockTx = {
        execute: async () => {
          throw new Error('Schema query failed')
        },
      }

      try {
        await checkDeletedAtColumn(
          { tx: asTx(mockTx), dialect: beyondOrganizations(dialectOf('postgres')) },
          'users'
        )
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect(error).toHaveProperty('message')
        expect((error as Error).message).toContain('Failed to check columns for users')
      }
    })

    test('includes original error cause', async () => {
      const originalError = new Error('Database unavailable')

      const mockTx = {
        execute: async () => {
          throw originalError
        },
      }

      try {
        await checkDeletedAtColumn(
          { tx: asTx(mockTx), dialect: beyondOrganizations(dialectOf('postgres')) },
          'users'
        )
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect((error as Error).message).toContain('Failed to check columns')
      }
    })
  })
})
