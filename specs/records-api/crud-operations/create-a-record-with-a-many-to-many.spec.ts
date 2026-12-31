/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { liftJunctionFault, refuseOneJunctionInsert } from '@/specs/fixtures/junction-faults'

/**
 * E2E Tests for creating a record with a many-to-many relationship
 *
 * User Story: US-RECORDS-API-CRUD-OPERATIONS-CREATE-WITH-MANY-TO-MANY
 *
 * Decision: DEC-048
 * The native `many-to-many` relationship field EXISTS in AppSchema (`relationType: 'many-to-many'`,
 * auto-generated junction table). The record-CREATE pipeline splits a many-to-many relationship
 * field out of the base insert and writes the junction rows: `{ fields: { tags: [id] } }` names no
 * column of the base table. Example: a support portal filing a request LINKED to a pain
 * (`requests.pains: [painId]`, a many-to-many field). Tests 001-003 ISOLATE the split on PLAIN
 * (non-view-backed) tables via the records API. Test 004 + the view-backed `@regression` cover a
 * VIEW-BACKED table (rollup) with an m2m field — proving create-with-m2m works via BOTH the records
 * API AND a form submission (`table-field` bound to the m2m column). The form path (submit-form →
 * createRecordProgram) and the SQLite view-backed id resolution (junction target) are both on that
 * road. Cross-dialect (SQLite default + PostgreSQL).
 */

test.describe('US-RECORDS-API-CRUD-OPERATIONS-CREATE-WITH-MANY-TO-MANY: Create a record with a many-to-many relationship', () => {
  test(
    'API-TABLES-RECORDS-CREATE-M2M-001: creating a record with a many-to-many field set to an array of ids returns 201 and links those records',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: two plain (non-view-backed) tables joined by a native many-to-many
      // relationship — articles <-> tags.
      await startServerWithSchema({
        name: 'test-app',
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
                type: 'relationship',
                relatedTable: 'tags',
                relationType: 'many-to-many',
                reciprocalField: 'articles',
              },
            ],
          },
          {
            id: 2,
            name: 'tags',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'articles',
                type: 'relationship',
                relatedTable: 'articles',
                relationType: 'many-to-many',
                reciprocalField: 'tags',
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // GIVEN: an existing tag to link to.
      const tagResponse = await request.post('/api/tables/tags/records', {
        data: { fields: { label: 'engineering' } },
      })
      expect(tagResponse.status()).toBe(201)
      const tagId = (await tagResponse.json()).id

      // WHEN: creating an article whose many-to-many `tags` field carries that id.
      const createResponse = await request.post('/api/tables/articles/records', {
        data: { fields: { title: 'Building Sovrium', tags: [tagId] } },
      })

      // THEN: the create succeeds (the m2m field is split from the base insert,
      // never written as a phantom `tags` base column).
      expect(createResponse.status()).toBe(201)
      const article = await createResponse.json()

      // AND: reading the article back shows it references the linked tag (the
      // junction row was written).
      const read = await request.get(`/api/tables/articles/records/${article.id}`)
      expect(read.status()).toBe(200)
      const readArticle = await read.json()
      expect((readArticle.fields.tags ?? []).map(String)).toContain(String(tagId))
    }
  )

  test(
    'API-TABLES-RECORDS-CREATE-M2M-002: the reciprocal side of the many-to-many link sees the newly created record',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the same articles <-> tags many-to-many schema.
      await startServerWithSchema({
        name: 'test-app',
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
                type: 'relationship',
                relatedTable: 'tags',
                relationType: 'many-to-many',
                reciprocalField: 'articles',
              },
            ],
          },
          {
            id: 2,
            name: 'tags',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'articles',
                type: 'relationship',
                relatedTable: 'articles',
                relationType: 'many-to-many',
                reciprocalField: 'tags',
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const tagId = (
        await (
          await request.post('/api/tables/tags/records', {
            data: { fields: { label: 'sovereignty' } },
          })
        ).json()
      ).id

      // WHEN: an article is created linked to that tag.
      const article = await (
        await request.post('/api/tables/articles/records', {
          data: { fields: { title: 'Digital Sovereignty', tags: [tagId] } },
        })
      ).json()

      // THEN: the reciprocal side — the tag — now lists the new article (the
      // junction is bidirectional, not a one-way write).
      const tagRead = await request.get(`/api/tables/tags/records/${tagId}`)
      expect(tagRead.status()).toBe(200)
      const tag = await tagRead.json()
      expect((tag.fields.articles ?? []).map(String)).toContain(String(article.id))
    }
  )

  test(
    'API-TABLES-RECORDS-CREATE-M2M-003: creating a record without a many-to-many value succeeds and links nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the same articles <-> tags many-to-many schema.
      await startServerWithSchema({
        name: 'test-app',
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
                type: 'relationship',
                relatedTable: 'tags',
                relationType: 'many-to-many',
                reciprocalField: 'articles',
              },
            ],
          },
          {
            id: 2,
            name: 'tags',
            fields: [{ id: 1, name: 'label', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: an article is created WITHOUT a `tags` value (the m2m field is optional).
      const createResponse = await request.post('/api/tables/articles/records', {
        data: { fields: { title: 'Standalone article' } },
      })

      // THEN: the create still succeeds and the article links no tags.
      expect(createResponse.status()).toBe(201)
      const article = await createResponse.json()
      const read = await request.get(`/api/tables/articles/records/${article.id}`)
      expect(read.status()).toBe(200)
      expect((await read.json()).fields.tags ?? []).toHaveLength(0)
    }
  )

  test(
    'API-TABLES-RECORDS-CREATE-M2M-004: creating a record with a many-to-many field on a VIEW-BACKED table (rollup) links records — via the records API AND via a form submission',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a `requests` table made view-backed by a rollup (rollup/lookup/count materialize the
      // table as a VIEW over `<table>_base` with INSTEAD OF triggers) that ALSO carries a native
      // many-to-many `pains` field, plus a form bound to that same table with a `table-field` on
      // the m2m column. The m2m field is split from the base insert there too, through the FORM
      // path (`submit-form.ts::persistSubmission` → `createRecordProgram`) as through the records
      // API.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'requests',
            fields: [
              { id: 1, name: 'titre', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'pains',
                type: 'relationship',
                relatedTable: 'pains',
                relationType: 'many-to-many',
                // A form offers a relationship as a dropdown of the related
                // rows, so the column names the one it labels them by.
                displayField: 'label',
                reciprocalField: 'requests',
              },
              {
                id: 3,
                name: 'temps',
                type: 'relationship',
                relatedTable: 'temps_entries',
                relationType: 'one-to-many',
                foreignKey: 'request_id',
              },
              {
                id: 4,
                name: 'sum_heures',
                type: 'rollup',
                relationshipField: 'temps',
                relatedField: 'heures',
                aggregation: 'sum',
              },
            ],
          },
          {
            id: 2,
            name: 'pains',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'requests',
                type: 'relationship',
                relatedTable: 'requests',
                relationType: 'many-to-many',
                reciprocalField: 'pains',
              },
            ],
            // The form offers `pains` as a dropdown labelled by `label`, readable by
            // anyone who opens it — so the table says so; without its own field grants
            // the built-in read rules would hide `label` from a viewer and refuse the form.
            permissions: { fields: [{ field: 'label', read: 'all' }] },
          },
          {
            id: 3,
            name: 'temps_entries',
            fields: [
              { id: 1, name: 'heures', type: 'decimal' },
              {
                id: 2,
                name: 'request_id',
                type: 'relationship',
                relatedTable: 'requests',
                relationType: 'many-to-one',
              },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'file-request',
            title: 'File a request',
            submitTo: { table: 'requests' },
            fields: [
              { kind: 'table-field', column: 'titre' },
              { kind: 'table-field', column: 'pains' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // GIVEN: an existing pain to link to.
      const painId = (
        await (
          await request.post('/api/tables/pains/records', {
            data: { fields: { label: 'slow onboarding' } },
          })
        ).json()
      ).id

      // WHEN: filing a request via the raw records API with the m2m `pains` field.
      const apiCreate = await request.post('/api/tables/requests/records', {
        data: { fields: { titre: 'Automate onboarding', pains: [painId] } },
      })

      // THEN: the create succeeds — the m2m field is split from the view-backed
      // base insert and its junction row is written against the resolved real id.
      expect(apiCreate.status()).toBe(201)
      const apiRequest = await apiCreate.json()
      const apiRead = await request.get(`/api/tables/requests/records/${apiRequest.id}`)
      expect(apiRead.status()).toBe(200)
      expect(((await apiRead.json()).fields.pains ?? []).map(String)).toContain(String(painId))

      // AND: the reciprocal side (the pain) lists the newly created request.
      const painRead = await (await request.get(`/api/tables/pains/records/${painId}`)).json()
      expect((painRead.fields.requests ?? []).map(String)).toContain(String(apiRequest.id))

      // WHEN: filing a request through the FORM bound to the same view-backed
      // table, with the m2m `pains` field.
      const formSubmit = await request.post('/api/forms/file-request/submissions', {
        data: { titre: 'Reduce support load', pains: [painId] },
      })

      // THEN: the form submission also succeeds (no phantom `pains` column) and
      // its request links the pain via the junction.
      expect(formSubmit.status()).toBe(201)
      const filed = (await (await request.get('/api/tables/requests/records')).json()).records.find(
        (r: { fields: { titre: string } }) => r.fields.titre === 'Reduce support load'
      )
      expect(filed).toBeTruthy()
      const formRead = await (await request.get(`/api/tables/requests/records/${filed.id}`)).json()
      expect((formRead.fields.pains ?? []).map(String)).toContain(String(painId))
    }
  )

  /**
   * A create and its links are one write.
   *
   * The create stores the base row first and its many-to-many links after. When a link fails, the
   * request answers an error and the article is not kept: a row without the links its author asked
   * for would be duplicated by a retry.
   *
   * The failure is a storage fault (see `refuseOneJunctionInsert`) on the SECOND
   * link, because the API refuses a missing link target before anything is
   * written: both tags exist and pass that check, and only the database refuses
   * the second pair, after the article row and the first link were written.
   *
   * On both engines: the base row is written by one statement and the links by
   * another, so the promise is the same on SQLite and PostgreSQL.
   */
  eachDialect(
    'US-RECORDS-API-CRUD-OPERATIONS-CREATE-WITH-MANY-TO-MANY: a create is one write with its links',
    (dialect) => {
      test(
        'API-TABLES-RECORDS-CREATE-M2M-005: a create whose second many-to-many link fails keeps neither the record nor its first link',
        { tag: ['@spec', '@domain:records'] },
        async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
          // GIVEN: articles <-> tags many-to-many, two existing tags, on the engine under test
          await startServerWithSchema(
            {
              name: 'test-app',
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
                      type: 'relationship',
                      relatedTable: 'tags',
                      relationType: 'many-to-many',
                      reciprocalField: 'articles',
                    },
                  ],
                },
                {
                  id: 2,
                  name: 'tags',
                  fields: [
                    { id: 1, name: 'label', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'articles',
                      type: 'relationship',
                      relatedTable: 'articles',
                      relationType: 'many-to-many',
                      reciprocalField: 'tags',
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          await executeQuery(
            "INSERT INTO tags (id, label) VALUES (101, 'engineering'), (102, 'security')"
          )

          // GIVEN: the database refuses to link any article to the `security` tag
          await refuseOneJunctionInsert(executeQuery, dialect, {
            junction: 'articles_tags',
            column: 'tag_id',
            refusedId: 102,
          })

          // WHEN: an article is created linked to `engineering` and then `security`
          const response = await request.post('/api/tables/articles/records', {
            data: { fields: { title: 'Hardening the API', tags: [101, 102] } },
          })

          // THEN: the request answers the failure, not a created record
          expect(response.status()).toBe(500)

          // AND: no article was kept, and no link either
          const articles = await executeQuery('SELECT title FROM articles')
          expect(articles.rows).toEqual([])
          const links = await executeQuery('SELECT COUNT(*) AS count FROM articles_tags')
          expect(Number(links.rows[0].count)).toBe(0)

          // AND (control): once the fault is lifted the same create is stored with
          // both links, so the empty tables above are the rollback and not a table
          // that refuses this article for some other reason
          await liftJunctionFault(executeQuery, dialect, 'articles_tags')
          const retry = await request.post('/api/tables/articles/records', {
            data: { fields: { title: 'Hardening the API', tags: [101, 102] } },
          })
          expect(retry.status()).toBe(201)
          const stored = await executeQuery('SELECT title FROM articles')
          expect(stored.rows.map((row) => row.title)).toEqual(['Hardening the API'])
          const read = await request.get(`/api/tables/articles/records/${(await retry.json()).id}`)
          expect(((await read.json()).fields.tags ?? []).map(Number).sort()).toEqual([101, 102])
        }
      )
    }
  )

  eachDialect('API-TABLES-RECORDS-CREATE-M2M-006', (dialect) => {
    test(
      'API-TABLES-RECORDS-CREATE-M2M-006: the 201 answer of a create carries the many-to-many links it just wrote, as a read of the record does',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
        // GIVEN: articles <-> tags many-to-many on the engine under test, and two tags
        await startServerWithSchema(
          {
            name: 'test-app',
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
                    type: 'relationship',
                    relatedTable: 'tags',
                    relationType: 'many-to-many',
                    reciprocalField: 'articles',
                  },
                ],
              },
              {
                id: 2,
                name: 'tags',
                fields: [
                  { id: 1, name: 'label', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'articles',
                    type: 'relationship',
                    relatedTable: 'articles',
                    relationType: 'many-to-many',
                    reciprocalField: 'tags',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()
        const tagIds: string[] = []
        for (const label of ['infrastructure', 'security']) {
          const tag = await request.post('/api/tables/tags/records', {
            data: { fields: { label } },
          })
          expect(tag.status(), await tag.text()).toBe(201)
          tagIds.push(String((await tag.json()).id))
        }

        // WHEN: an article is created linked to both tags
        const created = await request.post('/api/tables/articles/records', {
          data: { fields: { title: 'Rotating the signing keys', tags: tagIds } },
        })

        // THEN: the 201 answer already lists both links — a client need not read
        // the record back to learn what it just linked
        expect(created.status(), await created.text()).toBe(201)
        const answer = await created.json()
        expect((answer.fields.tags ?? []).map(String).sort()).toEqual([...tagIds].sort())

        // AND: it lists them exactly as a read of the same record does
        const read = await request.get(`/api/tables/articles/records/${answer.id}`)
        expect(read.status()).toBe(200)
        expect(answer.fields.tags).toEqual((await read.json()).fields.tags)
      }
    )
  })

  // ==========================================================================
  // REGRESSION TEST (@regression) — cross-dialect (SQLite default + PostgreSQL)
  // ==========================================================================
  eachDialect('API-RECORDS-CRUD-OPERATIONS-CREATE-WITH-MANY-TO-MANY-REGRESSION', (dialect) => {
    test(
      'API-RECORDS-CRUD-OPERATIONS-CREATE-WITH-MANY-TO-MANY-REGRESSION: create with a many-to-many field links records both ways; create without it links nothing',
      { tag: ['@regression', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        test.setTimeout(60_000)

        let tagId = ''
        let linkedArticleId = ''

        await test.step('Setup: articles <-> tags many-to-many schema with an existing tag', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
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
                      type: 'relationship',
                      relatedTable: 'tags',
                      relationType: 'many-to-many',
                      reciprocalField: 'articles',
                    },
                  ],
                },
                {
                  id: 2,
                  name: 'tags',
                  fields: [
                    { id: 1, name: 'label', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'articles',
                      type: 'relationship',
                      relatedTable: 'articles',
                      relationType: 'many-to-many',
                      reciprocalField: 'tags',
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          tagId = (
            await (
              await request.post('/api/tables/tags/records', {
                data: { fields: { label: 'engineering' } },
              })
            ).json()
          ).id
        })

        await test.step('API-TABLES-RECORDS-CREATE-M2M-001: a create with a many-to-many array returns 201 and links the record', async () => {
          const created = await request.post('/api/tables/articles/records', {
            data: { fields: { title: 'Building Sovrium', tags: [tagId] } },
          })
          expect(created.status()).toBe(201)
          linkedArticleId = (await created.json()).id
          const read = await request.get(`/api/tables/articles/records/${linkedArticleId}`)
          expect((await read.json()).fields.tags.map(String)).toContain(String(tagId))
        })

        await test.step('API-TABLES-RECORDS-CREATE-M2M-002: the reciprocal side sees the new record', async () => {
          const tag = await (await request.get(`/api/tables/tags/records/${tagId}`)).json()
          expect((tag.fields.articles ?? []).map(String)).toContain(String(linkedArticleId))
        })

        await test.step('API-TABLES-RECORDS-CREATE-M2M-003: a create without a many-to-many value succeeds and links nothing', async () => {
          const created = await request.post('/api/tables/articles/records', {
            data: { fields: { title: 'Standalone article' } },
          })
          expect(created.status()).toBe(201)
          const read = await request.get(
            `/api/tables/articles/records/${(await created.json()).id}`
          )
          expect((await read.json()).fields.tags ?? []).toHaveLength(0)
        })

        await test.step('API-TABLES-RECORDS-CREATE-M2M-005: a create whose second link fails keeps neither the record nor its first link', async () => {
          const refusedTagId = Number(
            (
              await (
                await request.post('/api/tables/tags/records', {
                  data: { fields: { label: 'security' } },
                })
              ).json()
            ).id
          )
          const linksBefore = Number(
            (await executeQuery('SELECT COUNT(*) AS count FROM articles_tags')).rows[0].count
          )
          await refuseOneJunctionInsert(executeQuery, dialect, {
            junction: 'articles_tags',
            column: 'tag_id',
            refusedId: refusedTagId,
          })

          const refused = await request.post('/api/tables/articles/records', {
            data: { fields: { title: 'Hardening the API', tags: [tagId, refusedTagId] } },
          })
          expect(refused.status()).toBe(500)
          const kept = await executeQuery(
            "SELECT id FROM articles WHERE title = 'Hardening the API'"
          )
          expect(kept.rows).toEqual([])
          const linksAfter = Number(
            (await executeQuery('SELECT COUNT(*) AS count FROM articles_tags')).rows[0].count
          )
          expect(linksAfter).toBe(linksBefore)

          await liftJunctionFault(executeQuery, dialect, 'articles_tags')
          const retry = await request.post('/api/tables/articles/records', {
            data: { fields: { title: 'Hardening the API', tags: [tagId, refusedTagId] } },
          })
          expect(retry.status()).toBe(201)
          const read = await request.get(`/api/tables/articles/records/${(await retry.json()).id}`)
          expect(((await read.json()).fields.tags ?? []).map(Number).sort()).toEqual(
            [Number(tagId), refusedTagId].sort()
          )
        })

        await test.step('API-TABLES-RECORDS-CREATE-M2M-006: the 201 answer of a create carries the many-to-many links it just wrote, as a read of the record does', async () => {
          const secondTagId = String(
            (
              await (
                await request.post('/api/tables/tags/records', {
                  data: { fields: { label: 'infrastructure' } },
                })
              ).json()
            ).id
          )
          const tagIds = [String(tagId), secondTagId]
          const created = await request.post('/api/tables/articles/records', {
            data: { fields: { title: 'Rotating the signing keys', tags: tagIds } },
          })
          expect(created.status(), await created.text()).toBe(201)
          const answer = await created.json()
          expect((answer.fields.tags ?? []).map(String).sort()).toEqual([...tagIds].sort())
          const read = await request.get(`/api/tables/articles/records/${answer.id}`)
          expect(read.status()).toBe(200)
          expect(answer.fields.tags).toEqual((await read.json()).fields.tags)
        })

        // ── Story 1: filing a request with a many-to-many field on a view-backed table links the pain via the records API and via a form

        {
          let painId = ''

          await test.step('API-RECORDS-CRUD-CREATE-M2M-VIEW-BACKED-REGRESSION: filing a request with a many-to-many field on a view-backed table links the pain via the records API and via a form', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'requests',
                    fields: [
                      { id: 1, name: 'titre', type: 'single-line-text', required: true },
                      {
                        id: 2,
                        name: 'pains',
                        type: 'relationship',
                        relatedTable: 'pains',
                        relationType: 'many-to-many',
                        displayField: 'label',
                        reciprocalField: 'requests',
                      },
                      {
                        id: 3,
                        name: 'temps',
                        type: 'relationship',
                        relatedTable: 'temps_entries',
                        relationType: 'one-to-many',
                        foreignKey: 'request_id',
                      },
                      {
                        id: 4,
                        name: 'sum_heures',
                        type: 'rollup',
                        relationshipField: 'temps',
                        relatedField: 'heures',
                        aggregation: 'sum',
                      },
                    ],
                  },
                  {
                    id: 2,
                    name: 'pains',
                    fields: [
                      { id: 1, name: 'label', type: 'single-line-text', required: true },
                      {
                        id: 2,
                        name: 'requests',
                        type: 'relationship',
                        relatedTable: 'requests',
                        relationType: 'many-to-many',
                        reciprocalField: 'pains',
                      },
                    ],
                    // The form offers `pains` as a dropdown labelled by `label`, readable by
                    // anyone who opens it — so the table says so; without its own field grants
                    // the built-in read rules would hide `label` from a viewer and refuse the form.
                    permissions: { fields: [{ field: 'label', read: 'all' }] },
                  },
                  {
                    id: 3,
                    name: 'temps_entries',
                    fields: [
                      { id: 1, name: 'heures', type: 'decimal' },
                      {
                        id: 2,
                        name: 'request_id',
                        type: 'relationship',
                        relatedTable: 'requests',
                        relationType: 'many-to-one',
                      },
                    ],
                  },
                ],
                forms: [
                  {
                    id: 1,
                    name: 'file-request',
                    title: 'File a request',
                    submitTo: { table: 'requests' },
                    fields: [
                      { kind: 'table-field', column: 'titre' },
                      { kind: 'table-field', column: 'pains' },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedUser()
            painId = (
              await (
                await request.post('/api/tables/pains/records', {
                  data: { fields: { label: 'slow onboarding' } },
                })
              ).json()
            ).id
          })

          await test.step('API-TABLES-RECORDS-CREATE-M2M-004 (records API): create links the pain via the junction against the resolved real id', async () => {
            const created = await request.post('/api/tables/requests/records', {
              data: { fields: { titre: 'Automate onboarding', pains: [painId] } },
            })
            expect(created.status()).toBe(201)
            const requestId = (await created.json()).id
            const read = await request.get(`/api/tables/requests/records/${requestId}`)
            expect((await read.json()).fields.pains.map(String)).toContain(String(painId))
            // Reciprocal: the pain now lists the new request.
            const pain = await (await request.get(`/api/tables/pains/records/${painId}`)).json()
            expect((pain.fields.requests ?? []).map(String)).toContain(String(requestId))
          })

          await test.step('API-TABLES-RECORDS-CREATE-M2M-004 (form path): a form submission links the pain on the view-backed table', async () => {
            const submit = await request.post('/api/forms/file-request/submissions', {
              data: { titre: 'Reduce support load', pains: [painId] },
            })
            expect(submit.status()).toBe(201)
            const filed = (
              await (await request.get('/api/tables/requests/records')).json()
            ).records.find(
              (r: { fields: { titre: string } }) => r.fields.titre === 'Reduce support load'
            )
            expect(filed).toBeTruthy()
            const read = await (
              await request.get(`/api/tables/requests/records/${filed.id}`)
            ).json()
            expect((read.fields.pains ?? []).map(String)).toContain(String(painId))
          })
        }
      }
    )
  })
})
