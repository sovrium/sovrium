/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { describedRef } from '@/domain/kernel/config-parsing/described-ref'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { FILTER_OPERATOR_VOCABULARY } from '@/domain/models/app/tables/closed-vocabulary'
import { paginationSchema, timestampSchema } from '../common'
import { appliedQuerySchema } from '../search-term'
import { cellColorsSchema, cellTextColorsSchema, recordColorsSchema } from './colors'
import { dayFiguresSchema, groupTotalSchema } from './list-windows'
import { namedRecordField } from './named-record'
import {
  aiComputeProjectionSchema,
  disabledControlsSchema,
  displayLabelsSchema,
  hiddenControlsSchema,
  listOrganizationNamesField,
  recordLocksSchema,
  recordOrganizationNameField,
  writeOnlyPresenceSchema,
} from './record-blocks'
import {
  embeddedRecordSchema,
  expandedRecordsSchema,
  fieldValueSchema,
  formattedFieldValueSchema,
} from './record-values'
import { valueCountAggregationFields } from './value-count-aggregations'

export { embeddedRecordSchema, expandedRecordsSchema, fieldValueSchema, formattedFieldValueSchema }

/**
 * One condition of a view filter, as this API SERIALISES it.
 *
 * `operator` mirrors `FILTER_OPERATOR_VOCABULARY` — the same closed set
 * `ViewFilterConditionSchema` enforces on `tables[].views[].filters` — rather
 * than restating the terms, so the two cannot drift apart. Drift is the whole
 * reason that vocabulary was closed: `operator` was a bare `Schema.String`
 * whose unknown values fell through `generateSqlCondition` to `field = value`.
 *
 * Mirroring is safe here because this schema only ever SERIALISES. `runEffect`
 * applies it to a program's output, never to a request body; the three
 * `/api/tables/:tableId/views*` routes are all GET; and `getViewProgram` reads
 * `app.tables[].views[]` straight off the decoded config. So every operator
 * that can reach this point has already passed the stricter AppSchema check,
 * and the enum can reject nothing that the engine currently emits — it just
 * makes "valid in the config, invalid in the response contract" unrepresentable.
 */
const viewFilterConditionResponseSchema = Schema.Struct({
  field: Schema.String,
  operator: Schema.Literals(FILTER_OPERATOR_VOCABULARY.terms as readonly [string, ...string[]]),
  value: optionalField(Schema.Unknown),
})

/**
 * A view filter node, as this API serialises it — the response-side mirror of
 * `ViewFilterNodeSchema`.
 *
 * FOUR SHAPES, NOT ONE. The config schema is a three-arm union whose group arms
 * recurse through `Schema.suspend`: a bare condition, `{ and: [...] }`,
 * `{ or: [...] }`, and either group holding another group. A single
 * `{ and?: cond[], or?: cond[] }` object would model only the flat middle of
 * that space, and the two arms it omits break DIFFERENTLY:
 *
 *   - a BARE condition would parse to `{}`. An object schema strips what it does
 *     not name, so `field` / `operator` / `value` would be dropped on the way out
 *     and the endpoint would answer 200 describing a view that looks unfiltered.
 *     A client building a filter UI from it would offer to add the first filter
 *     to a view that already has one.
 *   - a NESTED group would throw at the route boundary, because every element of
 *     `and` would be typed as a flat condition and a nested `{ or: [...] }` has
 *     no `field`.
 *
 * `z.lazy` mirrors the config schema's own `Schema.suspend`, so nesting survives
 * to arbitrary depth rather than to some fixed number of levels.
 */
type ViewFilterNodeResponse =
  | { readonly field: string; readonly operator: string; readonly value?: unknown }
  | { readonly and: readonly ViewFilterNodeResponse[] }
  | { readonly or: readonly ViewFilterNodeResponse[] }

// The explicit annotation is what makes the recursion typeable — TypeScript
// cannot infer the type of a schema that references itself.
//
// The `identifier` is REQUIRED, not decorative. Without it a self-referencing
// schema is inlined by walking into it forever, and `GET /api/openapi.json`
// dies with `RangeError: Maximum call stack size exceeded` — a 500 on the whole
// document, not just this node. The identifier makes the recursion a `$ref`
// cycle, which is what OpenAPI expresses recursion with.
const viewFilterNodeResponseSchema: Schema.Codec<ViewFilterNodeResponse> = Schema.suspend(
  (): Schema.Codec<ViewFilterNodeResponse> =>
    Schema.Union([
      viewFilterConditionResponseSchema,
      Schema.Struct({ and: Schema.Array(viewFilterNodeResponseSchema) }),
      Schema.Struct({ or: Schema.Array(viewFilterNodeResponseSchema) }),
    ]) as never
).annotate({ identifier: 'ViewFilterNode', description: 'View filters' })

// ============================================================================
// Field Schemas
// ============================================================================

/**
 * Base field schema
 *
 * Common properties for all field types.
 */
export const baseFieldSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Field identifier' }),
  name: Schema.String.annotate({ description: 'Field name' }),
  type: Schema.String.annotate({ description: 'Field type' }),
  required: optionalField(Schema.Boolean.annotate({ description: 'Whether field is required' })),
  unique: optionalField(Schema.Boolean.annotate({ description: 'Whether field must be unique' })),
  description: optionalField(Schema.String.annotate({ description: 'Field description' })),
}).annotate({ identifier: 'Field' })

// ============================================================================
// Table Schemas
// ============================================================================

/**
 * Table schema
 *
 * Represents a table definition in API responses.
 */
export const tableSchema = Schema.Struct({
  ...Schema.Struct({
    id: Schema.String.annotate({ description: 'Table identifier' }),
    name: Schema.String.annotate({ description: 'Table name' }),
    description: optionalField(Schema.String.annotate({ description: 'Table description' })),
    fields: Schema.Array(baseFieldSchema).annotate({ description: 'Table fields' }),
    primaryKey: optionalField(Schema.String.annotate({ description: 'Primary key field' })),
    views: Schema.Array(Schema.Unknown).annotate({ description: 'Table views' }),
    permissions: optionalField(
      Schema.Struct({
        read: optionalField(
          Schema.Union([
            Schema.Array(Schema.String),
            Schema.Literal('all'),
            Schema.Literal('authenticated'),
          ])
        ),
        create: optionalField(
          Schema.Union([
            Schema.Array(Schema.String),
            Schema.Literal('all'),
            Schema.Literal('authenticated'),
          ])
        ),
        update: optionalField(
          Schema.Union([
            Schema.Array(Schema.String),
            Schema.Literal('all'),
            Schema.Literal('authenticated'),
          ])
        ),
        delete: optionalField(
          Schema.Union([
            Schema.Array(Schema.String),
            Schema.Literal('all'),
            Schema.Literal('authenticated'),
          ])
        ),
      }).annotate({ description: 'Table permissions' })
    ),
  }).fields,
  ...timestampSchema.fields,
}).annotate({ identifier: 'Table' })

/**
 * Table summary schema (for list endpoints)
 */
export const tableSummarySchema = Schema.Struct({
  ...Schema.Struct({
    id: Schema.String.annotate({ description: 'Table identifier' }),
    name: Schema.String.annotate({ description: 'Table name' }),
    description: optionalField(Schema.String.annotate({ description: 'Table description' })),
    fieldCount: optionalField(Schema.Finite.annotate({ description: 'Number of fields' })),
    recordCount: optionalField(Schema.Finite.annotate({ description: 'Number of records' })),
  }).fields,
  ...timestampSchema.fields,
}).annotate({ identifier: 'TableSummary' })

// ============================================================================
// Record Schemas
// ============================================================================

/**
 * A record's two stamps. Each is the ISO 8601 instant the engine stored, or
 * `null` when the stored stamp is missing or cannot be read as a date-time —
 * an unknown time is answered as unknown, never as the time of the request.
 */
const recordTimestampFields = {
  createdAt: Schema.NullOr(
    looseIsoDateTime({
      description:
        'When the record was created, as an ISO 8601 date-time. `null` when the stored creation time is missing or cannot be read as a date-time, which only happens to a row written outside the records API',
    })
  ),
  updatedAt: Schema.NullOr(
    looseIsoDateTime({
      description:
        'When the record was last changed, as an ISO 8601 date-time. `null` when the stored time is missing or cannot be read as a date-time',
    })
  ),
}

/**
 * Record schema (Airtable-style)
 *
 * Represents a record in a table.
 * User-defined fields are nested under the `fields` property.
 * System fields (id, createdAt, updatedAt) remain at root level.
 *
 * The `_*` blocks (`./record-blocks.ts`) are declared EXPLICITLY. A struct strips what it does
 * not name, and `runEffect` decodes every list response through this schema — so a block that
 * is not named here is removed at the route boundary, silently and with nothing
 * logged. Naming one both keeps it on the wire and publishes it in the OpenAPI
 * document.
 */
export const recordSchema = Schema.Struct({
  ...Schema.Struct({
    id: Schema.String.annotate({
      description: 'Record identifier: always a string, exact beyond 2^53',
    }),
    fields: Schema.Record(Schema.String, formattedFieldValueSchema).annotate({
      description: 'User-defined field values (may include display formatting)',
    }),
    createdBy: optionalField(
      Schema.String.annotate({ description: 'User who created the record' })
    ),
    updatedBy: optionalField(
      Schema.String.annotate({ description: 'User who last updated the record' })
    ),
    deletedBy: optionalField(
      Schema.String.annotate({ description: 'User who deleted the record' })
    ),
    _aiCompute: optionalField(aiComputeProjectionSchema),
    _display: optionalField(displayLabelsSchema),
    _expanded: optionalField(expandedRecordsSchema),
    _writeOnly: optionalField(writeOnlyPresenceSchema),
    _disabled: optionalField(disabledControlsSchema),
    _hidden: optionalField(hiddenControlsSchema),
    _locks: optionalField(recordLocksSchema),
    _colors: optionalField(recordColorsSchema),
    _cellColors: optionalField(cellColorsSchema),
    _cellTextColors: optionalField(cellTextColorsSchema),
    _listBody: optionalField(
      Schema.String.annotate({
        description:
          'The field a read names in `listBody`, prepared as a list row draws it: the body element, its rich text cleaned, bounded and its headings lowered, or its text escaped. Present only when the read asks for it, the field is the body of a list over the table, and the caller reads the field whole',
      })
    ),
  }).fields,
  ...recordTimestampFields,
}).annotate({ identifier: 'Record' })

// ============================================================================
// Table API Response Schemas
// ============================================================================

/**
 * List tables response schema: the bare array `GET /api/tables` answers, one
 * entry per table the caller may read. No envelope and no pagination: the list
 * is as long as the app's declared tables, and a client reads the array itself.
 */
export const listTablesResponseSchema = Schema.Array(tableSummarySchema).annotate({
  description: 'The tables the caller may read, as a bare array',
})

/**
 * Get table response schema
 */
export const getTableResponseSchema = Schema.Struct({
  table: tableSchema.annotate({ description: 'Table details' }),
})

// ============================================================================
// Record API Response Schemas
// ============================================================================

/**
 * Aggregation values can be either a flat numeric result (shortcut form with a
 * single aggregated field, e.g. `?aggregate=amount:sum`) or a per-field record
 * (JSON form or multi-field shortcut).
 */
const numericValueSchema = Schema.Union([Schema.Finite, Schema.Null])
const aggregationValueSchema = Schema.Union([
  numericValueSchema,
  Schema.Record(Schema.String, numericValueSchema),
])

/**
 * A `min` or `max` orders numbers AND dates: a date field (or a lookup of one)
 * answers the earliest or latest as an ISO string (a `date` as its day). Over
 * no values — like a `sum` or an `avg` — it answers `null`.
 */
const orderedValueSchema = Schema.Union([Schema.Finite, Schema.String, Schema.Null])
const orderedAggregationValueSchema = Schema.Union([
  orderedValueSchema,
  Schema.Record(Schema.String, orderedValueSchema),
])

export const aggregationsSchema = Schema.Struct({
  count: optionalField(
    Schema.Union([Schema.String, Schema.Finite]).annotate({
      description: 'Total count of records (flat number for shortcut form, string otherwise)',
    })
  ),
  sum: optionalField(
    aggregationValueSchema.annotate({ description: 'Sum aggregation(s); null over no values' })
  ),
  avg: optionalField(
    aggregationValueSchema.annotate({ description: 'Average aggregation(s); null over no values' })
  ),
  min: optionalField(
    orderedAggregationValueSchema.annotate({
      description:
        'Minimum aggregation(s): a number, or a date as its ISO string; null over no values',
    })
  ),
  max: optionalField(
    orderedAggregationValueSchema.annotate({
      description:
        'Maximum aggregation(s): a number, or a date as its ISO string; null over no values',
    })
  ),
  p50: optionalField(
    aggregationValueSchema.annotate({
      description:
        '50th percentile (the median), interpolated between the two nearest values; null over no values',
    })
  ),
  p75: optionalField(
    aggregationValueSchema.annotate({
      description:
        '75th percentile, interpolated between the two nearest values; null over no values',
    })
  ),
  p90: optionalField(
    aggregationValueSchema.annotate({
      description:
        '90th percentile, interpolated between the two nearest values; null over no values',
    })
  ),
  p95: optionalField(
    aggregationValueSchema.annotate({
      description:
        '95th percentile, interpolated between the two nearest values; null over no values',
    })
  ),
  p99: optionalField(
    aggregationValueSchema.annotate({
      description:
        '99th percentile, interpolated between the two nearest values; null over no values',
    })
  ),
  ...valueCountAggregationFields,
}).annotate({ description: 'Aggregation results' })

/**
 * One group of a grouped read — shared by the list response's `groups` and the
 * aggregate read's, so a group cannot mean two things on two routes.
 */
export const recordGroupSchema = Schema.Struct({
  name: Schema.Union([Schema.String, Schema.Null]).annotate({
    description: 'Group value from the groupBy field',
  }),
  path: optionalField(
    Schema.Array(Schema.String).annotate({
      description: 'Group values from the outermost level down to this one',
    })
  ),
  label: optionalField(
    Schema.String.annotate({
      description:
        "Over a relationship or a user field: the group's title, the linked record's label or the person's name, as the reader's records print it. Absent when the reader may not read that label, the group then titled by its value",
    })
  ),
  count: Schema.Finite.annotate({ description: 'Number of records in group' }),
  aggregations: optionalField(aggregationsSchema),
})

/**
 * List records response schema
 *
 * ## Why this carries `appliedQuery`
 *
 * `?q=` is honoured server-side on this route (`buildSearchFilter`, called
 * unconditionally from `prepareListRequest`) — but the response never said so,
 * and the data-table island reads that declaration BY KEY PRESENCE to decide
 * whether to narrow the page again in memory
 * (`use-island-setup.ts` → `serverFiltered: data?.appliedQuery !== undefined`).
 * With the key absent, every DB-table grid filtered a page the server had
 * already filtered.
 *
 * The second filter only ever REMOVED rows the server matched, over the
 * rendered columns only: a row matched on a field not shown was discarded.
 *
 * `appliedQuerySchema` is the SHARED three-state contract of the admin lists,
 * imported so one search box cannot mean three things (state table:
 * `src/domain/models/api/search-term.ts`). THIS route emits:
 *
 * | Branch                                        | `appliedQuery`     |
 * |-----------------------------------------------|--------------------|
 * | list with a term (`?q=Zinc`)                  | `'Zinc'` (trimmed) |
 * | list with no term / empty / whitespace-only   | `null`             |
 * | list short-circuited to `EMPTY_LIST_RESPONSE` | `null`             |
 * | trash (`?deleted=true` → `handleListTrash`)   | key ABSENT         |
 *
 * The trash row is not an oversight: `handleListTrash` never calls
 * `buildSearchFilter` and ignores `?q=` outright, so it must keep the client
 * filtering. Presence is read per RESPONSE, which is exactly what lets one
 * route hold a searching branch and a non-searching branch at once.
 */
export const listRecordsResponseSchema = Schema.Struct({
  records: Schema.Array(recordSchema).annotate({ description: 'List of records' }),
  pagination: optionalField(paginationSchema.annotate({ description: 'Pagination metadata' })),
  appliedQuery: appliedQuerySchema,
  aggregations: optionalField(aggregationsSchema),
  groups: optionalField(
    Schema.Array(recordGroupSchema).annotate({
      description:
        'Grouped results when groupBy is provided: one entry per group at EVERY named level',
    })
  ),
  groupTotal: optionalField(groupTotalSchema),
  days: optionalField(dayFiguresSchema),
  organizations: listOrganizationNamesField,
  named: namedRecordField,
})

/**
 * The pagination of a page that read no row: a row rule admits the caller
 * nothing, so no query ran. It is deliberately not {@link paginationSchema},
 * which floors `limit` at one row and describes a page of a query that ran.
 */
const emptyPagePaginationSchema = Schema.Struct({
  total: Schema.Literal(0).annotate({ description: 'Always 0: the caller may read no row' }),
  limit: Schema.Int.annotate({
    description: 'The requested page size on a view; 0 on a table, where none was applied',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  offset: Schema.Int.annotate({ description: 'Offset from start of results' }).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(0))
  ),
}).annotate({ identifier: 'EmptyPagePagination' })

/**
 * List records answer when a row rule admits the caller no row. The trash
 * branch leaves `appliedQuery` out, as it does on every answer.
 */
export const emptyListRecordsResponseSchema = Schema.Struct({
  records: Schema.Tuple([]).annotate({ description: 'Always empty' }),
  pagination: emptyPagePaginationSchema,
  appliedQuery: appliedQuerySchema,
})

/** The answer of a one-record read: id, fields, timestamps and authorship at its root. */
export const getRecordResponseSchema = Schema.StructWithRest(
  Schema.Struct({
    ...Schema.Struct({
      id: Schema.String.annotate({
        description: 'Record identifier: always a string, exact beyond 2^53',
      }),
      fields: Schema.Record(Schema.String, formattedFieldValueSchema).annotate({
        description: 'User-defined field values (may include display formatting)',
      }),
      createdBy: optionalField(
        Schema.String.annotate({ description: 'User who created the record' })
      ),
      updatedBy: optionalField(
        Schema.String.annotate({ description: 'User who last updated the record' })
      ),
      deletedBy: optionalField(
        Schema.String.annotate({ description: 'User who deleted the record' })
      ),
      _expanded: optionalField(expandedRecordsSchema),
      organizations: recordOrganizationNameField,
    }).fields,
    ...recordTimestampFields,
  }),
  [Schema.Record(Schema.String, Schema.Unknown)]
).annotate({ title: 'sovrium:open-keys' })

/**
 * Create record response schema
 *
 * Returns record with the canonical shape (id, fields, timestamps at root)
 * AND a flat alias of each user-defined field at the root, e.g. for a record
 * `{ fields: { title: 'Q1 Report', file: 'key' } }` the response also
 * includes `title` and `file` at the root. This lets clients address fields
 * either via `record.fields.<name>` (canonical) or `record.<name>` (flat).
 */
export const createRecordResponseSchema = Schema.StructWithRest(
  Schema.Struct({
    ...Schema.Struct({
      id: Schema.String.annotate({
        description: 'Record identifier: always a string, exact beyond 2^53',
      }),
      fields: Schema.Record(Schema.String, fieldValueSchema).annotate({
        description: 'User-defined field values',
      }),
      createdBy: optionalField(
        Schema.String.annotate({ description: 'User who created the record' })
      ),
      updatedBy: optionalField(
        Schema.String.annotate({ description: 'User who last updated the record' })
      ),
    }).fields,
    ...recordTimestampFields,
  }),
  [Schema.Record(Schema.String, Schema.Unknown)]
).annotate({ title: 'sovrium:open-keys' })

/** The envelope a record write echoes, ahead of what each answer adds. */
const writtenRecordFields = {
  id: Schema.String.annotate({
    description: 'Record identifier: always a string, exact beyond 2^53',
  }),
  fields: Schema.Record(Schema.String, Schema.Unknown).annotate({
    description: 'The fields of the record the writer may read',
  }),
  ...recordTimestampFields,
  createdBy: optionalField(Schema.String.annotate({ description: 'User who created the record' })),
  updatedBy: optionalField(
    Schema.String.annotate({ description: 'User who last updated the record' })
  ),
  deletedBy: optionalField(Schema.String.annotate({ description: 'User who deleted the record' })),
  /** The labels of the related records and accounts the write named, as the writer may read them. */
  _display: optionalField(displayLabelsSchema),
}

/**
 * Update record response schema
 *
 * The create echo's envelope: system fields at the root, each user field under
 * `fields` and flat at the root, as the writer may read it. A field she may not
 * read is left out of both, so the flat keys are open.
 */
export const updateRecordResponseSchema = Schema.StructWithRest(
  Schema.Struct(writtenRecordFields),
  [Schema.Record(Schema.String, Schema.Unknown)]
).annotate({ title: 'sovrium:open-keys' })

/**
 * Answer of a PATCH that wrote nothing: its body reduced to a system-protected
 * field the writer may not change, so the record is echoed as it stands. It is
 * the one PATCH answer under a `record` key and without the flat keys.
 */
export const unchangedRecordResponseSchema = Schema.Struct({
  record: Schema.Struct(writtenRecordFields).annotate({ description: 'The unchanged record' }),
})

/**
 * Delete record response schema
 */
export const deleteRecordResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'Record deleted' }),
})

/**
 * Restore record response schema
 */
export const restoreRecordResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'Record restored' }),
  record: describedRef(recordSchema, 'Restored record'),
})

// ============================================================================
// Batch Operation Schemas
// ============================================================================

/**
 * Batch create records response schema
 */
export const batchCreateRecordsResponseSchema = Schema.Struct({
  created: Schema.Finite.annotate({ description: 'Number of records created' }),
  records: optionalField(
    Schema.Array(recordSchema).annotate({
      description: 'Created records (only if returnRecords=true)',
    })
  ),
})

/**
 * Batch update records response schema
 */
export const batchUpdateRecordsResponseSchema = Schema.Struct({
  updated: Schema.Finite.annotate({ description: 'Number of records updated' }),
  records: optionalField(
    Schema.Array(recordSchema).annotate({
      description: 'Updated records (only if returnRecords=true)',
    })
  ),
})

/**
 * Batch delete records response schema
 */
export const batchDeleteRecordsResponseSchema = Schema.Struct({
  deleted: Schema.Finite.annotate({ description: 'Number of records deleted' }),
})

/**
 * Batch restore records response schema
 */
export const batchRestoreRecordsResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'Batch restore succeeded' }),
  restored: Schema.Finite.annotate({ description: 'Number of records restored' }),
})

/**
 * Upsert records response schema
 */
export const upsertRecordsResponseSchema = Schema.Struct({
  records: Schema.Array(recordSchema).annotate({ description: 'Upserted records' }),
  created: Schema.Finite.annotate({ description: 'Number of records created' }),
  updated: Schema.Finite.annotate({ description: 'Number of records updated' }),
})

// ============================================================================
// View Schemas
// ============================================================================

/**
 * A view's identifier as declared: a number stays a number, a word stays a
 * word, on the list and on the single-view read alike.
 */
const viewIdResponseSchema = Schema.Union([Schema.String, Schema.Finite]).annotate({
  description: 'View identifier, as declared (a number or a string)',
})

/**
 * Get view response schema
 * Returns view properties directly at root level
 */
export const getViewResponseSchema = Schema.Struct({
  id: viewIdResponseSchema,
  name: Schema.String.annotate({ description: 'View name' }),
  filters: optionalField(viewFilterNodeResponseSchema),
  sorts: optionalField(
    Schema.Array(
      Schema.Struct({
        field: Schema.String,
        direction: Schema.Literals(['asc', 'desc']),
      })
    ).annotate({ description: 'View sorts' })
  ),
  fields: optionalField(
    Schema.Array(Schema.String).annotate({ description: 'Visible field names' })
  ),
  groupBy: optionalField(
    Schema.Struct({
      field: Schema.String,
      direction: optionalField(Schema.Literals(['asc', 'desc'])),
    }).annotate({ description: 'Group by configuration' })
  ),
  isDefault: optionalField(
    Schema.Boolean.annotate({ description: 'Whether this is the default view' })
  ),
  section: optionalField(
    Schema.String.annotate({
      description: 'The section the view is listed under in the Views switcher, when it names one',
    })
  ),
})

/**
 * List views response schema
 *
 * The views the caller may open, as a bare array, each exactly as the
 * single-view read answers it.
 */
export const listViewsResponseSchema = Schema.Array(getViewResponseSchema).annotate({
  description: 'The views the caller may open',
})

/**
 * A ratio's answer — the two counts, both computed by the same read, and their
 * quotient as a percentage.
 *
 * `percent` is `null` when nothing matches the denominator: a share of nothing
 * is undefined, and answering `0` would read as "none of them" on a dashboard.
 */
export const aggregateRatioSchema = Schema.Struct({
  numerator: Schema.Finite.annotate({
    description: 'How many records match both filter and numerator',
  }),
  denominator: Schema.Finite.annotate({
    description: 'How many records match both filter and denominator',
  }),
  percent: Schema.NullOr(Schema.Finite).annotate({
    description: 'numerator ÷ denominator × 100; null when the denominator is 0',
  }),
}).annotate({ description: 'The two counts of a ratio and their quotient as a percentage' })

/**
 * Get view records response schema
 */
export const getViewRecordsResponseSchema = Schema.Struct({
  records: Schema.Array(recordSchema).annotate({ description: 'Records matching view' }),
  pagination: optionalField(paginationSchema.annotate({ description: 'Pagination metadata' })),
  aggregations: optionalField(
    aggregationsSchema.annotate({
      description: 'Totals over the rows the view returns, when `aggregate` was requested',
    })
  ),
  // The view's own `groupBy`, applied by this route: one entry per group at every level.
  groups: listRecordsResponseSchema.fields.groups,
  days: listRecordsResponseSchema.fields.days,
  ratio: optionalField(
    aggregateRatioSchema.annotate({
      description:
        'The two counts of a ratio over every row the view returns, when `numerator` and `denominator` were sent',
    })
  ),
})

/**
 * View records answer when a row rule admits the caller no row: the page a read
 * over no row gives, with every key the request asked for.
 */
export const emptyViewRecordsResponseSchema = Schema.Struct({
  records: Schema.Tuple([]).annotate({ description: 'Always empty' }),
  pagination: emptyPagePaginationSchema,
  aggregations: getViewRecordsResponseSchema.fields.aggregations,
  groups: getViewRecordsResponseSchema.fields.groups,
  ratio: getViewRecordsResponseSchema.fields.ratio,
})

/**
 * `POST /api/internal/tables/retention-due`: the rows one sweep deleted, per table.
 */
export const tableRetentionResponseSchema = Schema.Struct({
  deleted: Schema.Record(Schema.String, Schema.Int).annotate({
    description: 'How many rows the sweep deleted, by table name',
  }),
})

// ============================================================================
// Permission Schemas
// ============================================================================

/**
 * Table permission schema
 */
export const tablePermissionSchema = Schema.Struct({
  read: Schema.Boolean.annotate({ description: 'Can read records' }),
  create: Schema.Boolean.annotate({ description: 'Can create records' }),
  update: Schema.Boolean.annotate({ description: 'Can update records' }),
  delete: Schema.Boolean.annotate({ description: 'Can delete records' }),
  manage: Schema.Boolean.annotate({ description: 'Can manage table schema' }),
}).annotate({ identifier: 'TablePermission' })

/**
 * Field permission schema
 */
export const fieldPermissionSchema = Schema.Struct({
  read: Schema.Boolean.annotate({ description: 'Can read field' }),
  write: Schema.Boolean.annotate({ description: 'Can write field' }),
}).annotate({ identifier: 'FieldPermission' })

/**
 * Get table permissions response schema
 */
export const getTablePermissionsResponseSchema = Schema.Struct({
  table: Schema.Struct({
    read: Schema.Boolean.annotate({ description: 'Can read records' }),
    create: Schema.Boolean.annotate({ description: 'Can create records' }),
    update: Schema.Boolean.annotate({ description: 'Can update records' }),
    delete: Schema.Boolean.annotate({ description: 'Can delete records' }),
  }).annotate({ description: 'Table-level permissions' }),
  fields: Schema.Record(Schema.String, fieldPermissionSchema).annotate({
    description: 'Field-level permissions',
  }),
})

// ============================================================================
// TypeScript Types
// ============================================================================

export type BaseField = typeof baseFieldSchema.Type
export type FieldValue = typeof fieldValueSchema.Type
export type Table = typeof tableSchema.Type
export type TableSummary = typeof tableSummarySchema.Type
export type Record = typeof recordSchema.Type
export type TablePermission = typeof tablePermissionSchema.Type
export type ListTablesResponse = typeof listTablesResponseSchema.Type
export type GetTableResponse = typeof getTableResponseSchema.Type
export type ListRecordsResponse = typeof listRecordsResponseSchema.Type
export type GetRecordResponse = typeof getRecordResponseSchema.Type
export type RestoreRecordResponse = typeof restoreRecordResponseSchema.Type
export type BatchRestoreRecordsResponse = typeof batchRestoreRecordsResponseSchema.Type
