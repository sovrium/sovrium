/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The admin read of one record's permissions, as a registry entry: the route
 * `GET /api/admin/tables/:table/records/:recordId/access`, its OpenAPI
 * operation and its MCP tool `{app}_admin_record_access_read` all follow from it.
 *
 * Narrower than the console tier: only an admin-equivalent caller reads it.
 * Anyone else the tier admits — the read-only console tier — is answered as a
 * table or record that does not exist, as both are (S1).
 */

import { Effect } from 'effect'
import {
  adminReadPathParams,
  answerWithSchema,
  defineAdminRead,
  type AdminReadOperation,
} from '@/application/use-cases/admin/admin-read-operation'
import { readRecordAccess } from '@/application/use-cases/admin/record-access'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { recordAccessResponseSchema } from '@/domain/models/api/admin/tables/record-access'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'

interface RecordAccessInput {
  readonly table: string
  readonly recordId: string
}

const recordAccessRead = defineAdminRead<RecordAccessInput>({
  id: 'tables.record-access.read',
  method: 'get',
  path: '/api/admin/tables/:table/records/:recordId/access',
  pathParams: ['table', 'recordId'],
  queryParams: [],
  tool: {
    suffix: 'record_access_read',
    description:
      'Read what each role, and each person granted the record, may do with one record — read, change, delete as yes, no or depends, and the fields read and set — as GET /api/admin/tables/:table/records/:recordId/access answers it (admin-only, read-only, never a field value).',
    inputSchema: {
      type: 'object',
      properties: {
        table: { type: 'string', description: 'The table the record belongs to.' },
        recordId: { type: 'string', description: 'The record evaluated.' },
      },
      required: ['table', 'recordId'],
    },
  },
  openapi: {
    summary: "Read a record's permissions",
    description:
      'For each role the app declares, highest first, and for each person a scope-table grant ' +
      'names on the record: whether the record is read, changed and deleted (`yes`, `no`, or ' +
      '`depends` with the row rule in `condition`) and which fields are read and set. Names ' +
      'roles, fields and people, never a value, and changes nothing. Admin-equivalent callers ' +
      'only; every other caller, an unknown table and an unknown record receive 404.',
    operationIdBase: 'getAdminRecordAccess',
    paramsSchema: adminReadPathParams({
      table: 'The table the record belongs to',
      recordId: 'The record evaluated',
    }),
    responseSchema: recordAccessResponseSchema,
    responseDescription: "The record's permissions",
  },
  subject: 'record permissions',
  decode: (raw) =>
    typeof raw['table'] === 'string' && typeof raw['recordId'] === 'string'
      ? { _tag: 'Ok', input: { table: raw['table'], recordId: raw['recordId'] } }
      : { _tag: 'NotFound' },
  // No admin audit event: like the record drawer it serves, it reads configuration, not data.
  read: (app, input, request) =>
    Effect.gen(function* () {
      const role = yield* getUserRole(request.actorUserId, app)
      if (!isAdminEquivalent(role, app)) return { _tag: 'NotFound' } as const
      const outcome = yield* readRecordAccess({
        app,
        session: { userId: request.actorUserId },
        tableName: input.table,
        recordId: input.recordId,
      })
      if (outcome._tag === 'NotFound') return outcome
      return answerWithSchema(recordAccessResponseSchema, outcome.body)
    }),
})

/** The record-permissions read, mounted with the console's reads. */
export const RECORD_ACCESS_READ_OPERATIONS: ReadonlyArray<AdminReadOperation> = [recordAccessRead]
