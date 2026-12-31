/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for Records API Custom-Named Authorship Fields
 *
 * User Story: US-RECORDS-API-AUTHORSHIP-CUSTOM-NAMED-FIELDS
 * Source: src/application/use-cases/tables/write-record-programs.ts (createRecordProgram / updateRecordProgram)
 *
 * A `created-by` / `updated-by`-typed field may carry ANY column name (e.g. `author`,
 * `last_editor`), not only the literal `created_by` / `updated_by`. These fields are
 * generated `TEXT NOT NULL` when auth is configured, so a write that leaves them
 * unpopulated violates the NOT-NULL constraint (HTTP 500).
 *
 * The records API resolves authorship BY FIELD TYPE, as the form-submission and automation
 * `record/*` paths do, through `buildCreateAuthorshipOverrides` / `buildUpdateAuthorshipOverrides`:
 * these tests assert the column is stamped with the authenticated user's id.
 */

test.describe('US-RECORDS-API-AUTHORSHIP-CUSTOM-NAMED-FIELDS: Records API Custom-Named Authorship Fields', () => {
  test(
    'API-TABLES-RECORDS-AUTHORSHIP-024: direct API create stamps a custom-named created-by field with the authenticated user id',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table whose created-by field is named `author` (custom name, not the literal created_by)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'author', type: 'created-by' },
            ],
          },
        ],
      })
      const { user } = await createAuthenticatedUser()

      // WHEN: A record is created via the API, omitting the authorship field
      const response = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Release notes' } },
      })

      // THEN: The create succeeds and the custom-named `author` column is stamped
      //       with the authenticated user's id
      expect(response.status()).toBe(201)
      const created = await response.json()
      const row = await executeQuery(`SELECT author FROM docs WHERE id = ${created.id}`)
      expect(row.rows[0].author).toBe(user.id)
    }
  )

  test(
    'API-TABLES-RECORDS-AUTHORSHIP-025: direct API create on a NOT-NULL custom-named created-by field returns 201 (no NOT-NULL 500)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table with a custom-named created-by field (generated TEXT NOT NULL under auth)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'reports',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text' },
              { id: 2, name: 'referent', type: 'created-by' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: A record is created without supplying the `referent` authorship field
      const response = await request.post('/api/tables/1/records', {
        data: { fields: { subject: 'Q2 audit' } },
      })

      // THEN: The NOT-NULL constraint is satisfied by the auto-stamped actor — 201, never 500
      expect(response.status()).toBe(201)
    }
  )

  test(
    'API-TABLES-RECORDS-AUTHORSHIP-026: direct API create stamps a custom-named updated-by field with the authenticated user id on creation',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table whose updated-by field is named `last_editor` (custom name)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'pages',
            fields: [
              { id: 1, name: 'slug', type: 'single-line-text' },
              { id: 2, name: 'last_editor', type: 'updated-by' },
            ],
          },
        ],
      })
      const { user } = await createAuthenticatedUser()

      // WHEN: A record is created (on create, updated-by fields are stamped with the creator)
      const response = await request.post('/api/tables/1/records', {
        data: { fields: { slug: 'getting-started' } },
      })

      // THEN: The custom-named `last_editor` column is stamped with the authenticated user's id
      expect(response.status()).toBe(201)
      const created = await response.json()
      const row = await executeQuery(`SELECT last_editor FROM pages WHERE id = ${created.id}`)
      expect(row.rows[0].last_editor).toBe(user.id)
    }
  )

  test(
    'API-TABLES-RECORDS-AUTHORSHIP-027: direct API create stamps BOTH the literal created_by and a custom-named created-by field',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table that declares the literal created_by AND a custom-named author, both created-by
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'headline', type: 'single-line-text' },
              { id: 2, name: 'created_by', type: 'created-by' },
              { id: 3, name: 'author', type: 'created-by' },
            ],
          },
        ],
      })
      const { user } = await createAuthenticatedUser()

      // WHEN: A record is created
      const response = await request.post('/api/tables/1/records', {
        data: { fields: { headline: 'Launch day' } },
      })

      // THEN: Both the literal created_by and the custom-named author hold the authenticated user's id
      expect(response.status()).toBe(201)
      const created = await response.json()
      const row = await executeQuery(
        `SELECT created_by, author FROM articles WHERE id = ${created.id}`
      )
      expect(row.rows[0].created_by).toBe(user.id)
      expect(row.rows[0].author).toBe(user.id)
    }
  )

  test(
    'API-TABLES-RECORDS-AUTHORSHIP-028: direct API update re-stamps a custom-named updated-by field with the updating user id',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a custom-named updated-by field, and a record created by Alice
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'wiki',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'last_editor', type: 'updated-by' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice-cn@example.com',
        password: 'AlicePass123!',
        name: 'Alice',
      })
      const createResponse = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Onboarding' } },
      })
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()

      // WHEN: Bob updates the record
      const { user: bob } = await createAuthenticatedUser({
        email: 'bob-cn@example.com',
        password: 'BobPass123!',
        name: 'Bob',
      })
      const updateResponse = await request.patch(`/api/tables/1/records/${created.id}`, {
        data: { fields: { title: 'Onboarding (revised)' } },
      })
      expect(updateResponse.status()).toBe(200)

      // THEN: The custom-named last_editor reflects Bob (the updater)
      const row = await executeQuery(`SELECT last_editor FROM wiki WHERE id = ${created.id}`)
      expect(row.rows[0].last_editor).toBe(bob.id)
    }
  )

  test(
    'API-TABLES-RECORDS-AUTHORSHIP-029: direct API update leaves a custom-named created-by field unchanged after update by a different user',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A record created by Alice in a table with a custom-named created-by (`author`)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'body', type: 'long-text' },
              { id: 2, name: 'author', type: 'created-by' },
              { id: 3, name: 'last_editor', type: 'updated-by' },
            ],
          },
        ],
      })
      const { user: alice } = await createAuthenticatedUser({
        email: 'alice-imm@example.com',
        password: 'AlicePass123!',
        name: 'Alice',
      })
      const createResponse = await request.post('/api/tables/1/records', {
        data: { fields: { body: 'Original note' } },
      })
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()

      // WHEN: Bob updates the record
      const { user: bob } = await createAuthenticatedUser({
        email: 'bob-imm@example.com',
        password: 'BobPass123!',
        name: 'Bob',
      })
      const updateResponse = await request.patch(`/api/tables/1/records/${created.id}`, {
        data: { fields: { body: 'Edited note' } },
      })
      expect(updateResponse.status()).toBe(200)

      // THEN: The custom-named author stays Alice; last_editor becomes Bob
      const row = await executeQuery(
        `SELECT author, last_editor FROM notes WHERE id = ${created.id}`
      )
      expect(row.rows[0].author).toBe(alice.id)
      expect(row.rows[0].last_editor).toBe(bob.id)
    }
  )

  test(
    'API-TABLES-RECORDS-AUTHORSHIP-030: a batch create stamps a custom-named created-by field on every record it creates',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a table whose created-by field is named `author`
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'author', type: 'created-by' },
            ],
          },
        ],
      })
      const { user } = await createAuthenticatedUser()

      // WHEN: two records are created in one batch, neither naming its author
      const response = await request.post('/api/tables/1/records/batch', {
        data: { records: [{ title: 'Release notes' }, { title: 'Roadmap' }] },
      })

      // THEN: both are created, each stamped with the authenticated user's id
      expect(response.status()).toBe(201)
      const rows = await executeQuery('SELECT title, author FROM docs ORDER BY id')
      expect(rows.rows).toEqual([
        { title: 'Release notes', author: user.id },
        { title: 'Roadmap', author: user.id },
      ])
    }
  )

  /**
   * API-TABLES-RECORDS-AUTHORSHIP-031 — a batch update re-stamps a custom-named
   * updated-by field as a single update does (-028).
   */
  test(
    'API-TABLES-RECORDS-AUTHORSHIP-031: a batch update re-stamps a custom-named updated-by field with the updating user id, on both engines',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a wiki whose updated-by field is named `last_editor`, and two
        // pages Alice wrote
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'wiki',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'last_editor', type: 'updated-by' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        const { user: alice } = await createAuthenticatedUser({
          email: `alice-batch-${dialect}@example.com`,
          password: 'AlicePass123!',
          name: 'Alice',
        })
        const created = await request.post('/api/tables/1/records/batch', {
          data: { records: [{ title: 'Onboarding' }, { title: 'Expense policy' }] },
        })
        expect(created.status(), dialect).toBe(201)
        const before = await executeQuery('SELECT id, last_editor FROM wiki ORDER BY id')
        // Control: the batch create stamped Alice as the editor of both pages
        expect(
          before.rows.map((row: { last_editor: string }) => row.last_editor),
          dialect
        ).toEqual([alice.id, alice.id])

        // WHEN: Bob renames both pages in one batch update
        const { user: bob } = await createAuthenticatedUser({
          email: `bob-batch-${dialect}@example.com`,
          password: 'BobPass123!',
          name: 'Bob',
        })
        const updated = await request.patch('/api/tables/1/records/batch', {
          data: {
            records: before.rows.map((row: { id: number }, index: number) => ({
              id: row.id,
              fields: { title: ['Onboarding (revised)', 'Expense policy (2026)'][index] },
            })),
          },
        })
        expect(updated.status(), dialect).toBe(200)

        // THEN: both pages carry the new titles, and Bob as their last editor
        const after = await executeQuery('SELECT title, last_editor FROM wiki ORDER BY id')
        expect(after.rows, dialect).toEqual([
          { title: 'Onboarding (revised)', last_editor: bob.id },
          { title: 'Expense policy (2026)', last_editor: bob.id },
        ])
      }
    }
  )

  // ── @regression: full custom-named authorship lifecycle ──────────────────
  test(
    'API-TABLES-RECORDS-AUTHORSHIP-CUSTOM-NAMED-REGRESSION: full custom-named authorship lifecycle across direct create and update',
    { tag: ['@regression', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      test.setTimeout(60_000)

      let aliceId = ''
      let bobId = ''
      let recordId: string | number = ''

      await test.step('GIVEN a table with custom-named created-by + updated-by fields and Alice authenticated', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'briefs',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'created_by', type: 'created-by' },
                { id: 3, name: 'author', type: 'created-by' },
                { id: 4, name: 'last_editor', type: 'updated-by' },
              ],
            },
          ],
        })
        const { user } = await createAuthenticatedUser({
          email: 'alice-reg@example.com',
          password: 'AlicePass123!',
          name: 'Alice',
        })
        aliceId = user.id
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-024: create stamps the custom-named created-by field (author)', async () => {
        const createResponse = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Brand brief' } },
        })
        // API-TABLES-RECORDS-AUTHORSHIP-025: create succeeds (no NOT-NULL 500)
        expect(createResponse.status()).toBe(201)
        const created = await createResponse.json()
        recordId = created.id
        const row = await executeQuery(`SELECT author FROM briefs WHERE id = ${recordId}`)
        expect(row.rows[0].author).toBe(aliceId)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-025: create on a NOT-NULL custom-named created-by field returns 201', async () => {
        // Asserted in the create step above (recordId is set); re-affirm the row exists.
        const row = await executeQuery(`SELECT id FROM briefs WHERE id = ${recordId}`)
        expect(row.rows).toHaveLength(1)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-026: create stamps the custom-named updated-by field (last_editor) with the creator', async () => {
        const row = await executeQuery(`SELECT last_editor FROM briefs WHERE id = ${recordId}`)
        expect(row.rows[0].last_editor).toBe(aliceId)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-027: create stamps BOTH the literal created_by and the custom-named author', async () => {
        const row = await executeQuery(
          `SELECT created_by, author FROM briefs WHERE id = ${recordId}`
        )
        expect(row.rows[0].created_by).toBe(aliceId)
        expect(row.rows[0].author).toBe(aliceId)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-028: update re-stamps the custom-named updated-by field (last_editor) with the updater', async () => {
        const { user } = await createAuthenticatedUser({
          email: 'bob-reg@example.com',
          password: 'BobPass123!',
          name: 'Bob',
        })
        bobId = user.id
        const updateResponse = await request.patch(`/api/tables/1/records/${recordId}`, {
          data: { fields: { title: 'Brand brief v2' } },
        })
        expect(updateResponse.status()).toBe(200)
        const row = await executeQuery(`SELECT last_editor FROM briefs WHERE id = ${recordId}`)
        expect(row.rows[0].last_editor).toBe(bobId)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-029: update leaves the custom-named created-by field (author) unchanged', async () => {
        const row = await executeQuery(
          `SELECT created_by, author FROM briefs WHERE id = ${recordId}`
        )
        expect(row.rows[0].created_by).toBe(aliceId)
        expect(row.rows[0].author).toBe(aliceId)
      })

      await test.step('API-TABLES-RECORDS-AUTHORSHIP-030: a batch create stamps the custom-named created-by field', async () => {
        const batchResponse = await request.post('/api/tables/1/records/batch', {
          data: { records: [{ title: 'Batch brief' }] },
        })
        expect(batchResponse.status()).toBe(201)
        const row = await executeQuery(`SELECT author FROM briefs WHERE title = 'Batch brief'`)
        expect(row.rows[0].author).toBe(bobId)
      })

      // ── Story 1: an editor renames two wiki pages in one batch and becomes their last editor

      {
        const { bob } =
          await test.step('API-TABLES-RECORDS-AUTHORSHIP-CUSTOM-NAMED-REGRESSION-2: an editor renames two wiki pages in one batch and becomes their last editor', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'wiki',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text' },
                      { id: 2, name: 'last_editor', type: 'updated-by' },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: 'postgres' }
            )
            await createAuthenticatedUser({ email: 'alice-batch-reg@example.com', name: 'Alice' })
            await request.post('/api/tables/1/records/batch', {
              data: { records: [{ title: 'Onboarding' }, { title: 'Expense policy' }] },
            })
            const { user: bob } = await createAuthenticatedUser({
              email: 'bob-batch-reg@example.com',
              name: 'Bob',
            })
            return { bob }
          })

        await test.step('API-TABLES-RECORDS-AUTHORSHIP-031: a batch update re-stamps the custom-named updated-by field', async () => {
          const updated = await request.patch('/api/tables/1/records/batch', {
            data: {
              records: [
                { id: 1, fields: { title: 'Onboarding (revised)' } },
                { id: 2, fields: { title: 'Expense policy (2026)' } },
              ],
            },
          })
          expect(updated.status()).toBe(200)
          const rows = await executeQuery('SELECT last_editor FROM wiki ORDER BY id')
          expect(rows.rows.map((row: { last_editor: string }) => row.last_editor)).toEqual([
            bob.id,
            bob.id,
          ])
        })
      }
    }
  )
})
