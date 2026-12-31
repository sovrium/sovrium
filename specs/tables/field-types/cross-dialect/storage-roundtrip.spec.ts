/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { instantOf } from '@/specs/fixtures/settled-values'

/**
 * E2E Tests for Field-Type Storage Round-Trip (cross-dialect)
 *
 * Source: src/infrastructure/database/sql/sql-type-mappings.ts (mapFieldTypeToDialect)
 * Tests: two @regression (no @spec tests); each runs once per dialect via eachDialect
 *   - APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REGRESSION: full value round-trip matrix
 *   - APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REPRESENTATION-REGRESSION: DEC-027 numeric wire-type contract
 * Contract: DEC-027 (field-value wire representation — decimal=string, money/ratio=number)
 * User story: docs/user-stories/as-developer/tables/field-types/cross-dialect/storage-roundtrip.md
 *
 * Purpose
 * -------
 * A field value SERIALIZES/DESERIALIZES identically across the Postgres and SQLite dialects. This
 * matrix writes a representative value for each storage-type via the records HTTP API (`POST
 * /api/tables/.../records`), reads it back (`GET /api/tables/.../records/:id`), and asserts an
 * EXACT value round-trip.
 *
 * It is BEHAVIOR (round-trip through the HTTP API) only — no column-shape
 * introspection, no PG error-message regexes, no REPEAT/generate_series seeding.
 * Those are in the PG-only @spec tests.
 *
 * Divergent-mapping set under test (see postgresToSqliteTypeMap):
 *   - text family (single-line-text, long-text, email, url, single-select, status)
 *       → VARCHAR/TEXT on both; string round-trip
 *   - integer / rating / progress  → INTEGER on both; JS number round-trip
 *   - decimal / currency → PG DECIMAL/NUMERIC vs SQLite NUMERIC affinity; decimal is a STRING
 *     (DEC-027)
 *   - percentage                   → same DECIMAL/NUMERIC divergence as decimal
 *   - checkbox / boolean           → PG BOOLEAN (true/false) vs SQLite INTEGER (0/1)
 *   - date / datetime              → PG DATE/TIMESTAMPTZ vs SQLite TEXT; ISO round-trip
 *   - multi-select                 → PG TEXT[] (native array) vs SQLite TEXT (JSON);
 *                                     ARRAY-shape round-trip
 *   - json                         → PG JSONB (parsed object) vs SQLite TEXT (JSON);
 *                                     object/array round-trip
 *
 * Each step asserts the same behavior on both dialects.
 */

eachDialect('APP-TABLES-FIELD-STORAGE-ROUNDTRIP', (dialect) => {
  test(
    'APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REGRESSION: field values round-trip identically across dialects',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      test.setTimeout(60_000)

      // ----------------------------------------------------------------------
      // Representative round-trip values (the single source of truth for the
      // create payload AND the read-back assertions).
      // ----------------------------------------------------------------------
      const VALUES = {
        text_single: 'Acme Corporation',
        text_long: 'A long description.\nWith a second line and "quotes" — and a unicode é.',
        text_email: 'alice@example.com',
        text_url: 'https://example.com/path?q=1',
        sel_single: 'gold',
        sel_status: 'active',
        num_integer: 42,
        num_rating: 4,
        num_progress: 75,
        num_decimal: 19.99,
        num_currency: 1234.5,
        num_percentage: 33.3,
        flag_checkbox: true,
        flag_checkbox_false: false,
        when_date: '2026-01-15',
        when_datetime: '2026-01-15T09:30:00.000Z',
        multi: ['urgent', 'review'],
        json_obj: { nested: { count: 3 }, items: [1, 2, 3], label: 'meta' },
      }

      // recordId is captured from the create response and reused for every
      // read-back step. ADR-016: dynamic-table default ids are INTEGER PK
      // AUTOINCREMENT on both dialects, so this is `1` on both — but capturing
      // it from the response keeps the matrix robust if seeding changes.
      let recordId: string | number = 1
      let readBack: Record<string, unknown> = {}

      await test.step('Setup: start server, authenticate, create one record with every storage type', async () => {
        await startServerWithSchema(
          {
            name: 'storage-roundtrip-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'specimens',
                permissions: { read: 'all', create: 'authenticated' },
                fields: [
                  { id: 1, name: 'text_single', type: 'single-line-text' },
                  { id: 2, name: 'text_long', type: 'long-text' },
                  { id: 3, name: 'text_email', type: 'email' },
                  { id: 4, name: 'text_url', type: 'url' },
                  {
                    id: 5,
                    name: 'sel_single',
                    type: 'single-select',
                    options: ['gold', 'silver', 'bronze'],
                  },
                  {
                    id: 6,
                    name: 'sel_status',
                    type: 'status',
                    options: [
                      { value: 'active', color: '#10B981' },
                      { value: 'archived', color: '#6B7280' },
                    ],
                  },
                  { id: 7, name: 'num_integer', type: 'integer' },
                  { id: 8, name: 'num_rating', type: 'rating', max: 5 },
                  { id: 9, name: 'num_progress', type: 'progress' },
                  // No `precision` option: maps to plain DECIMAL on Postgres /
                  // NUMERIC affinity on SQLite. (A `precision: N` option maps to
                  // PG `NUMERIC(N,2)` — precision=N, scale=2 — which overflows
                  // for values >= 10^(N-2); that is a separate config concern,
                  // out of scope for the storage-representation round-trip.)
                  { id: 10, name: 'num_decimal', type: 'decimal' },
                  { id: 11, name: 'num_currency', type: 'currency', currency: 'USD' },
                  { id: 12, name: 'num_percentage', type: 'percentage' },
                  { id: 13, name: 'flag_checkbox', type: 'checkbox' },
                  { id: 14, name: 'flag_checkbox_false', type: 'checkbox' },
                  { id: 15, name: 'when_date', type: 'date' },
                  { id: 16, name: 'when_datetime', type: 'datetime' },
                  {
                    id: 17,
                    name: 'multi',
                    type: 'multi-select',
                    options: ['urgent', 'review', 'later'],
                  },
                  { id: 18, name: 'json_obj', type: 'json' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await createAuthenticatedUser({
          email: 'roundtrip@test.example',
          password: 'Pass1234!',
        })

        const createResp = await request.post('/api/tables/specimens/records', {
          data: {
            fields: {
              text_single: VALUES.text_single,
              text_long: VALUES.text_long,
              text_email: VALUES.text_email,
              text_url: VALUES.text_url,
              sel_single: VALUES.sel_single,
              sel_status: VALUES.sel_status,
              num_integer: VALUES.num_integer,
              num_rating: VALUES.num_rating,
              num_progress: VALUES.num_progress,
              num_decimal: VALUES.num_decimal,
              num_currency: VALUES.num_currency,
              num_percentage: VALUES.num_percentage,
              flag_checkbox: VALUES.flag_checkbox,
              flag_checkbox_false: VALUES.flag_checkbox_false,
              when_date: VALUES.when_date,
              when_datetime: VALUES.when_datetime,
              multi: VALUES.multi,
              json_obj: VALUES.json_obj,
            },
          },
        })
        expect(createResp.status()).toBe(201)
        const created = (await createResp.json()) as { id: string | number }
        recordId = created.id

        const getResp = await request.get(`/api/tables/specimens/records/${recordId}`)
        expect(getResp.status()).toBe(200)
        const body = (await getResp.json()) as { fields: Record<string, unknown> }
        readBack = body.fields
      })

      // ----------------------------------------------------------------------
      // Text family → string round-trip (anchor; identical on both dialects)
      // ----------------------------------------------------------------------
      await test.step('single-line-text → exact string round-trip', async () => {
        expect(readBack.text_single).toBe(VALUES.text_single)
      })

      await test.step('long-text → exact string round-trip (multiline + unicode)', async () => {
        expect(readBack.text_long).toBe(VALUES.text_long)
      })

      await test.step('email → exact string round-trip', async () => {
        expect(readBack.text_email).toBe(VALUES.text_email)
      })

      await test.step('url → exact string round-trip', async () => {
        expect(readBack.text_url).toBe(VALUES.text_url)
      })

      await test.step('single-select → exact string round-trip', async () => {
        expect(readBack.sel_single).toBe(VALUES.sel_single)
      })

      await test.step('status → exact string round-trip', async () => {
        expect(readBack.sel_status).toBe(VALUES.sel_status)
      })

      // ----------------------------------------------------------------------
      // Integer family → JS number round-trip (INTEGER on both dialects)
      // ----------------------------------------------------------------------
      await test.step('integer → JS number round-trip (not string)', async () => {
        expect(readBack.num_integer).toBe(VALUES.num_integer)
        expect(typeof readBack.num_integer).toBe('number')
      })

      await test.step('rating → JS number round-trip', async () => {
        expect(readBack.num_rating).toBe(VALUES.num_rating)
        expect(typeof readBack.num_rating).toBe('number')
      })

      await test.step('progress → JS number round-trip', async () => {
        expect(readBack.num_progress).toBe(VALUES.num_progress)
        expect(typeof readBack.num_progress).toBe('number')
      })

      // ----------------------------------------------------------------------
      // Decimal family → precision-preserving STRING representation. Assert
      // numerically (dialect-tolerant) AND that the representation type is
      // CONSISTENT across dialects.
      //
      // CONTRACT: raw `decimal` round-trips as a STRING on BOTH dialects to preserve exact
      // precision/scale. `record-transformer.ts` EXCLUDES `decimal` from numeric coercion
      // (NUMERIC_FIELD_TYPES — only currency/number/percentage are coerced). On Postgres the
      // DECIMAL column already deserializes to a string; on SQLite the NUMERIC-affinity column
      // deserializes to a native JS number, which the transformer stringifies to match. currency /
      // percentage ARE coerced, so they round-trip as numbers on both.
      // ----------------------------------------------------------------------
      await test.step('decimal → numeric value round-trip + consistent representation', async () => {
        expect(Number(readBack.num_decimal)).toBe(VALUES.num_decimal)
        expect(typeof readBack.num_decimal).toBe('string')
      })

      await test.step('currency → numeric value round-trip + consistent representation', async () => {
        expect(Number(readBack.num_currency)).toBe(VALUES.num_currency)
        expect(typeof readBack.num_currency).toBe('number')
      })

      await test.step('percentage → numeric value round-trip + consistent representation', async () => {
        expect(Number(readBack.num_percentage)).toBe(VALUES.num_percentage)
        expect(typeof readBack.num_percentage).toBe('number')
      })

      // ----------------------------------------------------------------------
      // Boolean family → PG BOOLEAN (true/false) vs SQLite INTEGER (0/1).
      // Contract: a checkbox field round-trips as a JS boolean on BOTH dialects.
      // Cover both the true and the false/0 boundary.
      // ----------------------------------------------------------------------
      await test.step('checkbox (true) → JS boolean round-trip', async () => {
        expect(readBack.flag_checkbox).toBe(true)
      })

      await test.step('checkbox (false) → JS boolean round-trip (0 boundary)', async () => {
        expect(readBack.flag_checkbox_false).toBe(false)
      })

      // ----------------------------------------------------------------------
      // Date/datetime → PG DATE/TIMESTAMPTZ vs SQLite TEXT. Assert ISO round-trip.
      // (SQLite has emitted ISO-8601 timestamps since v0.10.0.)
      // ----------------------------------------------------------------------
      await test.step('date → ISO date round-trip', async () => {
        // A date field carries no time component; the date portion must match.
        expect(String(readBack.when_date).slice(0, 10)).toBe(VALUES.when_date)
      })

      await test.step('datetime → ISO datetime round-trip (same instant)', async () => {
        // Compare as instants to tolerate offset representation (`Z` vs `+00:00`),
        // while still requiring the exact moment in time to be preserved.
        expect(instantOf(readBack.when_datetime).getTime()).toBe(
          new Date(VALUES.when_datetime).getTime()
        )
      })

      // ----------------------------------------------------------------------
      // Multi-select → PG TEXT[] (native array) vs SQLite TEXT (JSON text).
      // Contract: round-trips as a JS array equal to the input on BOTH dialects.
      //
      // On Postgres the TEXT[] column deserializes to a native JS array; on
      // SQLite the value is stored as JSON text, so `record-transformer.ts`
      // JSON.parse-s the read-back string back into an array (no-op on PG, where
      // the value is already an array).
      // ----------------------------------------------------------------------
      await test.step('multi-select → array round-trip (equal on both dialects)', async () => {
        expect(Array.isArray(readBack.multi)).toBe(true)
        expect(readBack.multi).toEqual(VALUES.multi)
      })

      // ----------------------------------------------------------------------
      // JSON → PG JSONB (parsed object) vs SQLite TEXT (JSON string).
      // Contract: round-trips as a deeply-equal JS object/array on BOTH dialects.
      //
      // On Postgres the JSONB column deserializes to a parsed JS object; on
      // SQLite the value is stored as JSON text, so `record-transformer.ts`
      // JSON.parse-s the read-back string back into an object (no-op on PG,
      // where the value is already parsed).
      // ----------------------------------------------------------------------
      await test.step('json → object round-trip (deep-equal on both dialects)', async () => {
        expect(readBack.json_obj).toEqual(VALUES.json_obj)
      })

      // ── Story: APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REPRESENTATION-REGRESSION ──
      {
        const opened =
          await test.step('APP-TABLES-FIELD-STORAGE-ROUNDTRIP-REPRESENTATION-REGRESSION: numeric wire types are dialect-identical', async () => {
            // Representative numeric values whose WIRE TYPE the contract pins.
            const NUM = {
              num_integer: 42,
              num_decimal: 19.99,
              num_currency: 1234.5,
              num_percentage: 33.3,
            }

            const readBack: Record<string, unknown> = {}
            return { NUM, readBack }
          })

        const { NUM } = opened
        let { readBack } = opened

        await test.step('Setup: start server, authenticate, create one numeric record', async () => {
          await startServerWithSchema(
            {
              name: 'storage-roundtrip-representation-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'specimens',
                  permissions: { read: 'all', create: 'authenticated' },
                  fields: [
                    { id: 1, name: 'num_integer', type: 'integer' },
                    // No `precision` option: see the decimal/currency/percentage user stories
                    // (DEC-027).
                    { id: 2, name: 'num_decimal', type: 'decimal' },
                    { id: 3, name: 'num_currency', type: 'currency', currency: 'USD' },
                    { id: 4, name: 'num_percentage', type: 'percentage' },
                  ],
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )

          await createAuthenticatedUser({
            email: 'representation@test.example',
            password: 'Pass1234!',
          })

          const createResp = await request.post('/api/tables/specimens/records', {
            data: {
              fields: {
                num_integer: NUM.num_integer,
                num_decimal: NUM.num_decimal,
                num_currency: NUM.num_currency,
                num_percentage: NUM.num_percentage,
              },
            },
          })
          expect(createResp.status()).toBe(201)
          const created = (await createResp.json()) as { id: string | number }

          const getResp = await request.get(`/api/tables/specimens/records/${created.id}`)
          expect(getResp.status()).toBe(200)
          const body = (await getResp.json()) as { fields: Record<string, unknown> }
          readBack = body.fields
        })

        // decimal → STRING on BOTH dialects (precision-preserving escape hatch).
        await test.step('decimal wire type is "string" on both dialects', async () => {
          expect(Number(readBack.num_decimal)).toBe(NUM.num_decimal)
          expect(typeof readBack.num_decimal).toBe('string')
        })

        // currency / percentage / integer → NUMBER on BOTH dialects (ergonomic).
        await test.step('currency wire type is "number" on both dialects', async () => {
          expect(Number(readBack.num_currency)).toBe(NUM.num_currency)
          expect(typeof readBack.num_currency).toBe('number')
        })

        await test.step('percentage wire type is "number" on both dialects', async () => {
          expect(Number(readBack.num_percentage)).toBe(NUM.num_percentage)
          expect(typeof readBack.num_percentage).toBe('number')
        })

        await test.step('integer wire type is "number" on both dialects', async () => {
          expect(readBack.num_integer).toBe(NUM.num_integer)
          expect(typeof readBack.num_integer).toBe('number')
        })
      }
    }
  )
})
