/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records a closing still owes a word: their organisation is closed and its
 * erasure has not begun, their last signing request ended `cancelled`, and their
 * status field says it is open. Only the engine writes that field, so what it says is what was last
 * written there. Read from the two states themselves: nothing else has to
 * remember that a write is owed, and one that lands is owed no more.
 */

import { sql } from 'drizzle-orm'
import {
  requestStatusOf,
  UNENDED_STORED_REQUEST_STATUSES,
} from '@/domain/models/app/signatures/signature-request-service'
import { physicalRelationOf } from './organizations/organization-erasure-records'
import { evidenceTable } from './signature-evidence-queries'
import { executeRawTypedOn } from './sql/dialect-execute'
import { getExistingColumnNames } from './sql/dialect-introspection'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { DatabaseService } from './drizzle/layer'
import type { UnsaidCancellation } from '@/application/ports/repositories/signatures/signature-request-repository'
import type { App } from '@/domain/models/app'

/** What the status field of a record says while its request is open. */
const OPEN_WORDS = UNENDED_STORED_REQUEST_STATUSES.map(requestStatusOf)

/**
 * The last request of each record of a closed organisation still taking writes,
 * when it was cancelled: of `organizationId` alone when it is given.
 */
const cancelledInClosed = async (
  { client, dialect }: DatabaseService,
  organizationId: string | undefined
): Promise<readonly UnsaidCancellation[]> => {
  const requests = evidenceTable(dialect, 'signature_requests')
  const only =
    organizationId === undefined ? sql`` : sql` AND closing.organization_id = ${organizationId}`
  const rows = await executeRawTypedOn<{
    readonly organization_id: string
    readonly flow_name: string
    readonly record_id: string
  }>(
    dialect.kind,
    client,
    sql`SELECT ended.organization_id, ended.flow_name, ended.record_id
        FROM ${dialect.sql.systemTableRef('organization_closures')} AS closing
        JOIN ${dialect.sql.authTableRef('organization')} AS customer
          ON customer.id = closing.organization_id AND customer.erasing_since IS NULL
        JOIN ${requests} AS ended ON ended.organization_id = closing.organization_id
        WHERE ended.status = 'cancelled'${only}
          AND NOT EXISTS (SELECT 1 FROM ${requests} AS later
            WHERE later.organization_id = ended.organization_id
              AND later.flow_name = ended.flow_name AND later.record_id = ended.record_id
              AND later.created_at > ended.created_at)`
  )
  return rows.map((row) => ({
    organizationId: row.organization_id,
    flowName: row.flow_name,
    recordId: row.record_id,
  }))
}

/** The ones among `ids` whose record in `relation` still says its request is open. */
const stillSayingOpen = async (
  { client, dialect }: DatabaseService,
  relation: string,
  field: string,
  ids: readonly string[]
): Promise<ReadonlySet<string>> => {
  const columns = await getExistingColumnNames(dialect.kind, client, relation, ['deleted_at'])
  const live = columns.has('deleted_at') ? sql` AND deleted_at IS NULL` : sql``
  const found = await inTurn(chunksOf(ids), (chunk) =>
    executeRawTypedOn<{ readonly id: unknown }>(
      dialect.kind,
      client,
      sql`SELECT id FROM ${sql.identifier(relation)}
          WHERE id IN (${inList(chunk)}) AND ${sql.identifier(field)} IN (${inList(OPEN_WORDS)})${live}`
    )
  )
  return new Set(found.flat().map(({ id }) => String(id)))
}

/** Every record of `app` a closing still owes `cancelled`, in `organizationId` or in any of them. */
export const unsaidCancellationsOf = async (
  database: DatabaseService,
  app: App,
  organizationId?: string
): Promise<readonly UnsaidCancellation[]> => {
  const cancelled = await cancelledInClosed(database, organizationId)
  if (cancelled.length === 0) return []
  const owed = await inTurn(app.signatures ?? [], async ({ name, table, output }) => {
    const ofFlow = cancelled.filter(({ flowName }) => flowName === name)
    if (ofFlow.length === 0 || output.status === undefined) return []
    const open = await stillSayingOpen(
      database,
      physicalRelationOf(app, table),
      output.status,
      ofFlow.map(({ recordId }) => recordId)
    )
    return ofFlow.filter(({ recordId }) => open.has(recordId))
  })
  return owed.flat()
}
