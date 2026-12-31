/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A create through `POST /api/tables/:tableId/records` that starts from a
 * record template: the template's values, overridden by the request's own
 * `fields`, then the template's child records, written as one.
 *
 * The template's values are the app author's, as a field `default` is: they
 * are written whatever the caller may write (`authorFields` of the validation
 * context). The request's own fields are hers and are judged by her write
 * rule as on any create. The answer is the created record as she may read it.
 * A child table she may not create in, or a child its table's row-level create
 * rule would refuse her, is answered as an unknown template is, before
 * anything is written. A taken unique value, the record's or a child's, is told
 * only to a creator who may read every record holding it.
 */

import { Effect } from 'effect'
import { namedByPerson } from '@/application/use-cases/buckets/files-named-by'
import {
  templateChildGroups,
  templateMomentOf,
} from '@/application/use-cases/tables/record-template-programs'
import {
  ChildRecordWriteError,
  writeRecordWithChildren,
} from '@/application/use-cases/tables/record-with-children-write'
import {
  batchCreateRecordsResponseSchema,
  createRecordResponseSchema,
} from '@/domain/models/api/tables/tables'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { resolveTemplateValues } from '@/domain/models/app/tables/templates/record-template-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { respondWith, toErrorResponse } from '@/presentation/api/runtime/run-effect'
import { getLinkReader } from './link-reader'
import { withWebhookReceipt } from './record-webhook-receipt'
import { checkCreateGate, checkCreatePredicate } from './record-write-gates'
import { guardForTable, type RowLevelGuardContext } from './row-level-guard'
import { checkGetReadGate } from './row-level-read-helpers'
import { maskUnreadableUniqueConflictOn } from './unique-conflict-mask'
import {
  formatValidationError,
  provideValidationContext,
  validateRecordCreation,
} from './validation'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { ChildRecordGroup } from '@/application/use-cases/tables/record-with-children-write'
import type { App, Table } from '@/domain/models/app'
import type { RecordTemplate } from '@/domain/models/app/tables/templates/record-template'
import type { Context } from 'hono'

/** The create a handler resolved to a template, its caller already admitted to the table. */
export interface TemplatedCreate {
  readonly c: Context
  readonly app: App
  readonly tableName: string
  readonly table: Table | undefined
  readonly session: Readonly<UserSession>
  /** Who the rows are written as: the system, for a signed-out visitor. */
  readonly writer: Readonly<UserSession>
  readonly userRole: string
  readonly userGroups: readonly string[]
  readonly guard: RowLevelGuardContext | undefined
  /** The request's own fields, as the caller sent them. */
  readonly fields: Readonly<Record<string, unknown>>
  readonly template: RecordTemplate
}

/** The writer every payload is validated as, the author's fields named. */
const validationWriter = (request: TemplatedCreate, authorFields: readonly string[]) => ({
  role: request.userRole,
  groups: request.userGroups,
  signedOut: isGuestSession(request.session.userId),
  id: request.session.userId,
  authorFields,
})

/** Validate one payload as a create of `tableName`: the fields to write, or the refusal. */
const validated = (
  request: TemplatedCreate,
  tableName: string,
  fields: Readonly<Record<string, unknown>>,
  authorFields: readonly string[]
) =>
  Effect.result(
    validateRecordCreation({ ...fields }).pipe(
      provideValidationContext(request.app, tableName, validationWriter(request, authorFields))
    )
  ).pipe(
    Effect.map((result) =>
      result._tag === 'Failure'
        ? { response: formatValidationError(result.failure, request.c) }
        : { fields: result.success }
    )
  )

/** The caller's row guard on each child table of the template, or `undefined` when she may not create in one. */
const childTableGuards = (request: TemplatedCreate) =>
  Effect.forEach(request.template.children ?? [], (group) =>
    Effect.gen(function* () {
      const { c, app, session, userRole, userGroups } = request
      const table = app.tables?.find((candidate) => candidate.name === group.table)
      if (table === undefined) return undefined
      const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
      const admitted = checkCreateGate({ c, app, table, userRole, userGroups, guard }) === undefined
      return admitted ? { table, guard } : undefined
    })
  ).pipe(
    Effect.map((guards) =>
      guards.every((entry) => entry !== undefined)
        ? new Map(guards.map((entry) => [entry.table.name, entry] as const))
        : undefined
    )
  )

/** Whether the row-level create rule of each child's table admits every child, as her own create would. */
const childRowsAdmitted = (
  request: TemplatedCreate,
  guards: ReadonlyMap<
    string,
    { readonly table: Table; readonly guard: RowLevelGuardContext | undefined }
  >,
  children: readonly ChildRecordGroup[]
): boolean =>
  children.every((group) => {
    const entry = guards.get(group.table)
    return (
      entry !== undefined &&
      group.payloads.every(
        (fields) => checkCreatePredicate(request.c, entry.table, entry.guard, fields) === undefined
      )
    )
  })

/**
 * The write's failure as answered: a child's refusal as that child's create
 * would be, its taken unique value told only to a creator who may read every
 * record holding it; the record's own taken value likewise, on its own table.
 */
const answeredFailure = (
  request: TemplatedCreate,
  record: Readonly<Record<string, unknown>>,
  failure: unknown
) => {
  const { c, app } = request
  const child = failure instanceof ChildRecordWriteError ? failure : undefined
  return maskUnreadableUniqueConflictOn(
    c,
    {
      app,
      tableName: child?.table ?? request.tableName,
      write: { written: [child?.fields ?? record] },
    },
    toErrorResponse(c, child === undefined ? failure : child.cause)
  )
}

/**
 * The child groups, each payload validated as a create of its table. The link
 * field is given a stand-in while it is judged; the write points it at the
 * new record.
 */
const validatedChildren = (request: TemplatedCreate, groups: readonly ChildRecordGroup[]) =>
  Effect.gen(function* () {
    const checked = yield* Effect.forEach(groups, (group) =>
      Effect.forEach(group.payloads, (payload) => {
        const fields = { ...payload, [group.field]: 0 }
        return validated(request, group.table, fields, Object.keys(fields))
      })
    )
    const refused = checked.flat().find((entry) => entry.response !== undefined)
    if (refused?.response !== undefined) return { response: refused.response }
    return {
      children: groups.map((group, index) => ({
        ...group,
        payloads: (checked[index] ?? []).flatMap((entry) =>
          entry.fields === undefined
            ? []
            : [Object.fromEntries(Object.entries(entry.fields).filter(([k]) => k !== group.field))]
        ),
      })),
    }
  })

/** Gate, validate, write and answer a create made from a template. */
export const templatedCreateResponse = (request: TemplatedCreate) =>
  Effect.gen(function* () {
    const { c, app, tableName, table, guard } = request
    const guards = yield* childTableGuards(request)
    if (guards === undefined) return notFound(c)

    const person = isGuestSession(request.session.userId) ? undefined : request.session.userId
    const moment = yield* templateMomentOf(person)
    const values = resolveTemplateValues(request.template.values, moment)
    const authorFields = Object.keys(values).filter((name) => !Object.hasOwn(request.fields, name))
    const record = yield* validated(
      request,
      tableName,
      { ...values, ...request.fields },
      authorFields
    )
    if (record.response !== undefined) return record.response
    const predicateError = checkCreatePredicate(c, table, guard, record.fields)
    if (predicateError) return predicateError
    const children = yield* validatedChildren(
      request,
      templateChildGroups(request.template, moment)
    )
    if (children.response !== undefined) return children.response
    // A child her row rule would refuse is answered as an unknown template is.
    if (!childRowsAdmitted(request, guards, children.children)) return notFound(c)

    const written = yield* Effect.result(
      writeRecordWithChildren(
        {
          ...{ app, session: request.session, writer: request.writer },
          ...{ userRole: request.userRole, userGroups: request.userGroups },
          filesNamedBy: namedByPerson(request.session.userId, request.userRole),
          ...{ linkReader: getLinkReader(c), origin: resolveRequestBaseUrl(c) },
        },
        { tableName, record: record.fields, children: children.children }
      ).pipe(withWebhookReceipt(c))
    )
    if (written._tag === 'Failure') {
      return yield* answeredFailure(request, record.fields, written.failure)
    }
    const created = Effect.succeed(written.success.record)
    const { userRole, userGroups } = request
    // A caller who may not read the table files the record and is handed back none of it.
    return yield* checkGetReadGate({ c, app, table, userRole, userGroups, guard }) === undefined
      ? respondWith(c, created, createRecordResponseSchema, 201)
      : respondWith(c, Effect.as(created, { created: 1 }), batchCreateRecordsResponseSchema, 201)
  })
