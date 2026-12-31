/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

const SUPPLY_CHAIN = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 2,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'supplier',
          type: 'relationship' as const,
          relatedTable: 'suppliers',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
}

// Every way the two engines can disclose schema through this path: the raw
// constraint text (SQLite), the Drizzle query wrapper with the SQL and bound
// parameters it carries (Postgres), and the `_base` suffix of the internal
// view-backing table.
const DRIVER_DISCLOSURE =
  /FOREIGN KEY constraint failed|violates foreign|NOT NULL constraint failed|violates not-null|null value in column|Failed query|params:|INSERT INTO|_base/i

const CATALOGUE = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'note', type: 'single-line-text' as const },
      ],
    },
  ],
}

/**
 * E2E Tests for Constraint Violation Status and Disclosure
 *
 * Source: src/domain/models/app/table/index.ts
 *
 * foreign-key-constraints-and-schema-init.spec.ts owns the constraints themselves — that the FK
 * exists, that the schema builds, that CASCADE and SET NULL do what they say. This file owns the
 * OTHER half: what the API tells the caller when one of those constraints fires.
 *
 * Two properties, asserted on every write path:
 *   1. STATUS — a constraint the caller's own VALUE violated is caller error
 *      (400 VALIDATION_ERROR), never a 500 that pages whoever is on call.
 *   2. DISCLOSURE — the rejection names the SHAPE of the problem and nothing
 *      else: no driver text, no internal table name, no column name (S4).
 *
 * Every block is dialect-parameterized: the two engines report these violations
 * with different codes and different text, so a single-engine run says nothing about the other.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (12 tests)
 * 2. @regression tests - three siblings, one per write path; coverage is COLLECTIVE
 */

test.describe('US-TABLES-RELATIONSHIPS-VIOLATIONS: Constraint Violation Status and Disclosure', () => {
  // ============================================================================
  // FK violation status
  //
  // A write naming a record that does not exist is the caller's bad input, on
  // both engines: `driver-failure.ts` maps Postgres SQLSTATE `23503` and SQLite
  // `SQLITE_CONSTRAINT_FOREIGNKEY` to the `'foreign-key'` constraint class, which
  // the error sanitizer answers as a 4xx.
  //
  // RULING: `foreign-key` maps to `VALIDATION_ERROR` / 400, matching `check`.
  // Both mean "the database rejected the caller's VALUE against a declared rule
  // about that value". `unique` keeps 409 because a uniqueness conflict is a
  // collision with existing state rather than malformed input.
  //
  // On 404-vs-400 (standing rule S1, anti-enumeration): 400 does not leak here.
  // Reaching this point already required authentication and create permission
  // on the table, and a caller with that access can read the related table
  // directly — so distinguishing "referenced row absent" from "referenced row
  // present" discloses nothing a plain GET would not. Do not "harden" this to
  // 404; that would hide a caller's own typo behind a phantom-resource answer.
  //
  // `not-null` follows the same rule (APP-TABLES-FK-020 to -024).
  // ============================================================================
  eachDialect('Foreign-key violation status', (dialect) => {
    test(
      'APP-TABLES-FK-018: should answer 400 when a created record references a non-existent related record',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: Products reference suppliers, and exactly one supplier exists
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'suppliers',
                fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
              },
              {
                id: 2,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'supplier',
                    type: 'relationship',
                    relatedTable: 'suppliers',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        const supplier = await request.post('/api/tables/1/records', {
          data: { name: 'Nordic Metals AB' },
        })
        expect(supplier.status()).toBe(201)

        // WHEN: A product is created naming a supplier id that does not exist
        const response = await request.post('/api/tables/2/records', {
          data: { name: 'Zinc anode 50g', supplier: 999_999 },
        })

        // THEN: The caller is told they sent bad input. A 500 would blame the server for the
        // caller's mistake, and page the operator for ordinary bad traffic.
        expect(response.status()).toBe(400)

        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')

        // AND: the client-safe wording never echoes the driver's text, which
        // discloses schema — SQLite says "FOREIGN KEY constraint failed" and
        // Postgres names the constraint (standing rule S4).
        expect(JSON.stringify(body)).not.toMatch(/FOREIGN KEY constraint failed|violates foreign/i)
      }
    )

    test(
      'APP-TABLES-FK-019: should still create the record when the referenced related record exists',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: The same two tables and one real supplier
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'suppliers',
                fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
              },
              {
                id: 2,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'supplier',
                    type: 'relationship',
                    relatedTable: 'suppliers',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        const supplierId = (
          await (
            await request.post('/api/tables/1/records', { data: { name: 'Nordic Metals AB' } })
          ).json()
        ).id

        // WHEN: A product is created naming that real supplier
        const response = await request.post('/api/tables/2/records', {
          data: { name: 'Zinc anode 50g', supplier: supplierId },
        })

        // THEN: It is created. This is the INVERSE CONTROL for APP-TABLES-FK-018:
        // without it, an implementation that answered 400 to every create
        // carrying a `supplier` would satisfy the 400 assertion above. One spec
        // proves bad references are rejected, this one proves good ones are not.
        //
        // `Number()` coercion on both sides is required by the shipping envelope:
        // `createRecordResponseSchema.id` is a string while a relationship value inside `fields` is
        // numeric (see `specs/records-api/crud-operations/update-record.spec.ts`, which asserts
        // `fields.user_id).toBe(8)`). Comparing them raw would be a string-vs-number mismatch.
        expect(response.status()).toBe(201)
        expect(Number((await response.json()).fields.supplier)).toBe(Number(supplierId))
      }
    )

    // ========================================================================
    // @regression — FK violation status. A sibling of
    // APP-TABLES-FK-REGRESSION; coverage is COLLECTIVE.
    // ========================================================================
    test(
      'APP-TABLES-FK-VIOLATION-STATUS-REGRESSION: developer gets a 4xx for a bad reference and a 201 for a good one',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        test.setTimeout(60_000)

        // GIVEN: Products reference suppliers, with one real supplier on file
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'suppliers',
                fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
              },
              {
                id: 2,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'supplier',
                    type: 'relationship',
                    relatedTable: 'suppliers',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        const supplierId = (
          await (
            await request.post('/api/tables/1/records', { data: { name: 'Nordic Metals AB' } })
          ).json()
        ).id

        await test.step('APP-TABLES-FK-018: a dangling reference is rejected as caller error', async () => {
          const response = await request.post('/api/tables/2/records', {
            data: { name: 'Zinc anode 50g', supplier: 999_999 },
          })

          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(JSON.stringify(body)).not.toMatch(
            /FOREIGN KEY constraint failed|violates foreign/i
          )
        })

        await test.step('APP-TABLES-FK-019: a valid reference still creates the record', async () => {
          const response = await request.post('/api/tables/2/records', {
            data: { name: 'Copper busbar 2m', supplier: supplierId },
          })

          expect(response.status()).toBe(201)
          expect(Number((await response.json()).fields.supplier)).toBe(Number(supplierId))
        })

        // ── Story: APP-TABLES-NOT-NULL-VIOLATION-STATUS-REGRESSION ──
        {
          await test.step('APP-TABLES-NOT-NULL-VIOLATION-STATUS-REGRESSION: developer gets a 4xx for a missing required field and a 201 when it is supplied', async () => {
            await startServerWithSchema(CATALOGUE, { freshDatabase: true, databaseEngine: dialect })
            await createAuthenticatedUser()
          })

          await test.step('APP-TABLES-FK-020: omitting a required field answers 400', async () => {
            const response = await request.post('/api/tables/products/records', {
              data: { note: 'no name supplied' },
            })
            expect(response.status()).toBe(400)
            expect((await response.json()).code).toBe('VALIDATION_ERROR')
          })

          await test.step('APP-TABLES-FK-028: an explicit null reaches the column and still answers 400', async () => {
            const response = await request.post('/api/tables/products/records', {
              data: { name: null, note: 'name explicitly cleared' },
            })
            expect(response.status()).toBe(400)
            const body = JSON.stringify(await response.json())
            expect(body).not.toMatch(
              /NOT NULL constraint failed|violates not-null|null value in column/i
            )
            expect(body).not.toMatch(/products/i)
          })

          await test.step('APP-TABLES-FK-029: an explicit null on an OPTIONAL field is accepted', async () => {
            const response = await request.post('/api/tables/products/records', {
              data: { name: 'Bolt', note: null },
            })
            expect(response.status()).toBe(201)
            expect((await response.json()).fields.note).toBeNull()
          })

          await test.step('APP-TABLES-FK-021: the rejection discloses no schema', async () => {
            const response = await request.post('/api/tables/products/records', {
              data: { note: 'still no name' },
            })
            const body = JSON.stringify(await response.json())
            expect(body).not.toMatch(
              /NOT NULL constraint failed|violates not-null|null value in column/i
            )
            expect(body).not.toMatch(/products/i)
          })

          await test.step('APP-TABLES-FK-022: supplying it still creates the record', async () => {
            const response = await request.post('/api/tables/products/records', {
              data: { name: 'Anvil', note: 'heavy' },
            })
            expect(response.status()).toBe(201)
            expect((await response.json()).fields.name).toBe('Anvil')
          })
        }

        // ── Story: APP-TABLES-BATCH-CONSTRAINT-DISCLOSURE-REGRESSION ──
        {
          const { supplierId } =
            await test.step('APP-TABLES-BATCH-CONSTRAINT-DISCLOSURE-REGRESSION: developer gets one client-safe wording from every batch write path', async () => {
              await startServerWithSchema(SUPPLY_CHAIN, {
                freshDatabase: true,
                databaseEngine: dialect,
              })
              await createAuthenticatedUser()

              const supplierId = (
                await (
                  await request.post('/api/tables/1/records', {
                    data: { name: 'Nordic Metals AB' },
                  })
                ).json()
              ).id
              return { supplierId }
            })

          await test.step('APP-TABLES-FK-023: a batch create with a bad reference is sanitized', async () => {
            const response = await request.post('/api/tables/2/records/batch', {
              data: { records: [{ fields: { name: 'Zinc anode 50g', supplier: 999_999 } }] },
            })
            expect(response.status()).toBe(400)
            const body = await response.json()
            expect(body.message).toBe('A submitted value references a resource that does not exist')
            expect(JSON.stringify(body)).not.toMatch(DRIVER_DISCLOSURE)
          })

          await test.step('APP-TABLES-FK-025: a batch create with an explicit null is sanitized', async () => {
            const response = await request.post('/api/tables/2/records/batch', {
              data: { records: [{ fields: { name: null } }] },
            })
            expect(response.status()).toBe(400)
            const body = await response.json()
            expect(body.message).toBe('A required value is missing')
            expect(JSON.stringify(body)).not.toMatch(/products/i)
          })

          await test.step('APP-TABLES-FK-027: a valid batch create still lands', async () => {
            const response = await request.post('/api/tables/2/records/batch', {
              data: { records: [{ fields: { name: 'Anvil', supplier: supplierId } }] },
            })
            expect(response.status()).toBe(201)
          })

          const productId = (
            await (
              await request.post('/api/tables/2/records', { data: { name: 'Ratchet strap' } })
            ).json()
          ).id

          await test.step('APP-TABLES-FK-024: a batch update with a bad reference is sanitized', async () => {
            const response = await request.patch('/api/tables/2/records/batch', {
              data: { records: [{ id: String(productId), fields: { supplier: 999_999 } }] },
            })
            expect(response.status()).toBe(400)
            const body = await response.json()
            expect(body.message).toBe('A submitted value references a resource that does not exist')
            expect(JSON.stringify(body)).not.toMatch(DRIVER_DISCLOSURE)
          })

          await test.step('APP-TABLES-FK-026: a batch update with an explicit null is sanitized', async () => {
            const response = await request.patch('/api/tables/2/records/batch', {
              data: { records: [{ id: String(productId), fields: { name: null } }] },
            })
            expect(response.status()).toBe(400)
            const body = await response.json()
            expect(body.message).toBe('A required value is missing')
            expect(JSON.stringify(body)).not.toMatch(/products/i)
          })
        }
      }
    )
  })

  // ==========================================================================
  // Not-null violation status
  //
  // RULING — `not-null` maps to `VALIDATION_ERROR` / 400, exactly as `foreign-key` and `check` do.
  //
  //   Why 400 and not 500: a 500 asserts the SERVER malfunctioned, and pages
  //   whoever is on call. Nothing malfunctioned — the caller omitted a value
  //   the schema declares as required, and the caller is the only party who can
  //   fix it. A 500 would raise an alert for ordinary bad input, and lie to the client: it invites
  //   a retry, and this request will fail identically forever.
  //
  //   Why NOT 404: 404 is the anti-enumeration disguise for AUTHORIZATION
  //   (standing rule S1) — it hides whether a resource the caller may not see
  //   exists. Nothing is being hidden here. Reaching the INSERT already
  //   required authentication and create permission on this table, and the
  //   missing column is the caller's own declared field, not somebody else's
  //   row. Answering "not found" would disguise a fixable client bug as a
  //   phantom resource.
  //
  //   The message must stay shape-only (standing rule S4): SQLite says
  //   "NOT NULL constraint failed: products.name" and Postgres says "null value
  //   in column ... violates not-null constraint" — both name the column, and
  //   the column is schema. 021 pins that.
  //
  // Dialect-parameterized because the two engines report this violation with
  // different codes and different text, and the classifier has to recognise
  // both.
  // ==========================================================================
  eachDialect('Not-null violation status', (dialect) => {
    test(
      'APP-TABLES-FK-020: should answer 400 when a created record omits a required field',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A products table whose `name` is required
        await startServerWithSchema(CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: A record arrives without it, and the NOT NULL constraint fires
        const response = await request.post('/api/tables/products/records', {
          data: { note: 'no name supplied' },
        })

        // THEN: 400, not a 500. The caller sent bad input; the server is fine.
        expect(response.status()).toBe(400)
        expect((await response.json()).code).toBe('VALIDATION_ERROR')
      }
    )

    test(
      'APP-TABLES-FK-021: should not echo the driver text or the column name in a not-null rejection',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: The same table
        await startServerWithSchema(CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: The same violating write
        const response = await request.post('/api/tables/products/records', {
          data: { note: 'no name supplied' },
        })

        // THEN: The wording names the SHAPE of the problem and nothing else.
        //       It names no table and no column (standing rule S4).
        const body = JSON.stringify(await response.json())
        expect(body).not.toMatch(
          /NOT NULL constraint failed|violates not-null|null value in column/i
        )
        expect(body).not.toMatch(/products/i)
      }
    )

    test(
      'APP-TABLES-FK-022: should still create the record when the required field is supplied',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: The same table
        await startServerWithSchema(CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: The required field is present
        const response = await request.post('/api/tables/products/records', {
          data: { name: 'Anvil', note: 'heavy' },
        })

        // THEN: 201. The inverse control — reclassifying every driver failure to
        //       400 would satisfy 020 and 021 while rejecting valid writes.
        expect(response.status()).toBe(201)
        expect((await response.json()).fields.name).toBe('Anvil')
      }
    )

    // ------------------------------------------------------------------------
    // The arm that actually reaches the driver.
    //
    // FK-020..022 all send `{ note: … }` — the `name` key ABSENT — and the
    // request-level `validateRequiredFields` answers 400 for an absent key
    // before any SQL runs. So they never exercise the driver classifier.
    //
    // A key PRESENT with a null value is the payload that gets through. It is
    // not a contrived shape: it is what a form serializer, an ORM client or a
    // `JSON.stringify` of a partially-filled object emits for a cleared field.
    // `!(field.name in fields)` is false, the request layer waves it past, and
    // the column rejects it — which is where SQLSTATE 23502 /
    // SQLITE_CONSTRAINT_NOTNULL has to be recognised and turned into a 400
    // instead of a 500.
    // ------------------------------------------------------------------------
    test(
      'APP-TABLES-FK-028: should answer 400, without disclosing schema, when a required field is sent as an explicit null',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: The same table
        await startServerWithSchema(CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: The required key is PRESENT and null — so the request-level
        // key-presence check passes it through and the column is what rejects it
        const response = await request.post('/api/tables/products/records', {
          data: { name: null, note: 'name explicitly cleared' },
        })

        // THEN: 400. A 500 would assert the server malfunctioned and pages whoever is on call for a
        // request that will fail identically forever; only the caller can fix it.
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')

        // AND: the wording still names only the SHAPE of the problem. This payload tests the
        // disclosure rule at its source, because its rejection originates in the driver — where the
        // raw text names the table and the column.
        const serialized = JSON.stringify(body)
        expect(serialized).not.toMatch(
          /NOT NULL constraint failed|violates not-null|null value in column/i
        )
        expect(serialized).not.toMatch(/products/i)

        // AND: nothing was written. A 400 that had already inserted a row would be worse than a
        // 500.
        const list = await request.get('/api/tables/products/records')
        expect(list.status()).toBe(200)
        expect((await list.json()).records).toEqual([])
      }
    )

    test(
      'APP-TABLES-FK-029: should accept an explicit null for a field that is NOT required',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: The same table, whose `note` is optional
        await startServerWithSchema(CATALOGUE, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: A null arrives for the OPTIONAL column
        const response = await request.post('/api/tables/products/records', {
          data: { name: 'Anvil', note: null },
        })

        // THEN: 201, and the column stores null. The inverse control for FK-023:
        //       rejecting every explicit null would satisfy it while making
        //       "clear this field" impossible to express.
        expect(response.status()).toBe(201)
        expect((await response.json()).fields.note).toBeNull()
      }
    )
  })

  // ==========================================================================
  // Batch-path constraint disclosure.
  //
  // FK-018 and FK-021 pin the disclosure property — "the rejection names the
  // SHAPE of the problem and nothing else" — on the SINGLE-record write path. The BATCH write
  // paths, which catch the driver error on their own, hold the same property.
  //
  // These specs pin the message to the ONE table in `error-sanitizer.ts` rather
  // than merely asserting the absence of a substring: "no driver text" alone is
  // satisfied by any wording, including a second bespoke canned string.
  //
  // Dialect-parameterized because the two drivers raise the violation in different shapes.
  // ==========================================================================
  eachDialect('Batch-path constraint disclosure', (dialect) => {
    test(
      'APP-TABLES-FK-023: should not echo the driver text when a batch create violates a foreign key',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: Products reference suppliers
        await startServerWithSchema(SUPPLY_CHAIN, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: A BATCH create names a supplier id that does not exist
        const response = await request.post('/api/tables/2/records/batch', {
          data: { records: [{ fields: { name: 'Zinc anode 50g', supplier: 999_999 } }] },
        })

        // THEN: The same answer the single-record path gives (FK-018). These two assertions are the
        // anchor: without them the negative assertion below would also pass on a 404 or a 500,
        // proving nothing.
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')

        // AND: the wording is the one in CONSTRAINT_MESSAGES, not a second
        //      bespoke string and not the driver's own text.
        expect(body.message).toBe('A submitted value references a resource that does not exist')
        expect(JSON.stringify(body)).not.toMatch(DRIVER_DISCLOSURE)
      }
    )

    test(
      'APP-TABLES-FK-024: should not echo the driver text when a batch update violates a foreign key',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A product that exists and can be updated
        await startServerWithSchema(SUPPLY_CHAIN, { databaseEngine: dialect })
        await createAuthenticatedUser()

        const created = await request.post('/api/tables/2/records', {
          data: { name: 'Zinc anode 50g' },
        })
        expect(created.status()).toBe(201)
        const productId = (await created.json()).id

        // WHEN: A BATCH update repoints it at a supplier that does not exist.
        //       Batch update has a path of its own.
        const response = await request.patch('/api/tables/2/records/batch', {
          data: { records: [{ id: String(productId), fields: { supplier: 999_999 } }] },
        })

        // THEN: Same contract as the create path.
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toBe('A submitted value references a resource that does not exist')
        expect(JSON.stringify(body)).not.toMatch(DRIVER_DISCLOSURE)
      }
    )

    test(
      'APP-TABLES-FK-025: should not echo the driver text or the column name when a batch create violates not-null',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A products table whose `name` is required
        await startServerWithSchema(SUPPLY_CHAIN, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: A BATCH create sends an explicit null for it. An explicit null
        //       passes the request-level required-field check, which only looks
        //       for an ABSENT key, and is rejected by the column instead.
        const response = await request.post('/api/tables/2/records/batch', {
          data: { records: [{ fields: { name: null } }] },
        })

        // THEN: 400 with the single canned wording.
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toBe('A required value is missing')

        // AND: no driver text, no internal table name, no column name.
        const serialized = JSON.stringify(body)
        expect(serialized).not.toMatch(DRIVER_DISCLOSURE)
        expect(serialized).not.toMatch(/products/i)
      }
    )

    test(
      'APP-TABLES-FK-026: should not echo the driver text or the column name when a batch update violates not-null',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A product that exists
        await startServerWithSchema(SUPPLY_CHAIN, { databaseEngine: dialect })
        await createAuthenticatedUser()

        const created = await request.post('/api/tables/2/records', {
          data: { name: 'Zinc anode 50g' },
        })
        expect(created.status()).toBe(201)
        const productId = (await created.json()).id

        // WHEN: A BATCH update nulls the required field
        const response = await request.patch('/api/tables/2/records/batch', {
          data: { records: [{ id: String(productId), fields: { name: null } }] },
        })

        // THEN: Same contract again.
        expect(response.status()).toBe(400)
        const body = await response.json()
        expect(body.code).toBe('VALIDATION_ERROR')
        expect(body.message).toBe('A required value is missing')

        const serialized = JSON.stringify(body)
        expect(serialized).not.toMatch(DRIVER_DISCLOSURE)
        expect(serialized).not.toMatch(/products/i)
      }
    )

    test(
      'APP-TABLES-FK-027: should still batch create the record when the reference and the required field are both valid',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: The same tables and one real supplier
        await startServerWithSchema(SUPPLY_CHAIN, { databaseEngine: dialect })
        await createAuthenticatedUser()

        const supplierId = (
          await (
            await request.post('/api/tables/1/records', { data: { name: 'Nordic Metals AB' } })
          ).json()
        ).id

        // WHEN: A batch create carries a real supplier and a real name
        const response = await request.post('/api/tables/2/records/batch', {
          data: {
            records: [{ fields: { name: 'Zinc anode 50g', supplier: supplierId } }],
            returnRecords: true,
          },
        })

        // THEN: 201. This is the INVERSE CONTROL for 023-026: routing every
        //       batch-write driver failure to a canned 400 would satisfy all
        //       four of them while rejecting valid batches. Those specs prove
        //       bad writes are sanitized; this one proves good ones still land.
        expect(response.status()).toBe(201)
        expect((await response.json()).created).toBe(1)
      }
    )
  })
})
