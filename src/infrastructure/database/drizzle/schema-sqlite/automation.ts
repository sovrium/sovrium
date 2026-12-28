/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { text, integer, index, primaryKey, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { users } from './auth-tables'
import { systemTable } from './table-helpers'

/**
 * Automation tables — sqlite-core mirror of `schema/automation.ts`.
 */

/**
 * Automation Definitions Table
 *
 * Stores automation configurations (trigger, actions, retry, status).
 * Each row represents a registered automation in the system.
 */
export const automationDefinitions = systemTable(
  'automation_definitions',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text('name').notNull(),
    label: text('label'),
    description: text('description'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    trigger: text('trigger', { mode: 'json' }).notNull(),
    actions: text('actions', { mode: 'json' }).notNull(),
    retry: text('retry', { mode: 'json' }),
    timeout: integer('timeout'),
    tags: text('tags', { mode: 'json' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  // One row per automation name: simultaneous first runs insert, and all but one find it.
  (table) => [uniqueIndex('automation_definitions_name_uidx').on(table.name)]
)

/**
 * Automation Pauses Table
 *
 * sqlite-core mirror of `schema/automation.ts` → `automationPauses`. See that
 * file for the full rationale (why the pause is name-keyed, in its own table,
 * and not a column on `automation_definitions` nor a runtime write to the
 * config's `automations[].enabled`).
 *
 * The two dialect trees are kept in sync BY HAND — there is no parity test —
 * so any change here must be mirrored there in the same commit, with a new
 * incremental migration generated for BOTH dialects.
 */
export const automationPauses = systemTable(
  'automation_pauses',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    /** UNIQUE — see the Postgres mirror: it is what makes "pause twice" idempotent. */
    automationName: text('automation_name').notNull().unique(),
    pausedByUserId: text('paused_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    pausedAt: integer('paused_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    /**
     * Why the automation is paused. `NULL` is a pause an operator set from the
     * console; `'consecutive-failures'` is a pause the platform set itself after
     * the automation's last N final failures in a row
     * (`SOVRIUM_AUTOMATION_AUTOPAUSE`). A column of its own rather than a NULL
     * `paused_by_user_id`, which already means "that operator was deleted".
     */
    reason: text('reason'),
  },
  (table) => [index('automation_pauses_automationName_idx').on(table.automationName)]
)

/**
 * Automation Runs Table
 *
 * Tracks execution history of automations including status, duration, and errors.
 */
export const automationRuns = systemTable(
  'automation_runs',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    automationId: text('automation_id')
      .notNull()
      .references(() => automationDefinitions.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    triggerData: text('trigger_data', { mode: 'json' }),
    /**
     * The user whose action caused this run, or SQL NULL when the system
     * caused it (cron, `automation:call`). Never the empty string and never a
     * sentinel, so `WHERE triggered_by_user_id IS NULL` is the whole of the
     * system-initiated predicate.
     *
     * `ON DELETE SET NULL` mirrors `automation_approval_requests.requested_by_id`
     * and `audit_log.actor_id`: erasing a user sheds the identifier while the
     * run history itself survives (GDPR Art. 17).
     */
    triggeredByUserId: text('triggered_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /**
     * Whether a person started this run by hand (a manual trigger, a table
     * button, an MCP action template or automation tool, the chat). Its record
     * actions then write as `triggered_by_user_id`, and a run that pauses on an
     * approval resumes the same way. A hand-started run whose caller was since
     * erased (the id set to NULL) resumes writing nothing.
     */
    startedByHand: integer('started_by_hand', { mode: 'boolean' }).notNull().default(false),
    /**
     * Whether the person who started this run by hand was a visitor who was
     * not signed in (a page button pressed with no session). Its record
     * actions then read and write as a visitor, through every pause, resume
     * and replay. Records no one: `triggered_by_user_id` stays NULL.
     */
    startedAsGuest: integer('started_as_guest', { mode: 'boolean' }).notNull().default(false),
    /**
     * The account the run's steps acted as: its automation's `runAs` account, or
     * the person who started it by hand; NULL for a run acting as the system.
     * Erasing the account sets it to NULL, as `triggered_by_user_id`.
     */
    actedAs: text('acted_as').references(() => users.id, { onDelete: 'set null' }),
    /**
     * The name of the trigger entry that started the run (its own `name`, else
     * its type). NULL for a run recorded before an automation could declare
     * several triggers: it reads as its automation's first trigger.
     */
    triggerName: text('trigger_name'),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
    durationMs: integer('duration_ms'),
    /** The step executions the run performed, its segments before a pause included. */
    stepExecutions: integer('step_executions').notNull().default(0),
    /** Keeps no value once ended: marked at its start, read at its end whatever the config says. */
    confidential: integer('confidential', { mode: 'boolean' }).notNull().default(false),
    error: text('error'),
    /**
     * For a run the engine abandoned on an internal error, the class of the
     * error and its signature (eight hex digits over the class and its top
     * frames in Sovrium's own code) — what titles the bug report the run's
     * page offers. NULL for every other run. Never the message: it can carry
     * a value the trigger sent. `defect_frames`: its scrubbed in-repository frames.
     */
    defectClass: text('defect_class'),
    defectSignature: text('defect_signature'),
    defectFrames: text('defect_frames'),
    /**
     * The run that handed this one its trigger data — a call's caller, a
     * failure handler's failed run — and how many of its steps had run when it
     * did, as `{ run, through }`; `{ outside: true }` for a replay an admin
     * supplied new trigger data for. Ids only, never a value: who may read the
     * relayed data is judged at read time by what that run had read. NULL for
     * every other run, and for a call or failure run recorded before 0.30.0.
     */
    relay: text('relay', { mode: 'json' }),
    /**
     * `mail` for a run received mail started, or one such a run started (a
     * call, a record event its write emitted); NULL for every other run.
     * `root_run_id` names the run the message started, that run's own id on itself.
     */
    origin: text('origin'),
    rootRunId: text('root_run_id'),
    /**
     * On the run received mail started: the records its chain wrote, as
     * `[table, id]` pairs, appended by every run of the chain; past 1,000 no
     * more are appended and the chain counts every record as written. NULL on
     * every other run. Deleted with the run.
     */
    chainWrites: text('chain_writes', { mode: 'json' }),
    /**
     * While the run waits on a long delay (`waiting-delay`): the instant it
     * resumes at, and where it paused — one frame per level of loop and path
     * nesting, the last one the wait step. Both NULL once the run moves on.
     */
    resumeAt: integer('resume_at', { mode: 'timestamp_ms' }),
    resumeCursor: text('resume_cursor', { mode: 'json' }),
    /**
     * While the run is paused — on an approval, a confirmation or a long
     * wait — the files it had stored and read so far, each with whether its
     * bytes came in with the run and a fingerprint of the object at its key,
     * so the resume picks up the same standing and drops any file someone
     * changed meanwhile. Keys only, never bytes. NULL once the run moves on.
     */
    filesLedger: text('files_ledger', { mode: 'json' }),
    /**
     * While the run can still go on (queued, held or paused), the values the
     * run that started it in process handed it: its trigger data holds them
     * whole, so its steps receive them, and every read of the run masks them.
     * No read serves this column. NULL once the run ends, when its trigger
     * data is stored with them masked.
     */
    handedValues: text('handed_values', { mode: 'json' }),
    /**
     * While the run can still go on (queued, held or paused), the mutation id of
     * the write or request that started it and the session that sent it, so the
     * change events of its later writes still carry the id back to that session
     * alone. A correlation token, never a permission: no read serves this
     * column. NULL for a run started without one, and once the run ends.
     */
    writeMark: text('write_mark', { mode: 'json' }),
    /**
     * While the run is queued or running: the server running it, and until when
     * it holds it (renewed while it runs). One server runs a SQLite database, so
     * the sweeps read neither; the columns keep the one shape of both engines.
     */
    ownerServer: text('owner_server'),
    leaseUntil: integer('lease_until', { mode: 'timestamp_ms' }),
    /**
     * On a read model's kept failure only: what kind of failure it was in which
     * hour (`<kind>|<YYYY-MM-DDTHH>`), unique per read model, so a repeat of it
     * adds to `occurrences` instead of keeping a run of its own. NULL on every
     * other run.
     */
    failureKey: text('failure_key'),
    /** How often that failure happened in its hour, 1 when kept. NULL on every other run. */
    occurrences: integer('occurrences'),
    /**
     * When the values this run captured were erased with the account of a
     * person they named: trigger data, step inputs, outputs, errors and logs,
     * and the run's own error emptied; steps, statuses and timings kept. NULL
     * otherwise.
     */
    valuesErasedAt: integer('values_erased_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    organizationId: text('organization_id'),
  },
  (table) => [
    index('automation_runs_automationId_idx').on(table.automationId),
    index('automation_runs_status_idx').on(table.status),
    index('automation_runs_createdAt_idx').on(table.createdAt),
    index('automation_runs_triggeredByUserId_idx').on(table.triggeredByUserId),
    index('automation_runs_status_resumeAt_idx').on(table.status, table.resumeAt),
    // Erasing an account clears this link: without it, a read of the whole history.
    index('automation_runs_actedAs_idx')
      .on(table.actedAs)
      .where(sql`acted_as IS NOT NULL`),
    // Flood protection counts an automation's starts in a trailing window, and the
    // retention sweep pages through the held runs oldest first.
    index('automation_runs_automationId_createdAt_idx').on(table.automationId, table.createdAt),
    index('automation_runs_status_createdAt_idx').on(table.status, table.createdAt),
    // An automation's runs under way, counted per automation.
    index('automation_runs_automationId_status_idx').on(table.automationId, table.status),
    // A read model's failure of one kind is kept once per hour, whatever the concurrency.
    uniqueIndex('automation_runs_automationId_failureKey_idx').on(
      table.automationId,
      table.failureKey
    ),
    // One organisation's rows; empty in an app serving no customer organisations.
    index('automation_runs_organization_created_idx')
      .on(table.organizationId, table.createdAt)
      .where(sql`organization_id IS NOT NULL`),
  ]
)

/**
 * Automation Run Steps Table
 *
 * Per-step execution detail (input, output, duration, error) within a run.
 */
export const automationRunSteps = systemTable(
  'automation_run_steps',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    runId: text('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    actionName: text('action_name').notNull(),
    stepIndex: integer('step_index').notNull(),
    status: text('status').notNull().default('pending'),
    input: text('input', { mode: 'json' }),
    output: text('output', { mode: 'json' }),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
    durationMs: integer('duration_ms'),
    error: text('error'),
    /** `context.log` entries a code step wrote, redacted, in call order. */
    logs: text('logs', { mode: 'json' }),
    /**
     * What a step read as it ran, when that is recorded rather than classified
     * from its declaration: the actions a script called (each classified at the
     * sandbox's dispatch), the run a synchronous call started, the records an
     * agent's tool calls named. NULL for every other step.
     */
    reads: text('reads', { mode: 'json' }),
    // A path or loop step's paths or items, each with the steps run inside, masked;
    // for a retried step, what each attempt shows its run's starter (`attemptClientErrors`).
    nested: text('nested', { mode: 'json' }),
    /**
     * The step's error as a reader who does not read every run is shown it,
     * when that differs from `error` (a hand-started write refused for a taken
     * value reads as any other refused write). NULL for every other step.
     */
    clientError: text('client_error'),
  },
  (table) => [index('automation_run_steps_runId_idx').on(table.runId)]
)

/**
 * Automation Run Refs Table
 *
 * Which records each run read, by id — never a value: a record trigger's
 * captured record and the rows it links, a record step's records, an agent's
 * tool calls, a script's calls, and what a synchronous call's run read. Erasing
 * an account scrubs exactly the runs that read one of its records, a record
 * naming it, or a record removed with its own. `record_id` is `'*'` when a run
 * read a whole table, or read more than the per-run cap; a row with an empty
 * `table_name` marks a run recorded before runs kept refs. A name starting with
 * `@`, which no table can take, is a person's: `run-named-people-service.ts`.
 */
export const automationRunRefs = systemTable(
  'automation_run_refs',
  {
    runId: text('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    tableName: text('table_name').notNull(),
    recordId: text('record_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.tableName, table.recordId] }),
    index('automation_run_refs_record_idx').on(table.tableName, table.recordId),
  ]
)

/**
 * Automation Scheduled Jobs Table
 *
 * Tracks cron-scheduled automation next-run times.
 * @public Live schema, reached only by drizzle-kit through the string path in
 * `drizzle.config.ts` — a consumer no TypeScript import can express. It has no
 * TS importer because no dialect-branching caller needs the SQLite object yet.
 * Deleting it would drop the table from the next generated SQLite migration.
 */
export const automationScheduledJobs = systemTable(
  'automation_scheduled_jobs',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    automationId: text('automation_id')
      .notNull()
      .references(() => automationDefinitions.id, { onDelete: 'cascade' })
      .unique(),
    cronExpression: text('cron_expression').notNull(),
    nextRunAt: integer('next_run_at', { mode: 'timestamp_ms' }).notNull(),
    lastRunAt: integer('last_run_at', { mode: 'timestamp_ms' }),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  },
  (table) => [index('automation_scheduled_jobs_nextRunAt_idx').on(table.nextRunAt)]
)

/**
 * Automation Delayed Steps Table
 *
 * Tracks paused delay actions awaiting resume time.
 * @public Live schema, reached only by drizzle-kit through the string path in
 * `drizzle.config.ts` — a consumer no TypeScript import can express. It has no
 * TS importer because no dialect-branching caller needs the SQLite object yet.
 * Deleting it would drop the table from the next generated SQLite migration.
 */
export const automationDelayedSteps = systemTable(
  'automation_delayed_steps',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    runId: text('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    stepIndex: integer('step_index').notNull(),
    resumeAt: integer('resume_at', { mode: 'timestamp_ms' }).notNull(),
    status: text('status').notNull().default('waiting'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('automation_delayed_steps_resumeAt_idx').on(table.resumeAt)]
)

// Type inference
