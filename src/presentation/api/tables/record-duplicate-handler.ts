/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/tables/:tableId/records/:recordId/duplicate`: a copy of a record,
 * optionally with the child rows of named links, written as one.
 *
 * Every refusal that could tell a hidden record from a missing one answers as
 * a missing record does: a signed-out caller, a table she may not read or
 * create in, a source missing, deleted or refused by her row rule, and a child
 * table she may not read or create in. Each payload is then validated as a
 * create of its own table, and the copy and its children are written in one
 * transaction (`record-duplicate-programs.ts`).
 */

import { Effect } from 'effect'
import { removingFilesOfRefusedWrite } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import {
  readDuplicateChildren,
  readDuplicateSource,
  writeDuplicate,
  type DuplicateCaller,
  type DuplicateChildSource,
} from '@/application/use-cases/tables/record-duplicate-programs'
import { validateRecordCreation } from '@/application/use-cases/tables/record-rules'
import { ChildRecordWriteError } from '@/application/use-cases/tables/record-with-children-write'
import {
  duplicateRecordRequestSchema,
  duplicateRecordResponseSchema,
  type DuplicateRecordRequest,
} from '@/domain/models/api/tables/duplicate'
import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  childLinkRefusal,
  DUPLICATE_CHILD_ROWS_REFUSAL,
} from '@/domain/models/app/tables/record-duplicate-service'
import { validateRequest } from '@/presentation/api/runtime'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { decodeJsonBody } from '@/presentation/api/runtime/request-body'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
  toErrorResponse,
} from '@/presentation/api/runtime/run-effect'
import { limitAnonymousCreate } from './anonymous-create-rate-limit'
import { getLinkReader } from './link-reader'
import { withWebhookReceipt } from './record-webhook-receipt'
import { checkCreateGate, checkCreatePredicate } from './record-write-gates'
import { guardForTable, type RowLevelGuardContext } from './row-level-guard'
import {
  buildListFilter,
  checkGetReadGate,
  NOT_FOUND_RESPONSE,
  readRuleAdmits,
} from './row-level-read-helpers'
import {
  maskUnreadableUniqueConflict,
  maskUnreadableUniqueConflictOn,
} from './unique-conflict-mask'
import { formatValidationError, provideValidationContext } from './validation'
import type { AttachmentReferenceRequirements } from '@/application/use-cases/buckets/validate-attachment-references'
import type { App, Table } from '@/domain/models/app'
import type { Context } from 'hono'

type TableAccess = ReturnType<typeof getTableContext>

/** A table the caller may read and create in, with her row guard on it. */
interface AdmittedTable {
  readonly table: Table
  readonly guard: RowLevelGuardContext | undefined
}

/**
 * `table` with the caller's row guard when she may read AND create in it;
 * `undefined` when either is refused, or the table does not exist.
 */
const admittedTable = (c: Context, app: App, access: TableAccess, tableName: string) =>
  Effect.gen(function* () {
    const { session, userRole, userGroups } = access
    const table = app.tables?.find((candidate) => candidate.name === tableName)
    if (table === undefined) return undefined
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
    const gate = { c, app, table, userRole, userGroups, guard }
    const refused = checkGetReadGate(gate) !== undefined || checkCreateGate(gate) !== undefined
    return refused ? undefined : ({ table, guard } satisfies AdmittedTable)
  })

/** The optional body: an empty one reads as `{}`, a malformed one answers 400. */
const readBody = async (
  c: Context
): Promise<
  | { readonly ok: true; readonly body: DuplicateRecordRequest }
  | { readonly ok: false; readonly response: Response }
> => {
  const { raw } = await decodeJsonBody(c, duplicateRecordRequestSchema)
  if (raw === undefined) return { ok: true, body: {} }
  const result = await validateRequest(c, duplicateRecordRequestSchema)
  return result.success ? { ok: true, body: result.data } : { ok: false, response: result.response }
}

/** A child link the caller may copy, with the filter naming her rows of it. */
interface ResolvedChild {
  readonly admitted: AdmittedTable
  readonly source: DuplicateChildSource
}

/** A row filter that admits nothing: a row rule that shows her none of the rows. */
const NO_ROW = { and: [{ field: 'id', operator: 'in', value: [] }] }

/**
 * Each child link resolved to the rows the caller may read, or the response
 * refusing the request: a child table she may not read or create in answers
 * as a missing record, before an entry that is not a link is named.
 */
const resolveChildLinks = (
  c: Context,
  app: App,
  input: {
    readonly access: TableAccess
    readonly recordId: string
    readonly body: DuplicateRecordRequest
  }
) =>
  Effect.gen(function* () {
    const { access, recordId } = input
    const children = input.body.children ?? []
    const admitted = yield* Effect.forEach(children, (link) =>
      admittedTable(c, app, access, link.table)
    )
    if (admitted.some((entry) => entry === undefined)) return { response: NOT_FOUND_RESPONSE(c) }
    const refusal = childLinkRefusal(app, access.tableName, children)
    if (refusal !== undefined) {
      return {
        response: c.json({ success: false, message: refusal, code: 'VALIDATION_ERROR' }, 400),
      }
    }
    const resolved = children.flatMap((link, index): readonly ResolvedChild[] => {
      const entry = admitted[index]
      if (entry === undefined) return []
      const ofSource = { and: [{ field: link.field, operator: 'equals', value: recordId }] }
      const filter = buildListFilter(entry.table, entry.guard, undefined, ofSource)
      const narrowed = filter === 'empty' || filter === 'reject' ? NO_ROW : filter
      return [
        { admitted: entry, source: { table: link.table, field: link.field, filter: narrowed } },
      ]
    })
    return { resolved }
  })

/** A payload validated as a create: the fields to write, or the refusal of it. */
type Validated = { readonly fields: Record<string, unknown> } | { readonly response: Response }

/** The writer every payload is validated as: a visitor's duplicate is judged signed out. */
export const duplicateWriterOf = (
  access: Pick<TableAccess, 'userRole' | 'userGroups'> & {
    readonly session: Pick<TableAccess['session'], 'userId'>
  }
) => ({
  role: access.userRole,
  groups: access.userGroups,
  signedOut: isGuestSession(access.session.userId),
  id: access.session.userId,
})

/**
 * Validate one payload as a create of `admitted.table`: the fields to write,
 * or the response a create of it would be refused with.
 */
const validatedPayload = (
  c: Context,
  app: App,
  input: {
    readonly access: TableAccess
    readonly admitted: AdmittedTable
    readonly fields: Readonly<Record<string, unknown>>
  }
) =>
  Effect.gen(function* (): Effect.fn.Return<Validated, never, AttachmentReferenceRequirements> {
    const { access, admitted } = input
    const validated = yield* Effect.result(
      validateRecordCreation({ ...input.fields }).pipe(
        provideValidationContext(app, admitted.table.name, duplicateWriterOf(access))
      )
    )
    if (validated._tag === 'Failure') {
      return { response: formatValidationError(validated.failure, c) }
    }
    const refused = checkCreatePredicate(c, admitted.table, admitted.guard, validated.success)
    return refused === undefined ? { fields: validated.success } : { response: refused }
  })

/** The child payloads, each validated as a create of its table pointing at the source. */
const validatedChildren = (
  c: Context,
  app: App,
  input: {
    readonly access: TableAccess
    readonly recordId: string
    readonly resolved: readonly ResolvedChild[]
    readonly read: readonly {
      readonly table: string
      readonly field: string
      readonly payloads: readonly Readonly<Record<string, unknown>>[]
    }[]
  }
) =>
  Effect.gen(function* () {
    const { access, recordId, resolved } = input
    const checked = yield* Effect.forEach(input.read, (child, index) =>
      Effect.forEach(child.payloads, (payload) => {
        const admitted = resolved[index]?.admitted
        // The link names the source while it is judged; the write points it at the copy.
        const fields = { ...payload, [child.field]: recordId }
        return admitted === undefined
          ? Effect.succeed<Validated>({ response: NOT_FOUND_RESPONSE(c) })
          : validatedPayload(c, app, { access, admitted, fields })
      })
    )
    const refusal = checked.flat().find((entry) => 'response' in entry)
    if (refusal !== undefined && 'response' in refusal) return { response: refusal.response }
    const children = input.read.map((child, index) => ({
      table: child.table,
      field: child.field,
      payloads: (checked[index] ?? []).flatMap((entry) =>
        'fields' in entry ? [entry.fields] : []
      ),
    }))
    return { children }
  })

/** The write and its answer: a refusal of the copy is masked as a create's is. */
const writeAndAnswer = (
  c: Context,
  app: App,
  input: Parameters<typeof writeDuplicate>[0] & { readonly recordId: string }
) =>
  Effect.gen(function* () {
    const written = yield* Effect.result(writeDuplicate(input).pipe(withWebhookReceipt(c)))
    if (written._tag === 'Failure') {
      const { failure } = written
      // A child's taken unique value is told only to a caller who may read every
      // record holding it, on the child's own table.
      if (failure instanceof ChildRecordWriteError) {
        return yield* maskUnreadableUniqueConflictOn(
          c,
          { app, tableName: failure.table, write: { written: [failure.fields] } },
          toErrorResponse(c, failure.cause)
        )
      }
      return yield* maskUnreadableUniqueConflict(
        c,
        app,
        { written: [input.copy] },
        toErrorResponse(c, failure)
      )
    }
    const { copy, children } = written.success
    return yield* respondWith(
      c,
      Effect.succeed({ ...copy, duplicatedFrom: input.recordId, children }),
      duplicateRecordResponseSchema,
      201
    )
  })

/** Gate, read, validate, write and answer a duplicate, as one program. */
const duplicateResponse = (c: Context, app: App, body: DuplicateRecordRequest) =>
  Effect.gen(function* () {
    const access = getTableContext(c)
    const recordId = c.req.param('recordId')!
    const admitted = yield* admittedTable(c, app, access, access.tableName)
    if (admitted === undefined) return NOT_FOUND_RESPONSE(c)
    const links = yield* resolveChildLinks(c, app, { access, recordId, body })
    if (links.response !== undefined) return links.response

    const caller: DuplicateCaller = {
      ...{ app, session: access.session, userRole: access.userRole },
      ...{ userGroups: access.userGroups, linkReader: getLinkReader(c) },
    }
    const source = yield* readDuplicateSource(caller, {
      ...{ tableName: access.tableName, recordId },
      admits: readRuleAdmits(admitted.guard, admitted.table),
    })
    if (source === undefined) return NOT_FOUND_RESPONSE(c)
    const read = yield* readDuplicateChildren(
      caller,
      links.resolved.map((link) => link.source)
    )
    if (read.tooMany) {
      return c.json(
        { success: false, message: DUPLICATE_CHILD_ROWS_REFUSAL, code: 'VALIDATION_ERROR' },
        422
      )
    }

    const copy = yield* validatedPayload(c, app, {
      ...{ access, admitted },
      fields: { ...source, ...body.fields },
    })
    if ('response' in copy) return copy.response
    const children = yield* validatedChildren(c, app, {
      ...{ access, recordId, resolved: links.resolved, read: read.children },
    })
    if (children.response !== undefined) return children.response
    return yield* writeAndAnswer(c, app, {
      ...{ caller, tableName: access.tableName, origin: resolveRequestBaseUrl(c) },
      ...{ copy: copy.fields, children: children.children, recordId },
    })
  })

export async function handleDuplicateRecord(c: Context, app: App) {
  const { session, tableName } = getTableContext(c)
  // Signed in first: a signed-out visitor is answered as for a missing record,
  // before any read. The visitor of an app with no sign-in at all holds what
  // its tables open with `all`, which the gates below judge.
  if (isGuestSession(session.userId) && !servesNoAuthVisitor(app)) return NOT_FOUND_RESPONSE(c)
  // A visitor's duplicate counts with her creates on the table, before the body is read.
  const limited = limitAnonymousCreate(c, session.userId, tableName)
  if (limited) return limited
  const parsed = await readBody(c)
  if (!parsed.ok) return parsed.response
  // An inline attachment stored for a copy, or a child row, that was not written is removed.
  const copied = removingFilesOfRefusedWrite(duplicateResponse(c, app, parsed.body))
  return runHandlerEffect(c, answerFailures(c, copied))
}
