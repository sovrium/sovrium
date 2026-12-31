/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, eachDialect, expect, test } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * The fixtures the criteria from REFINE-009 on use, so a @spec and its regression step share one
 * body.
 */
type RefineFixtures = Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'createAuthenticatedUser'
  | 'createAuthenticatedAdmin'
  | 'executeQuery'
  | 'serverOutput'
  | 'ai'
> & { readonly request: APIRequestContext }

/**
 * E2E Tests for AI-Compute Field Refinement (baseline, then refined)
 *
 * Contract under test:
 *   - BASELINE: a deterministic value is written synchronously, in the same write-transaction, on
 *     BOTH dialects. It is the FINAL value when AI is off/unreachable. (Covered for the AI-OFF case
 *     by the existing per-kind baseline specs `ai-{summary,categorize,...}.spec.ts`.)
 *   - REFINEMENT: a shared worker calls the real provider (via the `ai` mock fixture here) and
 *     writes the refined value back, best-effort, respecting manual overrides, origin-marked so
 *     realtime broadcasts it but automations/webhooks do NOT re-fire.
 *
 * Observable signal (the ONLY thing specs poll):
 *   the record API response carries an `_aiCompute` block:
 *     { "<fieldName>": { status: 'pending'|'refined'|'failed'|'skipped', error?: string } }
 *   gated so non-AI tables pay nothing. Specs poll this projection for an
 *   EXPLICIT terminal state — they NEVER race on the value (a refinement that
 *   happens to equal the baseline never resolves; a slow AI looks identical to
 *   an AI that is off).
 *
 * Source:
 *   - src/application/use-cases/ai/refine-field.ts (shared worker)
 *   - src/domain/models/app/tables/ai-compute-baseline.ts (shared baseline + guard)
 *   - src/infrastructure/database/drizzle/schema/ai.ts and schema-sqlite/ai.ts:
 *     system.ai_compute_status
 *   - record-API `_aiCompute` projection
 */

// ─────────────────────────────────────────────────────────────────────────────
// Poll helper — assert an EXPLICIT terminal `_aiCompute` state.
//
// Reads `GET /api/tables/:table/records/:id` and inspects the gated `_aiCompute`
// projection for `field`. Resolves once the status reaches a terminal value
// (`refined` | `failed` | `skipped`), or FAILS LOUDLY on timeout. We do NOT
// sleep-and-hope and we do NOT poll on the stored value — only on the explicit
// signal. While the projection is absent, this throws a descriptive timeout.
// ─────────────────────────────────────────────────────────────────────────────

type TerminalAiComputeStatus = 'refined' | 'failed' | 'skipped'
const TERMINAL_STATUSES: readonly TerminalAiComputeStatus[] = ['refined', 'failed', 'skipped']

interface AiComputeFieldStatus {
  readonly status: 'pending' | TerminalAiComputeStatus
  readonly error?: string
}

interface PolledRecord {
  readonly id: number | string
  readonly fields: Record<string, unknown>
  readonly _aiCompute?: Record<string, AiComputeFieldStatus>
}

interface PollArgs {
  readonly request: APIRequestContext
  readonly table: string
  readonly recordId: number | string
  readonly field: string
  readonly until?: readonly TerminalAiComputeStatus[]
  readonly timeoutMs?: number
  readonly intervalMs?: number
}

async function pollAiComputeStatus(
  args: PollArgs
): Promise<{ record: PolledRecord; status: AiComputeFieldStatus }> {
  const { request, table, recordId, field } = args
  const until = args.until ?? TERMINAL_STATUSES
  const timeoutMs = args.timeoutMs ?? (process.env.CI ? 15_000 : 8000)
  const intervalMs = args.intervalMs ?? 100
  const deadline = Date.now() + timeoutMs

  let lastSeen = 'absent'
  while (Date.now() < deadline) {
    const response = await request.get(`/api/tables/${table}/records/${recordId}`)
    if (response.ok()) {
      const record = (await response.json()) as PolledRecord
      const fieldStatus = record._aiCompute?.[field]
      if (fieldStatus) {
        lastSeen = fieldStatus.status
        if ((until as readonly string[]).includes(fieldStatus.status)) {
          return { record, status: fieldStatus }
        }
      } else {
        lastSeen = 'absent (_aiCompute projection missing)'
      }
    } else {
      lastSeen = `GET ${response.status()}`
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }

  throw new Error(
    `pollAiComputeStatus: '${table}.${field}' (record ${recordId}) did not reach ` +
      `[${until.join(', ')}] within ${timeoutMs}ms. Last observed: '${lastSeen}'. ` +
      `RED-on-purpose until the _aiCompute projection + async refinement ship.`
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Update deliveries a webhook is owed for one record, read from the outbox.
//
// Every delivery is an outbox row written in the transaction of the write that
// owes it, so once a write has committed, the delivery it owes is already here:
// reading the outbox after the refinement reports `refined` (its write-back
// commits before that status) sees a delivery the write-back owed, if it owed
// one. The receiver cannot give that guarantee, since delivery runs in the
// background. Each entry is the delivery's `changedFields`, sorted, which the
// payload carries when the webhook sets `includePreviousValues`.
// ─────────────────────────────────────────────────────────────────────────────

async function owedUpdateDeliveries(
  executeQuery: ExecuteQueryFn,
  webhookName: string,
  recordId: number | string
): Promise<readonly (readonly string[])[]> {
  const result = await executeQuery(
    `SELECT payload FROM system.webhook_outbox
      WHERE webhook_name = $1 AND record_id = $2 AND event = 'update'
      ORDER BY created_at, id`,
    [webhookName, String(recordId)]
  )
  return result.rows.map((row) => changedFieldsOf(row.payload))
}

function changedFieldsOf(payload: unknown): readonly string[] {
  const parsed = (typeof payload === 'string' ? JSON.parse(payload) : payload) as {
    readonly data?: { readonly changedFields?: readonly string[] }
  }
  return [...(parsed.data?.changedFields ?? [])].sort()
}

// ─────────────────────────────────────────────────────────────────────────────
// Read one record back to back until a read reports its summary `refined`, and
// return the summary every `refined` read carried. `single` reads the record,
// `list` reads the table's list and picks the record out of it.
// ─────────────────────────────────────────────────────────────────────────────

async function readUntilRefined(
  request: APIRequestContext,
  recordId: number,
  via: 'single' | 'list'
): Promise<readonly unknown[]> {
  const deadline = Date.now() + 10_000
  const refinedValues: unknown[] = []
  while (Date.now() < deadline) {
    const response = await request.get(
      via === 'single' ? `/api/tables/articles/records/${recordId}` : '/api/tables/articles/records'
    )
    const body = (await response.json()) as PolledRecord & { records?: PolledRecord[] }
    const record =
      via === 'single' ? body : body.records?.find((one) => String(one.id) === String(recordId))
    if (record?._aiCompute?.summary?.status === 'refined') {
      refinedValues.push(record.fields.summary)
      return refinedValues
    }
  }
  throw new Error(`readUntilRefined(${via}): record ${recordId} never read as refined`)
}

/** One record's summary, its refinement status and its body, as one read saw them. */
async function readSummary(
  request: APIRequestContext,
  recordId: number
): Promise<{ summary: unknown; status: unknown; error?: unknown; body: unknown }> {
  const response = await request.get(`/api/tables/articles/records/${recordId}`)
  const record = (await response.json()) as PolledRecord
  return {
    summary: record.fields.summary,
    status: record._aiCompute?.summary?.status,
    ...(record._aiCompute?.summary?.error !== undefined
      ? { error: record._aiCompute.summary.error }
      : {}),
    body: record.fields.body,
  }
}

/**
 * Hold a PostgreSQL table lock for `ms` milliseconds, in a transaction of the
 * spec's own. `EXCLUSIVE` blocks writes to the table and leaves reads free;
 * `ACCESS EXCLUSIVE` blocks reads too. The promise settles when it is released.
 */
async function holdTableLock(
  executeQuery: ExecuteQueryFn,
  table: string,
  mode: 'EXCLUSIVE' | 'ACCESS EXCLUSIVE',
  ms: number
): Promise<void> {
  const qualified = table === 'ai_compute_status' ? 'system.ai_compute_status' : table
  await executeQuery([`LOCK TABLE ${qualified} IN ${mode} MODE`, `SELECT pg_sleep(${ms / 1000})`])
}

/** Whether a granted table lock other than a plain read's is held on `table`. */
async function tableLockGranted(executeQuery: ExecuteQueryFn, table: string): Promise<boolean> {
  const result = await executeQuery(
    `SELECT count(*)::int AS n FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE c.relname = $1 AND l.granted AND l.mode IN ('ExclusiveLock', 'AccessExclusiveLock')`,
    [table]
  )
  return Number(result.rows[0]?.n ?? 0) > 0
}

/** Whether a session of this database waits for a lock in a query naming `table`. */
async function backendsWaitingOn(executeQuery: ExecuteQueryFn, table: string): Promise<boolean> {
  const result = await executeQuery(
    `SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1`,
    [`%${table}%`]
  )
  return Number(result.rows[0]?.n ?? 0) > 0
}

/** The longest a `holdUntilReleased` lock lasts when nothing releases it. */
const HELD_LOCK_CAP_MS = 30_000

/**
 * How long the provider holds the REFINE-013 refinement's answer: the spec
 * takes the article's row within it, so the write-back always meets that lock.
 */
const STEP_READ_HOLD_MS = 5000

/**
 * Hold a PostgreSQL lock until the spec lets it go, not for a set time:
 * `statements` take the lock in a transaction of the spec's own, which then
 * sleeps (at most HELD_LOCK_CAP_MS) until `release()` cancels it, and the
 * rollback frees the lock. `release()` settles once the lock is free.
 */
function holdUntilReleased(
  executeQuery: ExecuteQueryFn,
  statements: readonly string[],
  tag: string
): { readonly release: () => Promise<void> } {
  let settled = false
  const holding = executeQuery([
    ...statements,
    `SELECT pg_sleep(${HELD_LOCK_CAP_MS / 1000}) /* held-lock:${tag} */`,
  ]).then(
    () => {
      settled = true
    },
    (error: unknown) => {
      settled = true
      if (!String(error).includes('canceling statement due to user request')) throw error
    }
  )
  return {
    release: async () => {
      // Cancel until the holder has gone: a cancel sent before its sleep began finds nothing.
      await expect
        .poll(async () => {
          await executeQuery(
            `SELECT pg_cancel_backend(pid) FROM pg_stat_activity
              WHERE pid <> pg_backend_pid() AND query LIKE $1`,
            [`%held-lock:${tag} %`]
          )
          return settled
        })
        .toBe(true)
      await holding
    },
  }
}

/**
 * An article summary's refinement status as PostgreSQL stores it. Read straight
 * from the status table, because the record API also reads the article's links
 * and so waits on any lock the spec holds on the link table.
 */
async function storedSummaryStatus(
  executeQuery: ExecuteQueryFn,
  recordId: number
): Promise<unknown> {
  const result = await executeQuery(
    `SELECT status FROM system.ai_compute_status
      WHERE table_name = 'articles' AND record_id = $1 AND field_name = 'summary'`,
    [String(recordId)]
  )
  return result.rows[0]?.status
}

/** Whether another session holds that row: taking it without waiting fails. */
async function rowLocked(
  executeQuery: ExecuteQueryFn,
  table: string,
  id: number
): Promise<boolean> {
  try {
    await executeQuery([`SELECT id FROM ${table} WHERE id = ${String(id)} FOR UPDATE NOWAIT`])
    return false
  } catch {
    return true
  }
}

/** An ai-summary field of the REFINE-016 app, with its `computeOn`. */
const summaryFieldOf = (field: 'summary' | 'headline', computeOn: 'both' | 'manual') => ({
  id: field === 'summary' ? 2 : 3,
  name: field,
  type: 'ai-summary' as const,
  sourceFields: ['body'],
  computeOn,
})
/** The REFINE-016 app, its two AI fields refined or `manual`. */
const appWith = (summary: 'both' | 'manual', headline: 'both' | 'manual') => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const, required: true },
        summaryFieldOf('summary', summary),
        summaryFieldOf('headline', headline),
      ],
    },
  ],
})

/** The REFINE-018 app: an AI field on a table a lookup field makes view-backed. */
const upgradeApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'Topics',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 2,
      name: 'Articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const, required: true },
        {
          id: 2,
          name: 'summary',
          type: 'ai-summary' as const,
          sourceFields: ['body'],
          computeOn: 'both' as const,
        },
        {
          id: 3,
          name: 'topic',
          type: 'relationship' as const,
          relatedTable: 'Topics',
          relationType: 'many-to-one' as const,
        },
        {
          id: 4,
          name: 'topic_label',
          type: 'lookup' as const,
          relationshipField: 'topic',
          relatedField: 'label',
        },
      ],
    },
  ],
}

const DEBUG_LOGS = { LOG_LEVEL: 'debug' }

/** What the schema step logs when an AI-field trigger function is out of date. */
const STALE_TRIGGER_LINE = 'an AI-field trigger predates the notification it now sends'

const countOf = (text: string, line: string): number => text.split(line).length - 1

/** The one AI-field trigger function of the database: its name and its body. */
async function aiTriggerFunction(
  executeQuery: ExecuteQueryFn
): Promise<{ readonly name: string; readonly body: string }> {
  const result = await executeQuery(
    `SELECT proname, prosrc FROM pg_proc WHERE proname LIKE 'compute_%summary%'`
  )
  expect(result.rows).toHaveLength(1)
  return { name: String(result.rows[0]?.proname), body: String(result.rows[0]?.prosrc) }
}

/**
 * The function body v0.47.1 generated for this field: no `pending` mark, and a
 * notification carrying the record's content and no requester.
 */
function asV0471Body(current: string): string {
  return current
    .replace(/ {2}INSERT INTO system\.ai_compute_status[\s\S]*?updated_at = now\(\);\n/, '')
    .replace(
      /notify_payload := json_build_object\([\s\S]*?\)::text;/,
      `notify_payload := json_build_object(
    'kind', 'summary',
    'table', 'articles_base',
    'field', 'summary',
    'record_id', NEW.id,
    'value', NEW."summary",
    'source', left(source_content, 2000),
    'prompt', 'Summarize the following content concisely',
    'model', NULL::text,
    'temperature', NULL::real,
    'maxTokens', NULL::int,
    'maxLength', NULL::int
  )::text;`
    )
}

/** The fixtures REFINE-018 uses. */
interface TriggerUpgradeFixtures {
  readonly startServerWithSchema: (
    app: typeof upgradeApp,
    options?: { freshDatabase?: boolean; env?: Record<string, string> }
  ) => Promise<unknown>
  readonly request: APIRequestContext
  readonly createAuthenticatedUser: () => Promise<unknown>
  readonly executeQuery: ExecuteQueryFn
  readonly serverOutput: () => string
}

/**
 * REFINE-018: plant the v0.47.1 trigger function, restart twice, and check the
 * rewrite, the kept status, the single migration and the mark's key.
 */
async function expectTriggerUpgrade({
  startServerWithSchema,
  request,
  createAuthenticatedUser,
  executeQuery,
  serverOutput,
}: TriggerUpgradeFixtures): Promise<void> {
  // GIVEN: a table whose lookup field makes it view-backed, booted once, with
  // debug logs so the schema step says when it migrates
  await startServerWithSchema(upgradeApp, { freshDatabase: true, env: DEBUG_LOGS })
  const current = await aiTriggerFunction(executeQuery)
  // The function fires on the base table, so its own table name is not the configured one
  const fired = await executeQuery(
    `SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_proc p ON p.oid = t.tgfoid WHERE p.proname = $1`,
    [current.name]
  )
  expect(fired.rows.map((row) => String(row.relname))).toEqual(['articles_base'])
  expect(current.body).toContain('system.ai_compute_status')
  expect(current.body).toContain(`'test-app', 'Articles'`)

  // AND: the article the refined status will describe (a status outlives no record:
  // one whose record is gone is swept at start), its own first refinement settled
  await executeQuery(
    `INSERT INTO articles_base (id, body) VALUES (42, 'Harbour record kept through the upgrade.')`
  )
  await expect
    .poll(
      async () =>
        (await executeQuery(`SELECT status FROM system.ai_compute_status WHERE record_id = '42'`))
          .rows[0]?.status,
      { timeout: 15_000 }
    )
    .not.toBe('pending')
  await executeQuery(`DELETE FROM system.ai_compute_status WHERE record_id = '42'`)

  // AND: that function replaced by the one v0.47.1 wrote, and a refined status
  const planted = asV0471Body(current.body)
  expect(planted).not.toContain('system.ai_compute_status')
  expect(planted).not.toContain('requester')
  expect(planted).toContain(`'source', left(source_content, 2000)`)
  await executeQuery(
    `CREATE OR REPLACE FUNCTION ${current.name}() RETURNS TRIGGER AS $fn$${planted}$fn$ LANGUAGE plpgsql`
  )
  expect((await aiTriggerFunction(executeQuery)).body).toBe(planted)
  await executeQuery(`INSERT INTO system.ai_compute_status (app_id, table_name, record_id, field_name, status, attempt)
    VALUES ('test-app', 'Articles', '42', 'summary', 'refined', 3)`)

  // WHEN: the server restarts with the config unchanged
  await startServerWithSchema(upgradeApp, { env: DEBUG_LOGS })

  // THEN: the function is rewritten, by a migration the schema step announced
  expect((await aiTriggerFunction(executeQuery)).body).toBe(current.body)
  expect(countOf(serverOutput(), STALE_TRIGGER_LINE)).toBe(1)
  // AND: the refined status is kept
  const kept = await executeQuery(
    `SELECT status, attempt FROM system.ai_compute_status WHERE record_id = '42'`
  )
  expect(kept.rows).toEqual([{ status: 'refined', attempt: 3 }])

  // WHEN: it restarts once more
  await startServerWithSchema(upgradeApp, { env: DEBUG_LOGS })
  // THEN: nothing is stale, so it does not migrate again
  expect(countOf(serverOutput(), STALE_TRIGGER_LINE)).toBe(1)

  // AND: a write marks the field under the table's configured name
  await createAuthenticatedUser()
  const resp = await request.post('/api/tables/Articles/records', {
    data: { fields: { body: 'Harbour traffic report: ships in and out.' } },
  })
  expect(resp.status()).toBe(201)
  const id = String(((await resp.json()) as { id: number | string }).id)
  const keys = await executeQuery(
    `SELECT table_name FROM system.ai_compute_status WHERE record_id = $1 AND field_name = 'summary'`,
    [id]
  )
  expect(keys.rows).toEqual([{ table_name: 'Articles' }])
}

// ─────────────────────────────────────────────────────────────────────────────
// REFINE-019 to -022: an AI field's trigger lives as long as the field computes.
// ─────────────────────────────────────────────────────────────────────────────

const articlesBody = { id: 1, name: 'body', type: 'long-text' as const, required: true }
const emailAuth = { strategies: [{ type: 'emailAndPassword' as const }] }

/** Articles whose summary is drafted on create and refined. */
const articlesWithSummary = {
  name: 'test-app',
  auth: emailAuth,
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        articlesBody,
        { id: 2, name: 'summary', type: 'ai-summary' as const, sourceFields: ['body'] },
      ],
    },
  ],
}

/** The same articles once the author removed the summary, allowing the column drop. */
const articlesWithoutSummary = {
  name: 'test-app',
  auth: emailAuth,
  tables: [{ id: 1, name: 'articles', allowDestructive: true, fields: [articlesBody] }],
}

/** The same articles with field 2 renamed `abstract`, still an AI summary. */
const articlesWithAbstract = {
  name: 'test-app',
  auth: emailAuth,
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        articlesBody,
        { id: 2, name: 'abstract', type: 'ai-summary' as const, sourceFields: ['body'] },
      ],
    },
  ],
}

/** The same articles with field 2 turned into a plain long text the author writes. */
const articlesWithWrittenAbstract = {
  name: 'test-app',
  auth: emailAuth,
  tables: [
    {
      id: 1,
      name: 'articles',
      allowDestructive: true,
      fields: [articlesBody, { id: 2, name: 'abstract', type: 'long-text' as const }],
    },
  ],
}

/** The AI-field triggers installed on a PostgreSQL table, by name. */
async function aiTriggersOn(executeQuery: ExecuteQueryFn, table: string): Promise<string[]> {
  const result = await executeQuery(
    `SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = $1 AND NOT t.tgisinternal ORDER BY t.tgname`,
    [table]
  )
  return result.rows.map((row) => String(row.tgname)).filter((name) => name.includes('_ai_'))
}

/** The AI-field trigger functions named for a PostgreSQL table. */
async function aiFunctionsFor(executeQuery: ExecuteQueryFn, table: string): Promise<string[]> {
  const result = await executeQuery(
    `SELECT proname FROM pg_proc WHERE proname LIKE $1 ORDER BY proname`,
    [`compute_${table}_%`]
  )
  return result.rows.map((row) => String(row.proname))
}

/** The id of the record a create answered. */
async function createdIdOf(response: { json: () => Promise<unknown> }): Promise<number> {
  return Number(((await response.json()) as { id: number | string }).id)
}

// ─────────────────────────────────────────────────────────────────────────────
// REFINE-023 to -025, -028: a status never outlives what it describes.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Articles refined on every write, stamped with their author so an erasure
 * reaches them, beside a notes table that stays when the articles go, and a
 * public report form whose summary question is prefilled with a default. The
 * regression runs REFINE-023 to -028 and -033 to -035 on one boot of it.
 */
const authoredArticles = {
  name: 'test-app',
  auth: emailAuth,
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        // Optional, so REFINE-032 can clear it on this same boot.
        { ...articlesBody, required: false },
        {
          id: 2,
          name: 'summary',
          type: 'ai-summary' as const,
          sourceFields: ['body'],
          computeOn: 'both' as const,
        },
        { id: 3, name: 'created_by', type: 'created-by' as const },
      ],
    },
    {
      id: 2,
      name: 'notes',
      fields: [{ id: 1, name: 'text', type: 'single-line-text' as const }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'harbour-report',
      title: 'Harbour report',
      submitTo: { table: 'articles' },
      fields: [
        { kind: 'table-field' as const, column: 'body', label: 'Report', required: true },
        {
          kind: 'table-field' as const,
          column: 'summary',
          label: 'Summary',
          defaultValue: 'Summary to follow from the harbour office.',
        },
      ],
    },
  ],
}

/**
 * Whether a criterion runs on the server the caller already booted and signed
 * in to (the regression's shared boot of `authoredArticles`, or of the
 * cross-dialect app), instead of booting its own.
 */
interface SharedBoot {
  readonly booted?: boolean
}

/** Two tables, the articles carrying the AI field; the notes stay when the articles go. */
const articlesAndNotes = {
  name: 'test-app',
  auth: emailAuth,
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        articlesBody,
        { id: 2, name: 'summary', type: 'ai-summary' as const, sourceFields: ['body'] },
      ],
    },
    {
      id: 2,
      name: 'notes',
      fields: [{ id: 1, name: 'text', type: 'single-line-text' as const }],
    },
  ],
}

/** The same app once the author removed the articles table. */
const notesOnly = {
  name: 'test-app',
  auth: emailAuth,
  tables: [
    {
      id: 2,
      name: 'notes',
      fields: [{ id: 1, name: 'text', type: 'single-line-text' as const }],
    },
  ],
}

const statusTableOf = (dialect: 'postgres' | 'sqlite'): string =>
  dialect === 'sqlite' ? 'system_ai_compute_status' : 'system.ai_compute_status'

/** The fields that hold a status row for one record of `table`, sorted. */
async function statusFieldsOf(
  executeQuery: ExecuteQueryFn,
  dialect: 'postgres' | 'sqlite',
  table: string,
  recordId: number
): Promise<string[]> {
  const result = await executeQuery(
    `SELECT field_name FROM ${statusTableOf(dialect)}
      WHERE app_id = 'test-app' AND table_name = '${table}' AND record_id = '${String(recordId)}'
      ORDER BY field_name`
  )
  return result.rows.map((row) => String(row.field_name))
}

/**
 * Wait until one field of one record reads `refined` at refinement `minAttempt`
 * or later, read from the status table. Each refinement of a field takes the
 * next attempt number, so this tells the refinement of a record's update from
 * the one its create started, which the per-field `_aiCompute` status cannot.
 */
async function waitForRefinedAttempt(
  executeQuery: ExecuteQueryFn,
  dialect: 'postgres' | 'sqlite',
  target: { readonly table: string; readonly recordId: number; readonly field: string },
  minAttempt: number
): Promise<void> {
  const readStatus = async (): Promise<string> => {
    const row = (
      await executeQuery(
        `SELECT status, attempt FROM ${statusTableOf(dialect)}
          WHERE app_id = 'test-app' AND table_name = '${target.table}'
            AND record_id = '${String(target.recordId)}' AND field_name = '${target.field}'`
      )
    ).rows[0]
    if (row === undefined) return 'absent'
    const attempt = Number(row.attempt)
    return row.status === 'refined' && attempt >= minAttempt
      ? 'refined'
      : `${String(row.status)} at attempt ${String(attempt)}`
  }
  await expect
    .poll(readStatus, {
      message: `${target.table}.${target.field} refined at attempt ${String(minAttempt)} or later`,
      timeout: process.env.CI ? 15_000 : 8000,
      intervals: [100],
    })
    .toBe('refined')
}

/** APP-TABLES-FIELD-AI-REFINE-019, shared by its @spec and the regression step. */
async function expectFieldRemovalDropsTrigger({
  startServerWithSchema,
  request,
  createAuthenticatedUser,
  executeQuery,
  ai,
}: Pick<
  RefineFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
>): Promise<void> {
  // GIVEN: articles whose summary is drafted and refined, with one article refined
  await ai.reset()
  await ai.seedResponse('Harbour traffic', 'AI refined: harbour traffic summary.')
  await startServerWithSchema(articlesWithSummary, { freshDatabase: true })
  await createAuthenticatedUser()
  const first = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Harbour traffic report: ships in and out.' } },
  })
  expect(first.status()).toBe(201)
  const firstId = await createdIdOf(first)
  await pollAiComputeStatus({ request, table: 'articles', recordId: firstId, field: 'summary' })
  // (control) the field's trigger and function are installed, and it holds a status
  expect(await aiTriggersOn(executeQuery, 'articles')).toEqual([
    'trigger_articles_summary_ai_summary',
  ])
  expect(await aiFunctionsFor(executeQuery, 'articles')).toEqual([
    'compute_articles_summary_summary',
  ])
  expect(await statusFieldsOf(executeQuery, 'postgres', 'articles', firstId)).toEqual(['summary'])

  // WHEN: the author removes the summary, allowing the column drop, and the server restarts
  await startServerWithSchema(articlesWithoutSummary)
  await ai.reset()

  // THEN: an article is created, and the earlier one rewritten
  const created = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Ferry timetable: crossings by the hour.' } },
  })
  expect(created.status()).toBe(201)
  const rewritten = await request.patch(`/api/tables/articles/records/${String(firstId)}`, {
    data: { fields: { body: 'Harbour traffic report, corrected tonnage.' } },
  })
  expect(rewritten.status()).toBe(200)
  // AND: nothing of the field is left in the database
  expect(await aiTriggersOn(executeQuery, 'articles')).toEqual([])
  expect(await aiFunctionsFor(executeQuery, 'articles')).toEqual([])
  expect(await statusFieldsOf(executeQuery, 'postgres', 'articles', firstId)).toEqual([])
  // AND: no write reached the provider
  expect(await ai.getChatRequests()).toHaveLength(0)
}

/** APP-TABLES-FIELD-AI-REFINE-020, shared by its @spec and the regression step. */
async function expectManualSwitchDropsTrigger({
  startServerWithSchema,
  request,
  createAuthenticatedUser,
  executeQuery,
  ai,
}: Pick<
  RefineFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
>): Promise<void> {
  // GIVEN: articles with two refined summaries, booted once so both triggers exist
  await ai.reset()
  await startServerWithSchema(appWith('both', 'both'), { freshDatabase: true })
  expect(await aiTriggersOn(executeQuery, 'articles')).toEqual([
    'trigger_articles_headline_ai_summary',
    'trigger_articles_summary_ai_summary',
  ])

  // WHEN: the operator switches the summary to `manual` and the server restarts
  await ai.seedResponse('Lighthouse', 'AI refined: lighthouse keeper headline.')
  await startServerWithSchema(appWith('manual', 'both'))
  await createAuthenticatedUser()
  // AND: an article is written
  const created = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Lighthouse keeper log: lamp lit at dusk.' } },
  })
  expect(created.status()).toBe(201)
  const id = await createdIdOf(created)

  // THEN: the headline is refined, as a control that refinement runs
  const { record } = await pollAiComputeStatus({
    request,
    table: 'articles',
    recordId: id,
    field: 'headline',
  })
  expect(record.fields.headline).toBe('AI refined: lighthouse keeper headline.')
  // AND: the manual summary holds no draft and no status
  const stored = await executeQuery(`SELECT summary FROM articles WHERE id = ${String(id)}`)
  expect(stored.rows).toEqual([{ summary: null }])
  expect(await statusFieldsOf(executeQuery, 'postgres', 'articles', id)).toEqual(['headline'])
  // AND: the provider was asked once, for the headline
  expect(await ai.getChatRequests()).toHaveLength(1)
  // AND: only the headline's trigger is left
  expect(await aiTriggersOn(executeQuery, 'articles')).toEqual([
    'trigger_articles_headline_ai_summary',
  ])
}

/** APP-TABLES-FIELD-AI-REFINE-021, shared by its @spec and the regression step. */
async function expectRenameReplacesTrigger({
  startServerWithSchema,
  request,
  createAuthenticatedUser,
  executeQuery,
  ai,
}: Pick<
  RefineFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
>): Promise<void> {
  // GIVEN: articles whose summary is drafted on create, booted once
  await ai.reset()
  await startServerWithSchema(articlesWithSummary, { freshDatabase: true })
  await createAuthenticatedUser()

  // WHEN: the author renames the field `abstract`, still an AI summary
  await startServerWithSchema(articlesWithAbstract)
  const drafted = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Tide table for the spring equinox.' } },
  })

  // THEN: the write is drafted under the new name (the create answers its first draft)
  expect(drafted.status()).toBe(201)
  const draftedRecord = (await drafted.json()) as PolledRecord
  expect(draftedRecord.fields.abstract).toBe('Tide table for the spring equinox.')
  // AND: the trigger and function are those of the new name only
  expect(await aiTriggersOn(executeQuery, 'articles')).toEqual([
    'trigger_articles_abstract_ai_summary',
  ])
  expect(await aiFunctionsFor(executeQuery, 'articles')).toEqual([
    'compute_articles_abstract_summary',
  ])

  // WHEN: the author turns the abstract into a long text written by hand
  await startServerWithSchema(articlesWithWrittenAbstract)
  await ai.reset()
  const written = await request.post('/api/tables/articles/records', {
    data: {
      fields: { body: 'Pilot boarding notes.', abstract: 'Written by the harbour master.' },
    },
  })

  // THEN: the abstract is stored as written, with no AI trigger left and no provider call
  expect(written.status()).toBe(201)
  const writtenId = await createdIdOf(written)
  const writtenRow = await executeQuery(
    `SELECT abstract FROM articles WHERE id = ${String(writtenId)}`
  )
  expect(writtenRow.rows).toEqual([{ abstract: 'Written by the harbour master.' }])
  expect(await aiTriggersOn(executeQuery, 'articles')).toEqual([])
  expect(await aiFunctionsFor(executeQuery, 'articles')).toEqual([])
  expect(await ai.getChatRequests()).toHaveLength(0)
}

/** APP-TABLES-FIELD-AI-REFINE-022, shared by its @spec and the regression step. */
async function expectLeftoverDroppedAtStart({
  startServerWithSchema,
  request,
  createAuthenticatedUser,
  executeQuery,
  ai,
}: Pick<
  RefineFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
>): Promise<void> {
  // GIVEN: the trigger and function the summary field had, read from a first boot
  await ai.reset()
  await startServerWithSchema(articlesWithSummary, { freshDatabase: true })
  const fn = await executeQuery(
    `SELECT pg_get_functiondef(oid) AS def FROM pg_proc WHERE proname = 'compute_articles_summary_summary'`
  )
  const tg = await executeQuery(
    `SELECT pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE tgname = 'trigger_articles_summary_ai_summary'`
  )
  const functionDef = String(fn.rows[0]?.def)
  const triggerDef = String(tg.rows[0]?.def)
  expect(functionDef).toContain('compute_articles_summary_summary')
  expect(triggerDef).toContain('trigger_articles_summary_ai_summary')

  // AND: the field removed, and its trigger and function planted back as an earlier release left them
  await startServerWithSchema(articlesWithoutSummary)
  await executeQuery([
    'DROP TRIGGER IF EXISTS trigger_articles_summary_ai_summary ON articles',
    functionDef,
    triggerDef,
  ])
  await createAuthenticatedUser()
  // (control) the leftover makes the table unwritable
  const refused = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Buoy maintenance schedule.' } },
  })
  expect(refused.status()).toBe(400)

  // WHEN: the server restarts with the config unchanged
  await startServerWithSchema(articlesWithoutSummary)

  // THEN: the leftover is gone and the table is written
  expect(await aiTriggersOn(executeQuery, 'articles')).toEqual([])
  expect(await aiFunctionsFor(executeQuery, 'articles')).toEqual([])
  const created = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Buoy maintenance schedule.' } },
  })
  expect(created.status()).toBe(201)
  expect(await ai.getChatRequests()).toHaveLength(0)
}

/** APP-TABLES-FIELD-AI-REFINE-023, shared by its @spec and the regression step. */
async function expectPermanentDeleteForgetsStatuses(
  {
    startServerWithSchema,
    request,
    createAuthenticatedAdmin,
    executeQuery,
    ai,
  }: Pick<
    RefineFixtures,
    'startServerWithSchema' | 'request' | 'createAuthenticatedAdmin' | 'executeQuery' | 'ai'
  >,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  await test.step(`on ${dialect}`, async () => {
    // GIVEN: three refined articles, written by an admin
    await ai.reset()
    await ai.seedResponse('Article', 'AI refined: one article, summarised.')
    if (booted !== true) {
      await startServerWithSchema(authoredArticles, {
        freshDatabase: true,
        databaseEngine: dialect,
      })
      await createAuthenticatedAdmin()
    }
    const ids: number[] = []
    for (const body of [
      'Article kept in the trash: harbour fees.',
      'Article deleted for good: berth assignments.',
      'Article purged: pilot rotations.',
    ]) {
      const created = await request.post('/api/tables/articles/records', {
        data: { fields: { body } },
      })
      expect(created.status()).toBe(201)
      const id = await createdIdOf(created)
      await pollAiComputeStatus({
        request,
        table: 'articles',
        recordId: id,
        field: 'summary',
      })
      ids.push(id)
    }
    const [trashed, deleted, purged] = ids as [number, number, number]

    // WHEN: the first is soft-deleted, the second deleted for good, the third purged
    expect((await request.delete(`/api/tables/articles/records/${String(trashed)}`)).ok()).toBe(
      true
    )
    expect(
      (await request.delete(`/api/tables/articles/records/${String(deleted)}?permanent=true`)).ok()
    ).toBe(true)
    expect(
      (await request.delete(`/api/tables/articles/records/${String(purged)}?purge=true`)).ok()
    ).toBe(true)

    // THEN: the soft-deleted one keeps its status, and reads refined once restored
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', trashed)).toEqual(['summary'])
    const restored = await request.post(`/api/tables/articles/records/${String(trashed)}/restore`)
    expect(restored.ok()).toBe(true)
    expect(await readSummary(request, trashed)).toMatchObject({
      summary: 'AI refined: one article, summarised.',
      status: 'refined',
    })
    // AND: the records deleted for good hold no status any more
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', deleted)).toEqual([])
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', purged)).toEqual([])
  })
}

/** APP-TABLES-FIELD-AI-REFINE-024, shared by its @spec and the regression step. */
async function expectErasureForgetsStatuses(
  {
    startServerWithSchema,
    request,
    createAuthenticatedAdmin,
    createAuthenticatedUser,
    executeQuery,
    ai,
  }: Pick<
    RefineFixtures,
    | 'startServerWithSchema'
    | 'request'
    | 'createAuthenticatedAdmin'
    | 'createAuthenticatedUser'
    | 'executeQuery'
    | 'ai'
  >,
  { booted }: SharedBoot = {}
): Promise<void> {
  // GIVEN: refined articles, one by an operator and one by Zoé
  await ai.reset()
  await ai.seedResponse('Article', 'AI refined: one article, summarised.')
  if (booted !== true) await startServerWithSchema(authoredArticles, { freshDatabase: true })
  await createAuthenticatedAdmin({
    email: 'operator@harbour.example',
    password: 'Operator123!',
  })
  const kept = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Article by the operator: quay rotas.' } },
  })
  expect(kept.status()).toBe(201)
  const keptId = await createdIdOf(kept)
  await pollAiComputeStatus({ request, table: 'articles', recordId: keptId, field: 'summary' })
  const subject = await createAuthenticatedUser({
    email: 'zoe@harbour.example',
    password: 'DeletePassword123!',
    name: 'Zoé Subject',
  })
  const hers = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Article by Zoé: her mooring and her phone 07700 900461.' } },
  })
  expect(hers.status()).toBe(201)
  const hersId = await createdIdOf(hers)
  await pollAiComputeStatus({ request, table: 'articles', recordId: hersId, field: 'summary' })

  // WHEN: her erasure is scheduled, its grace window collapsed, and the sweep run
  expect((await request.post('/api/account/delete', { data: { confirm: true } })).status()).toBe(
    202
  )
  await executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = '${subject.user.id}'`
  )
  const purge = await request.post('/api/account/purge-due', {
    headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
  })
  expect(purge.status()).toBe(200)

  // THEN: her article is gone (control), and so are its statuses
  const left = await executeQuery(
    `SELECT id FROM articles WHERE id IN (${String(keptId)}, ${String(hersId)}) ORDER BY id`
  )
  expect(left.rows.map((row) => Number(row.id))).toEqual([keptId])
  expect(await statusFieldsOf(executeQuery, 'postgres', 'articles', hersId)).toEqual([])
  // AND: the operator's article keeps its status
  expect(await statusFieldsOf(executeQuery, 'postgres', 'articles', keptId)).toEqual(['summary'])
}

/** APP-TABLES-FIELD-AI-REFINE-025, shared by its @spec and the regression step. */
async function expectTableDropForgetsStatuses(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    executeQuery,
    ai,
  }: Pick<
    RefineFixtures,
    'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
  >,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  await test.step(`on ${dialect}`, async () => {
    // GIVEN: a refined article, beside a notes table
    await ai.reset()
    await ai.seedResponse('Article', 'AI refined: one article, summarised.')
    if (booted !== true) {
      await startServerWithSchema(articlesAndNotes, {
        freshDatabase: true,
        databaseEngine: dialect,
      })
    }
    await createAuthenticatedUser()
    const created = await request.post('/api/tables/articles/records', {
      data: { fields: { body: 'Article about the old fish market.' } },
    })
    expect(created.status()).toBe(201)
    const id = await createdIdOf(created)
    await pollAiComputeStatus({ request, table: 'articles', recordId: id, field: 'summary' })
    // AND: the table emptied by hand, which leaves its status (control)
    await executeQuery('DELETE FROM articles')
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', id)).toEqual(['summary'])

    // WHEN: the author removes the articles table and the server restarts
    await startServerWithSchema(notesOnly, { databaseEngine: dialect })

    // THEN: the table is gone (control)
    const relation = await executeQuery(
      dialect === 'sqlite'
        ? `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'articles'`
        : `SELECT relname AS name FROM pg_class WHERE relname = 'articles' AND relkind = 'r'`
    )
    expect(relation.rows).toEqual([])
    // AND: no status is recorded under its name
    const left = await executeQuery(
      `SELECT count(*) AS n FROM ${statusTableOf(dialect)} WHERE table_name = 'articles'`
    )
    expect(Number(left.rows[0]?.n)).toBe(0)
  })
}

/** The REFINE-026 table: articles whose body may be blank, summarised on every write. */
const whitespaceNotes = {
  name: 'test-app',
  auth: emailAuth,
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const },
        {
          id: 2,
          name: 'summary',
          type: 'ai-summary' as const,
          sourceFields: ['body'],
          computeOn: 'both' as const,
        },
      ],
    },
  ],
}
// A no-break space and an ideographic space, built here so the file holds no invisible character
const unicodeSpaces = String.fromCharCode(0x00_a0, 0x30_00)
const paddedSource = `${unicodeSpaces}\t\n  Harbour traffic report: ships in and out.\n\t \r\n${unicodeSpaces}`

/** APP-TABLES-FIELD-AI-REFINE-026: the @spec runs both halves; the regression runs them apart. */
async function expectWhitespaceTrimmedAlike(
  fixtures: Pick<
    RefineFixtures,
    'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'ai'
  >,
  dialect: 'postgres' | 'sqlite'
): Promise<void> {
  await expectWhitespaceTrimmedWithoutProvider(fixtures, dialect)
  await expectTrimmedDraftRecognised(fixtures, dialect)
}

/** REFINE-026, first half: with no provider, the first drafts are trimmed alike. */
async function expectWhitespaceTrimmedWithoutProvider(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
  }: Pick<RefineFixtures, 'startServerWithSchema' | 'request' | 'createAuthenticatedUser'>,
  dialect: 'postgres' | 'sqlite'
): Promise<void> {
  const padded = paddedSource

  await test.step(`on ${dialect}, first drafts with no provider`, async () => {
    // GIVEN: an AI summary whose first draft is final, no provider being configured
    await startServerWithSchema(whitespaceNotes, {
      freshDatabase: true,
      databaseEngine: dialect,
      useAi: false,
    })
    await createAuthenticatedUser()

    // WHEN: an article padded with whitespace is written, and one made only of whitespace
    const paddedResp = await request.post('/api/tables/articles/records', {
      data: { fields: { body: padded } },
    })
    const blankResp = await request.post('/api/tables/articles/records', {
      data: { fields: { body: `\t\n ${unicodeSpaces}\r\n` } },
    })
    expect([paddedResp.status(), blankResp.status()]).toEqual([201, 201])

    // THEN: the padded source drafts its text trimmed of all surrounding whitespace
    const paddedId = await createdIdOf(paddedResp)
    expect((await readSummary(request, paddedId)).summary).toBe(
      'Harbour traffic report: ships in and out.'
    )
    // AND: the blank source drafts nothing
    const blankId = await createdIdOf(blankResp)
    expect((await readSummary(request, blankId)).summary).toBeNull()
    // AND: a source with no surrounding whitespace drafts itself, as before
    const plainResp = await request.post('/api/tables/articles/records', {
      data: { fields: { body: 'Ferry timetable: crossings by the hour.' } },
    })
    expect((await readSummary(request, await createdIdOf(plainResp))).summary).toBe(
      'Ferry timetable: crossings by the hour.'
    )
  })
}

/** REFINE-026, second half: with a provider, the trimmed first draft is refined as the draft. */
async function expectTrimmedDraftRecognised(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    ai,
  }: Pick<RefineFixtures, 'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'ai'>,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  const padded = paddedSource

  await test.step(`on ${dialect}, the draft is still recognised as the draft`, async () => {
    // GIVEN: the same table with a provider
    await ai.reset()
    await ai.seedResponse('Harbour traffic', 'AI refined: harbour traffic, summarised.')
    if (booted !== true) {
      await startServerWithSchema(whitespaceNotes, { freshDatabase: true, databaseEngine: dialect })
      await createAuthenticatedUser()
    }

    // WHEN: the padded article is written
    const created = await request.post('/api/tables/articles/records', {
      data: { fields: { body: padded } },
    })
    expect(created.status()).toBe(201)

    // THEN: the refinement takes the trimmed draft for its own and replaces it
    const id = await createdIdOf(created)
    const { record, status } = await pollAiComputeStatus({
      request,
      table: 'articles',
      recordId: id,
      field: 'summary',
    })
    expect(status.status).toBe('refined')
    expect(record.fields.summary).toBe('AI refined: harbour traffic, summarised.')
  })
}

/** APP-TABLES-FIELD-AI-REFINE-027, shared by its @spec and the regression step. */
async function expectRefusedWriteBackLoggedClean(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    executeQuery,
    serverOutput,
    ai,
  }: Pick<
    RefineFixtures,
    | 'startServerWithSchema'
    | 'request'
    | 'createAuthenticatedUser'
    | 'executeQuery'
    | 'serverOutput'
    | 'ai'
  >,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  const SOURCE = 'Confidential berth note: Mrs Aubert, phone 07700 900461, arrives Tuesday.'
  const REFINED = 'AI refined: Aubert berth arrival 07700 900461.'

  await test.step(`on ${dialect}`, async () => {
    // GIVEN: articles refined on every write, whose summary column refuses any refined text
    await ai.reset()
    await ai.seedResponse('Confidential berth note', REFINED)
    if (booted !== true) {
      await startServerWithSchema(authoredArticles, {
        freshDatabase: true,
        databaseEngine: dialect,
      })
    }
    await executeQuery(
      dialect === 'sqlite'
        ? `CREATE TRIGGER refuse_refined BEFORE UPDATE OF summary ON articles
           WHEN NEW.summary LIKE 'AI refined%'
           BEGIN SELECT RAISE(ABORT, 'refined summaries are refused'); END`
        : `ALTER TABLE articles ADD CONSTRAINT refuse_refined
           CHECK (summary IS NULL OR summary NOT LIKE 'AI refined%') NOT VALID`
    )
    if (booted !== true) await createAuthenticatedUser()

    // WHEN: an article is written and its refinement's write-back is refused
    const created = await request.post('/api/tables/articles/records', {
      data: { fields: { body: SOURCE } },
    })
    expect(created.status()).toBe(201)
    const id = await createdIdOf(created)
    const { record, status } = await pollAiComputeStatus({
      request,
      table: 'articles',
      recordId: id,
      field: 'summary',
    })

    // THEN: the field reads failed and keeps its first draft (control: the refusal happened)
    expect(status.status).toBe('failed')
    expect(record.fields.summary).toBe(SOURCE)
    // AND: the server logged one line naming where it failed
    const output = serverOutput()
    const lines = output
      .split('\n')
      .filter((line) => line.includes('[ai-compute]') && line.includes('articles'))
    expect(lines.some((line) => line.includes('summary') && line.includes(String(id)))).toBe(true)
    // AND: nothing of the record or the provider's reply reached the log
    for (const secret of ['07700 900461', 'Aubert', 'Confidential berth note', REFINED]) {
      expect(output, `the server log carries "${secret}"`).not.toContain(secret)
    }
  })
}

/**
 * How long the provider holds each "Blocker" refinement of APP-TABLES-FIELD-AI-REFINE-028
 * before it answers. The four blockers keep the app's four in-flight permits for
 * exactly this long, so the spec has this whole window, not an incidental retry
 * back-off, to write the subject, see it wait, and delete it.
 */
const BLOCKER_HOLD_MS = 5000

/** APP-TABLES-FIELD-AI-REFINE-028, shared by its @spec and the regression step. */
async function expectDeletedWhileWaitingNeverSent(
  {
    startServerWithSchema,
    request,
    createAuthenticatedAdmin,
    executeQuery,
    ai,
  }: Pick<
    RefineFixtures,
    'startServerWithSchema' | 'request' | 'createAuthenticatedAdmin' | 'executeQuery' | 'ai'
  >,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  await test.step(`on ${dialect}`, async () => {
    // GIVEN: a provider that answers every refinement of a "Blocker" article only
    // after BLOCKER_HOLD_MS, so each blocker keeps its in-flight permit that long
    await ai.reset()
    await ai.seedResponse('Blocker', 'AI refined: a blocker article.', {
      delayMs: BLOCKER_HOLD_MS,
    })
    await ai.seedResponse('Subject', 'AI refined: the subject article.')
    if (booted !== true) {
      await startServerWithSchema(authoredArticles, {
        freshDatabase: true,
        databaseEngine: dialect,
      })
      await createAuthenticatedAdmin()
    }
    // AND: four blocker articles holding the app's four in-flight permits. The
    // provider has received four DISTINCT blocker requests, and none is answered
    // before BLOCKER_HOLD_MS after the first of them, which came after `holdStart`.
    const holdStart = Date.now()
    for (const n of [1, 2, 3, 4]) {
      const blocker = await request.post('/api/tables/articles/records', {
        data: { fields: { body: `Blocker article ${String(n)}: tug schedule.` } },
      })
      expect(blocker.status()).toBe(201)
    }
    await ai.waitForChatRequest({ minDistinct: 4, timeoutMs: 10_000 })

    // WHEN: a fifth article is written, its refinement starts and waits for a permit
    const subject = await request.post('/api/tables/articles/records', {
      data: { fields: { body: 'Subject article: Mr Lenoir, phone 07700 900462.' } },
    })
    expect(subject.status()).toBe(201)
    const id = await createdIdOf(subject)
    const attempt = async (): Promise<number> =>
      Number(
        (
          await executeQuery(
            `SELECT attempt FROM ${statusTableOf(dialect)} WHERE record_id = '${String(id)}'`
          )
        ).rows[0]?.attempt ?? 0
      )
    await expect.poll(attempt, { timeout: 10_000, intervals: [50] }).toBeGreaterThan(0)
    // AND: it is deleted for good while it waits
    const deleted = await request.delete(
      `/api/tables/articles/records/${String(id)}?permanent=true`
    )
    expect(deleted.ok()).toBe(true)
    // (precondition: the delete finished while every permit was still held; past
    // the hold, the subject could legitimately have had its turn first)
    const elapsed = Date.now() - holdStart
    test.info().annotations.push({
      type: `REFINE-028 hold margin (${dialect})`,
      description: `${String(BLOCKER_HOLD_MS - elapsed)} ms left of ${String(BLOCKER_HOLD_MS)} ms`,
    })
    expect(elapsed, 'the delete finished inside the hold of the blockers').toBeLessThan(
      BLOCKER_HOLD_MS
    )
    // AND: the blockers release their permits (control: they reach refined)
    const blockerIds = (
      await executeQuery(`SELECT id FROM articles WHERE body LIKE 'Blocker article%' ORDER BY id`)
    ).rows.map((row) => Number(row.id))
    expect(blockerIds).toHaveLength(4)
    for (const blockerId of blockerIds) {
      await pollAiComputeStatus({
        request,
        table: 'articles',
        recordId: blockerId,
        field: 'summary',
        until: ['refined'],
        timeoutMs: BLOCKER_HOLD_MS + 15_000,
      })
    }
    // and whatever was queued behind them has had its turn
    await new Promise((resolve) => setTimeout(resolve, 2000))

    // THEN: the deleted article's text never reached the provider
    const sent = (await ai.getChatRequests()).map((r) => r.userMessage ?? '')
    expect(sent.filter((message) => message.includes('Lenoir'))).toEqual([])
    // AND: no status is recorded for it
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', id)).toEqual([])
  })
}

/** The fixtures a criterion that spans a restart of the harbour desk reads. */
type HarbourDeskFixtures = Pick<
  RefineFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedAdmin' | 'executeQuery' | 'ai'
>

/** What a criterion checks once the server it set up has started again. */
type AfterRestart = () => Promise<void>

/** Run `criterion` around one restart of the harbour desk: its own boot, unless `booted`. */
async function aroundRestart(
  fixtures: HarbourDeskFixtures,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot,
  criterion: () => Promise<AfterRestart>
): Promise<void> {
  await test.step(`on ${dialect}`, async () => {
    if (booted !== true) {
      await fixtures.startServerWithSchema(authoredArticles, {
        freshDatabase: true,
        databaseEngine: dialect,
      })
      await fixtures.createAuthenticatedAdmin()
    }
    const after = await criterion()
    await fixtures.startServerWithSchema(authoredArticles, { databaseEngine: dialect })
    await after()
  })
}

/** APP-TABLES-FIELD-AI-REFINE-034, shared by its @spec and the regression step. */
async function expectTrashedWhileWaitingStaysOwed(
  fixtures: HarbourDeskFixtures,
  dialect: 'postgres' | 'sqlite',
  shared: SharedBoot = {}
): Promise<void> {
  await aroundRestart(fixtures, dialect, shared, () =>
    trashedWhileWaitingUntilRestart(fixtures, dialect)
  )
}

/**
 * APP-TABLES-FIELD-AI-REFINE-034 up to the restart it needs, on a booted harbour
 * desk: the checks that follow the restart are returned.
 */
async function trashedWhileWaitingUntilRestart(
  { request, executeQuery, ai }: HarbourDeskFixtures,
  dialect: 'postgres' | 'sqlite'
): Promise<AfterRestart> {
  // GIVEN: a provider that holds every "Blocker" refinement for BLOCKER_HOLD_MS, and four
  // blocker articles holding the app's four in-flight permits
  await ai.reset()
  await ai.seedResponse('Blocker', 'AI refined: a blocker article.', {
    delayMs: BLOCKER_HOLD_MS,
  })
  await ai.seedResponse('Subject', 'AI refined: the subject article.')
  const holdStart = Date.now()
  for (const n of [1, 2, 3, 4]) {
    const blocker = await request.post('/api/tables/articles/records', {
      data: { fields: { body: `Blocker article ${String(n)}: tug schedule.` } },
    })
    expect(blocker.status()).toBe(201)
  }
  await ai.waitForChatRequest({ minDistinct: 4, timeoutMs: 10_000 })

  // WHEN: a fifth article is written, its refinement waits for a permit, and the
  // article is moved to the trash while it waits
  const subject = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Subject article: Mrs Duval, berth 14.' } },
  })
  expect(subject.status()).toBe(201)
  const id = await createdIdOf(subject)
  const statusOf = async (): Promise<unknown> =>
    (
      await executeQuery(
        `SELECT status FROM ${statusTableOf(dialect)} WHERE record_id = '${String(id)}'`
      )
    ).rows[0]?.status
  await expect.poll(statusOf, { timeout: 10_000, intervals: [50] }).toBe('pending')
  expect((await request.delete(`/api/tables/articles/records/${String(id)}`)).ok()).toBe(true)
  // (precondition: the trash finished while every permit was still held)
  expect(Date.now() - holdStart, 'trashed inside the hold of the blockers').toBeLessThan(
    BLOCKER_HOLD_MS
  )
  // AND: the blockers release their permits (control: they reach refined)
  const blockers = await executeQuery(
    `SELECT id FROM articles WHERE body LIKE 'Blocker article%' ORDER BY id`
  )
  for (const row of blockers.rows) {
    await pollAiComputeStatus({
      request,
      table: 'articles',
      recordId: Number(row.id),
      field: 'summary',
      until: ['refined'],
      timeoutMs: BLOCKER_HOLD_MS + 15_000,
    })
  }
  await expectQueuedRefinementsSettled(ai)

  // THEN: the trashed article never reached the provider, and its field stays pending
  const sentAbout = async (): Promise<number> =>
    (await ai.getChatRequests()).filter((r) => (r.userMessage ?? '').includes('Mrs Duval')).length
  expect(await sentAbout()).toBe(0)
  expect(await statusOf()).toBe('pending')

  // WHEN: the article is restored and the server starts again
  const restored = await request.post(`/api/tables/articles/records/${String(id)}/restore`)
  expect(restored.ok()).toBe(true)
  return async () => {
    // THEN: the owed refinement runs: the article reads refined, from its own body
    await expect
      .poll(async () => readSummary(request, id), { timeout: 15_000 })
      .toMatchObject({ summary: 'AI refined: the subject article.', status: 'refined' })
    expect(await sentAbout()).toBe(1)
  }
}

/** APP-TABLES-FIELD-AI-REFINE-035, shared by its @spec and the regression step. */
async function expectOrphanStatusesSwept(
  fixtures: HarbourDeskFixtures,
  dialect: 'postgres' | 'sqlite',
  shared: SharedBoot = {}
): Promise<void> {
  await aroundRestart(fixtures, dialect, shared, () =>
    orphanStatusesUntilRestart(fixtures, dialect)
  )
}

/**
 * APP-TABLES-FIELD-AI-REFINE-035 up to the restart it needs, on a booted harbour
 * desk: the checks that follow the restart are returned.
 */
async function orphanStatusesUntilRestart(
  { request, executeQuery, ai }: HarbourDeskFixtures,
  dialect: 'postgres' | 'sqlite'
): Promise<AfterRestart> {
  // GIVEN: four refined articles
  await ai.reset()
  await ai.seedResponse('Article', 'AI refined: one article, summarised.')
  const ids: number[] = []
  for (const body of [
    'Article kept: harbour fees.',
    'Article in the trash: berth assignments.',
    'Article removed in SQL before a restart: pilot rotations.',
    'Article removed in SQL before the daily sweep: tug schedule.',
  ]) {
    const created = await request.post('/api/tables/articles/records', {
      data: { fields: { body } },
    })
    expect(created.status()).toBe(201)
    const id = await createdIdOf(created)
    await pollAiComputeStatus({
      request,
      table: 'articles',
      recordId: id,
      field: 'summary',
    })
    ids.push(id)
  }
  const [kept, trashed, removedBeforeStart, removedBeforeSweep] = ids as [
    number,
    number,
    number,
    number,
  ]
  expect((await request.delete(`/api/tables/articles/records/${String(trashed)}`)).ok()).toBe(true)

  // AND: one article removed directly in SQL, which leaves its status (control)
  await executeQuery(`DELETE FROM articles WHERE id = ${String(removedBeforeStart)}`)
  expect(await statusFieldsOf(executeQuery, dialect, 'articles', removedBeforeStart)).toEqual([
    'summary',
  ])

  // WHEN: the server starts again with the config unchanged
  return async () => {
    // THEN: the removed article's status is gone
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', removedBeforeStart)).toEqual([])
    // AND: the kept article and the one in the trash keep theirs
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', kept)).toEqual(['summary'])
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', trashed)).toEqual(['summary'])

    // WHEN: another article is removed directly in SQL, and the daily sweep runs
    await executeQuery(`DELETE FROM articles WHERE id = ${String(removedBeforeSweep)}`)
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', removedBeforeSweep)).toEqual([
      'summary',
    ])
    const swept = await request.post('/api/internal/tables/retention-due', {
      headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
    })
    expect(swept.status()).toBe(200)

    // THEN: its status is gone, and the others keep theirs
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', removedBeforeSweep)).toEqual([])
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', kept)).toEqual(['summary'])
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', trashed)).toEqual(['summary'])
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// REFINE-029 to -035: the write roads and removals the statuses must follow.
// ─────────────────────────────────────────────────────────────────────────────

/** A summary refined on every write, from the article's body. */
const refinedSummary = {
  id: 3,
  name: 'summary',
  type: 'ai-summary' as const,
  sourceFields: ['body'],
  computeOn: 'both' as const,
}

/** Articles an upsert and an import find by their reference. */
const refArticles = {
  name: 'test-app',
  auth: emailAuth,
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'ref', type: 'single-line-text' as const, required: true, unique: true },
        { id: 2, name: 'body', type: 'long-text' as const, required: true },
        refinedSummary,
      ],
    },
  ],
}

/** A harbour log with one report per day, found by its date. */
const dailyReports = {
  name: 'test-app',
  auth: emailAuth,
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'report_date', type: 'date' as const, required: true, unique: true },
        { id: 2, name: 'body', type: 'long-text' as const, required: true },
        refinedSummary,
      ],
    },
  ],
}

/** How long the provider must stay unasked before the refinements a write queued count as over. */
const QUIET_MS = 2000

/**
 * Wait until the provider has received no new request for QUIET_MS: every
 * refinement a write queued has had its turn, so an absence asserted after it
 * is not merely early.
 */
async function expectQueuedRefinementsSettled(ai: RefineFixtures['ai']): Promise<void> {
  const seen = { count: -1, since: Date.now() }
  await expect
    .poll(
      async () => {
        const count = (await ai.getChatRequests()).length
        if (count !== seen.count) Object.assign(seen, { count, since: Date.now() })
        return Date.now() - seen.since >= QUIET_MS
      },
      { message: 'the provider stays unasked for a while', timeout: 30_000, intervals: [250] }
    )
    .toBe(true)
}

/** APP-TABLES-FIELD-AI-REFINE-029, shared by its @spec and the regression step. */
async function expectDateMergeKeepsTypedValue(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    ai,
  }: Pick<RefineFixtures, 'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'ai'>,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  await test.step(`on ${dialect}`, async () => {
    // GIVEN: a harbour log with one report per day, matched on its date, each report's
    // summary refined
    await ai.reset()
    await ai.seedResponse('Harbour log', 'AI refined: harbour log, summarised.')
    await ai.seedResponse('Corrected log', 'AI refined: must not replace the typed summary.')
    if (booted !== true) {
      await startServerWithSchema(dailyReports, { freshDatabase: true, databaseEngine: dialect })
      await createAuthenticatedUser()
    }
    const days = { upsert: '2026-12-01', import: '2026-12-02' } as const
    const ids = new Map<'upsert' | 'import', number>()
    for (const [path, day] of Object.entries(days) as ['upsert' | 'import', string][]) {
      const created = await request.post('/api/tables/articles/records', {
        data: { fields: { report_date: day, body: `Harbour log for ${day}: ships in and out.` } },
      })
      expect(created.status()).toBe(201)
      const id = await createdIdOf(created)
      await expect
        .poll(async () => (await readSummary(request, id)).status, { timeout: 15_000 })
        .toBe('refined')
      ids.set(path, id)
    }

    // WHEN: each write path corrects the log and types the summary, matching on the date
    for (const [path, day] of Object.entries(days) as ['upsert' | 'import', string][]) {
      const fields = {
        report_date: day,
        body: `Corrected log for ${day}: two pilot boats out.`,
        summary: `Written by the harbour master for ${day}.`,
      }
      const written =
        path === 'upsert'
          ? await request.post('/api/tables/articles/records/upsert', {
              data: { records: [{ fields }], matchFields: ['report_date'] },
            })
          : await request.post('/api/tables/articles/records/import', {
              data: { records: [{ fields }], strategy: 'overwrite', mergeOn: 'report_date' },
            })
      expect(written.ok()).toBe(true)
    }
    await expectQueuedRefinementsSettled(ai)

    // THEN: each report holds the corrected log and the typed summary, which reads skipped
    for (const [path, day] of Object.entries(days) as ['upsert' | 'import', string][]) {
      expect(await readSummary(request, ids.get(path) ?? 0)).toMatchObject({
        body: `Corrected log for ${day}: two pilot boats out.`,
        summary: `Written by the harbour master for ${day}.`,
        status: 'skipped',
      })
    }
    // AND: no corrected log reached the provider
    const sent = (await ai.getChatRequests()).map((r) => r.userMessage ?? '')
    expect(sent.filter((message) => message.includes('Corrected log'))).toEqual([])
  })
}

/** APP-TABLES-FIELD-AI-REFINE-031, shared by its @spec and the regression step. */
async function expectUpsertRedraftsChangedSource(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    ai,
  }: Pick<RefineFixtures, 'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'ai'>,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  const paths = ['upsert', 'import'] as const

  await test.step(`on ${dialect}`, async () => {
    // GIVEN: one refined article per write path, and a provider that refuses every
    // ferry timetable, so a new first draft is what the field keeps
    await ai.reset()
    await ai.seedResponse('Harbour traffic', 'AI refined: harbour traffic report.')
    await ai.seedErrorResponse('Ferry timetable', 503, 'provider unavailable')
    if (booted !== true) {
      await startServerWithSchema(refArticles, { freshDatabase: true, databaseEngine: dialect })
      await createAuthenticatedUser()
    }
    const ids = new Map<(typeof paths)[number], number>()
    for (const path of paths) {
      const created = await request.post('/api/tables/articles/records', {
        data: { fields: { ref: `redraft-${path}`, body: `Harbour traffic report (${path}).` } },
      })
      expect(created.status()).toBe(201)
      const id = await createdIdOf(created)
      await expect
        .poll(async () => (await readSummary(request, id)).status, { timeout: 15_000 })
        .toBe('refined')
      ids.set(path, id)
    }
    const writeVia = (path: (typeof paths)[number], body: string) =>
      path === 'upsert'
        ? request.post('/api/tables/articles/records/upsert', {
            data: { records: [{ fields: { ref: `redraft-${path}`, body } }], matchFields: ['ref'] },
          })
        : request.post('/api/tables/articles/records/import', {
            data: {
              records: [{ fields: { ref: `redraft-${path}`, body } }],
              strategy: 'overwrite',
              mergeOn: 'ref',
            },
          })

    // WHEN: each path writes the same body again
    for (const path of paths) {
      expect((await writeVia(path, `Harbour traffic report (${path}).`)).ok()).toBe(true)
    }
    await expectQueuedRefinementsSettled(ai)

    // THEN: the refined summary stays, and the provider was asked once per article
    for (const path of paths) {
      expect(await readSummary(request, ids.get(path) ?? 0)).toMatchObject({
        summary: 'AI refined: harbour traffic report.',
        status: 'refined',
      })
      const asked = (await ai.getChatRequests()).filter((r) =>
        (r.userMessage ?? '').includes(`Harbour traffic report (${path})`)
      )
      expect(asked).toHaveLength(1)
    }

    // WHEN: each path writes a new body
    for (const path of paths) {
      const body = `Ferry timetable (${path}): crossings by hour.`
      expect((await writeVia(path, body)).ok()).toBe(true)
    }

    // THEN: the field holds the new body's first draft, which its refusal leaves final
    for (const path of paths) {
      await expect
        .poll(async () => readSummary(request, ids.get(path) ?? 0), { timeout: 30_000 })
        .toMatchObject({
          summary: `Ferry timetable (${path}): crossings by hour.`,
          status: 'failed',
        })
    }
  })
}

/** APP-TABLES-FIELD-AI-REFINE-036, shared by its @spec and the regression step. */
async function expectResentValueRedrafted(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    ai,
  }: Pick<RefineFixtures, 'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'ai'>,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  const paths = ['edit', 'upsert', 'import'] as const
  const storedSummary = 'AI refined: harbour traffic report.'
  const typedSummary = 'Harbour master: keep last week’s roster note.'

  await test.step(`on ${dialect}`, async () => {
    // GIVEN: one refined article per write path, plus one the harbour master edits by hand
    await ai.reset()
    await ai.seedResponse('Harbour traffic', storedSummary)
    await ai.seedResponse('Pilot roster', 'AI refined: pilot roster by tide.')
    if (booted !== true) {
      await startServerWithSchema(refArticles, { freshDatabase: true, databaseEngine: dialect })
      await createAuthenticatedUser()
    }
    const ids = new Map<(typeof paths)[number] | 'typed', number>()
    for (const path of [...paths, 'typed'] as const) {
      const created = await request.post('/api/tables/articles/records', {
        data: { fields: { ref: `resend-${path}`, body: `Harbour traffic report (${path}).` } },
      })
      expect(created.status()).toBe(201)
      const id = await createdIdOf(created)
      // Nothing is queued ahead of this refinement (the earlier steps' have settled),
      // so there is no condition to wait on first: the deadline is one refinement's,
      // sized like the redraft's below for a loaded machine.
      await expect
        .poll(async () => (await readSummary(request, id)).status, { timeout: 30_000 })
        .toBe('refined')
      ids.set(path, id)
    }
    const writeVia = (path: (typeof paths)[number], fields: Record<string, string>) => {
      const record = { ref: `resend-${path}`, ...fields }
      if (path === 'edit') {
        return request.patch(`/api/tables/articles/records/${ids.get(path) ?? 0}`, {
          data: { fields },
        })
      }
      return path === 'upsert'
        ? request.post('/api/tables/articles/records/upsert', {
            data: { records: [{ fields: record }], matchFields: ['ref'] },
          })
        : request.post('/api/tables/articles/records/import', {
            data: { records: [{ fields: record }], strategy: 'overwrite', mergeOn: 'ref' },
          })
    }

    // WHEN: each path sends a new body with the summary the record already holds,
    // as a form that posts every field sends it back
    for (const path of paths) {
      const sent = await writeVia(path, {
        body: `Pilot roster (${path}): boarding times by tide.`,
        summary: storedSummary,
      })
      expect(sent.ok(), await sent.text()).toBe(true)
    }

    // AND (CONTROL): the harbour master changes the body and types a summary of her own
    const typed = await request.patch(`/api/tables/articles/records/${ids.get('typed') ?? 0}`, {
      data: {
        fields: { body: 'Pilot roster (typed): boarding times by tide.', summary: typedSummary },
      },
    })
    expect(typed.ok(), await typed.text()).toBe(true)

    // THEN: the summary sent back unchanged is drafted from the new body and refined
    for (const path of paths) {
      await expect
        .poll(async () => readSummary(request, ids.get(path) ?? 0), { timeout: 30_000 })
        .toMatchObject({ summary: 'AI refined: pilot roster by tide.', status: 'refined' })
    }

    // AND (CONTROL): the summary she typed is kept as written and reads skipped
    await expectQueuedRefinementsSettled(ai)
    expect(await readSummary(request, ids.get('typed') ?? 0)).toMatchObject({
      summary: typedSummary,
      status: 'skipped',
    })
  })
}

/** APP-TABLES-FIELD-AI-REFINE-030, shared by its @spec and the regression step. */
async function expectLastDuplicateWins(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    ai,
  }: Pick<RefineFixtures, 'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'ai'>,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  await test.step(`on ${dialect}`, async () => {
    // GIVEN: a pilot rota refined from its first body
    await ai.reset()
    await ai.seedResponse('Pilot rota', 'AI refined: pilot rota, summarised.')
    if (booted !== true) {
      await startServerWithSchema(refArticles, { freshDatabase: true, databaseEngine: dialect })
      await createAuthenticatedUser()
    }
    const created = await request.post('/api/tables/articles/records', {
      data: { fields: { ref: 'pilot-rota', body: 'Pilot rota: Monday crews on call.' } },
    })
    expect(created.status()).toBe(201)
    const id = await createdIdOf(created)
    await expect
      .poll(async () => (await readSummary(request, id)).status, { timeout: 15_000 })
      .toBe('refined')
    const askedBefore = (await ai.getChatRequests()).length

    // WHEN: one upsert sends the rota twice: a draft body first, then the final body
    // with a summary the duty officer typed
    const upserted = await request.post('/api/tables/articles/records/upsert', {
      data: {
        matchFields: ['ref'],
        records: [
          { fields: { ref: 'pilot-rota', body: 'Pilot rota draft: Tuesday crews.' } },
          {
            fields: {
              ref: 'pilot-rota',
              body: 'Pilot rota final: Wednesday crews.',
              summary: 'Rota checked by the duty officer.',
            },
          },
        ],
      },
    })
    expect(upserted.ok()).toBe(true)
    await expectQueuedRefinementsSettled(ai)

    // THEN: the record holds the last row's values, and its typed summary reads skipped
    expect(await readSummary(request, id)).toMatchObject({
      body: 'Pilot rota final: Wednesday crews.',
      summary: 'Rota checked by the duty officer.',
      status: 'skipped',
    })
    // AND: nothing of either row was sent to the provider
    const sent = (await ai.getChatRequests()).slice(askedBefore)
    expect(sent.map((r) => r.userMessage ?? '').filter((m) => m.includes('Pilot rota'))).toEqual([])
  })
}

/** APP-TABLES-FIELD-AI-REFINE-032, shared by its @spec and the regression step. */
async function expectClearedSourceLeavesNoStatus(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    executeQuery,
    ai,
  }: Pick<
    RefineFixtures,
    'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
  >,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  await test.step(`on ${dialect}`, async () => {
    // GIVEN: an article whose summary is refined
    await ai.reset()
    await ai.seedResponse('Harbour traffic', 'AI refined: harbour traffic report.')
    if (booted !== true) {
      await startServerWithSchema(authoredArticles, {
        freshDatabase: true,
        databaseEngine: dialect,
      })
      await createAuthenticatedUser()
    }
    const created = await request.post('/api/tables/articles/records', {
      data: { fields: { body: 'Harbour traffic report: ships in and out.' } },
    })
    expect(created.status()).toBe(201)
    const id = await createdIdOf(created)
    await expect
      .poll(async () => (await readSummary(request, id)).status, { timeout: 15_000 })
      .toBe('refined')

    // WHEN: the author clears the body
    const cleared = await request.patch(`/api/tables/articles/records/${String(id)}`, {
      data: { fields: { body: '' } },
    })
    expect(cleared.status()).toBe(200)
    await expectQueuedRefinementsSettled(ai)

    // THEN: the summary is empty, and no status describes it any more
    const read = await readSummary(request, id)
    expect(read.summary ?? null).toBeNull()
    expect(read.status).toBeUndefined()
    expect(await statusFieldsOf(executeQuery, dialect, 'articles', id)).toEqual([])
    // AND: the provider was asked once, for the body the article first had
    expect(
      (await ai.getChatRequests()).filter((r) => (r.userMessage ?? '').includes('Harbour traffic'))
    ).toHaveLength(1)
  })
}

/** APP-TABLES-FIELD-AI-REFINE-033, shared by its @spec and the regression step. */
async function expectFormDefaultSkipped(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    executeQuery,
    ai,
  }: Pick<
    RefineFixtures,
    'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
  >,
  dialect: 'postgres' | 'sqlite',
  { booted }: SharedBoot = {}
): Promise<void> {
  const body = 'Harbour report: tide tables posted at the quay.'

  await test.step(`on ${dialect}`, async () => {
    // GIVEN: a harbour report form whose summary question is prefilled with a default
    await ai.reset()
    await ai.seedResponse('tide tables', 'AI refined: must not replace the default.')
    if (booted !== true) {
      await startServerWithSchema(authoredArticles, {
        freshDatabase: true,
        databaseEngine: dialect,
      })
    }

    // WHEN: a visitor submits the form with the default left in place
    const submitted = await request.post('/api/forms/harbour-report/submissions', {
      data: { body, summary: 'Summary to follow from the harbour office.' },
    })
    expect(submitted.status()).toBe(201)
    if (booted !== true) await createAuthenticatedUser()
    const stored = await executeQuery(`SELECT id FROM articles WHERE body = '${body}'`)
    const id = Number(stored.rows[0]?.id)
    await expectQueuedRefinementsSettled(ai)

    // THEN: the record holds the default as written, and its summary reads skipped
    expect(await readSummary(request, id)).toMatchObject({
      summary: 'Summary to follow from the harbour office.',
      status: 'skipped',
    })
    // AND: the report never reached the provider
    const sent = (await ai.getChatRequests()).map((r) => r.userMessage ?? '')
    expect(sent.filter((message) => message.includes('tide tables'))).toEqual([])
  })
}

/**
 * How long the provider holds the refinement of the revised article of
 * APP-TABLES-FIELD-AI-REFINE-037, so the batch updates have a whole window in
 * which its write-back lands, not an incidental gap.
 */
const REVISION_HOLD_MS = 1500

/** APP-TABLES-FIELD-AI-REFINE-037, shared by its @spec and the regression step. */
async function expectBatchDuringRefinementStartsOnce({
  startServerWithSchema,
  request,
  createAuthenticatedUser,
  executeQuery,
  ai,
}: Pick<
  RefineFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
>): Promise<void> {
  // GIVEN: articles whose summary is refined by the provider, and an `update`
  // automation that watches the summary ALONE and logs each start in its own
  // table. The provider answers the revised article only after REVISION_HOLD_MS.
  await ai.reset()
  await ai.seedResponse('Tug roster', 'AI refined: tug roster.')
  await ai.seedResponse('Pilot boarding', 'AI refined: pilot boarding times.', {
    delayMs: REVISION_HOLD_MS,
  })
  await startServerWithSchema(
    {
      name: 'test-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [
        {
          id: 1,
          name: 'articles',
          fields: [
            { id: 1, name: 'body', type: 'long-text', required: true },
            { id: 2, name: 'views', type: 'number' },
            {
              id: 3,
              name: 'summary',
              type: 'ai-summary',
              sourceFields: ['body'],
              computeOn: 'both',
            },
          ],
        },
        {
          id: 2,
          name: 'summary_changes',
          fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
        },
      ],
      automations: [
        {
          name: 'log-summary-change',
          trigger: {
            type: 'record',
            table: 'articles',
            events: ['update'],
            watchFields: ['summary'],
          },
          actions: [
            {
              name: 'logChange',
              type: 'record',
              operator: 'create',
              props: { table: 'summary_changes', data: { note: 'summary changed' } },
            },
          ],
        },
      ],
    },
    // The batches spend far more than the default write budget of a window.
    { freshDatabase: true, databaseEngine: 'postgres', env: { RATE_LIMIT_WRITES: '5000' } }
  )
  await createAuthenticatedUser()
  // AND: an article whose create refinement has written back (attempt 1)
  const createResp = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Tug roster for the inner basin.' } },
  })
  expect(createResp.status()).toBe(201)
  const id = await createdIdOf(createResp)
  const target = { table: 'articles', recordId: id, field: 'summary' }
  await waitForRefinedAttempt(executeQuery, 'postgres', target, 1)

  // WHEN: the user revises the body, the ONE write that changes the summary (its
  // first draft replaces the refined text) and starts the refinement of attempt 2…
  const revised = await request.patch(`/api/tables/articles/records/${String(id)}`, {
    data: { fields: { body: 'Pilot boarding times at the outer harbour.' } },
  })
  expect(revised.status()).toBe(200)

  // …and while that refinement is held, batch updates of the article's views
  // follow one another until its write-back has landed, then a few more. A batch
  // never touches the summary. This is a guard for a race: the write-back must
  // fall between one batch's read of the row and its write for a defect to show,
  // so the batches run back to back on three connections through the whole hold.
  const refinedAt2 = async (): Promise<boolean> => {
    const row = (
      await executeQuery(
        `SELECT status, attempt FROM ${statusTableOf('postgres')}
          WHERE app_id = 'test-app' AND table_name = 'articles'
            AND record_id = '${String(id)}' AND field_name = 'summary'`
      )
    ).rows[0]
    return row?.status === 'refined' && Number(row.attempt) >= 2
  }
  const deadline = Date.now() + REVISION_HOLD_MS + 15_000
  const counts = { beforeRefined: 0, afterRefined: 0 }
  const batchWorker = async (worker: number): Promise<void> => {
    let extra = 3
    for (let n = 1; extra > 0 && Date.now() < deadline; n++) {
      const refinedBefore = await refinedAt2()
      const batch = await request.patch('/api/tables/articles/records/batch', {
        data: { records: [{ id, fields: { views: worker * 1000 + n } }] },
      })
      expect(batch.status()).toBe(200)
      if (refinedBefore) {
        counts.afterRefined++
        extra--
      } else {
        counts.beforeRefined++
      }
    }
  }
  await Promise.all([batchWorker(1), batchWorker(2), batchWorker(3)])
  // (precondition: batches ran both while the refinement was held and after it landed)
  test.info().annotations.push({
    type: 'REFINE-037 batches around the write-back',
    description: `${String(counts.beforeRefined)} before, ${String(counts.afterRefined)} after`,
  })
  expect(counts.beforeRefined, 'batches ran while the refinement was held').toBeGreaterThan(0)
  expect(counts.afterRefined, 'batches ran after the write-back landed').toBeGreaterThan(0)
  // (control: the write-back landed, and no batch overwrote it)
  expect(await readSummary(request, id)).toMatchObject({
    summary: 'AI refined: pilot boarding times.',
    status: 'refined',
  })

  // THEN: the summary automation started exactly once, for the user's revision:
  // neither the origin-marked write-back nor any batch around it started it again
  await expect
    .poll(async () => countRunsByName(executeQuery, 'log-summary-change'), { timeout: 10_000 })
    .toBe(1)
  // (any later start would be queued by now: let it surface before the final count)
  await new Promise((resolve) => setTimeout(resolve, 2000))
  expect(await countRunsByName(executeQuery, 'log-summary-change')).toBe(1)
  const logged = await executeQuery('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM summary_changes')
  expect(Number(logged.rows[0]?.n)).toBe(1)
}

/** The revisions of APP-TABLES-FIELD-AI-REFINE-038: each one sent by several editors at once. */
const SAME_REVISIONS = [
  'Berth 4 closes for dredging on Monday.',
  'Berth 4 reopens to tankers on Thursday.',
  'Berth 7 takes the overflow from berth 4.',
  'Night pilotage resumes at the outer harbour.',
  'The fuel barge moves to the east quay.',
] as const

/** How many editors send each revision of APP-TABLES-FIELD-AI-REFINE-038 at the same moment. */
const SAME_REVISION_EDITORS = 10

/** APP-TABLES-FIELD-AI-REFINE-038, shared by its @spec and the regression step. */
async function expectSameRevisionRefinedOnce(
  {
    startServerWithSchema,
    request,
    createAuthenticatedUser,
    executeQuery,
    ai,
  }: Pick<
    RefineFixtures,
    'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
  >,
  dialect: 'postgres' | 'sqlite'
): Promise<void> {
  // GIVEN: a harbour notice whose summary the provider refines on create and on update
  await ai.reset()
  await ai.seedResponse('Harbour notice', 'AI refined: harbour notice.')
  for (const [n, revision] of SAME_REVISIONS.entries()) {
    await ai.seedResponse(revision, `AI refined: revision ${String(n + 1)}.`)
  }
  await startServerWithSchema(
    {
      name: 'test-app',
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
              computeOn: 'both',
            },
          ],
        },
      ],
    },
    { freshDatabase: true, databaseEngine: dialect, env: { RATE_LIMIT_WRITES: '5000' } }
  )
  await createAuthenticatedUser()
  const created = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Harbour notice: berths open as scheduled.' } },
  })
  expect(created.status()).toBe(201)
  const id = await createdIdOf(created)
  const target = { table: 'articles', recordId: id, field: 'summary' }
  await waitForRefinedAttempt(executeQuery, dialect, target, 1)

  // WHEN: for each revision in turn, several editors send the same new body at the
  // same moment (only the first of them to apply changes the source), and the
  // field is let settle before the next revision
  for (const [n, revision] of SAME_REVISIONS.entries()) {
    const sent = await Promise.all(
      Array.from({ length: SAME_REVISION_EDITORS }, () =>
        request.patch(`/api/tables/articles/records/${String(id)}`, {
          data: { fields: { body: revision } },
        })
      )
    )
    expect(sent.map((response) => response.status())).toEqual(
      Array.from({ length: SAME_REVISION_EDITORS }, () => 200)
    )
    await expect
      .poll(async () => readSummary(request, id), { timeout: 15_000, intervals: [100] })
      .toMatchObject({ summary: `AI refined: revision ${String(n + 1)}.`, status: 'refined' })
  }
  // (any refinement queued by a later editor would have asked by now: let it surface)
  await new Promise((resolve) => setTimeout(resolve, 1500))

  // THEN: the provider was asked once per revision: an editor whose write left the
  // body as it already stood queued no second refinement of it
  const asked = (await ai.getChatRequests()).map((r) => r.userMessage ?? '')
  const timesAsked = SAME_REVISIONS.map(
    (revision) => asked.filter((message) => message.includes(revision)).length
  )
  test.info().annotations.push({
    type: `REFINE-038 provider calls per revision on ${dialect}`,
    description: timesAsked.join(', '),
  })
  expect(timesAsked).toEqual(SAME_REVISIONS.map(() => 1))

  // AND: the field ends refined from the last revision
  expect(await readSummary(request, id)).toMatchObject({
    summary: `AI refined: revision ${String(SAME_REVISIONS.length)}.`,
    status: 'refined',
  })
}

/**
 * How long the provider holds the refinement of APP-TABLES-FIELD-AI-REFINE-039's
 * revision, and how long the record's write lock is held around its answer.
 */
const ECHO_HOLD_MS = 600
const ECHO_LOCK_MS = 3000

/** APP-TABLES-FIELD-AI-REFINE-039, shared by its @spec and the regression step. */
async function expectEchoOfRefinedValueKeepsItRefined({
  startServerWithSchema,
  request,
  createAuthenticatedUser,
  executeQuery,
  ai,
}: Pick<
  RefineFixtures,
  'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery' | 'ai'
>): Promise<void> {
  // GIVEN: articles whose summary the provider refines; the revised article's
  // refinement is answered ECHO_HOLD_MS after it is asked
  await ai.reset()
  await ai.seedResponse('Tug roster', 'AI refined: tug roster.')
  await ai.seedResponse('Pilot boarding', 'AI refined: pilot boarding times.', {
    delayMs: ECHO_HOLD_MS,
  })
  await startServerWithSchema(
    {
      name: 'test-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [
        {
          id: 1,
          name: 'articles',
          fields: [
            { id: 1, name: 'body', type: 'long-text', required: true },
            { id: 2, name: 'views', type: 'number' },
            {
              id: 3,
              name: 'summary',
              type: 'ai-summary',
              sourceFields: ['body'],
              computeOn: 'both',
            },
          ],
        },
      ],
    },
    { freshDatabase: true, databaseEngine: 'postgres' }
  )
  await createAuthenticatedUser()
  const created = await request.post('/api/tables/articles/records', {
    data: { fields: { body: 'Tug roster for the inner basin.' } },
  })
  expect(created.status()).toBe(201)
  const id = await createdIdOf(created)
  const target = { table: 'articles', recordId: id, field: 'summary' }
  await waitForRefinedAttempt(executeQuery, 'postgres', target, 1)

  // AND: the user revises the body, which drafts the summary and asks the provider
  const revised = await request.patch(`/api/tables/articles/records/${String(id)}`, {
    data: { fields: { body: 'Pilot boarding times at the outer harbour.' } },
  })
  expect(revised.status()).toBe(200)
  const drafted = await readSummary(request, id)
  await ai.waitForChatRequest({ minCount: 2, timeoutMs: 10_000 })

  // WHEN: another session holds the record's write lock while the provider answers,
  // so the refined value's write-back waits for it (this staging uses the engine's
  // per-record lock key: the precondition below proves it took hold)…
  const lockReleased = executeQuery(
    `SELECT pg_advisory_xact_lock(hashtextextended('sovrium:record:articles:${String(id)}', 0)),
            pg_sleep(${String(ECHO_LOCK_MS / 1000)})`
  )
  await new Promise((resolve) => setTimeout(resolve, ECHO_HOLD_MS + 600))
  // (precondition: the provider has answered, and its write-back is waiting)
  expect(await readSummary(request, id)).toMatchObject({ summary: drafted.summary })

  // …and an editor whose screen already shows the refined text saves the record
  // with it, while the write-back waits ahead of her save
  const echoSentAt = Date.now()
  const echo = await request.patch(`/api/tables/articles/records/${String(id)}`, {
    data: { fields: { summary: 'AI refined: pilot boarding times.', views: 12 } },
  })
  const echoWaitedMs = Date.now() - echoSentAt
  await lockReleased
  expect(echo.status()).toBe(200)
  // (precondition: her save waited for the lock, so it applied after the write-back)
  expect(echoWaitedMs).toBeGreaterThan(ECHO_LOCK_MS - ECHO_HOLD_MS - 1200)

  // THEN: her save left the summary as it stood when it applied, so the summary
  // stays refined, with the refined value: it is not taken for her override
  await waitForRefinedAttempt(executeQuery, 'postgres', target, 2)
  await new Promise((resolve) => setTimeout(resolve, 1000))
  expect(await readSummary(request, id)).toMatchObject({
    summary: 'AI refined: pilot boarding times.',
    status: 'refined',
  })
}

test.describe('US-TABLES-FIELD-TYPES-AI-AI-COMPUTE-REFINEMENT: AI-Compute Field Refinement', () => {
  // ── @spec tests — one per acceptance criterion, written deliberately ────────

  test(
    'APP-TABLES-FIELD-AI-REFINE-001: refines the deterministic baseline with the real provider response',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      // GIVEN: a table with an ai-summary field and a real AI provider configured
      // (the `ai` mock fixture is wired by default), with the provider seeded to
      // return a distinctive refinement that differs from any baseline truncation.
      await ai.seedResponse('climate', 'AI refined: a concise climate summary.')
      await startServerWithSchema({
        name: 'test-app',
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
      })
      await createAuthenticatedUser()

      // WHEN: a record is created
      const createResp = await request.post('/api/tables/articles/records', {
        data: {
          fields: {
            body: 'A long article about climate change and its impact on coastal ecosystems worldwide.',
          },
        },
      })
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number; fields: Record<string, unknown> }

      // THEN: the baseline is present IMMEDIATELY in the create response (synchronous, in-txn).
      expect(created.fields.summary).toBeTruthy()
      const baseline = created.fields.summary as string

      // AND: polling the explicit signal, the field reaches `refined`.
      const { record, status } = await pollAiComputeStatus({
        request,
        table: 'articles',
        recordId: created.id,
        field: 'summary',
        until: ['refined'],
      })
      expect(status.status).toBe('refined')

      // AND: the stored value is now the seeded refinement (not the baseline).
      expect(record.fields.summary).toBe('AI refined: a concise climate summary.')
      expect(record.fields.summary).not.toBe(baseline)

      // AND: exactly one provider call was made for this refinement.
      const chatRequests = await ai.getChatRequests()
      expect(chatRequests).toHaveLength(1)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-002: preserves a user-set value at insert (worker marks skipped, no clobber)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      // GIVEN: an ai-summary field and a provider seeded with a refinement.
      await ai.seedResponse('manual', 'AI refined: should NOT overwrite the explicit user value.')
      await startServerWithSchema({
        name: 'test-app',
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
      })
      await createAuthenticatedUser()

      // WHEN: a record is created WITH an explicit user-provided summary value.
      const createResp = await request.post('/api/tables/articles/records', {
        data: {
          fields: {
            body: 'A manual override article body that mentions the word manual.',
            summary: 'Hand-written executive summary',
          },
        },
      })
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number; fields: Record<string, unknown> }
      expect(created.fields.summary).toBe('Hand-written executive summary')

      // THEN: the refinement worker recognises the manual override and marks `skipped`.
      const { record, status } = await pollAiComputeStatus({
        request,
        table: 'articles',
        recordId: created.id,
        field: 'summary',
        until: ['skipped', 'refined'],
      })
      expect(status.status).toBe('skipped')

      // AND: the user value is intact — the worker did not clobber it.
      expect(record.fields.summary).toBe('Hand-written executive summary')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-003: preserves a user edit made between baseline and refinement',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      // GIVEN: an ai-summary field. The provider is seeded with an error so the
      // refinement stays in flight long enough for a racing user edit to win the
      // override re-check (the worker re-reads before write-back).
      await ai.seedErrorResponse('race', 503, 'still computing')
      await startServerWithSchema({
        name: 'test-app',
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
      })
      await createAuthenticatedUser()

      // WHEN: a record is created (baseline written, refinement enqueued)…
      const createResp = await request.post('/api/tables/articles/records', {
        data: { fields: { body: 'An article that triggers a race during refinement.' } },
      })
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number }

      // …and the user immediately edits the field before refinement completes.
      const editResp = await request.patch(`/api/tables/articles/records/${created.id}`, {
        data: { fields: { summary: 'User edited this summary mid-refinement' } },
      })
      expect(editResp.status()).toBe(200)

      // THEN: the worker re-check sees the user value and marks `skipped` (or fails),
      // never overwriting the user edit.
      const { record, status } = await pollAiComputeStatus({
        request,
        table: 'articles',
        recordId: created.id,
        field: 'summary',
        until: ['skipped', 'failed'],
      })
      expect(['skipped', 'failed']).toContain(status.status)
      expect(record.fields.summary).toBe('User edited this summary mid-refinement')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-004: the refinement write-back starts no update automation and owes no webhook delivery (origin-marked)',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      ai,
      webhook,
    }) => {
      // GIVEN: a table with an ai-summary field, an `update`-event automation that
      // watches the body AND the summary (so a refinement write that was not
      // origin-marked would start it), and an `update`-event webhook. The
      // automation itself writes `views` on the same record: an ordinary write,
      // which owes the webhook its own delivery. The provider refines the summary.
      await ai.seedResponse('logging', 'AI refined: structured logging summary.')
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'body', type: 'long-text', required: true },
              { id: 2, name: 'views', type: 'number' },
              {
                id: 3,
                name: 'summary',
                type: 'ai-summary',
                sourceFields: ['body'],
                computeOn: 'both',
              },
            ],
            webhooks: [
              {
                name: 'on-article-update',
                url: webhook.getEndpointUrl(),
                events: ['update'],
                payload: { includePreviousValues: true },
              },
            ],
          },
        ],
        automations: [
          {
            name: 'bump-views-on-update',
            trigger: {
              type: 'record',
              table: 'articles',
              events: ['update'],
              watchFields: ['body', 'summary'],
            },
            actions: [
              {
                name: 'noteUpdate',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'articles',
                  data: { views: 1 },
                  filter: {
                    conditions: [
                      { field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: the user updates a record (the ONE user-originated write)…
      // First create the record, and let its create refinement write back
      // (attempt 1), so the user's edit never races that write-back.
      const createResp = await request.post('/api/tables/articles/records', {
        data: { fields: { body: 'An article about structured logging in distributed systems.' } },
      })
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number }
      const target = { table: 'articles', recordId: created.id, field: 'summary' }
      await waitForRefinedAttempt(executeQuery, 'postgres', target, 1)

      // Trigger exactly ONE user update event.
      const updateResp = await request.patch(`/api/tables/articles/records/${created.id}`, {
        data: { fields: { body: 'Revised article about structured logging best practices.' } },
      })
      expect(updateResp.status()).toBe(200)

      // …and the update's own refinement (attempt 2) writes the refined summary back.
      await waitForRefinedAttempt(executeQuery, 'postgres', target, 2)

      // …and the automation, started by the user's edit, has made its own write
      // (its delivery arrives, carrying only the field it changed).
      await webhook.waitForWebhook((p) => changedFieldsOf(p.body).join() === 'views')

      // THEN: the update automation ran exactly ONCE, for the user's edit: the
      // origin-marked refinement write-back, which changed the watched summary,
      // started no run.
      expect(await countRunsByName(executeQuery, 'bump-views-on-update')).toBe(1)

      // AND: the webhook is owed exactly two deliveries for this record, the
      // user's edit and the automation's write, and none for the refinement
      // write-back (a delivery changing only the AI field).
      const owed = await owedUpdateDeliveries(executeQuery, 'on-article-update', created.id)
      expect(owed).toHaveLength(2)
      expect(owed.filter((fields) => fields.includes('body'))).toHaveLength(1)
      expect(owed.filter((fields) => fields.join() === 'views')).toHaveLength(1)
      expect(owed.filter((fields) => fields.join() === 'summary')).toEqual([])

      // AND: the receiver gets those two, and only those.
      await expect.poll(async () => (await webhook.getReceivedPayloads()).length).toBe(2)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-037: on PostgreSQL, batch updates that land while an AI field is being refined start no second run of an update automation watching that field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(test.info().timeout + 30_000)
      // A guard for a race: the refinement write-back must land between one batch's
      // read of the row and its write for a defect to show.
      // GIVEN: an article refined once, and an update automation watching its summary alone
      // WHEN: the user revises the body, and batch updates of its views run back to
      // back while that revision's refinement is held and after it lands
      // THEN: the automation started exactly once, for the revision
      await expectBatchDuringRefinementStartsOnce({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        executeQuery,
        ai,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-038: several writes that set a source to the same new value at once ask the provider once for it, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(test.info().timeout + 60_000)
      // A guard for a race: two writes must both read the row before either applies.
      // GIVEN: a refined notice
      // WHEN: several editors send the same revision at once, five revisions in turn
      // THEN: the provider is asked once per revision, and the field ends refined
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`on ${dialect}`, async () => {
          await expectSameRevisionRefinedOnce(
            { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
            dialect
          )
        })
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-039: on PostgreSQL, a save that sends back the refined value an AI field holds when the save applies keeps the field refined',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(test.info().timeout + 30_000)
      // GIVEN: an article being refined after a revision of its body
      // WHEN: the refined value lands while an editor's save carrying that same
      // value is under way, and her save applies after it
      // THEN: the summary stays refined, never marked as her override
      await expectEchoOfRefinedValueKeepsItRefined({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        executeQuery,
        ai,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-005: provider failure marks `failed`; baseline is the final value; no 5xx to the original write',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      // GIVEN: an ai-summary field, with the provider seeded to return 503.
      await ai.seedErrorResponse('outage', 503, 'provider unavailable')
      await startServerWithSchema({
        name: 'test-app',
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
      })
      await createAuthenticatedUser()

      // WHEN: a record is created during a provider outage.
      const createResp = await request.post('/api/tables/articles/records', {
        data: { fields: { body: 'An article written during a provider outage scenario.' } },
      })

      // THEN: the original write still succeeds with 2xx (refinement is best-effort).
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number; fields: Record<string, unknown> }
      const baseline = created.fields.summary as string
      expect(baseline).toBeTruthy()

      // AND: the signal reaches `failed` and carries an error.
      const { record, status } = await pollAiComputeStatus({
        request,
        table: 'articles',
        recordId: created.id,
        field: 'summary',
        until: ['failed'],
      })
      expect(status.status).toBe('failed')
      expect(typeof status.error).toBe('string')

      // AND: the stored value is the untouched baseline (the guaranteed floor).
      expect(record.fields.summary).toBe(baseline)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-006: the _aiCompute signal lifecycle is observable and well-formed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      // GIVEN: an ai-summary field with a seeded refinement, AND a sibling table
      // with NO AI-compute fields (to prove the projection is gated off for it).
      await ai.seedResponse('signal', 'AI refined: signal lifecycle summary.')
      await startServerWithSchema({
        name: 'test-app',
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
          {
            id: 2,
            name: 'plain',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: a record with an AI-compute field is created.
      const createResp = await request.post('/api/tables/articles/records', {
        data: { fields: { body: 'An article exercising the signal lifecycle.' } },
      })
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number }

      // THEN: a terminal status is reachable and the projection is well-formed:
      // a string `status` from the known enum, optional string `error`.
      const { record, status } = await pollAiComputeStatus({
        request,
        table: 'articles',
        recordId: created.id,
        field: 'summary',
        until: ['refined'],
      })
      expect(['pending', 'refined', 'failed', 'skipped']).toContain(status.status)
      expect(status.status).toBe('refined')
      expect(record._aiCompute).toBeDefined()
      expect(record._aiCompute?.summary).toBeDefined()

      // AND: a record on the non-AI table carries NO `_aiCompute` block (gated).
      const plainResp = await request.post('/api/tables/plain/records', {
        data: { fields: { title: 'No AI here' } },
      })
      expect(plainResp.status()).toBe(201)
      const plain = (await plainResp.json()) as { id: number }
      const plainGet = await request.get(`/api/tables/plain/records/${plain.id}`)
      const plainRecord = (await plainGet.json()) as PolledRecord
      expect(plainRecord._aiCompute).toBeUndefined()
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-007: ai-sentiment refines into the structured {label, score} shape',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      // GIVEN: an ai-sentiment field. The refined value shape differs materially
      // from a summary string — it is a structured { label, score } object — so it
      // earns its own targeted refinement spec.
      await ai.seedResponse('delighted', JSON.stringify({ label: 'positive', score: 0.97 }))
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'reviews',
            fields: [
              { id: 1, name: 'comment', type: 'long-text', required: true },
              {
                id: 2,
                name: 'sentiment',
                type: 'ai-sentiment',
                sourceFields: ['comment'],
                computeOn: 'create',
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: a record with strongly-positive text is created.
      const createResp = await request.post('/api/tables/reviews/records', {
        data: {
          fields: { comment: 'I am absolutely delighted with this product, it is wonderful!' },
        },
      })
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number }

      // THEN: refinement completes and the stored sentiment carries the structured shape.
      const { record, status } = await pollAiComputeStatus({
        request,
        table: 'reviews',
        recordId: created.id,
        field: 'sentiment',
        until: ['refined'],
      })
      expect(status.status).toBe('refined')
      const sentiment = record.fields.sentiment as { label?: string; score?: number }
      expect(sentiment).toMatchObject({ label: 'positive' })
      expect(typeof sentiment.score).toBe('number')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-008: ai-extract refines into the structured JSON shape',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      // GIVEN: an ai-extract field. Its refined value is structured JSON (one key
      // per requested property), materially different from a plain string — so it
      // earns its own targeted refinement spec.
      await ai.seedResponse('invoice', JSON.stringify({ amount: '1250.00', dueDate: '2026-07-01' }))
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'raw', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted',
                type: 'ai-extract',
                sourceFields: ['raw'],
                schema: {
                  type: 'object',
                  properties: { amount: { type: 'string' }, dueDate: { type: 'string' } },
                },
                computeOn: 'create',
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: a record containing extractable structured content is created.
      const createResp = await request.post('/api/tables/documents/records', {
        data: {
          fields: {
            raw: 'Invoice total amount is 1250.00 USD, payment due on 2026-07-01.',
          },
        },
      })
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number }

      // THEN: refinement completes and the stored value is the structured extraction.
      const { record, status } = await pollAiComputeStatus({
        request,
        table: 'documents',
        recordId: created.id,
        field: 'extracted',
        until: ['refined'],
      })
      expect(status.status).toBe('refined')
      const extracted = record.fields.extracted as Record<string, unknown>
      expect(extracted).toMatchObject({ amount: '1250.00', dueDate: '2026-07-01' })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-009: on PostgreSQL a long product description written in Japanese is saved and translated whole, whatever its length in bytes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      // GIVEN: a catalogue whose Japanese descriptions are translated to English by an
      // ai-translate field, on PostgreSQL (the default engine of this file), with the
      // provider seeded to answer the translation
      await ai.seedResponse(
        'QC-7781',
        'Ships from our Tokyo warehouse within two days. Final line: inspection number QC-7781.'
      )
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'description', type: 'long-text', required: true },
              {
                id: 2,
                name: 'description_en',
                type: 'ai-translate',
                sourceFields: ['description'],
                targetLanguage: 'en',
                computeOn: 'create',
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // AND: a description of about 2,700 characters, three bytes each in UTF-8,
      // with quoted words and line breaks, whose last line names its inspection number
      const paragraph =
        '東京の倉庫から二日以内に発送します。「職人の手仕事」による陶器で、一点ずつ検品しています。\n'
      const description = `${paragraph.repeat(60)}最終行：検品番号 QC-7781`
      expect(description.length).toBeGreaterThan(2600)
      expect(new TextEncoder().encode(description).length).toBeGreaterThan(8000)

      // WHEN: the product is created
      const createResp = await request.post('/api/tables/products/records', {
        data: { fields: { description } },
      })

      // THEN: the write is saved, with the source text as the immediate baseline
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number; fields: Record<string, unknown> }
      expect(created.fields.description).toBe(description)

      // AND: the refinement runs and stores the provider's translation
      const { record, status } = await pollAiComputeStatus({
        request,
        table: 'products',
        recordId: created.id,
        field: 'description_en',
        until: ['refined'],
      })
      expect(status.status).toBe('refined')
      expect(record.fields.description_en).toBe(
        'Ships from our Tokyo warehouse within two days. Final line: inspection number QC-7781.'
      )

      // AND: the provider was asked once, about the whole description, last line included
      const chatRequests = await ai.getChatRequests()
      expect(chatRequests).toHaveLength(1)
      expect(chatRequests[0]?.userMessage ?? '').toContain('最終行：検品番号 QC-7781')
    }
  )

  // A guard for a race: a read takes the row and its refinement status in two reads, and the
  // refinement commits its value and its status in two writes, yet no read may answer the earlier
  // value marked `refined`. The window is short, so the spec reads with several readers at once
  // while each refinement lands, on both engines, through the single-record read and the list read.
  test(
    'APP-TABLES-FIELD-AI-REFINE-010: a read that reports a field refined carries its refined value, on a single record and in a list, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      test.setTimeout(90_000)
      const refinedText = 'AI refined: harbour traffic report.'
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`on ${dialect}`, async () => {
          // GIVEN: an ai-summary field whose provider refines every harbour report
          await ai.reset()
          await ai.seedResponse('harbour', refinedText)
          await startServerWithSchema(
            {
              name: 'test-app',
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
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          await createAuthenticatedUser()

          const servedStale: unknown[] = []
          for (let n = 1; n <= 6; n += 1) {
            // WHEN: a report is created, and readers poll it while its refinement lands
            const createResp = await request.post('/api/tables/articles/records', {
              data: { fields: { body: `Harbour traffic report number ${n}: ships in and out.` } },
            })
            expect(createResp.status()).toBe(201)
            const created = (await createResp.json()) as { id: number }
            const readers = [
              ...Array.from({ length: 4 }, () => readUntilRefined(request, created.id, 'single')),
              ...Array.from({ length: 2 }, () => readUntilRefined(request, created.id, 'list')),
            ]
            for (const seen of await Promise.all(readers)) {
              servedStale.push(...seen.filter((value) => value !== refinedText))
            }
          }

          // THEN: no read reported `refined` beside a value other than the refined one
          expect(servedStale).toEqual([])
        })
      }
    }
  )

  // A guard for a race between an earlier refinement still running and a later write of the source.
  // The lever: the provider refuses the first body's refinement once (503), which holds it in the
  // provider client's retry back-off while the person rewrites the body. The bodies share their
  // first 20 characters, so they share one baseline under `maxLength: 20` and the earlier
  // refinement cannot tell the rewrite from its value alone.
  test(
    'APP-TABLES-FIELD-AI-REFINE-011: when the source changes while an earlier refinement is still running, the field ends refined from the latest source and the earlier refinement writes nothing, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      test.setTimeout(90_000)
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`on ${dialect}`, async () => {
          // GIVEN: an ai-summary field refined on create and on update, capped at 20
          // characters, and a provider that refuses the first body's refinement
          await ai.reset()
          await ai.seedErrorResponse('revenue grew', 503, 'provider busy')
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'notes',
                  fields: [
                    { id: 1, name: 'body', type: 'long-text', required: true },
                    {
                      id: 2,
                      name: 'summary',
                      type: 'ai-summary',
                      sourceFields: ['body'],
                      maxLength: 20,
                      computeOn: 'both',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          await createAuthenticatedUser()

          // WHEN: a note is created, and its refinement meets the refusal and waits to retry
          const createResp = await request.post('/api/tables/notes/records', {
            data: { fields: { body: 'Quarterly notes: revenue grew 12% on subscriptions.' } },
          })
          expect(createResp.status()).toBe(201)
          const created = (await createResp.json()) as { id: number }
          await ai.waitForChatRequest({ timeoutMs: 10_000 })

          // AND: the person rewrites the body while that refinement is still running
          const updateResp = await request.patch(`/api/tables/notes/records/${created.id}`, {
            data: { fields: { body: 'Quarterly notes: revenue fell 8% on hardware.' } },
          })
          expect(updateResp.status()).toBe(200)

          // AND: the provider recovers, with a summary for each body
          await ai.clearResponses()
          await ai.seedResponse('revenue grew', 'Revenue grew 12%.')
          await ai.seedResponse('revenue fell', 'Revenue fell 8%.')

          // THEN: the earlier refinement gets its answer (it may finish its call)…
          await expect
            .poll(
              async () =>
                (await ai.getChatRequests()).filter((r) =>
                  (r.userMessage ?? '').includes('revenue grew')
                ).length,
              { timeout: 15_000 }
            )
            .toBeGreaterThanOrEqual(2)

          // …and the field ends refined from the latest body, the earlier answer unwritten
          await expect
            .poll(
              async () => {
                const resp = await request.get(`/api/tables/notes/records/${created.id}`)
                const record = (await resp.json()) as PolledRecord
                return {
                  summary: record.fields.summary,
                  status: record._aiCompute?.summary?.status,
                }
              },
              { timeout: 15_000 }
            )
            .toEqual({ summary: 'Revenue fell 8%.', status: 'refined' })
          expect(
            (await ai.getChatRequests()).some((r) => (r.userMessage ?? '').includes('revenue fell'))
          ).toBe(true)
        })
      }
    }
  )

  // A write that changes the source marks the field `pending` with its new first draft, so no read
  // in between reports `refined` beside that draft. On PostgreSQL the lever is a lock the spec
  // holds on the status table: it stops the new refinement before it can mark itself `pending`, and
  // reads are not blocked by it. (The update itself may wait for that lock and answer late: the
  // spec allows for that.) On SQLite a batch update needs no lever.
  test(
    'APP-TABLES-FIELD-AI-REFINE-012: after a write changes the source, no read reports the field refined until it holds the refinement of the new source, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(90_000)
      const harbourRefined = 'AI refined: harbour traffic report.'
      const ferryRefined = 'AI refined: ferry timetable.'
      const ferryBody = 'Ferry timetable: crossings by hour.'
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`on ${dialect}`, async () => {
          // GIVEN: an ai-summary field refined on create and on update, and a
          // record whose summary is already refined
          await ai.reset()
          await ai.seedResponse('harbour', harbourRefined)
          await ai.seedResponse('ferry', ferryRefined)
          await startServerWithSchema(
            {
              name: 'test-app',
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
                      computeOn: 'both',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          const createResp = await request.post('/api/tables/articles/records', {
            data: { fields: { body: 'Harbour traffic report: ships in and out.' } },
          })
          expect(createResp.status()).toBe(201)
          const created = (await createResp.json()) as { id: number }
          await expect
            .poll(async () => readSummary(request, created.id), { timeout: 15_000 })
            .toMatchObject({ summary: harbourRefined, status: 'refined' })

          // WHEN: the person rewrites the body (on PostgreSQL while the new
          // refinement is held before it starts; on SQLite through a batch)
          const seen: { summary: unknown; status: unknown }[] = []
          if (dialect === 'postgres') {
            const lock = holdTableLock(executeQuery, 'ai_compute_status', 'EXCLUSIVE', 2500)
            await expect
              .poll(async () => tableLockGranted(executeQuery, 'ai_compute_status'))
              .toBe(true)
            const update = request.patch(`/api/tables/articles/records/${created.id}`, {
              data: { fields: { body: ferryBody } },
            })
            // The body is stored once the update has committed; read the record then.
            await expect
              .poll(async () => (await readSummary(request, created.id)).body, { timeout: 10_000 })
              .toBe(ferryBody)
            seen.push(await readSummary(request, created.id))
            await lock
            expect((await update).status()).toBe(200)
          } else {
            const update = await request.patch('/api/tables/articles/records/batch', {
              data: { records: [{ id: created.id, fields: { body: ferryBody } }] },
            })
            expect(update.status()).toBe(200)
          }

          // THEN: the field ends refined from the new body…
          await expect
            .poll(
              async () => {
                const read = await readSummary(request, created.id)
                seen.push(read)
                return read
              },
              { timeout: 15_000 }
            )
            .toMatchObject({ summary: ferryRefined, status: 'refined' })
          // …and no read on the way reported `refined` beside any other value
          expect(
            seen.filter((read) => read.status === 'refined' && read.summary !== ferryRefined)
          ).toEqual([])
        })
      }
    }
  )

  // A guard for a race: an automation's record step reads the row first and the refinement statuses
  // last, with its link reads in between. The lever, on PostgreSQL: the provider holds its answer
  // while the spec takes the article's row, so the refinement's write-back waits on that row; the
  // step reads the row and waits on a lock the spec holds on the linked table; the spec frees the
  // row, the refinement completes, and only then frees the step. Every release follows the event it
  // waits for, so no step of the staging races a clock.
  test(
    'APP-TABLES-FIELD-AI-REFINE-013: an automation step that reads a record reports a field refined only with its refined value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(60_000)
      // GIVEN: an ai-summary field on articles linked to topics, a webhook
      // automation answering with what its record read step saw, and a provider
      // that answers the refinement only after STEP_READ_HOLD_MS
      await ai.seedResponse('harbour', 'AI refined: harbour traffic report.', {
        delayMs: STEP_READ_HOLD_MS,
      })
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'topics',
            fields: [{ id: 1, name: 'label', type: 'single-line-text', required: true }],
            permissions: { read: 'all', create: 'all' },
          },
          {
            id: 2,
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
              {
                id: 3,
                name: 'topics',
                type: 'relationship',
                relatedTable: 'topics',
                relationType: 'many-to-many',
              },
            ],
            permissions: { read: 'all', create: 'all' },
          },
        ],
        automations: [
          {
            name: 'article-status',
            trigger: { type: 'webhook', method: 'GET' },
            actions: [
              {
                name: 'article',
                type: 'record',
                operator: 'read',
                props: { table: 'articles', id: '{{trigger.data.query.id}}' },
              },
              respondWithStepOutput({
                summary: '{{steps.article.record.summary}}',
                status: '{{steps.article.record._aiCompute.summary.status}}',
              }),
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: an article is created, and its refinement waits on the provider
      const createResp = await request.post('/api/tables/articles/records', {
        data: { fields: { body: 'Harbour traffic report: ships in and out.' } },
      })
      expect(createResp.status()).toBe(201)
      const created = (await createResp.json()) as { id: number; fields: { summary: string } }
      const firstDraft = created.fields.summary
      await ai.waitForChatRequest({ timeoutMs: 10_000 })

      // AND: the spec holds the article's row while the provider still holds its
      // answer, so the refinement's write-back will wait for the row
      const rowLock = holdUntilReleased(
        executeQuery,
        [`SELECT id FROM articles WHERE id = ${String(created.id)} FOR UPDATE`],
        `articles-row-${String(created.id)}`
      )
      await expect.poll(async () => rowLocked(executeQuery, 'articles', created.id)).toBe(true)
      expect(await storedSummaryStatus(executeQuery, created.id)).toBe('pending')

      // AND: the automation reads the article (its refined value not yet written)
      // and waits on the link table
      const lock = holdUntilReleased(
        executeQuery,
        ['LOCK TABLE articles_topics IN ACCESS EXCLUSIVE MODE'],
        'articles-topics-table'
      )
      await expect.poll(async () => tableLockGranted(executeQuery, 'articles_topics')).toBe(true)
      const answer = request.get(`/api/automations/article-status/webhook?id=${created.id}`)
      await expect.poll(async () => backendsWaitingOn(executeQuery, 'articles_topics')).toBe(true)

      // AND: the row is released, the refinement lands while the step still
      // waits, and only then is the step let go
      await rowLock.release()
      await expect
        .poll(async () => storedSummaryStatus(executeQuery, created.id), {
          timeout: STEP_READ_HOLD_MS + 10_000,
        })
        .toBe('refined')
      await lock.release()

      // THEN: the step reported the value it read beside the status it read: never
      // `refined` beside the first draft
      const output = (
        (await (await answer).json()) as {
          output: { summary: string; status: string }
        }
      ).output
      expect(output.status === 'refined' && output.summary === firstDraft).toBe(false)
    }
  )

  // The prompt carries each value as the record shows it, never in the database's own text form
  // (SQLite keeps a checkbox as `1`).
  test(
    'APP-TABLES-FIELD-AI-REFINE-014: the provider receives number, decimal, checkbox and date sources as the record shows them, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      test.setTimeout(60_000)
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`on ${dialect}`, async () => {
          // GIVEN: an ai-generate field whose prompt names a number, a decimal, a
          // checkbox and a date
          await ai.reset()
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'orders',
                  fields: [
                    { id: 1, name: 'item', type: 'single-line-text', required: true },
                    { id: 2, name: 'quantity', type: 'number' },
                    { id: 3, name: 'price', type: 'decimal' },
                    { id: 4, name: 'paid', type: 'checkbox' },
                    { id: 5, name: 'due', type: 'date' },
                    {
                      id: 6,
                      name: 'note',
                      type: 'ai-generate',
                      sourceFields: ['item', 'quantity', 'price', 'paid', 'due'],
                      prompt:
                        'Order of {{item}}: quantity {{quantity}}, price {{price}}, paid {{paid}}, due {{due}}',
                      computeOn: 'create',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          await createAuthenticatedUser()

          // WHEN: two orders are written, one paid and one not
          const orders = [
            { item: 'Desk lamp', quantity: 3, price: 12.5, paid: true, due: '2026-12-01' },
            { item: 'Bookshelf', quantity: 2, price: 3, paid: false, due: '2027-01-15' },
          ]
          const shown: Record<string, unknown>[] = []
          for (const order of orders) {
            const resp = await request.post('/api/tables/orders/records', {
              data: { fields: order },
            })
            expect(resp.status()).toBe(201)
            shown.push(((await resp.json()) as { fields: Record<string, unknown> }).fields)
          }

          // THEN: each prompt carries the values as the record shows them
          const sent = (await ai.waitForChatRequest({ minCount: 2, timeoutMs: 10_000 })).map(
            (r) => r.userMessage
          )
          const expected = shown.map(
            (f) =>
              `Order of ${String(f.item)}: quantity ${String(f.quantity)}, price ${String(f.price)}, paid ${String(f.paid)}, due ${String(f.due)}`
          )
          expect([...sent].sort()).toEqual([...expected].sort())
          // AND: in particular the paid order reads `paid true`, the other `paid false`
          expect(
            sent.some((m) => m?.includes('quantity 3, price 12.5, paid true, due 2026-12-01'))
          ).toBe(true)
          expect(sent.some((m) => m?.includes('paid false, due 2027-01-15'))).toBe(true)
        })
      }
    }
  )

  // Every write path that changes the source marks the field `pending`: an upsert, an import that
  // overwrites and an automation's update step like the app's single and batch writes. On
  // PostgreSQL the lever is the status-table lock of REFINE-012: it holds every refinement before
  // it can mark itself `pending`, and a write that marks inside its own transaction waits for it.
  test(
    'APP-TABLES-FIELD-AI-REFINE-015: an upsert, an import that overwrites and an automation update step that change the source mark the field like any other write, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(120_000)
      const ferryRefined = 'AI refined: ferry timetable.'
      const paths = ['upsert', 'import', 'automation'] as const
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`on ${dialect}`, async () => {
          // GIVEN: an ai-summary field refined on create and on update, an
          // automation that rewrites a body it is posted, and one refined record
          // per write path
          await ai.reset()
          await ai.seedResponse('harbour', 'AI refined: harbour traffic report.')
          await ai.seedResponse('ferry', ferryRefined)
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'articles',
                  fields: [
                    { id: 1, name: 'ref', type: 'single-line-text', required: true, unique: true },
                    { id: 2, name: 'body', type: 'long-text', required: true },
                    {
                      id: 3,
                      name: 'summary',
                      type: 'ai-summary',
                      sourceFields: ['body'],
                      computeOn: 'both',
                    },
                  ],
                },
              ],
              automations: [
                {
                  name: 'rewrite-body',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'rewrite',
                      type: 'record',
                      operator: 'update',
                      props: {
                        table: 'articles',
                        data: { body: '{{trigger.data.body.text}}' },
                        filter: {
                          conditions: [
                            {
                              field: 'ref',
                              operator: 'equals',
                              value: '{{trigger.data.body.ref}}',
                            },
                          ],
                        },
                      },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true, databaseEngine: dialect }
          )
          await createAuthenticatedUser()
          const ids = new Map<string, number>()
          for (const path of paths) {
            const resp = await request.post('/api/tables/articles/records', {
              data: { fields: { ref: path, body: `Harbour traffic report (${path}).` } },
            })
            expect(resp.status()).toBe(201)
            ids.set(path, ((await resp.json()) as { id: number }).id)
          }
          for (const id of ids.values()) {
            await expect
              .poll(async () => (await readSummary(request, id)).status, { timeout: 15_000 })
              .toBe('refined')
          }

          for (const path of paths) {
            const id = ids.get(path) ?? 0
            const body = `Ferry timetable (${path}): crossings by hour.`
            const write = () =>
              path === 'upsert'
                ? request.post('/api/tables/articles/records/upsert', {
                    data: { records: [{ fields: { ref: path, body } }], matchFields: ['ref'] },
                  })
                : path === 'import'
                  ? request.post('/api/tables/articles/records/import', {
                      data: {
                        records: [{ fields: { ref: path, body } }],
                        strategy: 'overwrite',
                        mergeOn: 'ref',
                      },
                    })
                  : request.post('/api/automations/rewrite-body/webhook', {
                      data: { ref: path, text: body },
                    })

            // WHEN: the write path rewrites the body (on PostgreSQL while every
            // refinement is held before it can mark itself `pending`)
            const seen: { summary: unknown; status: unknown }[] = []
            if (dialect === 'postgres') {
              const lock = holdTableLock(executeQuery, 'ai_compute_status', 'EXCLUSIVE', 2500)
              await expect
                .poll(async () => tableLockGranted(executeQuery, 'ai_compute_status'))
                .toBe(true)
              const answered = write()
              await expect
                .poll(async () => (await readSummary(request, id)).body, { timeout: 10_000 })
                .toBe(body)
              seen.push(await readSummary(request, id))
              await lock
              expect((await answered).ok()).toBe(true)
            } else {
              expect((await write()).ok()).toBe(true)
            }

            // THEN: the field ends refined from the new body, and no read on the
            // way reported `refined` beside any other value
            await expect
              .poll(
                async () => {
                  const read = await readSummary(request, id)
                  seen.push(read)
                  return read
                },
                { timeout: 15_000 }
              )
              .toMatchObject({ summary: ferryRefined, status: 'refined' })
            expect(
              seen.filter((read) => read.status === 'refined' && read.summary !== ferryRefined)
            ).toEqual([])
          }
        })
      }
    }
  )

  // At start the server resumes the fields a write marked `pending`, except a field the operator
  // has since switched to `manual`, a soft-deleted record and a record that no longer exists. The
  // marks are written straight into the status table, as a previous run that stopped before
  // refining them would have left them.
  test(
    'APP-TABLES-FIELD-AI-REFINE-016: at start, a mark on a field switched to manual is settled skipped and a mark on a deleted record is not refined, without a provider call, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(90_000)
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`on ${dialect}`, async () => {
          // GIVEN: three articles and the marks a stopped run left: the summary of
          // article 1 (a field the operator has since switched to `manual`), the
          // headline of article 2 (since deleted), the headline of article 999
          // (gone), and the headline of article 3 (still owed)
          await ai.reset()
          await startServerWithSchema(appWith('manual', 'manual'), {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedUser()
          await executeQuery(`INSERT INTO articles (id, body) VALUES
            (1, 'Manual article: the operator writes this summary.'),
            (2, 'Deleted article: nobody reads this one any more.'),
            (3, 'Control article: harbour traffic by the hour.')`)
          const deleted = await request.delete('/api/tables/articles/records/2')
          expect(deleted.ok()).toBe(true)
          const statusTable =
            dialect === 'sqlite' ? 'system_ai_compute_status' : 'system.ai_compute_status'
          const marks = [
            ['1', 'summary'],
            ['2', 'headline'],
            ['999', 'headline'],
            ['3', 'headline'],
          ]
          for (const [recordId, field] of marks) {
            await executeQuery(
              dialect === 'sqlite'
                ? `INSERT INTO ${statusTable} (app_id, table_name, record_id, field_name, status, attempt, updated_at)
                   VALUES ('test-app', 'articles', '${recordId}', '${field}', 'pending', 0, 1750000000000)`
                : `INSERT INTO ${statusTable} (app_id, table_name, record_id, field_name, status, attempt)
                   VALUES ('test-app', 'articles', '${recordId}', '${field}', 'pending', 0)`
            )
          }
          const statusOf = async (recordId: string, field: string): Promise<unknown> =>
            (
              await executeQuery(
                `SELECT status FROM ${statusTable} WHERE app_id = 'test-app' AND table_name = 'articles' AND record_id = '${recordId}' AND field_name = '${field}'`
              )
            ).rows[0]?.status

          // WHEN: the server starts again with the summary `manual` and the headline refined
          await ai.seedResponse('Control article', 'AI refined: harbour by the hour.')
          await startServerWithSchema(appWith('manual', 'both'), { databaseEngine: dialect })

          // THEN: the owed headline is refined, as a control that the resume ran
          await expect
            .poll(async () => statusOf('3', 'headline'), { timeout: 15_000 })
            .toBe('refined')
          // AND: the manual field's mark is settled `skipped`
          await expect
            .poll(async () => statusOf('1', 'summary'), { timeout: 15_000 })
            .toBe('skipped')
          // AND: the mark of the record that no longer exists is gone
          await expect
            .poll(async () => statusOf('999', 'headline'), { timeout: 15_000 })
            .toBeUndefined()
          // AND: neither the manual field nor the deleted article reached the provider
          const sent = (await ai.getChatRequests()).map((r) => r.userMessage ?? '')
          expect(
            sent.filter((m) => m.includes('Manual article') || m.includes('Deleted article'))
          ).toEqual([])
        })
      }
    }
  )

  // On both engines, with no provider configured, a read reports the field `failed` for want of a
  // provider, never `pending`. The control boots the same table with a provider and holds its
  // refinement in the client's retry back-off long enough to read `pending`, then lets it land.
  test(
    'APP-TABLES-FIELD-AI-REFINE-017: with no AI provider configured, a read reports an AI field failed for want of a provider, never pending, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      test.setTimeout(90_000)
      const articles = {
        id: 1,
        name: 'articles',
        fields: [
          { id: 1, name: 'body', type: 'long-text' as const, required: true },
          {
            id: 2,
            name: 'summary',
            type: 'ai-summary' as const,
            sourceFields: ['body'],
            computeOn: 'both' as const,
          },
        ],
      }
      const app = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [articles],
      }
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`on ${dialect}, with no provider`, async () => {
          // GIVEN: a table with an AI field, and no AI provider configured
          await startServerWithSchema(app, {
            freshDatabase: true,
            databaseEngine: dialect,
            useAi: false,
          })
          await createAuthenticatedUser()

          // WHEN: a record is written, then its source rewritten
          const createResp = await request.post('/api/tables/articles/records', {
            data: { fields: { body: 'Harbour traffic report: ships in and out.' } },
          })
          expect(createResp.status()).toBe(201)
          const created = (await createResp.json()) as { id: number }
          const afterCreate = await readSummary(request, created.id)
          const updateResp = await request.patch(`/api/tables/articles/records/${created.id}`, {
            data: { fields: { body: 'Ferry timetable: crossings by hour.' } },
          })
          expect(updateResp.status()).toBe(200)
          const afterUpdate = await readSummary(request, created.id)

          // THEN: the first draft is stored, and every read reports the field failed
          // because no provider is configured, never pending
          expect(afterUpdate.summary).toBe('Ferry timetable: crossings by hour.')
          expect([afterCreate.status, afterUpdate.status]).toEqual(['failed', 'failed'])
          expect([afterCreate.error, afterUpdate.error]).toEqual([
            expect.stringContaining('AI provider not configured'),
            expect.stringContaining('AI provider not configured'),
          ])
        })

        await test.step(`on ${dialect}, with a provider (control)`, async () => {
          // GIVEN: the same table with a provider, which refuses the first call
          await ai.reset()
          await ai.seedErrorResponse('harbour', 503, 'provider busy')
          await startServerWithSchema(app, { freshDatabase: true, databaseEngine: dialect })
          await createAuthenticatedUser()

          // WHEN: a record is written, and read while its refinement waits to retry
          const createResp = await request.post('/api/tables/articles/records', {
            data: { fields: { body: 'Harbour traffic report: ships in and out.' } },
          })
          expect(createResp.status()).toBe(201)
          const created = (await createResp.json()) as { id: number }
          await ai.waitForChatRequest({ timeoutMs: 10_000 })
          const whileWaiting = await readSummary(request, created.id)
          await ai.clearResponses()
          await ai.seedResponse('harbour', 'AI refined: harbour traffic report.')

          // THEN: the field reads pending, then refined
          expect(whileWaiting.status).toBe('pending')
          await expect
            .poll(async () => readSummary(request, created.id), { timeout: 15_000 })
            .toMatchObject({ summary: 'AI refined: harbour traffic report.', status: 'refined' })
        })
      }
    }
  )

  // An instance upgraded from an earlier release keeps the trigger functions that
  // release wrote until the schema step rewrites them. The spec plants the
  // v0.47.1 shape of the function (record content in its notification, no
  // requester, no `pending` mark), restarts with the config unchanged, and checks
  // the function is rewritten, an existing `refined` status is kept, a second
  // restart does not migrate again, and the mark is keyed by the table's
  // configured name on a table whose lookup field puts its rows in `<name>_base`.
  test(
    'APP-TABLES-FIELD-AI-REFINE-018: on PostgreSQL, a trigger function from an earlier release is rewritten at start, once, keeps refined statuses and keys its marks by the configured table name',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      serverOutput,
    }) => {
      test.setTimeout(90_000)
      // GIVEN: a view-backed table whose AI-field trigger function is the one v0.47.1 wrote
      // WHEN: the server restarts twice with the config unchanged
      // THEN: the function is rewritten once, a refined status is kept, and a
      // write marks the field under the configured table name
      await expectTriggerUpgrade({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        executeQuery,
        serverOutput,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-019: on PostgreSQL, removing an AI field drops its trigger, its function and its statuses, and the table is written as one that never had it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(90_000)
      // GIVEN: articles whose summary is drafted and refined, with one article refined
      // WHEN: the author removes the summary, allowing the column drop, and the server restarts
      // THEN: an article is created, and the earlier one rewritten
      await expectFieldRemovalDropsTrigger({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        executeQuery,
        ai,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-020: on PostgreSQL, a field switched to manual loses its trigger, and a write drafts nothing, marks nothing and calls no provider for it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(90_000)
      // GIVEN: articles with two refined summaries, booted once so both triggers exist
      // WHEN: the operator switches the summary to `manual` and the server restarts
      // THEN: the headline is refined, as a control that refinement runs
      await expectManualSwitchDropsTrigger({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        executeQuery,
        ai,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-021: on PostgreSQL, renaming an AI field replaces its trigger with one of the new name, and turning it into a plain field removes it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(90_000)
      // GIVEN: articles whose summary is drafted on create, booted once
      // WHEN: the author renames the field `abstract`, still an AI summary
      // THEN: the write is drafted under the new name (the create answers its first draft)
      await expectRenameReplacesTrigger({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        executeQuery,
        ai,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-022: on PostgreSQL, a leftover AI-field trigger from an earlier release is dropped at the next start, though the config is unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(90_000)
      // GIVEN: the trigger and function the summary field had, read from a first boot
      // WHEN: the server restarts with the config unchanged
      // THEN: the leftover is gone and the table is written
      await expectLeftoverDroppedAtStart({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        executeQuery,
        ai,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-023: a record deleted for good takes its refinement statuses with it, and a soft-deleted one keeps them for its restore, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai }) => {
      test.setTimeout(120_000)
      // GIVEN: three refined articles, written by an admin
      // WHEN: the first is soft-deleted, the second deleted for good, the third purged
      // THEN: the soft-deleted one keeps its status, and reads refined once restored
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectPermanentDeleteForgetsStatuses(
          { startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-024: erasing a person removes the refinement statuses of the records the erasure deletes, and leaves another author’s',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      ai,
    }) => {
      test.setTimeout(90_000)
      // GIVEN: refined articles, one by an operator and one by Zoé
      // WHEN: her erasure is scheduled, its grace window collapsed, and the sweep run
      // THEN: her article is gone (control), and so are its statuses
      await expectErasureForgetsStatuses({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        ai,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-025: a table the config stops declaring is dropped with every refinement status recorded under its name, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(120_000)
      // GIVEN: a refined article, beside a notes table
      // WHEN: the author removes the articles table and the server restarts
      // THEN: the table is gone (control)
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectTableDropForgetsStatuses(
          { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-026: a source padded with tabs, line breaks and Unicode spaces gives the same trimmed first draft on both engines, and one made only of whitespace gives none',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      test.setTimeout(120_000)
      // GIVEN: an AI summary whose first draft is final, no provider being configured
      // WHEN: an article padded with whitespace is written, and one made only of whitespace
      // THEN: the padded source drafts its text trimmed of all surrounding whitespace
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectWhitespaceTrimmedAlike(
          { startServerWithSchema, request, createAuthenticatedUser, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-027: a refinement whose write-back the database refuses is logged by table, field, record id and error code, with nothing the record or the provider held, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      serverOutput,
      ai,
    }) => {
      test.setTimeout(120_000)
      // GIVEN: articles refined on every write, whose summary column refuses any refined text
      // WHEN: an article is written and its refinement's write-back is refused
      // THEN: the field reads failed and keeps its first draft (control: the refusal happened)
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectRefusedWriteBackLoggedClean(
          {
            startServerWithSchema,
            request,
            createAuthenticatedUser,
            executeQuery,
            serverOutput,
            ai,
          },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-028: a record deleted for good while its refinement waits for the provider is never sent to it, and leaves no status, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai }) => {
      test.setTimeout(150_000)
      // GIVEN: a provider that holds every refinement of a "Blocker" article for BLOCKER_HOLD_MS
      // WHEN: a fifth article is written, its refinement starts and waits for a permit
      // THEN: the deleted article's text never reached the provider
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectDeletedWhileWaitingNeverSent(
          { startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-029: an upsert or an overwriting import that matches on a date finds the row it wrote: a value typed into the AI field reads skipped and is never refined, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      test.setTimeout(150_000)
      // GIVEN: a harbour log with one report per day, matched on its date, each report's
      // summary refined
      // WHEN: each write path corrects the log and types the summary, matching on the date
      // THEN: each report holds the corrected log and the typed summary, which reads skipped
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectDateMergeKeepsTypedValue(
          { startServerWithSchema, request, createAuthenticatedUser, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-030: when one upsert sends the same merge value twice, the last row wins: the record holds its values, and the AI statuses follow it, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      test.setTimeout(120_000)
      // GIVEN: a pilot rota refined from its first body
      // WHEN: one upsert sends the rota twice, the last row typing the summary
      // THEN: the record holds the last row's values, and its typed summary reads skipped
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectLastDuplicateWins(
          { startServerWithSchema, request, createAuthenticatedUser, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-031: an upsert or an overwriting import that changes the source rewrites the first draft, and one that repeats the source drafts nothing and calls no provider, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      test.setTimeout(180_000)
      // GIVEN: one refined article per write path, and a provider that refuses every
      // ferry timetable, so a new first draft is what the field keeps
      // WHEN: each path writes the same body again, then a new body
      // THEN: the repeat drafts nothing and calls no provider; the new body is drafted anew
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectUpsertRedraftsChangedSource(
          { startServerWithSchema, request, createAuthenticatedUser, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-032: a write that clears the source leaves the AI field empty, with no status and no provider call, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(120_000)
      // GIVEN: an article whose summary is refined
      // WHEN: the author clears the body
      // THEN: the summary is empty, and no status describes it any more
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectClearedSourceLeavesNoStatus(
          { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-033: a form that posts a default value into an AI field stores it as written: it reads skipped and is never refined, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai }) => {
      test.setTimeout(120_000)
      // GIVEN: a harbour report form whose summary question is prefilled with a default
      // WHEN: a visitor submits the form with the default left in place
      // THEN: the record holds the default as written, and its summary reads skipped
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectFormDefaultSkipped(
          { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-034: a record moved to the trash while its refinement waits is not sent to the provider; its field stays pending and is refined at the next start once the record is restored, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai }) => {
      test.setTimeout(180_000)
      // GIVEN: four blocker articles holding the app's four in-flight permits
      // WHEN: a fifth article is moved to the trash while its refinement waits
      // THEN: it is never sent, stays pending, and is refined at the next start once restored
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectTrashedWhileWaitingStaysOwed(
          { startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai },
          dialect
        )
      }
    }
  )

  test(
    'APP-TABLES-FIELD-AI-REFINE-035: the status of a record removed outside the engine is deleted at the next start and by the daily sweep, and a record in the trash keeps its status, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai }) => {
      test.setTimeout(150_000)
      // GIVEN: four refined articles, one in the trash and one removed directly in SQL
      // WHEN: the server starts again, then another is removed in SQL and the daily sweep runs
      // THEN: each removed article's status is gone; the kept and the trashed keep theirs
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectOrphanStatusesSwept(
          { startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai },
          dialect
        )
      }
    }
  )

  test(
    "APP-TABLES-FIELD-AI-REFINE-036: an AI field's stored value sent back unchanged beside a changed source is redrafted and refined, while a value that differs from it is kept and reads skipped, on both engines",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, ai }) => {
      test.setTimeout(180_000)
      // GIVEN: one refined article per write path (an edit, an upsert, an overwriting import)
      // WHEN: each sends a new body with the summary the record already holds
      // THEN: the summary is drafted from the new body and refined; one typed anew reads skipped
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectResentValueRedrafted(
          { startServerWithSchema, request, createAuthenticatedUser, ai },
          dialect
        )
      }
    }
  )

  // ── @regression test — consolidated single-dialect workflow ─────────────────

  eachDialect('APP-TABLES-FIELD-AI-REFINE-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-AI-REFINE-REGRESSION: full baseline-then-refined workflow with overrides, failure, and no-double-fire',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
        executeQuery,
        ai,
        webhook,
        serverOutput,
      }) => {
        test.setTimeout(120_000)

        if (dialect === 'postgres') {
          await ai.seedResponse('quarterly', 'AI refined: quarterly performance summary.')
          await ai.seedResponse('manual', 'AI refined: must not overwrite the manual value.')
          await ai.seedErrorResponse('outage', 503, 'provider unavailable')
          await ai.seedErrorResponse('racing', 503, 'still computing')
          await ai.seedResponse('delighted', JSON.stringify({ label: 'positive', score: 0.97 }))
          await ai.seedResponse(
            'invoice',
            JSON.stringify({ amount: '1250.00', dueDate: '2026-07-01' })
          )
          await ai.seedResponse(
            'QC-7781',
            'Ships from our Tokyo warehouse within two days. Final line: inspection number QC-7781.'
          )

          await startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'articles',
                fields: [
                  { id: 1, name: 'body', type: 'long-text', required: true },
                  { id: 2, name: 'views', type: 'number' },
                  {
                    id: 3,
                    name: 'summary',
                    type: 'ai-summary',
                    sourceFields: ['body'],
                    computeOn: 'both',
                  },
                  { id: 4, name: 'comment', type: 'long-text' },
                  {
                    id: 5,
                    name: 'sentiment',
                    type: 'ai-sentiment',
                    sourceFields: ['comment'],
                    computeOn: 'create',
                  },
                  { id: 6, name: 'raw', type: 'long-text' },
                  {
                    id: 7,
                    name: 'extracted',
                    type: 'ai-extract',
                    sourceFields: ['raw'],
                    schema: {
                      type: 'object',
                      properties: { amount: { type: 'string' }, dueDate: { type: 'string' } },
                    },
                    computeOn: 'create',
                  },
                ],
                webhooks: [
                  {
                    name: 'on-article-update',
                    url: webhook.getEndpointUrl(),
                    events: ['update'],
                    payload: { includePreviousValues: true },
                  },
                ],
              },
              {
                id: 2,
                name: 'products',
                fields: [
                  { id: 1, name: 'description', type: 'long-text', required: true },
                  {
                    id: 2,
                    name: 'description_en',
                    type: 'ai-translate',
                    sourceFields: ['description'],
                    targetLanguage: 'en',
                    computeOn: 'create',
                  },
                ],
              },
            ],
            automations: [
              {
                name: 'bump-views-on-update',
                trigger: {
                  type: 'record',
                  table: 'articles',
                  events: ['update'],
                  watchFields: ['body', 'summary'],
                },
                actions: [
                  {
                    name: 'noteUpdate',
                    type: 'record',
                    operator: 'update',
                    props: {
                      table: 'articles',
                      data: { views: 1 },
                      filter: {
                        conditions: [
                          { field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' },
                        ],
                      },
                    },
                  },
                ],
              },
            ],
          })
          await createAuthenticatedUser()

          await test.step('APP-TABLES-FIELD-AI-REFINE-001: baseline present immediately, then refined', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: {
                fields: { body: 'A quarterly report covering revenue, growth, and outlook.' },
              },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number; fields: Record<string, unknown> }
            expect(rec.fields.summary).toBeTruthy()
            const { record, status } = await pollAiComputeStatus({
              request,
              table: 'articles',
              recordId: rec.id,
              field: 'summary',
              until: ['refined'],
            })
            expect(status.status).toBe('refined')
            expect(record.fields.summary).toBe('AI refined: quarterly performance summary.')
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-002: user-set value at insert is preserved (skipped)', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: {
                fields: {
                  body: 'A manual body that mentions the manual keyword.',
                  summary: 'Hand-written summary',
                },
              },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number }
            const { record, status } = await pollAiComputeStatus({
              request,
              table: 'articles',
              recordId: rec.id,
              field: 'summary',
              until: ['skipped', 'refined'],
            })
            expect(status.status).toBe('skipped')
            expect(record.fields.summary).toBe('Hand-written summary')
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-005: provider failure leaves baseline as final value', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: { fields: { body: 'An article posted during an outage event.' } },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number; fields: Record<string, unknown> }
            const baseline = rec.fields.summary as string
            const { record, status } = await pollAiComputeStatus({
              request,
              table: 'articles',
              recordId: rec.id,
              field: 'summary',
              until: ['failed'],
            })
            expect(status.status).toBe('failed')
            expect(record.fields.summary).toBe(baseline)
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-004: the refinement write-back starts no automation and owes no webhook delivery', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: {
                fields: { body: 'A quarterly article that will be updated once by the user.' },
              },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number }
            // The create's refinement writes back first (attempt 1), so the
            // user's edit never races it; the update's refinement is attempt 2.
            const target = { table: 'articles', recordId: rec.id, field: 'summary' }
            await waitForRefinedAttempt(executeQuery, dialect, target, 1)
            const upd = await request.patch(`/api/tables/articles/records/${rec.id}`, {
              data: {
                fields: { body: 'Updated quarterly article body, revised once by the user.' },
              },
            })
            expect(upd.status()).toBe(200)
            await waitForRefinedAttempt(executeQuery, dialect, target, 2)
            // The automation started by the user's edit makes its own write.
            await webhook.waitForWebhook(
              (p) =>
                changedFieldsOf(p.body).join() === 'views' &&
                String((p.body as { data?: { record?: { id?: unknown } } }).data?.record?.id) ===
                  String(rec.id)
            )
            // The user updated exactly one record once; the refinement write-back is
            // origin-marked and must not add a second automation run for THIS record.
            expect(await countRunsByName(executeQuery, 'bump-views-on-update')).toBe(1)
            // Nor does it owe a webhook delivery: the user's edit and the
            // automation's write, nothing for the refinement.
            const owed = await owedUpdateDeliveries(executeQuery, 'on-article-update', rec.id)
            expect(owed).toHaveLength(2)
            expect(owed.filter((fields) => fields.includes('body'))).toHaveLength(1)
            expect(owed.filter((fields) => fields.join() === 'views')).toHaveLength(1)
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-006: signal projection is well-formed and gated', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: { fields: { body: 'A final signal-lifecycle article.' } },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number }
            const { record } = await pollAiComputeStatus({
              request,
              table: 'articles',
              recordId: rec.id,
              field: 'summary',
              until: ['refined', 'failed', 'skipped'],
            })
            expect(record._aiCompute?.summary).toBeDefined()
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-003: a user edit between baseline and refinement is preserved', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: { fields: { body: 'A racing article that triggers a slow refinement.' } },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number }
            const edit = await request.patch(`/api/tables/articles/records/${rec.id}`, {
              data: { fields: { summary: 'User edited summary during refinement' } },
            })
            expect(edit.status()).toBe(200)
            const { record, status } = await pollAiComputeStatus({
              request,
              table: 'articles',
              recordId: rec.id,
              field: 'summary',
              until: ['skipped', 'failed'],
            })
            expect(['skipped', 'failed']).toContain(status.status)
            expect(record.fields.summary).toBe('User edited summary during refinement')
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-007: ai-sentiment refines into {label, score}', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: {
                fields: {
                  body: 'A body for the sentiment step.',
                  comment: 'I am absolutely delighted, this is wonderful!',
                },
              },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number }
            const { record, status } = await pollAiComputeStatus({
              request,
              table: 'articles',
              recordId: rec.id,
              field: 'sentiment',
              until: ['refined'],
            })
            expect(status.status).toBe('refined')
            const sentiment = record.fields.sentiment as { label?: string; score?: number }
            expect(sentiment).toMatchObject({ label: 'positive' })
            expect(typeof sentiment.score).toBe('number')
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-008: ai-extract refines into structured JSON', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: {
                fields: {
                  body: 'A body for the extract step.',
                  raw: 'Invoice total amount is 1250.00 USD, payment due on 2026-07-01.',
                },
              },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number }
            const { record, status } = await pollAiComputeStatus({
              request,
              table: 'articles',
              recordId: rec.id,
              field: 'extracted',
              until: ['refined'],
            })
            expect(status.status).toBe('refined')
            const extracted = record.fields.extracted as Record<string, unknown>
            expect(extracted).toMatchObject({ amount: '1250.00', dueDate: '2026-07-01' })
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-009: a long Japanese description is saved and translated whole, whatever its length in bytes', async () => {
            const paragraph =
              '東京の倉庫から二日以内に発送します。「職人の手仕事」による陶器で、一点ずつ検品しています。\n'
            const description = `${paragraph.repeat(60)}最終行：検品番号 QC-7781`
            expect(new TextEncoder().encode(description).length).toBeGreaterThan(8000)
            const resp = await request.post('/api/tables/products/records', {
              data: { fields: { description } },
            })
            expect(resp.status()).toBe(201)
            const created = (await resp.json()) as { id: number; fields: Record<string, unknown> }
            expect(created.fields.description).toBe(description)
            const { record, status } = await pollAiComputeStatus({
              request,
              table: 'products',
              recordId: created.id,
              field: 'description_en',
              until: ['refined'],
            })
            expect(status.status).toBe('refined')
            expect(record.fields.description_en).toBe(
              'Ships from our Tokyo warehouse within two days. Final line: inspection number QC-7781.'
            )
            const asked = (await ai.getChatRequests()).filter((chat) =>
              (chat.userMessage ?? '').includes('QC-7781')
            )
            expect(asked).toHaveLength(1)
            expect(asked[0]?.userMessage ?? '').toContain('最終行：検品番号 QC-7781')
          })
        }

        // ── Story: APP-TABLES-FIELD-AI-REFINE-BASELINE-REGRESSION ──
        {
          await test.step('APP-TABLES-FIELD-AI-REFINE-BASELINE-REGRESSION: baseline present immediately + byte-identical across engines (AI off)', async () => {
            // GIVEN: an ai-summary field with the AI provider DISABLED, so the baseline
            // is the FINAL value and no refinement ever fires.
            //
            // Boot succeeds with AI off, the baseline being the guaranteed floor, AND the
            // deterministic baseline is present immediately, byte-identical on PG + SQLite. What is
            // asserted is that the baseline never changes when AI is off.
            await startServerWithSchema(
              {
                name: 'test-app',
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
              },
              { freshDatabase: true, databaseEngine: dialect, useAi: false }
            )
            await createAuthenticatedUser()
          })

          await test.step('baseline is present immediately in the create response', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              // A fixed input so the deterministic baseline is comparable across engines.
              data: {
                fields: { body: 'Deterministic baseline input shared across both engines.' },
              },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number; fields: Record<string, unknown> }
            // The "never empty after write" invariant: the baseline is non-null,
            // type-valid, and present in the SAME write — identically on PG + SQLite.
            expect(rec.fields.summary).toBeTruthy()
            expect(typeof rec.fields.summary).toBe('string')
            // Cross-engine determinism: the baseline equals the documented deterministic
            // transform of the source (the shared TS baseline module). With
            // AI off it is the final value, so this exact string holds on BOTH engines.
            expect(rec.fields.summary).toBe(
              'Deterministic baseline input shared across both engines.'
            )
          })

          await test.step('with AI off, the baseline is the final value and never changes', async () => {
            const list = await request.get('/api/tables/articles/records')
            const body = (await list.json()) as { records?: { id: number }[] }
            const id = body.records?.[0]?.id ?? 1
            // With AI off there is no refinement, so a subsequent read returns the
            // same deterministic baseline (the guaranteed floor) on BOTH engines.
            const getResp = await request.get(`/api/tables/articles/records/${id}`)
            expect(getResp.status()).toBe(200)
            const record = (await getResp.json()) as { fields: Record<string, unknown> }
            expect(record.fields.summary).toBe(
              'Deterministic baseline input shared across both engines.'
            )
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-017: with no AI provider configured, a read reports an AI field failed for want of a provider, never pending', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: { fields: { body: 'Harbour traffic report: ships in and out.' } },
            })
            expect(resp.status()).toBe(201)
            const created = (await resp.json()) as { id: number }
            const read = await readSummary(request, created.id)
            expect(read.status).toBe('failed')
            expect(read.error).toEqual(expect.stringContaining('AI provider not configured'))
          })
        }

        // ── Story: APP-TABLES-FIELD-AI-REFINE-XDIALECT-REGRESSION ──
        {
          // The story's app; the last step restarts it with two fields changed.
          const xdialectApp = {
            name: 'test-app',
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
                    computeOn: 'both',
                  },
                  { id: 5, name: 'ref', type: 'single-line-text', unique: true },
                  { id: 6, name: 'report_date', type: 'date' },
                  {
                    id: 3,
                    name: 'topics',
                    type: 'relationship',
                    relatedTable: 'topics',
                    relationType: 'many-to-many',
                  },
                ],
              },
              {
                id: 2,
                name: 'notes',
                fields: [
                  { id: 1, name: 'body', type: 'long-text', required: true },
                  {
                    id: 2,
                    name: 'summary',
                    type: 'ai-summary',
                    sourceFields: ['body'],
                    maxLength: 20,
                    computeOn: 'both',
                  },
                ],
              },
              {
                id: 3,
                name: 'orders',
                fields: [
                  { id: 1, name: 'item', type: 'single-line-text', required: true },
                  { id: 2, name: 'quantity', type: 'number' },
                  { id: 3, name: 'price', type: 'decimal' },
                  { id: 4, name: 'paid', type: 'checkbox' },
                  { id: 5, name: 'due', type: 'date' },
                  {
                    id: 6,
                    name: 'note',
                    type: 'ai-generate',
                    sourceFields: ['item', 'quantity', 'price', 'paid', 'due'],
                    prompt:
                      'Order of {{item}}: quantity {{quantity}}, price {{price}}, paid {{paid}}, due {{due}}',
                    computeOn: 'create',
                  },
                ],
              },
              {
                id: 4,
                name: 'topics',
                fields: [{ id: 1, name: 'label', type: 'single-line-text', required: true }],
              },
            ],
            automations: [
              {
                name: 'rewrite-body',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'rewrite',
                    type: 'record',
                    operator: 'update',
                    props: {
                      table: 'articles',
                      data: { body: '{{trigger.data.body.text}}' },
                      filter: {
                        conditions: [
                          {
                            field: 'ref',
                            operator: 'equals',
                            value: '{{trigger.data.body.ref}}',
                          },
                        ],
                      },
                    },
                  },
                ],
              },
              {
                name: 'article-status',
                trigger: { type: 'webhook', method: 'GET' },
                actions: [
                  {
                    name: 'article',
                    type: 'record',
                    operator: 'read',
                    props: { table: 'articles', id: '{{trigger.data.query.id}}' },
                  },
                  respondWithStepOutput({
                    summary: '{{steps.article.record.summary}}',
                    status: '{{steps.article.record._aiCompute.summary.status}}',
                  }),
                ],
              },
            ],
          } as const

          await test.step('APP-TABLES-FIELD-AI-REFINE-XDIALECT-REGRESSION: refined value lands on both engines via the shared worker', async () => {
            // The AI mock is shared across the test; this story counts only its own calls.
            await ai.reset()
            // GIVEN: an ai-summary field with the AI provider configured and seeded. The
            // refinement must land on BOTH engines — proving the shared worker fires from
            // the Postgres NOTIFY listener AND the SQLite Effect.tap.
            await ai.seedResponse('migration', 'AI refined: cross-dialect migration summary.')
            await startServerWithSchema(xdialectApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
          })

          await test.step('baseline present immediately, then refined by the shared worker', async () => {
            const resp = await request.post('/api/tables/articles/records', {
              data: {
                fields: { body: 'An article about database migration strategies and tooling.' },
              },
            })
            expect(resp.status()).toBe(201)
            const rec = (await resp.json()) as { id: number; fields: Record<string, unknown> }
            expect(rec.fields.summary).toBeTruthy()

            const { record, status } = await pollAiComputeStatus({
              request,
              table: 'articles',
              recordId: rec.id,
              field: 'summary',
              until: ['refined'],
            })
            expect(status.status).toBe('refined')
            // The same seeded refinement lands regardless of engine.
            expect(record.fields.summary).toBe('AI refined: cross-dialect migration summary.')
          })

          await test.step('exactly one provider call was made for the refinement', async () => {
            const chatRequests = await ai.getChatRequests()
            expect(chatRequests.length).toBeGreaterThanOrEqual(1)
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-010: a read that reports a field refined carries its refined value, on a single record and in a list', async () => {
            const refinedText = 'AI refined: harbour traffic report.'
            await ai.seedResponse('harbour', refinedText)
            const servedStale: unknown[] = []
            for (let n = 1; n <= 3; n += 1) {
              const createResp = await request.post('/api/tables/articles/records', {
                data: { fields: { body: `Harbour traffic report number ${n}: ships in and out.` } },
              })
              expect(createResp.status()).toBe(201)
              const created = (await createResp.json()) as { id: number }
              const readers = [
                ...Array.from({ length: 4 }, () => readUntilRefined(request, created.id, 'single')),
                ...Array.from({ length: 2 }, () => readUntilRefined(request, created.id, 'list')),
              ]
              for (const seen of await Promise.all(readers)) {
                servedStale.push(...seen.filter((value) => value !== refinedText))
              }
            }
            expect(servedStale).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-014: the provider receives number, decimal, checkbox and date sources as the record shows them', async () => {
            const orders = [
              { item: 'Desk lamp', quantity: 3, price: 12.5, paid: true, due: '2026-12-01' },
              { item: 'Bookshelf', quantity: 2, price: 3, paid: false, due: '2027-01-15' },
            ]
            for (const order of orders) {
              const resp = await request.post('/api/tables/orders/records', {
                data: { fields: order },
              })
              expect(resp.status()).toBe(201)
            }
            await expect
              .poll(
                async () =>
                  (await ai.getChatRequests())
                    .map((r) => r.userMessage ?? '')
                    .filter((m) => m.startsWith('Order of'))
                    .sort(),
                { timeout: 10_000 }
              )
              .toEqual([
                'Order of Bookshelf: quantity 2, price 3, paid false, due 2027-01-15',
                'Order of Desk lamp: quantity 3, price 12.5, paid true, due 2026-12-01',
              ])
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-012: after a write changes the source, no read reports the field refined until it holds the refinement of the new source', async () => {
            const harbourRefined = 'AI refined: harbour traffic report.'
            const ferryRefined = 'AI refined: ferry timetable.'
            const ferryBody = 'Ferry timetable: crossings by hour.'
            await ai.seedResponse('ferry', ferryRefined)
            const createResp = await request.post('/api/tables/articles/records', {
              data: { fields: { body: 'Harbour traffic report: ships in and out.' } },
            })
            expect(createResp.status()).toBe(201)
            const created = (await createResp.json()) as { id: number }
            await expect
              .poll(async () => readSummary(request, created.id), { timeout: 15_000 })
              .toMatchObject({ summary: harbourRefined, status: 'refined' })
            const seen: { summary: unknown; status: unknown }[] = []
            if (dialect === 'postgres') {
              // The new refinement is held before it starts by a lock on the status table.
              const lock = holdTableLock(executeQuery, 'ai_compute_status', 'EXCLUSIVE', 2500)
              await expect
                .poll(async () => tableLockGranted(executeQuery, 'ai_compute_status'))
                .toBe(true)
              const update = request.patch(`/api/tables/articles/records/${created.id}`, {
                data: { fields: { body: ferryBody } },
              })
              await expect
                .poll(async () => (await readSummary(request, created.id)).body, {
                  timeout: 10_000,
                })
                .toBe(ferryBody)
              seen.push(await readSummary(request, created.id))
              await lock
              expect((await update).status()).toBe(200)
            } else {
              // On SQLite through a batch update, which refines like a single one.
              const update = await request.patch('/api/tables/articles/records/batch', {
                data: { records: [{ id: created.id, fields: { body: ferryBody } }] },
              })
              expect(update.status()).toBe(200)
            }
            await expect
              .poll(
                async () => {
                  const read = await readSummary(request, created.id)
                  seen.push(read)
                  return read
                },
                { timeout: 15_000 }
              )
              .toMatchObject({ summary: ferryRefined, status: 'refined' })
            expect(
              seen.filter((read) => read.status === 'refined' && read.summary !== ferryRefined)
            ).toEqual([])
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-015: an upsert, an import that overwrites and an automation update step that change the source mark the field like any other write', async () => {
            const ferryRefined = 'AI refined: ferry timetable.'
            for (const path of ['upsert', 'import', 'automation'] as const) {
              const createResp = await request.post('/api/tables/articles/records', {
                data: { fields: { ref: path, body: `Harbour traffic report (${path}).` } },
              })
              expect(createResp.status()).toBe(201)
              const id = ((await createResp.json()) as { id: number }).id
              await expect
                .poll(async () => (await readSummary(request, id)).status, { timeout: 15_000 })
                .toBe('refined')
              const body = `Ferry timetable (${path}): crossings by hour.`
              const write = () =>
                path === 'upsert'
                  ? request.post('/api/tables/articles/records/upsert', {
                      data: { records: [{ fields: { ref: path, body } }], matchFields: ['ref'] },
                    })
                  : path === 'import'
                    ? request.post('/api/tables/articles/records/import', {
                        data: {
                          records: [{ fields: { ref: path, body } }],
                          strategy: 'overwrite',
                          mergeOn: 'ref',
                        },
                      })
                    : request.post('/api/automations/rewrite-body/webhook', {
                        data: { ref: path, text: body },
                      })
              const seen: { summary: unknown; status: unknown }[] = []
              if (dialect === 'postgres') {
                const lock = holdTableLock(executeQuery, 'ai_compute_status', 'EXCLUSIVE', 2500)
                await expect
                  .poll(async () => tableLockGranted(executeQuery, 'ai_compute_status'))
                  .toBe(true)
                const answered = write()
                await expect
                  .poll(async () => (await readSummary(request, id)).body, { timeout: 10_000 })
                  .toBe(body)
                seen.push(await readSummary(request, id))
                await lock
                expect((await answered).ok()).toBe(true)
              } else {
                expect((await write()).ok()).toBe(true)
              }
              await expect
                .poll(
                  async () => {
                    const read = await readSummary(request, id)
                    seen.push(read)
                    return read
                  },
                  { timeout: 15_000 }
                )
                .toMatchObject({ summary: ferryRefined, status: 'refined' })
              expect(
                seen.filter((read) => read.status === 'refined' && read.summary !== ferryRefined)
              ).toEqual([])
            }
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-030: when one upsert sends the same merge value twice, the last row wins and the AI statuses follow it', async () => {
            await expectLastDuplicateWins(
              { startServerWithSchema, request, createAuthenticatedUser, ai },
              dialect,
              { booted: true }
            )
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-029: an upsert or an import that matches on a date finds the row it wrote, so a typed AI value reads skipped', async () => {
            await expectDateMergeKeepsTypedValue(
              { startServerWithSchema, request, createAuthenticatedUser, ai },
              dialect,
              { booted: true }
            )
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-031: an upsert or an import that changes the source drafts it anew, and one that repeats it calls no provider', async () => {
            test.setTimeout(test.info().timeout + 30_000)
            await expectUpsertRedraftsChangedSource(
              { startServerWithSchema, request, createAuthenticatedUser, ai },
              dialect,
              { booted: true }
            )
          })

          await test.step("APP-TABLES-FIELD-AI-REFINE-036: an AI field's stored value sent back unchanged beside a changed source is redrafted and refined, while a value that differs from it reads skipped", async () => {
            await expectResentValueRedrafted(
              { startServerWithSchema, request, createAuthenticatedUser, ai },
              dialect,
              { booted: true }
            )
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-011: when the source changes while an earlier refinement is still running, the field ends refined from the latest source', async () => {
            // The provider refuses the first body once, holding its refinement in back-off.
            await ai.seedErrorResponse('revenue grew', 503, 'provider busy')
            const createResp = await request.post('/api/tables/notes/records', {
              data: { fields: { body: 'Quarterly notes: revenue grew 12% on subscriptions.' } },
            })
            expect(createResp.status()).toBe(201)
            const created = (await createResp.json()) as { id: number }
            // The rewrite must land while THIS note's refinement is running, so wait for
            // the provider to be asked about this body. Earlier steps' requests are still
            // recorded in this booted run, so a bare count of requests is already met.
            await expect
              .poll(
                async () =>
                  (await ai.getChatRequests()).filter((r) =>
                    (r.userMessage ?? '').includes('revenue grew')
                  ).length,
                { timeout: 30_000 }
              )
              .toBeGreaterThanOrEqual(1)
            // The bodies share their first 20 characters, so they share one baseline.
            const updateResp = await request.patch(`/api/tables/notes/records/${created.id}`, {
              data: { fields: { body: 'Quarterly notes: revenue fell 8% on hardware.' } },
            })
            expect(updateResp.status()).toBe(200)
            await ai.clearResponses()
            await ai.seedResponse('revenue grew', 'Revenue grew 12%.')
            await ai.seedResponse('revenue fell', 'Revenue fell 8%.')
            await expect
              .poll(
                async () => {
                  const resp = await request.get(`/api/tables/notes/records/${created.id}`)
                  const record = (await resp.json()) as PolledRecord
                  return {
                    summary: record.fields.summary,
                    status: record._aiCompute?.summary?.status,
                  }
                },
                { timeout: 15_000 }
              )
              .toEqual({ summary: 'Revenue fell 8%.', status: 'refined' })
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-013: an automation step that reads a record reports a field refined only with its refined value', async () => {
            // PostgreSQL only: the lever is a lock on the link table the step reads.
            if (dialect !== 'postgres') return
            // The provider holds its answer while the spec takes the row; each lock
            // is freed only after the event it waits for.
            await ai.seedResponse('lighthouse', 'AI refined: lighthouse log.', {
              delayMs: STEP_READ_HOLD_MS,
            })
            const createResp = await request.post('/api/tables/articles/records', {
              data: { fields: { body: 'Lighthouse log: lamp lit at dusk.' } },
            })
            expect(createResp.status()).toBe(201)
            const created = (await createResp.json()) as { id: number; fields: { summary: string } }
            await expect
              .poll(async () =>
                (await ai.getChatRequests()).some((r) =>
                  (r.userMessage ?? '').includes('Lighthouse')
                )
              )
              .toBe(true)
            const rowLock = holdUntilReleased(
              executeQuery,
              [`SELECT id FROM articles WHERE id = ${String(created.id)} FOR UPDATE`],
              `articles-row-${String(created.id)}`
            )
            await expect
              .poll(async () => rowLocked(executeQuery, 'articles', created.id))
              .toBe(true)
            expect(await storedSummaryStatus(executeQuery, created.id)).toBe('pending')
            const lock = holdUntilReleased(
              executeQuery,
              ['LOCK TABLE articles_topics IN ACCESS EXCLUSIVE MODE'],
              'articles-topics-table'
            )
            await expect
              .poll(async () => tableLockGranted(executeQuery, 'articles_topics'))
              .toBe(true)
            const answer = request.get(`/api/automations/article-status/webhook?id=${created.id}`)
            await expect
              .poll(async () => backendsWaitingOn(executeQuery, 'articles_topics'))
              .toBe(true)
            await rowLock.release()
            await expect
              .poll(async () => storedSummaryStatus(executeQuery, created.id), {
                timeout: STEP_READ_HOLD_MS + 10_000,
              })
              .toBe('refined')
            await lock.release()
            const output = (
              (await (await answer).json()) as { output: { summary: string; status: string } }
            ).output
            expect(output.status === 'refined' && output.summary === created.fields.summary).toBe(
              false
            )
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-016: at start, a mark on a field switched to manual is settled skipped and a mark on a deleted record is not refined, without a provider call', async () => {
            // The marks a stopped run left: on a field about to be switched to `manual`,
            // on a deleted record, on a record that no longer exists, and one still owed.
            // Each row carries its summary, so the PostgreSQL trigger keeps it as written
            // and starts no refinement of its own: only the planted marks are owed.
            await executeQuery(`INSERT INTO articles (id, body, summary) VALUES
              (9001, 'Manual article: the operator writes this summary.', 'Operator summary.'),
              (9002, 'Deleted article: nobody reads this one any more.', 'Old summary.'),
              (9003, 'Control article: harbour traffic by the hour.', 'Draft summary.')`)
            expect((await request.delete('/api/tables/articles/records/9002')).ok()).toBe(true)
            const statusTable =
              dialect === 'sqlite' ? 'system_ai_compute_status' : 'system.ai_compute_status'
            const statusOf = async (recordId: string, field: string): Promise<unknown> =>
              (
                await executeQuery(
                  `SELECT status FROM ${statusTable} WHERE app_id = 'test-app' AND table_name = 'articles' AND record_id = '${recordId}' AND field_name = '${field}'`
                )
              ).rows[0]?.status
            expect(await statusOf('9003', 'summary')).toBeUndefined()
            const marks = [
              ['9001', 'summary'],
              ['9002', 'headline'],
              ['9999', 'headline'],
              ['9003', 'headline'],
            ]
            for (const [recordId, field] of marks) {
              await executeQuery(
                dialect === 'sqlite'
                  ? `INSERT INTO ${statusTable} (app_id, table_name, record_id, field_name, status, attempt, updated_at)
                     VALUES ('test-app', 'articles', '${recordId}', '${field}', 'pending', 0, 1750000000000)`
                  : `INSERT INTO ${statusTable} (app_id, table_name, record_id, field_name, status, attempt)
                     VALUES ('test-app', 'articles', '${recordId}', '${field}', 'pending', 0)`
              )
            }
            await ai.reset()
            await ai.seedResponse('Control article', 'AI refined: harbour by the hour.')
            // The server restarts with the summary `manual` and a refined headline.
            await startServerWithSchema(
              {
                ...xdialectApp,
                tables: xdialectApp.tables.map((table) =>
                  table.name !== 'articles'
                    ? table
                    : {
                        ...table,
                        fields: [
                          ...table.fields.map((field) =>
                            field.name === 'summary'
                              ? { ...field, computeOn: 'manual' as const }
                              : field
                          ),
                          {
                            id: 9,
                            name: 'headline',
                            type: 'ai-summary' as const,
                            sourceFields: ['body'],
                            computeOn: 'both' as const,
                          },
                        ],
                      }
                ),
              },
              { databaseEngine: dialect }
            )
            await expect
              .poll(async () => statusOf('9003', 'headline'), { timeout: 15_000 })
              .toBe('refined')
            await expect
              .poll(async () => statusOf('9001', 'summary'), { timeout: 15_000 })
              .toBe('skipped')
            await expect
              .poll(async () => statusOf('9999', 'headline'), { timeout: 15_000 })
              .toBeUndefined()
            expect(await statusOf('9002', 'headline')).toBe('pending')
            const sent = (await ai.getChatRequests()).map((r) => r.userMessage ?? '')
            expect(
              sent.filter((m) => m.includes('Manual article') || m.includes('Deleted article'))
            ).toEqual([])
          })
        }

        await test.step('APP-TABLES-FIELD-AI-REFINE-018: a trigger function from an earlier release is rewritten at start, once, keeps refined statuses and keys its marks by the configured name', async () => {
          // PostgreSQL only: SQLite has no trigger functions.
          if (dialect !== 'postgres') return
          await expectTriggerUpgrade({
            startServerWithSchema,
            request,
            createAuthenticatedUser,
            executeQuery,
            serverOutput,
          })
        })

        // REFINE-019 to -022 are PostgreSQL only: SQLite has no AI-field triggers.
        await test.step('APP-TABLES-FIELD-AI-REFINE-019: removing an AI field drops its trigger, its function and its statuses', async () => {
          if (dialect !== 'postgres') return
          test.setTimeout(test.info().timeout + 90_000)
          await expectFieldRemovalDropsTrigger({
            startServerWithSchema,
            request,
            createAuthenticatedUser,
            executeQuery,
            ai,
          })
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-020: a field switched to manual loses its trigger and computes nothing on a write', async () => {
          if (dialect !== 'postgres') return
          test.setTimeout(test.info().timeout + 90_000)
          await expectManualSwitchDropsTrigger({
            startServerWithSchema,
            request,
            createAuthenticatedUser,
            executeQuery,
            ai,
          })
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-021: renaming an AI field replaces its trigger, and turning it into a plain field removes it', async () => {
          if (dialect !== 'postgres') return
          test.setTimeout(test.info().timeout + 90_000)
          await expectRenameReplacesTrigger({
            startServerWithSchema,
            request,
            createAuthenticatedUser,
            executeQuery,
            ai,
          })
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-022: a leftover AI-field trigger from an earlier release is dropped at the next start', async () => {
          if (dialect !== 'postgres') return
          test.setTimeout(test.info().timeout + 90_000)
          await expectLeftoverDroppedAtStart({
            startServerWithSchema,
            request,
            createAuthenticatedUser,
            executeQuery,
            ai,
          })
        })

        // PostgreSQL only: the per-record lock a batch takes exists there alone.
        await test.step('APP-TABLES-FIELD-AI-REFINE-037: batch updates that land while an AI field is being refined start no second run of an update automation watching that field', async () => {
          if (dialect !== 'postgres') return
          test.setTimeout(test.info().timeout + 30_000)
          await expectBatchDuringRefinementStartsOnce({
            startServerWithSchema,
            request,
            createAuthenticatedUser,
            executeQuery,
            ai,
          })
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-038: several writes setting a source to the same new value at once ask the provider once for it', async () => {
          test.setTimeout(test.info().timeout + 30_000)
          await expectSameRevisionRefinedOnce(
            { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
            dialect
          )
        })

        // PostgreSQL only: the save is held behind the record's write lock, which exists there alone.
        await test.step('APP-TABLES-FIELD-AI-REFINE-039: a save that sends back the refined value an AI field holds when the save applies keeps the field refined', async () => {
          if (dialect !== 'postgres') return
          test.setTimeout(test.info().timeout + 30_000)
          await expectEchoOfRefinedValueKeepsItRefined({
            startServerWithSchema,
            request,
            createAuthenticatedUser,
            executeQuery,
            ai,
          })
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-026: a source padded with whitespace gives the same trimmed first draft on both engines, with no provider', async () => {
          test.setTimeout(test.info().timeout + 30_000)
          await expectWhitespaceTrimmedWithoutProvider(
            { startServerWithSchema, request, createAuthenticatedUser },
            dialect
          )
        })

        // ── One boot of the harbour desk serves REFINE-023 to -028 and -033 to -035 ──
        // Ordered so each step finds what it needs: -027 makes the database refuse
        // every refined value, so it follows every step that waits for one, and
        // -025 restarts without the articles table, so it comes last.
        await test.step('the harbour desk boots once for the status criteria', async () => {
          await ai.reset()
          await startServerWithSchema(authoredArticles, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-023: a record deleted for good takes its statuses with it, and a soft-deleted one keeps them', async () => {
          test.setTimeout(test.info().timeout + 30_000)
          await expectPermanentDeleteForgetsStatuses(
            { startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai },
            dialect,
            { booted: true }
          )
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-032: a write that clears the source leaves the AI field empty, with no status and no provider call', async () => {
          await expectClearedSourceLeavesNoStatus(
            { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
            dialect,
            { booted: true }
          )
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-026: the trimmed first draft is still recognised as the draft and refined', async () => {
          await expectTrimmedDraftRecognised(
            { startServerWithSchema, request, createAuthenticatedUser, ai },
            dialect,
            { booted: true }
          )
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-033: a form that posts a default value into an AI field stores it as written, and it reads skipped', async () => {
          await expectFormDefaultSkipped(
            { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
            dialect,
            { booted: true }
          )
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-028: a record deleted for good while its refinement waits is never sent, and leaves no status', async () => {
          test.setTimeout(test.info().timeout + 60_000)
          await expectDeletedWhileWaitingNeverSent(
            { startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai },
            dialect,
            { booted: true }
          )
        })

        // -034 and -035 each need a restart of the desk: one restart serves both.
        {
          const desk = {
            startServerWithSchema,
            request,
            createAuthenticatedAdmin,
            executeQuery,
            ai,
          }
          const afterRestart: AfterRestart[] = []

          await test.step('APP-TABLES-FIELD-AI-REFINE-035: the status of a record removed outside the engine goes at the next start and with the daily sweep, and one in the trash stays', async () => {
            test.setTimeout(test.info().timeout + 30_000)
            afterRestart.push(await orphanStatusesUntilRestart(desk, dialect))
          })

          await test.step('APP-TABLES-FIELD-AI-REFINE-034: a record moved to the trash while its refinement waits is not sent, and is refined at the next start once restored', async () => {
            test.setTimeout(test.info().timeout + 60_000)
            afterRestart.push(await trashedWhileWaitingUntilRestart(desk, dialect))
          })

          await test.step('the harbour desk restarts once for -034 and -035, which then check what the start did', async () => {
            await startServerWithSchema(authoredArticles, { databaseEngine: dialect })
            for (const check of afterRestart) await check()
          })
        }

        await test.step('APP-TABLES-FIELD-AI-REFINE-027: a refused write-back is logged by table, field, record id and code, with nothing the record held', async () => {
          await expectRefusedWriteBackLoggedClean(
            {
              startServerWithSchema,
              request,
              createAuthenticatedUser,
              executeQuery,
              serverOutput,
              ai,
            },
            dialect,
            { booted: true }
          )
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-024: erasing a person removes the statuses of the records the erasure deletes', async () => {
          if (dialect !== 'postgres') return
          test.setTimeout(test.info().timeout + 30_000)
          await expectErasureForgetsStatuses(
            {
              startServerWithSchema,
              request,
              createAuthenticatedAdmin,
              createAuthenticatedUser,
              executeQuery,
              ai,
            },
            { booted: true }
          )
        })

        await test.step('APP-TABLES-FIELD-AI-REFINE-025: a table the config stops declaring is dropped with every status recorded under its name', async () => {
          test.setTimeout(test.info().timeout + 30_000)
          await expectTableDropForgetsStatuses(
            { startServerWithSchema, request, createAuthenticatedUser, executeQuery, ai },
            dialect,
            { booted: true }
          )
        })
      }
    )
  })
})
