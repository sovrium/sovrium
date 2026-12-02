/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { DataAggregateActionSchema } from './aggregate'
import { DataBuildXmlActionSchema } from './build-xml'
import { DataCompareActionSchema } from './compare'
import { DataDeduplicateActionSchema } from './deduplicate'
import { DataLimitActionSchema } from './limit'
import { DataLineItemsActionSchema } from './line-items'
import { DataLookupActionSchema } from './lookup'
import { DataMergeActionSchema } from './merge'
import { DataParseCsvActionSchema } from './parse-csv'
import { DataParseXmlActionSchema } from './parse-xml'
import { DataSetActionSchema } from './set'
import { DataSortActionSchema } from './sort'
import { DataSplitActionSchema } from './split'
import { DataSplitOutActionSchema } from './split-out'

/**
 * Data Action — union of all data transformation operators
 */
export const DataActionSchema = Schema.Union([
  DataSetActionSchema,
  DataAggregateActionSchema,
  DataSortActionSchema,
  DataLimitActionSchema,
  DataDeduplicateActionSchema,
  DataMergeActionSchema,
  DataSplitActionSchema,
  DataCompareActionSchema,
  DataLookupActionSchema,
  DataParseXmlActionSchema,
  DataBuildXmlActionSchema,
  DataParseCsvActionSchema,
  DataSplitOutActionSchema,
  DataLineItemsActionSchema,
]).pipe(
  Schema.annotate({
    identifier: 'DataAction',
    title: 'Data Action',
    description:
      'Data transformation operations: set fields, aggregate, sort, limit, deduplicate, merge, split, compare, lookup, parse and build XML, parse CSV, split out and zip line items',
  })
)

/** @public */
export type DataAction = Schema.Schema.Type<typeof DataActionSchema>
