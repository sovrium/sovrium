/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Batch upsert parity and constraint handling
 *
 * batch-delete-restore-and-upsert-records.spec.ts owns the base lifecycle and synchronization
 * contract (soft delete, restore, and match-on-fields upsert); this file owns the guarantee that
 * the UPSERT endpoint behaves like the write paths beside it — the value it stores, and the status
 * and wording it answers with when a constraint rejects the write.
 *
 * Three seams, all cross-dialect (`eachDialect`) because each is invisible on
 * exactly one engine:
 *   1. the UPDATE branch must store arrays as arrays at arity 0, 1 and many
 *      (UPSERT-007..009) — at arity 1 the corruption is SILENT
 *   2. the CREATE branch must map a not-null violation to the same client-safe
 *      400 wording batch create uses, not a 500 (UPSERT-010/011)
 *   3. both branches must answer 409 on a unique violation (UPSERT-012..014)
 *
 * And the rule every write path shares: that 409 is answered only to a caller
 * who may read the record holding the value; anyone else gets the 404 a write
 * out of her reach gets (UPSERT-016/017).
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion
 * 2. @regression tests - siblings, one per seam; coverage is COLLECTIVE (the
 *    upsert-matches-live-records story, UPSERT-015, rides in the first)
 */

/** Read an inventory row's `tags` back through the records API. */
const readTags = async (request: APIRequestContext, sku: string): Promise<unknown> => {
  const listed = await (await request.get('/api/tables/inventory/records')).json()
  const row = listed.records.find((r: { fields: Record<string, unknown> }) => r.fields.sku === sku)
  return row?.fields.tags
}

/** The records of `subscribers` a list answers, as `{ id, plan }`. */
const subscribersIn = async (
  request: APIRequestContext,
  path: '/api/tables/subscribers/records' | '/api/tables/subscribers/trash'
): Promise<readonly { readonly id: string; readonly plan: unknown }[]> => {
  const body = (await (await request.get(path)).json()) as {
    readonly records: readonly {
      readonly id: string | number
      readonly fields: Record<string, unknown>
    }[]
  }
  return body.records.map((record) => ({ id: String(record.id), plan: record.fields.plan }))
}

/**
 * A CRM where each member sees and edits only the contacts she owns. A contact
 * is synchronised from the CRM by its `crm_ref`, and an email address belongs
 * to one contact across the whole table — including contacts a member cannot see.
 */
const OWNED_CRM_CONTACTS = {
  name: 'crm-sync',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 44,
      name: 'contacts',
      fields: [
        { id: 1, name: 'crm_ref', type: 'single-line-text' as const, required: true, unique: true },
        { id: 2, name: 'email', type: 'email' as const, required: true, unique: true },
        { id: 3, name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
        write: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
}

/**
 * A meeting-room calendar synchronised from an external calendar by `ref`.
 * Each member sees and edits only her own bookings, and a room is booked once
 * per slot across the whole calendar: the uniqueness rule holds on the room
 * and the slot TOGETHER.
 */
const SYNCED_ROOM_BOOKINGS = {
  name: 'meeting-rooms',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 45,
      name: 'bookings',
      fields: [
        { id: 1, name: 'ref', type: 'single-line-text' as const, required: true, unique: true },
        { id: 2, name: 'room', type: 'single-line-text' as const, required: true },
        { id: 3, name: 'slot', type: 'single-line-text' as const, required: true },
        { id: 4, name: 'booked_by', type: 'single-line-text' as const },
      ],
      unique: [{ fields: ['room', 'slot'] }],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
      rowLevelPermissions: {
        read: { when: { field: 'booked_by', operator: 'eq' as const, value: '$currentUser.id' } },
        write: { when: { field: 'booked_by', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
}

/** The answer a write refused over a taken unique value gets, when the caller may be told. */
const UNIQUE_CONFLICT = {
  success: false,
  error: 'Conflict',
  message: 'Resource already exists',
  code: 'CONFLICT',
}

/** The answer every records route gives for something out of the caller's reach. */
const NOT_FOUND_REFUSAL = {
  success: false,
  error: 'Not Found',
  message: 'Resource not found',
  code: 'NOT_FOUND',
}

const NEWSLETTER = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 43,
      name: 'subscribers',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
        { id: 2, name: 'plan', type: 'single-line-text' as const, required: true },
      ],
    },
  ],
}

/**
 * API-TABLES-RECORDS-BATCH-UPSERT-015: an upsert whose merge value is held only
 * by a trashed record creates a live record and leaves the trashed one alone.
 */
const expectUpsertToIgnoreTheTrash = async (
  dialect: string,
  request: APIRequestContext,
  upsert: (plan: string) => Promise<{ readonly created: number; readonly updated: number }>,
  trashedId: string
): Promise<void> => {
  // WHEN: a sync sends Inès's address again, on a new plan
  const first = await upsert('weekly')

  // THEN: a record is created, none updated
  expect(first, `the first sync (${dialect})`).toEqual({ created: 1, updated: 0 })

  // AND: the live list holds the new record on the new plan …
  const live = await subscribersIn(request, '/api/tables/subscribers/records')
  expect(
    live.map((record) => record.plan),
    `live plans (${dialect})`
  ).toEqual(['weekly'])
  expect(live[0]?.id, `the live record is not the trashed one (${dialect})`).not.toBe(trashedId)

  // AND: … and the trashed record is untouched, still in the trash
  expect(
    await subscribersIn(request, '/api/tables/subscribers/trash'),
    `trash (${dialect})`
  ).toEqual([{ id: trashedId, plan: 'monthly' }])

  // WHEN: the same sync runs again
  const second = await upsert('weekly')

  // THEN: it now matches the live record — replaying converges (control)
  expect(second, `the replayed sync (${dialect})`).toEqual({ created: 0, updated: 1 })
}

const REGISTRY = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 42,
      name: 'assets',
      fields: [
        // The merge key is deliberately NOT unique-constrained, so a
        // collision can only come from `code` and the branch under test is
        // unambiguous.
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'code', type: 'single-line-text' as const, unique: true },
      ],
    },
  ],
}

const SEED = {
  records: [{ fields: { sku: 'ALPHA', code: 'C1' } }, { fields: { sku: 'BRAVO', code: 'C2' } }],
  matchFields: ['sku'],
}

const PARTS_CATALOGUE = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 41,
      name: 'parts',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'label', type: 'single-line-text' as const, required: true },
      ],
    },
  ],
}

test.describe('US-RECORDS-API-BATCH-OPERATIONS-UPSERT-PARITY: Batch upsert parity and constraint handling', () => {
  // ==========================================================================
  // Batch upsert's UPDATE branch and array-valued fields
  //
  // The UPDATE branch binds an array as the batch update does (`bindJsonb`), never as a bare value.
  //
  // The arity matters, which is why this is three tests and not one. A bound array expands as a SQL
  // row constructor: at two-or-more elements that is a type error, at zero it is invalid syntax —
  // but at exactly ONE element it is legal scalar syntax, so a bare bind would succeed and store a
  // bare string where an array belongs. That silent arm is the one a one-element-free spec misses.
  //
  // Each test seeds through the upsert CREATE path first. That is a control built into the test
  // rather than bolted beside it: a test that stores `['clearance']` on create and reads back
  // `'clearance'` after update has isolated the update branch by itself, with no room to blame the
  // field type, the column, or the endpoint.
  //
  // Dialect-parameterized because the outcome of a bare bind is engine-dependent: the one-element
  // arm is silent on SQLite and the others surface differently on PostgreSQL.
  // ==========================================================================

  eachDialect('Batch upsert update path with array-valued fields', (dialect) => {
    const CATALOGUE = {
      name: 'test-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] as const },
      tables: [
        {
          id: 40,
          name: 'inventory',
          fields: [
            { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
            {
              id: 2,
              name: 'tags',
              type: 'multi-select' as const,
              options: ['Clearance', 'Fragile', 'Seasonal'],
            },
          ],
        },
      ],
    }

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-007: should keep a single-element array an array when upsert takes the UPDATE branch',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: An inventory row created through upsert, whose tags the create
        // path stored correctly as an array
        await startServerWithSchema(CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        await request.post('/api/tables/inventory/records/upsert', {
          data: {
            records: [{ fields: { sku: 'ANVIL-1', tags: ['Fragile'] } }],
            matchFields: ['sku'],
          },
        })
        expect(await readTags(request, 'ANVIL-1')).toEqual(['Fragile'])

        // WHEN: A second upsert matches that row and takes the UPDATE branch,
        // carrying a one-element array — the arity that is legal scalar syntax
        const response = await request.post('/api/tables/inventory/records/upsert', {
          data: {
            records: [{ fields: { sku: 'ANVIL-1', tags: ['Clearance'] } }],
            matchFields: ['sku'],
          },
        })

        // THEN: The row updated, and the value is still an ARRAY — not the bare
        //       string the row-constructor binding collapses it to
        expect(response.status()).toBe(200)
        expect((await response.json()).updated).toBe(1)
        expect(await readTags(request, 'ANVIL-1')).toEqual(['Clearance'])
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-008: should store every element when upsert updates a multi-element array',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The same row, created with one tag
        await startServerWithSchema(CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        await request.post('/api/tables/inventory/records/upsert', {
          data: {
            records: [{ fields: { sku: 'ANVIL-1', tags: ['Fragile'] } }],
            matchFields: ['sku'],
          },
        })

        // WHEN: The update branch widens it to two tags — the arity that binds
        // as a multi-column row constructor and cannot be assigned to one column
        const response = await request.post('/api/tables/inventory/records/upsert', {
          data: {
            records: [{ fields: { sku: 'ANVIL-1', tags: ['Clearance', 'Seasonal'] } }],
            matchFields: ['sku'],
          },
        })

        // THEN: Both members survive, in order
        expect(response.status()).toBe(200)
        expect(await readTags(request, 'ANVIL-1')).toEqual(['Clearance', 'Seasonal'])
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-009: should clear an array field to empty when upsert updates it with no elements',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The same row, created with two tags
        await startServerWithSchema(CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        await request.post('/api/tables/inventory/records/upsert', {
          data: {
            records: [{ fields: { sku: 'ANVIL-1', tags: ['Clearance', 'Seasonal'] } }],
            matchFields: ['sku'],
          },
        })

        // WHEN: The update branch clears them — an empty bound array is an empty
        // row constructor, which is not valid syntax at all
        const response = await request.post('/api/tables/inventory/records/upsert', {
          data: {
            records: [{ fields: { sku: 'ANVIL-1', tags: [] } }],
            matchFields: ['sku'],
          },
        })

        // THEN: Clearing succeeds and reads back as an empty array, not null and
        //       not a syntax error
        expect(response.status()).toBe(200)
        expect(await readTags(request, 'ANVIL-1')).toEqual([])
      }
    )

    // Sibling regression: the three arities of an array field, on the update branch.
    test(
      'API-RECORDS-BATCH-OPERATIONS-UPSERT-ARRAY-REGRESSION: developer round-trips an array field through the upsert update branch',
      { tag: ['@regression', '@domain:records'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedMember,
        executeQuery,
      }) => {
        test.setTimeout(90_000)

        await startServerWithSchema(CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        const upsert = (tags: readonly string[]) =>
          request.post('/api/tables/inventory/records/upsert', {
            data: {
              records: [{ fields: { sku: 'ANVIL-1', tags } }],
              matchFields: ['sku'],
            },
          })

        await test.step('seed: the CREATE branch stores an array correctly', async () => {
          expect((await upsert(['Fragile'])).status()).toBe(200)
          expect(await readTags(request, 'ANVIL-1')).toEqual(['Fragile'])
        })

        await test.step('API-TABLES-RECORDS-BATCH-UPSERT-007: a single-element array stays an array', async () => {
          expect((await upsert(['Clearance'])).status()).toBe(200)
          expect(await readTags(request, 'ANVIL-1')).toEqual(['Clearance'])
        })

        await test.step('API-TABLES-RECORDS-BATCH-UPSERT-008: a multi-element array keeps every member', async () => {
          expect((await upsert(['Clearance', 'Seasonal'])).status()).toBe(200)
          expect(await readTags(request, 'ANVIL-1')).toEqual(['Clearance', 'Seasonal'])
        })

        await test.step('API-TABLES-RECORDS-BATCH-UPSERT-009: an empty array clears the field', async () => {
          expect((await upsert([])).status()).toBe(200)
          expect(await readTags(request, 'ANVIL-1')).toEqual([])
        })

        // ── Story 1: developer gets the same 400 wording from upsert as from batch create

        {
          await test.step('API-RECORDS-BATCH-OPERATIONS-UPSERT-CONSTRAINT-REGRESSION: developer gets the same 400 wording from upsert as from batch create', async () => {
            await startServerWithSchema(PARTS_CATALOGUE, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
          })

          await test.step('API-TABLES-RECORDS-BATCH-UPSERT-010: the create branch maps not-null to a client-safe 400', async () => {
            const response = await request.post('/api/tables/parts/records/upsert', {
              data: {
                records: [{ fields: { sku: 'ANVIL-1', label: null } }],
                matchFields: ['sku'],
              },
            })
            expect(response.status()).toBe(400)
            const body = await response.json()
            expect(body.message).toBe('A required value is missing')
            expect(JSON.stringify(body)).not.toMatch(/parts/i)
          })

          await test.step('API-TABLES-RECORDS-BATCH-UPSERT-011: a complete record still upserts', async () => {
            const response = await request.post('/api/tables/parts/records/upsert', {
              data: {
                records: [{ fields: { sku: 'ANVIL-1', label: 'Anvil, 50kg' } }],
                matchFields: ['sku'],
              },
            })
            expect(response.status()).toBe(200)
          })
        }

        // ── Story 2: both upsert branches answer 409 on a unique collision and still upsert when nothing collides

        {
          await test.step('API-RECORDS-BATCH-OPERATIONS-UPSERT-UNIQUE-STATUS-REGRESSION: both upsert branches answer 409 on a unique collision and still upsert when nothing collides', async () => {
            await startServerWithSchema(REGISTRY, { freshDatabase: true, databaseEngine: dialect })
            await createAuthenticatedUser()
            expect(
              (await request.post('/api/tables/assets/records/upsert', { data: SEED })).status()
            ).toBe(200)
          })

          await test.step('API-TABLES-RECORDS-BATCH-UPSERT-012: the CREATE branch answers 409 on a unique collision', async () => {
            const response = await request.post('/api/tables/assets/records/upsert', {
              data: { records: [{ fields: { sku: 'CHARLIE', code: 'C1' } }], matchFields: ['sku'] },
            })
            expect(response.status()).toBe(409)
            expect((await response.json()).code).toBe('CONFLICT')
          })

          await test.step('API-TABLES-RECORDS-BATCH-UPSERT-013: the UPDATE branch answers 409 on a unique collision', async () => {
            const response = await request.post('/api/tables/assets/records/upsert', {
              data: { records: [{ fields: { sku: 'BRAVO', code: 'C1' } }], matchFields: ['sku'] },
            })
            expect(response.status()).toBe(409)
            expect((await response.json()).code).toBe('CONFLICT')
          })

          await test.step('API-TABLES-RECORDS-BATCH-UPSERT-014: both branches still upsert when nothing collides', async () => {
            const response = await request.post('/api/tables/assets/records/upsert', {
              data: {
                records: [
                  { fields: { sku: 'BRAVO', code: 'C9' } },
                  { fields: { sku: 'DELTA', code: 'C8' } },
                ],
                matchFields: ['sku'],
              },
            })
            expect(response.status()).toBe(200)
            const body = await response.json()
            expect(body.created).toBe(1)
            expect(body.updated).toBe(1)
          })
        }

        // ── Story 3: a sync re-creating a deleted record creates it instead of updating the trash

        {
          const trashedId =
            await test.step('API-RECORDS-BATCH-OPERATIONS-UPSERT-TRASH-REGRESSION: a sync re-creating a deleted record creates it instead of updating the trash', async () => {
              await startServerWithSchema(NEWSLETTER, {
                freshDatabase: true,
                databaseEngine: dialect,
              })
              await createAuthenticatedUser()
              const created = await request.post('/api/tables/subscribers/records', {
                data: { fields: { email: 'ines@atelier.test', plan: 'monthly' } },
              })
              const id = String((await created.json()).id)
              await request.delete(`/api/tables/subscribers/records/${id}`)
              return id
            })

          await test.step('API-TABLES-RECORDS-BATCH-UPSERT-015: the upsert creates a live record and leaves the trash alone', async () => {
            await expectUpsertToIgnoreTheTrash(
              dialect,
              request,
              async (plan) => {
                const body = await (
                  await request.post('/api/tables/subscribers/records/upsert', {
                    data: {
                      records: [{ fields: { email: 'ines@atelier.test', plan } }],
                      matchFields: ['email'],
                    },
                  })
                ).json()
                return { created: body.created, updated: body.updated }
              },
              trashedId
            )
          })
        }

        // ── Story 4: an upsert colliding with a record the caller may not read
        // answers the refusal a write out of her reach gets, on both branches

        {
          const alice = { id: '' }
          const upsert = (fields: Record<string, string>, matchFields: readonly string[]) =>
            request.post('/api/tables/contacts/records/upsert', {
              data: { records: [{ fields: { ...fields, owner_id: alice.id } }], matchFields },
            })

          await test.step("API-TABLES-RECORDS-BATCH-UPSERT-016: an upsert creating a contact for a hidden contact's address answers the out-of-reach 404, a reader still gets the 409", async () => {
            await startServerWithSchema(OWNED_CRM_CONTACTS, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            const bruno = await createAuthenticatedMember({ email: 'bruno@crm-sync.example' })
            const member = await createAuthenticatedMember({ email: 'alice@crm-sync.example' })
            alice.id = member.user.id
            await executeQuery(
              `INSERT INTO contacts (id, crm_ref, email, owner_id) VALUES
                (101, 'CRM-1001', 'dana@studio.example', '${bruno.user.id}'),
                (102, 'CRM-2001', 'elena@studio.example', '${alice.id}'),
                (103, 'CRM-2003', 'farid@studio.example', '${alice.id}')`
            )

            const createBranch = await upsert(
              { crm_ref: 'CRM-2002', email: 'dana@studio.example' },
              ['crm_ref']
            )
            expect(createBranch.status()).toBe(404)
            expect(await createBranch.json()).toEqual(NOT_FOUND_REFUSAL)

            const mergedOnEmail = await upsert(
              { crm_ref: 'CRM-2002', email: 'dana@studio.example' },
              ['email']
            )
            expect(mergedOnEmail.status()).toBe(404)
            expect(await mergedOnEmail.json()).toEqual(NOT_FOUND_REFUSAL)
            const { rows } = await executeQuery(
              'SELECT crm_ref, owner_id FROM contacts ORDER BY id'
            )
            expect(rows).toEqual([
              { crm_ref: 'CRM-1001', owner_id: bruno.user.id },
              { crm_ref: 'CRM-2001', owner_id: alice.id },
              { crm_ref: 'CRM-2003', owner_id: alice.id },
            ])

            const visible = await upsert({ crm_ref: 'CRM-2002', email: 'elena@studio.example' }, [
              'crm_ref',
            ])
            expect(visible.status()).toBe(409)
            expect((await visible.json()).code).toBe('CONFLICT')
          })

          await test.step("API-TABLES-RECORDS-BATCH-UPSERT-017: an upsert moving an owned contact onto a hidden contact's address answers the 404 and changes nothing", async () => {
            const hidden = await upsert({ crm_ref: 'CRM-2003', email: 'dana@studio.example' }, [
              'crm_ref',
            ])
            expect(hidden.status()).toBe(404)
            expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
            const { rows } = await executeQuery('SELECT email FROM contacts WHERE id = 103')
            expect(rows[0].email).toBe('farid@studio.example')

            const visible = await upsert({ crm_ref: 'CRM-2003', email: 'elena@studio.example' }, [
              'crm_ref',
            ])
            expect(visible.status()).toBe(409)
            expect((await visible.json()).code).toBe('CONFLICT')
          })
        }

        {
          const booker = { id: '' }
          const sync = (ref: string, slot: string) =>
            request.post('/api/tables/bookings/records/upsert', {
              data: {
                records: [{ fields: { ref, room: 'Orion', slot, booked_by: booker.id } }],
                matchFields: ['ref'],
              },
            })

          await test.step('API-TABLES-RECORDS-BATCH-UPSERT-018: an upsert colliding on a multi-field unique rule answers the 409 on both branches over a booking the member reads, the 404 over one she may not read', async () => {
            await startServerWithSchema(SYNCED_ROOM_BOOKINGS, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            const bruno = await createAuthenticatedMember({ email: 'bruno@meeting-rooms.example' })
            const alice = await createAuthenticatedMember({ email: 'alice@meeting-rooms.example' })
            booker.id = alice.user.id
            await executeQuery(
              `INSERT INTO bookings (id, ref, room, slot, booked_by) VALUES
                (101, 'CAL-201', 'Orion', '2026-11-04 10:00', '${alice.user.id}'),
                (102, 'CAL-102', 'Orion', '2026-11-04 11:00', '${bruno.user.id}'),
                (104, 'CAL-204', 'Orion', '2026-11-04 15:00', '${alice.user.id}')`
            )
            for (const visible of [
              await sync('CAL-205', '2026-11-04 10:00'),
              await sync('CAL-204', '2026-11-04 10:00'),
            ]) {
              expect(visible.status()).toBe(409)
              expect(await visible.json()).toEqual(UNIQUE_CONFLICT)
            }
            for (const hidden of [
              await sync('CAL-205', '2026-11-04 11:00'),
              await sync('CAL-204', '2026-11-04 11:00'),
            ]) {
              expect(hidden.status()).toBe(404)
              expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
            }
            const { rows } = await executeQuery('SELECT ref, slot FROM bookings ORDER BY id')
            expect(rows).toEqual([
              { ref: 'CAL-201', slot: '2026-11-04 10:00' },
              { ref: 'CAL-102', slot: '2026-11-04 11:00' },
              { ref: 'CAL-204', slot: '2026-11-04 15:00' },
            ])
          })
        }
      }
    )
  })

  // ==========================================================================
  // Upsert constraint mapping. Upsert's CREATE branch shares `createSingleRecord` →
  // `handleInsertError` with batch create, but its outer transaction catch is its own, so the
  // status it answers is asserted here rather than beside the foreign-key criteria of
  // `specs/tables/relationships.spec.ts`.
  //
  // The SAME caller mistake answers 400 through batch create and through upsert: the caller is told
  // what to correct, and the operator is not paged for ordinary bad input.
  //
  // Dialect-parameterized for the same reason as the sibling block: the driver text differs per
  // engine (SQLite reports the constraint directly, Postgres arrives inside Drizzle's `Failed
  // query: …\nparams: …` wrapper), so both shapes have to be recognised.
  // ==========================================================================
  eachDialect('Upsert constraint mapping', (dialect) => {
    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-010: should answer 400 with the client-safe wording when the upsert create branch violates not-null',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: A parts table whose `label` is required
        await startServerWithSchema(PARTS_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: An upsert takes the CREATE branch (no row matches `sku`) with an
        //       explicit null for the required field. An explicit null passes
        //       the request-level required check, which only looks for an ABSENT
        //       key, and is rejected by the column instead.
        const response = await request.post('/api/tables/parts/records/upsert', {
          data: {
            records: [{ fields: { sku: 'ANVIL-1', label: null } }],
            matchFields: ['sku'],
          },
        })

        // THEN: The same 400 the batch-create route gives for the same mistake.
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')

        // AND: the wording comes from the single CONSTRAINT_MESSAGES table, and
        //      discloses neither driver text nor the column (standing rule S4).
        expect(body.message).toBe('A required value is missing')
        const serialized = JSON.stringify(body)
        expect(serialized).not.toMatch(
          /NOT NULL constraint failed|violates not-null|null value in column|Failed query|params:|INSERT INTO|_base/i
        )
        expect(serialized).not.toMatch(/parts/i)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-011: should still upsert the record when every required field is supplied',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: The same table
        await startServerWithSchema(PARTS_CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: The upsert carries both required fields
        const response = await request.post('/api/tables/parts/records/upsert', {
          data: {
            records: [{ fields: { sku: 'ANVIL-1', label: 'Anvil, 50kg' } }],
            matchFields: ['sku'],
          },
        })

        // THEN: It lands. INVERSE CONTROL for 010: mapping every upsert driver
        //       failure to a canned 400 would satisfy 010 while rejecting valid
        //       upserts.
        expect(response.status()).toBe(200)
        expect((await response.json()).created).toBe(1)
      }
    )
  })

  // ==========================================================================
  // Unique-violation status on BOTH upsert branches.
  //
  // A uniqueness collision is a CONFLICT (409) wherever it is raised. Upsert is where this matters
  // most, because its two branches are wired differently:
  //
  // - the CREATE branch routes through `wrapWriteStatementError`
  // - the UPDATE branch wraps in a plain `DatabaseError` that keeps its `cause`, and reaches the
  //   driver classifier
  //
  // so each branch has its own criterion (UPSERT-012 and UPSERT-013).
  // ==========================================================================
  eachDialect('Upsert unique violation status', (dialect) => {
    const DRIVER_DISCLOSURE =
      /duplicate key|violates unique|UNIQUE constraint failed|SQLSTATE|23505|idx_|Failed query|params:|INSERT INTO|_base/i

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-012: should answer 409 when the upsert CREATE branch violates a unique constraint',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: two assets already hold codes C1 and C2
        await startServerWithSchema(REGISTRY, { databaseEngine: dialect })
        await createAuthenticatedUser()
        expect(
          (await request.post('/api/tables/assets/records/upsert', { data: SEED })).status()
        ).toBe(200)

        // WHEN: an upsert takes the CREATE branch (no row matches sku CHARLIE)
        //       carrying a `code` another row already holds
        const response = await request.post('/api/tables/assets/records/upsert', {
          data: { records: [{ fields: { sku: 'CHARLIE', code: 'C1' } }], matchFields: ['sku'] },
        })

        // THEN: the conflict contract, matching the single-record create path
        expect(response.status()).toBe(409)
        const body = await response.json()
        expect(body.code).toBe('CONFLICT')
        expect(body.message).toBe('Resource already exists')
        expect(JSON.stringify(body)).not.toMatch(DRIVER_DISCLOSURE)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-013: should answer 409 when the upsert UPDATE branch violates a unique constraint',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: the same two seeded assets
        await startServerWithSchema(REGISTRY, { databaseEngine: dialect })
        await createAuthenticatedUser()
        expect(
          (await request.post('/api/tables/assets/records/upsert', { data: SEED })).status()
        ).toBe(200)

        // WHEN: an upsert MATCHES the existing sku BRAVO and moves its `code`
        //       onto the one ALPHA already holds — the UPDATE branch
        const response = await request.post('/api/tables/assets/records/upsert', {
          data: { records: [{ fields: { sku: 'BRAVO', code: 'C1' } }], matchFields: ['sku'] },
        })

        // THEN: 409, like every other path.
        expect(response.status()).toBe(409)
        const body = await response.json()
        expect(body.code).toBe('CONFLICT')
        expect(body.message).toBe('Resource already exists')
        expect(JSON.stringify(body)).not.toMatch(DRIVER_DISCLOSURE)
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-014: should still upsert through both branches when no unique value collides',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: the same two seeded assets
        await startServerWithSchema(REGISTRY, { databaseEngine: dialect })
        await createAuthenticatedUser()
        expect(
          (await request.post('/api/tables/assets/records/upsert', { data: SEED })).status()
        ).toBe(200)

        // WHEN: one record updates an existing sku and one creates a new sku,
        //       both with codes nobody holds
        const response = await request.post('/api/tables/assets/records/upsert', {
          data: {
            records: [
              { fields: { sku: 'BRAVO', code: 'C9' } },
              { fields: { sku: 'DELTA', code: 'C8' } },
            ],
            matchFields: ['sku'],
          },
        })

        // THEN: both land. INVERSE CONTROL — mapping every upsert driver failure
        //       to a canned 409 would satisfy 012 and 013 while breaking valid
        //       upserts through either branch.
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.created).toBe(1)
        expect(body.updated).toBe(1)
      }
    )
  })

  // ==========================================================================
  // Upsert matches live records only (DEC-525, DEC-526).
  //
  // A unique value is unique among LIVE records: a record in the trash does not hold its value. A
  // trashed match is no match — the record is created, and the trashed one is left as it was.
  // ==========================================================================
  eachDialect('Upsert matches live records only', (dialect) => {
    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-015: should create a record when the only record matching its merge fields is in the trash, and leave the trashed one alone',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: Inès subscribed on the monthly plan, then was removed — her record is in the trash
        await startServerWithSchema(NEWSLETTER, { databaseEngine: dialect })
        await createAuthenticatedUser()
        const created = await request.post('/api/tables/subscribers/records', {
          data: { fields: { email: 'ines@atelier.test', plan: 'monthly' } },
        })
        expect(created.status()).toBe(201)
        const trashedId = String((await created.json()).id)
        expect(
          (await request.delete(`/api/tables/subscribers/records/${trashedId}`)).status()
        ).toBe(204)
        const upsert = async (plan: string) => {
          const response = await request.post('/api/tables/subscribers/records/upsert', {
            data: {
              records: [{ fields: { email: 'ines@atelier.test', plan } }],
              matchFields: ['email'],
            },
          })
          expect(response.status(), `upsert (${dialect})`).toBe(200)
          const body = await response.json()
          return { created: body.created, updated: body.updated }
        }

        // WHEN: a sync upserts her address on a new plan, then replays it
        // THEN: the first creates a live record, the trashed one untouched; the replay updates it
        await expectUpsertToIgnoreTheTrash(dialect, request, upsert, trashedId)
      }
    )
  })

  // ==========================================================================
  // An upsert refused because its unique value is taken answers the same
  // refusal whether or not that value is held by a record the caller may read
  // (UPSERT-016/017).
  // ==========================================================================
  test.describe('Upsert collision with a record the caller may not read', () => {
    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-016: an upsert that would create a contact for an address a contact the member may not read holds answers the same 404 as a write out of her reach, and a reader still gets the 409',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Bruno's contact for Dana, out of Alice's sight, and Alice's own
        // contact for Elena
        await startServerWithSchema(OWNED_CRM_CONTACTS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@crm-sync.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@crm-sync.example' })
        await executeQuery(
          `INSERT INTO contacts (id, crm_ref, email, owner_id) VALUES
            (101, 'CRM-1001', 'dana@studio.example', '${bruno.user.id}'),
            (102, 'CRM-2001', 'elena@studio.example', '${alice.user.id}')`
        )
        const upsert = (fields: Record<string, string>, matchFields: readonly string[]) =>
          request.post('/api/tables/contacts/records/upsert', {
            data: { records: [{ fields: { ...fields, owner_id: alice.user.id } }], matchFields },
          })

        // WHEN: Alice syncs a new CRM entry carrying Dana's address
        const createBranch = await upsert({ crm_ref: 'CRM-2002', email: 'dana@studio.example' }, [
          'crm_ref',
        ])

        // THEN: the refusal a write out of her reach gets — not a conflict
        expect(createBranch.status()).toBe(404)
        expect(await createBranch.json()).toEqual(NOT_FOUND_REFUSAL)

        // WHEN: she syncs the same entry merged on the address itself
        const mergedOnEmail = await upsert({ crm_ref: 'CRM-2002', email: 'dana@studio.example' }, [
          'email',
        ])

        // THEN: the same refusal, and Bruno's contact is left exactly as it was
        expect(mergedOnEmail.status()).toBe(404)
        expect(await mergedOnEmail.json()).toEqual(NOT_FOUND_REFUSAL)
        const { rows } = await executeQuery('SELECT crm_ref, owner_id FROM contacts ORDER BY id')
        expect(rows).toEqual([
          { crm_ref: 'CRM-1001', owner_id: bruno.user.id },
          { crm_ref: 'CRM-2001', owner_id: alice.user.id },
        ])

        // WHEN (control): a new CRM entry carrying Elena's address, which she reads
        const visible = await upsert({ crm_ref: 'CRM-2002', email: 'elena@studio.example' }, [
          'crm_ref',
        ])

        // THEN: the conflict
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')
      }
    )

    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-017: an upsert that would move a contact the member owns onto an address a contact she may not read holds answers the same 404 and changes nothing, and a reader still gets the 409',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Bruno's contact for Dana, out of Alice's sight, and Alice's two
        // contacts, for Elena and for Farid
        await startServerWithSchema(OWNED_CRM_CONTACTS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@crm-sync.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@crm-sync.example' })
        await executeQuery(
          `INSERT INTO contacts (id, crm_ref, email, owner_id) VALUES
            (101, 'CRM-1001', 'dana@studio.example', '${bruno.user.id}'),
            (102, 'CRM-2001', 'elena@studio.example', '${alice.user.id}'),
            (103, 'CRM-2003', 'farid@studio.example', '${alice.user.id}')`
        )
        const resync = (email: string) =>
          request.post('/api/tables/contacts/records/upsert', {
            data: {
              records: [{ fields: { crm_ref: 'CRM-2003', email, owner_id: alice.user.id } }],
              matchFields: ['crm_ref'],
            },
          })

        // WHEN: the CRM moves Farid's entry onto Dana's address
        const hidden = await resync('dana@studio.example')

        // THEN: the refusal a write out of her reach gets, and Farid's contact is unchanged
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(NOT_FOUND_REFUSAL)
        const { rows } = await executeQuery('SELECT email FROM contacts WHERE id = 103')
        expect(rows[0].email).toBe('farid@studio.example')

        // WHEN (control): the CRM moves it onto Elena's address, which she reads
        const visible = await resync('elena@studio.example')

        // THEN: the conflict
        expect(visible.status()).toBe(409)
        expect((await visible.json()).code).toBe('CONFLICT')
      }
    )

    // A uniqueness rule spanning several fields answers as a single-field one does: a room and slot
    // the member's own booking holds is a 409 she is told about.
    test(
      'API-TABLES-RECORDS-BATCH-UPSERT-018: an upsert colliding on a multi-field unique rule with a booking the member reads answers the 409 on both branches and writes nothing, and one colliding with a booking she may not read still answers the out-of-reach 404',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: Alice's bookings of Orion at 10:00 (CAL-201) and at 15:00
        // (CAL-204), and Bruno's, out of her sight, of Orion at 11:00 (CAL-102)
        await startServerWithSchema(SYNCED_ROOM_BOOKINGS)
        const bruno = await createAuthenticatedMember({ email: 'bruno@meeting-rooms.example' })
        const alice = await createAuthenticatedMember({ email: 'alice@meeting-rooms.example' })
        await executeQuery(
          `INSERT INTO bookings (id, ref, room, slot, booked_by) VALUES
            (101, 'CAL-201', 'Orion', '2026-11-04 10:00', '${alice.user.id}'),
            (102, 'CAL-102', 'Orion', '2026-11-04 11:00', '${bruno.user.id}'),
            (104, 'CAL-204', 'Orion', '2026-11-04 15:00', '${alice.user.id}')`
        )
        const sync = (ref: string, slot: string) =>
          request.post('/api/tables/bookings/records/upsert', {
            data: {
              records: [{ fields: { ref, room: 'Orion', slot, booked_by: alice.user.id } }],
              matchFields: ['ref'],
            },
          })

        // WHEN: her calendar syncs a new entry for Orion at 10:00, which her own
        // booking holds (the create branch)
        const createBranch = await sync('CAL-205', '2026-11-04 10:00')

        // THEN: she is told the slot is taken
        expect(createBranch.status()).toBe(409)
        expect(await createBranch.json()).toEqual(UNIQUE_CONFLICT)

        // WHEN: it syncs her 15:00 entry moved to 10:00 (the update branch)
        const updateBranch = await sync('CAL-204', '2026-11-04 10:00')

        // THEN: the same conflict
        expect(updateBranch.status()).toBe(409)
        expect(await updateBranch.json()).toEqual(UNIQUE_CONFLICT)

        // WHEN (control): the same two syncs for Orion at 11:00, which Bruno's booking holds
        const hiddenCreate = await sync('CAL-205', '2026-11-04 11:00')
        const hiddenUpdate = await sync('CAL-204', '2026-11-04 11:00')

        // THEN (control): the refusal a write out of her reach gets, on both branches
        expect(hiddenCreate.status()).toBe(404)
        expect(await hiddenCreate.json()).toEqual(NOT_FOUND_REFUSAL)
        expect(hiddenUpdate.status()).toBe(404)
        expect(await hiddenUpdate.json()).toEqual(NOT_FOUND_REFUSAL)

        // AND: nothing was written by any of the four
        const { rows } = await executeQuery('SELECT ref, slot FROM bookings ORDER BY id')
        expect(rows).toEqual([
          { ref: 'CAL-201', slot: '2026-11-04 10:00' },
          { ref: 'CAL-102', slot: '2026-11-04 11:00' },
          { ref: 'CAL-204', slot: '2026-11-04 15:00' },
        ])
      }
    )
  })
})
