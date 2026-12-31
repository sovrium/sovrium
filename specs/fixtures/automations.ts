/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import { activeDialect, defaultDialect } from './default-database'
import type { DatabaseDialect } from './dialect-parameterize'
import type { ExecuteQueryFn } from './types'
import type {
  AutomationDefinition,
  AutomationRun,
  AutomationRunStep,
} from '@/infrastructure/database/drizzle/schema/automation'
import type {
  AutomationDigestBucket,
  AutomationDigestItem,
} from '@/infrastructure/database/drizzle/schema/automation-digest'
import type { AutomationState } from '@/infrastructure/database/drizzle/schema/automation-state'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * Status values that the automation engine writes to `system.automation_runs.status`.
 *
 * The database column is plain `text` (no CHECK constraint). The enum is enforced at
 * the application/API layer via the `runSchema` in
 * `src/domain/models/api/automations/automations.ts`. Mirrored here so test helpers
 * stay self-contained without importing from the API layer.
 */
export type AutomationRunStatus =
  | 'pending'
  | 'queued'
  | 'running'
  | 'waiting-approval'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled'
  | 'retrying'
  | 'timed-out'
  | 'exhausted'
  | 'completed-with-errors'

/**
 * A final `webhook/response` step that hands step data back to a webhook's
 * caller, the way an author would declare it.
 *
 * A webhook's default synchronous answer is the run's `id` and `status` only,
 * so a spec that reads what a step produced says so in its automation: the
 * answer becomes `{ output }`, where `output` is either one `{{steps.<name>}}`
 * path or a map of single-path values. `{{steps.<name>}}` is the whole step
 * output with the engine's `result` alias beside its keys (an output that has
 * its own `result` key comes back unchanged); `{{steps.<name>.result}}` is the
 * bare output of a step without one, for a deep-equality read. Appended LAST, it runs
 * only when every earlier step let the run go on: a failed, filtered or paused
 * run is still answered with the default `{ id, status }`.
 */
export const respondWithStepOutput = (output: string | Readonly<Record<string, string>>) => ({
  name: 'respondWithStepOutput',
  type: 'webhook' as const,
  operator: 'response' as const,
  props: { status: 200, body: { output } },
})

// ─── Following a run a request started ─────────────────────────────────────

/**
 * How long one run started by a webhook may take in these specs, from the
 * call to its end. A synchronous webhook answers with the run's end only when
 * the run ends within the server's answer budget (8 s under the harness's
 * guards); a slower run is answered `202` with `{ runId, status }` while it is
 * still `running` or `queued`, and the caller follows it on the runs API. This
 * bounds the request and that follow together. Playwright's own request
 * timeout is 10 s locally and 30 s in CI.
 */
export const RUN_FOLLOW_TIMEOUT_MS = 30_000

/** How often {@link followRunToEnd} reads a run that has not ended yet. */
export const RUN_FOLLOW_INTERVAL_MS = 250

/**
 * A run in one of these has not ended: it is followed until it leaves them.
 * Every other status is an end for a follow, `waiting-approval`,
 * `waiting-delay` and `held` included: the run waits on something outside
 * it, and the spec decides what that means.
 */
const UNFINISHED_RUN_STATUSES: ReadonlySet<string> = new Set(['running', 'queued'])

/** A run as the runs API returns it, once it has ended. */
export interface EndedRun {
  readonly id: string
  readonly status: string
  readonly error: string
  readonly steps: readonly {
    readonly name: string
    readonly status?: string
    readonly output?: unknown
  }[]
  /** The run detail exactly as the runs API returned it, for "appears nowhere" scans. */
  readonly raw: string
}

/**
 * The run id a run-starting answer names: `runId` on a `202` (the run is
 * still going), `id` on the run's own answer (a `200` or a failed run's `500`).
 */
export const runIdOfAnswer = (body: Readonly<Record<string, unknown>>): string | undefined => {
  const id = body['runId'] ?? body['id']
  return typeof id === 'string' && id !== '' ? id : undefined
}

/**
 * Read run `runId` on the runs API (the caller must be signed in as someone
 * who may read it) until it has ended, every {@link RUN_FOLLOW_INTERVAL_MS},
 * and return it. A run still `running` or `queued` at `deadline` throws an
 * error naming the run, what started it and its last status, instead of
 * handing the spec an unfinished run to assert on.
 */
export async function followRunToEnd(
  request: APIRequestContext,
  runId: string,
  options: {
    /** Epoch milliseconds: by default {@link RUN_FOLLOW_TIMEOUT_MS} from now. */
    readonly deadline?: number
    /** What started the run, for the error (an automation's name). */
    readonly startedBy?: string
  } = {}
): Promise<EndedRun> {
  const deadline = options.deadline ?? Date.now() + RUN_FOLLOW_TIMEOUT_MS
  const detail = await request.get(`/api/automations/runs/${runId}`)
  expect(detail.status(), `reading run ${runId}`).toBe(200)
  const raw = await detail.text()
  const run = JSON.parse(raw) as {
    readonly status: string
    readonly error?: string | null
    readonly steps?: EndedRun['steps']
  }
  if (!UNFINISHED_RUN_STATUSES.has(run.status)) {
    return {
      id: runId,
      status: run.status,
      error: String(run.error ?? ''),
      steps: run.steps ?? [],
      raw,
    }
  }
  if (Date.now() >= deadline) {
    const of = options.startedBy === undefined ? '' : ` of "${options.startedBy}"`
    throw new Error(
      `run ${runId}${of} was still "${run.status}" when its ${String(RUN_FOLLOW_TIMEOUT_MS)}ms ` +
        'follow bound ran out'
    )
  }
  await new Promise((resolve) => setTimeout(resolve, RUN_FOLLOW_INTERVAL_MS))
  return followRunToEnd(request, runId, { ...options, deadline })
}

/** A step's recorded output, parsed when the runs API hands it back as JSON text. */
export const parsedStepOutput = (output: unknown): unknown =>
  typeof output === 'string' ? JSON.parse(output) : output

/**
 * A webhook's answer with `output` read back from the run it started, for a run that
 * stops before any `webhook/response` step can answer (an approval pauses it). The
 * default answer is `{ id, status }`; `output` is every step's recorded output merged
 * in order, from the run detail the signed-in caller may read. It is typed like the
 * `response.json()` it stands in for, so a spec rebinds without casting.
 *
 * A run that outlasted the server's answer budget is answered `202` with
 * `{ runId, status }`: it is followed to its end ({@link followRunToEnd};
 * `waiting-approval` is an end) and stood in for by `{ id, status }` with its
 * final status, as the answer at its end would have read. The `response`
 * itself is untouched, so a spec that asserts its status still sees the `202`.
 */
export async function webhookAnswerWithRunOutput(
  request: APIRequestContext,
  response: APIResponse,
  deadline: number = Date.now() + RUN_FOLLOW_TIMEOUT_MS
): ReturnType<APIResponse['json']> {
  const answered = (await response.json()) as Record<string, unknown>
  const runId = runIdOfAnswer(answered)
  expect(runId, `the webhook answered ${String(response.status())} with no run id`).toBeTruthy()
  const run = await followRunToEnd(request, String(runId), { deadline })
  const body = response.status() === 202 ? { id: run.id, status: run.status } : answered
  const outputs = run.steps
    .map((step) => parsedStepOutput(step.output))
    .filter((out): out is Record<string, unknown> => out !== null && typeof out === 'object')
  return outputs.length === 0 ? body : { ...body, output: Object.assign({}, ...outputs) }
}

/** The two answers a synchronous webhook may give a run it started (DEC-1794). */
export const ANSWERED_OR_FOLLOWED: readonly number[] = [200, 202]

/**
 * The run statuses a synchronous webhook answers `500`, never `200`: an answer
 * of `200` therefore says the run did not end in one of these, and a `202`
 * followed to its end must say the same.
 */
const RUN_STATUSES_ANSWERED_500: ReadonlySet<string> = new Set(['failed', 'exhausted'])

/**
 * Assert that a synchronous webhook answered its run, then that the run went
 * to its end (DEC-1864 A), and return the answer.
 *
 * - The status must be one of `statuses` (`200` or `202` by default; a spec
 *   whose point is another status passes its own set).
 * - `200` (or any other status but `202`): the run ended within the server's
 *   answer budget, and its body is returned intact (a `webhook/response`
 *   step's body included).
 * - `202`: the run outlasted the budget and the body is `{ runId, status }`.
 *   The run is followed to its end ({@link followRunToEnd}: `request` must be
 *   signed in as someone who may read it), must not have ended `failed` or
 *   `exhausted` (those are answered `500`, never `200`) unless `runMayFail`,
 *   and `{ id, status }` with its final status is returned, as the answer at
 *   its end would read. A `webhook/response` body is never rebuilt: the runs
 *   API does not keep it, so a spec that reads one off a `202` reads the step
 *   it was built from instead.
 *
 * It is typed like the `response.json()` it stands in for, so a spec rebinds
 * without casting. The `response` itself is untouched.
 */
export async function expectAnsweredOrFollowed(
  request: APIRequestContext,
  response: APIResponse,
  options: {
    /** The statuses accepted, {@link ANSWERED_OR_FOLLOWED} by default. */
    readonly statuses?: readonly number[]
    /** Epoch milliseconds: by default {@link RUN_FOLLOW_TIMEOUT_MS} from now. */
    readonly deadline?: number
    /** What started the run, for the error (an automation's name). */
    readonly startedBy?: string
    /** Accept a followed run that ended `failed` or `exhausted`. */
    readonly runMayFail?: boolean
  } = {}
): ReturnType<APIResponse['json']> {
  const statuses = options.statuses ?? ANSWERED_OR_FOLLOWED
  const status = response.status()
  const of =
    options.startedBy === undefined ? 'the webhook' : `the webhook of "${options.startedBy}"`
  expect(
    statuses,
    `${of} answered ${String(status)}: ${(await response.text()).slice(0, 500)}`
  ).toContain(status)
  if (status !== 202) return answerBody(response)
  const runId = runIdOfAnswer((await response.json()) as Record<string, unknown>)
  expect(runId, `${of} answered 202 with no run id`).toBeTruthy()
  const run = await followRunToEnd(request, String(runId), {
    ...(options.deadline === undefined ? {} : { deadline: options.deadline }),
    ...(options.startedBy === undefined ? {} : { startedBy: options.startedBy }),
  })
  if (options.runMayFail !== true) {
    expect(
      RUN_STATUSES_ANSWERED_500.has(run.status),
      `run ${run.id}, answered 202, ended "${run.status}": ${run.error}`
    ).toBe(false)
  }
  return { id: run.id, status: run.status }
}

/** An answer's body: parsed when it says it is JSON, its text otherwise. */
const answerBody = async (response: APIResponse): ReturnType<APIResponse['json']> =>
  (response.headers()['content-type'] ?? '').includes('json') ? response.json() : response.text()

/**
 * The id of an automation's most recent run, read off the runs API by the
 * signed-in caller. For a spec whose webhook answer is a `webhook/response`
 * body (which carries no run id) and which still needs to open that run.
 */
export async function latestRunIdOf(
  request: APIRequestContext,
  automationName: string
): Promise<string> {
  const list = await request.get(
    `/api/automations/runs?automationName=${encodeURIComponent(automationName)}`
  )
  expect(list.status()).toBe(200)
  const { runs } = (await list.json()) as {
    readonly runs: readonly { readonly id: string; readonly startedAt: string | null }[]
  }
  const [latest] = [...runs].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
  expect(latest).toBeDefined()
  return latest!.id
}

/**
 * Per-dialect spellings for the run-history tables these helpers read.
 *
 * Two things differ and neither is translated by `SqliteTestManager`, which
 * passes SQL through verbatim:
 *
 * - Internal tables live in a real `system` SCHEMA on Postgres
 *   (`systemSchema.table(...)`) but are flat `system_`-PREFIXED tables on
 *   SQLite (`sqliteTableCreator((name) => \`system_${name}\`)`), because SQLite
 *   has no schema concept.
 * - Bound parameters are `$1` on `pg` and `?` on `node:sqlite`.
 *
 * A caller inside an `eachDialect` block passes the parameter; any other gets
 * the harness default (`./default-database`).
 */
const runHistoryTables = (dialect: DatabaseDialect) =>
  dialect === 'sqlite'
    ? {
        runs: 'system_automation_runs',
        definitions: 'system_automation_definitions',
        steps: 'system_automation_run_steps',
        p1: '?',
      }
    : {
        runs: 'system.automation_runs',
        definitions: 'system.automation_definitions',
        steps: 'system.automation_run_steps',
        p1: '$1',
      }

/**
 * Look up an automation definition row by its user-facing name.
 *
 * Returns undefined when no definition exists. Used as a building block by helpers that
 * need to translate `automationName` (user-facing, exposed by the API) to
 * `automation_id` (the FK stored on the runs table). @public
 */
export async function findAutomationDefinitionByName(
  executeQuery: ExecuteQueryFn,
  name: string
): Promise<AutomationDefinition | undefined> {
  const t = runHistoryTables(defaultDialect())
  const result = await executeQuery(`SELECT * FROM ${t.definitions} WHERE name = ${t.p1} LIMIT 1`, [
    name,
  ])
  return result.rows[0] as AutomationDefinition | undefined
}

/**
 * All persisted runs for the automation with this user-facing name, newest-first.
 *
 * Joins `system.automation_runs` -> `system.automation_definitions` on
 * `automation_id` so callers can filter by the human-friendly name without
 * needing to resolve the FK first.
 */
export async function findAutomationRunsByName(
  executeQuery: ExecuteQueryFn,
  automationName: string,
  dialect: DatabaseDialect = defaultDialect()
): Promise<readonly AutomationRun[]> {
  const t = runHistoryTables(dialect)
  // Columns are explicitly aliased to camelCase so callers can read fields by
  // the same names exposed by the Drizzle `$inferSelect` type — the underlying
  // raw pg query otherwise returns snake_case column names.
  const result = await executeQuery(
    `SELECT
       r.id,
       r.automation_id AS "automationId",
       d.name AS "automationName",
       r.status,
       r.trigger_data AS "triggerData",
       r.started_at AS "startedAt",
       r.completed_at AS "completedAt",
       r.duration_ms AS "durationMs",
       r.error,
       r.created_at AS "createdAt"
     FROM ${t.runs} r
     JOIN ${t.definitions} d ON d.id = r.automation_id
     WHERE d.name = ${t.p1}
     ORDER BY r.created_at DESC`,
    [automationName]
  )
  return result.rows as AutomationRun[]
}

/**
 * Latest persisted run for an automation by name.
 *
 * Throws if no runs exist — the typical caller is a test that has already
 * triggered the automation and expects the row to be present, so a thrown
 * error fails the test with a clear cause rather than masking the absence.
 */
export async function getLatestRunByName(
  executeQuery: ExecuteQueryFn,
  automationName: string,
  dialect: DatabaseDialect = defaultDialect()
): Promise<AutomationRun> {
  const runs = await findAutomationRunsByName(executeQuery, automationName, dialect)
  const latest = runs[0]
  if (!latest) {
    throw new Error(
      `No automation_runs row found for automationName="${automationName}". ` +
        `Either the automation never ran, or the engine is not persisting runs to the database.`
    )
  }
  return latest
}

/**
 * A run row projected down to its ACTOR plus the minimum context needed to
 * prove the row is real and complete.
 *
 * Separate from {@link findAutomationRunsByName} on purpose: that helper's column list
 * is consumed by dozens of green specs, so widening it would couple every one of them
 * to the actor column. This projection is imported only by the actor specs, the ones
 * that should fail when that column is wrong.
 *
 * `triggeredByUserId` is `auth.user.id` for a run a person caused (a pressed
 * record button, an authenticated form submission, a manual trigger) and
 * `null` for a system-initiated run (cron). It is never the empty string —
 * "no actor" is an absent value, not a blank one, so `WHERE
 * triggered_by_user_id IS NULL` is the whole of the system-run predicate.
 * @public
 */
export interface AutomationRunActorRow {
  readonly id: string
  readonly status: string
  readonly startedAt: unknown
  readonly triggeredByUserId: string | null
}

/**
 * Every run of an automation, OLDEST-FIRST, projected onto its actor.
 *
 * Ascending order (the inverse of {@link findAutomationRunsByName}) so a spec
 * that fires two runs in a deterministic sequence can index them positionally
 * — `[0]` is the first trigger, `[1]` the second.
 *
 * `status` and `startedAt` ride along as the positive control: a spec asserting
 * "this run has no actor" also asserts the row is a real, started, terminal run,
 * so an implementation that inserts nothing at all cannot satisfy it by leaving
 * the actor absent.
 * @public
 */
export async function findRunActorsByName(
  executeQuery: ExecuteQueryFn,
  automationName: string
): Promise<readonly AutomationRunActorRow[]> {
  const t = runHistoryTables(defaultDialect())
  const result = await executeQuery(
    `SELECT
       r.id,
       r.status,
       r.started_at AS "startedAt",
       r.triggered_by_user_id AS "triggeredByUserId"
     FROM ${t.runs} r
     JOIN ${t.definitions} d ON d.id = r.automation_id
     WHERE d.name = ${t.p1}
     ORDER BY r.created_at ASC`,
    [automationName]
  )
  return result.rows as AutomationRunActorRow[]
}

/**
 * Step rows for a given run, ordered by step_index ASC.
 *
 * Returns an empty array if the run has no steps yet (e.g., the run row was
 * inserted but no steps have been recorded). Use this together with
 * `getLatestRunByName` to assert step-level outputs and statuses.
 *
 * Columns are explicitly aliased to camelCase so callers can read fields by
 * the same names exposed by the Drizzle `$inferSelect` type — the underlying
 * raw pg query otherwise returns snake_case column names.
 */
export async function findRunSteps(
  executeQuery: ExecuteQueryFn,
  runId: string,
  dialect: DatabaseDialect = defaultDialect()
): Promise<readonly AutomationRunStep[]> {
  const t = runHistoryTables(dialect)
  const result = await executeQuery(
    `SELECT
       id,
       run_id AS "runId",
       action_name AS "actionName",
       step_index AS "stepIndex",
       status,
       input,
       output,
       started_at AS "startedAt",
       completed_at AS "completedAt",
       duration_ms AS "durationMs",
       error
     FROM ${t.steps}
     WHERE run_id = ${t.p1}
     ORDER BY step_index ASC`,
    [runId]
  )
  return result.rows as AutomationRunStep[]
}

/**
 * Count of persisted runs for an automation by name.
 *
 * The cheap canary assertion. Use this when a test only needs to prove "a run
 * row exists" or "exactly N rows exist" without inspecting per-row fields.
 *
 * Runs on either engine: the table spellings and the placeholder follow the
 * engine the test booted, and `CAST(… AS INTEGER)` is read by both. It counts
 * every run, whoever triggered it — which is why it reads the table rather
 * than `GET /api/automations/runs`, whose answer is scoped to the caller's
 * session and needs one.
 */
export async function countRunsByName(
  executeQuery: ExecuteQueryFn,
  automationName: string
): Promise<number> {
  const t = runHistoryTables(activeDialect())
  const result = await executeQuery(
    `SELECT CAST(COUNT(*) AS INTEGER) AS count FROM ${t.runs} r
     JOIN ${t.definitions} d ON d.id = r.automation_id
     WHERE d.name = ${t.p1}`,
    [automationName]
  )
  return Number(result.rows[0]?.count ?? 0)
}

/**
 * Count of persisted runs for an automation by name AND status.
 *
 * Used by retry/failure/safety assertions that need to prove the engine
 * persisted runs with a specific status (e.g., 3 runs with status='failed'
 * after exhausting retries).
 * @public
 */
export async function countRunsByNameAndStatus(
  executeQuery: ExecuteQueryFn,
  automationName: string,
  status: AutomationRunStatus
): Promise<number> {
  const t = runHistoryTables(activeDialect())
  const p2 = t.p1 === '?' ? '?' : '$2'
  const result = await executeQuery(
    `SELECT CAST(COUNT(*) AS INTEGER) AS count FROM ${t.runs} r
     JOIN ${t.definitions} d ON d.id = r.automation_id
     WHERE d.name = ${t.p1} AND r.status = ${p2}`,
    [automationName, status]
  )
  return Number(result.rows[0]?.count ?? 0)
}

/**
 * Find one `system.automation_state` row by `(automationName, key)`.
 *
 * JOINs `automation_state` -> `automation_definitions` so callers can pass
 * the user-facing automation name. Returns undefined when no row exists.
 * @public
 */
export async function findStateRow(
  executeQuery: ExecuteQueryFn,
  automationName: string,
  key: string
): Promise<AutomationState | undefined> {
  const result = await executeQuery(
    `SELECT s.* FROM system.automation_state s
     JOIN system.automation_definitions d ON d.id = s.automation_id
     WHERE d.name = $1 AND s.key = $2
     LIMIT 1`,
    [automationName, key]
  )
  return result.rows[0] as AutomationState | undefined
}

/**
 * Count of `automation_state` rows scoped to one automation.
 *
 * Useful as a quick canary for state:set / state:delete tests that just
 * want to confirm a write happened (or didn't).
 * @public
 */
export async function countStateRows(
  executeQuery: ExecuteQueryFn,
  automationName: string
): Promise<number> {
  const result = await executeQuery(
    `SELECT COUNT(*)::int AS count FROM system.automation_state s
     JOIN system.automation_definitions d ON d.id = s.automation_id
     WHERE d.name = $1`,
    [automationName]
  )
  return Number(result.rows[0]?.count ?? 0)
}

/**
 * All `automation_state` rows whose `key` matches the given prefix, scoped
 * to one automation. Used by `state:list` specs.
 * @public
 */
export async function findStateRowsByPrefix(
  executeQuery: ExecuteQueryFn,
  automationName: string,
  prefix: string
): Promise<readonly AutomationState[]> {
  const result = await executeQuery(
    `SELECT s.* FROM system.automation_state s
     JOIN system.automation_definitions d ON d.id = s.automation_id
     WHERE d.name = $1 AND s.key LIKE $2
     ORDER BY s.key ASC`,
    [automationName, `${prefix}%`]
  )
  return result.rows as AutomationState[]
}

/**
 * Find the most recent `system.automation_digest_buckets` row for the
 * given `(automationName, digestKey)`. Returns undefined when none
 * exists. Sorted newest-first so callers can assert on the latest
 * release-cycle without having to filter by status.
 * @public
 */
export async function findDigestBucket(
  executeQuery: ExecuteQueryFn,
  automationName: string,
  digestKey: string
): Promise<AutomationDigestBucket | undefined> {
  const result = await executeQuery(
    `SELECT b.* FROM system.automation_digest_buckets b
     JOIN system.automation_definitions d ON d.id = b.automation_id
     WHERE d.name = $1 AND b.digest_key = $2
     ORDER BY b.created_at DESC
     LIMIT 1`,
    [automationName, digestKey]
  )
  return result.rows[0] as AutomationDigestBucket | undefined
}

/**
 * All `system.automation_digest_items` rows for a given bucket, ordered
 * by `collected_at` ASC (insertion order).
 * @public
 */
export async function getDigestItems(
  executeQuery: ExecuteQueryFn,
  bucketId: string
): Promise<readonly AutomationDigestItem[]> {
  const result = await executeQuery(
    `SELECT * FROM system.automation_digest_items
     WHERE bucket_id = $1
     ORDER BY collected_at ASC`,
    [bucketId]
  )
  return result.rows as AutomationDigestItem[]
}

/**
 * Wait until an automation has recorded at least `count` runs and none is still
 * queued or running, read through the admin runs list the console's grids bind.
 *
 * A record write answers once its row is committed and its record automations
 * run in the background, so a spec that reads a run (or a grid of runs) right
 * after the write it caused must wait for it first. Needs an admin session.
 */
export async function waitForSettledRuns(
  request: APIRequestContext,
  automationName: string,
  count = 1
): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await request.get(
          `/api/admin/automations/runs?automationName=${encodeURIComponent(automationName)}`
        )
        if (!response.ok()) return false
        const { items } = (await response.json()) as {
          readonly items?: ReadonlyArray<{ readonly status: string }>
        }
        const runs = items ?? []
        return (
          runs.length >= count && runs.every((run) => !['queued', 'running'].includes(run.status))
        )
      },
      { message: `${String(count)} settled run(s) of ${automationName}` }
    )
    .toBe(true)
}
