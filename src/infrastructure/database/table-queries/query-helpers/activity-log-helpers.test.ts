/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect, mock } from 'bun:test'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { InTransactionBody } from '@/infrastructure/database/drizzle/transaction-body-guard'
import { beyondOrganizations, withinReachOf } from '../statement/tenant-relation'
import { logActivity } from './activity-log-helpers'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

// The client the audit write goes through: handed in, never the module-level one.

const mockDbExecute: any = mock(async () => [])

const mockDbInsert: any = mock(() => ({
  values: mock(async () => ({})),
}))

const client = { execute: mockDbExecute, insert: mockDbInsert } as unknown as PortableDb
const database = { client, dialect: beyondOrganizations(dialectOf('sqlite')) }

/** Capture the values of the next insert. */
const captureNext = () => {
  const captured: { values?: any } = {}
  const insertValuesMock = mock(async (values: any) => {
    captured.values = values
    return {}
  })
  mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })
  return { captured, insertValuesMock }
}

/** Log an update of client 7 with these changes, as `session`. */
const logUpdate = (session: Readonly<Session>, changes: Record<string, unknown>, app?: any) =>
  Effect.runPromise(
    logActivity(database, {
      session,
      tableName: 'clients',
      action: 'update',
      recordId: '7',
      changes: changes as never,
      ...(app === undefined ? {} : { app }),
    })
  )

describe('logActivity', () => {
  const mockSession: Readonly<Session> = {
    userId: 'user-123',
    token: 'token',
    expiresAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    id: 'session-id',
    ipAddress: null,
    userAgent: null,
    impersonatedBy: null,
    activeOrganizationId: null,
    signInMethod: null,
  }

  describe('when logging successful operations', () => {
    test('logs create action with after data', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      const insertValuesMock = mock(async () => ({}))
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'create',
        recordId: 'record-789',
        changes: {
          after: { name: 'Alice', email: 'alice@example.com' },
        },
      })

      // Should not throw (Effect.ignore makes it never fail)
      await Effect.runPromise(program)

      // Verify insert was called
      expect(insertValuesMock).toHaveBeenCalled()
    })

    test('logs update action with before and after data', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'posts' }])

      const insertValuesMock = mock(async () => ({}))
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'posts',
        action: 'update',
        recordId: 'post-123',
        changes: {
          before: { title: 'Old Title' },
          after: { title: 'New Title' },
        },
      })

      await Effect.runPromise(program)

      expect(insertValuesMock).toHaveBeenCalled()
    })

    test('logs delete action with before data', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'comments' }])

      const insertValuesMock = mock(async () => ({}))
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'comments',
        action: 'delete',
        recordId: 'comment-456',
        changes: {
          before: { content: 'Deleted comment' },
        },
      })

      await Effect.runPromise(program)

      expect(insertValuesMock).toHaveBeenCalled()
    })

    test('includes session userId in activity log', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'create',
        recordId: 'record-789',
        changes: {
          after: { name: 'Bob' },
        },
      })

      await Effect.runPromise(program)

      expect(capturedValues).toHaveProperty('userId', 'user-123')
    })

    test('records no hand colour: the colour column is not a field of the entry', async () => {
      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      await Effect.runPromise(
        logActivity(database, {
          session: mockSession,
          tableName: 'budgets',
          action: 'update',
          recordId: '1',
          changes: {
            before: { line: 'Rent', _cell_colors: '{"line":"#fde68a"}' },
            after: { line: 'Rent due', _cell_colors: '{"line":"#fde68a"}' },
          },
        })
      )

      expect(capturedValues.changes).toEqual({
        before: { line: 'Rent' },
        after: { line: 'Rent due' },
      })
    })

    test('includes action type in activity log', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'update',
        recordId: 'record-789',
        changes: {
          before: { name: 'Old' },
          after: { name: 'New' },
        },
      })

      await Effect.runPromise(program)

      expect(capturedValues).toHaveProperty('action', 'update')
    })

    test('includes table name in activity log', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'posts' }])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'posts',
        action: 'create',
        recordId: 'post-123',
        changes: {
          after: { title: 'New Post' },
        },
      })

      await Effect.runPromise(program)

      expect(capturedValues).toHaveProperty('tableName', 'posts')
    })

    test('includes record ID in activity log', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'delete',
        recordId: 'user-456',
        changes: {
          before: { name: 'Deleted User' },
        },
      })

      await Effect.runPromise(program)

      expect(capturedValues).toHaveProperty('recordId', 'user-456')
    })

    test('includes changes object in activity log', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const changes = {
        before: { status: 'active' },
        after: { status: 'inactive' },
      }

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'update',
        recordId: 'user-789',
        changes,
      })

      await Effect.runPromise(program)

      expect(capturedValues).toHaveProperty('changes')
      expect(capturedValues.changes).toEqual(changes)
    })

    test('generates unique UUID for each activity log entry', async () => {
      mockDbExecute.mockResolvedValue([{ schemaname: 'public', tablename: 'users' }])

      const capturedIds: string[] = []
      const insertValuesMock = mock(async (values: any) => {
        capturedIds.push(values.id)
        return {}
      })
      mockDbInsert.mockReturnValue({ values: insertValuesMock })

      // Log two activities
      const program1 = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'create',
        recordId: 'record-1',
        changes: { after: { name: 'User 1' } },
      })

      const program2 = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'create',
        recordId: 'record-2',
        changes: { after: { name: 'User 2' } },
      })

      await Effect.runPromise(program1)
      await Effect.runPromise(program2)

      // IDs should be different
      expect(capturedIds.length).toBe(2)
      expect(capturedIds[0]).not.toBe(capturedIds[1])

      // Should be valid UUIDs
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      expect(capturedIds[0]).toMatch(uuidRegex)
      expect(capturedIds[1]).toMatch(uuidRegex)
    })
  })

  describe('when table is not found in schema', () => {
    test('uses fallback table ID when pg_tables returns empty', async () => {
      // Return empty array (table not found)
      mockDbExecute.mockResolvedValueOnce([])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'unknown_table',
        action: 'create',
        recordId: 'record-123',
        changes: {
          after: { data: 'test' },
        },
      })

      await Effect.runPromise(program)

      // Should use fallback table ID '1'
      expect(capturedValues).toHaveProperty('tableId', '1')
    })
  })

  describe('when database errors occur', () => {
    test('does not throw when pg_tables query fails (Effect.ignore)', async () => {
      mockDbExecute.mockRejectedValueOnce(new Error('Database connection failed'))

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'create',
        recordId: 'record-123',
        changes: {
          after: { name: 'Test' },
        },
      })

      // Should not throw (Effect.ignore swallows errors)
      await expect(Effect.runPromise(program)).resolves.toBeUndefined()
    })

    test('does not throw when insert fails (Effect.ignore)', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      const insertValuesMock = mock(async () => {
        throw new Error('Insert failed')
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'create',
        recordId: 'record-123',
        changes: {
          after: { name: 'Test' },
        },
      })

      // Should not throw (Effect.ignore swallows errors)
      await expect(Effect.runPromise(program)).resolves.toBeUndefined()
    })

    test("fails the write inside an open transaction, with the statement's own cause", async () => {
      const refused = new Error('Insert failed')
      const failing = mock(async () => {
        throw refused
      })
      mockDbInsert.mockReturnValueOnce({ values: failing })
      const program = logActivity(database, {
        ...{ session: mockSession, tableName: 'users', action: 'create', recordId: 'record-123' },
        changes: { after: { name: 'Test' } },
      }).pipe(Effect.provideService(InTransactionBody, true))
      expect((await Effect.runPromise(Effect.flip(program))).cause).toBe(refused)
    })

    test('continues execution even with network timeout', async () => {
      mockDbExecute.mockRejectedValueOnce(new Error('Network timeout'))

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'delete',
        recordId: 'record-456',
        changes: {
          before: { name: 'Deleted User' },
        },
      })

      // Should not throw (non-critical operation)
      await expect(Effect.runPromise(program)).resolves.toBeUndefined()
    })

    test('continues execution when schema query fails', async () => {
      mockDbExecute.mockRejectedValueOnce(new Error('Schema access denied'))

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'restricted_table',
        action: 'update',
        recordId: 'record-789',
        changes: {
          before: { value: 'old' },
          after: { value: 'new' },
        },
      })

      // Should not throw (Effect.ignore handles all errors)
      await expect(Effect.runPromise(program)).resolves.toBeUndefined()
    })
  })

  describe('when changes object is empty', () => {
    test('logs activity with empty changes object', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'update',
        recordId: 'record-123',
        changes: {}, // Empty changes
      })

      await Effect.runPromise(program)

      expect(capturedValues).toHaveProperty('changes')
      expect(capturedValues.changes).toEqual({})
    })

    test('a delete entry keeps no field value', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'delete',
        recordId: 'record-123',
        changes: {
          before: { name: 'Deleted User' },
        },
      })

      await Effect.runPromise(program)

      expect(capturedValues.changes).toEqual({})
    })

    test('a create entry keeps no field value', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'create',
        recordId: 'record-123',
        changes: {
          after: { name: 'New User' },
        },
      })

      await Effect.runPromise(program)

      expect(capturedValues.changes).toEqual({})
    })
  })

  describe('an update keeps only what changed', () => {
    test('the unchanged fields, the key and the stamps are left out', async () => {
      const { captured } = captureNext()
      await logUpdate(mockSession, {
        before: { id: 7, tier: 'silver', city: 'Lyon', updated_at: '2026-03-02T09:00:00Z' },
        after: { id: 7, tier: 'gold', city: 'Lyon', updated_at: '2026-03-03T09:00:00Z' },
      })
      expect(captured.values.changes).toEqual({
        before: { tier: 'silver' },
        after: { tier: 'gold' },
      })
    })

    test('a field of a stamped type is left out whatever its name', async () => {
      const app = {
        name: 'crm',
        tables: [
          { id: 1, name: 'clients', fields: [{ id: 1, name: 'touched', type: 'updated-at' }] },
        ],
      }
      const calls = mockDbInsert.mock.calls.length
      await logUpdate(
        mockSession,
        { before: { touched: 'a', tier: 'x' }, after: { touched: 'b', tier: 'x' } },
        app
      )
      expect(mockDbInsert.mock.calls.length).toBe(calls)
    })

    test('an update that changed no value writes no entry', async () => {
      const calls = mockDbInsert.mock.calls.length
      await logUpdate(mockSession, {
        before: { id: 7, tier: 'gold' },
        after: { id: 7, tier: 'gold' },
      })
      expect(mockDbInsert.mock.calls.length).toBe(calls)
    })

    test('an unchanged update that restored a version is still recorded', async () => {
      const { captured } = captureNext()
      await logUpdate(mockSession, {
        restoredFrom: 'entry-1',
        before: { tier: 'gold' },
        after: { tier: 'gold' },
      })
      expect(captured.values.changes).toEqual({ restoredFrom: 'entry-1', before: {}, after: {} })
    })

    test('a rotated write-only field is named, masked on both sides', async () => {
      const app = {
        name: 'crm',
        tables: [
          {
            id: 1,
            name: 'clients',
            fields: [{ id: 1, name: 'api_key', type: 'single-line-text', writeOnly: true }],
          },
        ],
      }
      const { captured } = captureNext()
      await logUpdate(
        mockSession,
        { before: { api_key: 'old-key', tier: 'x' }, after: { api_key: 'new-key', tier: 'x' } },
        app
      )
      expect(captured.values.changes).toEqual({
        before: { api_key: '***' },
        after: { api_key: '***' },
      })
    })
  })

  describe('audit trail completeness', () => {
    test('captures all required fields for audit trail', async () => {
      mockDbExecute.mockResolvedValueOnce([{ schemaname: 'public', tablename: 'users' }])

      let capturedValues: any = null
      const insertValuesMock = mock(async (values: any) => {
        capturedValues = values
        return {}
      })
      mockDbInsert.mockReturnValueOnce({ values: insertValuesMock })

      const program = logActivity(database, {
        session: mockSession,
        tableName: 'users',
        action: 'update',
        recordId: 'user-789',
        changes: {
          before: { email: 'old@example.com' },
          after: { email: 'new@example.com' },
        },
      })

      await Effect.runPromise(program)

      // Verify all critical audit fields are present
      expect(capturedValues).toHaveProperty('id')
      expect(capturedValues).toHaveProperty('userId')
      expect(capturedValues).toHaveProperty('action')
      expect(capturedValues).toHaveProperty('tableName')
      expect(capturedValues).toHaveProperty('tableId')
      expect(capturedValues).toHaveProperty('recordId')
      expect(capturedValues).toHaveProperty('changes')
    })
  })

  describe('in an app serving several organisations', () => {
    const acting = {
      client,
      dialect: withinReachOf(dialectOf('sqlite'), {
        kind: 'one',
        organizationId: 'org-a',
        tables: new Set(['clients']),
      }),
    }
    const createdIn = async (tableName: string) => {
      const { captured } = captureNext()
      await Effect.runPromise(
        logActivity(acting, {
          session: mockSession,
          tableName,
          action: 'create',
          recordId: '7',
          changes: { after: { name: 'Alice', organization_id: 'org-a' } },
        })
      )
      return captured.values
    }

    test('an entry is filed with the organisation of its record, and shows it nowhere', async () => {
      const entry = await createdIn('clients')
      expect(entry.organizationId).toBe('org-a')
      expect(JSON.stringify(entry.changes)).not.toContain('org-a')
    })

    test('an entry about a record every organisation shares names none', async () => {
      expect(await createdIn('countries')).not.toHaveProperty('organizationId')
    })
  })
})
