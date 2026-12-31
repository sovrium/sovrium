/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E specs for the AI-compute status lifecycle on a USER write.
 *
 * Source story: docs/user-stories/as-developer/tables/field-types/ai/ai-compute-refinement.md
 *   → US-TABLES-FIELD-TYPES-AI-AI-COMPUTE-REFINEMENT
 *
 * ## The rule these specs pin
 * **A value the user supplied is not a computed fallback under any setting**, so its status never
 * says it is. The status is re-keyed to `skipped` — the state that already means "a user edit is in
 * the column and the worker will not clobber it" — rather than deleted, so the four-state
 * vocabulary stays closed, the recorded error is cleared, and the provenance ("this is the user's
 * own text") survives.
 * This holds whatever the field's `computeOn`. `create` is the default, and `ai-categorize`,
 * `ai-extract`, `ai-tag` and `ai-translate` declare no `computeOn` at all, so an update of such a
 * field fires no computation: its status is cleared by the write itself. It holds on the batch
 * write path as on the single one.
 *
 * ## Why these assertions are not vacuous
 *
 * The fixture seeds a `failed` row WITH an error on two fields that differ in
 * **nothing but `computeOn`** — a single-variable design, so a difference in
 * outcome is attributable to that one property and to nothing else. A third
 * field, `sum_untouched`, is never written by any test here and never fires on
 * an update, so it is the one honest "nobody touched this" control.
 *
 * `sum_both` deliberately does NOT serve as that control: a `computeOn: 'both'`
 * field is marked `skipped` by ANY update that leaves its source fields alone.
 *
 * `-003` is the load-bearing control: a write that does NOT touch the AI column
 * must leave `failed` exactly as it was. Without it, "clear the status on every
 * write" would pass every other assertion in this file while destroying the
 * signal the whole feature exists to carry. It synchronises on the mechanism
 * under test rather than on a sleep — a second, hand-editing write is issued and
 * polled to `skipped`, which is a happens-after barrier for the write-phase
 * signal, and only then is the untouched field re-read.
 *
 * The reader-facing consequence is already pinned elsewhere and is not duplicated
 * here: `specs/pages/data-components/data-table/ai-refinement-status.spec.ts` and
 * `specs/pages/overlays/record-drawer-ai-refinement-status.spec.ts` both assert
 * that a `skipped` field renders ZERO markers. `skipped` here therefore means the
 * false marker is gone, by composition rather than by a duplicated browser test.
 *
 * Both dialects: the status table is `system.ai_compute_status` on Postgres and
 * the flat `system_ai_compute_status` on SQLite, and SQLite has no DB-side
 * default for `updated_at` (it is a Drizzle `$defaultFn`), so the seed differs
 * per engine. The write path itself is dialect-sensitive — on SQLite the worker
 * is enqueued in-process, on Postgres a NOTIFY listener drives it — which is
 * exactly why the regression runs on both.
 */

const APP_NAME = 'ai-status-user-override-app'
const RECORD_ID = 1
const RECORDED_ERROR = 'provider unavailable'
const HAND_WRITTEN = 'A sentence the user wrote themselves.'

/**
 * Two `ai-summary` fields differing in NOTHING but `computeOn`.
 *
 * `sum_default` omits the property entirely rather than spelling `create`: four of the seven AI
 * types never declare it, so the fixture reproduces what those types ship.
 */
const overrideApp = {
  name: APP_NAME,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'body', type: 'long-text' },
        { name: 'sum_default', type: 'ai-summary', sourceFields: ['body'] },
        { name: 'sum_both', type: 'ai-summary', sourceFields: ['body'], computeOn: 'both' },
        // Never written by any test in this file — the untouched control.
        { name: 'sum_untouched', type: 'ai-summary', sourceFields: ['body'] },
      ],
    },
  ],
} as const

const SEEDED_SUMMARY = 'Baseline text that survived a refusal to refine.'

const articleRow = `INSERT INTO articles (id, body, sum_default, sum_both, sum_untouched) VALUES
  (${RECORD_ID}, 'A long article body.', '${SEEDED_SUMMARY}', '${SEEDED_SUMMARY}', '${SEEDED_SUMMARY}')`

/**
 * A `failed` status row per field, seeded directly so both fields start from the
 * identical observable state and no worker races the assertions.
 */
const failedStatusRows = (dialect: DatabaseDialect): string =>
  dialect === 'sqlite'
    ? `INSERT INTO system_ai_compute_status
         (app_id, table_name, record_id, field_name, status, attempt, error, updated_at) VALUES
         ('${APP_NAME}', 'articles', '${RECORD_ID}', 'sum_default',   'failed', 1, '${RECORDED_ERROR}', 1750000000000),
         ('${APP_NAME}', 'articles', '${RECORD_ID}', 'sum_both',      'failed', 1, '${RECORDED_ERROR}', 1750000000000),
         ('${APP_NAME}', 'articles', '${RECORD_ID}', 'sum_untouched', 'failed', 1, '${RECORDED_ERROR}', 1750000000000)`
    : `INSERT INTO system.ai_compute_status
         (app_id, table_name, record_id, field_name, status, attempt, error) VALUES
         ('${APP_NAME}', 'articles', '${RECORD_ID}', 'sum_default',   'failed', 1, '${RECORDED_ERROR}'),
         ('${APP_NAME}', 'articles', '${RECORD_ID}', 'sum_both',      'failed', 1, '${RECORDED_ERROR}'),
         ('${APP_NAME}', 'articles', '${RECORD_ID}', 'sum_untouched', 'failed', 1, '${RECORDED_ERROR}')`

/**
 * Re-seed ONE field back to `failed` mid-regression.
 *
 * The regression exercises `sum_both` twice — once through the batch path and
 * once through the single-record path — and the first of those clears it. Without
 * this reset the second step would poll for a `skipped` it inherited, and would
 * pass whether or not the single-record path does anything at all.
 */
const resetFieldToFailed = (dialect: DatabaseDialect, field: string): string =>
  dialect === 'sqlite'
    ? `UPDATE system_ai_compute_status
         SET status = 'failed', error = '${RECORDED_ERROR}', updated_at = 1750000000000
         WHERE app_id = '${APP_NAME}' AND table_name = 'articles'
           AND record_id = '${RECORD_ID}' AND field_name = '${field}'`
    : `UPDATE system.ai_compute_status
         SET status = 'failed', error = '${RECORDED_ERROR}'
         WHERE app_id = '${APP_NAME}' AND table_name = 'articles'
           AND record_id = '${RECORD_ID}' AND field_name = '${field}'`

const HAND_WRITTEN_AGAIN = 'A second sentence the user wrote themselves.'

interface FieldStatus {
  readonly status: string
  readonly error?: string
}

interface RecordBody {
  readonly fields: Record<string, unknown>
  readonly _aiCompute?: Record<string, FieldStatus>
}

const readRecord = async (request: APIRequestContext): Promise<RecordBody> => {
  const response = await request.get(`/api/tables/articles/records/${RECORD_ID}`)
  expect(response.status()).toBe(200)
  return (await response.json()) as RecordBody
}

/**
 * Poll one field until it reaches an expected status.
 *
 * The write-phase signal is fire-and-forget by design (it must never block the
 * HTTP response), so the status lands shortly AFTER the write returns 200.
 * Polling the explicit signal — never the stored value — is the only honest way
 * to observe it; a bare read straight after the PATCH races the detached write.
 */
const pollFieldStatus = async (
  request: APIRequestContext,
  field: string,
  until: readonly string[]
): Promise<FieldStatus> => {
  const deadline = Date.now() + (process.env.CI ? 15_000 : 8000)
  let lastSeen = 'absent'
  while (Date.now() < deadline) {
    const record = await readRecord(request)
    const status = record._aiCompute?.[field]
    if (status) {
      lastSeen = status.status
      if (until.includes(status.status)) return status
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(
    `pollFieldStatus: 'articles.${field}' never reached [${until.join(', ')}]. ` +
      `Last observed: '${lastSeen}'.`
  )
}

test.describe('US-TABLES-FIELD-TYPES-AI-AI-COMPUTE-REFINEMENT: user override clears a failed status', () => {
  test(
    'APP-TABLES-FIELD-AI-OVERRIDE-001: hand-writing a create-only AI column clears its failed status',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a field whose `computeOn` is left at its default, holding a
      // baseline that a failed refinement left behind
      await startServerWithSchema(overrideApp, { useAi: false })
      await createAuthenticatedUser()
      await executeQuery([articleRow])
      await executeQuery([failedStatusRows('postgres')])

      const before = await readRecord(request)
      expect(before._aiCompute?.sum_default?.status).toBe('failed')
      expect(before._aiCompute?.sum_default?.error).toBe(RECORDED_ERROR)

      // WHEN: the user replaces the value by hand
      const patch = await request.patch(`/api/tables/articles/records/${RECORD_ID}`, {
        data: { fields: { sum_default: HAND_WRITTEN } },
      })
      expect(patch.status()).toBe(200)

      // THEN: the status stops describing the value as a computed fallback.
      // `skipped` is the state that already means "a user edit is in the column";
      // `failed` here would assert something false about the user's own sentence.
      const status = await pollFieldStatus(request, 'sum_default', ['skipped'])
      expect(status.status).toBe('skipped')

      // AND: the recorded provider reason is gone with it — it explained a
      // fallback that is no longer on screen.
      expect(status.error).toBeUndefined()

      // AND: the user's value is what is actually stored (the clear is not a
      // side effect of the write being rejected or reverted).
      const after = await readRecord(request)
      expect(after.fields.sum_default).toBe(HAND_WRITTEN)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-OVERRIDE-002: the same edit on a computeOn:both column keeps clearing it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the sibling field, identical but for `computeOn: 'both'`
      await startServerWithSchema(overrideApp, { useAi: false })
      await createAuthenticatedUser()
      await executeQuery([articleRow])
      await executeQuery([failedStatusRows('postgres')])

      // WHEN: the user hand-writes it
      const patch = await request.patch(`/api/tables/articles/records/${RECORD_ID}`, {
        data: { fields: { sum_both: HAND_WRITTEN } },
      })
      expect(patch.status()).toBe(200)

      // THEN: it clears — the control proving one `computeOn` setting is not traded for another.
      const status = await pollFieldStatus(request, 'sum_both', ['skipped'])
      expect(status.error).toBeUndefined()
    }
  )

  test(
    'APP-TABLES-FIELD-AI-OVERRIDE-003: a write that does not touch the AI column leaves its failure intact',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: both fields failed
      await startServerWithSchema(overrideApp, { useAi: false })
      await createAuthenticatedUser()
      await executeQuery([articleRow])
      await executeQuery([failedStatusRows('postgres')])

      // WHEN: the user edits a DIFFERENT column and never supplies the AI one
      const patch = await request.patch(`/api/tables/articles/records/${RECORD_ID}`, {
        data: { fields: { body: 'A revised article body.' } },
      })
      expect(patch.status()).toBe(200)

      // AND: a second write hand-edits the sibling field, polled to `skipped`.
      // That is a happens-after barrier built from the mechanism under test
      // rather than a sleep: once the write-phase signal has demonstrably run to
      // completion for one field, reading the other is no longer a race.
      const barrier = await request.patch(`/api/tables/articles/records/${RECORD_ID}`, {
        data: { fields: { sum_both: HAND_WRITTEN } },
      })
      expect(barrier.status()).toBe(200)
      await pollFieldStatus(request, 'sum_both', ['skipped'])

      // THEN: the untouched field is STILL failed, error and all. This is the
      // control that stops "clear the status on every write" — which would
      // satisfy every other assertion in this file while deleting the signal the
      // whole feature exists to carry.
      const after = await readRecord(request)
      expect(after._aiCompute?.sum_default?.status).toBe('failed')
      expect(after._aiCompute?.sum_default?.error).toBe(RECORDED_ERROR)
      expect(after.fields.sum_default).toBe(SEEDED_SUMMARY)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-OVERRIDE-004: a batch write clears the status the same way a single one does',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: both fields failed
      await startServerWithSchema(overrideApp, { useAi: false })
      await createAuthenticatedUser()
      await executeQuery([articleRow])
      await executeQuery([failedStatusRows('postgres')])

      // WHEN: the SAME user edit arrives through the batch endpoint. The batch path signals its
      // write phase on its own.
      const patch = await request.patch('/api/tables/articles/records/batch', {
        data: { records: [{ id: RECORD_ID, fields: { sum_default: HAND_WRITTEN } }] },
      })
      expect(patch.status()).toBe(200)

      // THEN: the outcome is identical to the single-record path.
      const status = await pollFieldStatus(request, 'sum_default', ['skipped'])
      expect(status.error).toBeUndefined()
    }
  )

  // ── @regression — consolidated workflow, both engines ───────────────────────

  eachDialect('AI-compute user-override status workflow', (dialect) => {
    test(
      'APP-TABLES-FIELD-AI-OVERRIDE-REGRESSION: a hand-written AI value stops being reported as a failed fallback',
      { tag: ['@regression', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        await startServerWithSchema(overrideApp, { useAi: false, databaseEngine: dialect })
        await createAuthenticatedUser()
        await executeQuery([articleRow])
        await executeQuery([failedStatusRows(dialect)])

        await test.step('APP-TABLES-FIELD-AI-OVERRIDE-001: a create-only column clears on a hand edit', async () => {
          const before = await readRecord(request)
          expect(before._aiCompute?.sum_default?.status).toBe('failed')

          const patch = await request.patch(`/api/tables/articles/records/${RECORD_ID}`, {
            data: { fields: { sum_default: HAND_WRITTEN } },
          })
          expect(patch.status()).toBe(200)

          const status = await pollFieldStatus(request, 'sum_default', ['skipped'])
          expect(status.error).toBeUndefined()
        })

        await test.step('APP-TABLES-FIELD-AI-OVERRIDE-004: the batch path behaves identically', async () => {
          const patch = await request.patch('/api/tables/articles/records/batch', {
            data: { records: [{ id: RECORD_ID, fields: { sum_both: HAND_WRITTEN } }] },
          })
          expect(patch.status()).toBe(200)

          const status = await pollFieldStatus(request, 'sum_both', ['skipped'])
          expect(status.error).toBeUndefined()
        })

        await test.step('APP-TABLES-FIELD-AI-OVERRIDE-002: the single-record path clears a computeOn:both column too', async () => {
          // The batch step above already cleared `sum_both`, so re-fail it —
          // otherwise this step would poll for a `skipped` it inherited and
          // would pass even if the single-record path did nothing.
          await executeQuery([resetFieldToFailed(dialect, 'sum_both')])
          const reseeded = await readRecord(request)
          expect(reseeded._aiCompute?.sum_both?.status).toBe('failed')

          const patch = await request.patch(`/api/tables/articles/records/${RECORD_ID}`, {
            data: { fields: { sum_both: HAND_WRITTEN_AGAIN } },
          })
          expect(patch.status()).toBe(200)

          const status = await pollFieldStatus(request, 'sum_both', ['skipped'])
          expect(status.error).toBeUndefined()

          // The clear is not a side effect of the write being rejected.
          const after = await readRecord(request)
          expect(after.fields.sum_both).toBe(HAND_WRITTEN_AGAIN)
        })

        await test.step('APP-TABLES-FIELD-AI-OVERRIDE-003: a column nobody wrote keeps its failure', async () => {
          // Asserted LAST, after two polls have each observed a status land —
          // so the write-phase signal has demonstrably drained and this is a
          // real observation rather than a race that happens to read stale.
          //
          // `sum_untouched` is the honest control: no test in this file ever
          // supplies it, and its default `computeOn` means no update fires for
          // it either. `sum_both` would NOT serve — a `computeOn: 'both'` field
          // is marked `skipped` by any update that leaves its source fields
          // alone.
          const after = await readRecord(request)
          expect(after._aiCompute?.sum_untouched?.status).toBe('failed')
          expect(after._aiCompute?.sum_untouched?.error).toBe(RECORDED_ERROR)
          expect(after.fields.sum_untouched).toBe(SEEDED_SUMMARY)
        })
      }
    )
  })
})
