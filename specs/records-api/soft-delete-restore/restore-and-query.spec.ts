/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expect401Unauthorized } from '@/specs/fixtures/auth'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Restore Deleted Records, Batch Restore & Include Deleted in Query
 */

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/** A members directory: one member per email address. */
const MEMBERS_DIRECTORY = {
  name: 'members-directory',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
        { id: 2, name: 'full_name', type: 'single-line-text' as const, required: true },
      ],
    },
  ],
}

/**
 * A members directory each coordinator keeps for herself: she sees, edits and
 * removes only the members she added, and an email address belongs to one live
 * member across the whole directory — including members she cannot see.
 */
const OWNED_MEMBERS = {
  name: 'members-directory',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
        { id: 2, name: 'full_name', type: 'single-line-text' as const, required: true },
        { id: 3, name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
        write: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
}

/** The answer every records route gives for something out of the caller's reach. */
const NOT_FOUND_REFUSAL = {
  success: false,
  error: 'Not Found',
  message: 'Resource not found',
  code: 'NOT_FOUND',
}

/**
 * Boot the coordinators' directory with Alice signed in, holding two trashed
 * members: one whose address Bruno's live member — out of her sight — now
 * holds, and one whose address her own live member holds.
 */
const bootOwnedDirectoryWithTrash = async ({
  startServerWithSchema,
  createAuthenticatedMember,
  executeQuery,
  request,
}: Pick<
  Fixtures,
  'startServerWithSchema' | 'createAuthenticatedMember' | 'executeQuery' | 'request'
>): Promise<{ readonly hiddenClash: string; readonly visibleClash: string }> => {
  await startServerWithSchema(OWNED_MEMBERS)
  const bruno = await createAuthenticatedMember({ email: 'bruno@members-directory.example' })
  const alice = await createAuthenticatedMember({ email: 'alice@members-directory.example' })
  const add = async (email: string, fullName: string): Promise<string> => {
    const created = await request.post('/api/tables/members/records', {
      data: { fields: { email, full_name: fullName, owner_id: alice.user.id } },
    })
    expect(created.status(), `adding ${fullName}`).toBe(201)
    return String((await created.json()).id)
  }
  const hiddenClash = await add('dana@atelier.test', 'Dana Ortiz')
  await trashMember(request, hiddenClash)
  const visibleClash = await add('elena@atelier.test', 'Elena Park')
  await trashMember(request, visibleClash)
  await add('elena@atelier.test', 'Elena Park')
  await executeQuery(
    `INSERT INTO members (id, email, full_name, owner_id)
       VALUES (900, 'dana@atelier.test', 'Dana Ortiz', '${bruno.user.id}')`
  )
  return { hiddenClash, visibleClash }
}

/** Driver wording a conflict answer must never carry. */
const DRIVER_TEXT =
  /duplicate key|violates unique|UNIQUE constraint failed|SQLSTATE|23505|Failed query|params:/i

/** Create a member through the records API and return her id. */
const addMember = async (
  request: APIRequestContext,
  email: string,
  fullName: string
): Promise<string> => {
  const created = await request.post('/api/tables/members/records', {
    data: { fields: { email, full_name: fullName } },
  })
  expect(created.status(), `adding ${fullName}`).toBe(201)
  return String((await created.json()).id)
}

/** Move a member to the trash through the records API. */
const trashMember = async (request: APIRequestContext, id: string): Promise<void> => {
  expect((await request.delete(`/api/tables/members/records/${id}`)).status()).toBe(204)
}

/** The ids a list of `members` answers: the live records, or the trash. */
const memberIds = async (
  request: APIRequestContext,
  where: 'live' | 'trash'
): Promise<readonly string[]> => {
  const path = where === 'live' ? '/api/tables/members/records' : '/api/tables/members/trash'
  const body = (await (await request.get(path)).json()) as {
    readonly records: readonly { readonly id: string | number }[]
  }
  return body.records.map((record) => String(record.id)).toSorted()
}

/**
 * API-TABLES-RECORDS-RESTORE-010: restoring a trashed record whose unique value a
 * live record now holds answers 409 naming the field, and restores nothing.
 */
const expectRestoreOverALiveDuplicateRefused = async ({
  startServerWithSchema,
  createAuthenticatedUser,
  request,
}: Pick<
  Fixtures,
  'startServerWithSchema' | 'createAuthenticatedUser' | 'request'
>): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: Inès was removed from the directory, then added again as a new member
    await startServerWithSchema(MEMBERS_DIRECTORY, { databaseEngine: dialect, freshDatabase: true })
    await createAuthenticatedUser()
    const removed = await addMember(request, 'ines@atelier.test', 'Inès Garnier')
    await trashMember(request, removed)
    const current = await addMember(request, 'ines@atelier.test', 'Inès Garnier')

    // WHEN: someone restores her old record
    const refused = await request.post(`/api/tables/members/records/${removed}/restore`, {})

    // THEN: the restore is refused as a conflict, the message naming the field
    // and neither the value nor the database's own wording
    expect(refused.status(), `restoring over a live duplicate (${dialect})`).toBe(409)
    const body = await refused.json()
    expect(body.code, `conflict code (${dialect})`).toBe('CONFLICT')
    expect(body.message, `the conflict names the field (${dialect})`).toMatch(/\bemail\b/)
    expect(JSON.stringify(body), `the value or driver text leaked (${dialect})`).not.toMatch(
      /ines@atelier\.test/
    )
    expect(JSON.stringify(body), `driver text leaked (${dialect})`).not.toMatch(DRIVER_TEXT)

    // AND: the old record is still in the trash, the live one untouched
    expect(await memberIds(request, 'trash'), `trash (${dialect})`).toEqual([removed])
    expect(await memberIds(request, 'live'), `live (${dialect})`).toEqual([current])

    // WHEN: the live record moves to another address, and the old one is restored again
    const moved = await request.patch(`/api/tables/members/records/${current}`, {
      data: { fields: { email: 'ines.garnier@atelier.test' } },
    })
    expect(moved.status(), `moving the live record (${dialect})`).toBe(200)
    const restored = await request.post(`/api/tables/members/records/${removed}/restore`, {})

    // THEN: with nothing to collide with, the restore goes through (control)
    expect(restored.status(), `restoring once the value is free (${dialect})`).toBe(200)
    expect(await memberIds(request, 'live'), `live after the restore (${dialect})`).toEqual(
      [removed, current].toSorted()
    )
  }
}

/**
 * API-TABLES-RECORDS-BATCH-RESTORE-012: a batch restore that would leave two live
 * records sharing a unique value — with a live record, or between two restored
 * ones — answers 409 and restores nothing of the batch.
 */
const expectBatchRestoreOverADuplicateRefused = async ({
  startServerWithSchema,
  createAuthenticatedUser,
  request,
}: Pick<
  Fixtures,
  'startServerWithSchema' | 'createAuthenticatedUser' | 'request'
>): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: Ana's old record and Ben's are in the trash, and Ana has a new live record
    await startServerWithSchema(MEMBERS_DIRECTORY, { databaseEngine: dialect, freshDatabase: true })
    await createAuthenticatedUser()
    const oldAna = await addMember(request, 'ana@acme.test', 'Ana Lima')
    await trashMember(request, oldAna)
    const ben = await addMember(request, 'ben@acme.test', 'Ben Okafor')
    await trashMember(request, ben)
    const ana = await addMember(request, 'ana@acme.test', 'Ana Lima')
    // AND: Cleo was added and removed twice, so two trashed records share her address
    const cleoFirst = await addMember(request, 'cleo@acme.test', 'Cleo Martin')
    await trashMember(request, cleoFirst)
    const cleoSecond = await addMember(request, 'cleo@acme.test', 'Cleo Martin')
    await trashMember(request, cleoSecond)
    const restoreAll = (ids: readonly string[]) =>
      request.post('/api/tables/members/records/batch/restore', {
        data: { ids: ids.map(Number) },
      })

    // WHEN: Ana's old record and Ben's are restored together
    const withLiveDuplicate = await restoreAll([oldAna, ben])

    // THEN: the batch is refused as a conflict, and NEITHER is restored — Ben's
    // record, which collides with nothing, stays in the trash with Ana's
    expect(withLiveDuplicate.status(), `batch over a live duplicate (${dialect})`).toBe(409)
    expect((await withLiveDuplicate.json()).code).toBe('CONFLICT')
    expect(await memberIds(request, 'live'), `live after the refusal (${dialect})`).toEqual([ana])

    // WHEN: Cleo's two trashed records are restored together
    const betweenThemselves = await restoreAll([cleoFirst, cleoSecond])

    // THEN: the batch is refused too — the two would share an address once live
    expect(betweenThemselves.status(), `batch duplicating itself (${dialect})`).toBe(409)
    expect(await memberIds(request, 'trash'), `trash after both refusals (${dialect})`).toEqual(
      [oldAna, ben, cleoFirst, cleoSecond].toSorted()
    )

    // WHEN: Ben's record is restored on its own
    const alone = await restoreAll([ben])

    // THEN: it is restored — the refusals above were about the conflict (control)
    expect(alone.status(), `restoring Ben alone (${dialect})`).toBe(200)
    expect((await alone.json()).restored).toBe(1)
    expect(await memberIds(request, 'live'), `live after Ben's restore (${dialect})`).toEqual(
      [ana, ben].toSorted()
    )
  }
}

test.describe('US-RECORDS-API-SOFT-DELETE-RESTORE-RESTORE: Restore and Query', () => {
  test.describe('Restore Deleted Record', () => {
    test(
      'API-TABLES-RECORDS-RESTORE-001: should return 200 OK and clear deleted_at',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with a soft-deleted record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'Deleted Task', NOW())
        `)

        // Verify record is soft-deleted
        const beforeRestore = await executeQuery(`SELECT deleted_at FROM tasks WHERE id=1`)
        expect(beforeRestore.deleted_at).toBeTruthy()

        // WHEN: User restores the soft-deleted record
        const response = await request.post('/api/tables/1/records/1/restore', {})

        // THEN: Returns 200 OK
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.success).toBe(true)
        expect(data.record).toBeDefined()
        expect(data.record.id).toBe('1')

        // THEN: deleted_at is cleared (record is active again)
        const afterRestore = await executeQuery(`SELECT deleted_at FROM tasks WHERE id=1`)
        expect(afterRestore.deleted_at).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-002: should return 404 for non-existent record',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Table exists but record ID=9999 does not
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        await createAuthenticatedUser()

        // WHEN: User attempts to restore non-existent record
        const response = await request.post('/api/tables/2/records/9999/restore', {})

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-003: should return 400 for non-deleted record',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with an active (non-deleted) record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 3,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (id, title) VALUES (1, 'Active Task')
        `)

        // WHEN: User attempts to restore an already-active record
        const response = await request.post('/api/tables/3/records/1/restore', {})

        // THEN: Returns 400 Bad Request
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Record is not deleted')
        expect(data.code).toBe('VALIDATION_ERROR')
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-004: should return 401 Unauthorized',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery }) => {
        // GIVEN: An unauthenticated user with auth enabled
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 4,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'Deleted Task', NOW())
        `)

        // WHEN: User attempts to restore without auth token
        const response = await request.post('/api/tables/4/records/1/restore')

        // THEN: Returns 401 Unauthorized using the canonical envelope
        await expect401Unauthorized(response)

        // THEN: Record remains soft-deleted
        const result = await executeQuery(`SELECT deleted_at FROM tasks WHERE id=1`)
        expect(result.deleted_at).toBeTruthy()
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-005: should return 404 for viewer (S1)',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
        // GIVEN: A viewer user with read-only access
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 5,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        await createAuthenticatedViewer()
        await executeQuery(`
          INSERT INTO projects (id, name, deleted_at) VALUES (1, 'Deleted Project', NOW())
        `)

        // WHEN: Viewer attempts to restore a record
        const response = await request.post('/api/tables/5/records/1/restore', {})

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-006: should return 200 for member with delete permission',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: A member user with delete permission (same permissions as delete)
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 6,
              name: 'items',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        await createAuthenticatedMember()
        await executeQuery(`
          INSERT INTO items (id, name, deleted_at)
          VALUES (1, 'Deleted Item', NOW())
        `)

        // WHEN: Member restores a record
        const response = await request.post('/api/tables/6/records/1/restore', {})

        // THEN: Returns 200 OK
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.success).toBe(true)

        // THEN: Record is restored (deleted_at cleared)
        const result = await executeQuery(`SELECT deleted_at FROM items WHERE id=1`)
        expect(result.deleted_at).toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-007: should create activity log entry when record is restored',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Application with auth and activity logging configured
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 8,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'autonumber', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                { id: 3, name: 'status', type: 'single-line-text' },
                { id: 4, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        const { user } = await createAuthenticatedUser({ email: 'user@example.com' })

        await executeQuery(`
          INSERT INTO tasks (id, title, status, deleted_at)
          VALUES (1, 'Deleted Task', 'completed', NOW())
        `)

        // WHEN: User restores the soft-deleted record
        const response = await request.post('/api/tables/8/records/1/restore', {})

        expect(response.status()).toBe(200)

        // THEN: Activity log entry is created for restore action
        const logs = await executeQuery(`
          SELECT * FROM system.activity_logs
          WHERE table_name = 'tasks' AND action = 'restore' AND record_id = '1'
          ORDER BY created_at DESC
          LIMIT 1
        `)

        expect(logs.rows).toHaveLength(1)
        const log = logs.rows[0]
        expect(log.action).toBe('restore')
        expect(log.user_id).toBe(user.id)
        expect(log.table_id).toBe('1')
        expect(log.record_id).toBe('1')

        // The entry holds no field values: the restored row stayed in the table
        expect(log.changes?.after).toBeUndefined()
        expect(log.changes?.before).toBeUndefined()
        expect(JSON.stringify(log.changes ?? null)).not.toContain('Deleted Task')
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-008: should capture user_id who restored the record',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A user who will restore records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 9,
              name: 'items',
              fields: [
                { id: 1, name: 'id', type: 'autonumber', required: true },
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        const { user: authenticatedUser } = await createAuthenticatedUser({
          email: 'user@example.com',
        })

        await executeQuery(`
          INSERT INTO items (id, name, deleted_at)
          VALUES (1, 'Item A', NOW())
        `)

        // WHEN: User restores the record
        const response = await request.post('/api/tables/9/records/1/restore', {})

        expect(response.status()).toBe(200)

        // THEN: Activity log correctly attributes restore to the authenticated user
        const logs = await executeQuery(`
          SELECT user_id FROM system.activity_logs
          WHERE table_name = 'items' AND action = 'restore' AND record_id = '1'
          ORDER BY created_at DESC
          LIMIT 1
        `)

        expect(logs.rows[0].user_id).toBe(authenticatedUser.id)
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-009: a refused restore answers 404 on a table with row-level permissions and on one without',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: two tables that differ ONLY in whether they declare
        // `rowLevelPermissions`. That single difference routes the restore
        // request down two distinct authorization implementations — the
        // row-level guard (`enforceRestoreGate`) vs the canonical role check —
        // and both must answer a denial identically per S1 anti-enumeration.
        //
        // A MEMBER is the actor deliberately. When a permission key is unset
        // the default gate admits every role except `viewer`, so a viewer
        // would be denied whether or not `permissions.delete` is consulted and
        // this test would pass vacuously.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              // Unguarded path: no `rowLevelPermissions`.
              name: 'unguarded_tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
              permissions: { read: 'authenticated', delete: ['admin'] },
            },
            {
              id: 2,
              // Row-level-guarded path: declaring `rowLevelPermissions` is what
              // makes the guard resolve. The predicate itself is never reached
              // here — the delete role gate rejects first — so a scalar
              // `$currentUser.id` reference is enough to switch the path on.
              name: 'guarded_tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'owner_id', type: 'single-line-text' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
              permissions: { read: 'authenticated', delete: ['admin'] },
              rowLevelPermissions: {
                read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
              },
            },
          ],
        })

        await createAuthenticatedMember()
        await executeQuery(
          "INSERT INTO unguarded_tasks (id, title, deleted_at) VALUES (1, 'Deleted', NOW())"
        )
        await executeQuery(
          "INSERT INTO guarded_tasks (id, title, owner_id, deleted_at) VALUES (1, 'Deleted', 'someone-else', NOW())"
        )

        // WHEN: the member restores a row on the unguarded table
        const unguarded = await request.post('/api/tables/1/records/1/restore', {})

        // THEN: 404, never 403 — the permission boundary stays undiscoverable
        expect(unguarded.status()).toBe(404)
        expect((await unguarded.json()).code).toBe('NOT_FOUND')

        // WHEN: the same member restores a row on the row-level-guarded table
        const guarded = await request.post('/api/tables/2/records/1/restore', {})

        // THEN: the same 404, from the other implementation
        expect(guarded.status()).toBe(404)
        expect((await guarded.json()).code).toBe('NOT_FOUND')

        // THEN: neither row was restored. A 404 alone could be produced by an
        // unrelated miss; a still-set `deleted_at` proves no restore ran.
        const unguardedRow = await executeQuery(
          'SELECT deleted_at FROM unguarded_tasks WHERE id = 1'
        )
        expect(unguardedRow.rows[0].deleted_at).not.toBeNull()
        const guardedRow = await executeQuery('SELECT deleted_at FROM guarded_tasks WHERE id = 1')
        expect(guardedRow.rows[0].deleted_at).not.toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-010: should answer 409 naming the field when a restored record would share a unique value with a live record, and restore nothing, on both engines',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
        // GIVEN: a member's old record in the trash, and a live record holding her address
        // WHEN: the old record is restored
        // THEN: 409 naming the field, the old record still in the trash; once the
        // live record moves to another address, the restore goes through
        await expectRestoreOverALiveDuplicateRefused({
          startServerWithSchema,
          createAuthenticatedUser,
          request,
        })
      }
    )

    test(
      'API-TABLES-RECORDS-RESTORE-011: restoring a record whose unique value a live record the member may not read now holds answers the same 404 as a write out of her reach, and a reader still gets the 409 naming the field',
      { tag: ['@spec', '@domain:records'] },
      async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request }) => {
        // GIVEN: Alice's trashed member for Dana, whose address Bruno's live
        // member — out of her sight — now holds, and her trashed member for
        // Elena, whose address her own live member holds
        const { hiddenClash, visibleClash } = await bootOwnedDirectoryWithTrash({
          startServerWithSchema,
          createAuthenticatedMember,
          executeQuery,
          request,
        })
        // The refusal a write out of Alice's reach gets: an edit of Bruno's member
        const outOfReach = await request.patch('/api/tables/members/records/900', {
          data: { fields: { full_name: 'Dana O.' } },
        })
        expect(outOfReach.status()).toBe(404)

        // WHEN: Alice restores Dana's old member
        const hidden = await request.post(`/api/tables/members/records/${hiddenClash}/restore`, {})

        // THEN: the same refusal, body for body — no conflict, no field named
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(await outOfReach.json())
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)

        // AND: the old member is still in the trash
        const { rows } = await executeQuery(
          `SELECT deleted_at FROM members WHERE id = ${hiddenClash}`
        )
        expect(rows[0].deleted_at).not.toBeNull()

        // WHEN (control): she restores Elena's old member, whose clash she can read
        const visible = await request.post(
          `/api/tables/members/records/${visibleClash}/restore`,
          {}
        )

        // THEN: the conflict naming the field
        expect(visible.status()).toBe(409)
        const body = await visible.json()
        expect(body.code).toBe('CONFLICT')
        expect(body.message).toMatch(/\bemail\b/)
      }
    )
  })

  test.describe('Batch Restore Records', () => {
    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-001: returns 200 OK with array of restored records',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with soft-deleted records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (id, title, deleted_at) VALUES
            (1, 'Deleted Task 1', NOW()),
            (2, 'Deleted Task 2', NOW())
        `)

        // WHEN: Batch restore request is sent for both records
        const response = await request.post('/api/tables/1/records/batch/restore', {
          data: { ids: [1, 2] },
        })

        // THEN: Returns 200 with restored records
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.restored).toBe(2)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-002: restores all specified records in single transaction',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: Multiple soft-deleted records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (id, title, deleted_at) VALUES
            (1, 'Task 1', NOW()), (2, 'Task 2', NOW()), (3, 'Task 3', NOW())
        `)

        // WHEN: Batch restore is sent
        const response = await request.post('/api/tables/1/records/batch/restore', {
          data: { ids: [1, 2, 3] },
        })

        // THEN: All records are restored atomically
        expect(response.status()).toBe(200)
        const result = await executeQuery(
          'SELECT COUNT(*) as count FROM tasks WHERE deleted_at IS NULL'
        )
        expect(result.rows[0].count).toBe('3')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-003: returns 400 when any record ID is invalid',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A table
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // WHEN: Batch restore includes invalid record IDs
        const response = await request.post('/api/tables/1/records/batch/restore', {
          data: { ids: [9999, 8888] },
        })

        // THEN: Returns 400 or 404
        expect([400, 404]).toContain(response.status())
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-004: returns 401 when not authenticated',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: A table (no authentication)
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })

        // WHEN: Unauthenticated batch restore request is sent
        const response = await request.post('/api/tables/1/records/batch/restore', {
          data: { ids: [1] },
        })

        // THEN: Returns 401
        expect(response.status()).toBe(401)
      }
    )

    // GUARD: restore is gated by `permissions.delete` BY DESIGN. Restoring is the inverse of
    // soft-deleting, so both directions share one door: `handleBatchRestore`
    // (`src/presentation/api/tables/batch-routes.ts`) calls `hasDeletePermission`, exactly as the
    // single-record path does. A separate grant would let the two sides drift, leaving one a weaker
    // door onto the same operation.
    //
    // Two independent gates are deliberately removed so this cannot pass
    // vacuously: the row is REAL (an absent id 404s on its own —
    // BATCH-RESTORE-007), and the actor is a MEMBER rather than a viewer (a
    // viewer is denied by role defaults whatever `delete` says). What remains
    // is `delete: ['admin']` as the only thing that can produce the 404.
    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-005: returns 404 when user lacks the delete permission that governs restore (S1)',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedMember, executeQuery }) => {
        // GIVEN: A table restricting delete — and therefore restore — to admins
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
              permissions: { delete: ['admin'] },
            },
          ],
        })
        await createAuthenticatedMember()

        // GIVEN: A REAL soft-deleted row. Without it, `ids: [1]` names an absent
        // record and batch restore 404s on the missing row (BATCH-RESTORE-007) —
        // a second, independent gate that would make this assertion pass for a
        // reason unrelated to permissions. Seeding the row removes that gate so
        // the permission is the only thing left that can produce a 404.
        await executeQuery("INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'Deleted', NOW())")

        // WHEN: A member — denied delete, and so denied restore — attempts a
        // batch restore
        const response = await request.post('/api/tables/1/records/batch/restore', {
          data: { ids: [1] },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        expect(response.status()).toBe(404)

        // THEN: The row is still soft-deleted — a 404 with the row restored
        // anyway would mean the denial did not actually protect anything.
        const result = await executeQuery('SELECT deleted_at FROM tasks WHERE id = 1')
        expect(result.deleted_at).toBeTruthy()
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-006: skips records that are not deleted',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A mix of deleted and active records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (id, title, deleted_at) VALUES
            (1, 'Active', NULL), (2, 'Deleted', NOW())
        `)

        // WHEN: Batch restore includes both active and deleted IDs
        const response = await request.post('/api/tables/1/records/batch/restore', {
          data: { ids: [1, 2] },
        })

        // THEN: Only the deleted record is restored, active one is skipped
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.restored).toBe(1)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-007: returns 404 and rolls back when any record ID is missing',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: One soft-deleted record and one non-existent ID
        // Consistency note: mirrors BATCH-DELETE-002 (rollback-404 on mixed valid/invalid IDs).
        // Batch restore is atomic; partial success is not supported.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'Deleted', NOW())")

        // WHEN: Batch restore mixes a valid ID with a non-existent one
        const response = await request.post('/api/tables/1/records/batch/restore', {
          data: { ids: [1, 9999] },
        })

        // THEN: Returns 404 with the missing record ID
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.recordId).toBe(9999)

        // THEN: The valid record remains soft-deleted (transaction rolled back, nothing restored)
        const check = await executeQuery('SELECT deleted_at FROM tasks WHERE id = 1')
        expect(check.rows[0].deleted_at).not.toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-009: logs batch restore operation to activity history',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A soft-deleted record
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'Deleted', NOW())")

        // WHEN: Batch restore is performed
        await request.post('/api/tables/1/records/batch/restore', {
          data: { ids: [1] },
        })

        // THEN: Activity log records the restore operation
        const logs = await executeQuery(`
          SELECT COUNT(*) as count FROM system.activity_logs
          WHERE table_name = 'tasks' AND action = 'restore'
        `)
        expect(parseInt(logs.rows[0].count, 10)).toBeGreaterThanOrEqual(1)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-010: batch restore enforces the same delete permission as single-record restore',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedMember, executeQuery }) => {
        // GIVEN: a table whose delete permission is restricted to admins, and a
        // MEMBER actor. The member is the point of the test: when a permission
        // key is unset the default gate admits every role except `viewer`, so a
        // viewer is denied whether or not `permissions.delete` is consulted —
        // which is why a viewer-based test here would pass vacuously.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
              permissions: { read: 'authenticated', delete: ['admin'] },
            },
          ],
        })
        await createAuthenticatedMember()
        await executeQuery("INSERT INTO tasks (id, title, deleted_at) VALUES (1, 'Deleted', NOW())")

        // WHEN: the member restores the row through the single-record endpoint
        // THEN: denied. This is the control — it establishes that the member
        // genuinely lacks restore rights on this table.
        const single = await request.post('/api/tables/1/records/1/restore', {})
        expect(single.status()).toBe(404)

        // WHEN: the same member restores the same row through the batch endpoint
        const batch = await request.post('/api/tables/1/records/batch/restore', {
          data: { ids: [1] },
        })

        // THEN: denied identically. One endpoint must not be a weaker door onto
        // the same operation than the other.
        expect(batch.status()).toBe(404)

        // THEN: and the row is still soft-deleted. This assertion is the one
        // that cannot be satisfied by accident: a 404 could be returned for an
        // unrelated reason, whereas a cleared `deleted_at` would prove the
        // restore executed despite the denial.
        const check = await executeQuery('SELECT deleted_at FROM tasks WHERE id = 1')
        expect(check.rows[0].deleted_at).not.toBeNull()
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-012: should answer 409 and restore nothing of the batch when it would leave two live records sharing a unique value, on both engines',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
        // GIVEN: trashed records whose address a live record holds, or that share one
        // WHEN: they are restored in one batch
        // THEN: 409 and nothing of the batch restored; a batch with no conflict goes through
        await expectBatchRestoreOverADuplicateRefused({
          startServerWithSchema,
          createAuthenticatedUser,
          request,
        })
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-RESTORE-013: a batch restore one of whose records a live record the member may not read now clashes with answers the same 404 and restores nothing of the batch, and a reader still gets the 409',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request }) => {
        // GIVEN: the same directory — Dana's old member clashes with Bruno's live
        // one, out of Alice's sight; Elena's old member clashes with her own
        const { hiddenClash, visibleClash } = await bootOwnedDirectoryWithTrash({
          startServerWithSchema,
          createAuthenticatedMember,
          executeQuery,
          request,
        })
        const restoreAll = (ids: readonly string[]) =>
          request.post('/api/tables/members/records/batch/restore', {
            data: { ids: ids.map(Number) },
          })

        // WHEN: Alice restores Dana's old member in a batch
        const hidden = await restoreAll([hiddenClash])

        // THEN: the refusal a write out of her reach gets, and it stays in the trash
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
        const { rows } = await executeQuery(
          `SELECT deleted_at FROM members WHERE id = ${hiddenClash}`
        )
        expect(rows[0].deleted_at).not.toBeNull()

        // WHEN (control): she restores Elena's old member in a batch
        const visible = await restoreAll([visibleClash])

        // THEN: the conflict
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')
      }
    )
  })

  test.describe('Include Deleted Records in Query', () => {
    test(
      'API-TABLES-RECORDS-INCLUDE-DELETED-001: should exclude deleted records by default',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with mix of active and soft-deleted records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'content', type: 'long-text' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO documents (id, title, content, deleted_at) VALUES
            (1, 'Active Doc 1', 'Content 1', NULL),
            (2, 'Deleted Doc', 'Content 2', NOW()),
            (3, 'Active Doc 2', 'Content 3', NULL),
            (4, 'Another Deleted', 'Content 4', NOW()),
            (5, 'Active Doc 3', 'Content 5', NULL)
        `)

        // WHEN: User requests records without includeDeleted parameter
        const response = await request.get('/api/tables/1/records', {})

        // THEN: Returns 200 with only active records
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: Only 3 active records returned
        expect(data.records).toHaveLength(3)
        expect(data.pagination.total).toBe(3)

        // THEN: No soft-deleted records in response
        const ids = data.records.map((r: { id: string }) => r.id)
        expect(ids).toEqual(expect.arrayContaining(['1', '3', '5']))
        expect(ids).not.toContain('2')
        expect(ids).not.toContain('4')
      }
    )

    test(
      'API-TABLES-RECORDS-INCLUDE-DELETED-002: should include deleted with includeDeleted=true',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with mix of active and soft-deleted records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'notes',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO notes (id, title, deleted_at) VALUES
            (1, 'Note 1', NULL),
            (2, 'Note 2 (deleted)', NOW()),
            (3, 'Note 3', NULL)
        `)

        // WHEN: User requests records with includeDeleted=true
        const response = await request.get('/api/tables/2/records', {
          params: {
            includeDeleted: 'true',
          },
        })

        // THEN: Returns 200 with all records (including deleted)
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: All 3 records returned
        expect(data.records).toHaveLength(3)
        expect(data.pagination.total).toBe(3)

        // THEN: Deleted records have deleted_at populated
        const deletedRecord = data.records.find((r: { id: string }) => r.id === '2')
        expect(deletedRecord).toBeDefined()
        expect(deletedRecord.fields.deleted_at).toBeTruthy()
      }
    )

    test(
      'API-TABLES-RECORDS-INCLUDE-DELETED-003: should allow member to use includeDeleted',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Member user accessing records with includeDeleted
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 3,
              name: 'items',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedMember()
        await executeQuery(`
          INSERT INTO items (id, name, deleted_at) VALUES
            (1, 'Active Item', NULL),
            (2, 'Deleted Item', NOW())
        `)

        // WHEN: Member requests records with includeDeleted=true
        const response = await request.get('/api/tables/3/records', {
          params: {
            includeDeleted: 'true',
          },
        })

        // THEN: Returns 200 with all records (member can use includeDeleted)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.records).toHaveLength(2)

        // THEN: Both active and deleted records are returned
        const ids = data.records.map((r: { id: string }) => r.id)
        expect(ids).toContain('1')
        expect(ids).toContain('2')
      }
    )

    test(
      'API-TABLES-RECORDS-INCLUDE-DELETED-004: should correctly count deleted vs active in pagination',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with large dataset including deleted records
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 4,
              name: 'records',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'deleted_at', type: 'deleted-at' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        // Insert 30 active records and 20 deleted records
        const activeInserts = Array.from(
          { length: 30 },
          (_, i) => `(${i + 1}, 'Active ${i + 1}', NULL)`
        ).join(',')
        const deletedInserts = Array.from(
          { length: 20 },
          (_, i) => `(${i + 31}, 'Deleted ${i + 1}', NOW())`
        ).join(',')

        await executeQuery(`INSERT INTO records (id, name, deleted_at) VALUES ${activeInserts}`)
        await executeQuery(`INSERT INTO records (id, name, deleted_at) VALUES ${deletedInserts}`)

        // WHEN: User requests records without includeDeleted (default behavior)
        const defaultResponse = await request.get('/api/tables/4/records', {
          params: {
            limit: '10',
          },
        })

        // THEN: Pagination reflects only active records
        expect(defaultResponse.status()).toBe(200)
        const defaultData = await defaultResponse.json()
        expect(defaultData.records).toHaveLength(10)
        expect(defaultData.pagination.total).toBe(30) // Only active records counted

        // WHEN: User requests records with includeDeleted=true
        const includedResponse = await request.get('/api/tables/4/records', {
          params: {
            limit: '10',
            includeDeleted: 'true',
          },
        })

        // THEN: Pagination reflects all records
        expect(includedResponse.status()).toBe(200)
        const includedData = await includedResponse.json()
        expect(includedData.records).toHaveLength(10)
        expect(includedData.pagination.total).toBe(50) // All records counted
      }
    )
  })

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] schema (20 distinct sr_NNN tables, one per @spec). Each step
  // hits its own table via /api/tables/N/... and uses a distinct user email
  // (signOut() between fixture calls). @spec tests cover the identical
  // scenarios with their own per-test server.
  // ============================================================================
  test(
    'API-RECORDS-SOFT-DELETE-RESTORE-RESTORE-REGRESSION: developer can complete full restore, batch-restore and include-deleted query workflow',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      createAuthenticatedMember,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      executeQuery,
      request,
      signOut,
      startServerWithSchema,
    }) => {
      test.setTimeout(180_000)

      // Field-set constants reused across sr_NNN table definitions.
      const titleDeletedFields = [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'deleted_at', type: 'deleted-at' },
      ] as const
      const nameDeletedFields = [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'deleted_at', type: 'deleted-at' },
      ] as const
      const titleDeletedFieldsOptional = [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'deleted_at', type: 'deleted-at' },
      ] as const
      const nameDeletedFieldsOptional = [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'deleted_at', type: 'deleted-at' },
      ] as const

      await test.step('Setup: boot server with unioned tables schema covering all 20 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // SR-RESTORE-001: title required + deleted_at
              { id: 1, name: 'sr_001', fields: [...titleDeletedFields] },
              // SR-RESTORE-002: placeholder for non-existent record check
              { id: 2, name: 'sr_002', fields: [...titleDeletedFields] },
              // SR-RESTORE-003: non-deleted record
              { id: 3, name: 'sr_003', fields: [...titleDeletedFields] },
              // SR-RESTORE-004: unauthenticated
              { id: 4, name: 'sr_004', fields: [...titleDeletedFields] },
              // SR-RESTORE-005: viewer (read-only) - name field
              { id: 5, name: 'sr_005', fields: [...nameDeletedFields] },
              // SR-RESTORE-006: member with delete permission - name field
              { id: 6, name: 'sr_006', fields: [...nameDeletedFields] },
              // SR-RESTORE-007: activity log on restore - includes status
              {
                id: 7,
                name: 'sr_007',
                fields: [
                  { id: 1, name: 'id', type: 'autonumber', required: true },
                  { id: 2, name: 'title', type: 'single-line-text', required: true },
                  { id: 3, name: 'status', type: 'single-line-text' },
                  { id: 4, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SR-RESTORE-008: capture user_id who restored
              {
                id: 8,
                name: 'sr_008',
                fields: [
                  { id: 1, name: 'id', type: 'autonumber', required: true },
                  { id: 2, name: 'name', type: 'single-line-text', required: true },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SR-BATCH-RESTORE-001: 200 OK with array of restored records
              { id: 9, name: 'sr_009', fields: [...titleDeletedFieldsOptional] },
              // SR-BATCH-RESTORE-002: restore all in single transaction
              { id: 10, name: 'sr_010', fields: [...titleDeletedFieldsOptional] },
              // SR-BATCH-RESTORE-003: 400 when any record ID invalid
              { id: 11, name: 'sr_011', fields: [...titleDeletedFieldsOptional] },
              // SR-BATCH-RESTORE-004: 401 when not authenticated
              { id: 12, name: 'sr_012', fields: [...titleDeletedFieldsOptional] },
              // SR-BATCH-RESTORE-005: 404 with restricted permission
              {
                id: 13,
                name: 'sr_013',
                fields: [...titleDeletedFieldsOptional],
                // `delete` governs restore too: batch restore gates on the
                // delete permission (see `handleBatchRestore`). There is no
                // separate `restore` permission to declare.
                permissions: { delete: ['admin'] },
              },
              // SR-BATCH-RESTORE-006: skip records not deleted
              { id: 14, name: 'sr_014', fields: [...titleDeletedFieldsOptional] },
              // SR-BATCH-RESTORE-007: rollback 404 on missing record
              { id: 15, name: 'sr_015', fields: [...titleDeletedFieldsOptional] },
              // SR-BATCH-RESTORE-009: logs batch restore to activity history
              { id: 16, name: 'sr_016', fields: [...titleDeletedFieldsOptional] },
              // SR-INCLUDE-DELETED-001: exclude deleted by default
              {
                id: 17,
                name: 'sr_017',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'content', type: 'long-text' },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
              },
              // SR-INCLUDE-DELETED-002: include deleted with includeDeleted=true
              { id: 18, name: 'sr_018', fields: [...titleDeletedFields] },
              // SR-INCLUDE-DELETED-003: member can use includeDeleted
              { id: 19, name: 'sr_019', fields: [...nameDeletedFields] },
              // SR-INCLUDE-DELETED-004: pagination counts deleted vs active
              { id: 20, name: 'sr_020', fields: [...nameDeletedFieldsOptional] },
              // SR-RESTORE-009 / SR-BATCH-RESTORE-010: delete restricted to
              // admins, so a member is denied restore on both endpoints.
              {
                id: 21,
                name: 'sr_021',
                fields: [...titleDeletedFieldsOptional],
                permissions: { read: 'authenticated', delete: ['admin'] },
              },
              // SR-RESTORE-009: same permissions, but declaring
              // rowLevelPermissions routes restore through the row-level guard
              // instead of the canonical role check.
              {
                id: 22,
                name: 'sr_022',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'owner_id', type: 'single-line-text' },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' },
                ],
                permissions: { read: 'authenticated', delete: ['admin'] },
                rowLevelPermissions: {
                  read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
                },
              },
            ],
          },
          // Short rate-limit window so 20+ sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-RECORDS-RESTORE-001: return 200 OK and clear deleted_at', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table with a soft-deleted record
        await createAuthenticatedUser({ email: 'sr-001@example.com' })
        await executeQuery(`
          INSERT INTO sr_001 (id, title, deleted_at) VALUES (1, 'Deleted Task', NOW())
        `)

        // Verify record is soft-deleted
        const beforeRestore = await executeQuery(`SELECT deleted_at FROM sr_001 WHERE id=1`)
        expect(beforeRestore.deleted_at).toBeTruthy()

        // WHEN: User restores the soft-deleted record
        const response = await request.post('/api/tables/1/records/1/restore', {})

        // THEN: Returns 200 OK
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.success).toBe(true)
        expect(data.record).toBeDefined()
        expect(data.record.id).toBe('1')

        // THEN: deleted_at is cleared (record is active again)
        const afterRestore = await executeQuery(`SELECT deleted_at FROM sr_001 WHERE id=1`)
        expect(afterRestore.deleted_at).toBeNull()
      })

      await test.step('API-TABLES-RECORDS-RESTORE-002: return 404 for non-existent record', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table exists but record ID=9999 does not
        await createAuthenticatedUser({ email: 'sr-002@example.com' })

        // WHEN: User attempts to restore non-existent record
        const response = await request.post('/api/tables/2/records/9999/restore', {})

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-RESTORE-003: return 400 for non-deleted record', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table with an active (non-deleted) record
        await createAuthenticatedUser({ email: 'sr-003@example.com' })
        await executeQuery(`
          INSERT INTO sr_003 (id, title) VALUES (1, 'Active Task')
        `)

        // WHEN: User attempts to restore an already-active record
        const response = await request.post('/api/tables/3/records/1/restore', {})

        // THEN: Returns 400 Bad Request
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Record is not deleted')
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-RESTORE-004: return 401 Unauthorized', async () => {
        await signOut().catch(() => {})
        // GIVEN: An unauthenticated user with auth enabled
        await executeQuery(`
          INSERT INTO sr_004 (id, title, deleted_at) VALUES (1, 'Deleted Task', NOW())
        `)

        // WHEN: User attempts to restore without auth token
        const response = await request.post('/api/tables/4/records/1/restore')

        // THEN: Returns 401 Unauthorized using the canonical envelope
        await expect401Unauthorized(response)

        // THEN: Record remains soft-deleted
        const result = await executeQuery(`SELECT deleted_at FROM sr_004 WHERE id=1`)
        expect(result.deleted_at).toBeTruthy()
      })

      await test.step('API-TABLES-RECORDS-RESTORE-005: return 404 for viewer (S1)', async () => {
        await signOut().catch(() => {})
        // GIVEN: A viewer user with read-only access
        await createAuthenticatedViewer({ email: 'sr-005-viewer@example.com' })
        await executeQuery(`
          INSERT INTO sr_005 (id, name, deleted_at) VALUES (1, 'Deleted Project', NOW())
        `)

        // WHEN: Viewer attempts to restore a record
        const response = await request.post('/api/tables/5/records/1/restore', {})

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-RESTORE-006: return 200 for member with delete permission', async () => {
        await signOut().catch(() => {})
        // GIVEN: A member user with delete permission (same permissions as delete)
        await createAuthenticatedMember({ email: 'sr-006-member@example.com' })
        await executeQuery(`
          INSERT INTO sr_006 (id, name, deleted_at)
          VALUES (1, 'Deleted Item', NOW())
        `)

        // WHEN: Member restores a record
        const response = await request.post('/api/tables/6/records/1/restore', {})

        // THEN: Returns 200 OK
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.success).toBe(true)

        // THEN: Record is restored (deleted_at cleared)
        const result = await executeQuery(`SELECT deleted_at FROM sr_006 WHERE id=1`)
        expect(result.deleted_at).toBeNull()
      })

      await test.step('API-TABLES-RECORDS-RESTORE-007: create activity log entry when record is restored', async () => {
        await signOut().catch(() => {})
        // GIVEN: Application with auth and activity logging configured
        const { user } = await createAuthenticatedUser({ email: 'sr-007@example.com' })

        await executeQuery(`
          INSERT INTO sr_007 (id, title, status, deleted_at)
          VALUES (1, 'Deleted Task', 'completed', NOW())
        `)

        // WHEN: User restores the soft-deleted record
        const response = await request.post('/api/tables/7/records/1/restore', {})

        expect(response.status()).toBe(200)

        // THEN: Activity log entry is created for restore action
        const logs = await executeQuery(`
          SELECT * FROM system.activity_logs
          WHERE table_name = 'sr_007' AND action = 'restore' AND record_id = '1'
          ORDER BY created_at DESC
          LIMIT 1
        `)

        expect(logs.rows).toHaveLength(1)
        const log = logs.rows[0]
        expect(log.action).toBe('restore')
        expect(log.user_id).toBe(user.id)
        expect(typeof log.table_id).toBe('string')
        expect(log.record_id).toBe('1')

        // The entry holds no field values: the restored row stayed in the table
        expect(log.changes?.after).toBeUndefined()
        expect(log.changes?.before).toBeUndefined()
        expect(JSON.stringify(log.changes ?? null)).not.toContain('Deleted Task')
      })

      await test.step('API-TABLES-RECORDS-RESTORE-008: capture user_id who restored the record', async () => {
        await signOut().catch(() => {})
        // GIVEN: A user who will restore records
        const { user: authenticatedUser } = await createAuthenticatedUser({
          email: 'sr-008@example.com',
        })

        await executeQuery(`
          INSERT INTO sr_008 (id, name, deleted_at)
          VALUES (1, 'Item A', NOW())
        `)

        // WHEN: User restores the record
        const response = await request.post('/api/tables/8/records/1/restore', {})

        expect(response.status()).toBe(200)

        // THEN: Activity log correctly attributes restore to the authenticated user
        const logs = await executeQuery(`
          SELECT user_id FROM system.activity_logs
          WHERE table_name = 'sr_008' AND action = 'restore' AND record_id = '1'
          ORDER BY created_at DESC
          LIMIT 1
        `)

        expect(logs.rows[0].user_id).toBe(authenticatedUser.id)
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-001: returns 200 OK with array of restored records', async () => {
        await signOut().catch(() => {})
        // GIVEN: A table with soft-deleted records
        await createAuthenticatedUser({ email: 'sr-br-001@example.com' })
        await executeQuery(`
          INSERT INTO sr_009 (id, title, deleted_at) VALUES
            (1, 'Deleted Task 1', NOW()),
            (2, 'Deleted Task 2', NOW())
        `)

        // WHEN: Batch restore request is sent for both records
        const response = await request.post('/api/tables/9/records/batch/restore', {
          data: { ids: [1, 2] },
        })

        // THEN: Returns 200 with restored records
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.restored).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-002: restores all specified records in single transaction', async () => {
        await signOut().catch(() => {})
        // GIVEN: Multiple soft-deleted records
        await createAuthenticatedUser({ email: 'sr-br-002@example.com' })
        await executeQuery(`
          INSERT INTO sr_010 (id, title, deleted_at) VALUES
            (1, 'Task 1', NOW()), (2, 'Task 2', NOW()), (3, 'Task 3', NOW())
        `)

        // WHEN: Batch restore is sent
        const response = await request.post('/api/tables/10/records/batch/restore', {
          data: { ids: [1, 2, 3] },
        })

        // THEN: All records are restored atomically
        expect(response.status()).toBe(200)
        const result = await executeQuery(
          'SELECT COUNT(*) as count FROM sr_010 WHERE deleted_at IS NULL'
        )
        expect(result.rows[0].count).toBe('3')
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-003: returns 400 when any record ID is invalid', async () => {
        await signOut().catch(() => {})
        // GIVEN: A table
        await createAuthenticatedUser({ email: 'sr-br-003@example.com' })

        // WHEN: Batch restore includes invalid record IDs
        const response = await request.post('/api/tables/11/records/batch/restore', {
          data: { ids: [9999, 8888] },
        })

        // THEN: Returns 400 or 404
        expect([400, 404]).toContain(response.status())
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-004: returns 401 when not authenticated', async () => {
        await signOut().catch(() => {})
        // GIVEN: A table (no authentication)

        // WHEN: Unauthenticated batch restore request is sent
        const response = await request.post('/api/tables/12/records/batch/restore', {
          data: { ids: [1] },
        })

        // THEN: Returns 401
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-005: batch restore denies a role excluded from the delete permission (S1)', async () => {
        await signOut().catch(() => {})
        // GIVEN: sr_013 restricts `delete` to admins — the permission batch
        // restore actually gates on (`handleBatchRestore` -> hasDeletePermission).
        //
        // NOTE: a MEMBER, not a viewer. Viewers are denied by the default
        // whenever `delete` is unset, so a viewer-based assertion here would
        // pass with no permissions block at all and prove nothing. Members are
        // granted by that default, so this 404 can only come from the declared
        // `delete: ['admin']`. There is no separate `restore` permission: both
        // directions of soft-delete share one door by design.
        await createAuthenticatedMember({ email: 'sr-br-005-member@example.com' })

        // GIVEN: A REAL soft-deleted row. Without it the request would 404 on the
        // missing record instead — a second gate that would let this assertion
        // pass with the permission check removed entirely.
        await executeQuery(
          "INSERT INTO sr_013 (id, title, deleted_at) VALUES (1, 'Deleted', NOW())"
        )

        // WHEN: A member excluded from `delete` attempts batch restore
        const response = await request.post('/api/tables/13/records/batch/restore', {
          data: { ids: [1] },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        expect(response.status()).toBe(404)

        // THEN: The row is still soft-deleted — the denial actually protected it
        const stillDeleted = await executeQuery('SELECT deleted_at FROM sr_013 WHERE id = 1')
        expect(stillDeleted.deleted_at).toBeTruthy()
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-006: skips records that are not deleted', async () => {
        await signOut().catch(() => {})
        // GIVEN: A mix of deleted and active records
        await createAuthenticatedUser({ email: 'sr-br-006@example.com' })
        await executeQuery(`
          INSERT INTO sr_014 (id, title, deleted_at) VALUES
            (1, 'Active', NULL), (2, 'Deleted', NOW())
        `)

        // WHEN: Batch restore includes both active and deleted IDs
        const response = await request.post('/api/tables/14/records/batch/restore', {
          data: { ids: [1, 2] },
        })

        // THEN: Only the deleted record is restored, active one is skipped
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.restored).toBe(1)
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-007: returns 404 and rolls back when any record ID is ...', async () => {
        await signOut().catch(() => {})
        // GIVEN: One soft-deleted record and one non-existent ID
        // Consistency note: mirrors BATCH-DELETE-002 (rollback-404 on mixed valid/invalid IDs).
        // Batch restore is atomic; partial success is not supported.
        await createAuthenticatedUser({ email: 'sr-br-007@example.com' })
        await executeQuery(
          "INSERT INTO sr_015 (id, title, deleted_at) VALUES (1, 'Deleted', NOW())"
        )

        // WHEN: Batch restore mixes a valid ID with a non-existent one
        const response = await request.post('/api/tables/15/records/batch/restore', {
          data: { ids: [1, 9999] },
        })

        // THEN: Returns 404 with the missing record ID
        expect(response.status()).toBe(404)
        const data = await response.json()
        expect(data.recordId).toBe(9999)

        // THEN: The valid record remains soft-deleted (transaction rolled back, nothing restored)
        const check = await executeQuery('SELECT deleted_at FROM sr_015 WHERE id = 1')
        expect(check.rows[0].deleted_at).not.toBeNull()
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-009: logs batch restore operation to activity history', async () => {
        await signOut().catch(() => {})
        // GIVEN: A soft-deleted record
        await createAuthenticatedUser({ email: 'sr-br-009@example.com' })
        await executeQuery(
          "INSERT INTO sr_016 (id, title, deleted_at) VALUES (1, 'Deleted', NOW())"
        )

        // WHEN: Batch restore is performed
        await request.post('/api/tables/16/records/batch/restore', {
          data: { ids: [1] },
        })

        // THEN: Activity log records the restore operation
        const logs = await executeQuery(`
          SELECT COUNT(*) as count FROM system.activity_logs
          WHERE table_name = 'sr_016' AND action = 'restore'
        `)
        expect(parseInt(logs.rows[0].count, 10)).toBeGreaterThanOrEqual(1)
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-010: batch restore enforces the same delete permission as single-record restore', async () => {
        await signOut().catch(() => {})
        // GIVEN: delete is admin-only and the actor is a MEMBER — a viewer
        // would be denied by the unset-permission default regardless, so it
        // could not tell an enforced gate from a bypassed one.
        await createAuthenticatedMember({ email: 'sr-br-010@example.com' })
        await executeQuery(
          "INSERT INTO sr_021 (id, title, deleted_at) VALUES (1, 'Deleted', NOW())"
        )

        // WHEN/THEN: single-record restore is denied (control)
        const single = await request.post('/api/tables/21/records/1/restore', {})
        expect(single.status()).toBe(404)

        // WHEN/THEN: the batch endpoint denies identically
        const batch = await request.post('/api/tables/21/records/batch/restore', {
          data: { ids: [1] },
        })
        expect(batch.status()).toBe(404)

        // THEN: the row is still soft-deleted — the un-fakeable assertion
        const check = await executeQuery('SELECT deleted_at FROM sr_021 WHERE id = 1')
        expect(check.rows[0].deleted_at).not.toBeNull()
      })

      await test.step('API-TABLES-RECORDS-RESTORE-009: a refused restore answers 404 on a table with row-level permissions and on one without', async () => {
        await signOut().catch(() => {})
        // GIVEN: two tables differing only in whether rowLevelPermissions is
        // declared — which routes restore down two distinct authorization
        // implementations that must answer a denial identically.
        await createAuthenticatedMember({ email: 'sr-009@example.com' })
        await executeQuery(
          "INSERT INTO sr_022 (id, title, owner_id, deleted_at) VALUES (1, 'Deleted', 'someone-else', NOW())"
        )

        // WHEN/THEN: unguarded path denies with 404, never 403
        const unguarded = await request.post('/api/tables/21/records/1/restore', {})
        expect(unguarded.status()).toBe(404)
        expect((await unguarded.json()).code).toBe('NOT_FOUND')

        // WHEN/THEN: row-level-guarded path returns the same 404
        const guarded = await request.post('/api/tables/22/records/1/restore', {})
        expect(guarded.status()).toBe(404)
        expect((await guarded.json()).code).toBe('NOT_FOUND')

        // THEN: the guarded row was not restored
        const check = await executeQuery('SELECT deleted_at FROM sr_022 WHERE id = 1')
        expect(check.rows[0].deleted_at).not.toBeNull()
      })

      await test.step('API-TABLES-RECORDS-INCLUDE-DELETED-001: exclude deleted records by default', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table with mix of active and soft-deleted records
        await createAuthenticatedUser({ email: 'sr-id-001@example.com' })
        await executeQuery(`
          INSERT INTO sr_017 (id, title, content, deleted_at) VALUES
            (1, 'Active Doc 1', 'Content 1', NULL),
            (2, 'Deleted Doc', 'Content 2', NOW()),
            (3, 'Active Doc 2', 'Content 3', NULL),
            (4, 'Another Deleted', 'Content 4', NOW()),
            (5, 'Active Doc 3', 'Content 5', NULL)
        `)

        // WHEN: User requests records without includeDeleted parameter
        const response = await request.get('/api/tables/17/records', {})

        // THEN: Returns 200 with only active records
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: Only 3 active records returned
        expect(data.records).toHaveLength(3)
        expect(data.pagination.total).toBe(3)

        // THEN: No soft-deleted records in response
        const ids = data.records.map((r: { id: string }) => r.id)
        expect(ids).toEqual(expect.arrayContaining(['1', '3', '5']))
        expect(ids).not.toContain('2')
        expect(ids).not.toContain('4')
      })

      await test.step('API-TABLES-RECORDS-INCLUDE-DELETED-002: include deleted with includeDeleted=true', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table with mix of active and soft-deleted records
        await createAuthenticatedUser({ email: 'sr-id-002@example.com' })
        await executeQuery(`
          INSERT INTO sr_018 (id, title, deleted_at) VALUES
            (1, 'Note 1', NULL),
            (2, 'Note 2 (deleted)', NOW()),
            (3, 'Note 3', NULL)
        `)

        // WHEN: User requests records with includeDeleted=true
        const response = await request.get('/api/tables/18/records', {
          params: {
            includeDeleted: 'true',
          },
        })

        // THEN: Returns 200 with all records (including deleted)
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: All 3 records returned
        expect(data.records).toHaveLength(3)
        expect(data.pagination.total).toBe(3)

        // THEN: Deleted records have deleted_at populated
        const deletedRecord = data.records.find((r: { id: string }) => r.id === '2')
        expect(deletedRecord).toBeDefined()
        expect(deletedRecord.fields.deleted_at).toBeTruthy()
      })

      await test.step('API-TABLES-RECORDS-INCLUDE-DELETED-003: allow member to use includeDeleted', async () => {
        await signOut().catch(() => {})
        // GIVEN: Member user accessing records with includeDeleted
        await createAuthenticatedMember({ email: 'sr-id-003-member@example.com' })
        await executeQuery(`
          INSERT INTO sr_019 (id, name, deleted_at) VALUES
            (1, 'Active Item', NULL),
            (2, 'Deleted Item', NOW())
        `)

        // WHEN: Member requests records with includeDeleted=true
        const response = await request.get('/api/tables/19/records', {
          params: {
            includeDeleted: 'true',
          },
        })

        // THEN: Returns 200 with all records (member can use includeDeleted)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.records).toHaveLength(2)

        // THEN: Both active and deleted records are returned
        const ids = data.records.map((r: { id: string }) => r.id)
        expect(ids).toContain('1')
        expect(ids).toContain('2')
      })

      await test.step('API-TABLES-RECORDS-INCLUDE-DELETED-004: correctly count deleted vs active in pagination', async () => {
        await signOut().catch(() => {})
        // GIVEN: Table with large dataset including deleted records
        await createAuthenticatedUser({ email: 'sr-id-004@example.com' })

        // Insert 30 active records and 20 deleted records
        const activeInserts = Array.from(
          { length: 30 },
          (_, i) => `(${i + 1}, 'Active ${i + 1}', NULL)`
        ).join(',')
        const deletedInserts = Array.from(
          { length: 20 },
          (_, i) => `(${i + 31}, 'Deleted ${i + 1}', NOW())`
        ).join(',')

        await executeQuery(`INSERT INTO sr_020 (id, name, deleted_at) VALUES ${activeInserts}`)
        await executeQuery(`INSERT INTO sr_020 (id, name, deleted_at) VALUES ${deletedInserts}`)

        // WHEN: User requests records without includeDeleted (default behavior)
        const defaultResponse = await request.get('/api/tables/20/records', {
          params: {
            limit: '10',
          },
        })

        // THEN: Pagination reflects only active records
        expect(defaultResponse.status()).toBe(200)
        const defaultData = await defaultResponse.json()
        expect(defaultData.records).toHaveLength(10)
        expect(defaultData.pagination.total).toBe(30) // Only active records counted

        // WHEN: User requests records with includeDeleted=true
        const includedResponse = await request.get('/api/tables/20/records', {
          params: {
            limit: '10',
            includeDeleted: 'true',
          },
        })

        // THEN: Pagination reflects all records
        expect(includedResponse.status()).toBe(200)
        const includedData = await includedResponse.json()
        expect(includedData.records).toHaveLength(10)
        expect(includedData.pagination.total).toBe(50) // All records counted
      })

      await test.step('API-RECORDS-SOFT-DELETE-RESTORE-RESTORE-REGRESSION-2 + API-TABLES-RECORDS-RESTORE-010: a restore over a live duplicate answers 409, on both engines', async () => {
        await expectRestoreOverALiveDuplicateRefused({
          startServerWithSchema,
          createAuthenticatedUser,
          request,
        })
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-012: a batch restore leaving a duplicate answers 409, on both engines', async () => {
        await expectBatchRestoreOverADuplicateRefused({
          startServerWithSchema,
          createAuthenticatedUser,
          request,
        })
      })

      const owned = { hiddenClash: '', visibleClash: '' }
      const restoreAll = (ids: readonly string[]) =>
        request.post('/api/tables/members/records/batch/restore', {
          data: { ids: ids.map(Number) },
        })

      await test.step('API-TABLES-RECORDS-RESTORE-011: a restore over a live member the coordinator may not read answers the out-of-reach 404, a reader still gets the 409 naming the field', async () => {
        Object.assign(
          owned,
          await bootOwnedDirectoryWithTrash({
            startServerWithSchema,
            createAuthenticatedMember,
            executeQuery,
            request,
          })
        )
        const outOfReach = await request.patch('/api/tables/members/records/900', {
          data: { fields: { full_name: 'Dana O.' } },
        })
        expect(outOfReach.status()).toBe(404)

        const hidden = await request.post(
          `/api/tables/members/records/${owned.hiddenClash}/restore`,
          {}
        )
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(await outOfReach.json())
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
        const { rows } = await executeQuery(
          `SELECT deleted_at FROM members WHERE id = ${owned.hiddenClash}`
        )
        expect(rows[0].deleted_at).not.toBeNull()

        const visible = await request.post(
          `/api/tables/members/records/${owned.visibleClash}/restore`,
          {}
        )
        expect(visible.status()).toBe(409)
        const body = await visible.json()
        expect(body.code).toBe('CONFLICT')
        expect(body.message).toMatch(/\bemail\b/)
      })

      await test.step('API-TABLES-RECORDS-BATCH-RESTORE-013: a batch restore clashing with a live member the coordinator may not read answers the 404 and restores nothing', async () => {
        const hidden = await restoreAll([owned.hiddenClash])
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
        const { rows } = await executeQuery(
          `SELECT deleted_at FROM members WHERE id = ${owned.hiddenClash}`
        )
        expect(rows[0].deleted_at).not.toBeNull()

        const visible = await restoreAll([owned.visibleClash])
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')
      })
    }
  )
})
