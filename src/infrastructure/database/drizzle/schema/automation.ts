/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import {
  text,
  timestamp,
  jsonb,
  integer,
  boolean,
  index,
  primaryKey,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { systemSchema } from './migration-audit'

/** Automation definitions: one row per registered automation (trigger, actions, retry). */
export const automationDefinitions = systemSchema.table(
  'automation_definitions',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    name: text('name').notNull(),
    label: text('label'),
    description: text('description'),
    enabled: boolean('enabled').notNull().default(true),
    trigger: jsonb('trigger').notNull(),
    actions: jsonb('actions').notNull(),
    retry: jsonb('retry'),
    timeout: integer('timeout'),
    tags: jsonb('tags'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  // One row per automation name: simultaneous first runs insert, and all but one find it.
  (table) => [uniqueIndex('automation_definitions_name_uidx').on(table.name)]
)

/**
 * Automation Pauses Table
 *
 * OPERATIONAL pause state — deliberately NOT a column on
 * `automation_definitions`, and deliberately NOT a runtime mutation of the
 * config's `automations[].enabled`.
 *
 * Three verified facts force this shape:
 *
 *  1. `automations[].enabled` is CONFIG. Writing it at runtime is config
 * mutation, which [internal ref] D2 forbids — the self-hosted product is
 *     config-code-only and the Admin Space never edits configuration.
 *
 *  2. `automation_definitions` rows are seeded LAZILY on an automation's FIRST
 *     RUN (`resolveAutomationId`), and an existing row is returned as-is and
 *     never updated. An automation that has never run therefore has NO ROW —
 *     so a pause keyed on `automation_definitions.id` could not express
 *     "pause an automation that has never run", which is precisely the
 *     incident case this feature exists for.
 *
 *  3. `automation_definitions.enabled` is WRITE-ONLY. Its sole write is the
 *     INSERT in `automation-repository-live.ts`; nothing anywhere reads it.
 *     Writing it would be a silent no-op.
 *
 * Hence: keyed on the automation NAME (the config's stable identity), in its
 * own table, with no FK to `automation_definitions`.
 *
 * Presence of a row = paused. Resume = DELETE the row. Because the state is
 * persisted rather than in-memory, an incident pause survives a redeploy or a
 * process restart.
 *
 * NOT `automation_state` (the author's `state:*` namespace: an action could lift
 * its own pause). `pausedByUserId` is `ON DELETE SET NULL`: erasing a user sheds
 * the id and the pause survives (GDPR Art. 17; it is operational state).
 */
export const automationPauses = systemSchema.table(
  'automation_pauses',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    /** The config automation's `name`. UNIQUE: a second pause is a no-op in storage. */
    automationName: text('automation_name').notNull().unique(),
    pausedByUserId: text('paused_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    pausedAt: timestamp('paused_at', { withTimezone: true }).notNull().defaultNow(),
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

/** The execution history of automations: status, duration and errors. */
export const automationRuns = systemSchema.table(
  'automation_runs',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    automationId: text('automation_id')
      .notNull()
      .references(() => automationDefinitions.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    triggerData: jsonb('trigger_data'),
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
    startedByHand: boolean('started_by_hand').notNull().default(false),
    /**
     * Whether a visitor who was not signed in started this run by hand. Its record actions
     * then act as a visitor, resumes and replays too. `triggered_by_user_id` stays NULL.
     */
    startedAsGuest: boolean('started_as_guest').notNull().default(false),
    /**
     * The account the run's steps acted as: its automation's `runAs` account, or the person
     * who started it by hand; NULL for the system. Erasing the account sets it to NULL.
     */
    actedAs: text('acted_as').references(() => users.id, { onDelete: 'set null' }),
    /**
     * The name of the trigger entry that started the run (its own `name`, else
     * its type). NULL for a run recorded before an automation could declare
     * several triggers: it reads as its automation's first trigger.
     */
    triggerName: text('trigger_name'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    durationMs: integer('duration_ms'),
    /** The step executions the run performed, its segments before a pause included. */
    stepExecutions: integer('step_executions').notNull().default(0),
    /** Keeps no value once ended: marked at its start, read at its end whatever the config says. */
    confidential: boolean('confidential').notNull().default(false),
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
    relay: jsonb('relay'),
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
    chainWrites: jsonb('chain_writes'),
    /**
     * While the run waits on a long delay (`waiting-delay`): the instant it
     * resumes at, and where it paused — one frame per level of loop and path
     * nesting, the last one the wait step. Both NULL once the run moves on.
     */
    resumeAt: timestamp('resume_at', { withTimezone: true }),
    resumeCursor: jsonb('resume_cursor'),
    /**
     * While the run is paused — on an approval, a confirmation or a long
     * wait — the files it had stored and read so far, each with whether its
     * bytes came in with the run and a fingerprint of the object at its key,
     * so the resume picks up the same standing and drops any file someone
     * changed meanwhile. Keys only, never bytes. NULL once the run moves on.
     */
    filesLedger: jsonb('files_ledger'),
    /**
     * While the run can still go on (queued, held or paused), the values the
     * run that started it in process handed it: its trigger data holds them
     * whole, so its steps receive them, and every read of the run masks them.
     * No read serves this column. NULL once the run ends, when its trigger
     * data is stored with them masked.
     */
    handedValues: jsonb('handed_values'),
    /**
     * While the run can still go on (queued, held or paused), the mutation id of
     * the write or request that started it and the session that sent it, so the
     * change events of its later writes still carry the id back to that session
     * alone. A correlation token, never a permission: no read serves this
     * column. NULL for a run started without one, and once the run ends.
     */
    writeMark: jsonb('write_mark'),
    /**
     * While the run is queued or running: the server running it, and until when
     * it holds it (renewed while it runs). No other server closes it before the
     * hold lapses. NULL for a run recorded before it was owned.
     */
    ownerServer: text('owner_server'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    /** A read model's kept failure: its kind and hour, unique per read model; how often. */
    failureKey: text('failure_key'),
    occurrences: integer('occurrences'),
    /**
     * When the values this run captured were erased with the account of a
     * person they named: trigger data, step inputs, outputs, errors and logs,
     * and the run's own error emptied; steps, statuses and timings kept. NULL
     * otherwise.
     */
    valuesErasedAt: timestamp('values_erased_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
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
    // Flood protection counts recent starts, and retention pages the held runs.
    index('automation_runs_automationId_createdAt_idx').on(table.automationId, table.createdAt),
    index('automation_runs_status_createdAt_idx').on(table.status, table.createdAt),
    // An automation's runs under way, counted per automation across servers.
    index('automation_runs_automationId_status_idx').on(table.automationId, table.status),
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
 * Per-step execution detail (input, output, duration, error, logs) within a run.
 */
export const automationRunSteps = systemSchema.table(
  'automation_run_steps',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    runId: text('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    actionName: text('action_name').notNull(),
    stepIndex: integer('step_index').notNull(),
    status: text('status').notNull().default('pending'),
    input: jsonb('input'),
    output: jsonb('output'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    durationMs: integer('duration_ms'),
    error: text('error'),
    /** `context.log` entries a code step wrote, redacted, in call order. */
    logs: jsonb('logs'),
    /**
     * What a step read as it ran, when that is recorded rather than classified
     * from its declaration: the actions a script called (each classified at the
     * sandbox's dispatch), the run a synchronous call started, the records an
     * agent's tool calls named. NULL for every other step.
     */
    reads: jsonb('reads'),
    // A path or loop step's paths or items, each with the steps run inside, masked;
    // for a retried step, what each attempt shows its run's starter (`attemptClientErrors`).
    nested: jsonb('nested'),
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
export const automationRunRefs = systemSchema.table(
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
 */
export const automationScheduledJobs = systemSchema.table(
  'automation_scheduled_jobs',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    automationId: text('automation_id')
      .notNull()
      .references(() => automationDefinitions.id, { onDelete: 'cascade' })
      .unique(),
    cronExpression: text('cron_expression').notNull(),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull(),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    enabled: boolean('enabled').notNull().default(true),
  },
  (table) => [index('automation_scheduled_jobs_nextRunAt_idx').on(table.nextRunAt)]
)

/**
 * Automation Delayed Steps Table
 *
 * Tracks paused delay actions awaiting resume time.
 */
export const automationDelayedSteps = systemSchema.table(
  'automation_delayed_steps',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    runId: text('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    stepIndex: integer('step_index').notNull(),
    resumeAt: timestamp('resume_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('waiting'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('automation_delayed_steps_resumeAt_idx').on(table.resumeAt)]
)

// Type inference
export type AutomationDefinition = typeof automationDefinitions.$inferSelect
export type NewAutomationDefinition = typeof automationDefinitions.$inferInsert
export type AutomationPause = typeof automationPauses.$inferSelect
export type NewAutomationPause = typeof automationPauses.$inferInsert
export type AutomationRun = typeof automationRuns.$inferSelect
export type NewAutomationRun = typeof automationRuns.$inferInsert
export type AutomationRunStep = typeof automationRunSteps.$inferSelect
export type AutomationScheduledJob = typeof automationScheduledJobs.$inferSelect
export type AutomationDelayedStep = typeof automationDelayedSteps.$inferSelect
