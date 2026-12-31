/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for Numeric `precision` DDL mapping (cross-dialect)
 *
 * Source: src/infrastructure/database/sql/sql-type-mappings.ts (specialCasePostgresType)
 * User story: docs/user-stories/as-developer/tables/field-types/number/decimal.md
 *
 * Purpose
 * -------
 * In Sovrium's schema a numeric field's `precision` property is the number of DECIMAL PLACES (the
 * SQL *scale*), NOT the SQL total-digit *precision*. `precision` maps to the SQL scale, with a
 * generous 18-digit integer allowance for the total: `NUMERIC(18 + precision, precision)`. So
 * `precision: 2` holds `19.99`, and far larger values. SQLite maps NUMERIC(p,s) to plain NUMERIC
 * affinity and stores the value verbatim, so only PostgreSQL would show a total that is too small.
 * This is BEHAVIOR (round-trip through the records HTTP API), proven on both dialects.
 *
 * DEC-027 wire contract: `decimal` round-trips as a STRING on both dialects
 * (precision-preserving escape hatch); `currency` / `percentage` round-trip as
 * JS numbers.
 */

eachDialect('APP-TABLES-FIELD-TYPES-NUMERIC-PRECISION', (dialect) => {
  test(
    'APP-TABLES-FIELD-TYPES-NUMERIC-PRECISION-REGRESSION: precision-bearing numeric fields store values with an integer part',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      let readBack: Record<string, unknown> = {}

      await test.step('Setup: start server with precision-bearing numeric fields, authenticate, create one record', async () => {
        await startServerWithSchema(
          {
            name: 'numeric-precision-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'ledger',
                permissions: { read: 'all', create: 'authenticated' },
                fields: [
                  // decimal precision: 2 → NUMERIC(20,2). A NUMERIC(2,2) could not hold 19.99.
                  { id: 1, name: 'price', type: 'decimal', precision: 2 },
                  // A larger value also fits comfortably in the 18-digit integer part.
                  { id: 2, name: 'big_amount', type: 'decimal', precision: 2 },
                  // currency precision: 2 → NUMERIC(20,2); holds 1234567.89.
                  {
                    id: 3,
                    name: 'invoice_total',
                    type: 'currency',
                    currency: 'USD',
                    precision: 2,
                  },
                  // percentage precision: 1 → NUMERIC(19,1); holds 99.9.
                  { id: 4, name: 'completion', type: 'percentage', precision: 1 },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await createAuthenticatedUser({
          email: 'numeric-precision@test.example',
          password: 'Pass1234!',
        })

        const createResp = await request.post('/api/tables/ledger/records', {
          data: {
            fields: {
              price: 19.99,
              big_amount: 1_234_567.89,
              invoice_total: 1_234_567.89,
              completion: 99.9,
            },
          },
        })
        expect(createResp.status()).toBe(201)
        const created = (await createResp.json()) as { id: string | number }

        const getResp = await request.get(`/api/tables/ledger/records/${created.id}`)
        expect(getResp.status()).toBe(200)
        const body = (await getResp.json()) as { fields: Record<string, unknown> }
        readBack = body.fields
      })

      await test.step('decimal precision: 2 stores and round-trips 19.99', async () => {
        // DEC-027: decimal is a STRING on both dialects.
        expect(Number(readBack.price)).toBe(19.99)
        expect(typeof readBack.price).toBe('string')
      })

      await test.step('decimal precision: 2 stores a value with a large integer part (1234567.89)', async () => {
        expect(Number(readBack.big_amount)).toBe(1_234_567.89)
        expect(typeof readBack.big_amount).toBe('string')
      })

      await test.step('currency precision: 2 stores 1234567.89', async () => {
        // DEC-027: currency is a JS number on both dialects.
        expect(Number(readBack.invoice_total)).toBe(1_234_567.89)
        expect(typeof readBack.invoice_total).toBe('number')
      })

      await test.step('percentage precision: 1 stores 99.9', async () => {
        // DEC-027: percentage is a JS number on both dialects.
        expect(Number(readBack.completion)).toBe(99.9)
        expect(typeof readBack.completion).toBe('number')
      })
    }
  )
})
