/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for Multi-Select Option Enforcement on the BULK Write Paths
 *
 * User Story: US-TABLES-FIELD-TYPES-SELECTION-MULTI-SELECT
 *
 * ── Why these tests are parameterized by dialect ─────────────────────────────
 *
 * The "every element of this array is a declared option" rule is enforced in
 * two different places depending on the engine, and only one of them is
 * reachable from a bulk endpoint:
 *
 *   - **Postgres** additionally carries a member CHECK on the column, so the
 *     DATABASE refuses the row no matter which route wrote it.
 *   - **SQLite** carries no such CHECK, and legitimately cannot: it prohibits
 *     subqueries inside CHECK, and there is no subquery-free idiom for "every
 *     element of a JSON array is in a fixed allowlist". That is why
 *     `validateMultiSelectOptions` exists in the application layer at all —
 *     `multi-select-rules.ts` says so in as many words.
 *
 * So the application-layer rule runs on every write path: the single-record routes, batch create,
 * batch update and upsert.
 *
 * These assert the SAME contract the single-record path already holds
 * (`APP-TABLES-FIELD-TYPES-MULTI-SELECT-010/011`): a field-scoped 422, and
 * nothing persisted. The status is asserted on both engines deliberately — the
 * application rule runs BEFORE the database on either, so a divergent status would mean the
 * Postgres CHECK answered instead of the rule.
 */

const bulkWriteSchema: AppEncoded = {
  name: 'multi-select-bulk-write-path',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'tags',
          type: 'multi-select',
          options: ['tech', 'news', 'tutorial'],
        },
      ],
    },
  ],
}

test.describe('US-TABLES-FIELD-TYPES-SELECTION-MULTI-SELECT: bulk write paths', () => {
  eachDialect('APP-TABLES-FIELD-TYPES-MULTI-SELECT-BULK', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-MULTI-SELECT-020: batch create rejects an undeclared option with 422 and persists nothing',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: a table whose `tags` column declares exactly three options
        await startServerWithSchema(bulkWriteSchema, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: a batch create includes one row with an option that is not declared
        const response = await request.post('/api/tables/articles/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [
              { fields: { title: 'Legitimate', tags: ['tech'] } },
              { fields: { title: 'Smuggled', tags: ['nonexistent'] } },
            ],
          },
        })

        // THEN: the write is refused with the same field-scoped envelope the
        // single-record route returns
        expect(response.status()).toBe(422)
        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body.field).toBe('tags')

        // AND: NOTHING was persisted — not even the legitimate row that shared
        // the batch. The absence of the rows is the assertion, not the error.
        const list = await request.get('/api/tables/articles/records')
        expect(list.status()).toBe(200)
        expect((await list.json()).records).toHaveLength(0)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-MULTI-SELECT-021: batch update rejects an undeclared option with 422 and leaves the row unchanged',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: one article already tagged with a declared option
        await startServerWithSchema(bulkWriteSchema, { databaseEngine: dialect })
        await createAuthenticatedUser()
        const seeded = await request.post('/api/tables/articles/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Quarterly report', tags: ['tech'] } },
        })
        expect(seeded.status()).toBe(201)
        const seededId = (await seeded.json()).id

        // WHEN: a batch update tries to move it to an undeclared option
        const response = await request.patch('/api/tables/articles/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ id: seededId, fields: { tags: ['nonexistent'] } }] },
        })

        // THEN: refused with the field-scoped envelope
        expect(response.status()).toBe(422)
        expect((await response.json()).field).toBe('tags')

        // AND: the stored value is untouched: a 422 must not have written
        const list = await request.get('/api/tables/articles/records')
        const records = (await list.json()).records
        expect(records).toHaveLength(1)
        expect(records[0].fields.tags).toEqual(['tech'])
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-MULTI-SELECT-022: upsert rejects an undeclared option with 422 and persists nothing',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: an empty table
        await startServerWithSchema(bulkWriteSchema, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: an upsert carries an undeclared option
        const response = await request.post('/api/tables/articles/records/upsert', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            fieldsToMergeOn: ['title'],
            records: [{ fields: { title: 'Smuggled', tags: ['nonexistent'] } }],
          },
        })

        // THEN: refused, and nothing landed
        expect(response.status()).toBe(422)
        expect((await response.json()).field).toBe('tags')

        const list = await request.get('/api/tables/articles/records')
        expect((await list.json()).records).toHaveLength(0)
      }
    )
  })

  // ============================================================================
  // @regression — every bulk write path holds the single-record contract
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-MULTI-SELECT-BULK-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-MULTI-SELECT-BULK-REGRESSION: every bulk write path enforces declared options, and still accepts declared ones',
      { tag: ['@regression', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        await test.step('Boot an app with a three-option multi-select column', async () => {
          await startServerWithSchema(bulkWriteSchema, { databaseEngine: dialect })
          await createAuthenticatedUser()
        })

        await test.step('A batch create of DECLARED options still succeeds', async () => {
          const ok = await request.post('/api/tables/articles/records/batch', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              records: [
                { fields: { title: 'First', tags: ['tech', 'news'] } },
                { fields: { title: 'Second', tags: ['tutorial'] } },
              ],
            },
          })
          expect(ok.status()).toBe(201)
          const list = await request.get('/api/tables/articles/records')
          expect((await list.json()).records).toHaveLength(2)
        })

        await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-020: a batch create carrying an undeclared option is refused, and persists nothing', async () => {
          const refused = await request.post('/api/tables/articles/records/batch', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              records: [
                { fields: { title: 'Legitimate', tags: ['tech'] } },
                { fields: { title: 'Smuggled', tags: ['smuggled'] } },
              ],
            },
          })
          expect(refused.status()).toBe(422)
          expect((await refused.json()).field).toBe('tags')

          // Not even the LEGITIMATE row that shared the batch landed. The absence
          // of the rows is the assertion, not the error. Stated as "still 2"
          // rather than "0" because this regression shares one database with the
          // successful create above.
          const list = await request.get('/api/tables/articles/records')
          expect((await list.json()).records).toHaveLength(2)
        })

        await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-021: a batch update carrying an undeclared option is refused, and leaves the row unchanged', async () => {
          const list = await request.get('/api/tables/articles/records')
          const first = (await list.json()).records[0]
          const refused = await request.patch('/api/tables/articles/records/batch', {
            headers: { 'Content-Type': 'application/json' },
            data: { records: [{ id: first.id, fields: { tags: ['smuggled'] } }] },
          })
          expect(refused.status()).toBe(422)

          const after = await request.get('/api/tables/articles/records')
          const afterFirst = (await after.json()).records.find(
            (r: { id: unknown }) => String(r.id) === String(first.id)
          )
          expect(afterFirst.fields.tags).toEqual(first.fields.tags)
          expect(refused.status()).toBe(422)
        })

        await test.step('APP-TABLES-FIELD-TYPES-MULTI-SELECT-022: an upsert carrying an undeclared option is refused, and persists nothing', async () => {
          const before = (await (await request.get('/api/tables/articles/records')).json()).records
            .length

          const refused = await request.post('/api/tables/articles/records/upsert', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              fieldsToMergeOn: ['title'],
              records: [{ fields: { title: 'Smuggled upsert', tags: ['smuggled'] } }],
            },
          })
          expect(refused.status()).toBe(422)
          expect((await refused.json()).field).toBe('tags')

          const after = (await (await request.get('/api/tables/articles/records')).json()).records
          expect(after).toHaveLength(before)

          // Positive control: the SAME upsert with a declared option does land, so
          // the unchanged count above is the guard firing and not a route that
          // refuses every upsert.
          const ok = await request.post('/api/tables/articles/records/upsert', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              fieldsToMergeOn: ['title'],
              records: [{ fields: { title: 'Declared upsert', tags: ['tutorial'] } }],
            },
          })
          expect([200, 201]).toContain(ok.status())
          const final = (await (await request.get('/api/tables/articles/records')).json()).records
          expect(final).toHaveLength(before + 1)
        })

        await test.step('A batch update to a DECLARED option still succeeds', async () => {
          const list = await request.get('/api/tables/articles/records')
          const first = (await list.json()).records[0]
          const ok = await request.patch('/api/tables/articles/records/batch', {
            headers: { 'Content-Type': 'application/json' },
            data: { records: [{ id: first.id, fields: { tags: ['news'] } }] },
          })
          expect(ok.status()).toBe(200)

          const after = await request.get('/api/tables/articles/records')
          const afterFirst = (await after.json()).records.find(
            (r: { id: unknown }) => String(r.id) === String(first.id)
          )
          expect(afterFirst.fields.tags).toEqual(['news'])
        })
      }
    )
  })
})
