/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { SharedFilterBindingSchema } from './data-source'

// ---------------------------------------------------------------------------
// Shared system read-endpoint source (rows envelope)
// ---------------------------------------------------------------------------

/**
 * System read-endpoint binding — feeds a data-bound component its ROWS from a
 * named read endpoint (any `/api/admin/*` or system read route) instead of a
 * declared DB table.
 *
 * This is the shared, generalized "rows-envelope" shape that was first proven on
 * `table` (`DataTableSystemSourceSchema`). It is the canonical READ-source
 * binding for the rows-oriented data-bound components (data-table + the list
 * family: kanban / calendar / gallery / list / data-timeline). It is reused —
 * not re-copied — so every rows-oriented component speaks the same envelope.
 *
 * `chart` and `kpi` deliberately keep their own SPECIALIZED system sources
 * (series-shaped and scalar-shaped respectively) and do NOT use this schema.
 *
 * Envelope contract:
 *  - the component fetches `endpoint` (merging `query` static params with the
 *    component's own sort/search/filter params) instead of `/api/tables/:t/records`;
 *  - the `{ [rowsKey]: [...rows] }` response is normalized to the component's
 *    records (total = `[totalKey]` if present, else rows length);
 *  - `app.tables` column cross-validation is SKIPPED (the columns/fields describe
 *    the endpoint's shape, not a declared table).
 *
 * NOTE: this is a READ source. Write surfaces (e.g. `form`) must NOT accept it —
 * they override `dataSource` back to the DB-only `DataSourceSchema`.
 *
 * @example
 * ```yaml
 * dataSource:
 *   system:
 *     endpoint: /api/admin/automations/runs
 *     rowsKey: items        # default 'items'
 *     idKey: id             # default 'id'
 *     totalKey: total       # optional; falls back to rows length
 *     query:                # optional STATIC params merged into every request
 *       status: failed
 * ```
 *
 * @example Route-parameter binding — one page, a different collection per URL
 * ```yaml
 * pages:
 *   - name: browse
 *     path: /items/:group          # declares the :group segment
 *     components:
 *       - type: table
 *         dataSource:
 *           system:
 *             endpoint: /api/tables/:group/records
 *             param: group         # :group in the endpoint ← the matched segment
 *             rowsKey: records
 * ```
 */
export const SystemSourceSchema = Schema.Struct({
  /** The named read endpoint to fetch rows from (required) */
  endpoint: Schema.String.pipe(
    Schema.annotate({
      description: 'Read endpoint path to fetch rows from (e.g. /api/admin/automations/runs)',
      examples: ['/api/admin/automations/runs'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  /** Array key in the response envelope (default: 'items') */
  rowsKey: Schema.optional(
    Schema.String.annotate({
      description: "Key of the rows array in the response envelope (default: 'items')",
    })
  ),
  /**
   * ROUTE parameter whose matched value is substituted into the endpoint's
   * `:param` placeholder — the rows-envelope counterpart of
   * `SystemDetailSourceSchema.param`.
   *
   * Where the detail source's `param` is dual-purpose (a clicked row's id key
   * for a record drawer, a route parameter for a page-level `mode: single`),
   * this one is unambiguously a ROUTE parameter: a rows source has no bound
   * record to take an id from. So `/items/:group` + `endpoint:
   * /api/tables/:group/records` + `param: group` is ONE page definition that
   * lists a different collection per URL.
   *
   * Omitting it leaves the endpoint entirely static — every existing system
   * source keeps working untouched.
   *
   * The named parameter MUST be declared by the host page's `path`; a name with
   * no matching `:segment` is a decode error naming both, so `sovrium validate`
   * rejects the typo offline instead of the page requesting a literal
   * `/api/tables/:group/records`.
   */
  param: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "Route parameter substituted into the endpoint's :param placeholder. Must be declared by the host page's path.",
        examples: ['group', 'table', 'link'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  /** Row id key used to identify rows (default: 'id') */
  idKey: Schema.optional(
    Schema.String.annotate({
      description: "Key of each row's unique id (default: 'id')",
    })
  ),
  /** Optional total-count key; falls back to rows length when absent */
  totalKey: Schema.optional(
    Schema.String.annotate({
      description: 'Key of the total-count in the envelope; falls back to rows length if absent',
    })
  ),
  /** Static query params merged into every request to the endpoint */
  query: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])
    ).annotate({
      description:
        "Static query params merged into every request to the endpoint. In a sidebar's fetched source, a value may name the reader (`$currentUser.id`, `.email`, `.role`, `.isUnrestricted`), resolved on the server for each request",
    })
  ),
  /**
   * ID of a sibling shared filter/period selector whose published params drive
   * this system read (cross-component binding). The DYNAMIC counterpart to the
   * static `query`: the publisher's current selection is merged into every
   * request to `endpoint` alongside `query`. Reuses the same publisher-id
   * mechanism as the DB-table form's `bindTo`.
   */
  bindTo: Schema.optional(
    Schema.String.annotate({
      description:
        'ID of a sibling shared filter/period selector whose published params are merged into every request to endpoint (the dynamic counterpart to the static query)',
    })
  ),
  /**
   * Shared-filter param mapping (companion to `bindTo`). Selects which of the
   * publisher's published params this subscriber merges. Inert without `bindTo`.
   */
  sharedFilter: Schema.optional(
    SharedFilterBindingSchema.annotate({
      description:
        'Companion to bindTo: the shared selector params merged (dynamically) into every request to endpoint, alongside the static query. Inert without bindTo.',
    })
  ),
  /** Poll interval in milliseconds: declaring it is what makes the read poll. */
  pollIntervalMs: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'Re-read the endpoint on this interval, in milliseconds (min 1000, max 300000), so rows that change elsewhere show without a reload. A read without it is read once. Refused on rows the server draws (a container with a dataSource, a list drawing its rows from children), which are drawn again after a write, never on an interval.',
        examples: [5000, 30_000],
      }),
      Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1000, maximum: 300_000 }))
    )
  ),
}).annotate({
  title: 'System Source',
  description:
    'Read-endpoint binding: feed a data-bound component from a system endpoint instead of a DB table',
})

/** @public */
export type SystemSource = Schema.Schema.Type<typeof SystemSourceSchema>
