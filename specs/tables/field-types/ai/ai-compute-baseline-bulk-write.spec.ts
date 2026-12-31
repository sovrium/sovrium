/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the AI-Compute Baseline on the BATCH Write Path
 *
 * User Story: US-TABLES-FIELD-TYPES-AI-COMPUTE
 *
 * ── Why these tests are parameterized by dialect ─────────────────────────────
 *
 * DEC-030 gives an `ai-*` column a deterministic BASELINE that is present the moment the row lands
 * — "never empty after write" — with the real provider refining it afterwards. The two engines
 * reach that invariant by different means, and only one of them is route-independent:
 *
 *   - **Postgres** computes the baseline in a synchronous BEFORE trigger, so
 *     any route that inserts a row gets it.
 *   - **SQLite** has no procedural language, so the baseline is merged into the
 *     field map in-process, immediately before the insert. That merge is a call each write path
 *     makes: the single-record handlers, and the batch one.
 * Running this on one engine would prove nothing about the other: they differ in WHERE the work
 * happens.
 *
 * These assert the baseline is non-empty in the batch-create response itself,
 * which is the same immediacy `APP-TABLES-FIELD-AI-REFINE-001` pins for the
 * single-record route.
 */

const aiComputeSchema: AppEncoded = {
  name: 'ai-compute-batch-baseline',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text', required: true },
        {
          id: 2,
          name: 'summary',
          type: 'ai-summary',
          sourceFields: ['body'],
          computeOn: 'create',
        },
      ],
    },
  ],
}

const LONG_BODY =
  'A long article about climate change and its impact on coastal ecosystems worldwide.'

test.describe('US-TABLES-FIELD-TYPES-AI-COMPUTE: baseline on the batch write path', () => {
  eachDialect('APP-TABLES-FIELD-AI-BASELINE-BATCH', (dialect) => {
    test(
      'APP-TABLES-FIELD-AI-BASELINE-030: a batch-created row carries the deterministic baseline, not NULL',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: a table with an `ai-summary` field computed on create
        await startServerWithSchema(aiComputeSchema, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: two rows are created through the BATCH endpoint
        const created = await request.post('/api/tables/articles/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: [{ fields: { body: LONG_BODY } }, { fields: { body: `${LONG_BODY} Again.` } }],
          },
        })
        expect(created.status()).toBe(201)

        // THEN: every row's AI column is non-empty. A NULL here would stay NULL: the write
        // succeeded, and nothing is queued to fill the column later.
        const list = await request.get('/api/tables/articles/records')
        expect(list.status()).toBe(200)
        const records = (await list.json()).records as ReadonlyArray<{
          fields: Record<string, unknown>
        }>
        expect(records).toHaveLength(2)
        for (const record of records) {
          expect(String(record.fields.summary ?? '')).not.toBe('')
        }
      }
    )
  })

  eachDialect('APP-TABLES-FIELD-AI-BASELINE-BULK-REFINE', (dialect) => {
    test(
      'APP-TABLES-FIELD-AI-BASELINE-031: a 1000-row batch write keeps the server answering while it is refined, and every row reaches its refined value through exactly one provider call',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
        test.setTimeout(300_000)
        const REFINED = 'AI refined: a concise coastal-ecosystems summary.'
        const ROWS = 1000

        // GIVEN: a table with an `ai-summary` computed on create, and a provider
        // that answers every article with a distinctive refinement
        await ai.seedResponse('coastal', REFINED)
        await startServerWithSchema(aiComputeSchema, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: one person imports 1000 articles in a single batch write
        const created = await request.post('/api/tables/articles/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: Array.from({ length: ROWS }, (_unused, i) => ({
              fields: { body: `${LONG_BODY} Field report ${String(i + 1)}.` },
            })),
          },
          timeout: 30_000,
        })
        expect(created.status()).toBe(201)

        // THEN: while the refinement works through the backlog, the server keeps
        // answering reads promptly — the backlog waits, it does not crowd out
        // other requests
        const read = await request.get('/api/tables/articles/records?limit=1', { timeout: 5000 })
        expect(read.status()).toBe(200)

        // AND: nothing is lost — every one of the 1000 rows eventually holds the
        // refined value. Overflow past the per-requester budget is queued, never
        // dropped, so a slower finish is acceptable and a missing row is not.
        const countRefined = async (): Promise<number> => {
          const result = await executeQuery(
            `SELECT COUNT(*) AS n FROM articles WHERE summary = '${REFINED}'`
          )
          return Number((result.rows[0] as { n: number | string }).n)
        }
        await expect.poll(countRefined, { timeout: 240_000, intervals: [1000] }).toBe(ROWS)

        // AND: each row cost exactly one provider call — the queue neither
        // skipped a row nor refined one twice
        expect(await ai.getChatRequests()).toHaveLength(ROWS)
      }
    )
  })

  eachDialect('APP-TABLES-FIELD-AI-BASELINE-REQUESTER', (dialect) => {
    test(
      "APP-TABLES-FIELD-AI-BASELINE-032: when one person's batch write exceeds their share of the refinement budget, their remaining rows wait while another person's row is refined",
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
        test.setTimeout(300_000)
        const REFINED_IMPORT = 'AI refined: one field report, summarised.'
        const REFINED_NOTE = 'AI refined: the harbour master note, summarised.'
        const IMPORTED = 510
        const SHARE = 500

        // GIVEN: A hosted provider whose window is an hour long, so a refinement
        // over its writer's share cannot start during the test, and an
        // `ai-summary` column computed on create
        await ai.seedResponse('Field report', REFINED_IMPORT)
        await ai.seedResponse('harbour master', REFINED_NOTE)
        await startServerWithSchema(aiComputeSchema, {
          databaseEngine: dialect,
          env: { AI_CHAT_RATE_WINDOW: '3600' },
        })
        const countWhere = async (condition: string): Promise<number> => {
          const result = await executeQuery(`SELECT COUNT(*) AS n FROM articles WHERE ${condition}`)
          return Number((result.rows[0] as { n: number | string }).n)
        }

        // WHEN: Amélie imports 510 field reports in one batch write, ten more than her share
        await createAuthenticatedUser({ email: 'amelie@coastal-survey.example' })
        const imported = await request.post('/api/tables/articles/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            records: Array.from({ length: IMPORTED }, (_unused, i) => ({
              fields: { body: `${LONG_BODY} Field report ${String(i + 1)}.` },
            })),
          },
          timeout: 30_000,
        })
        expect(imported.status()).toBe(201)

        // AND: Bastien, another person, then writes one note
        await createAuthenticatedUser({ email: 'bastien@coastal-survey.example' })
        const note = await request.post('/api/tables/articles/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { body: 'Notes from the harbour master on the spring tide schedule.' } },
        })
        expect(note.status()).toBe(201)

        // THEN: Bastien's note is refined, though Amélie's import is still waiting on her share
        await expect
          .poll(() => countWhere(`summary = '${REFINED_NOTE}'`), {
            timeout: 240_000,
            intervals: [1000],
          })
          .toBe(1)

        // AND: Exactly her share of the import is refined; the ten past it keep their baseline
        await expect
          .poll(() => countWhere(`summary = '${REFINED_IMPORT}'`), {
            timeout: 60_000,
            intervals: [1000],
          })
          .toBe(SHARE)
        expect(
          await countWhere(`body LIKE '%Field report%' AND summary <> '${REFINED_IMPORT}'`)
        ).toBe(IMPORTED - SHARE)

        // AND: The provider was asked once per refined row, and never for the ten still waiting
        expect(await ai.getChatRequests()).toHaveLength(SHARE + 1)
      }
    )
  })

  // The table is open to everyone (`create: 'all'`), the records-API twin of a public form.
  eachDialect('APP-TABLES-FIELD-AI-BASELINE-GUESTS', (dialect) => {
    test(
      "APP-TABLES-FIELD-AI-BASELINE-033: signed-out visitors share one requester's share of the refinement budget, so an anonymous flood waits while a person's row is refined",
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
        test.setTimeout(300_000)
        // GIVEN: A hosted provider whose window is an hour long, and an articles
        // table anyone may write to, its summary computed on create
        // WHEN: 510 signed-out visitors post one comment each, ten more than one share
        // THEN: Bastien's note is refined, and exactly one share of the visitors' comments
        await expectGuestsShareOneShare(
          { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
          dialect
        )
      }
    )
  })

  eachDialect('APP-TABLES-FIELD-AI-BASELINE-BATCH-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-AI-BASELINE-BATCH-REGRESSION: single-record and batch creates agree on the baseline invariant',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
        test.setTimeout(300_000)

        await test.step('Boot an app with an ai-summary column computed on create', async () => {
          await startServerWithSchema(aiComputeSchema, { databaseEngine: dialect })
          await createAuthenticatedUser()
        })

        await test.step('The single-record route fills the baseline immediately', async () => {
          const created = await request.post('/api/tables/articles/records', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { body: LONG_BODY } },
          })
          expect(created.status()).toBe(201)
          const body = await created.json()
          expect(String(body.fields.summary ?? '')).not.toBe('')
        })

        await test.step('APP-TABLES-FIELD-AI-BASELINE-030: the batch route fills it too — the invariant is not per-route', async () => {
          const created = await request.post('/api/tables/articles/records/batch', {
            headers: { 'Content-Type': 'application/json' },
            data: { records: [{ fields: { body: `${LONG_BODY} Batch variant.` } }] },
          })
          expect(created.status()).toBe(201)

          const list = await request.get('/api/tables/articles/records')
          const records = (await list.json()).records as ReadonlyArray<{
            fields: Record<string, unknown>
          }>
          expect(records).toHaveLength(2)
          // Both rows — however they were written — hold a baseline.
          for (const record of records) {
            expect(String(record.fields.summary ?? '')).not.toBe('')
          }
        })

        await test.step('APP-TABLES-FIELD-AI-BASELINE-031: a 1000-row batch is refined in full, one provider call per row, while the server keeps answering', async () => {
          const REFINED = 'AI refined: a concise coastal-ecosystems summary.'
          await startServerWithSchema(aiComputeSchema, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          // After the reboot: the previous boot's refinements can no longer reach the mock.
          await ai.reset()
          await ai.seedResponse('coastal', REFINED)
          await createAuthenticatedUser()
          const created = await request.post('/api/tables/articles/records/batch', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              records: Array.from({ length: 1000 }, (_unused, i) => ({
                fields: { body: `${LONG_BODY} Field report ${String(i + 1)}.` },
              })),
            },
            timeout: 30_000,
          })
          expect(created.status()).toBe(201)
          const read = await request.get('/api/tables/articles/records?limit=1', { timeout: 5000 })
          expect(read.status()).toBe(200)
          await expect
            .poll(
              async () => {
                const result = await executeQuery(
                  `SELECT COUNT(*) AS n FROM articles WHERE summary = '${REFINED}'`
                )
                return Number((result.rows[0] as { n: number | string }).n)
              },
              { timeout: 240_000, intervals: [1000] }
            )
            .toBe(1000)
          expect(await ai.getChatRequests()).toHaveLength(1000)
        })

        await test.step('APP-TABLES-FIELD-AI-BASELINE-032: one person importing past her share waits while a row another person wrote is refined', async () => {
          const REFINED_IMPORT = 'AI refined: one field report, summarised.'
          const REFINED_NOTE = 'AI refined: the harbour master note, summarised.'
          await startServerWithSchema(aiComputeSchema, {
            databaseEngine: dialect,
            freshDatabase: true,
            env: { AI_CHAT_RATE_WINDOW: '3600' },
          })
          await ai.reset()
          await ai.seedResponse('Field report', REFINED_IMPORT)
          await ai.seedResponse('harbour master', REFINED_NOTE)
          await createAuthenticatedUser({ email: 'amelie@coastal-survey.example' })
          const imported = await request.post('/api/tables/articles/records/batch', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              records: Array.from({ length: 510 }, (_unused, i) => ({
                fields: { body: `${LONG_BODY} Field report ${String(i + 1)}.` },
              })),
            },
            timeout: 30_000,
          })
          expect(imported.status()).toBe(201)
          await createAuthenticatedUser({ email: 'bastien@coastal-survey.example' })
          const note = await request.post('/api/tables/articles/records', {
            headers: { 'Content-Type': 'application/json' },
            data: {
              fields: { body: 'Notes from the harbour master on the spring tide schedule.' },
            },
          })
          expect(note.status()).toBe(201)
          await expect
            .poll(() => countArticlesWhere(executeQuery, `summary = '${REFINED_NOTE}'`), {
              timeout: 240_000,
              intervals: [1000],
            })
            .toBe(1)
          await expect
            .poll(() => countArticlesWhere(executeQuery, `summary = '${REFINED_IMPORT}'`), {
              timeout: 60_000,
              intervals: [1000],
            })
            .toBe(500)
          expect(await ai.getChatRequests()).toHaveLength(501)
        })

        await test.step('APP-TABLES-FIELD-AI-BASELINE-033: signed-out visitors share one share, and a person is refined past their flood', async () => {
          test.setTimeout(test.info().timeout + 300_000)
          await ai.reset()
          await expectGuestsShareOneShare(
            { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
            dialect
          )
        })
      }
    )
  })
})

/** How many articles meet `condition`, on either engine. */
async function countArticlesWhere(
  executeQuery: (sql: string) => Promise<{ readonly rows: readonly unknown[] }>,
  condition: string
): Promise<number> {
  const result = await executeQuery(`SELECT COUNT(*) AS n FROM articles WHERE ${condition}`)
  return Number((result.rows[0] as { n: number | string }).n)
}

/** BASELINE-033, shared by its @spec and the regression step. */
async function expectGuestsShareOneShare(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    executeQuery,
    ai,
  }: Pick<
    ServerFixtures,
    'startServerWithSchema' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
  > & { readonly request: APIRequestContext },
  dialect: 'postgres' | 'sqlite'
): Promise<void> {
  const REFINED_VISIT = 'AI refined: one visitor comment, summarised.'
  const REFINED_NOTE = 'AI refined: the harbour master note, summarised.'
  const POSTED = 510
  const SHARE = 500
  const openSchema: AppEncoded = {
    ...aiComputeSchema,
    tables: [
      {
        ...aiComputeSchema.tables![0]!,
        permissions: { read: 'all', create: 'all' },
      },
    ],
  }

  // GIVEN: A hosted provider whose window is an hour long, and an articles
  // table anyone may write to, its summary computed on create
  await ai.seedResponse('Visitor comment', REFINED_VISIT)
  await ai.seedResponse('harbour master', REFINED_NOTE)
  await startServerWithSchema(openSchema, {
    databaseEngine: dialect,
    freshDatabase: true,
    // Each visitor arrives from an address of her own, as a distributed flood would:
    // one address may create 10 records a minute, the table 1000.
    env: { AI_CHAT_RATE_WINDOW: '3600', TRUSTED_PROXY_HOPS: '1' },
  })
  const countWhere = async (condition: string): Promise<number> => {
    const result = await executeQuery(`SELECT COUNT(*) AS n FROM articles WHERE ${condition}`)
    return Number((result.rows[0] as { n: number | string }).n)
  }

  // WHEN: 510 signed-out visitors post one comment each, ten more than one
  // share (a visitor writes one record per request; thirty at a time here)
  for (let start = 0; start < POSTED; start += 30) {
    const statuses = await Promise.all(
      Array.from({ length: Math.min(30, POSTED - start) }, async (_unused, i) => {
        const response = await request.post('/api/tables/articles/records', {
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': `198.51.${String(Math.floor((start + i) / 250))}.${String(((start + i) % 250) + 1)}`,
          },
          data: {
            fields: { body: `${LONG_BODY} Visitor comment ${String(start + i + 1)}.` },
          },
        })
        return response.status()
      })
    )
    expect(new Set(statuses)).toEqual(new Set([201]))
  }

  // AND: Bastien, signed in, then writes one note
  await createAuthenticatedUser({ email: 'bastien@coastal-survey.example' })
  const note = await request.post('/api/tables/articles/records', {
    headers: { 'Content-Type': 'application/json' },
    data: { fields: { body: 'Notes from the harbour master on the spring tide schedule.' } },
  })
  expect(note.status()).toBe(201)

  // THEN: Bastien's note is refined
  await expect
    .poll(() => countWhere(`summary = '${REFINED_NOTE}'`), {
      timeout: 240_000,
      intervals: [1000],
    })
    .toBe(1)

  // AND: Exactly one share of the visitors' comments is refined; the ten past it keep their baseline
  await expect
    .poll(() => countWhere(`summary = '${REFINED_VISIT}'`), {
      timeout: 60_000,
      intervals: [1000],
    })
    .toBe(SHARE)
  // (it stays there: a count passing through 500 on its way to 510 must not pass)
  await new Promise((resolve) => setTimeout(resolve, 5000))
  expect(await countWhere(`summary = '${REFINED_VISIT}'`)).toBe(SHARE)
  expect(await countWhere(`body LIKE '%Visitor comment%' AND summary <> '${REFINED_VISIT}'`)).toBe(
    POSTED - SHARE
  )

  // AND: The provider was asked once per refined row, and never for the ten still waiting
  expect(await ai.getChatRequests()).toHaveLength(SHARE + 1)
}
