/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type {
  AggregationResult,
  TableReadError,
} from '@/application/ports/repositories/tables/table-repository'

/**
 * The plain row counts one page's plan has already asked, shared by the reads
 * that page makes in process: a grid's first page counts its rows for its
 * total, and a figure counting the rows of the same table or view, under the
 * same filter, for the same reader, asks that same number. Within the plan of
 * one page request the two are one statement, while each read still answers
 * exactly what its own `GET` answers.
 *
 * Provided only to the reads a page request dispatches in process, for that
 * request alone (`presentation/api/runtime/caller-read-dispatch.ts`); a read
 * any other caller sends never sees it, so nothing is shared across requests
 * or readers. Only a plain count of rows is shared: a sum, an average or a
 * count of distinct values is its own statement.
 */
export class SharedRowCounts extends Context.Service<
  SharedRowCounts,
  {
    /**
     * The count `key` names: the one already asked within this page request,
     * or `read`, run once and kept for the request (a failed one is not kept).
     */
    readonly count: (
      key: string,
      read: Effect.Effect<AggregationResult, TableReadError>
    ) => Effect.Effect<AggregationResult, TableReadError>
  }
>()('sovrium/SharedRowCounts') {}

/**
 * The key, on the `env` a read dispatched by a page request is called with,
 * under which that request's shared counts travel. Only this process can set
 * it: no header, query or body can put a symbol there.
 */
export const SHARED_ROW_COUNTS_ENV_KEY: unique symbol = Symbol('sovrium.shared-row-counts')
