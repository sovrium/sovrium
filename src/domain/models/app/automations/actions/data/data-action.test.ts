/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DataAggregateActionSchema } from './aggregate'
import { DataBuildXmlActionSchema } from './build-xml'
import { DataCompareActionSchema } from './compare'
import { DataActionSchema } from './data-action'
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

describe('DataActionSchema', () => {
  test('should union exactly the declared data operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = DataActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(14)
    expect(arms[0]).toBe(DataSetActionSchema.ast)
    expect(arms[1]).toBe(DataAggregateActionSchema.ast)
    expect(arms[2]).toBe(DataSortActionSchema.ast)
    expect(arms[3]).toBe(DataLimitActionSchema.ast)
    expect(arms[4]).toBe(DataDeduplicateActionSchema.ast)
    expect(arms[5]).toBe(DataMergeActionSchema.ast)
    expect(arms[6]).toBe(DataSplitActionSchema.ast)
    expect(arms[7]).toBe(DataCompareActionSchema.ast)
    expect(arms[8]).toBe(DataLookupActionSchema.ast)
    expect(arms[9]).toBe(DataParseXmlActionSchema.ast)
    expect(arms[10]).toBe(DataBuildXmlActionSchema.ast)
    expect(arms[11]).toBe(DataParseCsvActionSchema.ast)
    expect(arms[12]).toBe(DataSplitOutActionSchema.ast)
    expect(arms[13]).toBe(DataLineItemsActionSchema.ast)
  })
})
