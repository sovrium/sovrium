/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { users } from './auth-tables'
import { automationRuns } from './automation'
import { systemTable } from './table-helpers'

/**
 * Automation Approval Requests Table
 *
 * Pending human approval requests with timeout and escalation. Used both by
 * automation steps (where `runId` references an automation run) and by AI
 * agent action approvals (where `runId` is null and `agentName` identifies
 * the requesting agent). The `stepIndex` column is 0 for agent approvals.
 */
export const automationApprovalRequests = systemTable(
  'automation_approval_requests',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    runId: text('run_id').references(() => automationRuns.id, { onDelete: 'cascade' }),
    stepIndex: integer('step_index').notNull(),
    requestedById: text('requested_by_id').references(() => users.id, { onDelete: 'set null' }),
    approvedById: text('approved_by_id').references(() => users.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pending'),
    message: text('message'),
    /**
     * Who may resolve an automation-step request, as rendered when it was
     * created: the string `all-admins` or an array of emails and role names.
     * Null for agent approvals and for requests recorded before the column
     * existed, both of which read as `all-admins`.
     */
    approvers: text('approvers', { mode: 'json' }),
    /** Agent name when this approval is for an AI agent action (null for automation steps) */
    agentName: text('agent_name'),
    /** JSON-encoded agent action descriptor (action, table, recordId, fields) */
    actionPayload: text('action_payload', { mode: 'json' }),
    /** True once the underlying action has been executed */
    actionExecuted: integer('action_executed', { mode: 'boolean' }).notNull().default(false),
    /** Identity the action executed as (the agent name) */
    executedAs: text('executed_as'),
    /** Approval timeout in seconds */
    timeoutSeconds: integer('timeout_seconds'),
    /** True once the request has been escalated */
    escalated: integer('escalated', { mode: 'boolean' }).notNull().default(false),
    /** Role the request was escalated to */
    escalatedTo: text('escalated_to'),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    respondedAt: integer('responded_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    /** How many reminders the request sent its approvers (`reminders.max` bounds it). */
    remindersSent: integer('reminders_sent').notNull().default(0),
    /** When the last reminder went; null until the first one. */
    lastRemindedAt: integer('last_reminded_at', { mode: 'timestamp_ms' }),
    /** When the next reminder falls due; null without reminders, once they are spent, or cleared. */
    nextReminderAt: integer('next_reminder_at', { mode: 'timestamp_ms' }),
    /** How many approvals decide a request under `require`; null reads as `any` (the first answer). */
    requiredApprovals: integer('required_approvals'),
    /** How many accounts the request reached when it was raised, under `require`; null otherwise. */
    electorateSize: integer('electorate_size'),
    /** The table of the record the request is raised on; null for a request on no record. */
    recordTable: text('record_table'),
    /** The id of the record the request is raised on, as text; null for a request on no record. */
    recordId: text('record_id'),
    /** Whether the record refuses every change while the request waits; false on older rows. */
    recordLock: integer('record_lock', { mode: 'boolean' }).notNull().default(false),
    /**
     * The automation run an agent's held call came from; null for a chat turn,
     * a schedule and the execute endpoint. Apart from `run_id`, which marks an
     * automation step's own request: erasing the run erases the request.
     */
    agentRunId: text('agent_run_id').references(() => automationRuns.id, { onDelete: 'cascade' }),
    /** Where an agent's held call came from: `{ kind, automation? }`; the message id is in `message`. */
    origin: text('origin', { mode: 'json' }),
    /** What happened when the approved call ran: `{ outcome, code?, message? }`; null until it ran. */
    execution: text('execution', { mode: 'json' }),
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
      .where(sql`status = 'pending' AND record_lock = 1`),
    // One organisation's rows; empty in an app serving no customer organisations.
    index('automation_approval_requests_organization_status_idx')
      .on(table.organizationId, table.status)
      .where(sql`organization_id IS NOT NULL`),
  ]
)

/**
 * Automation Approval Votes Table: one row per account a request requiring a
 * quorum reached when it was raised, its `decision` null until that account
 * answers. Mirrors the PostgreSQL table.
 */
export const automationApprovalVotes = systemTable(
  'automation_approval_votes',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    requestId: text('request_id')
      .notNull()
      .references(() => automationApprovalRequests.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    decision: text('decision'),
    decidedAt: integer('decided_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    uniqueIndex('automation_approval_votes_requestId_userId_idx').on(table.requestId, table.userId),
  ]
)

/**
 * Automation Approval Tables Table: one row per table a request raised on
 * whole tables names, with the partial unique index holding one waiting
 * freeze per table. Mirrors the PostgreSQL table.
 */
export const automationApprovalTables = systemTable(
  'automation_approval_tables',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    requestId: text('request_id')
      .notNull()
      .references(() => automationApprovalRequests.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    tableName: text('table_name').notNull(),
    lock: integer('lock', { mode: 'boolean' }).notNull().default(false),
    freezing: integer('freezing', { mode: 'boolean' }).notNull().default(false),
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
    index('automation_approval_tables_tableName_idx').on(table.tableName, table.lock),
    uniqueIndex('automation_approval_tables_freeze_idx')
      .on(table.tableName, table.freezeScope)
      .where(sql`freezing = 1`),
  ]
)
