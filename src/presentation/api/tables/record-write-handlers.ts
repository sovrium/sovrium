/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import { namedByPerson } from '@/application/use-cases/buckets/files-named-by'
import { removingFilesOfRefusedWrite } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import { createRecordWithSideEffects } from '@/application/use-cases/tables/record-write-roads'
import { formValuesLeaveOutTooMany } from '@/domain/kernel/format/form-left-out-numbers'
import { resolveRedirectAgainst } from '@/domain/kernel/url/redirect-resolution'
import {
  createRecordRequestSchema,
  updateRecordRequestSchema,
} from '@/domain/models/api/tables/records'
import {
  batchCreateRecordsResponseSchema,
  createRecordResponseSchema,
} from '@/domain/models/api/tables/tables'
import { isGuestSession, SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { buildCreateAuthorshipOverrides } from '@/domain/models/app/tables/authorship-fields'
import { templateChoiceOf } from '@/domain/models/app/tables/templates/record-template-service'
import { inWriteLanguage } from '@/domain/models/app/tables/translatable-write-service'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import { validateRequest } from '@/presentation/api/runtime'
import { notFound, payloadTooLarge } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { flashDeclaredToast } from '@/presentation/api/runtime/form-flash'
import { pageWriteLanguage } from '@/presentation/api/runtime/page-write-language'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { respondWith, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { validatedBody } from '@/presentation/api/runtime/validate-request'
import {
  validateRecordCreation,
  provideValidationContext,
  formatValidationError,
} from '@/presentation/api/tables/validation'
import { limitAnonymousCreate } from './anonymous-create-rate-limit'
import { refuseEngineKeptColumns } from './engine-column-guard'
import { collapseRepeatedKeys, normalizeFormUpdateFields } from './form-update-fields'
import { getLinkReader } from './link-reader'
import { templatedCreateResponse } from './record-template-create'
import {
  checkedUpdateValues,
  validateUpdateComputedFields,
  validateUpdateForbiddenFields,
} from './record-update-guards'
import { updateResponse } from './record-update-handler'
import { filterAllowedFieldsWithRole, noAllowedFieldsResponse } from './record-update-permissions'
import { withWebhookReceipt } from './record-webhook-receipt'
import {
  checkCreateGate,
  checkCreatePredicate,
  formUpdateAuth,
  updateGates,
} from './record-write-gates'
import { guardForTable } from './row-level-guard'
import { checkGetReadGate } from './row-level-read-helpers'
import { maskUnreadableUniqueConflict } from './unique-conflict-mask'
import type { App, Table } from '@/domain/models/app'
import type { Context } from 'hono'

type TableSession = ReturnType<typeof getTableContext>['session']

/**
 * Who a create is written as, and the fields it may name about its author.
 *
 * A visitor who is not signed in has no account to name, so a record they
 * create on a `create: all` table is authored by the system — the same actor a
 * public form submission or an automation writes as — and a value they send for
 * an authorship field the table declares is dropped rather than kept. A
 * signed-in caller, and an app with no sign-in at all, are written as themselves.
 */
function authorOfCreate(
  app: App,
  tableName: string,
  session: TableSession,
  fields: Readonly<Record<string, unknown>>
): { readonly writer: TableSession; readonly fields: Record<string, unknown> } {
  if (app.auth === undefined || !isGuestSession(session.userId)) {
    return { writer: session, fields: { ...fields } }
  }
  // Only the authorship fields the table declares, which the engine stamps; an
  // authorship column it does not declare is refused as from any other caller.
  const authorship = new Set(
    Object.keys(buildCreateAuthorshipOverrides(app.tables, tableName, SYSTEM_USER_ID))
  )
  return {
    writer: buildSystemSession(),
    fields: Object.fromEntries(Object.entries(fields).filter(([name]) => !authorship.has(name))),
  }
}

/** The create a handler has decoded, before it is gated, validated and written. */
interface CreateRequest {
  readonly c: Context
  readonly app: App
  readonly tableName: string
  readonly table: Table | undefined
  readonly session: TableSession
  readonly userRole: string
  readonly userGroups: readonly string[]
  readonly authored: ReturnType<typeof authorOfCreate>
  /** The `template` the body named: `null` for none, absent for the table's default. */
  readonly template: string | null | undefined
}

/** Gate, validate, write and answer a create, as one program. */
const createResponse = (request: CreateRequest) =>
  Effect.gen(function* () {
    const { c, app, tableName, table, session, userRole, userGroups, authored } = request
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
    const gateError = checkCreateGate({ c, app, table, userRole, userGroups, guard })
    if (gateError) return gateError
    // A template the table does not declare is answered as a missing record is.
    const choice = templateChoiceOf(table, request.template)
    if (choice.kind === 'unknown') return notFound(c)
    if (choice.kind === 'template') {
      return yield* templatedCreateResponse({
        ...{ c, app, tableName, table, session, userRole, userGroups, guard },
        ...{ writer: authored.writer, fields: authored.fields, template: choice.template },
      })
    }

    const writer = { role: userRole, groups: userGroups, signedOut: isGuestSession(session.userId) }
    const validated = yield* Effect.result(
      validateRecordCreation(authored.fields).pipe(
        provideValidationContext(app, tableName, { ...writer, id: session.userId })
      )
    )
    if (validated._tag === 'Failure') return formatValidationError(validated.failure, c)
    const predicateError = checkCreatePredicate(c, table, guard, validated.success)
    if (predicateError) return predicateError

    const create = createRecordWithSideEffects({
      ...{ session, writer: authored.writer, tableName, app, userRole, userGroups },
      fields: validated.success,
      filesNamedBy: namedByPerson(session.userId, userRole),
      linkReader: getLinkReader(c),
      origin: resolveRequestBaseUrl(c),
    }).pipe(withWebhookReceipt(c))
    // A caller who may not read the table files the record and is handed back
    // none of it — no value, and no id to address a record she cannot read.
    const response = yield* checkGetReadGate({ c, app, table, userRole, userGroups, guard }) ===
    undefined
      ? respondWith(c, create, createRecordResponseSchema, 201)
      : respondWith(c, Effect.as(create, { created: 1 }), batchCreateRecordsResponseSchema, 201)
    return yield* maskUnreadableUniqueConflict(c, app, { written: [authored.fields] }, response)
  })

export async function handleCreateRecord(c: Context, app: App) {
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const limited = limitAnonymousCreate(c, session.userId, tableName)
  if (limited) return limited

  const result = await validateRequest(c, createRecordRequestSchema)
  if (!result.success) return result.response
  const table = app.tables?.find((t) => t.name === tableName)
  const authored = authorOfCreate(app, tableName, session, result.data.fields)
  // A template's create masks its own unique conflicts, a child's on the child's table.
  return runHandlerEffect(
    c,
    // An inline attachment stored for a create that wrote no record is removed.
    removingFilesOfRefusedWrite(
      createResponse({
        ...{ c, app, tableName, table, session, userRole, userGroups, authored },
        template: result.data.template,
      })
    )
  )
}

/** A native form's update, gated and validated, then written through the JSON verb's path. */
const formUpdateResponse = (request: {
  readonly c: Context
  readonly app: App
  readonly fields: Record<string, unknown>
  readonly redirectPath: string | undefined
}) =>
  Effect.gen(function* () {
    const { c, app, fields, redirectPath } = request
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const table = app.tables?.find((t) => t.name === tableName)
    const recordId = c.req.param('recordId')!
    // The row-level gate reads the change the save will actually make: a field the
    // role may not write is dropped below, so it never counts toward the check.
    const writer = { role: userRole, groups: userGroups, signedOut: isGuestSession(session.userId) }
    const { allowedData, forbiddenFields } = filterAllowedFieldsWithRole(
      app,
      tableName,
      writer,
      fields
    )
    const gateInput = { c, app, tableName, userRole, userGroups, session, recordId }
    const authError =
      (yield* formUpdateAuth({ ...gateInput, change: allowedData })) ??
      // A computed field she may write — a posted value or a `_clear:` mark — is
      // refused, never dropped; one she may not is dropped like any such field.
      validateUpdateComputedFields(table, allowedData, c)
    if (authError) return authError

    if (Object.keys(allowedData).length === 0) {
      return yield* noAllowedFieldsResponse({ recordId, forbiddenFields, app, c })
    }

    // The form verb writes the same columns the JSON verb does, so it answers to
    // the same per-value rules — formats, `multi-select` options, a relationship's
    // `maxLinked`, attachment confinement — or it is the one door left open.
    const checked = yield* checkedUpdateValues({
      ...{ c, app, tableName, userRole },
      fields: allowedData,
      recordIds: [recordId],
    })
    if (checked._tag === 'Failure') return formatValidationError(checked.failure, c)

    // The form posts the whole list each link picker holds: a link it left out is removed.
    // A `rich-text` value is cleaned by the update itself (`record-write-values.ts`).
    const response = yield* updateResponse({
      ...{ session, tableName, recordId, app, userRole, c },
      allowedData: checked.success,
      linkLists: 'replace',
      // A person's edit form: writing a reviewed field's waiting proposal accepts it.
      acceptsProposals: true,
    })
    return redirectAfterFormUpdate({ c, app, tableName }, response, redirectPath)
  })

/**
 * Send the browser on after a natively posted update saved — back where it came
 * from carrying the toast its form declared, once (`form-flash.ts`). The form
 * writes through the SAME update the JSON verb runs, so its webhooks and
 * record-trigger automations fire, realtime subscribers hear of it,
 * `published_at` is stamped on first publication, and a replaced attachment's
 * file is deleted — whether or not the island had hydrated.
 */
function redirectAfterFormUpdate(
  at: Parameters<typeof flashDeclaredToast>[0],
  response: Response,
  redirectPath: string | undefined
): Response {
  if (response.status !== 200) return response
  const { c } = at
  const referer = c.req.header('referer')
  // An address from the request body — relative ones resolved against the page
  // that posted it — is honoured only once proven same-origin: no open redirect.
  const target = resolveRedirectAgainst(redirectPath, referer)
  if (target !== undefined) return c.redirect(target, 302)
  if (referer) flashDeclaredToast(at, new URL(referer, c.req.url).pathname)
  return referer ? c.redirect(referer, 302) : response
}

export async function handleFormUpdateRecord(c: Context, app: App) {
  const { tableName } = getTableContext(c)
  const table = app.tables?.find((t) => t.name === tableName)
  // Every value a list field was posted with, one per repeated key; any other key, its last.
  const sent = await c.req.parseBody({ all: true })
  if (formValuesLeaveOutTooMany(sent)) return payloadTooLarge(c)
  const body = collapseRepeatedKeys(table, sent)
  // Field values from the form body, less `_redirect`, as the write should see them
  const { _redirect: redirect, ...posted } = body
  // A plain string fills the language of the page the form was served on.
  // A date and time posted without a script is a reading on the operator's clock.
  const operatorZone = parseSovriumTimezone(ProcessEnv.defaultValue()).zoneId
  const normalized = normalizeFormUpdateFields(table, posted, operatorZone)
  const fields = inWriteLanguage(app, tableName, normalized, pageWriteLanguage(c, app))

  const readonlyValidation = refuseEngineKeptColumns(c, app, [fields], 'update')
  if (readonlyValidation) return readonlyValidation

  const redirectPath = typeof redirect === 'string' ? redirect : undefined
  const write = { written: [fields], excludeIds: [c.req.param('recordId')!] }
  return runHandlerEffect(
    c,
    // An inline attachment stored for an update that wrote nothing is removed.
    removingFilesOfRefusedWrite(
      Effect.flatMap(formUpdateResponse({ c, app, fields, redirectPath }), (response) =>
        maskUnreadableUniqueConflict(c, app, write, response)
      )
    )
  )
}

/** A JSON update, gated and validated, then written. */
const jsonUpdateResponse = (request: {
  readonly c: Context
  readonly app: App
  readonly requested: Record<string, unknown>
  readonly clientUpdatedAt: string | undefined
  readonly linkLists: 'replace' | undefined
}) =>
  Effect.gen(function* () {
    const { c, app, requested, clientUpdatedAt, linkLists } = request
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const table = app.tables?.find((t) => t.name === tableName)
    const recordId = c.req.param('recordId')!
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)

    // The row-level gate reads the change the write will make, so a silently
    // dropped `user_id` never counts toward it.
    const writer = { role: userRole, groups: userGroups, signedOut: isGuestSession(session.userId) }
    const { allowedData: fields, forbiddenFields } = filterAllowedFieldsWithRole(
      app,
      tableName,
      writer,
      requested
    )
    const gateError = yield* updateGates({
      ...{ c, app, table, session, tableName, userRole, userGroups, recordId, guard },
      change: fields,
      replacesLinks: linkLists === 'replace',
    })
    if (gateError) return gateError

    const forbiddenValidation = validateUpdateForbiddenFields(forbiddenFields, c)
    if (forbiddenValidation) return forbiddenValidation
    // After the field-permission 404, so a computed field she may not write
    // answers as any field she may not write: refused, never dropped.
    const computedError = validateUpdateComputedFields(table, fields, c)
    if (computedError) return computedError
    if (Object.keys(fields).length === 0) {
      return yield* noAllowedFieldsResponse({ recordId, forbiddenFields, app, c })
    }

    // Per-value rules — column formats (`email`, `url`), `multi-select` option
    // membership and `maxSelections`, and attachment-reference confinement — run
    // with the same shared rules the create path runs, so both verbs on this
    // resource enforce one contract. Inspects only the columns the payload supplies,
    // and stores an inline attachment value, so its answer is what is written.
    const checked = yield* checkedUpdateValues({
      ...{ c, app, tableName, userRole, fields },
      recordIds: [recordId],
    })
    if (checked._tag === 'Failure') return formatValidationError(checked.failure, c)

    // A `rich-text` value is cleaned by the update itself, on every road a
    // record is written through (`record-write-values.ts`).
    return yield* updateResponse({
      ...{ session, tableName, recordId, app, userRole, c },
      allowedData: checked.success,
      // A person's update of one record: writing a reviewed field's waiting proposal accepts it.
      acceptsProposals: true,
      ...(clientUpdatedAt === undefined ? {} : { clientUpdatedAt }),
      ...(linkLists === undefined ? {} : { linkLists }),
    })
  })

/**
 * `PATCH /records/{id}`, as the program answering it. The colour wrapper runs
 * it, in its transaction when a colour comes with the fields, and removes the
 * inline attachments of an update it turned away once that transaction ended.
 */
export const updateRecordAnswer = (c: Context, app: App) =>
  Effect.gen(function* () {
    const result = yield* validatedBody(c, updateRecordRequestSchema)
    if (!result.success) return result.response

    // A column the engine keeps is refused BEFORE any permission check
    const readonlyValidation = refuseEngineKeptColumns(c, app, [result.data.fields], 'update')
    if (readonlyValidation) return readonlyValidation

    const write = { written: [result.data.fields], excludeIds: [c.req.param('recordId')!] }
    const response = yield* jsonUpdateResponse({
      c,
      app,
      requested: result.data.fields,
      clientUpdatedAt: result.data.updatedAt,
      linkLists: result.data.linkLists,
    })
    return yield* maskUnreadableUniqueConflict(c, app, write, response)
  })
