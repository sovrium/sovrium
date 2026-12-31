/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for user-declared field `default` being an OVERRIDABLE fallback
 *
 * User Story: US-RECORDS-API-CRUD-OPERATIONS-DEFAULT-OVERRIDABLE
 *
 * DESIGN INTENT (from the field schema itself):
 *   The `default` prop is documented as "Default value for this field when
 *   creating new records" (`src/domain/models/app/tables/fields/field-types/
 *   text/single-line-text-field.ts`). The single-line-text schema's own example
 *   pairs `required: true` WITH `default: 'Untitled'`. A `default` is therefore
 *   a FALLBACK applied when the field is OMITTED — the field must remain
 *   OVERRIDABLE on create. At the DB layer the `default` becomes a column
 *   `DEFAULT` clause (`src/infrastructure/database/sql/sql-column-generators.ts`),
 *   so omitting the field stores the default and supplying a value overrides it.
 *
 * The create-record validation pipeline (`src/application/use-cases/tables/record-rules.ts`)
 * therefore never reads "has a user-declared default" as "system-managed/readonly": a value may be
 * supplied for a defaulted field, and a `required: true` + `default` field is satisfied by its
 * default when omitted.
 *
 * READONLY-NESS IS TYPE-DRIVEN, NOT DEFAULT-DRIVEN:
 *   System/computed fields (`created-at`, `updated-at`, `autonumber`, `formula`,
 *   `rollup`, `count`, …) are readonly by their field TYPE — formula columns are
 *   emitted as `GENERATED ALWAYS AS` (DB-readonly) and are not declared with a
 *   user `default`. Those stay readonly while user-declared `default` fields are overridable.
 */

test.describe('US-RECORDS-API-CRUD-OPERATIONS-DEFAULT-OVERRIDABLE: field default is an overridable fallback, not a write-lock', () => {
  test(
    'API-TABLES-RECORDS-CREATE-016: omitting a field with a default stores the default value',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A table with an optional field carrying a literal default.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text', default: 'draft' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: The defaulted field is OMITTED on create.
      const response = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Hello World' } },
      })

      // THEN: The record is created and the default is applied.
      expect(response.status()).toBe(201)
      const result = await executeQuery(`SELECT status FROM articles WHERE title = 'Hello World'`)
      expect(result.rows[0].status).toBe('draft')
    }
  )

  test(
    'API-TABLES-RECORDS-CREATE-017: supplying an explicit value for a defaulted field overrides the default (not readonly)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The same table whose `status` field has `default: 'draft'`.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text', default: 'draft' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: An explicit value for the defaulted field is SUPPLIED on create.
      const response = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Published Post', status: 'published' } },
      })

      // THEN: The create SUCCEEDS (a user default is overridable, not a write
      // lock). This is the load-bearing assertion.
      expect(response.status()).toBe(201)
      const created = await response.json()
      expect(created.fields.status).toBe('published')

      // AND: The supplied value (not the default) is persisted.
      const result = await executeQuery(
        `SELECT status FROM articles WHERE title = 'Published Post'`
      )
      expect(result.rows[0].status).toBe('published')
    }
  )

  test(
    'API-TABLES-RECORDS-CREATE-018: a required field with a default is satisfiable — accepts the default when omitted and an explicit value when supplied',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A table whose field is BOTH required AND has a default — exactly
      // the shape the single-line-text schema documents as a valid example.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'owner', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'title',
                type: 'single-line-text',
                required: true,
                default: 'Untitled',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: The required-with-default field is OMITTED on create.
      const omittedResp = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { owner: 'alice' } },
      })

      // THEN: The create SUCCEEDS — the default satisfies the required constraint.
      expect(omittedResp.status()).toBe(201)
      const omitted = await omittedResp.json()
      expect(omitted.fields.title).toBe('Untitled')

      // WHEN: An explicit value is SUPPLIED for the required-with-default field.
      const suppliedResp = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { owner: 'bob', title: 'Quarterly Report' } },
      })

      // THEN: The create SUCCEEDS and the supplied value overrides the default.
      expect(suppliedResp.status()).toBe(201)
      const supplied = await suppliedResp.json()
      expect(supplied.fields.title).toBe('Quarterly Report')

      const result = await executeQuery(`SELECT title FROM documents WHERE owner = 'bob'`)
      expect(result.rows[0].title).toBe('Quarterly Report')
    }
  )

  test(
    'API-TABLES-RECORDS-CREATE-019: system/computed field TYPES stay readonly — writing a formula field is rejected even though defaults are now overridable',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A table with a computed `formula` field. Computed fields are
      // readonly by TYPE (emitted as GENERATED ALWAYS AS), independent of the
      // `default` mechanism: an overridable default makes no system-managed field writable.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'quantity', type: 'number', required: true },
              { id: 2, name: 'unit_price', type: 'number', required: true },
              {
                id: 3,
                name: 'line_total',
                type: 'formula',
                formula: 'quantity * unit_price',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: A create request attempts to write the computed field directly.
      const response = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { quantity: 3, unit_price: 10, line_total: 999 } },
      })

      // THEN: The write to the computed field is REJECTED — never accepted as a
      // 2xx.
      expect(response.status()).not.toBe(201)
      expect(response.status()).toBeGreaterThanOrEqual(400)

      // AND: No row was created at all (the rejected write must not persist the
      // user-supplied computed value). Counting on `quantity` avoids comparing
      // the TEXT-typed formula column against an integer.
      const result = await executeQuery(`SELECT quantity FROM invoices WHERE quantity = 3`)
      expect(result.rows).toHaveLength(0)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test combining all @spec scenarios as test.step() sections.
  // Each step reboots a focused schema because the specs exercise distinct
  // table shapes (defaulted optional field, required+default field, computed
  // field) that cannot be merged into one coherent table.
  // ============================================================================
  test(
    'API-TABLES-RECORDS-CREATE-DEFAULT-OVERRIDABLE-REGRESSION: user can create records with defaults applied, overridden, and computed fields kept readonly',
    { tag: ['@regression', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      await test.step('API-TABLES-RECORDS-CREATE-016: omitting a defaulted field stores the default', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text', default: 'draft' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const resp = await request.post('/api/tables/1/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Hello World' } },
        })
        expect(resp.status()).toBe(201)
        const result = await executeQuery(`SELECT status FROM articles WHERE title = 'Hello World'`)
        expect(result.rows[0].status).toBe('draft')
      })

      await test.step('API-TABLES-RECORDS-CREATE-017: supplying a value overrides the default (not readonly)', async () => {
        const resp = await request.post('/api/tables/1/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Published Post', status: 'published' } },
        })
        expect(resp.status()).toBe(201)
        const created = await resp.json()
        expect(created.fields.status).toBe('published')
      })

      await test.step('API-TABLES-RECORDS-CREATE-018: a required+default field is satisfiable both ways', async () => {
        // Distinct table id (2) so this reboot CREATEs a fresh table rather than
        // ALTERing the prior step's `articles` (id=1), which already holds rows
        // from steps 016/017 — adding a NOT NULL `owner` column over existing
        // data would otherwise fail. The reconciler keys on table id, so a new
        // id sidesteps the reused-DB-with-data ALTER path entirely.
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'documents',
              fields: [
                { id: 1, name: 'owner', type: 'single-line-text', required: true },
                {
                  id: 2,
                  name: 'title',
                  type: 'single-line-text',
                  required: true,
                  default: 'Untitled',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const omitted = await request.post('/api/tables/2/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { owner: 'alice' } },
        })
        expect(omitted.status()).toBe(201)
        expect((await omitted.json()).fields.title).toBe('Untitled')

        const supplied = await request.post('/api/tables/2/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { owner: 'bob', title: 'Quarterly Report' } },
        })
        expect(supplied.status()).toBe(201)
        expect((await supplied.json()).fields.title).toBe('Quarterly Report')
      })

      await test.step('API-TABLES-RECORDS-CREATE-019: computed field TYPES stay readonly', async () => {
        // Distinct table id (3) for the same reason as step 018 — fresh CREATE,
        // no ALTER over the prior steps' tables.
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'invoices',
              fields: [
                { id: 1, name: 'quantity', type: 'number', required: true },
                { id: 2, name: 'unit_price', type: 'number', required: true },
                { id: 3, name: 'line_total', type: 'formula', formula: 'quantity * unit_price' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        const resp = await request.post('/api/tables/3/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { quantity: 3, unit_price: 10, line_total: 999 } },
        })
        expect(resp.status()).not.toBe(201)
        expect(resp.status()).toBeGreaterThanOrEqual(400)
        const result = await executeQuery(`SELECT quantity FROM invoices WHERE quantity = 3`)
        expect(result.rows).toHaveLength(0)
      })
    }
  )
})
