/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { AutoSaveConfigSchema } from '../../auto-save'
import { DataSourceSchema } from '../../data-source'
import { ReadModelSourceSchema } from '../../read-model-source'
import { SystemSourceSchema } from '../../system-source'

/**
 * Data-bound fields for components connected to database tables.
 * Only for: data-table, kanban, calendar, chart, kpi, gallery, form, list.
 *
 * `dataSource` is discriminated: the shared DB-table binding (`DataSourceSchema`
 * — `{ table, ... }`) OR the shared system read-endpoint binding
 * (`{ system: { endpoint, ... } }`). This generalizes the variant first proven on
 * `table` so every rows-oriented data-bound component (data-table + the list
 * family: kanban / calendar / gallery / list / data-timeline) inherits it.
 *
 * Specialized consumers may OVERRIDE this field:
 *  - `chart` / `kpi` replace it with their own series-/scalar-shaped system source;
 *  - `form` (a WRITE surface) overrides it back to the DB-only `DataSourceSchema`,
 *    because a write surface must never read from a system endpoint.
 *
 * No `search` box rides here any more: a data component draws no control of
 * its own. A `search-input` publishing on a shared-filter channel narrows every
 * component subscribed to it (`dataSource.bindTo` + `sharedFilter`), and the
 * removed key is refused with that pointer (`removed-keys.ts`).
 */
export const dataBoundFields = {
  dataSource: Schema.optional(
    Schema.Union([
      DataSourceSchema,
      Schema.Struct({
        /** System read-endpoint binding (mutually exclusive with the DB-table form) */
        system: SystemSourceSchema,
      }).annotate({
        title: 'Data-Bound System Data Source',
        description: 'System read-endpoint binding for a data-bound component',
      }),
      ReadModelSourceSchema,
    ]).annotate({
      identifier: 'DataBoundComponentDataSource',
      title: 'Data-Bound Data Source',
      description:
        'DB-table binding (DataSource), a system read-endpoint binding, OR a read model by name',
    })
  ),
  autoSave: Schema.optional(AutoSaveConfigSchema),
} as const
