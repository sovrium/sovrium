/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  needsUsersTable,
  needsUpdatedByTrigger,
  ensureBetterAuthUsersTable,
  ensureUpdatedByTriggerFunction,
  BetterAuthUsersTableRequired,
} from './auth-validation'
import type { Table } from '@/domain/models/app/tables'

describe('needsUsersTable', () => {
  describe('when tables have user reference fields', () => {
    test('returns true when table has user field', () => {
      const tables: Table[] = [
        {
          name: 'tasks',
          slug: 'tasks',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'assignee', slug: 'assignee', type: 'user', order: 1 },
          ],
          order: 0,
        },
      ] as any

      const result = needsUsersTable(tables)

      expect(result).toBe(true)
    })

    test('returns true when table has created-by field', () => {
      const tables: Table[] = [
        {
          name: 'posts',
          slug: 'posts',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'created_by', slug: 'created_by', type: 'created-by', order: 1 },
          ],
          order: 0,
        },
      ] as any

      expect(needsUsersTable(tables)).toBe(true)
    })

    test('returns true when table has updated-by field', () => {
      const tables: Table[] = [
        {
          name: 'documents',
          slug: 'documents',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'updated_by', slug: 'updated_by', type: 'updated-by', order: 1 },
          ],
          order: 0,
        },
      ] as any

      expect(needsUsersTable(tables)).toBe(true)
    })

    test('returns true when table has deleted-by field', () => {
      const tables: Table[] = [
        {
          name: 'records',
          slug: 'records',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'deleted_by', slug: 'deleted_by', type: 'deleted-by', order: 1 },
          ],
          order: 0,
        },
      ] as any

      expect(needsUsersTable(tables)).toBe(true)
    })

    test('returns true when multiple tables have user fields', () => {
      const tables: Table[] = [
        {
          name: 'tasks',
          slug: 'tasks',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'assignee', slug: 'assignee', type: 'user', order: 1 },
          ],
          order: 0,
        },
        {
          name: 'posts',
          slug: 'posts',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'author', slug: 'author', type: 'created-by', order: 1 },
          ],
          order: 1,
        },
      ] as any

      expect(needsUsersTable(tables)).toBe(true)
    })
  })

  describe('when tables do NOT have user reference fields', () => {
    test('returns false for tables with only basic fields', () => {
      const tables: Table[] = [
        {
          name: 'products',
          slug: 'products',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'name', slug: 'name', type: 'text', order: 1 },
            { name: 'price', slug: 'price', type: 'number', order: 2 },
          ],
          order: 0,
        },
      ] as any

      expect(needsUsersTable(tables)).toBe(false)
    })

    test('returns false for empty tables array', () => {
      const tables: Table[] = []

      expect(needsUsersTable(tables)).toBe(false)
    })
  })
})

describe('needsUpdatedByTrigger', () => {
  describe('when tables have updated-by fields', () => {
    test('returns true when table has updated-by field', () => {
      const tables: Table[] = [
        {
          name: 'documents',
          slug: 'documents',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'updated_by', slug: 'updated_by', type: 'updated-by', order: 1 },
          ],
          order: 0,
        },
      ] as any

      expect(needsUpdatedByTrigger(tables)).toBe(true)
    })

    test('returns true when multiple tables have updated-by fields', () => {
      const tables: Table[] = [
        {
          name: 'documents',
          slug: 'documents',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'updated_by', slug: 'updated_by', type: 'updated-by', order: 1 },
          ],
          order: 0,
        },
        {
          name: 'tasks',
          slug: 'tasks',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'last_modified_by', slug: 'last_modified_by', type: 'updated-by', order: 1 },
          ],
          order: 1,
        },
      ] as any

      expect(needsUpdatedByTrigger(tables)).toBe(true)
    })
  })

  describe('when tables do NOT have updated-by fields', () => {
    test('returns false for tables with only created-by fields', () => {
      const tables: Table[] = [
        {
          name: 'posts',
          slug: 'posts',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'created_by', slug: 'created_by', type: 'created-by', order: 1 },
          ],
          order: 0,
        },
      ] as any

      expect(needsUpdatedByTrigger(tables)).toBe(false)
    })

    test('returns false for tables with user fields but no updated-by', () => {
      const tables: Table[] = [
        {
          name: 'tasks',
          slug: 'tasks',
          fields: [
            { name: 'id', slug: 'id', type: 'auto-increment', order: 0 },
            { name: 'assignee', slug: 'assignee', type: 'user', order: 1 },
            { name: 'deleted_by', slug: 'deleted_by', type: 'deleted-by', order: 2 },
          ],
          order: 0,
        },
      ] as any

      expect(needsUpdatedByTrigger(tables)).toBe(false)
    })

    test('returns false for empty tables array', () => {
      const tables: Table[] = []

      expect(needsUpdatedByTrigger(tables)).toBe(false)
    })
  })
})

describe('ensureBetterAuthUsersTable', () => {
  // The validator is dialect-aware: PG queries `information_schema`, SQLite
  // queries `sqlite_master` + `pragma_table_info('auth_user')`. Tests pass
  // the dialect explicitly so they don't depend on the process env
  // (the dialect reads `DATABASE_URL` via `parseDatabaseDialectConfig`).

  describe('postgres dialect', () => {
    describe('when users table exists with correct schema', () => {
      test('resolves successfully for TEXT id column', async () => {
        const mockTx = {
          unsafe: async (sql: string) => {
            if (sql.includes('information_schema.tables')) return [{ exists: true }]
            if (sql.includes('information_schema.columns')) return [{ data_type: 'text' }]
            return []
          },
        }

        await expect(ensureBetterAuthUsersTable(mockTx, 'postgres')).resolves.toBeUndefined()
      })

      test('resolves successfully for character varying id column', async () => {
        const mockTx = {
          unsafe: async (sql: string) => {
            if (sql.includes('information_schema.tables')) return [{ exists: true }]
            if (sql.includes('information_schema.columns'))
              return [{ data_type: 'character varying' }]
            return []
          },
        }

        await expect(ensureBetterAuthUsersTable(mockTx, 'postgres')).resolves.toBeUndefined()
      })
    })

    describe('when users table does NOT exist', () => {
      test('throws BetterAuthUsersTableRequired when table missing', async () => {
        const mockTx = {
          unsafe: async (sql: string) => {
            if (sql.includes('information_schema.tables')) return [{ exists: false }]
            return []
          },
        }

        try {
          await ensureBetterAuthUsersTable(mockTx, 'postgres')
          expect(true).toBe(false) // Should not reach here
        } catch (error) {
          expect(error).toBeInstanceOf(BetterAuthUsersTableRequired)
          expect((error as BetterAuthUsersTableRequired).message).toContain(
            'User fields require Better Auth users table'
          )
        }
      })
    })

    describe('when users table has incorrect schema', () => {
      test('throws when id column is missing', async () => {
        const mockTx = {
          unsafe: async (sql: string) => {
            if (sql.includes('information_schema.tables')) return [{ exists: true }]
            if (sql.includes('information_schema.columns')) return []
            return []
          },
        }

        try {
          await ensureBetterAuthUsersTable(mockTx, 'postgres')
          expect(true).toBe(false) // Should not reach here
        } catch (error) {
          expect(error).toBeInstanceOf(BetterAuthUsersTableRequired)
          expect((error as BetterAuthUsersTableRequired).message).toContain('lacks id column')
        }
      })

      test('throws when id column has incompatible type (integer)', async () => {
        const mockTx = {
          unsafe: async (sql: string) => {
            if (sql.includes('information_schema.tables')) return [{ exists: true }]
            if (sql.includes('information_schema.columns')) return [{ data_type: 'integer' }]
            return []
          },
        }

        try {
          await ensureBetterAuthUsersTable(mockTx, 'postgres')
          expect(true).toBe(false) // Should not reach here
        } catch (error) {
          expect(error).toBeInstanceOf(BetterAuthUsersTableRequired)
          expect((error as BetterAuthUsersTableRequired).message).toContain(
            'incompatible id column type'
          )
          expect((error as BetterAuthUsersTableRequired).message).toContain('integer')
        }
      })

      test('throws when id column has incompatible type (uuid)', async () => {
        const mockTx = {
          unsafe: async (sql: string) => {
            if (sql.includes('information_schema.tables')) return [{ exists: true }]
            if (sql.includes('information_schema.columns')) return [{ data_type: 'uuid' }]
            return []
          },
        }

        try {
          await ensureBetterAuthUsersTable(mockTx, 'postgres')
          expect(true).toBe(false) // Should not reach here
        } catch (error) {
          expect(error).toBeInstanceOf(BetterAuthUsersTableRequired)
          expect((error as BetterAuthUsersTableRequired).message).toContain(
            'incompatible id column type'
          )
          expect((error as BetterAuthUsersTableRequired).message).toContain('uuid')
        }
      })
    })
  })

  describe('sqlite dialect', () => {
    // SQLite: Better Auth's `pgSchema('auth')` collapses to the flat
    // `auth_user` table name (no schemas in SQLite). The validator queries
    // `sqlite_master` for existence and `pragma_table_info('auth_user')` for
    // the id column type. bun:sqlite returns the EXISTS column as 0/1 (not a
    // JS boolean), so the validator must `Boolean(...)` the result.

    test('resolves successfully when auth_user exists with TEXT id', async () => {
      const mockTx = {
        unsafe: async (sql: string) => {
          if (sql.includes('sqlite_master') && sql.includes("name = 'auth_user'"))
            return [{ exists: 1 }] // bun:sqlite returns integer 1 for true
          if (sql.includes("pragma_table_info('auth_user')") && sql.includes("name = 'id'"))
            return [{ type: 'TEXT' }]
          return []
        },
      }

      await expect(ensureBetterAuthUsersTable(mockTx, 'sqlite')).resolves.toBeUndefined()
    })

    test('resolves when EXISTS returns boolean true (defensive — drivers vary)', async () => {
      const mockTx = {
        unsafe: async (sql: string) => {
          if (sql.includes('sqlite_master')) return [{ exists: true }]
          if (sql.includes("pragma_table_info('auth_user')")) return [{ type: 'text' }]
          return []
        },
      }

      await expect(ensureBetterAuthUsersTable(mockTx, 'sqlite')).resolves.toBeUndefined()
    })

    test('throws when auth_user table is missing (EXISTS returns 0)', async () => {
      const mockTx = {
        unsafe: async (sql: string) => {
          if (sql.includes('sqlite_master')) return [{ exists: 0 }] // bun:sqlite integer 0 for false
          return []
        },
      }

      try {
        await ensureBetterAuthUsersTable(mockTx, 'sqlite')
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect(error).toBeInstanceOf(BetterAuthUsersTableRequired)
        expect((error as BetterAuthUsersTableRequired).message).toContain(
          'User fields require Better Auth users table'
        )
      }
    })

    test('throws when id column is missing from pragma_table_info', async () => {
      const mockTx = {
        unsafe: async (sql: string) => {
          if (sql.includes('sqlite_master')) return [{ exists: 1 }]
          if (sql.includes("pragma_table_info('auth_user')")) return []
          return []
        },
      }

      try {
        await ensureBetterAuthUsersTable(mockTx, 'sqlite')
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect(error).toBeInstanceOf(BetterAuthUsersTableRequired)
        expect((error as BetterAuthUsersTableRequired).message).toContain('lacks id column')
      }
    })

    test('throws when id column type is INTEGER (incompatible)', async () => {
      const mockTx = {
        unsafe: async (sql: string) => {
          if (sql.includes('sqlite_master')) return [{ exists: 1 }]
          if (sql.includes("pragma_table_info('auth_user')")) return [{ type: 'INTEGER' }]
          return []
        },
      }

      try {
        await ensureBetterAuthUsersTable(mockTx, 'sqlite')
        expect(true).toBe(false) // Should not reach here
      } catch (error) {
        expect(error).toBeInstanceOf(BetterAuthUsersTableRequired)
        expect((error as BetterAuthUsersTableRequired).message).toContain(
          'incompatible id column type'
        )
        expect((error as BetterAuthUsersTableRequired).message).toContain('integer')
      }
    })

    test('uses sqlite_master + quoted "exists" alias', async () => {
      // Guards the quoted `"exists"` alias: `as exists` unquoted parses as the
      // EXISTS operator in SQLite and crashes with `near "exists": syntax
      // error`. Also guards against querying `information_schema` on SQLite
      // (which has no such catalog).
      const seenSql: string[] = []
      const mockTx = {
        unsafe: async (sql: string) => {
          seenSql.push(sql)
          if (sql.includes('sqlite_master')) return [{ exists: 1 }]
          if (sql.includes("pragma_table_info('auth_user')")) return [{ type: 'TEXT' }]
          return []
        },
      }

      await ensureBetterAuthUsersTable(mockTx, 'sqlite')

      const allSql = seenSql.join('\n')
      expect(allSql).toContain('sqlite_master')
      expect(allSql).toContain('as "exists"') // quoted alias
      expect(allSql).not.toContain('information_schema') // never on SQLite
    })
  })
})

describe('ensureUpdatedByTriggerFunction', () => {
  describe('postgres dialect', () => {
    test('creates trigger function successfully', async () => {
      let executedSQL = ''
      const mockTx = {
        unsafe: async (sql: string) => {
          executedSQL = sql
          return []
        },
      }

      await ensureUpdatedByTriggerFunction(mockTx, 'postgres')

      expect(executedSQL).toContain('CREATE OR REPLACE FUNCTION set_updated_by()')
      expect(executedSQL).toContain('RETURNS TRIGGER')
      expect(executedSQL).toContain('RETURN NEW')
      expect(executedSQL).toContain('plpgsql')
    })

    test('replaces existing trigger function', async () => {
      const mockTx = {
        unsafe: async (sql: string) => {
          // Simulate function already exists - should use CREATE OR REPLACE
          expect(sql).toContain('CREATE OR REPLACE')
          return []
        },
      }

      await expect(ensureUpdatedByTriggerFunction(mockTx, 'postgres')).resolves.toBeUndefined()
    })
  })

  describe('sqlite dialect', () => {
    test('is a no-op early-return (does not touch the transaction)', async () => {
      let callCount = 0
      const mockTx = {
        unsafe: async (_sql: string) => {
          callCount += 1
          return []
        },
      }

      await expect(ensureUpdatedByTriggerFunction(mockTx, 'sqlite')).resolves.toBeUndefined()
      // SQLite has no plpgsql; the paired BEFORE UPDATE trigger is also
      // skipped in `generators/trigger-generators.ts:127`. So this helper
      // must NOT emit the PG-only `CREATE OR REPLACE FUNCTION ... LANGUAGE
      // plpgsql` body, which would crash bun:sqlite with a syntax error.
      expect(callCount).toBe(0)
    })
  })
})
