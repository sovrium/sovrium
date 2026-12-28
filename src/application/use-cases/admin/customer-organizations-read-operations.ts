/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The customer organisations of an app declaring `auth.organizations`, as two
 * admin reads: the list staff read, and one of them. Each one's route, MCP
 * admin tool and OpenAPI operation are derived from its entry, and none of the
 * first two exists in any other app (`servedWhen`).
 *
 * Audit: none, like the other catalog lists of the console.
 */

import { Effect, Schema } from 'effect'
import {
  adminReadPathParams,
  answerWithSchema,
  decodeAdminReadQuery,
  defineAdminRead,
} from '@/application/use-cases/admin/admin-read-operation'
import {
  listOrganizationsForStaff,
  readOrganizationForStaff,
} from '@/application/use-cases/auth/customer-organizations'
import { parseSortSpec } from '@/domain/kernel/format/sort-spec'
import { staffOrganizationResponseSchema } from '@/domain/models/api/auth/organization-surfaces'
import {
  organizationStatuses,
  staffOrganizationsOrderSchema,
  staffOrganizationsResponseSchema,
  staffOrganizationsSortFields,
  staffOrganizationsSortSchema,
} from '@/domain/models/api/auth/organizations'
import { MAX_PAGE_SIZE } from '@/domain/models/api/common'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { resolveOperatorLanguageOrEnglish, type ConsoleLanguage } from './operator-language'
import { organizationLabelsOf } from './organization-labels'
import type { StaffOrganizationRecord } from '@/application/ports/repositories/auth/organization-repository'
import type { AdminReadOperation } from '@/application/use-cases/admin/admin-read-operation'
import type { App } from '@/domain/models/app'

/** How many a page holds when the request names no `limit`. */
const DEFAULT_LIMIT = 50

/** Which page of a list, named by its number or by how many to skip. */
const pageFields = {
  limit: Schema.optional(
    Schema.FiniteFromString.annotate({
      description: `How many a page holds, 1 to ${MAX_PAGE_SIZE}. Default: ${DEFAULT_LIMIT}`,
    }).check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_PAGE_SIZE }))
  ),
  offset: Schema.optional(
    Schema.FiniteFromString.annotate({
      description: 'How many to skip. Default: 0',
    }).check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))
  ),
  page: Schema.optional(
    Schema.FiniteFromString.annotate({
      description: 'Which page, from 1, of `limit` each; read when `offset` is left out',
    }).check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))
  ),
}

/** What the people of one organisation are asked a page of with. */
export const organizationPeopleQuerySchema = Schema.Struct(pageFields)

/** The window a query names: `offset`, else `page`, else the first page. */
export const organizationsWindowOf = ({
  limit = DEFAULT_LIMIT,
  page = 1,
  offset = (page - 1) * limit,
}: typeof organizationPeopleQuerySchema.Type) => ({ limit, offset })

const querySchema = Schema.Struct({
  status: Schema.optional(
    Schema.Literals(organizationStatuses).annotate({
      description:
        'Where the organisations listed stand; left out, every one is, those erased last',
    })
  ),
  search: Schema.optional(
    Schema.String.annotate({ description: 'Part of a display name, whatever its case' })
  ),
  sort: staffOrganizationsSortSchema,
  order: staffOrganizationsOrderSchema,
  ...pageFields,
})

/** The query, its order spelled `sort=closedAt:desc` as a column header does, or apart. */
export const decodeOrganizationsQuery = (raw: Readonly<Record<string, unknown>>) => {
  const spec = parseSortSpec(typeof raw['sort'] === 'string' ? raw['sort'] : undefined)
  return decodeAdminReadQuery(querySchema, {
    ...raw,
    sort: spec?.field,
    order: spec?.direction ?? raw['order'],
  })
}

/** An organisation as both reads answer it, in the reader's language. */
const answered = <T extends StaffOrganizationRecord>(
  organization: T,
  language: ConsoleLanguage,
  app: App
) => ({
  ...organization,
  ...organizationLabelsOf(organization, language, app.languages),
  createdAt: organization.createdAt.toISOString(),
  closedAt: organization.closedAt?.toISOString() ?? null,
})

const customerOrganizationsList = defineAdminRead<typeof querySchema.Type>({
  id: 'customer-organizations.list',
  method: 'get',
  path: '/api/admin/organizations',
  servedWhen: servesOrganizations,
  pathParams: [],
  queryParams: ['status', 'search', 'sort', 'order', 'limit', 'offset', 'page'],
  tool: {
    suffix: 'customer_organizations_list',
    description:
      'List the customer organisations of the app by name, with where each stands, its owners and how many people it has, as GET /api/admin/organizations answers them (admin-only, read-only).',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: [...organizationStatuses],
          description: 'Where the organisations listed stand (default: wherever they stand).',
        },
        search: { type: 'string', description: 'Part of a display name, whatever its case.' },
        sort: {
          type: 'string',
          enum: [...staffOrganizationsSortFields],
          description:
            'What to order by (default: nameLabel). One erased comes last by nameLabel, one still open by closedAt.',
        },
        order: { type: 'string', enum: ['asc', 'desc'], description: 'Direction (default: asc).' },
        limit: {
          type: 'integer',
          description: `How many a page holds, 1 to ${MAX_PAGE_SIZE} (default ${DEFAULT_LIMIT}).`,
        },
        offset: { type: 'integer', description: 'How many to skip (default 0).' },
        page: { type: 'integer', description: 'Which page, from 1, when no offset is given.' },
      },
    },
  },
  openapi: {
    summary: 'List the customer organisations',
    description:
      'Every organisation of an app declaring `auth.organizations`, by name unless `sort` says otherwise, a page at a time with the true total. Any other app answers 404. Admin only.',
    operationIdBase: 'getAdminOrganizations',
    querySchema,
    responseSchema: staffOrganizationsResponseSchema,
    responseDescription: 'A page of organisations',
  },
  subject: 'organisations list',
  decode: decodeOrganizationsQuery,
  read: (app, { status, search, sort, order, ...page }, request) =>
    Effect.gen(function* () {
      const language = yield* resolveOperatorLanguageOrEnglish(request)
      const { organizations, total } = yield* listOrganizationsForStaff(
        app,
        { status, search: search?.trim(), sort, order, ...organizationsWindowOf(page) },
        request.actorUserId
      )
      return answerWithSchema(staffOrganizationsResponseSchema, {
        organizations: organizations.map((organization) => answered(organization, language, app)),
        total,
        sortKeys: staffOrganizationsSortFields,
      })
    }),
})

const customerOrganizationDetail = defineAdminRead<string>({
  id: 'customer-organizations.detail',
  method: 'get',
  path: '/api/admin/organizations/:id',
  servedWhen: servesOrganizations,
  pathParams: ['id'],
  queryParams: [],
  tool: {
    suffix: 'customer_organizations_get',
    description:
      'Read one customer organisation of the app: where it stands, its owners, how many people it has and the record describing it, as GET /api/admin/organizations/{id} answers it (admin-only, read-only).',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The organisation id.' } },
      required: ['id'],
    },
  },
  openapi: {
    summary: 'Read one customer organisation',
    description:
      'One organisation of an app declaring `auth.organizations`, closed and erased ones included, with the record describing it. An unknown id answers 404, as does any other app. Admin only.',
    operationIdBase: 'getAdminOrganization',
    paramsSchema: adminReadPathParams({ id: 'The organisation id' }),
    responseSchema: staffOrganizationResponseSchema,
    responseDescription: 'The organisation',
  },
  subject: 'organisation',
  decode: ({ id }) =>
    typeof id === 'string' && id !== '' ? { _tag: 'Ok', input: id } : { _tag: 'NotFound' },
  read: (app, id, request) =>
    Effect.gen(function* () {
      const found = yield* readOrganizationForStaff(app, id, request.actorUserId)
      if (found === undefined) return { _tag: 'NotFound' } as const
      const language = yield* resolveOperatorLanguageOrEnglish(request)
      return answerWithSchema(staffOrganizationResponseSchema, {
        organization: answered(found, language, app),
      })
    }),
})

/** The customer organisations' admin reads. */
export const CUSTOMER_ORGANIZATIONS_READ_OPERATIONS: ReadonlyArray<AdminReadOperation> = [
  customerOrganizationsList,
  customerOrganizationDetail,
]
