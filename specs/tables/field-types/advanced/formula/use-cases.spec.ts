/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-USE-CASES: Formula Integration Tests', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-115: should handle complex nested expression',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with complex nested expression
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 116,
            name: 'complex',
            fields: [
              { id: 1, name: 'price', type: 'decimal', required: true },
              { id: 2, name: 'quantity', type: 'integer', required: true },
              { id: 3, name: 'discount', type: 'decimal', required: true },
              {
                id: 4,
                name: 'final_price',
                type: 'formula',
                formula: 'ROUND(price * quantity * (1 - discount / 100), 2)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting values
      await executeQuery('INSERT INTO complex (price, quantity, discount) VALUES (99.99, 3, 10)')
      // THEN: complex nested formula calculates correctly
      expect(
        parseFloat((await executeQuery('SELECT final_price FROM complex WHERE id = 1')).final_price)
      ).toBeCloseTo(269.97, 1)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-116: should calculate invoice total',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with invoice total formula
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 117,
            name: 'invoices',
            fields: [
              { id: 1, name: 'subtotal', type: 'decimal', required: true },
              { id: 2, name: 'tax_rate', type: 'decimal', required: true },
              { id: 3, name: 'shipping', type: 'decimal', required: true },
              {
                id: 4,
                name: 'total',
                type: 'formula',
                formula: 'ROUND(subtotal * (1 + tax_rate) + shipping, 2)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting invoice data
      await executeQuery(
        'INSERT INTO invoices (subtotal, tax_rate, shipping) VALUES (100, 0.08, 5)'
      )
      // THEN: invoice total is calculated correctly
      expect(
        parseFloat((await executeQuery('SELECT total FROM invoices WHERE id = 1')).total)
      ).toBe(113)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-117: should calculate discount pricing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with discount pricing formula
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 118,
            name: 'products',
            fields: [
              { id: 1, name: 'original_price', type: 'decimal', required: true },
              { id: 2, name: 'discount_percent', type: 'decimal', required: true },
              {
                id: 3,
                name: 'sale_price',
                type: 'formula',
                formula: 'ROUND(original_price * (1 - discount_percent / 100), 2)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting product with discount
      await executeQuery(
        'INSERT INTO products (original_price, discount_percent) VALUES (79.99, 25)'
      )
      // THEN: sale price is calculated correctly
      expect(
        parseFloat((await executeQuery('SELECT sale_price FROM products WHERE id = 1')).sale_price)
      ).toBe(59.99)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-118: should calculate age from birthdate',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with age calculation formula
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 119,
            name: 'people',
            fields: [
              { id: 1, name: 'birth_date', type: 'date', required: true },
              {
                id: 2,
                name: 'age_years',
                type: 'formula',
                formula: 'EXTRACT(YEAR FROM AGE(CURRENT_DATE, birth_date))::INTEGER',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting birth date
      await executeQuery("INSERT INTO people (birth_date) VALUES ('2000-01-01')")
      // THEN: age is calculated from birthdate
      const result = await executeQuery('SELECT age_years FROM people WHERE id = 1')
      expect(result.age_years).toBeGreaterThanOrEqual(24)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-119: should derive status from conditions',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with status derived from order conditions
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 120,
            name: 'orders',
            fields: [
              { id: 1, name: 'shipped', type: 'checkbox', required: true },
              { id: 2, name: 'delivered', type: 'checkbox', required: true },
              {
                id: 3,
                name: 'status',
                type: 'formula',
                formula:
                  "CASE WHEN delivered THEN 'Delivered' WHEN shipped THEN 'In Transit' ELSE 'Processing' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting orders with different states
      await executeQuery(
        'INSERT INTO orders (shipped, delivered) VALUES (false, false), (true, false), (true, true)'
      )
      // THEN: status is correctly derived from conditions
      expect((await executeQuery('SELECT status FROM orders WHERE id = 1')).status).toBe(
        'Processing'
      )
      expect((await executeQuery('SELECT status FROM orders WHERE id = 2')).status).toBe(
        'In Transit'
      )
      expect((await executeQuery('SELECT status FROM orders WHERE id = 3')).status).toBe(
        'Delivered'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-120: should format full name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with full name formatting formula
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 121,
            name: 'contacts',
            fields: [
              { id: 1, name: 'first_name', type: 'single-line-text', required: true },
              { id: 2, name: 'last_name', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'display_name',
                type: 'formula',
                formula: "INITCAP(first_name) || ' ' || UPPER(last_name)",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting contact name
      await executeQuery("INSERT INTO contacts (first_name, last_name) VALUES ('john', 'doe')")
      // THEN: display name is formatted correctly
      expect(
        (await executeQuery('SELECT display_name FROM contacts WHERE id = 1')).display_name
      ).toBe('John DOE')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-121: should generate URL slug',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with URL slug generation formula
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 122,
            name: 'articles',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'slug',
                type: 'formula',
                formula: "LOWER(REGEXP_REPLACE(title, '[^a-zA-Z0-9]+', '-', 'g'))",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting article title
      await executeQuery("INSERT INTO articles (title) VALUES ('Hello World Article!')")
      // THEN: URL slug is generated correctly
      expect((await executeQuery('SELECT slug FROM articles WHERE id = 1')).slug).toBe(
        'hello-world-article-'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-122: should track deadline status',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with deadline status tracking formula
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 123,
            name: 'tasks',
            fields: [
              { id: 1, name: 'due_date', type: 'date', required: true },
              { id: 2, name: 'completed', type: 'checkbox', required: true },
              {
                id: 3,
                name: 'deadline_status',
                type: 'formula',
                formula:
                  "CASE WHEN completed THEN 'Done' WHEN due_date < CURRENT_DATE THEN 'Overdue' WHEN due_date = CURRENT_DATE THEN 'Due Today' ELSE 'Upcoming' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting task with past due date
      await executeQuery("INSERT INTO tasks (due_date, completed) VALUES ('2020-01-01', false)")
      // THEN: deadline status shows Overdue
      expect(
        (await executeQuery('SELECT deadline_status FROM tasks WHERE id = 1')).deadline_status
      ).toBe('Overdue')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 8 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-USECASES-REGRESSION: user can complete full formula-use-cases workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Setup: Start server with real-world formula use case tables
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 116,
            name: 'invoices',
            fields: [
              { id: 1, name: 'qty', type: 'integer', required: true },
              { id: 2, name: 'price', type: 'decimal', required: true },
              { id: 3, name: 'tax_rate', type: 'decimal', required: true },
              {
                id: 4,
                name: 'total',
                type: 'formula',
                formula: 'qty * price * (1 + tax_rate)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 117,
            name: 'discounts',
            fields: [
              { id: 1, name: 'price', type: 'decimal', required: true },
              { id: 2, name: 'discount_pct', type: 'decimal', required: true },
              {
                id: 3,
                name: 'final_price',
                type: 'formula',
                formula: 'price * (1 - discount_pct / 100)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 118,
            name: 'people',
            fields: [
              { id: 1, name: 'birth_date', type: 'date', required: true },
              {
                id: 2,
                name: 'age',
                type: 'formula',
                formula: 'EXTRACT(YEAR FROM AGE(CURRENT_DATE, birth_date))',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 119,
            name: 'statuses',
            fields: [
              { id: 1, name: 'score', type: 'integer', required: true },
              { id: 2, name: 'active', type: 'checkbox', required: true },
              {
                id: 3,
                name: 'derived_status',
                type: 'formula',
                formula:
                  "CASE WHEN NOT active THEN 'Inactive' WHEN score >= 90 THEN 'Excellent' WHEN score >= 70 THEN 'Good' ELSE 'Needs Improvement' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 120,
            name: 'names',
            fields: [
              { id: 1, name: 'first_name', type: 'single-line-text', required: true },
              { id: 2, name: 'last_name', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'full_name',
                type: 'formula',
                formula: "INITCAP(first_name) || ' ' || INITCAP(last_name)",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 121,
            name: 'slugs',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'slug',
                type: 'formula',
                formula: "LOWER(REPLACE(TRIM(title), ' ', '-'))",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 122,
            name: 'tasks',
            fields: [
              { id: 1, name: 'due_date', type: 'date', required: true },
              { id: 2, name: 'completed', type: 'checkbox', required: true },
              {
                id: 3,
                name: 'deadline_status',
                type: 'formula',
                formula:
                  "CASE WHEN completed THEN 'Done' WHEN due_date < CURRENT_DATE THEN 'Overdue' ELSE 'Upcoming' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-115: Handle complex nested expression', async () => {
        await executeQuery('INSERT INTO invoices (qty, price, tax_rate) VALUES (2, 100, 0.2)')
        const result = await executeQuery('SELECT total FROM invoices WHERE id = 1')
        expect(parseFloat(result.total)).toBeCloseTo(240)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-116: Calculate invoice total', async () => {
        await executeQuery('INSERT INTO invoices (qty, price, tax_rate) VALUES (5, 50, 0.1)')
        const result = await executeQuery('SELECT total FROM invoices WHERE id = 2')
        expect(parseFloat(result.total)).toBeCloseTo(275)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-117: Calculate discount pricing', async () => {
        await executeQuery('INSERT INTO discounts (price, discount_pct) VALUES (100, 20)')
        const result = await executeQuery('SELECT final_price FROM discounts WHERE id = 1')
        expect(parseFloat(result.final_price)).toBeCloseTo(80)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-118: Calculate age from birthdate', async () => {
        await executeQuery("INSERT INTO people (birth_date) VALUES ('1990-06-15')")
        const result = await executeQuery('SELECT age FROM people WHERE id = 1')
        expect(Number(result.age)).toBeGreaterThanOrEqual(30)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-119: Derive status from conditions', async () => {
        await executeQuery(
          'INSERT INTO statuses (score, active) VALUES (95, true), (50, true), (80, false)'
        )
        expect(
          (await executeQuery('SELECT derived_status FROM statuses WHERE id = 1')).derived_status
        ).toBe('Excellent')
        expect(
          (await executeQuery('SELECT derived_status FROM statuses WHERE id = 3')).derived_status
        ).toBe('Inactive')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-120: Format full name', async () => {
        await executeQuery("INSERT INTO names (first_name, last_name) VALUES ('john', 'doe')")
        expect((await executeQuery('SELECT full_name FROM names WHERE id = 1')).full_name).toBe(
          'John Doe'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-121: Generate URL slug', async () => {
        await executeQuery("INSERT INTO slugs (title) VALUES ('Hello World Example')")
        expect((await executeQuery('SELECT slug FROM slugs WHERE id = 1')).slug).toBe(
          'hello-world-example'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-122: Track deadline status', async () => {
        await executeQuery("INSERT INTO tasks (due_date, completed) VALUES ('2020-01-01', false)")
        expect(
          (await executeQuery('SELECT deadline_status FROM tasks WHERE id = 1')).deadline_status
        ).toBe('Overdue')
      })
    }
  )
})
