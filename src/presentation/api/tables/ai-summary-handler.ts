/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/ai/summaries` — a summary of a view written by one of the app's
 * agents, for a page's `openAiSummary` button, or an answer to a question
 * about the same rows.
 *
 * The body is `{ table, view?, agent, question? }`: it only PICKS one of the
 * summaries the pages offer (`ai-page-action-gates.ts`). The fields sent are
 * the declared button's, the prompt is the agent's, and the model is offered
 * no tool. The client never supplies a field list or a prompt.
 *
 * The rows are the caller's own export of the view (`export-read.ts`): the
 * table's read and export grants, her row rule, the view's filters, sort and
 * fields, field read rules and masks. Write-only and encrypted fields, and
 * columns that are not fields (a record's id and dates), are never sent; rich
 * text goes as text; at most `SOVRIUM_AI_SUMMARY_MAX_ROWS` rows, each cell cut
 * at 2,000 characters.
 *
 * Order: 401 without a session; 503 without an AI provider; 400 for a body the
 * contract refuses (a question over 1,000 characters among them); 404 for what
 * no page she may open offers and for a table or view she may not read; 429
 * for her chat rate limit, her allowance and the agent's daily budget; then
 * the model. A provider failure answers 502 and is logged by its kind and the
 * table, never with a row or the text.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { writeViewSummary } from '@/application/use-cases/agents/view-summary'
import { aiSummaryRequestSchema, aiSummaryResponseSchema } from '@/domain/models/api/ai/summaries'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  summaryCellText,
  summaryRowsWithin,
} from '@/domain/models/app/agents/view-summary-prompt-service'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { fieldsOfReachable } from '@/domain/models/app/pages/page-ai-action-service'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import {
  declaredEncryption,
  declaresWriteOnly,
} from '@/domain/models/app/tables/write-only-field-service'
import { isAiProviderConfigured } from '@/domain/models/process-env/ai/ai-providers'
import {
  parseSovriumAiSummaryMaxChars,
  parseSovriumAiSummaryMaxRows,
} from '@/domain/models/process-env/ai/ai-summary-limits'
import { logError } from '@/infrastructure/logging/logger'
import { agentCallRefusalResponse } from '@/presentation/api/runtime/agent-call-refusal'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import {
  admitAiAction,
  aiCostRefusal,
  aiMemberCharge,
  borrowedAgent,
  type AdmittedAiAction,
} from './ai-page-action-gates'
import { gateExport, readAdmittedExportRows, type ExportAsk, type ExportRows } from './export-read'
import { exportColumnsOf, workbookGrid } from './export-render'
import type { AiSummaryRequest } from '@/domain/models/api/ai/summaries'
import type { App } from '@/domain/models/app'
import type { PageSessionReader } from '@/presentation/api/middleware/page-press-reader'
import type { Context } from 'hono'

/** The field types whose stored value is markup, sent to the model as text. */
const RICH_TEXT_TYPES: ReadonlySet<string> = new Set(['rich-text'])

/**
 * The rows as the model receives them: the columns that are fields of the
 * table and neither write-only nor encrypted, each cell as text.
 */
const summaryGrid = (rows: ExportRows) => {
  const byName = new Map((rows.table.fields ?? []).map((field) => [field.name, field]))
  const columns = exportColumnsOf(rows)
  const grid = workbookGrid(rows)
  const kept = columns.flatMap((column, index) => {
    const field = byName.get(column.field)
    if (field === undefined || declaresWriteOnly(field) || declaredEncryption(field) !== undefined)
      return []
    return [{ index, header: column.header, richText: RICH_TEXT_TYPES.has(field.type) }]
  })
  return {
    header: kept.map((column) => column.header),
    rows: grid.cells.map((cells) =>
      kept.map((column) => summaryCellText(cells[column.index], column.richText))
    ),
  }
}

/** The 502 a provider failure answers; logged by its kind and the table, never with the rows. */
const providerFailed = (c: Context, tableName: string) => (cause: unknown) =>
  Effect.sync(() => {
    logError(
      '[ai-summary] the provider failed',
      new Error(
        typeof cause === 'object' && cause !== null && '_tag' in cause
          ? String((cause as { readonly _tag: unknown })._tag)
          : 'unknown'
      ),
      { table: tableName }
    )
    return c.json(
      errorBody({
        error: 'The AI provider did not answer. Try again in a moment.',
        code: ApiErrorCode.BAD_GATEWAY,
      }),
      502
    )
  })

/**
 * The columns a summary sends: the view's own fields (every field she may
 * read when it names none), kept only when a reachable button names them too;
 * `undefined` for every field she may read.
 */
const summaryColumns = (
  view: AdmittedAiAction['view'],
  buttonFields: readonly string[] | undefined
): readonly string[] | undefined => {
  const viewFields = view?.fields !== undefined && view.fields.length > 0 ? view.fields : undefined
  if (viewFields === undefined || buttonFields === undefined) return viewFields ?? buttonFields
  return viewFields.filter((field) => buttonFields.includes(field))
}

/** Whether a reachable button leaves questions on (`questions` is not `false`). */
const asksAllowed = (admitted: AdmittedAiAction): boolean =>
  admitted.actions.some((action) => action.questions !== false)

/**
 * The export a summary reads: the admitted view, its columns narrowed to
 * {@link summaryColumns}; `undefined`, answered as what no page offers, for a
 * question no reachable button admits or for no column to send.
 */
const summaryAsk = (
  c: Context,
  app: App,
  admitted: AdmittedAiAction,
  body: AiSummaryRequest
): ExportAsk | undefined => {
  const { table, view, actions, reader } = admitted
  if (body.question !== undefined && !asksAllowed(admitted)) return undefined
  const columns = summaryColumns(view, fieldsOfReachable(actions))
  if (columns !== undefined && columns.length === 0) return undefined
  return {
    c,
    app,
    table,
    view: view === undefined || columns === undefined ? view : { ...view, fields: [...columns] },
    reader,
    maxRows: parseSovriumAiSummaryMaxRows(requestEnv(c)),
    visibleFields: columns,
  }
}

/** Read the admitted view as the caller, then ask the agent. */
const summarise = (c: Context, app: App, admitted: AdmittedAiAction, body: AiSummaryRequest) =>
  Effect.gen(function* () {
    const { table, view, agent, reader } = admitted
    // A table held in an outside database is answered as one she may not read.
    if (isOutsideTable(table)) return notFound(c)
    const scoped = summaryAsk(c, app, admitted, body)
    if (scoped === undefined) return notFound(c)
    const gate = yield* gateExport(scoped)
    if (gate instanceof Response) return notFound(c)
    const refused = yield* aiCostRefusal(c, app, admitted)
    if (refused !== undefined) return refused
    const read = yield* readAdmittedExportRows(scoped, gate)
    if (read instanceof Response) return notFound(c)
    const all = summaryGrid(read)
    const rows = summaryRowsWithin(
      all.header,
      all.rows,
      parseSovriumAiSummaryMaxChars(yield* ProcessEnv)
    )
    const grid = { header: all.header, rows }
    const chargeMember = yield* aiMemberCharge(admitted)
    const source = `Table '${table.name}'${view === undefined ? '' : `, view '${view.name}'`}.`
    const text = yield* writeViewSummary({
      agent: borrowedAgent(agent),
      actorId: reader.session.userId,
      tableName: table.name,
      viewId: view === undefined ? undefined : String(view.id),
      source,
      header: grid.header,
      rows: grid.rows,
      question: body.question,
      chargeMember,
    })
    const answer = {
      text,
      agent: agent.name,
      rowsRead: rows.length,
      rowsInView: read.matched ?? read.records.length,
      truncated: read.truncated || rows.length < all.rows.length,
    }
    return shapedJson(c, answer, aiSummaryResponseSchema)
  }).pipe(
    Effect.catchTags({
      AgentCallRefused: (refused) => Effect.succeed(agentCallRefusalResponse(c, refused)),
      AiProviderError: providerFailed(c, admitted.table.name),
      AiConfigError: providerFailed(c, admitted.table.name),
      AiTimeoutError: providerFailed(c, admitted.table.name),
    })
  )

export async function handleAiSummary(
  c: Context,
  app: App | undefined,
  getSession: PageSessionReader | undefined
): Promise<Response> {
  const session = getSessionContext(c)
  if (session === undefined || isGuestSession(session.userId)) {
    return c.json(
      errorBody({ error: 'Authentication required', code: ApiErrorCode.UNAUTHORIZED }),
      401
    )
  }
  if (app === undefined) return notFound(c)
  if (!isAiProviderConfigured(requestEnv(c))) {
    return c.json(
      errorBody({
        error: 'AI provider not configured — the assistant is currently unavailable.',
        code: ApiErrorCode.SERVICE_UNAVAILABLE,
      }),
      503
    )
  }
  const body = await validateRequest(c, aiSummaryRequestSchema)
  if (!body.success) return body.response
  const program = Effect.gen(function* () {
    const admitted = yield* admitAiAction(c, app, {
      kind: 'openAiSummary',
      request: body.data,
      getSession,
    })
    if (admitted instanceof Response) return admitted
    return yield* summarise(c, app, admitted, body.data)
  })
  return runHandlerEffect(c, answerFailures(c, program))
}
