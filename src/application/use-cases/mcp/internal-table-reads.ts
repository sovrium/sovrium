/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reads behind the internal-table MCP tools: a table's columns off the
 * engine's catalogue, one page of its rows, one row by id. The caller
 * validates every name and value against the catalogue before a list runs,
 * and decides how a failure is answered; each read reports it.
 */

import { Effect } from 'effect'
import {
  McpInternalsRepository,
  type McpInternalListQuery,
} from '@/application/ports/repositories/mcp/mcp-internals-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { isHeldToOrganization } from '@/domain/models/app/auth/organization-reach-service'
import type { InternalTableEntry } from '@/domain/models/app/tables/internal-tables'

/** The columns the engine's catalogue lists for the table. */
export const listInternalColumns = Effect.fn('mcp.list-internal-columns')(function* (
  entry: Readonly<InternalTableEntry>
) {
  const repository = yield* McpInternalsRepository
  return yield* repository.listColumns(entry)
})

/**
 * Whether the table is withheld from the caller: she is held to one
 * organisation, and its rows are filed with none, so nothing in it could be
 * told to be hers. No statement is run to say so.
 */
export const internalTableIsWithheld = Effect.fn('mcp.internal-table-is-withheld')(function* (
  entry: Readonly<InternalTableEntry>
) {
  if (!isHeldToOrganization(yield* OrganizationBoundary)) return false
  return !(yield* (yield* McpInternalsRepository).carriesOrganization(entry))
})

/** One page of the table's rows, for a query the caller has already validated. */
export const listInternalRows = Effect.fn('mcp.list-internal-rows')(function* (
  entry: Readonly<InternalTableEntry>,
  query: McpInternalListQuery
) {
  const repository = yield* McpInternalsRepository
  return yield* repository.listRows(entry, query)
})

/** The row with this id, bound as a value, or `undefined`. */
export const readInternalRow = Effect.fn('mcp.read-internal-row')(function* (
  entry: Readonly<InternalTableEntry>,
  id: string
) {
  const repository = yield* McpInternalsRepository
  return yield* repository.readRow(entry, id)
})
