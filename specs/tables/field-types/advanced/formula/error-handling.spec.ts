/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-ERROR-HANDLING: Formula Error Handling', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-REGRESSION: user can complete full formula-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Setup: Start server with formula field for arithmetic calculations
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 124,
            name: 'data',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'quantity', type: 'integer', required: true },
              { id: 3, name: 'unit_price', type: 'decimal', required: true },
              {
                id: 4,
                name: 'total',
                type: 'formula',
                formula: 'quantity * unit_price',
                resultType: 'decimal',
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-001: Creates GENERATED ALWAYS AS column for arithmetic formula', async () => {
        // WHEN: querying column metadata
        const generatedColumn = await executeQuery(
          "SELECT column_name, is_generated FROM information_schema.columns WHERE table_name='data' AND column_name='total'"
        )
        // THEN: column is marked as GENERATED ALWAYS
        expect(generatedColumn.column_name).toBe('total')
        expect(generatedColumn.is_generated).toBe('ALWAYS')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-001: Calculates arithmetic formula on insert', async () => {
        // WHEN: inserting data with source fields
        await executeQuery('INSERT INTO data (quantity, unit_price) VALUES (5, 19.99)')
        // WHEN: querying the computed result
        const computed = await executeQuery(
          'SELECT quantity, unit_price, total FROM data WHERE id = 1'
        )
        // THEN: formula column contains calculated value
        expect(computed.quantity).toBe(5)
        expect(parseFloat(computed.unit_price)).toBe(19.99)
        expect(parseFloat(computed.total)).toBe(99.95)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-001: Recalculates formula on update', async () => {
        // WHEN: updating source field value
        await executeQuery('UPDATE data SET quantity = 10 WHERE id = 1')
        // WHEN: querying the recomputed result
        const recomputed = await executeQuery('SELECT total FROM data WHERE id = 1')
        // THEN: formula column is automatically recalculated
        expect(parseFloat(recomputed.total)).toBe(199.9)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-123: Rejects formula when referenced field does not exist', async () => {
        // WHEN: attempting to create formula referencing non-existent field
        // THEN: validation error is thrown
        await expect(
          startServerWithSchema({
            name: 'test-app-error',
            tables: [
              {
                id: 99,
                name: 'invalid',
                fields: [
                  { id: 1, name: 'quantity', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'total',
                    type: 'formula',
                    formula: 'price * quantity', // 'price' field doesn't exist!
                    resultType: 'decimal',
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/field.*price.*not found|invalid.*field reference/i)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-124: Rejects circular formula dependencies', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app-circ',
            tables: [
              {
                id: 99,
                name: 'circular',
                fields: [
                  { id: 1, name: 'a', type: 'formula', formula: 'b + 1', resultType: 'integer' },
                  { id: 2, name: 'b', type: 'formula', formula: 'a + 1', resultType: 'integer' },
                ],
              },
            ],
          })
        ).rejects.toThrow(/circular|cycle|recursive/i)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-125: Rejects formula with invalid syntax', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app-syntax',
            tables: [
              {
                id: 99,
                name: 'badsyntax',
                fields: [
                  { id: 1, name: 'a', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'bad',
                    type: 'formula',
                    formula: 'a +* b )',
                    resultType: 'integer',
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/syntax|parse|invalid.*formula/i)
      })
    }
  )

  // ============================================================================
  // Error Configuration Validation Tests (123-125)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-123: should reject formula when referenced field does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Formula field referencing non-existent field
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'line_items',
              fields: [
                { id: 1, name: 'quantity', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'total',
                  type: 'formula',
                  formula: 'price * quantity', // 'price' field doesn't exist!
                  resultType: 'decimal',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/field.*price.*not found|invalid.*field reference/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-124: should reject circular formula dependencies',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two formula fields that reference each other
      // WHEN: Attempting to start server with circular dependency
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'calculations',
              fields: [
                {
                  id: 1,
                  name: 'field_a',
                  type: 'formula',
                  formula: 'field_b * 2',
                  resultType: 'decimal',
                },
                {
                  id: 2,
                  name: 'field_b',
                  type: 'formula',
                  formula: 'field_a * 2',
                  resultType: 'decimal',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/circular.*dependency|cyclic.*reference/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-125: should reject formula with invalid syntax',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Formula field with syntax error
      // WHEN: Attempting to start server with invalid formula
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'line_items',
              fields: [
                { id: 1, name: 'quantity', type: 'integer', required: true },
                { id: 2, name: 'price', type: 'decimal', required: true },
                {
                  id: 3,
                  name: 'total',
                  type: 'formula',
                  formula: 'price * * quantity', // Invalid syntax!
                  resultType: 'decimal',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/invalid.*formula.*syntax|syntax error/i)
    }
  )

  // COUNTA and COUNTALL are formula functions of Airtable and Jotform: they
  // count their own arguments, the non-empty ones and every one. Each boot is spawned, so this
  // in-process worker never binds SQLite.
  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-216: COUNTA counts the non-empty arguments and COUNTALL every argument of a formula, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a customer table counting how many contact channels are filled in
      const app = {
        name: 'customer-desk',
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'phone', type: 'single-line-text' as const },
              { id: 3, name: 'email', type: 'single-line-text' as const },
              { id: 4, name: 'website', type: 'single-line-text' as const },
              {
                id: 5,
                name: 'channels_filled',
                type: 'formula' as const,
                formula: 'COUNTA(phone, email, website)',
                resultType: 'integer',
              },
              {
                id: 6,
                name: 'channels_asked',
                type: 'formula' as const,
                formula: 'COUNTALL(phone, email, website)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all' } as const,
          },
        ],
      }

      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        await startServerWithSchema(app, { databaseEngine, mode: 'spawn', freshDatabase: true })

        // WHEN: a customer with a phone and an email, but no website, is recorded
        const created = await request.post('/api/tables/customers/records', {
          data: {
            company: 'Atelier Roux',
            phone: '+33 4 65 71 00 00',
            email: 'contact@roux.example',
          },
        })
        expect(created.status(), databaseEngine).toBe(201)
        const { id } = (await created.json()) as { id: number }
        const read = await request.get(`/api/tables/customers/records/${id}`)
        const { fields } = (await read.json()) as { fields: Record<string, unknown> }

        // THEN: two channels are filled in out of the three asked
        expect(Number(fields.channels_filled), databaseEngine).toBe(2)
        expect(Number(fields.channels_asked), databaseEngine).toBe(3)
      }
    }
  )
})
