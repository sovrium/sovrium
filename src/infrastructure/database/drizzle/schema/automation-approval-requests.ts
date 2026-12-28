/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { text, timestamp, jsonb, integer, boolean, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { automationRuns } from './automation'
import { systemSchema } from './migration-audit'

/**
 * Automation Approval Requests Table
 *
 * Pending human approval requests with timeout and escalation. Used both by
 * automation steps (where `runId` references an automation run) and by AI
 * agent action approvals (where `runId` is null and `agentName` identifies
 * the requesting agent). The `stepIndex` column is 0 for agent approvals.
 */
export const automationApprovalRequests = systemSchema.table(
  'automation_approval_requests',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    runId: text('run_id').references(() => automationRuns.id, { onDelete: 'cascade' }),
    stepIndex: integer('step_index').notNull(),
    requestedById: text('requested_by_id').references(() => users.id, { onDelete: 'set null' }),
    approvedById: text('approved_by_id').references(() => users.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pending'),
    message: text('message'),
    /**
     * Who may resolve an automation-step request, as rendered when created: `all-admins` or an
     * array of emails and role names; null (agent rows, older requests) reads as `all-admins`.
     */
    approvers: jsonb('approvers'),
    /** Agent name when this approval is for an AI agent action (null for automation steps) */
    agentName: text('agent_name'),
    /** JSON-encoded agent action descriptor (action, table, recordId, fields) */
    actionPayload: jsonb('action_payload'),
    /** True once the underlying action has been executed */
    actionExecuted: boolean('action_executed').notNull().default(false),
    /** Identity the action executed as (the agent name) */
    executedAs: text('executed_as'),
    /** Approval timeout in seconds */
    timeoutSeconds: integer('timeout_seconds'),
    /** True once the request has been escalated */
    escalated: boolean('escalated').notNull().default(false),
    /** Role the request was escalated to */
    escalatedTo: text('escalated_to'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    remindersSent: integer('reminders_sent').notNull().default(0), // reminders sent so far
    lastRemindedAt: timestamp('last_reminded_at', { withTimezone: true }),
    /** When the next reminder falls due; null without reminders, once they are spent, or cleared. */
    nextReminderAt: timestamp('next_reminder_at', { withTimezone: true }),
    /** How many approvals decide a request under `require`; null reads as `any` (the first answer). */
    requiredApprovals: integer('required_approvals'),
    /** How many accounts the request reached when it was raised, under `require`; null otherwise. */
    electorateSize: integer('electorate_size'),
    /** The table of the record the request is raised on; null for a request on no record. */
    recordTable: text('record_table'),
    /** The id of the record the request is raised on, as text; null for a request on no record. */
    recordId: text('record_id'),
    /** Whether the record refuses every change while the request waits; false on older rows. */
    recordLock: boolean('record_lock').notNull().default(false),
    /**
     * The automation run an agent's held call came from; null for a chat turn,
     * a schedule and the execute endpoint. Apart from `run_id`, which marks an
     * automation step's own request: erasing the run erases the request.
     */
    agentRunId: text('agent_run_id').references(() => automationRuns.id, { onDelete: 'cascade' }),
    /** Where an agent's held call came from: `{ kind, automation? }`; the message id is in `message`. */
    origin: jsonb('origin'),
    /** What happened when the approved call ran: `{ outcome, code?, message? }`; null until it ran. */
    execution: jsonb('execution'),
    organizationId: text('organization_id'),
  },
  (table) => [
    index('automation_approval_requests_runId_idx').on(table.runId),
    // A run's erasure deletes the agent requests it raised through this key.
    index('automation_approval_requests_agentRunId_idx').on(table.agentRunId),
    // Status first: the reminder sweep seeks the pending requests already due and reads no
    // decided one, however long the history grows.
    index('automation_approval_requests_status_nextReminderAt_idx').on(
      table.status,
      table.nextReminderAt
    ),
    index('automation_approval_requests_status_idx').on(table.status),
    index('automation_approval_requests_agentName_idx').on(table.agentName),
    // The record's requests, and the write path's one read of whether a pending one locks it.
    index('automation_approval_requests_record_idx').on(
      table.recordTable,
      table.recordId,
      table.status
    ), // One waiting lock per record: of two locking requests raised at once, the second fails.
    uniqueIndex('automation_approval_requests_record_lock_idx')
      .on(table.recordTable, table.recordId)
      .where(sql`status = 'pending' AND record_lock = true`),
    // One organisation's rows; empty in an app serving no customer organisations.
    index('automation_approval_requests_organization_status_idx')
      .on(table.organizationId, table.status)
      .where(sql`organization_id IS NOT NULL`),
  ]
)

export type AutomationApprovalRequest = typeof automationApprovalRequests.$inferSelect

/**
 * Automation Approval Votes Table
 *
 * One row per account a request requiring a quorum (`require` other than
 * `any`) reached when it was raised: its electorate. `decision` is null until
 * the account answers, then `approved` or `rejected`, once (the row is unique
 * per request and account). Erasing an account clears `user_id`: an answer it
 * cast stays counted, and an answer it never cast leaves the count it can
 * reach.
 */
export const automationApprovalVotes = systemSchema.table(
  'automation_approval_votes',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    requestId: text('request_id')
      .notNull()
      .references(() => automationApprovalRequests.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    decision: text('decision'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('automation_approval_votes_requestId_userId_idx').on(table.requestId, table.userId),
  ]
)

/**
 * Automation Approval Tables Table
 *
 * One row per table an approval request raised on whole tables
 * (`props.tables`) names, in the order it named them. `lock` is what the
 * request declared; `freezing` is set with it and holds the partial unique
 * index on `table_name` and `freeze_scope`: one waiting freeze per table, or
 * per organisation on a table whose records each belong to one. A request that stopped
 * waiting (decided, expired, its run cancelled) keeps its rows; their
 * `freezing` is cleared before a new locking request on the table is inserted,
 * and the freeze itself (the table's lock trigger) reads the request and its
 * run, never this flag.
 */
export const automationApprovalTables = systemSchema.table(
  'automation_approval_tables',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    requestId: text('request_id')
      .notNull()
      .references(() => automationApprovalRequests.id, { onDelete: 'cascade' }),
    /** The position of the table in the request's `names`, from 0. */
    position: integer('position').notNull(),
    /** The app table, by its name; rewritten when the table is renamed. */
    tableName: text('table_name').notNull(),
    /** Whether the request freezes its tables while it waits. */
    lock: boolean('lock').notNull().default(false),
    /** Set with `lock` while the request may still wait; cleared once it no longer does. */
    freezing: boolean('freezing').notNull().default(false),
    /**
     * The organisation whose records it freezes; empty when it freezes the
     * whole table: a shared one, or an app serving no organisations.
     */
    freezeScope: text('freeze_scope').notNull().default(''),
  },
  (table) => [
    uniqueIndex('automation_approval_tables_requestId_position_idx').on(
      table.requestId,
      table.position
    ),
    // A table's requests, and the write path's one read of whether a waiting one freezes it.
    index('automation_approval_tables_tableName_idx').on(table.tableName, table.lock),
    // One waiting freeze per table and organisation: of two locking requests raised at once, the second fails.
    uniqueIndex('automation_approval_tables_freeze_idx')
      .on(table.tableName, table.freezeScope)
      .where(sql`freezing = true`),
  ]
)
