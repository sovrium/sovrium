/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'

/** Database error for the statements an organisation's export reads beside its records. */
export class OrganizationExportDatabaseError extends Data.TaggedError(
  'OrganizationExportDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** Some records of one table, by the names the engine files things under. */
export interface ExportedRecords {
  /** The table's name, and every key its comments may be stored under. */
  readonly tableName: string
  readonly tableKeys: readonly string[]
  readonly recordIds: readonly string[]
}

/** One comment standing on an exported record. */
export interface ExportedComment {
  readonly id: string
  readonly recordId: string
  readonly parentId: string | null
  readonly content: string
  readonly status: string
  /** The name of its author: an account's, or the one a guest gave. */
  readonly author: string | null
  readonly postedByApp: boolean
  readonly createdAt: Date
  readonly files: readonly { readonly storageKey: string; readonly name: string }[]
}

/** One entry of an exported record's history. */
export interface ExportedChange {
  readonly recordId: string
  readonly action: string
  /** The name given to the version it left, or null. */
  readonly label: string | null
  /** What it stored, before and after, as the history keeps it. */
  readonly changes: unknown
  readonly author: string | null
  readonly createdAt: Date
}

/**
 * What an export of one organisation tells beside its records. It is asked by
 * record, for records the caller has already read, so it reaches nothing of a
 * record she was not shown.
 */
export class OrganizationExportRepository extends Context.Service<
  OrganizationExportRepository,
  {
    /** The comments standing on these records, oldest first, whatever their status. */
    readonly commentsOf: (
      records: ExportedRecords
    ) => Effect.Effect<readonly ExportedComment[], OrganizationExportDatabaseError>
    /** The history of these records still kept, oldest first, but who they were shared with. */
    readonly historyOf: (
      records: ExportedRecords
    ) => Effect.Effect<readonly ExportedChange[], OrganizationExportDatabaseError>
  }
>()('OrganizationExportRepository') {}
