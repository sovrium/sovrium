/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The console overview admin reads, as registry entries: the pulse of the
 * instance the console root and its tiles are drawn from.
 *
 * Each entry is the whole of one read: the admin route, the MCP admin tool and
 * the OpenAPI operation are all derived from it. The reads themselves are the
 * existing use-cases — each degrades an unreadable source to its zero rather
 * than failing, so the entries only add the response-validation gate.
 *
 * Audit: the tables overview writes its admin audit event; the five others
 * write none, exactly as their routes always have.
 */

import { Cause, Effect, Option, Schema } from 'effect'
import { AdminReadHost } from '@/application/ports/services/admin-read-host'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  answerWithSchema,
  defineAdminRead,
} from '@/application/use-cases/admin/admin-read-operation'
import { buildAdminAttention } from '@/application/use-cases/admin/attention'
import { buildInstanceRuntimeFacts } from '@/application/use-cases/admin/config/instance-facts'
import { readInstanceHealth } from '@/application/use-cases/admin/instance-health'
import { resolveOperatorLanguage } from '@/application/use-cases/admin/operator-language'
import { buildAdminOverview } from '@/application/use-cases/admin/overview'
import { searchAdminGlobal } from '@/application/use-cases/admin/search'
import { buildTablesOverview } from '@/application/use-cases/admin/tables-overview'
import { ofWholeApp } from '@/application/use-cases/admin/whole-app-read'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { footprintOverviewResponseSchema } from '@/domain/models/api/admin/footprint/overview'
import { adminAttentionResponseSchema } from '@/domain/models/api/admin/overview/attention'
import { adminOverviewResponseSchema } from '@/domain/models/api/admin/overview/overview'
import {
  adminSearchQuerySchema,
  adminSearchResponseSchema,
} from '@/domain/models/api/admin/search/search'
import {
  storageStatusResponseSchema,
  type StorageStatusResponse,
} from '@/domain/models/api/admin/storage/status'
import {
  tablesOverviewQuerySchema,
  tablesOverviewResponseSchema,
  type TablesOverviewQuery,
} from '@/domain/models/api/admin/tables/overview'
import { SEARCH_TERM_MAX_LENGTH } from '@/domain/models/api/search-term'
import { hasReadPermission } from '@/domain/models/app/auth/permission-evaluator-service'
import { tableLabelsFor } from '@/domain/models/app/auth/readable-name-service'
import { readerLanguageTranslator } from '@/domain/models/app/languages/translation-resolver'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { parseStorageEnvConfig } from '@/domain/models/process-env/storage/storage'
import { Logger } from '@/infrastructure/logging/logger'
import { withTextBounds } from './admin-read-bounds'
import type {
  AdminReadDecode,
  AdminReadOperation,
} from '@/application/use-cases/admin/admin-read-operation'

const NO_ARGUMENTS = { type: 'object', properties: {} } as const

/** A read that takes no parameter. */
const noInput = (): AdminReadDecode<undefined> => ({ _tag: 'Ok', input: undefined })

const overview = defineAdminRead<undefined>({
  id: 'console.overview',
  method: 'get',
  path: '/api/admin/overview',
  pathParams: [],
  queryParams: [],
  tool: {
    suffix: 'overview_read',
    description:
      'The cross-domain roll-up of this instance — records, submissions, runs, users, storage and connections — as GET /api/admin/overview answers it (admin-only, read-only).',
    inputSchema: NO_ARGUMENTS,
  },
  openapi: {
    summary: 'Read the cross-domain overview',
    description:
      'A flat roll-up of scalar counts across records, submissions, runs, users, storage ' +
      'and connections. Each domain degrades to its zero block rather than failing the ' +
      'whole. Revalidated by ETag. Admin only.',
    operationIdBase: 'getAdminOverview',
    responseSchema: adminOverviewResponseSchema,
    responseDescription: 'The overview roll-up',
  },
  // Private, revalidated by ETag after the admin guard.
  http: { conditional: {} },
  subject: 'overview',
  decode: noInput,
  read: (app) =>
    Effect.map(buildAdminOverview(app), (body) =>
      answerWithSchema(adminOverviewResponseSchema, body)
    ),
})

const attention = defineAdminRead<undefined>({
  id: 'console.attention',
  method: 'get',
  path: '/api/admin/attention',
  pathParams: [],
  queryParams: [],
  tool: {
    suffix: 'attention_read',
    description:
      'What needs attention on this instance right now — failed runs, unset variables, expired tokens, pending invitations, a newer Sovrium version or a security advisory covering this one — as GET /api/admin/attention answers it (admin-only, read-only).',
    inputSchema: NO_ARGUMENTS,
  },
  openapi: {
    summary: 'Read what needs attention',
    description:
      'The pulse cells of the console root as count and rendered-detail pairs, plus the ' +
      'per-tile sub-line counts. Every unreadable source degrades to its zero and is named ' +
      'in `degraded`. The instance facts add its uptime and a healthy or degraded verdict ' +
      'for its database, its file storage and its AI provider, each from a probe bounded ' +
      'by a short timeout. `releaseStatus`, `securityAlerts` and `updateAvailable` say what ' +
      'the last release check found, and are left out when no check has answered and for an API ' +
      'key naming one organisation. Admin only.',
    operationIdBase: 'getAdminAttention',
    responseSchema: adminAttentionResponseSchema,
    responseDescription: 'The attention report',
  },
  subject: 'attention',
  decode: noInput,
  // The invitation, findings and release details are phrased in the operator's console language.
  read: (app, _input, request) =>
    Effect.gen(function* () {
      const host = yield* AdminReadHost
      const language = yield* resolveOperatorLanguage(request)
      // The boot instant is the host's one: the config version's `startedAt`,
      // this report's `since` and its `bootedAt` are the same value, not
      // clocks that happen to agree.
      const body = yield* buildAdminAttention(app, host.processStartedAt, language)
      // The Instance health card's facts, from the instance read's own
      // use-case: the same names and the same values as GET /api/admin/instance.
      const facts = buildInstanceRuntimeFacts(app, host.processStartedAt, yield* ProcessEnv)
      // How long it has been up and one bounded verdict per part it runs on.
      const health = yield* readInstanceHealth({
        bootedAt: facts.bootedAt,
        generatedAt: body.generatedAt,
        aiProvider: facts.aiProvider,
      })
      return answerWithSchema(adminAttentionResponseSchema, {
        ...body,
        version: app.version ?? null,
        ...facts,
        ...health,
      })
    }),
})

const search = defineAdminRead<string>({
  id: 'console.search',
  method: 'get',
  path: '/api/admin/search',
  pathParams: [],
  queryParams: ['q'],
  tool: {
    suffix: 'search',
    description:
      'Search records, submissions, runs, users, files, conversations and connections at once, grouped by kind, as GET /api/admin/search answers it (admin-only, read-only).',
    inputSchema: {
      type: 'object',
      properties: { q: { type: 'string', description: 'The words to search for.' } },
    },
  },
  openapi: {
    summary: 'Search the whole instance',
    description:
      'Indexed full-text search over every entity kind the console shows, grouped by kind. ' +
      'An empty `q` and a query nothing matches both answer 200 with empty groups. Admin only.',
    operationIdBase: 'searchAdmin',
    // An empty or absent term answers empty groups; a term over 200 characters is refused.
    querySchema: adminSearchQuerySchema,
    badRequestDescription: 'A search term longer than 200 characters',
    responseSchema: adminSearchResponseSchema,
    responseDescription: 'The grouped results',
  },
  subject: 'search',
  decode: withTextBounds({ q: SEARCH_TERM_MAX_LENGTH }, (raw) => ({
    _tag: 'Ok',
    input: typeof raw['q'] === 'string' ? raw['q'] : '',
  })),
  read: (app, query) =>
    searchAdminGlobal(app, query).pipe(
      Effect.tapCause((cause) =>
        Effect.gen(function* () {
          const logger = yield* Logger
          yield* logger.error('[admin] search degraded to empty groups', Cause.squash(cause))
        })
      ),
      // effect-swallow: an empty `groups` array is this read's canonical no-results body, so a search that cannot run degrades into the shape every client already handles rather than a 500 it does not. The cause is logged above.
      Effect.orElseSucceed(() => ({ query: query.trim(), groups: [] })),
      Effect.map((body) => answerWithSchema(adminSearchResponseSchema, body))
    ),
})

const footprint = defineAdminRead<undefined>({
  id: 'console.footprint',
  method: 'get',
  path: '/api/admin/footprint/overview',
  pathParams: [],
  queryParams: [],
  tool: {
    suffix: 'footprint_overview',
    description:
      'The environmental footprint of this instance — its eco posture, page weight grades, storage and runtime — as GET /api/admin/footprint/overview answers it (admin-only, read-only).',
    inputSchema: NO_ARGUMENTS,
  },
  openapi: {
    summary: 'Read the environmental footprint',
    description:
      'The eco posture the operator set, the graded page weights served since boot, the ' +
      'largest storage consumers, the page cache and the runtime. Read at request time, ' +
      'with no third-party call. Admin only.',
    operationIdBase: 'getAdminFootprintOverview',
    responseSchema: footprintOverviewResponseSchema,
    responseDescription: 'The footprint overview',
  },
  subject: 'footprint overview',
  decode: noInput,
  read: (app) =>
    Effect.gen(function* () {
      const host = yield* AdminReadHost
      const body = yield* host.footprintOverview(app)
      return answerWithSchema(footprintOverviewResponseSchema, body)
    }),
})

/**
 * The storage status from the active environment: `disabled` when no provider
 * is configured, the S3 fields for S3, the directory for local storage, and the
 * provider alone for bytea.
 */
const buildStorageStatus = (
  env: Readonly<Record<string, string | undefined>>
): StorageStatusResponse => {
  const config = parseStorageEnvConfig(env)
  if (config.provider === 's3') {
    return {
      provider: 's3',
      region: config.region,
      bucket: config.bucket,
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle,
    }
  }
  if (config.provider === 'local') return { provider: 'local', directory: config.directory }
  return { provider: 'bytea' }
}

const storageStatus = defineAdminRead<undefined>({
  id: 'console.storage-status',
  method: 'get',
  path: '/api/admin/storage/status',
  pathParams: [],
  queryParams: [],
  tool: {
    suffix: 'storage_status',
    description:
      'The active storage provider and its settings, as GET /api/admin/storage/status answers them (admin-only, read-only).',
    inputSchema: NO_ARGUMENTS,
  },
  openapi: {
    summary: 'Get storage status',
    description: 'Returns the configured storage provider and its settings. Admin only.',
    operationIdBase: 'getAdminStorageStatus',
    responseSchema: storageStatusResponseSchema,
    responseDescription: 'Storage status',
  },
  subject: 'storage status',
  decode: noInput,
  read: () =>
    ProcessEnv.pipe(
      Effect.map((env) => answerWithSchema(storageStatusResponseSchema, buildStorageStatus(env)))
    ),
})

type Period = TablesOverviewQuery['period']

const tablesOverview = defineAdminRead<Period>({
  id: 'console.tables-overview',
  method: 'get',
  path: '/api/admin/tables/overview',
  pathParams: [],
  queryParams: ['period'],
  tool: {
    suffix: 'tables_overview',
    description:
      'Each table row count, soft-deleted count and last write, with the write volume over a period, as GET /api/admin/tables/overview answers them (admin-only, read-only).',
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
    summary: 'Read the tables overview',
    description:
      'Per-table aggregates (row count, soft-deleted count, last write) and the write ' +
      'volume series over the period. Writes an audit event. Admin only.',
    operationIdBase: 'getAdminTablesOverview',
    querySchema: tablesOverviewQuerySchema,
    responseSchema: tablesOverviewResponseSchema,
    responseDescription: 'The tables overview',
  },
  subject: 'tables overview',
  decode: (raw) =>
    Option.match(
      Schema.decodeUnknownOption(tablesOverviewQuerySchema)({ period: raw['period'] ?? '24h' }),
      {
        onNone: () =>
          ({
            _tag: 'InvalidInput',
            reason: 'malformed',
            message: 'Invalid period query parameter',
            code: 'VALIDATION_ERROR',
          }) as const,
        onSome: (query) => ({ _tag: 'Ok', input: query.period }) as const,
      }
    ),
  // Only the tables the caller may READ: the sidebar's Records disclosure lists
  // this answer, and a table whose records route 404s the caller is not one it
  // should be offered — the same predicate, so the two cannot disagree.
  // A table's label is read in the operator's console language when the app
  // declares that language (`$t:table.quotes.many` → « Devis »), else its first.
  read: (app, period, request) =>
    Effect.flatMap(
      Effect.all([getUserRole(request.actorUserId, app), resolveOperatorLanguage(request)]),
      ([role, language]) =>
        buildTablesOverview({
          // A table held in an outside database has no row the app counts.
          tables: (app.tables ?? [])
            .filter((table) => !isOutsideTable(table))
            .filter((table) => hasReadPermission(table, role, app.tables))
            .map((table) => ({
              displayName: table.name,
              dbName: sanitizeTableName(table.name),
              label: tableLabelsFor(table, readerLanguageTranslator(app.languages, language))
                .labelPlural,
              ...(table.description?.trim() ? { description: table.description } : {}),
            })),
          period,
          now: new Date(),
        }).pipe(Effect.map((body) => answerWithSchema(tablesOverviewResponseSchema, body)))
    ),
  audit: { action: AUDIT_ACTIONS.TABLE_OVERVIEW_QUERIED, resourceId: () => 'overview' },
})

/** The console overview admin reads, in the order the registry lists them. */
export const CONSOLE_READ_OPERATIONS: ReadonlyArray<AdminReadOperation> = [
  overview,
  attention,
  search,
  ofWholeApp(footprint),
  storageStatus,
  tablesOverview,
]
