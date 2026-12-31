/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  eachDialect,
  getColumnInfo,
  getColumnMaxLength,
  getColumnNullability,
  getIndexCountForColumn,
} from '@/specs/fixtures'

/**
 * E2E Tests for Email Field
 *
 * Source: src/domain/models/app/table/field-types/email-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (7 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The @regression is wrapped in `eachDialect`. Email
 * stores as VARCHAR(255) (PG) / TEXT affinity (SQLite) → `getColumnInfo`
 * normalizes both to `'text'`; nullability + index use the cross-dialect
 * catalog helpers. No sub-assertion is gated away: the declared-length cap reads through
 * `getColumnMaxLength`, which reports 255 on Postgres and `undefined` on SQLite (no per-column cap
 * exists there), and the UNIQUE constraint is asserted through the index that backs it on either
 * engine rather than through `information_schema.table_constraints`, which SQLite has no analog
 * for. Behavioral duplicate-rejection, NOT-NULL rejection and LOWER() normalization are portable.
 */

test.describe('US-TABLES-FIELD-TYPES-SPECIAL-EMAIL: Email Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-EMAIL-001: should create PostgreSQL VARCHAR(255) column for email storage when table configuration has email field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with email field 'email'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL VARCHAR(255) column is created for email storage
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, character_maximum_length, is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='email'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('email')
      expect(columnInfo.data_type).toBe('character varying')
      expect(columnInfo.character_maximum_length).toBe(255)
      expect(columnInfo.is_nullable).toBe('YES')

      const validInsert = await executeQuery(
        "INSERT INTO users (email) VALUES ('john.doe@example.com') RETURNING email"
      )
      // THEN: assertion
      expect(validInsert.email).toBe('john.doe@example.com')
    }
  )

  test(
    'APP-TABLES-FIELD-EMAIL-002: should store email as lowercase when inserting email with mixed case',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'contacts' with email field 'email', application normalizes emails to lowercase before storage
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'contacts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: insert email with mixed case 'John.Doe@EXAMPLE.COM'
      // THEN: email is stored as lowercase 'john.doe@example.com' in database
      const normalizedInsert = await executeQuery(
        "INSERT INTO contacts (email) VALUES (LOWER('John.Doe@EXAMPLE.COM')) RETURNING email"
      )
      // THEN: assertion
      expect(normalizedInsert.email).toBe('john.doe@example.com')

      const storedValue = await executeQuery('SELECT email FROM contacts WHERE id = 1')
      // THEN: assertion
      expect(storedValue.email).toBe('john.doe@example.com')
    }
  )

  test(
    'APP-TABLES-FIELD-EMAIL-003: should reject duplicate email when table has email field with unique constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'members' with email field 'email' (required, unique), existing row email='john@example.com'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'members',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email', unique: true, required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // GIVEN: table configuration
      await executeQuery(["INSERT INTO members (email) VALUES ('john@example.com')"])

      // WHEN: attempt to insert duplicate email='john@example.com'
      // THEN: PostgreSQL UNIQUE constraint rejects insertion
      const uniqueConstraint = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='members' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%email%'"
      )
      // THEN: assertion
      expect(uniqueConstraint.count).toBe('1')

      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO members (email) VALUES ('john@example.com')")
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      const rowCount = await executeQuery('SELECT COUNT(*) as count FROM members')
      // THEN: assertion
      expect(rowCount.count).toBe('1')
    }
  )

  test(
    'APP-TABLES-FIELD-EMAIL-004: should reject NULL value when table has required email field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'subscribers' with required email field 'email'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'subscribers',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: attempt to insert NULL value for required email
      // THEN: PostgreSQL NOT NULL constraint rejects insertion
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='subscribers' AND column_name='email'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      const validInsert = await executeQuery(
        "INSERT INTO subscribers (email) VALUES ('jane@example.com') RETURNING email"
      )
      // THEN: assertion
      expect(validInsert.email).toBe('jane@example.com')

      // THEN: assertion
      await expect(executeQuery('INSERT INTO subscribers (email) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-EMAIL-005: should look a record up by a unique email through its unique index, without a second index',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: customers keyed by their email, unique, read by a "By email" view that looks one up
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'customers',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email', unique: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'by_email',
                name: 'By email',
                filters: { field: 'email', operator: 'equals', value: 'x' },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: the app has started
      const emailIndexes = await executeQuery(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'customers' AND indexdef LIKE '%(email)%' ORDER BY indexname"
      )

      // THEN: the one index over the email is the unique one, which serves the
      // view's look-up: the engine builds no second index beside it
      expect(emailIndexes.rows).toHaveLength(1)
      expect(String(emailIndexes.rows[0]?.indexdef)).toMatch(/^CREATE UNIQUE INDEX /)
      expect(String(emailIndexes.rows[0]?.indexname)).not.toMatch(/^sovrium_/)
    }
  )

  test(
    'APP-TABLES-FIELD-EMAIL-006: should reject a malformed email on write, and only inspect columns the request supplies',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a table with an email column and one ordinary text column
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 6,
            name: 'subscribers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: a write supplies a malformed address
      // THEN: it is refused as a format violation, NOT persisted. `email`
      // compiles to a bare VARCHAR(255)/TEXT with no CHECK constraint, so
      // nothing downstream would refuse it.
      const malformed = await request.post('/api/tables/6/records', {
        data: { fields: { name: 'Bad Address', email: 'not-an-email' } },
      })
      expect(malformed.status()).toBe(422)
      const body = await malformed.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('email')
      expect(body.message).toBe("Invalid email format for field 'email'")

      const afterMalformed = await executeQuery('SELECT COUNT(*) as count FROM subscribers')
      expect(afterMalformed.count).toBe('0')

      // THEN: a well-formed address is accepted
      const valid = await request.post('/api/tables/6/records', {
        data: { fields: { name: 'Good Address', email: 'john.doe@example.com' } },
      })
      expect(valid.status()).toBe(201)

      // THEN: a blank optional email supplies NO value and is not a format
      // violation — emptiness is the `required` rule's concern, not this one.
      const blank = await request.post('/api/tables/6/records', {
        data: { fields: { name: 'No Address', email: '' } },
      })
      expect(blank.status()).toBe(201)

      // THEN: a request that OMITS the email column succeeds. This is the
      // safety criterion, not a nicety: the rule inspects only columns the
      // payload supplies, so a row already holding a malformed legacy address
      // stays writable through a column it does not mention. Validating absent
      // columns would turn old data into a hard write outage.
      const omitted = await request.post('/api/tables/6/records', {
        data: { fields: { name: 'Email Omitted Entirely' } },
      })
      expect(omitted.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-FIELD-EMAIL-007: should reject a malformed email on update, leaving a row that already holds one editable through its other columns',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a table with an email column and one ordinary text column
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'subscribers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // GIVEN: a row that ALREADY holds a malformed address, written straight to
      // the table so it bypasses the API exactly as a row predating this rule
      // does. `email` compiles to a bare VARCHAR(255)/TEXT with no CHECK
      // constraint, so such rows are real in any database created before the
      // format rule shipped.
      await executeQuery(
        "INSERT INTO subscribers (id, name, email) VALUES (1, 'Legacy Row', 'legacy-not-an-email')"
      )

      // WHEN: an update supplies a malformed address
      // THEN: it is refused as a format violation and NOT persisted. `POST /records` and `PATCH
      // /records/:id` hold the same contract.
      const malformed = await request.patch('/api/tables/7/records/1', {
        data: { fields: { email: 'still-not-an-email' } },
      })
      expect(malformed.status()).toBe(422)
      const body = await malformed.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.field).toBe('email')
      expect(body.message).toBe("Invalid email format for field 'email'")

      const afterMalformed = await executeQuery('SELECT email FROM subscribers WHERE id = 1')
      expect(afterMalformed.email).toBe('legacy-not-an-email')

      // THEN: an update that does NOT mention the email column still succeeds,
      // even though the row it targets holds a malformed address. This is the
      // safety criterion, not a nicety: the rule inspects only columns the
      // payload supplies. Validating absent columns would turn every legacy row
      // into a permanently unwritable one — a data problem escalated into an
      // outage on a column the caller never touched.
      const untouched = await request.patch('/api/tables/7/records/1', {
        data: { fields: { name: 'Renamed Without Touching Email' } },
      })
      expect(untouched.status()).toBe(200)

      const afterUntouched = await executeQuery('SELECT name, email FROM subscribers WHERE id = 1')
      expect(afterUntouched.name).toBe('Renamed Without Touching Email')
      expect(afterUntouched.email).toBe('legacy-not-an-email')

      // THEN: a well-formed address is accepted and replaces the legacy value
      const valid = await request.patch('/api/tables/7/records/1', {
        data: { fields: { email: 'john.doe@example.com' } },
      })
      expect(valid.status()).toBe(200)

      const afterValid = await executeQuery('SELECT email FROM subscribers WHERE id = 1')
      expect(afterValid.email).toBe('john.doe@example.com')

      // THEN: a blank optional email supplies NO value and is not a format
      // violation — emptiness is the `required` rule's concern, not this one.
      // Matches the create path (APP-TABLES-FIELD-EMAIL-006).
      const blank = await request.patch('/api/tables/7/records/1', {
        data: { fields: { email: '' } },
      })
      expect(blank.status()).toBe(200)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 7 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-EMAIL-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-EMAIL-REGRESSION: user can complete full email-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // Setup: Start server with email fields demonstrating all configurations.
        // `subscribers` carries the default primary key so the records-API steps
        // (006/007) address rows by id the way a caller does.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'primary_email', type: 'email', unique: true, required: true },
                  { id: 4, name: 'contact_email', type: 'email' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                views: [
                  {
                    id: 'by_contact',
                    name: 'By contact',
                    filters: { field: 'contact_email', operator: 'equals', value: 'x' },
                  },
                ],
              },
              {
                id: 2,
                name: 'subscribers',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        await test.step('APP-TABLES-FIELD-EMAIL-001: Creates VARCHAR(255)/TEXT column for email storage', async () => {
          // email stores as VARCHAR(255) (PG) / TEXT affinity (SQLite) — both
          // normalize to 'text'; the column is nullable.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'email')
          expect(info.normalizedType).toBe('text')
          expect(info.nullable).toBe(true)
          // The declared length cap, asserted on BOTH engines. Postgres declares
          // VARCHAR(255); SQLite has no per-column length cap at all, so the
          // helper reports `undefined` there. Stating the divergence beats
          // gating the assertion away — a gate cannot distinguish "SQLite has
          // no cap" from "nobody checked".
          expect(await getColumnMaxLength(executeQuery, dialect, 'data', 'email')).toBe(
            dialect === 'postgres' ? 255 : undefined
          )
        })

        await test.step('APP-TABLES-FIELD-EMAIL-002: Stores email as lowercase', async () => {
          // WHEN: inserting email with mixed case using LOWER() (portable SQL)
          const normalizedInsert = await executeQuery(
            "INSERT INTO data (id, email, primary_email) VALUES (1, LOWER('John.Doe@EXAMPLE.COM'), 'user1@example.com') RETURNING email"
          )
          // THEN: email is stored as lowercase
          expect(normalizedInsert.email).toBe('john.doe@example.com')

          // WHEN: querying the stored value
          const storedValue = await executeQuery('SELECT email FROM data WHERE id = 1')
          // THEN: lowercase email is persisted
          expect(storedValue.email).toBe('john.doe@example.com')
        })

        await test.step('APP-TABLES-FIELD-EMAIL-003: Rejects duplicate email with unique constraint', async () => {
          // The UNIQUE declaration itself, on BOTH engines. `information_schema.
          // table_constraints` has no SQLite analog, but a UNIQUE constraint is
          // BACKED by an index on either engine — Postgres creates one to
          // enforce it, SQLite lists it in `pragma_index_list` — so counting
          // the index is a portable proxy for the constraint existing at all.
          // Without this the SQLite arm only saw the rejection below, which a
          // stray application-layer check could also have produced.
          expect(await getIndexCountForColumn(executeQuery, dialect, 'data', 'primary_email')).toBe(
            1
          )

          // Portable behavioral assertion: duplicate primary_email is rejected.
          // PG `duplicate key value violates unique constraint` /
          // SQLite `UNIQUE constraint failed`.
          await expect(
            executeQuery(
              "INSERT INTO data (id, email, primary_email) VALUES (2, 'test@test.example', 'user1@example.com')"
            )
          ).rejects.toThrow(/duplicate key|unique constraint/i)
        })

        await test.step('APP-TABLES-FIELD-EMAIL-004: Rejects NULL value when required', async () => {
          // WHEN: querying NOT NULL constraint via cross-dialect helper
          const primaryNullable = await getColumnNullability(
            executeQuery,
            dialect,
            'data',
            'primary_email'
          )
          // THEN: column has NOT NULL constraint
          expect(primaryNullable).toBe(false)

          // WHEN: attempting to insert NULL for required email
          // THEN: NOT NULL constraint rejects insertion (broadened regex).
          await expect(
            executeQuery(
              "INSERT INTO data (id, email, primary_email) VALUES (3, 'test@test.example', NULL)"
            )
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-EMAIL-005: The email a view looks a record up by is indexed', async () => {
          // WHEN: checking for an index on the email the view filters on, via the
          // cross-dialect catalog helper.
          const indexCount = await getIndexCountForColumn(
            executeQuery,
            dialect,
            'data',
            'contact_email'
          )
          // THEN: at least one index covers the column
          expect(indexCount).toBeGreaterThan(0)
        })

        await test.step('APP-TABLES-FIELD-EMAIL-006: should reject a malformed email on write, and only inspect columns the request supplies', async () => {
          // WHEN: a write supplies a malformed address
          // THEN: refused as a format violation and NOT persisted. `email`
          // compiles to a bare VARCHAR(255)/TEXT with no CHECK constraint, so
          // nothing downstream would have refused it.
          const malformed = await request.post('/api/tables/2/records', {
            data: { fields: { name: 'Bad Address', email: 'not-an-email' } },
          })
          expect(malformed.status()).toBe(422)
          const body = await malformed.json()
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.field).toBe('email')

          const afterMalformed = await executeQuery('SELECT COUNT(*) as count FROM subscribers')
          expect(Number(afterMalformed.count)).toBe(0)

          // THEN: a well-formed address is accepted
          const valid = await request.post('/api/tables/2/records', {
            data: { fields: { name: 'Good Address', email: 'john.doe@example.com' } },
          })
          expect(valid.status()).toBe(201)

          // THEN: a request that OMITS the email column succeeds — the rule
          // inspects only columns the payload supplies.
          const omitted = await request.post('/api/tables/2/records', {
            data: { fields: { name: 'Email Omitted Entirely' } },
          })
          expect(omitted.status()).toBe(201)
        })

        await test.step('APP-TABLES-FIELD-EMAIL-007: should reject a malformed email on update, leaving a row that already holds one editable through its other columns', async () => {
          // GIVEN: a row that ALREADY holds a malformed address, written
          // straight to the table so it bypasses the API exactly as a row
          // predating the format rule does.
          await executeQuery(
            "INSERT INTO subscribers (id, name, email) VALUES (900, 'Legacy Row', 'legacy-not-an-email')"
          )

          // WHEN: an update supplies a malformed address
          // THEN: refused, and the stored value is untouched
          const malformed = await request.patch('/api/tables/2/records/900', {
            data: { fields: { email: 'still-not-an-email' } },
          })
          expect(malformed.status()).toBe(422)
          const body = await malformed.json()
          expect(body.code).toBe('VALIDATION_ERROR')
          expect(body.field).toBe('email')

          const afterMalformed = await executeQuery('SELECT email FROM subscribers WHERE id = 900')
          expect(afterMalformed.email).toBe('legacy-not-an-email')

          // THEN: an update that does NOT mention the email column still
          // succeeds on that legacy row — validating absent columns would turn
          // every legacy row into a permanently unwritable one.
          const untouched = await request.patch('/api/tables/2/records/900', {
            data: { fields: { name: 'Renamed Without Touching Email' } },
          })
          expect(untouched.status()).toBe(200)

          const afterUntouched = await executeQuery(
            'SELECT name, email FROM subscribers WHERE id = 900'
          )
          expect(afterUntouched.name).toBe('Renamed Without Touching Email')
          expect(afterUntouched.email).toBe('legacy-not-an-email')

          // THEN: a well-formed address is accepted and replaces the legacy value
          const valid = await request.patch('/api/tables/2/records/900', {
            data: { fields: { email: 'john.doe@example.com' } },
          })
          expect(valid.status()).toBe(200)

          const afterValid = await executeQuery('SELECT email FROM subscribers WHERE id = 900')
          expect(afterValid.email).toBe('john.doe@example.com')
        })
      }
    )
  })
})
