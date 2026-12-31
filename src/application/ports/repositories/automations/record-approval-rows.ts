/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of the approval requests raised on a record or on whole tables, as
 * `AutomationApprovalRepository` reads them (`props.record` and
 * `props.tables` of `approval/request`).
 */

/** A record a request is raised on: its table and its id, as text. */
export interface RecordReference {
  readonly table: string
  readonly recordId: string
}

/** One request raised on a record, as the record's approvals list reads it. */
export interface RecordApprovalListRow {
  readonly id: string
  /** The run that raised it, and when that run started: its message is judged by them. */
  readonly runId: string | null
  readonly runStartedAt: Date | null
  readonly automationName: string
  readonly status: string
  readonly recordLock: boolean
  readonly message: string | null
  readonly createdAt: Date
  readonly respondedAt: Date | null
  /** The display name of the account whose answer decided it; `null` while pending or erased. */
  readonly decidedBy: string | null
}

/** One request raised on whole tables, as a table's approvals list reads it. */
export interface TableApprovalListRow extends Omit<RecordApprovalListRow, 'recordLock'> {
  /** Whether the request freezes its tables now: it waits, declares `lock`, and its run waits on it. */
  readonly locked: boolean
  /** Every table the request names, in the order it named them. */
  readonly tables: readonly string[]
}
