/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The automations admin reads, as registry entries.
 *
 * Each entry is the whole of one `GET /api/admin/automations*` read: the admin
 * route, the MCP admin tool and the OpenAPI operation are all derived from it.
 * The reads themselves are the existing use-cases — nothing here re-derives a
 * filter, a cursor or a body.
 *
 * Audit: list, detail and overview write their admin audit event on a
 * successful read; the catalog writes none, exactly as its route always has.
 * The detail read answers an unknown run id and a malformed one alike with
 * `NotFound`, so the shape of an id reveals nothing (anti-enumeration, S1).
 */

import { Effect, Option, Schema } from 'effect'
import { defineAdminRead } from '@/application/use-cases/admin/admin-read-operation'
import { buildAutomationsCatalog } from '@/application/use-cases/admin/automations-catalog'
import {
  buildAdminRunDetail,
  buildAdminRunsList,
  buildAutomationsOverview,
  type AdminRunsListInput,
} from '@/application/use-cases/admin/automations-overview'
import { decodeAdminRunsListQuery } from '@/application/use-cases/admin/automations-runs-query'
import { unkeptRunsOfDay } from '@/application/use-cases/admin/automations-unkept-runs'
import { submissionRunsFilterFor } from '@/application/use-cases/admin/form-submission-triage'
import { resolveOperatorLanguage } from '@/application/use-cases/admin/operator-language'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  automationsCatalogResponseSchema,
  automationsOverviewQuerySchema,
  automationsOverviewResponseSchema,
  automationsRunsDetailParamsSchema,
  automationsRunsDetailWithStepsResponseSchema,
  automationsRunsListQuerySchema,
  automationsRunsListResponseSchema,
} from '@/domain/models/api/admin/automations'
import { runStatusSchema } from '@/domain/models/api/automations/automations'
import {
  CURSOR_MAX_LENGTH,
  EXACT_MATCH_MAX_LENGTH,
} from '@/domain/models/api/text-parameter-bounds'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import { withTextBounds } from './admin-read-bounds'
import type { AdminReadOperation } from '@/application/use-cases/admin/admin-read-operation'

const RUNS_LIST_TOOL_PROPERTIES: Readonly<Record<string, unknown>> = {
  status: {
    type: 'string',
    enum: [...runStatusSchema.literals],
    description: 'Only runs in this status.',
  },
  automationName: {
    type: 'string',
    minLength: 1,
    description: 'Only runs of the automation with this name.',
  },
  triggerName: {
    type: 'string',
    minLength: 1,
    description:
      'Only runs started by the trigger with this name: its own name, else its type. AND-combined with every other filter.',
  },
  automationId: {
    type: 'string',
    minLength: 1,
    description: 'Only runs of the automation with this id. AND-combined with automationName.',
  },
  from: {
    type: 'string',
    format: 'date-time',
    description: 'Only runs started at or after this ISO 8601 instant.',
  },
  to: {
    type: 'string',
    format: 'date-time',
    description: 'Only runs started before this ISO 8601 instant. Must not precede from.',
  },
  q: {
    type: 'string',
    description: 'Case-insensitive search over the automation name and the failure message.',
  },
  submissionId: {
    type: 'string',
    minLength: 1,
    description:
      'Only the runs one form submission started: its form trigger runs and the record trigger runs on the record it created. An unknown id answers an empty page.',
  },
  limit: {
    type: 'integer',
    minimum: 1,
    maximum: 200,
    description: 'Runs per page (default 50).',
  },
  cursor: {
    type: 'string',
    description: 'The nextCursor of the previous page. Omit on the first page.',
  },
  page: {
    type: 'integer',
    minimum: 1,
    description:
      'Read by page number instead of by cursor (1-based); ignored when cursor is given. The response total counts every matching run.',
  },
  onDemand: {
    type: 'string',
    enum: ['true', 'false'],
    description:
      'Only the runs an operator started by hand from a schedule (true), or only the others (false).',
  },
  routine: {
    type: 'string',
    enum: ['true', 'false'],
    description:
      'List the routine runs too (true), or leave them out (false, the default). A run is routine when its trigger keeps a minimal or no history, or is a schedule firing every minute or more often, and it completed, was skipped, or is still queued or running; a failure or a run started by hand never is. The response echoes appliedRoutine.',
  },
}

/** A runs-list request: the history's filters, and the submission it may narrow to. */
interface RunsListRequest {
  readonly input: AdminRunsListInput
  readonly submissionId?: string | undefined
}

/** The ids and names the runs list matches exactly, and its cursor: each read from its text alone. */
const RUNS_LIST_BOUNDS = {
  automationName: EXACT_MATCH_MAX_LENGTH,
  triggerName: EXACT_MATCH_MAX_LENGTH,
  automationId: EXACT_MATCH_MAX_LENGTH,
  submissionId: EXACT_MATCH_MAX_LENGTH,
  status: EXACT_MATCH_MAX_LENGTH,
  cursor: CURSOR_MAX_LENGTH,
} as const

const runsList = defineAdminRead<RunsListRequest>({
  id: 'automations.runs.list',
  method: 'get',
  path: '/api/admin/automations/runs',
  pathParams: [],
  // An ALLOW-LIST: a parameter not named here never reaches the decoder, which
  // is how `?q=` once answered a confident 200 over the wrong rows.
  queryParams: [
    'cursor',
    'page',
    'limit',
    'status',
    'automationName',
    'triggerName',
    'automationId',
    'from',
    'to',
    'include_deleted',
    'q',
    'onDemand',
    'routine',
    'submissionId',
  ],
  tool: {
    suffix: 'automation_runs_list',
    description:
      'List automation runs newest first, as GET /api/admin/automations/runs answers them (admin-only, read-only).',
    inputSchema: { type: 'object', properties: RUNS_LIST_TOOL_PROPERTIES },
  },
  openapi: {
    summary: 'List automation runs',
    description:
      'Run history, newest first, by cursor or by page number, each run carrying its `_admin` envelope. ' +
      'Filters AND-combine with each other, with `q` and with the cursor, so a page is a page ' +
      'of matches. Routine runs are left out unless `routine=true` asks for them. ' +
      'A `from` later than `to` is refused 400 before any read. One audit event ' +
      'per call, never one per page. Admin only, and a non-admin caller is answered 404 ' +
      'rather than 403.',
    operationIdBase: 'listAdminAutomationRuns',
    querySchema: automationsRunsListQuerySchema,
    responseSchema: automationsRunsListResponseSchema,
    responseDescription: 'One page of runs',
  },
  subject: 'runs list',
  decode: withTextBounds(RUNS_LIST_BOUNDS, (raw, _app, env) => {
    const decoded = decodeAdminRunsListQuery(raw, parseSovriumTimezone(env).zoneId)
    if (decoded._tag === 'InvalidQuery') return { _tag: 'InvalidInput', reason: 'malformed' }
    if (decoded._tag === 'InvertedWindow') {
      return { _tag: 'InvalidInput', reason: 'inverted-window' }
    }
    return { _tag: 'Ok', input: { input: decoded.input, submissionId: decoded.submissionId } }
  }),
  // `stepsLabel` is phrased in the operator's console language.
  read: (app, { input, submissionId }, request) =>
    Effect.gen(function* () {
      const language = yield* resolveOperatorLanguage(request)
      const submissionRuns =
        submissionId === undefined ? undefined : yield* submissionRunsFilterFor(app, submissionId)
      return yield* buildAdminRunsList(app, { ...input, submissionRuns }, language)
    }),
  audit: { action: AUDIT_ACTIONS.AUTOMATION_RUNS_LIST_QUERIED, resourceId: (app) => app.name },
})

const runRead = defineAdminRead<string>({
  id: 'automations.runs.read',
  method: 'get',
  path: '/api/admin/automations/runs/:runId',
  pathParams: ['runId'],
  queryParams: [],
  tool: {
    suffix: 'automation_run_read',
    description:
      'Read one automation run with its steps and the entries each step logged, as GET /api/admin/automations/runs/:runId answers it (admin-only, read-only).',
    inputSchema: {
      type: 'object',
      properties: { runId: { type: 'string', description: 'The run id.' } },
      required: ['runId'],
    },
  },
  openapi: {
    summary: 'Read one automation run',
    description:
      'One run with its `_admin` envelope, its steps, and the entries each step logged. An ' +
      'unknown run id and a malformed one are both answered 404, so the shape of an id ' +
      'reveals nothing; neither writes an audit event. Admin only.',
    operationIdBase: 'getAdminAutomationRun',
    paramsSchema: automationsRunsDetailParamsSchema,
    responseSchema: automationsRunsDetailWithStepsResponseSchema,
    responseDescription: 'The run, its steps and their logs',
  },
  subject: 'run detail',
  // A malformed id is not-found too — the 400-vs-404 split would leak which
  // shapes of id exist.
  decode: (raw) =>
    Option.match(
      Schema.decodeUnknownOption(automationsRunsDetailParamsSchema)({ runId: raw['runId'] }),
      {
        onNone: () => ({ _tag: 'NotFound' }) as const,
        onSome: (params) => ({ _tag: 'Ok', input: params.runId }) as const,
      }
    ),
  read: (app, runId, request) =>
    Effect.flatMap(resolveOperatorLanguage(request), (language) =>
      buildAdminRunDetail(app, runId, language)
    ),
  audit: {
    action: AUDIT_ACTIONS.AUTOMATION_RUNS_DETAIL_QUERIED,
    resourceId: (_app, runId) => runId,
  },
})

type OverviewPeriod = NonNullable<typeof automationsOverviewQuerySchema.Type.period>

const overview = defineAdminRead<OverviewPeriod>({
  id: 'automations.overview',
  method: 'get',
  path: '/api/admin/automations/overview',
  pathParams: [],
  queryParams: ['period'],
  tool: {
    suffix: 'automations_overview',
    description:
      'Automation totals and a bucketed run series for a period, as GET /api/admin/automations/overview answers them (admin-only, read-only).',
    inputSchema: {
      type: 'object',
      properties: {
        period: {
          type: 'string',
          enum: ['24h', '7d', '30d'],
          description: 'The reporting period (default 24h).',
        },
      },
    },
  },
  openapi: {
    summary: 'Read the automations overview',
    description:
      'Totals (configured automations, runs, routine runs and failures over the last 24 ' +
      'hours, the period success rate) and a bucketed run series for the period, hourly for ' +
      '`24h` and daily for `7d` and `30d`. Routine runs are counted apart from the runs ' +
      'that are about something; every failure counts among the runs. Admin only.',
    operationIdBase: 'getAdminAutomationsOverview',
    querySchema: automationsOverviewQuerySchema,
    responseSchema: automationsOverviewResponseSchema,
    responseDescription: 'The overview totals and series',
  },
  subject: 'automations overview',
  decode: (raw) =>
    Option.match(
      Schema.decodeUnknownOption(automationsOverviewQuerySchema)({ period: raw['period'] }),
      {
        onNone: () => ({ _tag: 'InvalidInput', reason: 'malformed' }) as const,
        onSome: (query) => ({ _tag: 'Ok', input: query.period ?? '24h' }) as const,
      }
    ),
  read: buildAutomationsOverview,
  audit: { action: AUDIT_ACTIONS.AUTOMATION_OVERVIEW_QUERIED, resourceId: (app) => app.name },
})

const catalog = defineAdminRead<undefined>({
  id: 'automations.catalog',
  method: 'get',
  path: '/api/admin/automations',
  pathParams: [],
  queryParams: [],
  tool: {
    suffix: 'automations_catalog',
    description:
      'Every declared automation in config order with its trigger and operational state, as GET /api/admin/automations answers it (admin-only, read-only).',
    inputSchema: { type: 'object', properties: {} },
  },
  openapi: {
    summary: 'List the declared automations',
    description:
      'Every automation declared in config, in config order, with its trigger and its ' +
      'operational state (active, paused, or disabled in config). Uncursored by design: it ' +
      'enumerates configuration, which the app file bounds. Admin only.',
    operationIdBase: 'listAdminAutomations',
    responseSchema: automationsCatalogResponseSchema,
    responseDescription: 'The declared automations',
  },
  subject: 'automations catalog',
  decode: () => ({ _tag: 'Ok', input: undefined }),
  // No admin audit event: the catalog route has never written one.
  // `pausedLabel` and each trigger's reading are phrased in the operator's console language.
  read: (app, _input, request) =>
    Effect.flatMap(
      Effect.all([resolveOperatorLanguage(request), unkeptRunsOfDay]),
      ([language, unkept]) =>
        Effect.map(
          buildAutomationsCatalog(app, language, unkept),
          (body) => ({ _tag: 'Ok', body }) as const
        )
    ),
})

/** The automations admin reads, in the order the registry lists them. */
export const AUTOMATIONS_READ_OPERATIONS: ReadonlyArray<AdminReadOperation> = [
  runsList,
  runRead,
  overview,
  catalog,
]
