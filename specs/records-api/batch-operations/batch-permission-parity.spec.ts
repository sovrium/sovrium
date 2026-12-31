/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  PARITY_CALLERS,
  PARITY_DESK_APP,
  askEveryParityCaller,
  enrolParityCast,
  signInAsParityCaller,
  withdrawRemovedCaller,
} from '@/specs/fixtures/effective-roles-parity'
import type { AuthResult, ExecuteQueryFn, SignInData, SignUpData } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for batch-create permission parity with the single-record path
 *
 * Sibling of batch-write-parity-and-constraint-handling.spec.ts, which owns the
 * guarantee that routing a write through the BATCH path does not change what
 * the single-record path would have done. That file covers the VALUE written,
 * the id handed back and the status returned. This one covers the seam that
 * decides whether the write happens at all: AUTHORIZATION.
 *
 * THE CONTRACT
 * ------------
 * The batch guards resolve permissions exactly as the single-record guards do:
 * `permissions.inherit` is resolved against the app's tables, and a `group:`
 * entry is matched against the caller's effective roles.
 *
 * ASSERTING ON EFFECTS
 * --------------------
 * A status code alone cannot tell "denied" from "denied after writing". Each
 * test therefore reads the TABLE back through `executeQuery` after the batch
 * attempt. That row count is the assertion that actually matters.
 *
 * FALSIFIABILITY
 * --------------
 * Each test drives the SINGLE-record path first and asserts it behaves
 * correctly. That is the positive control: it proves the config really does
 * express the permission under test, so a batch-path failure is a parity
 * break rather than a mis-specified fixture. Without it, -024 would pass against an engine where
 * `create: ['admin']` denied everyone everywhere.
 *
 * DIALECT
 * -------
 * Not parameterised. The guard is pure domain logic over the config object and
 * never reaches SQL, so a second engine would exercise identical code.
 */

/** Resolve a Better Auth team id by name — group membership plumbing. */
async function getTeamId(request: APIRequestContext, name: string): Promise<string> {
  const res = await request.get('/api/auth/organization/list-teams')
  const { teams } = await res.json()
  return teams.find((t: { name: string }) => t.name === name)?.id
}

/**
 * `orders` declares ONLY `inherit`, pointing at a parent that admits admin
 * alone: the block says nothing of its own, so its rule is the parent's.
 */
const inheritanceSchema = {
  name: 'batch-perm-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'orders_base',
      fields: [
        { id: 1, name: 'id', type: 'integer' as const, required: true },
        { id: 2, name: 'reference', type: 'single-line-text' as const },
      ],
      primaryKey: { type: 'composite' as const, fields: ['id'] },
      permissions: { read: 'all' as const, create: ['admin'] },
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        { id: 1, name: 'id', type: 'integer' as const, required: true },
        { id: 2, name: 'reference', type: 'single-line-text' as const },
      ],
      primaryKey: { type: 'composite' as const, fields: ['id'] },
      permissions: { inherit: 'orders_base' },
    },
  ],
}

/** `campaigns` admits admin plus one GROUP — never a bare role name. */
const groupSchema = {
  name: 'batch-group-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    groups: [{ name: 'marketing' }],
  },
  tables: [
    {
      id: 1,
      name: 'campaigns',
      fields: [
        { id: 1, name: 'id', type: 'integer' as const, required: true },
        { id: 2, name: 'title', type: 'single-line-text' as const, required: true },
      ],
      primaryKey: { type: 'composite' as const, fields: ['id'] },
      permissions: { read: 'all' as const, create: ['admin', 'group:marketing'] },
    },
  ],
}

/**
 * `shipments` admits admin plus one GROUP for BOTH update and delete — never a
 * bare role, so only the group overlay can satisfy either gate.
 *
 * NO `rowLevelPermissions`, and that omission is LOAD-BEARING.
 * `resolveGuardForTable` returns `undefined` the moment a table declares none
 * (`row-level-guard.ts:148`), and every gate under test here is the `else`
 * branch of `if (guard)`. A table WITH row-level scoping takes the row-level
 * guard instead and never reaches the call under test — so adding `rowLevelPermissions` to this
 * fixture would move -013 and -018 onto a different gate, whose `group:` handling is pinned by
 * APP-TABLES-TABLE-PERMISSIONS-029 to -031.
 */
const groupMutationSchema = {
  name: 'batch-group-mutation-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    groups: [{ name: 'ops' }],
  },
  tables: [
    {
      id: 1,
      name: 'shipments',
      fields: [
        { id: 1, name: 'id', type: 'integer' as const, required: true },
        { id: 2, name: 'status', type: 'single-line-text' as const, required: true },
      ],
      primaryKey: { type: 'composite' as const, fields: ['id'] },
      permissions: {
        read: 'all' as const,
        update: ['admin', 'group:ops'],
        delete: ['admin', 'group:ops'],
      },
    },
  ],
}

/**
 * The @regression schema of both @spec configs, booted ONCE.
 *
 * It cannot simply reboot with `inheritanceSchema` then `groupSchema`: table
 * identity is positional/by-id, so id 1 would change from `orders_base`
 * {id, reference} to `campaigns` {id, title} on the second boot. The migrator
 * reads that as a rename plus a destructive drop of `reference` and refuses to
 * start. Merging into one additive schema — ids 1 and 2 unchanged, `campaigns`
 * taking a fresh id 3 — keeps both steps exercising exactly the permission
 * shapes their @spec siblings do.
 */
const parityRegressionSchema = {
  name: 'batch-parity-regression-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    groups: [{ name: 'marketing' }],
  },
  tables: [
    ...inheritanceSchema.tables,
    {
      id: 3,
      name: 'campaigns',
      fields: [
        { id: 1, name: 'id', type: 'integer' as const, required: true },
        { id: 2, name: 'title', type: 'single-line-text' as const, required: true },
      ],
      primaryKey: { type: 'composite' as const, fields: ['id'] },
      permissions: { read: 'all' as const, create: ['admin', 'group:marketing'] },
    },
  ],
}

test.describe('US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: Batch permission parity', () => {
  test(
    'API-TABLES-RECORDS-BATCH-POST-024: batch create resolves inherited permissions exactly as the single-record path does',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: `orders` inherits from `orders_base`, which admits admin only.
      // A member therefore has no create rights on `orders` by any route.
      await startServerWithSchema(inheritanceSchema)
      await createAuthenticatedMember({ email: 'member@example.com' })

      // POSITIVE CONTROL: the single-record path resolves the inheritance and
      // refuses. If this ever returns 2xx the fixture no longer expresses the
      // permission under test and the batch assertion below proves nothing.
      const single = await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-SINGLE' } },
      })
      expect(single.status()).toBeGreaterThanOrEqual(400)

      // WHEN: the same member routes the same write through the BATCH path.
      const batch = await request.post('/api/tables/orders/records/batch', {
        data: { records: [{ fields: { reference: 'ORD-BATCH-1' } }] },
      })

      // THEN: the two paths agree: the batch resolves the `inherit` block as the
      // single-record path does.
      expect(batch.status()).toBe(single.status())

      // THEN — THE EFFECT THAT MATTERS: nothing was written. A guard that
      // returned the right status after inserting would still be a breach,
      // and only this assertion can tell the two apart.
      const rows = await executeQuery(`SELECT reference FROM orders`)
      expect(rows.rowCount).toBe(0)
    }
  )

  // The batch-create gate resolves the caller's effective roles (`hasCreatePermissionForRoles`), so
  // a `group:` entry matches. The delete and update gates are asserted at -013 and -018 below.
  test(
    'API-TABLES-RECORDS-BATCH-POST-025: batch create honours a group: grant exactly as the single-record path does',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: `campaigns` admits `group:marketing`, and a plain member who
      // belongs to that group.
      await startServerWithSchema(groupSchema)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'marketer@example.com',
        password: 'Pass123!',
        name: 'Marketer',
      })

      // Team management is an administrator's act, and the shared request
      // session is currently the just-created marketer.
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teamId = await getTeamId(request, 'marketing')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      await signIn({ email: 'marketer@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the single-record path honours the group grant. This
      // proves membership really took effect, so a batch failure below is the
      // batch guard's fault and not a broken group fixture.
      const single = await request.post('/api/tables/campaigns/records', {
        data: { fields: { title: 'Q4 Single' } },
      })
      expect(single.status()).toBe(201)

      // WHEN: the same group member routes a write through the BATCH path.
      const batch = await request.post('/api/tables/campaigns/records/batch', {
        data: { records: [{ fields: { title: 'Q4 Batch' } }] },
      })

      // THEN: the group grant applies on both paths: the batch guard reads the
      // `effectiveRoles` set carrying `group:marketing`, as the single create does.
      expect(batch.status()).toBe(201)

      // THEN — THE EFFECT: both writes are on disk. Asserting the row the
      // BATCH path was supposed to write, by name, is what distinguishes
      // "the batch succeeded" from "the single-record write is the only row
      // here and the status was a lie".
      const rows = await executeQuery(`SELECT title FROM campaigns ORDER BY title`)
      expect(rows.rowCount).toBe(2)
      expect(rows.rows.map((r) => r['title'])).toEqual(['Q4 Batch', 'Q4 Single'])
    }
  )

  /**
   * PINS: the `canonicalCheck` handed to `resolveBatchMutationAuth` for `op: 'delete'`, serving
   * BOTH `DELETE /records/batch` and `POST /records/batch/delete`.
   *
   * Pins the `group:` half: the gate resolves the caller's effective roles
   * (`buildEffectiveRoles` in `batch-routes.ts`), as DEC-096 decides for every
   * records-API door.
   */
  test(
    'API-TABLES-RECORDS-BATCH-DELETE-013: batch delete honours a group: grant exactly as the group-aware gates do',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: `shipments` admits `group:ops` for update AND delete, and a
      // plain member who belongs to that group.
      await startServerWithSchema(groupMutationSchema)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })

      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teamId = await getTeamId(request, 'ops')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      await executeQuery("INSERT INTO shipments (id, status) VALUES (1, 'pending')")
      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL — and deliberately NOT the single-record DELETE.
      // The single-record PATCH is a different gate that reads the same group grant, so a 200 here
      // proves the membership really took effect and the `group:` overlay is live on this request.
      const control = await request.patch('/api/tables/shipments/records/1', {
        data: { fields: { status: 'checked' } },
      })
      expect(control.status()).toBe(200)

      // WHEN: the same group member routes a delete through the BATCH path.
      const batch = await request.post('/api/tables/shipments/records/batch/delete', {
        data: { ids: [1] },
      })

      // THEN: the group grant applies here too.
      expect(batch.status()).toBe(200)

      // THEN — THE EFFECT: the record is gone from the LIVE table.
      //
      // Batch delete SOFT-deletes unless the request body carries `permanent: true`
      // (`batch-delete.ts` -> `executeDeleteQuery`, which stamps `deleted_at` when the table has
      // the column), so the raw row always survives. A raw row count therefore measures the delete
      // SEMANTICS, not the grant: an ADMIN running the identical batch delete leaves the row behind
      // too. The live-record read is the oracle that actually separates "deleted" from "200 and
      // nothing happened", and it is the one the single-record sibling
      // APP-TABLES-TABLE-PERMISSIONS-022 uses.
      //
      // It does not send `permanent: true`: a permanent delete is an admin's on every path (-015),
      // and this spec's subject is the group grant.
      const live = await request.get('/api/tables/shipments/records')
      expect(((await live.json()) as { records: unknown[] }).records).toHaveLength(0)

      // AND a SOFT delete is what happened: the row is still on disk, stamped.
      // Pinned explicitly so the assertion above cannot be read as "the row
      // was destroyed", and so a future switch to hard-delete-by-default
      // reddens here rather than silently changing what a delete means.
      const raw = await executeQuery('SELECT deleted_at FROM shipments WHERE id = 1')
      expect(raw.rowCount).toBe(1)
      expect(raw.rows[0]?.['deleted_at']).toBeTruthy()
    }
  )

  /**
   * PINS: the `canonicalCheck` for `op: 'update'` on `PATCH /records/batch`.
   *
   * Pinned separately from -013 because it is a DIFFERENT call site, which nothing else in the
   * suite covers.
   */
  test(
    'API-TABLES-RECORDS-BATCH-PATCH-018: batch update honours a group: grant exactly as the single-record path does',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: the same group-gated table and an `ops` member.
      await startServerWithSchema(groupMutationSchema)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })

      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teamId = await getTeamId(request, 'ops')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      await executeQuery("INSERT INTO shipments (id, status) VALUES (1, 'pending')")
      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the single-record PATCH honours the group grant.
      // Here the control and the subject are the SAME operation on the same
      // row, which makes the comparison exact — the only difference between
      // the two calls is which gate the request passes through.
      const single = await request.patch('/api/tables/shipments/records/1', {
        data: { fields: { status: 'single-ok' } },
      })
      expect(single.status()).toBe(200)

      // WHEN: the same update is routed through the BATCH path.
      const batch = await request.patch('/api/tables/shipments/records/batch', {
        data: { records: [{ id: 1, fields: { status: 'batch-ok' } }] },
      })

      // THEN: both paths honour the group grant.
      expect(batch.status()).toBe(200)

      // THEN — THE EFFECT: the BATCH write is the one on disk. Asserting the
      // value the batch path was supposed to write distinguishes a real write
      // from a 200 over the single-record path's leftover value.
      const rows = await executeQuery('SELECT status FROM shipments WHERE id = 1')
      expect(rows.rows[0]?.['status']).toBe('batch-ok')
    }
  )

  // The batch gate resolves the caller's effective roles (`buildEffectiveRoles` in
  // `batch-routes.ts`), so a `group:` entry matches in the grant half (-025).
  test(
    'API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION: the batch path grants and refuses exactly what the single-record path does',
    { tag: ['@regression', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      createAuthenticatedViewer,
      createAuthenticatedEngineer,
    }) => {
      test.setTimeout(90_000)

      await startServerWithSchema(parityRegressionSchema)

      // The admin is created before either step: step -025 needs an
      // administrator to call `add-team-member`, or the marketer would never
      // join `marketing` and -025 would fail on its own positive control
      // instead of on the batch gate.
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })

      await test.step('API-TABLES-RECORDS-BATCH-POST-024: an inherited admin-only grant refuses a member on both paths and writes nothing', async () => {
        await createAuthenticatedMember({ email: 'member@example.com' })

        // Pinned to 404 rather than a `>= 400` floor: S1 anti-enumeration makes
        // the exact code part of the contract, and a loose floor would accept a
        // 500 on both paths as "parity".
        const single = await request.post('/api/tables/orders/records', {
          data: { fields: { reference: 'ORD-SINGLE' } },
        })
        expect(single.status()).toBe(404)

        const batch = await request.post('/api/tables/orders/records/batch', {
          data: { records: [{ fields: { reference: 'ORD-BATCH-1' } }] },
        })
        expect(batch.status()).toBe(404)

        const rows = await executeQuery(`SELECT reference FROM orders`)
        expect(rows.rowCount).toBe(0)
      })

      await test.step('API-TABLES-RECORDS-BATCH-POST-025: a group: grant admits the same member on both paths', async () => {
        const { user } = await createAuthenticatedUser({
          email: 'marketer@example.com',
          password: 'Pass123!',
          name: 'Marketer',
        })

        // Team management is an administrator's act, and the shared session is
        // currently the just-created marketer.
        await signIn({ email: 'admin@example.com', password: 'Admin123!' })
        const teamId = await getTeamId(request, 'marketing')
        await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: user.id },
        })
        await signIn({ email: 'marketer@example.com', password: 'Pass123!' })

        // The single-record path is the positive control: it proves the group
        // membership really took effect, so a batch refusal is the batch
        // gate's doing and not a broken fixture.
        const single = await request.post('/api/tables/campaigns/records', {
          data: { fields: { title: 'Q4 Single' } },
        })
        expect(single.status()).toBe(201)

        const batch = await request.post('/api/tables/campaigns/records/batch', {
          data: { records: [{ fields: { title: 'Q4 Batch' } }] },
        })
        expect(batch.status()).toBe(201)

        // Both rows on disk. Status alone would not separate "the batch wrote"
        // from "the single-record write is the only row and the status lied".
        const rows = await executeQuery(`SELECT title FROM campaigns ORDER BY title`)
        expect(rows.rowCount).toBe(2)
        expect(rows.rows.map((r) => r['title'])).toEqual(['Q4 Batch', 'Q4 Single'])
      })

      // ── Story 1: the batch mutation gates honour group grants

      {
        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-2: the batch mutation gates honour group grants', async () => {
          await startServerWithSchema(groupMutationSchema, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
          const { user } = await createAuthenticatedUser({
            email: 'ops@example.com',
            password: 'Pass123!',
            name: 'Ops',
          })
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const teamId = await getTeamId(request, 'ops')
          await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: user.id },
          })
          await executeQuery("INSERT INTO shipments (id, status) VALUES (1, 'pending')")
          await signIn({ email: 'ops@example.com', password: 'Pass123!' })
          // Shared positive control: the group overlay is live on this session.
          const control = await request.patch('/api/tables/shipments/records/1', {
            data: { fields: { status: 'checked' } },
          })
          expect(control.status()).toBe(200)
        })

        await test.step('API-TABLES-RECORDS-BATCH-PATCH-018: batch update honours the group grant', async () => {
          const batch = await request.patch('/api/tables/shipments/records/batch', {
            data: { records: [{ id: 1, fields: { status: 'batch-ok' } }] },
          })
          expect(batch.status()).toBe(200)
          const rows = await executeQuery('SELECT status FROM shipments WHERE id = 1')
          expect(rows.rows[0]?.['status']).toBe('batch-ok')
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-013: batch delete honours the group grant', async () => {
          const batch = await request.post('/api/tables/shipments/records/batch/delete', {
            data: { ids: [1] },
          })
          expect(batch.status()).toBe(200)

          // Live-record read, not a raw row count — batch delete soft-deletes
          // unless `permanent: true`. See the @spec sibling for why the raw count says nothing
          // here.
          const live = await request.get('/api/tables/shipments/records')
          expect(((await live.json()) as { records: unknown[] }).records).toHaveLength(0)

          const raw = await executeQuery('SELECT deleted_at FROM shipments WHERE id = 1')
          expect(raw.rowCount).toBe(1)
          expect(raw.rows[0]?.['deleted_at']).toBeTruthy()
        })
      }

      // ── Story 2: a batch cannot hide a hand-off behind a second entry for the same record

      {
        const { bob, alice } =
          await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-3: a batch cannot hide a hand-off behind a second entry for the same record', async () => {
            await startServerWithSchema(ownNotesSchema, { freshDatabase: true })
            const bob = await createAuthenticatedMember({ email: 'bob@own-notes.example' })
            const alice = await createAuthenticatedMember({ email: 'alice@own-notes.example' })
            await executeQuery(
              `INSERT INTO notes (id, title, owner_id) VALUES (1, 'Pricing review', '${alice.user.id}')`
            )
            return { bob, alice }
          })

        await test.step('API-TABLES-RECORDS-BATCH-PATCH-019: a batch update naming one record twice is checked against everything it writes to that record', async () => {
          const retitled = await request.patch('/api/tables/notes/records/batch', {
            data: { records: [{ id: 1, fields: { title: 'Pricing review, Q4' } }] },
          })
          expect(retitled.status()).toBe(200)
          const doubled = await request.patch('/api/tables/notes/records/batch', {
            data: {
              records: [
                { id: 1, fields: { owner_id: bob.user.id } },
                { id: 1, fields: { title: 'Pricing review, final' } },
              ],
            },
          })
          expect(doubled.status()).toBe(404)
          const { rows } = await executeQuery('SELECT title, owner_id FROM notes WHERE id = 1')
          expect(rows[0]).toEqual({ title: 'Pricing review, Q4', owner_id: alice.user.id })
        })
      }

      // ── Story 3: a batch cannot tell a hidden link target from a missing one, and an admin still links it

      {
        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-4: a batch cannot tell a hidden link target from a missing one, and an admin still links it', async () => {
          await startServerWithSchema(linkedProjectsSchema, { freshDatabase: true })
          await executeQuery(seedLinkTargets)
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          const byAdmin = await request.patch('/api/tables/projects/records/batch', {
            data: { records: [{ id: 100, fields: { budget: 7 } }] },
          })
          expect(byAdmin.status()).toBe(200)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('API-TABLES-RECORDS-BATCH-POST-029: a batch create linking a row a row-level read rule hides answers as a link to a missing row and creates nothing', async () => {
          const readable = await request.post('/api/tables/projects/records/batch', {
            data: { records: [{ fields: { title: 'Website refresh', label: 1 } }] },
          })
          expect(readable.status()).toBe(201)
          const missing = await request.post('/api/tables/projects/records/batch', {
            data: {
              records: [
                { fields: { title: 'Careers page', label: 1 } },
                { fields: { title: 'Hiring plan', label: 99 } },
              ],
            },
          })
          expect(missing.status()).toBe(400)
          const hidden = await request.post('/api/tables/projects/records/batch', {
            data: {
              records: [
                { fields: { title: 'Careers page', label: 1 } },
                { fields: { title: 'Acquisition memo', label: 3 } },
              ],
            },
          })
          expect(hidden.status()).toBe(missing.status())
          expect(await hidden.json()).toEqual(await missing.json())
          const created = await executeQuery(
            'SELECT title FROM projects WHERE id < 100 ORDER BY id'
          )
          expect(created.rows).toEqual([{ title: 'Website refresh' }])
        })

        await test.step('API-TABLES-RECORDS-BATCH-PATCH-020: a batch update linking a row of a table the caller may not read answers as a link to a missing row and updates nothing, and an admin still links it', async () => {
          const missing = await request.patch('/api/tables/projects/records/batch', {
            data: {
              records: [
                { id: 100, fields: { title: 'Studio rebrand, phase two' } },
                { id: 101, fields: { budget: 99 } },
              ],
            },
          })
          expect(missing.status()).toBe(400)
          const hidden = await request.patch('/api/tables/projects/records/batch', {
            data: {
              records: [
                { id: 100, fields: { title: 'Studio rebrand, phase two' } },
                { id: 101, fields: { budget: 8 } },
              ],
            },
          })
          expect(hidden.status()).toBe(missing.status())
          expect(await hidden.json()).toEqual(await missing.json())
          const stored = await executeQuery(
            'SELECT id, title, budget FROM projects WHERE id >= 100 ORDER BY id'
          )
          expect(stored.rows).toEqual([
            { id: 100, title: 'Studio rebrand', budget: 7 },
            { id: 101, title: 'Brand book', budget: null },
          ])
        })
      }

      // ── Story 4: an admin permanently deletes parcels alone and in a batch

      {
        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-5: an admin permanently deletes parcels alone and in a batch', async () => {
          await startServerWithSchema(parcelDeskApp, { freshDatabase: true })
          await executeQuery(PARCEL_ROWS)
          await createAuthenticatedAdmin({ email: 'ines@parcels.example' })
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-016: live rows are removed for good on both paths', async () => {
          expect(
            (await request.delete('/api/tables/parcels/records/100?permanent=true')).status()
          ).toBe(200)
          const batch = await request.post('/api/tables/parcels/records/batch/delete', {
            data: { ids: [101, 102], permanent: true },
          })
          expect(batch.status()).toBe(200)
          expect((await executeQuery('SELECT id FROM parcels')).rows).toEqual([])
        })
      }

      // ── Story 5: a member granted delete is refused a permanent delete on every door

      {
        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-6: a member granted delete is refused a permanent delete on every door', async () => {
          await startServerWithSchema(parcelDeskApp, { freshDatabase: true })
          await executeQuery(PARCEL_ROWS)
          await createAuthenticatedMember({ email: 'maya@parcels.example' })
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-015: both batch doors answer the single-record 404 and destroy nothing', async () => {
          const single = await request.delete('/api/tables/parcels/records/100?permanent=true')
          expect(single.status()).toBe(404)
          const singleBody = await single.json()
          const viaDelete = await request.delete('/api/tables/parcels/records/batch', {
            data: { ids: [101], permanent: true },
          })
          expect(viaDelete.status()).toBe(404)
          expect(await viaDelete.json()).toEqual(singleBody)
          const viaPost = await request.post('/api/tables/parcels/records/batch/delete', {
            data: { ids: [102], permanent: true },
          })
          expect(viaPost.status()).toBe(404)
          expect(await viaPost.json()).toEqual(singleBody)
          const rows = await executeQuery(
            'SELECT id FROM parcels WHERE deleted_at IS NULL ORDER BY id'
          )
          expect(rows.rows.map((r) => Number(r.id))).toEqual([100, 101, 102])
        })
      }

      // ── Story 6: a viewer whose group or assignment role a table grants writes nothing, one at a time or by batch

      {
        const { cast } =
          await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-7: a viewer whose group or assignment role a table grants writes nothing, one at a time or by batch', async () => {
            await startServerWithSchema(PARITY_DESK_APP as never, { freshDatabase: true })
            const cast = await enrolParityCast({
              request,
              executeQuery,
              signIn,
              createAuthenticatedAdmin,
              createCaller: createAuthenticatedViewer,
            })
            await executeQuery(
              `INSERT INTO cases (id, title, status) VALUES ${PARITY_CALLERS.map(
                (caller) => `('${caller}-a', '${caller} first case', 'open')`
              ).join(', ')}`
            )
            return { cast }
          })

        await test.step('API-TABLES-RECORDS-BATCH-POST-032: the viewer reads the cases but deletes and files none, alone or by batch', async () => {
          await signInAsParityCaller(signIn, cast, 'groupMember')
          expect((await request.get('/api/tables/cases/records')).status()).toBe(200)
          const answers = await askEveryParityCaller(signIn, cast, async (caller) => [
            (await request.delete(`/api/tables/cases/records/${caller}-a`)).status(),
            (
              await request.delete('/api/tables/cases/records/batch', {
                data: { ids: [`${caller}-a`] },
              })
            ).status(),
            (
              await request.post('/api/tables/cases/records/batch', {
                data: {
                  records: [{ fields: { title: `${caller} filed by batch`, status: 'open' } }],
                },
              })
            ).status(),
          ])
          for (const caller of PARITY_CALLERS) {
            expect(answers[caller], caller).toEqual([404, 404, 404])
          }
          const written = await executeQuery(
            "SELECT id FROM cases WHERE deleted_at IS NOT NULL OR title LIKE '% filed by batch'"
          )
          expect(written.rows).toEqual([])
        })
      }

      // ── Story 7: a viewer writes nothing through her group, nor on a table she may not read, alone or by batch

      {
        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-8: a viewer writes nothing through her group, nor on a table she may not read, alone or by batch', async () => {
          await startServerWithSchema(namedViewerApp, { freshDatabase: true })
          await executeQuery([seedSurveyRows('crew_notes'), seedSurveyRows('payroll')])
          await createAuthenticatedAdmin({
            email: 'ines@survey.example',
            password: 'Survey-Admin-2026!',
          })
          const { user } = await createAuthenticatedViewer({
            email: 'bastien.roux@survey.example',
            password: 'Survey-Pass-2026!',
            name: 'Bastien Roux',
          })
          await signIn({ email: 'ines@survey.example', password: 'Survey-Admin-2026!' })
          const added = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId: await getTeamId(request, 'field-crew'), userId: user.id },
          })
          expect(added.status()).toBe(200)
          await signIn({ email: 'bastien.roux@survey.example', password: 'Survey-Pass-2026!' })
        })

        await test.step('API-TABLES-RECORDS-BATCH-POST-034: his group opens the table to his read, never to his writes', async () => {
          expect((await request.get('/api/tables/crew_notes/records')).status()).toBe(200)
          expect(await writeEveryWay(request, 'crew_notes', 'Bastien')).toEqual({
            create: 404,
            update: 404,
            delete: 404,
            batchCreate: 404,
            batchUpdate: 404,
            batchDelete: 404,
            batchUpsert: 404,
          })
          const rows = await executeQuery('SELECT id FROM crew_notes WHERE deleted_at IS NULL')
          expect(rows.rows).toHaveLength(3)
        })

        await test.step('API-TABLES-RECORDS-BATCH-POST-035: a grant naming the viewer does not let her write on a table she may not read', async () => {
          const update = await request.patch('/api/tables/payroll/records/100', {
            data: { fields: { name: 'Bastien amended alone' } },
          })
          const batchUpdate = await request.patch('/api/tables/payroll/records/batch', {
            data: { records: [{ id: 102, fields: { name: 'Bastien amended by batch' } }] },
          })
          const batchDelete = await request.delete('/api/tables/payroll/records/batch', {
            data: { ids: [101] },
          })
          expect([update.status(), batchUpdate.status(), batchDelete.status()]).toEqual([
            404, 404, 404,
          ])
          const rows = await executeQuery(
            'SELECT id, name FROM payroll WHERE deleted_at IS NULL ORDER BY id'
          )
          expect(rows.rows.map((r) => [Number(r.id), r.name])).toEqual([
            [100, 'Claire Dubois'],
            [101, 'Claire Dubois'],
            [102, 'Malik Benali'],
          ])
        })
      }

      // ── Story 8: a viewer a table names writes by batch as she does one record at a time

      {
        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-9: a viewer a table names writes by batch as she does one record at a time — API-TABLES-RECORDS-BATCH-POST-033: a named viewer writes by batch as she does one record at a time', async () => {
          await startServerWithSchema(namedViewerApp, { freshDatabase: true })
          await executeQuery([seedSurveyRows('site_visits'), seedSurveyRows('guestbook')])
          await createAuthenticatedViewer({
            email: 'zoe.marchand@survey.example',
            password: 'Survey-Pass-2026!',
            name: 'Zoé Marchand',
          })
          const everyWayAdmitted = {
            create: 201,
            update: 200,
            delete: 204,
            batchCreate: 201,
            batchUpdate: 200,
            batchDelete: 200,
            batchUpsert: 200,
          }
          for (const table of ['site_visits', 'guestbook']) {
            expect(await writeEveryWay(request, table, 'Zoé'), table).toEqual(everyWayAdmitted)
            const live = await executeQuery(
              `SELECT title, name FROM ${table} WHERE deleted_at IS NULL ORDER BY title`
            )
            expect(live.rows, table).toEqual([
              { title: 'Place Bellecour', name: 'Zoé amended by batch' },
              { title: 'Zoé alone', name: null },
              { title: 'Zoé by batch', name: null },
              { title: 'Zoé by upsert', name: 'Zoé' },
            ])
          }
        })
      }

      // ── Story 9: the top custom role permanently deletes parcels alone and in a batch

      {
        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-10: the top custom role permanently deletes parcels alone and in a batch', async () => {
          await startServerWithSchema(parcelEngineerDeskApp, { freshDatabase: true })
          await executeQuery(PARCEL_ROWS)
          await createAuthenticatedEngineer({ email: 'karim@parcels.example' })
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-017: the top custom role permanently deletes alone and by batch', async () => {
          expect(
            (await request.delete('/api/tables/parcels/records/100?permanent=true')).status()
          ).toBe(200)
          const batch = await request.post('/api/tables/parcels/records/batch/delete', {
            data: { ids: [101, 102], permanent: true },
          })
          expect(batch.status()).toBe(200)
          expect((await executeQuery('SELECT id FROM parcels')).rows).toEqual([])
        })
      }

      // ── Story 10: an outranked built-in admin still deletes for good by batch

      {
        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-11: an outranked built-in admin still deletes for good by batch', async () => {
          await startServerWithSchema(parcelDirectorDeskApp, { freshDatabase: true })
          await executeQuery(PARCEL_ROWS)
          await signInAsParcelRole(
            { executeQuery, signIn, createAuthenticatedUser },
            'admin',
            'ines@parcels.example'
          )
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-018: the built-in admin deletes for good on both batch routes', async () => {
          expect(await permanentBatchDeletes(request)).toEqual({ viaDelete: 200, viaPost: 200 })
        })
      }

      // ── Story 11: the top custom role deletes for good by batch and a role below admin does not

      {
        const fixtures = { executeQuery, signIn, createAuthenticatedUser }

        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-12: the top custom role deletes for good by batch and a role below admin does not', async () => {
          await startServerWithSchema(parcelDirectorDeskApp, { freshDatabase: true })
          await executeQuery(PARCEL_ROWS)
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-019: the supervisor is refused, the director admitted', async () => {
          await signInAsParcelRole(fixtures, 'supervisor', 'sam@parcels.example')
          expect(await permanentBatchDeletes(request)).toEqual({ viaDelete: 404, viaPost: 404 })
          await signInAsParcelRole(fixtures, 'director', 'dana@parcels.example')
          expect(await permanentBatchDeletes(request)).toEqual({ viaDelete: 200, viaPost: 200 })
        })
      }

      // ── Story 12: the bulk form routes refuse a member as the single-record routes do

      {
        await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-13: a member is refused a bulk-form cancel or reschedule with the 404 a single record answers', async () => {
          await startServerWithSchema(clinicAppointmentsApp, { freshDatabase: true })
          await executeQuery(APPOINTMENT_ROWS)
          await createAuthenticatedMember({ email: 'ines@clinic.example' })
          expect((await request.get('/api/tables/appointments/records')).status()).toBe(200)
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-020: a bulk-form delete is refused with 404 and removes nothing', async () => {
          expect((await request.delete('/api/tables/appointments/records/100')).status()).toBe(404)
          const bulk = await request.post('/api/tables/appointments/records/bulk-delete', {
            form: { _ids: JSON.stringify([100, 101]) },
          })
          expect(bulk.status()).toBe(404)
          const live = await executeQuery(
            'SELECT id FROM appointments WHERE deleted_at IS NULL ORDER BY id'
          )
          expect(live.rows.map((r) => Number(r.id))).toEqual([100, 101])
        })

        await test.step('API-TABLES-RECORDS-BATCH-PATCH-022: a bulk-form update is refused with 404 and changes nothing', async () => {
          const bulk = await request.post('/api/tables/appointments/records/bulk-update', {
            form: {
              _ids: JSON.stringify([100, 101]),
              _data: JSON.stringify({ slot: 'Friday 17:00' }),
            },
          })
          expect(bulk.status()).toBe(404)
          const slots = await executeQuery('SELECT slot FROM appointments ORDER BY id')
          expect(slots.rows.map((r) => r.slot)).toEqual(['Tuesday 09:00', 'Tuesday 09:30'])
        })

        await test.step('API-TABLES-RECORDS-BATCH-PATCH-035: a bulk-form update takes at most 100 records, and a member is still told 404 whatever the count', async () => {
          await executeQuery(TUESDAY_LIST_ROWS)
          const member = await request.post('/api/tables/appointments/records/bulk-update', {
            form: {
              _ids: JSON.stringify(TUESDAY_LIST_IDS),
              _data: JSON.stringify({ slot: 'Saturday 10:00' }),
            },
          })
          expect(member.status()).toBe(404)

          await createAuthenticatedAdmin({ email: 'claire@clinic.example' })
          const tooMany = await request.post('/api/tables/appointments/records/bulk-update', {
            form: {
              _ids: JSON.stringify(TUESDAY_LIST_IDS),
              _data: JSON.stringify({ slot: 'Friday 08:00' }),
            },
          })
          expect(tooMany.status()).toBe(400)
          const refusal = (await tooMany.json()) as { success?: unknown; message?: unknown }
          expect(refusal.success).toBe(false)
          expect(String(refusal.message)).toMatch(/\b100\b/)
          const friday = `SELECT CAST(COUNT(*) AS INTEGER) AS n FROM appointments WHERE slot = 'Friday 08:00'`
          expect(Number((await executeQuery(friday)).rows[0]?.n)).toBe(0)

          const hundred = await request.post('/api/tables/appointments/records/bulk-update', {
            form: {
              _ids: JSON.stringify(TUESDAY_LIST_IDS.slice(0, 100)),
              _data: JSON.stringify({ slot: 'Friday 08:00' }),
            },
          })
          expect(hundred.status()).toBe(200)
          expect(Number((await executeQuery(friday)).rows[0]?.n)).toBe(100)
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-023: a bulk-form delete takes at most 100 records, and a member is still told 404 whatever the count', async () => {
          const liveList =
            'SELECT id FROM appointments WHERE deleted_at IS NULL AND id >= 1000 ORDER BY id'
          const tooMany = await request.post('/api/tables/appointments/records/bulk-delete', {
            form: { _ids: JSON.stringify(TUESDAY_LIST_IDS) },
          })
          expect(tooMany.status()).toBe(400)
          const refusal = (await tooMany.json()) as { success?: unknown; message?: unknown }
          expect(refusal.success).toBe(false)
          expect(String(refusal.message)).toMatch(/\b100\b/)
          expect((await executeQuery(liveList)).rows).toHaveLength(101)

          const hundred = await request.post('/api/tables/appointments/records/bulk-delete', {
            form: { _ids: JSON.stringify(TUESDAY_LIST_IDS.slice(0, 100)) },
          })
          expect(hundred.status()).toBe(200)
          const left = await executeQuery(liveList)
          expect(left.rows.map((r) => Number(r.id))).toEqual([TUESDAY_LIST_IDS[100]])

          await signIn({ email: 'ines@clinic.example', password: 'TestPassword123!' })
          const member = await request.post('/api/tables/appointments/records/bulk-delete', {
            form: { _ids: JSON.stringify(TUESDAY_LIST_IDS) },
          })
          expect(member.status()).toBe(404)
        })
      }

      // ── Story 13: a quote its writer may not list is, to its writer, a quote that does not exist

      {
        const desk =
          await test.step('API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-14: a member writes on the quote desk, where his grant admits two quotes of five', async () => {
            await startServerWithSchema(quoteAndInvoiceDeskApp as never, { freshDatabase: true })
            const hugo = await createAuthenticatedMember(HUGO)
            await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
            const ids = await seedQuoteDesk(request, hugo.user.id)
            const kept = [ids['DV-2026-0072']!]
            for (const reference of ['DV-2026-0093', 'DV-2026-0104']) {
              const quote = await request.post('/api/tables/quotes/records', {
                data: { fields: { reference, amount: 4300 } },
              })
              expect(quote.status(), await quote.text()).toBe(201)
              kept.push(String(((await quote.json()) as { readonly id: string | number }).id))
            }
            await signIn(HUGO)
            return { ids, kept }
          })

        await test.step('API-TABLES-RECORDS-BATCH-PATCH-028: an update of a quote he may not list answers as one of a missing quote, alone and by batch, and changes nothing', async () => {
          const [kept] = desk.kept
          const [missingOne, keptOne, missingBatch, keptBatch] = [
            await answerOf(
              request.patch(`/api/tables/quotes/records/${MISSING_QUOTE}`, {
                data: { fields: { amount: 1 } },
              })
            ),
            await answerOf(
              request.patch(`/api/tables/quotes/records/${kept}`, {
                data: { fields: { amount: 1 } },
              })
            ),
            await answerOf(
              request.patch('/api/tables/quotes/records/batch', {
                data: { records: [{ id: MISSING_QUOTE, fields: { amount: 2 } }] },
              })
            ),
            await answerOf(
              request.patch('/api/tables/quotes/records/batch', {
                data: { records: [{ id: kept, fields: { amount: 2 } }] },
              })
            ),
          ]
          expect(missingOne.status).toBe(404)
          expect(keptOne).toEqual(missingOne)
          expect(keptBatch).toEqual(missingBatch)
          // Whatever the body: one a missing quote refuses as invalid answers so for
          // a quote he may not list too, by the JSON verb and by the edit form.
          const invalid = { billing_email: 'not-an-address' }
          for (const send of [
            (id: string) =>
              request.patch(`/api/tables/quotes/records/${id}`, { data: { fields: invalid } }),
            (id: string) =>
              request.post(`/api/tables/quotes/records/${id}/update`, { form: invalid }),
            (id: string) =>
              request.post(`/api/tables/quotes/records/${id}/update`, { form: { amount: '4' } }),
          ]) {
            expect(await answerOf(send(kept!))).toEqual(await answerOf(send(MISSING_QUOTE)))
          }
          const { rows } = await executeQuery('SELECT amount FROM quotes WHERE id = $1', [kept])
          expect(Number(rows[0]?.amount)).toBe(9800)
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-021: a delete of a quote he may not list answers as one of a missing quote, alone and on both batch routes, and deletes nothing', async () => {
          expect(
            (
              await request.delete(`/api/tables/quotes/records/${desk.ids['DV-2026-0142']}`)
            ).status()
          ).toBeLessThan(300)
          const doors = [
            (ids: readonly string[]) =>
              request.post('/api/tables/quotes/records/batch/delete', { data: { ids } }),
            (ids: readonly string[]) =>
              request.delete('/api/tables/quotes/records/batch', { data: { ids } }),
            ([id]: readonly string[]) => request.delete(`/api/tables/quotes/records/${id}`),
          ] as const
          // The delete form answers a quote he may not list as a missing one too.
          const deleteForm = (id: string) =>
            request.post(`/api/tables/quotes/records/${id}/delete`, { form: {} })
          expect(await answerOf(deleteForm(desk.kept[0]!))).toEqual(
            await answerOf(deleteForm(MISSING_QUOTE))
          )
          for (const [door, send] of doors.entries()) {
            const missing = await answerOf(send([MISSING_QUOTE]))
            expect(missing.status, String(door)).toBe(404)
            expect(await answerOf(send([desk.kept[door]!])), String(door)).toEqual(missing)
          }
          const { rows } = await executeQuery(
            'SELECT reference FROM quotes WHERE deleted_at IS NULL ORDER BY reference'
          )
          expect(rows.map((row) => row.reference)).toEqual([
            'DV-2026-0072',
            'DV-2026-0081',
            'DV-2026-0093',
            'DV-2026-0104',
          ])
        })
      }

      // ── Story 14: a batch breaking a rule of the table writes nothing (the
      // same boot carries the accounting desk's invoices beside the quotes)

      {
        const reseedInvoices = async () => {
          await executeQuery('DELETE FROM invoices')
          await executeQuery(INVOICE_ROWS)
        }

        const raise = (records: readonly { id: number; fields: { amount: number } }[]) =>
          request.patch('/api/tables/invoices/records/batch', { data: { records } })
        const upsert = (records: readonly Record<string, unknown>[]) =>
          request.post('/api/tables/invoices/records/upsert', {
            data: { records: records.map((fields) => ({ fields })), fieldsToMergeOn: ['number'] },
          })

        await test.step('API-TABLES-RECORDS-BATCH-PATCH-031: a batch update with frozen invoices writes none and names each one', async () => {
          await reseedInvoices()
          await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })
          await expectBatchRefusedByTheRule(
            await raise([
              { id: 101, fields: { amount: 924 } },
              { id: 102, fields: { amount: 1320 } },
              { id: 103, fields: { amount: 506 } },
              { id: 104, fields: { amount: 2530 } },
            ]),
            [
              { index: 1, recordId: '102', field: 'amount' },
              { index: 3, recordId: '104', field: 'amount' },
            ]
          )
          expect(await storedInvoices(executeQuery)).toEqual(INVOICES_AS_SEEDED)
          const drafts = await raise([
            { id: 101, fields: { amount: 924 } },
            { id: 103, fields: { amount: 506 } },
          ])
          expect(drafts.status(), await drafts.text()).toBe(200)
          expect((await storedInvoices(executeQuery)).map((invoice) => invoice.amount)).toEqual([
            924, 1200, 506, 2300,
          ])
        })

        await test.step('API-TABLES-RECORDS-BATCH-UPSERT-019: an upsert matching a frozen invoice writes nothing, and an unmatched validated row is created', async () => {
          await reseedInvoices()
          await expectBatchRefusedByTheRule(
            await upsert([
              { number: 'INV-2026-0050', customer: 'Café des Arts', amount: 310, status: 'draft' },
              { number: 'INV-2026-0042', amount: 1350 },
            ]),
            [{ index: 1, recordId: '102', field: 'amount' }]
          )
          expect(await storedInvoices(executeQuery)).toEqual(INVOICES_AS_SEEDED)
          const created = await upsert([
            {
              number: 'INV-2026-0051',
              customer: 'Café des Arts',
              amount: 310,
              status: 'validated',
            },
          ])
          expect(created.status(), await created.text()).toBe(200)
        })

        await test.step('API-TABLES-RECORDS-BATCH-DELETE-022: a batch delete including a frozen invoice deletes none on both routes', async () => {
          await reseedInvoices()
          for (const send of [
            (ids: readonly number[]) =>
              request.post('/api/tables/invoices/records/batch/delete', { data: { ids } }),
            (ids: readonly number[]) =>
              request.delete('/api/tables/invoices/records/batch', { data: { ids } }),
          ]) {
            await expectBatchRefusedByTheRule(await send([101, 102]), [
              { index: 1, recordId: '102' },
            ])
            expect(await storedInvoices(executeQuery)).toEqual(INVOICES_AS_SEEDED)
          }
          const drafts = await request.post('/api/tables/invoices/records/batch/delete', {
            data: { ids: [101, 103] },
          })
          expect(drafts.status(), await drafts.text()).toBe(200)
          expect((await storedInvoices(executeQuery)).map((invoice) => invoice.live)).toEqual([
            false,
            true,
            false,
            true,
          ])
        })
      }
    }
  )

  /**
   * API-TABLES-RECORDS-BATCH-PATCH-019 — a batch that names one record twice
   * is checked against what it writes to that record.
   *
   * The gate judges every entry the write applies, not the last one of an id:
   * a member who hands her own note to someone else in the FIRST entry and
   * retitles it in the second is refused, as the single-record path refuses the
   * same hand-off.
   */
  const ownNotesSchema = {
    name: 'own-notes',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'owner_id', type: 'single-line-text' as const },
        ],
        permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
        rowLevelPermissions: {
          read: {
            when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
          },
          write: {
            when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
          },
        },
      },
    ],
  }

  test(
    'API-TABLES-RECORDS-BATCH-PATCH-019: a batch update naming one record twice is checked against everything it writes to that record',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Alice's own note, which only its owner may read or edit
      await startServerWithSchema(ownNotesSchema)
      const bob = await createAuthenticatedMember({ email: 'bob@own-notes.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@own-notes.example' })
      await executeQuery(
        `INSERT INTO notes (id, title, owner_id) VALUES (1, 'Pricing review', '${alice.user.id}')`
      )

      // POSITIVE CONTROL: a batch that retitles her note goes through
      const retitled = await request.patch('/api/tables/notes/records/batch', {
        data: { records: [{ id: 1, fields: { title: 'Pricing review, Q4' } }] },
      })
      expect(retitled.status()).toBe(200)

      // CONTROL: a batch that hands the note to Bob in one entry is refused,
      // exactly as the single-record PATCH refuses it
      const handedOff = await request.patch('/api/tables/notes/records/batch', {
        data: { records: [{ id: 1, fields: { owner_id: bob.user.id } }] },
      })
      expect(handedOff.status()).toBe(404)

      // WHEN: the hand-off is followed by a second entry for the same note
      const doubled = await request.patch('/api/tables/notes/records/batch', {
        data: {
          records: [
            { id: 1, fields: { owner_id: bob.user.id } },
            { id: 1, fields: { title: 'Pricing review, final' } },
          ],
        },
      })

      // THEN: it is refused as well — the note as written would be Bob's
      expect(doubled.status()).toBe(404)

      // AND: the note is still Alice's, with the title her permitted batch gave it
      const { rows } = await executeQuery('SELECT title, owner_id FROM notes WHERE id = 1')
      expect(rows[0]).toEqual({ title: 'Pricing review, Q4', owner_id: alice.user.id })
    }
  )

  /**
   * A batch write that sets a link is judged by the caller's read rules on the
   * related table, exactly as the single-record path is (DEC-224): a link to
   * a row the caller may not read answers as a link to a row that does not
   * exist, and the whole batch writes nothing.
   */
  const linkedProjectsSchema = {
    name: 'studio-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 2,
        name: 'labels',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'owner_id', type: 'single-line-text' as const },
          { id: 3, name: 'visibility', type: 'single-line-text' as const },
        ],
        permissions: { read: 'authenticated' as const },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'visibility', operator: 'eq' as const, value: 'team' },
                { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
              ],
            },
          },
        },
      },
      {
        id: 3,
        name: 'budgets',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
        permissions: { read: ['admin'] },
      },
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'label',
            type: 'relationship' as const,
            relatedTable: 'labels',
            relationType: 'many-to-one' as const,
            displayField: 'name',
          },
          {
            id: 3,
            name: 'budget',
            type: 'relationship' as const,
            relatedTable: 'budgets',
            relationType: 'many-to-one' as const,
            displayField: 'name',
          },
        ],
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          update: 'authenticated' as const,
        },
      },
    ],
  }

  const seedLinkTargets = [
    "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
    "INSERT INTO budgets (id, name) VALUES (7, 'Board reserve'), (8, 'M&A fund')",
    "INSERT INTO projects (id, title) VALUES (100, 'Studio rebrand'), (101, 'Brand book')",
  ]

  test(
    'API-TABLES-RECORDS-BATCH-POST-029: a batch create linking a row a row-level read rule hides answers as a link to a missing row and creates nothing',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a team label, a private label Theo owns, and Maya, a member who
      // may read the team label only
      await startServerWithSchema(linkedProjectsSchema)
      await executeQuery(seedLinkTargets)
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya batch-creates a project under the team label
      const readable = await request.post('/api/tables/projects/records/batch', {
        data: { records: [{ fields: { title: 'Website refresh', label: 1 } }] },
      })

      // THEN: it is created
      expect(readable.status()).toBe(201)

      // WHEN: she batch-creates two projects, the second under a label that does not exist
      const missing = await request.post('/api/tables/projects/records/batch', {
        data: {
          records: [
            { fields: { title: 'Careers page', label: 1 } },
            { fields: { title: 'Hiring plan', label: 99 } },
          ],
        },
      })

      // THEN: the batch is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she batch-creates the same pair, the second under Theo's private label
      const hidden = await request.post('/api/tables/projects/records/batch', {
        data: {
          records: [
            { fields: { title: 'Careers page', label: 1 } },
            { fields: { title: 'Acquisition memo', label: 3 } },
          ],
        },
      })

      // THEN: the answer is exactly the missing label's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: neither refused batch created anything
      const created = await executeQuery('SELECT title FROM projects WHERE id < 100 ORDER BY id')
      expect(created.rows).toEqual([{ title: 'Website refresh' }])
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-PATCH-020: a batch update linking a row of a table the caller may not read answers as a link to a missing row and updates nothing, and an admin still links it',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: two projects, and two budgets only an admin may read
      await startServerWithSchema(linkedProjectsSchema)
      await executeQuery(seedLinkTargets)

      // WHEN (control): an admin batch-charges the first project to the board reserve
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      const byAdmin = await request.patch('/api/tables/projects/records/batch', {
        data: { records: [{ id: 100, fields: { budget: 7 } }] },
      })

      // THEN: the admin's link is written
      expect(byAdmin.status()).toBe(200)

      // WHEN: Maya, a member, retitles the first project and charges the second
      // to a budget that does not exist, in one batch
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const missing = await request.patch('/api/tables/projects/records/batch', {
        data: {
          records: [
            { id: 100, fields: { title: 'Studio rebrand, phase two' } },
            { id: 101, fields: { budget: 99 } },
          ],
        },
      })

      // THEN: the batch is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she sends the same batch charging the second to the M&A fund she may not read
      const hidden = await request.patch('/api/tables/projects/records/batch', {
        data: {
          records: [
            { id: 100, fields: { title: 'Studio rebrand, phase two' } },
            { id: 101, fields: { budget: 8 } },
          ],
        },
      })

      // THEN: the answer is exactly the missing budget's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: neither refused batch changed either project
      const stored = await executeQuery('SELECT id, title, budget FROM projects ORDER BY id')
      expect(stored.rows).toEqual([
        { id: 100, title: 'Studio rebrand', budget: 7 },
        { id: 101, title: 'Brand book', budget: null },
      ])
    }
  )
})

/**
 * A parcel desk whose members may read, file, amend and delete parcels. A
 * delete is a soft delete; a PERMANENT delete — the row gone for good — is an
 * admin's on the single-record path, whatever the table grants.
 */
const parcelDeskApp = {
  name: 'parcel-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'parcels',
      fields: [{ id: 1, name: 'tracking', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'member'] as readonly string[],
        create: ['admin', 'member'] as readonly string[],
        update: ['admin', 'member'] as readonly string[],
        delete: ['admin', 'member'] as readonly string[],
      },
    },
  ],
} as const

const PARCEL_ROWS = `INSERT INTO parcels (id, tracking) VALUES
  (100, 'FR-7731-LYON'), (101, 'FR-7732-NANTES'), (102, 'FR-7733-LILLE')`

test.describe('US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: a permanent batch delete is an admin’s', () => {
  // A permanent batch delete answers a non-admin exactly as the single-record
  // `?permanent=true` does (015); 016 is the admin guard: a permanent delete
  // removes a LIVE row on both paths alike, by design.
  test(
    'API-TABLES-RECORDS-BATCH-DELETE-015: a permanent batch delete answers a member granted delete the 404 the single-record permanent delete answers, on both batch routes, and destroys nothing',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: three live parcels, and Maya, a member granted delete
      await startServerWithSchema(parcelDeskApp)
      await executeQuery(PARCEL_ROWS)
      await createAuthenticatedMember({ email: 'maya@parcels.example' })

      // POSITIVE CONTROL: the single-record permanent delete refuses her
      const single = await request.delete('/api/tables/parcels/records/100?permanent=true')
      expect(single.status()).toBe(404)
      const singleBody = await single.json()

      // WHEN: she sends a permanent delete through each batch route
      const viaDelete = await request.delete('/api/tables/parcels/records/batch', {
        data: { ids: [101], permanent: true },
      })
      const viaPost = await request.post('/api/tables/parcels/records/batch/delete', {
        data: { ids: [102], permanent: true },
      })

      // THEN: each answers exactly as the single-record path did
      expect(viaDelete.status()).toBe(404)
      expect(await viaDelete.json()).toEqual(singleBody)
      expect(viaPost.status()).toBe(404)
      expect(await viaPost.json()).toEqual(singleBody)

      // AND: all three parcels are still on disk, none trashed
      const rows = await executeQuery('SELECT id FROM parcels WHERE deleted_at IS NULL ORDER BY id')
      expect(rows.rows.map((r) => Number(r.id))).toEqual([100, 101, 102])
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-DELETE-016: an admin’s permanent batch delete removes live rows for good, as the single-record permanent delete does',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: three live parcels, and Inès, an admin
      await startServerWithSchema(parcelDeskApp)
      await executeQuery(PARCEL_ROWS)
      await createAuthenticatedAdmin({ email: 'ines@parcels.example' })

      // WHEN: she permanently deletes one live parcel alone, then two in a batch
      const single = await request.delete('/api/tables/parcels/records/100?permanent=true')
      const batch = await request.post('/api/tables/parcels/records/batch/delete', {
        data: { ids: [101, 102], permanent: true },
      })

      // THEN: both are accepted, and no row is left, trashed or not
      expect(single.status()).toBe(200)
      expect(batch.status()).toBe(200)
      const rows = await executeQuery('SELECT id FROM parcels')
      expect(rows.rows).toEqual([])
    }
  )
})

test.describe('US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: a viewer the table admits writes by batch as she does one by one', () => {
  test(
    'API-TABLES-RECORDS-BATCH-POST-032: a viewer whose assignment role or group a row-level table grants is answered by the batch routes exactly as by the single-record routes — create, update and delete — and a batch writes only what its single-record twin would',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the support desk, its five callers all holding the viewer
      // account role, and two open cases per caller
      await startServerWithSchema(PARITY_DESK_APP as never)
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedViewer,
      })
      await executeQuery(
        `INSERT INTO cases (id, title, status) VALUES ${PARITY_CALLERS.map(
          (caller) =>
            `('${caller}-a', '${caller} first case', 'open'), ('${caller}-b', '${caller} second case', 'open')`
        ).join(', ')}`
      )

      // AND (control): Rémi's cases are open to him before his grants go
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/cases/records')).status()).toBe(200)
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // WHEN: each caller files a case, amends one and deletes one, one record
      // at a time and by batch
      const answers = await askEveryParityCaller(signIn, cast, async (caller) => ({
        create: (
          await request.post('/api/tables/cases/records', {
            data: { fields: { title: `${caller} filed alone`, status: 'open' } },
          })
        ).status(),
        batchCreate: (
          await request.post('/api/tables/cases/records/batch', {
            data: { records: [{ fields: { title: `${caller} filed by batch`, status: 'open' } }] },
          })
        ).status(),
        update: (
          await request.patch(`/api/tables/cases/records/${caller}-a`, {
            data: { fields: { note: 'amended alone' } },
          })
        ).status(),
        batchUpdate: (
          await request.patch('/api/tables/cases/records/batch', {
            data: { records: [{ id: `${caller}-b`, fields: { note: 'amended by batch' } }] },
          })
        ).status(),
        delete: (await request.delete(`/api/tables/cases/records/${caller}-a`)).status(),
        batchDelete: (
          await request.delete('/api/tables/cases/records/batch', {
            data: { ids: [`${caller}-b`] },
          })
        ).status(),
      }))

      // THEN: each batch route answers as its single-record route does. A
      // group or an assignment role never lets the viewer account role write: Ada's assignment role
      // and Olu's group open the cases to their read, but they file, amend and delete nothing, one
      // at a time or by batch — and nobody else does anything. The desk never names `viewer` in a
      // grant; a table that does lets her write, alone and by batch alike (-033)
      const refused = {
        create: 404,
        batchCreate: 404,
        update: 404,
        batchUpdate: 404,
        delete: 404,
        batchDelete: 404,
      }
      expect(answers).toEqual({
        assigned: refused,
        groupMember: refused,
        nonMember: refused,
        otherGroup: refused,
        removed: refused,
      })

      // AND: no batch filed, amended or deleted anything
      const written = await executeQuery(
        "SELECT id FROM cases WHERE title LIKE '% filed by batch' OR note IS NOT NULL"
      )
      expect(written.rows).toEqual([])
      const deleted = await executeQuery(
        "SELECT id FROM cases WHERE id LIKE '%-b' AND deleted_at IS NOT NULL ORDER BY id"
      )
      expect(deleted.rows.map((row) => row.id)).toEqual([])
    }
  )
})

/**
 * A field-survey desk where a table NAMES the viewer in its write grants.
 *
 * `site_visits` grants every operation to `['admin', 'viewer']` by name, and
 * `guestbook` grants every operation to `'all'`, which names everyone,
 * the viewer included. `crew_notes` grants its writes to the `field-crew`
 * group only, so a viewer reaches it through her group and nothing else, and
 * `payroll` names the viewer in its writes but not in its read.
 *
 * Each table carries only a `title` (the site) and a `name` (who reported it):
 * the two field names the built-in default rules let a viewer read, so a
 * refusal below is a table-level decision and never the field rule that keeps
 * a viewer from writing a field she may not read.
 *
 * Every row is seeded at id 100 and above so a create through the API, which
 * takes the next id of the sequence, can never collide with a seeded row.
 */
const namedViewerApp = {
  name: 'field-survey',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    groups: [{ name: 'field-crew' }],
  },
  tables: [
    {
      id: 1,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'name', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'viewer'] as readonly string[],
        create: ['admin', 'viewer'] as readonly string[],
        update: ['admin', 'viewer'] as readonly string[],
        delete: ['admin', 'viewer'] as readonly string[],
      },
    },
    {
      id: 2,
      name: 'guestbook',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'name', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'all' as const,
        create: 'all' as const,
        update: 'all' as const,
        delete: 'all' as const,
      },
    },
    {
      id: 3,
      name: 'crew_notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'name', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'group:field-crew'] as readonly string[],
        create: ['admin', 'group:field-crew'] as readonly string[],
        update: ['admin', 'group:field-crew'] as readonly string[],
        delete: ['admin', 'group:field-crew'] as readonly string[],
      },
    },
    {
      id: 4,
      name: 'payroll',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'name', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin'] as readonly string[],
        create: ['admin', 'member', 'viewer'] as readonly string[],
        update: ['admin', 'member', 'viewer'] as readonly string[],
        delete: ['admin', 'member', 'viewer'] as readonly string[],
      },
    },
  ],
} as const

/** Three survey reports per table, ids 100 to 102. */
const seedSurveyRows = (table: string) =>
  `INSERT INTO ${table} (id, title, name) VALUES
    (100, 'Quai de Saône', 'Claire Dubois'), (101, 'Pont Lafayette', 'Claire Dubois'),
    (102, 'Place Bellecour', 'Malik Benali')`

/**
 * Every write the records API offers on `table`, as one caller, in a fixed
 * order: one record at a time (create, update 100, delete 101), then the four
 * batch routes (create, update 102, delete 100, upsert matched on `title`). Each answer is the status code.
 */
async function writeEveryWay(request: APIRequestContext, table: string, who: string) {
  const base = `/api/tables/${table}/records`
  return {
    create: (await request.post(base, { data: { fields: { title: `${who} alone` } } })).status(),
    update: (
      await request.patch(`${base}/100`, { data: { fields: { name: `${who} amended alone` } } })
    ).status(),
    delete: (await request.delete(`${base}/101`)).status(),
    batchCreate: (
      await request.post(`${base}/batch`, {
        data: { records: [{ fields: { title: `${who} by batch` } }] },
      })
    ).status(),
    batchUpdate: (
      await request.patch(`${base}/batch`, {
        data: { records: [{ id: 102, fields: { name: `${who} amended by batch` } }] },
      })
    ).status(),
    batchDelete: (await request.delete(`${base}/batch`, { data: { ids: [100] } })).status(),
    batchUpsert: (
      await request.post(`${base}/upsert`, {
        data: {
          records: [{ fields: { title: `${who} by upsert`, name: who } }],
          matchFields: ['title'],
        },
      })
    ).status(),
  }
}

test.describe('US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: a viewer a table names writes by batch as she does one by one', () => {
  test(
    'API-TABLES-RECORDS-BATCH-POST-033: a viewer whom a table names in its write grants, by name or through all, creates, updates, deletes and upserts by batch exactly as she does one record at a time',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: the survey desk with three rows in each table, and Zoé, who
      // holds the viewer account role
      await startServerWithSchema(namedViewerApp)
      await executeQuery([seedSurveyRows('site_visits'), seedSurveyRows('guestbook')])
      await createAuthenticatedViewer({
        email: 'zoe.marchand@survey.example',
        password: 'Survey-Pass-2026!',
        name: 'Zoé Marchand',
      })

      // WHEN: she writes every way the records API offers, on the table that
      // names her and on the table open to all
      const named = await writeEveryWay(request, 'site_visits', 'Zoé')
      const open = await writeEveryWay(request, 'guestbook', 'Zoé')

      // THEN (control): the single-record routes admit her on both tables —
      // the grant that names her is a grant she holds
      for (const answers of [named, open]) {
        expect(answers.create).toBe(201)
        expect(answers.update).toBe(200)
        expect(answers.delete).toBe(204)
      }

      // THEN: every batch route admits her as the single-record routes did
      const batchAdmitted = {
        batchCreate: 201,
        batchUpdate: 200,
        batchDelete: 200,
        batchUpsert: 200,
      }
      expect(named).toMatchObject(batchAdmitted)
      expect(open).toMatchObject(batchAdmitted)

      // AND: what each batch wrote is on disk, in both tables
      for (const table of ['site_visits', 'guestbook']) {
        const live = await executeQuery(
          `SELECT title, name FROM ${table} WHERE deleted_at IS NULL ORDER BY title`
        )
        expect(live.rows, table).toEqual([
          { title: 'Place Bellecour', name: 'Zoé amended by batch' },
          { title: 'Zoé alone', name: null },
          { title: 'Zoé by batch', name: null },
          { title: 'Zoé by upsert', name: 'Zoé' },
        ])
      }
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-POST-034: a viewer whom a table reaches only through her group reads it, but writes nothing on it, one record at a time or by batch',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the survey desk, and Bastien, who holds the viewer account role
      // and belongs to the field-crew group `crew_notes` grants
      await startServerWithSchema(namedViewerApp)
      await executeQuery(seedSurveyRows('crew_notes'))
      await createAuthenticatedAdmin({
        email: 'ines@survey.example',
        password: 'Survey-Admin-2026!',
      })
      const { user } = await createAuthenticatedViewer({
        email: 'bastien.roux@survey.example',
        password: 'Survey-Pass-2026!',
        name: 'Bastien Roux',
      })
      await signIn({ email: 'ines@survey.example', password: 'Survey-Admin-2026!' })
      const added = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: await getTeamId(request, 'field-crew'), userId: user.id },
      })
      expect(added.status()).toBe(200)
      await signIn({ email: 'bastien.roux@survey.example', password: 'Survey-Pass-2026!' })

      // AND (control): his group really opens the table to him
      expect((await request.get('/api/tables/crew_notes/records')).status()).toBe(200)

      // WHEN: he writes every way the records API offers
      const answers = await writeEveryWay(request, 'crew_notes', 'Bastien')

      // THEN: a group grant never lets a viewer write — every route answers
      // the 404 of a missing record, alone or by batch
      expect(answers).toEqual({
        create: 404,
        update: 404,
        delete: 404,
        batchCreate: 404,
        batchUpdate: 404,
        batchDelete: 404,
        batchUpsert: 404,
      })

      // AND: the three rows are exactly as seeded
      const rows = await executeQuery(
        'SELECT id, title, name FROM crew_notes WHERE deleted_at IS NULL ORDER BY id'
      )
      expect(rows.rows.map((r) => [Number(r.id), r.title, r.name])).toEqual([
        [100, 'Quai de Saône', 'Claire Dubois'],
        [101, 'Pont Lafayette', 'Claire Dubois'],
        [102, 'Place Bellecour', 'Malik Benali'],
      ])
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-POST-035: a viewer named in the write grants of a table she may not read is refused its writes on stored records exactly as a member is, alone or by batch',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: `payroll`, readable by admins only, whose writes name both the
      // member and the viewer roles; Hugo is a member, Zoé a viewer
      await startServerWithSchema(namedViewerApp)
      await executeQuery(seedSurveyRows('payroll'))
      await createAuthenticatedMember({
        email: 'hugo.lambert@survey.example',
        password: 'Survey-Pass-2026!',
        name: 'Hugo Lambert',
      })
      await createAuthenticatedViewer({
        email: 'zoe.marchand@survey.example',
        password: 'Survey-Pass-2026!',
        name: 'Zoé Marchand',
      })

      // WHEN: each amends and deletes a stored row, alone and by batch
      const askAs = async (email: string, who: string) => {
        await signIn({ email, password: 'Survey-Pass-2026!' })
        return {
          update: (
            await request.patch('/api/tables/payroll/records/100', {
              data: { fields: { name: `${who} amended alone` } },
            })
          ).status(),
          delete: (await request.delete('/api/tables/payroll/records/101')).status(),
          batchUpdate: (
            await request.patch('/api/tables/payroll/records/batch', {
              data: { records: [{ id: 102, fields: { name: `${who} amended by batch` } }] },
            })
          ).status(),
          batchDelete: (
            await request.delete('/api/tables/payroll/records/batch', { data: { ids: [100] } })
          ).status(),
        }
      }
      const member = await askAs('hugo.lambert@survey.example', 'Hugo')
      const viewer = await askAs('zoe.marchand@survey.example', 'Zoé')

      // THEN: being named in a write grant does not let a write reach a table
      // its caller may not read; the viewer is answered as the member is
      expect(member).toEqual({ update: 404, delete: 404, batchUpdate: 404, batchDelete: 404 })
      expect(viewer).toEqual(member)

      // AND: no stored row changed
      const rows = await executeQuery(
        'SELECT id, name FROM payroll WHERE deleted_at IS NULL ORDER BY id'
      )
      expect(rows.rows.map((r) => [Number(r.id), r.name])).toEqual([
        [100, 'Claire Dubois'],
        [101, 'Claire Dubois'],
        [102, 'Malik Benali'],
      ])
    }
  )
})

/**
 * The parcel desk again, run by a company whose top role is a custom one:
 * `engineer` at level 80, the built-in admin's own level, so it is the app's
 * admin-equivalent role. Its grants name `engineer` beside `member`.
 */
const parcelEngineerDeskApp = {
  name: 'parcel-desk-engineers',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'engineer', level: 80 }],
  },
  tables: [
    {
      id: 1,
      name: 'parcels',
      fields: [{ id: 1, name: 'tracking', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'engineer', 'member'] as readonly string[],
        create: ['admin', 'engineer', 'member'] as readonly string[],
        update: ['admin', 'engineer', 'member'] as readonly string[],
        delete: ['admin', 'engineer', 'member'] as readonly string[],
      },
    },
  ],
} as const

test.describe('US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: a permanent batch delete is an admin-equivalent role’s', () => {
  test(
    'API-TABLES-RECORDS-BATCH-DELETE-017: the app’s top custom role permanently deletes live rows alone and through both batch routes, as the built-in admin does',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedEngineer }) => {
      // GIVEN: three live parcels, and Karim, who holds `engineer`
      await startServerWithSchema(parcelEngineerDeskApp)
      await executeQuery(PARCEL_ROWS)
      await createAuthenticatedEngineer({ email: 'karim@parcels.example' })

      // WHEN: he permanently deletes one parcel alone, then one through each
      // batch route
      const single = await request.delete('/api/tables/parcels/records/100?permanent=true')
      const viaDelete = await request.delete('/api/tables/parcels/records/batch', {
        data: { ids: [101], permanent: true },
      })
      const viaPost = await request.post('/api/tables/parcels/records/batch/delete', {
        data: { ids: [102], permanent: true },
      })

      // THEN: all three are accepted
      expect(single.status()).toBe(200)
      expect(viaDelete.status()).toBe(200)
      expect(viaPost.status()).toBe(200)

      // AND: no parcel is left, trashed or not
      const rows = await executeQuery('SELECT id FROM parcels')
      expect(rows.rows).toEqual([])
    }
  )
})

/**
 * The built-in `admin` always deletes for good by batch
 * (`API-TABLES-RECORDS-BATCH-DELETE-018`, `-019`).
 *
 * The parcel desk once more, in a company whose custom `director` (level 90)
 * outranks the built-in `admin` (level 80). The built-in `admin` always counts as admin-equivalent,
 * in addition to the app's top role; a role below `admin` is refused.
 */
const parcelDirectorDeskApp = {
  name: 'parcel-desk-directors',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'director', level: 90 },
      { name: 'supervisor', level: 60 },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'parcels',
      fields: [{ id: 1, name: 'tracking', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'director', 'supervisor'] as readonly string[],
        create: ['admin', 'director', 'supervisor'] as readonly string[],
        delete: ['admin', 'director', 'supervisor'] as readonly string[],
      },
    },
  ],
} as const

/** Create an account holding `role` on the parcel desk, and sign in as it. */
async function signInAsParcelRole(
  fixtures: {
    readonly executeQuery: ExecuteQueryFn
    readonly signIn: (data: SignInData) => Promise<AuthResult>
    readonly createAuthenticatedUser: (data?: Partial<SignUpData>) => Promise<AuthResult>
  },
  role: string,
  email: string
): Promise<void> {
  const password = 'Parcel-Pass-2026!'
  const { user } = await fixtures.createAuthenticatedUser({ email, password, name: email })
  await fixtures.executeQuery(`UPDATE auth.user SET role = $1 WHERE id = $2`, [role, user.id])
  await fixtures.signIn({ email, password })
}

/** A permanent delete of parcel 101 through one batch route and of 102 through the other. */
async function permanentBatchDeletes(request: APIRequestContext) {
  return {
    viaDelete: (
      await request.delete('/api/tables/parcels/records/batch', {
        data: { ids: [101], permanent: true },
      })
    ).status(),
    viaPost: (
      await request.post('/api/tables/parcels/records/batch/delete', {
        data: { ids: [102], permanent: true },
      })
    ).status(),
  }
}

test.describe('US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: the built-in admin always deletes for good by batch', () => {
  test(
    'API-TABLES-RECORDS-BATCH-DELETE-018: in an app whose custom role outranks admin, the built-in admin still permanently deletes through both batch routes',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, signIn, createAuthenticatedUser }) => {
      // GIVEN: three live parcels, and Inès, who holds the built-in `admin` role
      await startServerWithSchema(parcelDirectorDeskApp)
      await executeQuery(PARCEL_ROWS)
      await signInAsParcelRole(
        { executeQuery, signIn, createAuthenticatedUser },
        'admin',
        'ines@parcels.example'
      )

      // AND (control): her batch delete grant is real — she trashes a parcel by batch
      expect(
        (
          await request.delete('/api/tables/parcels/records/batch', { data: { ids: [100] } })
        ).status()
      ).toBe(200)

      // WHEN: she permanently deletes a parcel through each batch route
      const answers = await permanentBatchDeletes(request)

      // THEN: both are accepted, and neither parcel is left
      expect(answers).toEqual({ viaDelete: 200, viaPost: 200 })
      const rows = await executeQuery('SELECT id FROM parcels WHERE id IN (101, 102)')
      expect(rows.rows).toEqual([])
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-DELETE-019: in the same app the top custom role permanently deletes by batch, and a role below admin is refused on both batch routes',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, signIn, createAuthenticatedUser }) => {
      const fixtures = { executeQuery, signIn, createAuthenticatedUser }
      // GIVEN: three live parcels; Sam is a supervisor granted delete
      await startServerWithSchema(parcelDirectorDeskApp)
      await executeQuery(PARCEL_ROWS)
      await signInAsParcelRole(fixtures, 'supervisor', 'sam@parcels.example')

      // WHEN: he permanently deletes a parcel through each batch route
      const supervisor = await permanentBatchDeletes(request)

      // THEN: both answer as for a missing record, and the parcels are live
      expect(supervisor).toEqual({ viaDelete: 404, viaPost: 404 })
      const live = await executeQuery('SELECT id FROM parcels WHERE deleted_at IS NULL ORDER BY id')
      expect(live.rows.map((r) => Number(r.id))).toEqual([100, 101, 102])

      // WHEN: Dana, a director, does the same
      await signInAsParcelRole(fixtures, 'director', 'dana@parcels.example')
      const director = await permanentBatchDeletes(request)

      // THEN: both are accepted, and neither parcel is left
      expect(director).toEqual({ viaDelete: 200, viaPost: 200 })
      expect((await executeQuery('SELECT id FROM parcels WHERE id IN (101, 102)')).rows).toEqual([])
    }
  )
})

/**
 * A clinic's appointment book: every member reads it, only an admin may
 * reschedule or cancel. The two form-encoded bulk routes behind a data table's
 * selection toolbar (`POST /records/bulk-update`, `POST /records/bulk-delete`)
 * must refuse a member exactly as the single-record routes do — 404, as for a
 * missing record — never a 403 that confirms the table holds records the
 * caller may not change.
 */
const clinicAppointmentsApp = {
  name: 'clinic-appointments',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'appointments',
      fields: [
        { id: 1, name: 'patient', type: 'single-line-text' as const },
        { id: 2, name: 'slot', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'] as readonly string[],
        update: ['admin'] as readonly string[],
        delete: ['admin'] as readonly string[],
      },
    },
  ],
} as const

const APPOINTMENT_ROWS = `INSERT INTO appointments (id, patient, slot) VALUES (100, 'Jeanne Roux', 'Tuesday 09:00'), (101, 'Paul Lemaire', 'Tuesday 09:30')`

/** A Tuesday list one appointment longer than a bulk change may carry: ids 1000 to 1100. */
const TUESDAY_LIST_IDS: readonly number[] = Array.from({ length: 101 }, (_, i) => 1000 + i)

const TUESDAY_LIST_ROWS = `INSERT INTO appointments (id, patient, slot) VALUES ${TUESDAY_LIST_IDS.map(
  (id, i) =>
    `(${String(id)}, 'Patient ${String(i + 1)}', 'Tuesday ${String(8 + Math.floor(i / 12)).padStart(2, '0')}:${String((i % 12) * 5).padStart(2, '0')}')`
).join(', ')}`

test.describe('US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: the bulk form routes refuse as the single-record routes do', () => {
  test(
    'API-TABLES-RECORDS-BATCH-DELETE-020: a member without delete permission is refused a bulk-form delete with the 404 the single-record delete answers, and no appointment is removed',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two appointments, and a member who may read but not cancel them
      await startServerWithSchema(clinicAppointmentsApp)
      await executeQuery(APPOINTMENT_ROWS)
      await createAuthenticatedMember({ email: 'ines@clinic.example' })
      const readable = await request.get('/api/tables/appointments/records')
      expect(readable.status()).toBe(200)

      // AND (reference): the single-record delete refuses her as for a missing record
      const single = await request.delete('/api/tables/appointments/records/100')
      expect(single.status()).toBe(404)

      // WHEN: she cancels both through the bulk form route
      const bulk = await request.post('/api/tables/appointments/records/bulk-delete', {
        form: { _ids: JSON.stringify([100, 101]) },
      })

      // THEN: she gets the same 404, and both appointments are still live
      expect.soft(bulk.status()).toBe(404)
      expect.soft(await bulk.text()).not.toMatch(/permission/i)
      const live = await executeQuery(
        'SELECT id FROM appointments WHERE deleted_at IS NULL ORDER BY id'
      )
      expect(live.rows.map((r) => Number(r.id))).toEqual([100, 101])
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-PATCH-022: a member without update permission is refused a bulk-form update with the 404 the single-record update answers, and no appointment changes',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two appointments, and a member who may read but not reschedule them
      await startServerWithSchema(clinicAppointmentsApp)
      await executeQuery(APPOINTMENT_ROWS)
      await createAuthenticatedMember({ email: 'ines@clinic.example' })
      const readable = await request.get('/api/tables/appointments/records')
      expect(readable.status()).toBe(200)

      // AND (reference): the single-record update refuses her as for a missing record
      const single = await request.patch('/api/tables/appointments/records/100', {
        data: { fields: { slot: 'Friday 17:00' } },
      })
      expect(single.status()).toBe(404)

      // WHEN: she reschedules both through the bulk form route
      const bulk = await request.post('/api/tables/appointments/records/bulk-update', {
        form: { _ids: JSON.stringify([100, 101]), _data: JSON.stringify({ slot: 'Friday 17:00' }) },
      })

      // THEN: she gets the same 404, and both slots are unchanged
      expect.soft(bulk.status()).toBe(404)
      expect.soft(await bulk.text()).not.toMatch(/permission/i)
      const slots = await executeQuery('SELECT slot FROM appointments ORDER BY id')
      expect(slots.rows.map((r) => r.slot)).toEqual(['Tuesday 09:00', 'Tuesday 09:30'])
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-PATCH-035: a bulk-form update takes at most 100 records, as the batch update does: 101 are refused whole with 400 and change nothing, 100 are applied, and a member without update permission still gets 404',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a clinic's Tuesday list of 101 appointments, and its admin
      await startServerWithSchema(clinicAppointmentsApp)
      await executeQuery(TUESDAY_LIST_ROWS)
      await createAuthenticatedAdmin({ email: 'claire@clinic.example' })

      // WHEN: she moves the whole Tuesday list to Friday in one bulk-form update
      const tooMany = await request.post('/api/tables/appointments/records/bulk-update', {
        form: {
          _ids: JSON.stringify(TUESDAY_LIST_IDS),
          _data: JSON.stringify({ slot: 'Friday 08:00' }),
        },
      })

      // THEN: the update is refused whole with 400, its message naming the most
      // one bulk change may carry, and no appointment moved
      expect(tooMany.status()).toBe(400)
      const refusal = (await tooMany.json()) as { success?: unknown; message?: unknown }
      expect(refusal.success).toBe(false)
      expect(String(refusal.message)).toMatch(/\b100\b/)
      const moved = await executeQuery(
        `SELECT CAST(COUNT(*) AS INTEGER) AS n FROM appointments WHERE slot = 'Friday 08:00'`
      )
      expect(Number(moved.rows[0]?.n)).toBe(0)

      // AND: the first 100 of them, sent alone, move as the batch update moves them
      const hundred = await request.post('/api/tables/appointments/records/bulk-update', {
        form: {
          _ids: JSON.stringify(TUESDAY_LIST_IDS.slice(0, 100)),
          _data: JSON.stringify({ slot: 'Friday 08:00' }),
        },
      })
      expect(hundred.status()).toBe(200)
      const movedNow = await executeQuery(
        `SELECT CAST(COUNT(*) AS INTEGER) AS n FROM appointments WHERE slot = 'Friday 08:00'`
      )
      expect(Number(movedNow.rows[0]?.n)).toBe(100)

      // AND: a member who may not reschedule is still told 404, whatever the count
      await createAuthenticatedMember({ email: 'ines@clinic.example' })
      const member = await request.post('/api/tables/appointments/records/bulk-update', {
        form: {
          _ids: JSON.stringify(TUESDAY_LIST_IDS),
          _data: JSON.stringify({ slot: 'Saturday 10:00' }),
        },
      })
      expect(member.status()).toBe(404)
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-DELETE-023: a bulk-form delete takes at most 100 records, as the batch delete does: 101 are refused whole with 400 and remove nothing, 100 are removed, and a member without delete permission still gets 404',
    { tag: ['@spec', '@domain:api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a clinic's Tuesday list of 101 appointments, and its admin
      await startServerWithSchema(clinicAppointmentsApp)
      await executeQuery(TUESDAY_LIST_ROWS)
      await createAuthenticatedAdmin({ email: 'claire@clinic.example' })

      // WHEN: she cancels the whole Tuesday list in one bulk-form delete
      const tooMany = await request.post('/api/tables/appointments/records/bulk-delete', {
        form: { _ids: JSON.stringify(TUESDAY_LIST_IDS) },
      })

      // THEN: the delete is refused whole with 400, its message naming the most
      // one bulk change may carry, and every appointment is still live
      expect(tooMany.status()).toBe(400)
      const refusal = (await tooMany.json()) as { success?: unknown; message?: unknown }
      expect(refusal.success).toBe(false)
      expect(String(refusal.message)).toMatch(/\b100\b/)
      const live = await executeQuery(
        'SELECT CAST(COUNT(*) AS INTEGER) AS n FROM appointments WHERE deleted_at IS NULL'
      )
      expect(Number(live.rows[0]?.n)).toBe(101)

      // AND: the first 100 of them, sent alone, are cancelled as the batch delete cancels them
      const hundred = await request.post('/api/tables/appointments/records/bulk-delete', {
        form: { _ids: JSON.stringify(TUESDAY_LIST_IDS.slice(0, 100)) },
      })
      expect(hundred.status()).toBe(200)
      const left = await executeQuery(
        'SELECT id FROM appointments WHERE deleted_at IS NULL ORDER BY id'
      )
      expect(left.rows.map((r) => Number(r.id))).toEqual([TUESDAY_LIST_IDS[100]])

      // AND: a member who may not cancel is still told 404, whatever the count
      await createAuthenticatedMember({ email: 'ines@clinic.example' })
      const member = await request.post('/api/tables/appointments/records/bulk-delete', {
        form: { _ids: JSON.stringify(TUESDAY_LIST_IDS) },
      })
      expect(member.status()).toBe(404)
    }
  )
})

/**
 * A workshop's quote desk: the quotes are a scope table whose fields only the
 * admin and the invoicing role read, while a member may write and delete
 * them. A member therefore lists only the quotes a grant gives him the
 * invoicing role on — and a quote his list does not admit is, to him, a quote
 * that does not exist: changing or deleting it, alone or by batch, answers
 * exactly as changing or deleting a missing quote, and leaves it untouched.
 */
const quoteDeskApp = {
  name: 'atelier-nord-quote-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
        { id: 3, name: 'billing_email', type: 'email' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'], write: ['admin', 'member'] },
          { field: 'amount', read: ['admin', 'accounting-read'], write: ['admin', 'member'] },
          {
            field: 'billing_email',
            read: ['admin', 'accounting-read'],
            write: ['admin', 'member'],
          },
        ],
      },
    },
  ],
} as const

/** Hugo Martin, who holds the app's member role. */
const HUGO = {
  email: 'hugo@atelier-nord.example',
  password: 'HugoNord1234!',
  name: 'Hugo Martin',
} as const

/**
 * Three quotes, created by the signed-in admin, with Hugo granted the
 * invoicing role on DV-2026-0142 and DV-2026-0081 — never on DV-2026-0072.
 * Answers each quote's id by its reference.
 */
const seedQuoteDesk = async (
  request: APIRequestContext,
  hugoId: string
): Promise<Readonly<Record<string, string>>> => {
  const ids: Record<string, string> = {}
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids[reference] = String(((await quote.json()) as { readonly id: string | number }).id)
  }
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: hugoId,
        table_slug: 'quotes',
        record_ids: [ids['DV-2026-0142'], ids['DV-2026-0081']],
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
  return ids
}

/** A response as its status and body, the two a missing record's answer is compared on. */
const answerOf = async (sent: Promise<APIResponse>) => {
  const response = await sent
  return { status: response.status(), body: await response.text() }
}

/** A quote id shaped as the desk's keys are, that no quote holds. */
const MISSING_QUOTE = 'b7c1e0a4-5d2f-4c3e-9a1b-2f6d8e4c7a90'

test.describe('US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: a quote its writer may not list is, to its writer, a quote that does not exist', () => {
  test(
    'API-TABLES-RECORDS-BATCH-PATCH-028: an update of a record its writer’s list does not admit answers exactly as an update of a record that does not exist, alone and by batch, and changes nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: three quotes, and Hugo, an app member granted two of them
      await startServerWithSchema(quoteDeskApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const ids = await seedQuoteDesk(request, hugo.user.id)
      const kept = ids['DV-2026-0072']!

      // WHEN: Hugo lists the quotes
      await signIn(HUGO)
      const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
        records: { id: string | number }[]
      }

      // CONTROL: he lists the two quotes his grant admits, not DV-2026-0072
      expect(listed.records.map((quote) => String(quote.id)).sort()).toEqual(
        [ids['DV-2026-0142'], ids['DV-2026-0081']].sort()
      )

      // CONTROL: he updates a quote he lists, alone and by batch
      expect(
        (
          await request.patch(`/api/tables/quotes/records/${ids['DV-2026-0142']}`, {
            data: { fields: { amount: 18_900 } },
          })
        ).status()
      ).toBe(200)
      expect(
        (
          await request.patch('/api/tables/quotes/records/batch', {
            data: { records: [{ id: ids['DV-2026-0081'], fields: { amount: 12_500 } }] },
          })
        ).status()
      ).toBe(200)

      // WHEN: he updates a quote that does not exist, then DV-2026-0072, alone
      const missingOne = await request.patch(`/api/tables/quotes/records/${MISSING_QUOTE}`, {
        data: { fields: { amount: 1 } },
      })
      const keptOne = await request.patch(`/api/tables/quotes/records/${kept}`, {
        data: { fields: { amount: 1 } },
      })

      // THEN: DV-2026-0072 answers as the missing quote, status and body
      expect(missingOne.status()).toBe(404)
      expect(keptOne.status()).toBe(missingOne.status())
      expect(await keptOne.text()).toBe(await missingOne.text())

      // WHEN: he updates each of them by batch
      const missingBatch = await request.patch('/api/tables/quotes/records/batch', {
        data: { records: [{ id: MISSING_QUOTE, fields: { amount: 2 } }] },
      })
      const keptBatch = await request.patch('/api/tables/quotes/records/batch', {
        data: { records: [{ id: kept, fields: { amount: 2 } }] },
      })

      // THEN: DV-2026-0072 answers as the missing quote again, status and body
      expect(keptBatch.status()).toBe(missingBatch.status())
      expect(await keptBatch.text()).toBe(await missingBatch.text())

      // AND: DV-2026-0072 is left as the admin wrote it
      const { rows } = await executeQuery('SELECT amount FROM quotes WHERE id = $1', [kept])
      expect(Number(rows[0]?.amount)).toBe(9800)
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-DELETE-021: a delete of a record its writer’s list does not admit answers exactly as a delete of a record that does not exist, alone and on both batch routes, and deletes nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: three quotes, and Hugo, an app member granted two of them
      await startServerWithSchema(quoteDeskApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const ids = await seedQuoteDesk(request, hugo.user.id)

      // AND: two more quotes no grant of his names, so each door is asked
      // about a quote of its own that is still live
      const kept = [ids['DV-2026-0072']!]
      for (const reference of ['DV-2026-0093', 'DV-2026-0104']) {
        const quote = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference, amount: 4300 } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
        kept.push(String(((await quote.json()) as { readonly id: string | number }).id))
      }

      await signIn(HUGO)
      // CONTROL: he deletes the quotes he lists, one alone and one by batch
      expect(
        (await request.delete(`/api/tables/quotes/records/${ids['DV-2026-0142']}`)).status()
      ).toBeLessThan(300)
      expect(
        (
          await request.post('/api/tables/quotes/records/batch/delete', {
            data: { ids: [ids['DV-2026-0081']] },
          })
        ).status()
      ).toBe(200)

      for (const [door, send] of [
        [
          0,
          (ids: readonly string[]) =>
            request.post('/api/tables/quotes/records/batch/delete', { data: { ids } }),
        ],
        [
          1,
          (ids: readonly string[]) =>
            request.delete('/api/tables/quotes/records/batch', { data: { ids } }),
        ],
      ] as const) {
        // WHEN: he deletes a quote that does not exist, then one he may not list, by batch
        const missingBatch = await send([MISSING_QUOTE])
        const keptBatch = await send([kept[door]!])

        // THEN: that quote answers as the missing one, status and body
        expect(missingBatch.status()).toBe(404)
        expect(keptBatch.status()).toBe(missingBatch.status())
        expect(await keptBatch.text()).toBe(await missingBatch.text())
      }

      // WHEN: he deletes a quote that does not exist, then the last he may not list, alone
      const missingOne = await request.delete(`/api/tables/quotes/records/${MISSING_QUOTE}`)
      const keptOne = await request.delete(`/api/tables/quotes/records/${kept[2]}`)

      // THEN: that quote answers as the missing one, status and body
      expect(missingOne.status()).toBe(404)
      expect(keptOne.status()).toBe(missingOne.status())
      expect(await keptOne.text()).toBe(await missingOne.text())

      // AND: the three quotes he may not list are still live, and only they
      const { rows } = await executeQuery(
        'SELECT reference FROM quotes WHERE deleted_at IS NULL ORDER BY id'
      )
      expect(rows.map((row) => row.reference).sort()).toEqual([
        'DV-2026-0072',
        'DV-2026-0093',
        'DV-2026-0104',
      ])
    }
  )
})

/**
 * An accounting desk whose invoices freeze once validated or paid: the
 * number, customer and amount can no longer change, and the invoice can no
 * longer be deleted. A rule binds every caller, the admin included, so each
 * batch below is sent by the admin — no permission shortcut can explain a
 * write that lands.
 *
 * The batch routes are atomic under a rule: one refused record refuses the
 * whole request, and `errors` names every refused record with its position.
 */
const FROZEN_INVOICE = 'A validated invoice is final: issue a credit note instead.'
const FROZEN_RULE = 'invoice-frozen-once-validated'

const frozenInvoicesApp = {
  name: 'accounting-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'customer', type: 'single-line-text' as const },
        { id: 3, name: 'amount', type: 'number' as const },
        {
          id: 4,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'validated', 'paid'],
        },
      ],
      rules: [
        {
          name: FROZEN_RULE,
          kind: 'lock' as const,
          when: { field: 'status', operator: 'in' as const, value: ['validated', 'paid'] },
          fields: ['number', 'customer', 'amount'],
          blocks: ['update' as const, 'delete' as const],
          message: FROZEN_INVOICE,
        },
      ],
    },
  ],
}

/**
 * The regression's last boot: the quote desk with the accounting desk's
 * invoices beside its quotes, so the rule's batch steps share the boot.
 */
const quoteAndInvoiceDeskApp = {
  ...quoteDeskApp,
  tables: [...quoteDeskApp.tables, { ...frozenInvoicesApp.tables[0], id: 2 }],
}

/** Two drafts and two frozen invoices, interleaved so a refused row sits between free ones. */
const INVOICE_ROWS = `INSERT INTO invoices (id, number, customer, amount, status) VALUES
  (101, 'INV-2026-0041', 'Brasserie Duval', 840, 'draft'),
  (102, 'INV-2026-0042', 'Maison Lefort', 1200, 'validated'),
  (103, 'INV-2026-0043', 'Atelier Nord', 460, 'draft'),
  (104, 'INV-2026-0044', 'Librairie Vasseur', 2300, 'paid')`

const storedInvoices = async (executeQuery: ExecuteQueryFn) =>
  (
    await executeQuery(
      'SELECT id, number, customer, amount, deleted_at IS NULL AS live FROM invoices ORDER BY id'
    )
  ).rows.map((row) => ({
    id: Number(row.id),
    number: row.number,
    customer: row.customer,
    amount: Number(row.amount),
    live: row.live === true || row.live === 1,
  }))

const INVOICES_AS_SEEDED = [
  { id: 101, number: 'INV-2026-0041', customer: 'Brasserie Duval', amount: 840, live: true },
  { id: 102, number: 'INV-2026-0042', customer: 'Maison Lefort', amount: 1200, live: true },
  { id: 103, number: 'INV-2026-0043', customer: 'Atelier Nord', amount: 460, live: true },
  { id: 104, number: 'INV-2026-0044', customer: 'Librairie Vasseur', amount: 2300, live: true },
]

/** A whole-batch refusal by the rule: the envelope, then one `errors` item per refused row. */
const expectBatchRefusedByTheRule = async (
  response: APIResponse,
  refused: readonly Record<string, unknown>[]
) => {
  expect(response.status(), await response.text()).toBe(400)
  const body = (await response.json()) as {
    success: boolean
    code: string
    message: string
    rule: string
    errors: readonly Record<string, unknown>[]
  }
  expect(body).toMatchObject({
    success: false,
    code: 'VALIDATION_ERROR',
    message: FROZEN_INVOICE,
    rule: FROZEN_RULE,
  })
  expect(body.errors).toHaveLength(refused.length)
  refused.forEach((item, position) => {
    expect(body.errors[position]).toMatchObject({
      ...item,
      rule: FROZEN_RULE,
      message: FROZEN_INVOICE,
    })
  })
}

test.describe('US-RECORDS-API-BATCH-OPERATIONS-UPSERT-PARITY: a batch breaking a rule of the table writes nothing', () => {
  test(
    'API-TABLES-RECORDS-BATCH-PATCH-031: a batch update in which records break a rule of the table writes no record, and the 400 lists each refused record with its position, the rule and its message',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: two drafts and two frozen invoices, and the accountant signed in as admin
      await startServerWithSchema(frozenInvoicesApp)
      await executeQuery(INVOICE_ROWS)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })

      // WHEN: one batch raises every invoice by ten per cent
      const refused = await request.patch('/api/tables/invoices/records/batch', {
        data: {
          records: [
            { id: 101, fields: { amount: 924 } },
            { id: 102, fields: { amount: 1320 } },
            { id: 103, fields: { amount: 506 } },
            { id: 104, fields: { amount: 2530 } },
          ],
        },
      })

      // THEN: the batch is refused, naming the two frozen invoices at their positions
      await expectBatchRefusedByTheRule(refused, [
        { index: 1, recordId: '102', field: 'amount' },
        { index: 3, recordId: '104', field: 'amount' },
      ])

      // AND: no invoice changed, the drafts included
      expect(await storedInvoices(executeQuery)).toEqual(INVOICES_AS_SEEDED)

      // WHEN (control): the same raise is sent for the drafts alone
      const drafts = await request.patch('/api/tables/invoices/records/batch', {
        data: {
          records: [
            { id: 101, fields: { amount: 924 } },
            { id: 103, fields: { amount: 506 } },
          ],
        },
      })

      // THEN: it lands, so the refusal above was the rule's and not the route's
      expect(drafts.status(), await drafts.text()).toBe(200)
      expect((await storedInvoices(executeQuery)).map((invoice) => invoice.amount)).toEqual([
        924, 1200, 506, 2300,
      ])
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-UPSERT-019: an upsert whose matched record breaks a lock of the table writes no record, and the 400 lists the refused row with its position',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the four invoices, synced from the accounting export on their number
      await startServerWithSchema(frozenInvoicesApp)
      await executeQuery(INVOICE_ROWS)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })
      const upsert = (records: readonly Record<string, unknown>[]) =>
        request.post('/api/tables/invoices/records/upsert', {
          data: { records: records.map((fields) => ({ fields })), fieldsToMergeOn: ['number'] },
        })

      // WHEN: the export brings a new invoice and a new amount for the validated one
      const refused = await upsert([
        { number: 'INV-2026-0050', customer: 'Café des Arts', amount: 310, status: 'draft' },
        { number: 'INV-2026-0042', amount: 1350 },
      ])

      // THEN: the upsert is refused, naming the matched validated invoice at its position
      await expectBatchRefusedByTheRule(refused, [{ index: 1, recordId: '102', field: 'amount' }])

      // AND: the new invoice was not created and the validated one kept its amount
      expect(await storedInvoices(executeQuery)).toEqual(INVOICES_AS_SEEDED)

      // WHEN (control): the export brings a new invoice that is already validated
      const created = await upsert([
        { number: 'INV-2026-0051', customer: 'Café des Arts', amount: 310, status: 'validated' },
      ])

      // THEN: it is created — a lock is judged on the stored record, and an
      // unmatched row has none
      expect(created.status(), await created.text()).toBe(200)
      const { rows } = await executeQuery(
        "SELECT amount, status FROM invoices WHERE number = 'INV-2026-0051'"
      )
      expect(rows.map((row) => ({ amount: Number(row.amount), status: row.status }))).toEqual([
        { amount: 310, status: 'validated' },
      ])
    }
  )

  test(
    'API-TABLES-RECORDS-BATCH-DELETE-022: a batch delete including a record a lock keeps from deletion deletes no record, and the 400 lists the refused record',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the four invoices, and the accountant signed in as admin
      await startServerWithSchema(frozenInvoicesApp)
      await executeQuery(INVOICE_ROWS)
      await createAuthenticatedAdmin({ email: 'claire@compta-duval.example' })

      for (const send of [
        (ids: readonly number[]) =>
          request.post('/api/tables/invoices/records/batch/delete', { data: { ids } }),
        (ids: readonly number[]) =>
          request.delete('/api/tables/invoices/records/batch', { data: { ids } }),
      ]) {
        // WHEN: a draft and the validated invoice are deleted together
        const refused = await send([101, 102])

        // THEN: the delete is refused, naming the validated invoice at its position
        await expectBatchRefusedByTheRule(refused, [{ index: 1, recordId: '102' }])

        // AND: both invoices are still live
        expect(await storedInvoices(executeQuery)).toEqual(INVOICES_AS_SEEDED)
      }

      // WHEN (control): the two drafts are deleted together
      const drafts = await request.post('/api/tables/invoices/records/batch/delete', {
        data: { ids: [101, 103] },
      })

      // THEN: they go to the trash, and the frozen invoices stay
      expect(drafts.status(), await drafts.text()).toBe(200)
      expect((await storedInvoices(executeQuery)).map((invoice) => invoice.live)).toEqual([
        false,
        true,
        false,
        true,
      ])
    }
  )
})
