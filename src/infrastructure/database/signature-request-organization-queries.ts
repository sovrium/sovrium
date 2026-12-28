/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which customer organisation a signing request was sent in, on either engine:
 * filed as the request is opened, and asked only in an app serving
 * organisations, by whoever acts on a request without working in one herself
 * (a signer, the sweep).
 */

import { sql, type SQL } from 'drizzle-orm'
import { evidenceInstant, evidenceTable } from './signature-evidence-queries'
import { executeRawOn, executeRawTypedOn, type RawSqlRunner } from './sql/dialect-execute'
import {
  organizationBesideRecord,
  organizationColumnSql,
} from './table-queries/statement/owned-rows'
import type { Dialect } from './drizzle/layer'
import type { TenantDialect } from './table-queries/statement/tenant-relation'
import type { SignatureRequestName } from '@/application/ports/repositories/signatures/signature-request-repository'

/** The request `named`: itself, or the one its signer belongs to. */
const requestIs = (dialect: Dialect, named: SignatureRequestName): SQL => {
  if ('requestId' in named) return sql`= ${named.requestId}`
  return sql`= (SELECT request_id FROM ${evidenceTable(dialect, 'signature_signers')}
                WHERE id = ${named.signerId})`
}

/** The organisation the request `named` is filed under; `undefined` for none, and for no request. */
export const organizationOfRequestOn = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  named: SignatureRequestName
): Promise<string | undefined> => {
  const [row] = await executeRawTypedOn<{ readonly organization_id: string | null }>(
    dialect.kind,
    runner,
    sql`SELECT organization_id FROM ${evidenceTable(dialect, 'signature_requests')}
        WHERE id ${requestIs(dialect, named)} LIMIT 1`
  )
  return row?.organization_id ?? undefined
}

/** Insert one request row, `pending`, with its frozen statements and document. */
export const insertRequestOn = (
  runner: Readonly<RawSqlRunner>,
  dialect: TenantDialect,
  input: {
    readonly id: string
    readonly flowName: string
    readonly tableName: string
    readonly recordId: string
    readonly signingOrder: string
    readonly statements: Readonly<Record<string, string>>
    readonly documentHash: string
    readonly documentKey: string
    readonly createdAtMs: number
    readonly expiresAtMs: number
  }
) => {
  const filed = organizationColumnSql(
    organizationBesideRecord(dialect, input.tableName).organizationId
  )
  return executeRawOn(
    dialect.kind,
    runner,
    sql`INSERT INTO ${evidenceTable(dialect, 'signature_requests')}
          (id, flow_name, table_name, record_id, status, signing_order, statements,
           document_hash, document_key, created_at, expires_at${filed.column})
        VALUES (${input.id}, ${input.flowName}, ${input.tableName}, ${input.recordId}, 'pending',
                ${input.signingOrder}, ${dialect.sql.bindJsonb(input.statements)},
                ${input.documentHash}, ${input.documentKey},
                ${evidenceInstant(dialect, input.createdAtMs)},
                ${evidenceInstant(dialect, input.expiresAtMs)}${filed.value})`
  )
}
