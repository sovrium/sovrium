/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The write half of the MCP create, update and delete tools.
 *
 * An MCP write is the same write as a records-API POST, PATCH or DELETE reached
 * over another transport, so it runs the SAME use-case the records API runs
 * (`createRecordWithSideEffects`, `updateRecordWithSideEffects`,
 * `deleteRecordWithSideEffects`): the table's record-event automations and
 * webhooks, the AI-compute signal, the `published_at` convention and the
 * clean-up of a replaced attachment all follow, never the bare record write.
 * Each runs on the server's services through the mount-time domain context,
 * as every other MCP tool call does.
 */

import { Context, Data, Effect } from 'effect'
import { FilesStoredForWrite } from '@/application/ports/services/files-stored-for-write'
import { namedByPerson } from '@/application/use-cases/buckets/files-named-by'
import { forgettingImageVariants } from '@/application/use-cases/buckets/image-variants'
import { removingFilesOfRefusedWrite } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import { recordPassesReadPredicate } from '@/application/use-cases/tables/permissions/row-level-read-filter'
import { recordWriteRequester } from '@/application/use-cases/tables/record-create-orchestration'
import {
  createRecordWithSideEffects,
  deleteRecordWithSideEffects,
  updateRecordWithSideEffects,
} from '@/application/use-cases/tables/record-write-roads'
import {
  uniqueConflictAnswerProgram,
  type UniqueConflictReader,
} from '@/application/use-cases/tables/unique-conflict-answer-program'
import { runOnDomain } from '@/infrastructure/logging/request-effect'
import { sanitizeError } from '@/presentation/api/runtime/error-sanitizer'
import {
  RESTRICT_DELETE_CODE,
  RESTRICT_DELETE_MESSAGE,
} from '@/presentation/api/runtime/restrict-delete-refusal'
import {
  passesTablePermission,
  type CallerAuthority,
} from '@/presentation/api/runtime/table-tool-authority'
import { isUniqueConflictAnswer } from '@/presentation/api/runtime/unique-conflict-answer'
import { resolveUserContextOrUndefined } from './caller-row-context'
import {
  answeredToolFailure,
  RESOURCE_NOT_FOUND,
  sanitizedToolFailure,
  toolFailure,
  toolSuccess,
  type McpToolResult,
} from './tool-call-helpers'
import type { McpCaller } from './auth'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { LinkReader } from '@/application/use-cases/tables/linked-row-visibility'
import type { App, Table } from '@/domain/models/app'
import type { RequestContext, RequestServices } from '@/infrastructure/logging/request-effect'

/** The caller and the table one MCP write addresses. */
interface McpWriteScope {
  readonly app: App
  readonly session: UserSession
  readonly tableName: string
  readonly domainContext: RequestContext
}

/** A write that echoes the record: the caller and how they may write and read it. */
interface McpRecordWrite extends McpWriteScope {
  readonly fields: Readonly<Record<string, unknown>>
  readonly userRole: string
  readonly userGroups: readonly string[]
  readonly linkReader: LinkReader
  /** The written record as the caller's exposure rules let the tool answer it. */
  readonly formatSuccess: (record: Readonly<Record<string, unknown>>) => unknown
  /** Who writes, to which table: what a unique conflict may tell her (see below). */
  readonly conflictScope: McpConflictScope
}

/** The caller and table a write tool addresses, as the dispatcher resolved them. */
export interface McpConflictScope {
  readonly app: App
  readonly caller: McpCaller
  readonly authority: CallerAuthority
  readonly table: Table
  readonly domainContext: RequestContext
}

/** The caller as a unique conflict judges her: her table read, and her row-level read rule. */
async function conflictReaderOf(scope: McpConflictScope): Promise<UniqueConflictReader> {
  const { app, authority, table } = scope
  const ctx = await resolveUserContextOrUndefined(scope)
  const ruled = table.rowLevelPermissions?.read?.when !== undefined && ctx?.isUnrestricted !== true
  return {
    role: authority.role,
    groups: authority.groups,
    readsTable: passesTablePermission(app, table, 'read', authority),
    rowReadable: ruled ? (row) => recordPassesReadPredicate(table, row, ctx) : undefined,
  }
}

/**
 * The tool refusal for a failed write. A unique conflict over a value the
 * caller could not read on every record holding it answers as a write out of
 * her reach does — `Resource not found` — exactly as the records API answers it.
 */
async function refusalOf(
  write: { readonly session: UserSession; readonly domainContext: RequestContext },
  conflict: {
    readonly scope: McpConflictScope
    readonly fields: Readonly<Record<string, unknown>>
  },
  failure: unknown,
  excludeIds: readonly string[]
): Promise<never> {
  const requestId = crypto.randomUUID()
  const sanitized = sanitizeError(failure, requestId)
  const message = sanitized.message ?? sanitized.error
  if (!isUniqueConflictAnswer(sanitized)) return answeredToolFailure(sanitized, requestId)
  const { app, table } = conflict.scope
  const answer = await runOnDomain(
    write.domainContext,
    uniqueConflictAnswerProgram({
      ...{ session: write.session, app, table },
      write: { written: [conflict.fields], excludeIds },
      reader: await conflictReaderOf(conflict.scope),
    })
  )
  return toolFailure(-32_603, answer === 'conflict' ? message : RESOURCE_NOT_FOUND)
}

/** Run one record-echoing write on the domain services and answer it as a tool result. */
async function answerRecordWrite<A, E>(
  write: McpRecordWrite & { readonly recordId?: string },
  program: Effect.Effect<A, E, RequestServices>,
  format: (success: A) => unknown
): Promise<McpToolResult> {
  const outcome = await runOnDomain(write.domainContext, Effect.result(program))
  if (outcome._tag === 'Failure') {
    const conflict = { scope: write.conflictScope, fields: write.fields }
    return refusalOf(write, conflict, outcome.failure, write.recordId ? [write.recordId] : [])
  }
  // No row came back: the id names no row the write reached, which the records
  // API answers 404, so the tool answers as for any row out of reach.
  const formatted = format(outcome.success)
  if (formatted === undefined) return toolFailure(-32_603, RESOURCE_NOT_FOUND)
  return toolSuccess(formatted)
}

/** What a step of a write call threw, carried until it is thrown again as it was. */
class CallRefusedError extends Data.TaggedError('CallRefusedError')<{
  readonly refusal: unknown
}> {}

/**
 * Run a create or an update call whole — its rules, its row gate, its write —
 * on a context that notes the files it stores, and remove them unless its
 * record was written. Each step runs on the context it is handed; the refusal one of them
 * throws is thrown again as it was.
 */
export async function removingFilesOfRefusedCall<
  Call extends { readonly domainContext: RequestContext },
>(input: Call, run: (noting: Call) => Promise<McpToolResult>): Promise<McpToolResult> {
  const { domainContext } = input
  const outcome = await runOnDomain(
    domainContext,
    Effect.flatMap(FilesStoredForWrite, (files) =>
      Effect.result(
        Effect.tryPromise({
          try: () =>
            run({
              ...input,
              domainContext: Context.add(domainContext, FilesStoredForWrite, files),
            }),
          catch: (refusal) => new CallRefusedError({ refusal }),
        })
      )
    ).pipe(removingFilesOfRefusedWrite)
  )
  if (outcome._tag === 'Failure') throw outcome.failure.refusal
  return outcome.success
}

/** One MCP create, as the records API would run it, answered as a tool result. */
export async function runMcpRecordCreate(input: McpRecordWrite): Promise<McpToolResult> {
  const program = createRecordWithSideEffects({
    ...{ session: input.session, app: input.app, tableName: input.tableName },
    ...{ fields: input.fields, userRole: input.userRole, userGroups: input.userGroups },
    filesNamedBy: namedByPerson(input.session.userId, input.userRole),
    linkReader: input.linkReader,
  })
  return answerRecordWrite(input, program, (record) => input.formatSuccess({ ...record }))
}

/** One MCP update, as the records API would run it, answered as a tool result. */
export async function runMcpRecordUpdate(
  input: McpRecordWrite & { readonly recordId: string }
): Promise<McpToolResult> {
  const program = forgettingImageVariants(updateRecordWithSideEffects)({
    ...{ session: input.session, app: input.app, tableName: input.tableName },
    ...{ recordId: input.recordId, fields: input.fields, userRole: input.userRole },
    filesNamedBy: namedByPerson(input.session.userId, input.userRole),
    replacedFiles: { asks: 'person', userId: input.session.userId },
    requester: recordWriteRequester(input.session.userId, input.userRole),
    userGroups: input.userGroups,
    linkReader: input.linkReader,
  })
  return answerRecordWrite(input, program, (updated) =>
    updated === undefined ? undefined : input.formatSuccess({ ...updated })
  )
}

/** One MCP delete — to the trash, as the records API's DELETE — answered as a tool result. */
export async function runMcpRecordDelete(
  input: McpWriteScope &
    Pick<McpRecordWrite, 'userRole' | 'userGroups'> & { readonly recordId: string }
): Promise<McpToolResult> {
  const program = forgettingImageVariants(deleteRecordWithSideEffects)({
    ...{ session: input.session, app: input.app, tableName: input.tableName },
    recordId: input.recordId,
    requester: recordWriteRequester(input.session.userId, input.userRole),
    userGroups: input.userGroups,
    mode: 'soft',
  })
  const outcome = await runOnDomain(input.domainContext, Effect.result(program))
  if (outcome._tag === 'Failure') return sanitizedToolFailure(outcome.failure)
  // A child row in the way: an error in the records API's own words, never a
  // success an AI client could read as "deleted". The row stays.
  const { success, restrictViolation } = outcome.success
  if (restrictViolation) {
    return toolFailure(-32_603, RESTRICT_DELETE_MESSAGE, { code: RESTRICT_DELETE_CODE })
  }
  // Nothing deleted: no row holds the id, which the records API answers 404,
  // so the tool answers as for any row out of reach.
  if (!success) return toolFailure(-32_603, RESOURCE_NOT_FOUND)
  return toolSuccess(outcome.success)
}
