/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-CORE: Formula Field Core', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-001: should create GENERATED ALWAYS AS column for arithmetic formula',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'line_items',
            fields: [
              { id: 1, name: 'quantity', type: 'integer', required: true },
              { id: 2, name: 'unit_price', type: 'decimal', required: true },
              {
                id: 3,
                name: 'total',
                type: 'formula',
                formula: 'quantity * unit_price',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      await executeQuery(
        'INSERT INTO line_items (quantity, unit_price) VALUES (5, 19.99), (10, 9.50)'
      )

      // WHEN: executing query
      const generatedColumn = await executeQuery(
        "SELECT column_name, is_generated FROM information_schema.columns WHERE table_name='line_items' AND column_name='total'"
      )
      // THEN: assertion
      expect(generatedColumn.column_name).toBe('total')
      // THEN: assertion
      expect(generatedColumn.is_generated).toBe('ALWAYS')

      // WHEN: executing query
      const firstRecord = await executeQuery(
        'SELECT quantity, unit_price, total FROM line_items WHERE id = 1'
      )
      // THEN: assertion
      expect(firstRecord.quantity).toBe(5)
      // THEN: assertion
      expect(parseFloat(firstRecord.unit_price)).toBe(19.99)
      // THEN: assertion
      expect(parseFloat(firstRecord.total)).toBe(99.95)

      // WHEN: executing query
      const secondRecord = await executeQuery(
        'SELECT quantity, unit_price, total FROM line_items WHERE id = 2'
      )
      // THEN: assertion
      expect(secondRecord.quantity).toBe(10)
      // THEN: assertion
      expect(parseFloat(secondRecord.unit_price)).toBe(9.5)
      // THEN: assertion
      expect(parseFloat(secondRecord.total)).toBe(95.0)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-002: should perform text concatenation with GENERATED column',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'contacts',
            fields: [
              { id: 1, name: 'first_name', type: 'single-line-text', required: true },
              { id: 2, name: 'last_name', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'full_name',
                type: 'formula',
                formula: "first_name || ' ' || last_name",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      await executeQuery(
        "INSERT INTO contacts (first_name, last_name) VALUES ('John', 'Doe'), ('Jane', 'Smith')"
      )

      // WHEN: executing query
      const firstContact = await executeQuery(
        'SELECT first_name, last_name, full_name FROM contacts WHERE id = 1'
      )
      // THEN: assertion
      expect(firstContact.first_name).toBe('John')
      // THEN: assertion
      expect(firstContact.last_name).toBe('Doe')
      // THEN: assertion
      expect(firstContact.full_name).toBe('John Doe')

      // WHEN: executing query
      const secondContact = await executeQuery(
        'SELECT first_name, last_name, full_name FROM contacts WHERE id = 2'
      )
      // THEN: assertion
      expect(secondContact.first_name).toBe('Jane')
      // THEN: assertion
      expect(secondContact.last_name).toBe('Smith')
      // THEN: assertion
      expect(secondContact.full_name).toBe('Jane Smith')

      // WHEN: executing query
      const afterUpdate = await executeQuery(
        "UPDATE contacts SET first_name = 'Janet' WHERE id = 2 RETURNING full_name"
      )
      // THEN: assertion
      expect(afterUpdate.full_name).toBe('Janet Smith')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-003: should support conditional expressions with CASE WHEN',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'products',
            fields: [
              { id: 1, name: 'price', type: 'decimal', required: true },
              { id: 2, name: 'on_sale', type: 'checkbox', required: true },
              {
                id: 3,
                name: 'discount_price',
                type: 'formula',
                formula: 'CASE WHEN on_sale THEN price * 0.80 ELSE price END',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      await executeQuery(
        'INSERT INTO products (price, on_sale) VALUES (100.00, true), (50.00, false)'
      )

      // WHEN: executing query
      const onSale = await executeQuery(
        'SELECT price, on_sale, discount_price FROM products WHERE id = 1'
      )
      // THEN: assertion
      expect(parseFloat(onSale.price)).toBe(100)
      // THEN: assertion
      expect(onSale.on_sale).toBe(true)
      // THEN: assertion
      expect(parseFloat(onSale.discount_price)).toBe(80)

      // WHEN: executing query
      const notOnSale = await executeQuery(
        'SELECT price, on_sale, discount_price FROM products WHERE id = 2'
      )
      // THEN: assertion
      expect(parseFloat(notOnSale.price)).toBe(50)
      // THEN: assertion
      expect(notOnSale.on_sale).toBe(false)
      // THEN: assertion
      expect(parseFloat(notOnSale.discount_price)).toBe(50)

      // WHEN: executing query
      const saleToggled = await executeQuery(
        'UPDATE products SET on_sale = true WHERE id = 2 RETURNING discount_price'
      )
      // THEN: assertion
      expect(parseFloat(saleToggled.discount_price)).toBe(40)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-004: should apply mathematical functions like ROUND',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'measurements',
            fields: [
              { id: 1, name: 'raw_value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'rounded_value',
                type: 'formula',
                formula: 'ROUND(raw_value, 2)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      await executeQuery(
        'INSERT INTO measurements (raw_value) VALUES (19.9567), (49.1234), (-15.6789)'
      )

      // WHEN: executing query
      const firstMeasurement = await executeQuery(
        'SELECT raw_value, rounded_value FROM measurements WHERE id = 1'
      )
      // THEN: assertion
      expect(parseFloat(firstMeasurement.raw_value)).toBe(19.9567)
      // THEN: assertion
      expect(parseFloat(firstMeasurement.rounded_value)).toBe(19.96)

      // WHEN: executing query
      const secondMeasurement = await executeQuery(
        'SELECT raw_value, rounded_value FROM measurements WHERE id = 2'
      )
      // THEN: assertion
      expect(parseFloat(secondMeasurement.raw_value)).toBe(49.1234)
      // THEN: assertion
      expect(parseFloat(secondMeasurement.rounded_value)).toBe(49.12)

      // WHEN: executing query
      const negativeMeasurement = await executeQuery(
        'SELECT raw_value, rounded_value FROM measurements WHERE id = 3'
      )
      // THEN: assertion
      expect(parseFloat(negativeMeasurement.raw_value)).toBe(-15.6789)
      // THEN: assertion
      expect(parseFloat(negativeMeasurement.rounded_value)).toBe(-15.68)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-005: should evaluate boolean date logic for overdue detection',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'invoices',
            fields: [
              { id: 1, name: 'due_date', type: 'date', required: true },
              {
                id: 2,
                name: 'paid',
                type: 'checkbox',
                required: true,
                default: false,
              },
              {
                id: 3,
                name: 'is_overdue',
                type: 'formula',
                formula: 'NOT paid AND due_date < CURRENT_DATE',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: executing query
      // Note: Use far-past and far-future dates to prevent test data rot
      await executeQuery(
        "INSERT INTO invoices (due_date, paid) VALUES ('2020-01-15', false), ('2099-12-31', false), ('2020-06-01', true)"
      )

      // WHEN: executing query
      const pastDueUnpaid = await executeQuery(
        'SELECT due_date, paid, is_overdue FROM invoices WHERE id = 1'
      )
      // THEN: assertion
      expect(pastDueUnpaid.due_date.toLocaleDateString('en-CA')).toBe('2020-01-15')
      // THEN: assertion
      expect(pastDueUnpaid.paid).toBe(false)
      // THEN: assertion
      expect(pastDueUnpaid.is_overdue).toBe(true)

      // WHEN: executing query
      const futureDueUnpaid = await executeQuery(
        'SELECT due_date, paid, is_overdue FROM invoices WHERE id = 2'
      )
      // THEN: assertion
      expect(futureDueUnpaid.due_date.toLocaleDateString('en-CA')).toBe('2099-12-31')
      // THEN: assertion
      expect(futureDueUnpaid.paid).toBe(false)
      // THEN: assertion
      expect(futureDueUnpaid.is_overdue).toBe(false)

      // WHEN: executing query
      const pastDuePaid = await executeQuery(
        'SELECT due_date, paid, is_overdue FROM invoices WHERE id = 3'
      )
      // THEN: assertion
      expect(pastDuePaid.due_date.toLocaleDateString('en-CA')).toBe('2020-06-01')
      // THEN: assertion
      expect(pastDuePaid.paid).toBe(true)
      // THEN: assertion
      expect(pastDuePaid.is_overdue).toBe(false)
    }
  )

  // ============================================================================
  // Base-table formulas compute on both engines
  //
  // SQLite is the zero-config default, so a formula over base columns is a
  // GENERATED column there too: `translateFormulaToSqlite`
  // (src/infrastructure/database/formula/formula-sqlite-translation.ts) maps the
  // functions that differ and rejects unsupported ones at DDL time.
  //
  // STORED vs VIRTUAL — what SQLite accepts:
  // CREATE TABLE ... GENERATED ALWAYS AS (a*b) STORED -> works
  // CREATE TABLE ... GENERATED ALWAYS AS (a*b) VIRTUAL -> works
  // ALTER TABLE ADD COLUMN ... VIRTUAL -> works
  // ALTER TABLE ADD COLUMN ... STORED -> FAILS
  // VIRTUAL is therefore the only spelling valid on BOTH the create and the schema-evolution path,
  // which is what APP-TABLES-FIELD-TYPES-FORMULA-129 pins. Postgres keeps STORED, which its
  // GENERATED columns require.
  //
  // Formulas that reference `rollup`/`lookup`/`count` fields live only in the
  // table's VIEW, and are held by
  // `specs/tables/field-types/advanced/formula-rollup.spec.ts`.
  // Accordingly, every formula below is pure base-column arithmetic and
  // references no computed field.
  //
  // Dialect-parameterized at @spec level — which the wrapper reserves for
  // @regression — for the same reason formula-rollup.spec.ts is: each engine
  // generates the column its own way, and every other spec in this directory is
  // Postgres-only.
  // ============================================================================
  eachDialect('Base-table formula computation', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-128: should compute a base-table arithmetic formula on both dialects',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A products table whose stock value is a formula over two of its
        // own plain columns — no rollup, lookup or count is referenced.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'unit_price', type: 'decimal', required: true },
                  { id: 3, name: 'stock_on_hand', type: 'integer', required: true },
                  {
                    id: 4,
                    name: 'stock_value',
                    type: 'formula',
                    formula: 'unit_price * stock_on_hand',
                    resultType: 'decimal',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // WHEN: A product is stocked at 4.70 per unit with 65 units on hand.
        const created = await request.post('/api/tables/1/records', {
          data: { name: 'Zinc anode 50g', unit_price: 4.7, stock_on_hand: 65 },
        })
        expect(created.status()).toBe(201)

        // THEN: The formula computes. `Number()` coercion is required because
        // Postgres serialises NUMERIC as a string and SQLite as a number.
        const record = await created.json()
        expect(Number(record.fields.stock_value)).toBeCloseTo(305.5, 2)

        // AND: it is still computed when read back, not merely echoed from the
        // write — a plain unpopulated column would answer null here.
        const fetched = await request.get(`/api/tables/1/records/${record.id}`)
        expect(fetched.status()).toBe(200)
        expect(Number((await fetched.json()).fields.stock_value)).toBeCloseTo(305.5, 2)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-129: should compute a formula field added to an existing table',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A products table with no formula yet, holding one stocked product
        const baseFields = [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'unit_price', type: 'decimal' as const, required: true },
          { id: 3, name: 'stock_on_hand', type: 'integer' as const, required: true },
        ]

        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [{ id: 1, name: 'products', fields: baseFields }],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        const created = await request.post('/api/tables/1/records', {
          data: { name: 'Zinc anode 50g', unit_price: 4.7, stock_on_hand: 65 },
        })
        expect(created.status()).toBe(201)
        const productId = (await created.json()).id

        // WHEN: The config gains a formula field and the app is restarted, which
        // takes the ALTER TABLE ADD COLUMN path rather than CREATE TABLE
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  ...baseFields,
                  {
                    id: 4,
                    name: 'stock_value',
                    type: 'formula',
                    formula: 'unit_price * stock_on_hand',
                    resultType: 'decimal',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // THEN: The pre-existing row computes through the newly added column.
        // This pins the generated-column SPELLING, not just the feature: SQLite
        // accepts `ALTER TABLE ADD COLUMN ... VIRTUAL` but rejects the same
        // statement with STORED ("cannot add a STORED column"), so an
        // implementation that reached for STORED would pass FORMULA-128 on a
        // fresh table and break every schema evolution afterwards.
        const fetched = await request.get(`/api/tables/1/records/${productId}`)
        expect(fetched.status()).toBe(200)
        expect(Number((await fetched.json()).fields.stock_value)).toBeCloseTo(305.5, 2)
      }
    )
  })

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying formula core features work together efficiently
  // Covers: arithmetic, text concat, CASE WHEN, ROUND, boolean date logic
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-CORE-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-CORE-REGRESSION: user can complete full formula core workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
        test.setTimeout(60_000)

        if (dialect === 'postgres') {
          await test.step('Setup: Start server with comprehensive formula configuration', async () => {
            await startServerWithSchema({
              name: 'test-app',
              tables: [
                {
                  id: 1,
                  name: 'line_items',
                  fields: [
                    { id: 1, name: 'quantity', type: 'integer', required: true },
                    { id: 2, name: 'unit_price', type: 'decimal', required: true },
                    {
                      id: 3,
                      name: 'total',
                      type: 'formula',
                      formula: 'quantity * unit_price',
                      resultType: 'decimal',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  id: 2,
                  name: 'contacts',
                  fields: [
                    { id: 1, name: 'first_name', type: 'single-line-text', required: true },
                    { id: 2, name: 'last_name', type: 'single-line-text', required: true },
                    {
                      id: 3,
                      name: 'full_name',
                      type: 'formula',
                      formula: "first_name || ' ' || last_name",
                      resultType: 'text',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  id: 3,
                  name: 'products',
                  fields: [
                    { id: 1, name: 'price', type: 'decimal', required: true },
                    { id: 2, name: 'on_sale', type: 'checkbox', required: true },
                    {
                      id: 3,
                      name: 'discount_price',
                      type: 'formula',
                      formula: 'CASE WHEN on_sale THEN price * 0.80 ELSE price END',
                      resultType: 'decimal',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  id: 4,
                  name: 'measurements',
                  fields: [
                    { id: 1, name: 'raw_value', type: 'decimal', required: true },
                    {
                      id: 2,
                      name: 'rounded_value',
                      type: 'formula',
                      formula: 'ROUND(raw_value, 2)',
                      resultType: 'decimal',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  id: 5,
                  name: 'invoices',
                  fields: [
                    { id: 1, name: 'due_date', type: 'date', required: true },
                    { id: 2, name: 'paid', type: 'checkbox', required: true, default: false },
                    {
                      id: 3,
                      name: 'is_overdue',
                      type: 'formula',
                      formula: 'NOT paid AND due_date < CURRENT_DATE',
                      resultType: 'boolean',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-001: Create GENERATED column for arithmetic', async () => {
            await executeQuery(
              'INSERT INTO line_items (quantity, unit_price) VALUES (5, 19.99), (10, 9.50)'
            )
            const first = await executeQuery(
              'SELECT quantity, unit_price, total FROM line_items WHERE id = 1'
            )
            expect(first.quantity).toBe(5)
            expect(parseFloat(first.total)).toBe(99.95)
            const second = await executeQuery('SELECT total FROM line_items WHERE id = 2')
            expect(parseFloat(second.total)).toBe(95.0)
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-002: Text concatenation with GENERATED column', async () => {
            await executeQuery(
              "INSERT INTO contacts (first_name, last_name) VALUES ('John', 'Doe')"
            )
            const contact = await executeQuery('SELECT full_name FROM contacts WHERE id = 1')
            expect(contact.full_name).toBe('John Doe')

            const updated = await executeQuery(
              "UPDATE contacts SET first_name = 'Janet' WHERE id = 1 RETURNING full_name"
            )
            expect(updated.full_name).toBe('Janet Doe')
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-003: Conditional expressions with CASE WHEN', async () => {
            await executeQuery(
              'INSERT INTO products (price, on_sale) VALUES (100.00, true), (50.00, false)'
            )
            const onSale = await executeQuery('SELECT discount_price FROM products WHERE id = 1')
            expect(parseFloat(onSale.discount_price)).toBe(80)

            const notOnSale = await executeQuery('SELECT discount_price FROM products WHERE id = 2')
            expect(parseFloat(notOnSale.discount_price)).toBe(50)
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-004: Mathematical functions like ROUND', async () => {
            await executeQuery('INSERT INTO measurements (raw_value) VALUES (19.9567), (-15.6789)')
            const first = await executeQuery('SELECT rounded_value FROM measurements WHERE id = 1')
            expect(parseFloat(first.rounded_value)).toBe(19.96)

            const negative = await executeQuery(
              'SELECT rounded_value FROM measurements WHERE id = 2'
            )
            expect(parseFloat(negative.rounded_value)).toBe(-15.68)
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-005: Boolean date logic for overdue detection', async () => {
            await executeQuery(
              "INSERT INTO invoices (due_date, paid) VALUES ('2020-01-15', false), ('2099-12-31', false), ('2020-06-01', true)"
            )
            const pastDue = await executeQuery('SELECT is_overdue FROM invoices WHERE id = 1')
            expect(pastDue.is_overdue).toBe(true)

            const future = await executeQuery('SELECT is_overdue FROM invoices WHERE id = 2')
            expect(future.is_overdue).toBe(false)

            const paid = await executeQuery('SELECT is_overdue FROM invoices WHERE id = 3')
            expect(paid.is_overdue).toBe(false)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-FORMULA-SQLITE-COMPUTE-REGRESSION ──
        {
          const { baseFields, formulaField, seededId } =
            await test.step('APP-TABLES-FIELD-TYPES-FORMULA-SQLITE-COMPUTE-REGRESSION: developer reads computed formula values on both dialects', async () => {
              // ONE table across two boots, and the table that CHANGES is the one that
              // gains the formula. Two other shapes are blocked:
              //
              //  - a second, formula-less table alongside `products`: adding a field to
              //    ANY table takes the full-migration path, and on SQLite that re-issues
              //    ADD COLUMN for the UNCHANGED sibling's generated column, failing the
              //    boot with `duplicate column name: stock_value`.
              //  - reusing table id 1 for a differently-NAMED table: identity is by id,
              //    so Postgres reads it as a rename and refuses to drop `stock_value`.
              //
              // GIVEN: A products table with NO formula yet, holding one stocked product
              const baseFields = [
                { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'unit_price', type: 'decimal' as const, required: true },
                { id: 3, name: 'stock_on_hand', type: 'integer' as const, required: true },
              ]
              const formulaField = {
                id: 4,
                name: 'stock_value',
                type: 'formula' as const,
                formula: 'unit_price * stock_on_hand',
                resultType: 'decimal' as const,
              }

              await startServerWithSchema(
                {
                  name: 'test-app',
                  auth: { strategies: [{ type: 'emailAndPassword' }] },
                  tables: [{ id: 1, name: 'products', fields: baseFields }],
                },
                { freshDatabase: true, databaseEngine: dialect }
              )
              await createAuthenticatedUser()

              const seeded = await request.post('/api/tables/1/records', {
                data: { name: 'Zinc anode 50g', unit_price: 4.7, stock_on_hand: 65 },
              })
              expect(seeded.status()).toBe(201)
              const seededId = (await seeded.json()).id
              return { baseFields, formulaField, seededId }
            })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-129: a formula added to an EXISTING table computes for pre-existing rows', async () => {
            // Re-boot with the formula appended -- the ALTER TABLE ADD COLUMN path
            // rather than CREATE TABLE.
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [{ id: 1, name: 'products', fields: [...baseFields, formulaField] }],
              },
              { databaseEngine: dialect }
            )
            await createAuthenticatedUser()

            // This pins the generated-column SPELLING, not just the feature: SQLite
            // accepts `ALTER TABLE ADD COLUMN ... VIRTUAL` but rejects the same
            // statement with STORED, so an implementation reaching for STORED would
            // pass FORMULA-128 on a fresh table and break every evolution after.
            const fetched = await request.get(`/api/tables/1/records/${seededId}`)
            expect(fetched.status()).toBe(200)
            expect(Number((await fetched.json()).fields.stock_value)).toBeCloseTo(305.5, 2)
          })

          await test.step('APP-TABLES-FIELD-TYPES-FORMULA-128: a base-table formula computes and reads back', async () => {
            const created = await request.post('/api/tables/1/records', {
              data: { name: 'Magnesium anode 40g', unit_price: 4.7, stock_on_hand: 65 },
            })
            expect(created.status()).toBe(201)

            const record = await created.json()
            expect(Number(record.fields.stock_value)).toBeCloseTo(305.5, 2)

            const fetched = await request.get(`/api/tables/1/records/${record.id}`)
            expect(Number((await fetched.json()).fields.stock_value)).toBeCloseTo(305.5, 2)
          })
        }
      }
    )
  })
})
