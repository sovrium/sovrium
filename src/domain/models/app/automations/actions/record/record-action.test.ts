/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RecordAggregateActionSchema } from './aggregate'
import { RecordBatchCreateActionSchema } from './batch-create'
import { RecordBatchDeleteActionSchema } from './batch-delete'
import { RecordBatchUpdateActionSchema } from './batch-update'
import { RecordBatchUpsertActionSchema } from './batch-upsert'
import { RecordCreateActionSchema } from './create'
import { RecordDeleteActionSchema } from './delete'
import { RecordListActionSchema } from './list'
import { RecordReadActionSchema } from './read'
import { RecordActionSchema } from './record-action'
import { RecordUpdateActionSchema } from './update'
import { RecordUpsertActionSchema } from './upsert'

describe('RecordActionSchema', () => {
  test('should union exactly the declared record operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = RecordActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(11)
    expect(arms[0]).toBe(RecordCreateActionSchema.ast)
    expect(arms[1]).toBe(RecordReadActionSchema.ast)
    expect(arms[2]).toBe(RecordListActionSchema.ast)
    expect(arms[3]).toBe(RecordUpdateActionSchema.ast)
    expect(arms[4]).toBe(RecordDeleteActionSchema.ast)
    expect(arms[5]).toBe(RecordUpsertActionSchema.ast)
    expect(arms[6]).toBe(RecordBatchCreateActionSchema.ast)
    expect(arms[7]).toBe(RecordBatchUpdateActionSchema.ast)
    expect(arms[8]).toBe(RecordBatchDeleteActionSchema.ast)
    expect(arms[9]).toBe(RecordBatchUpsertActionSchema.ast)
    expect(arms[10]).toBe(RecordAggregateActionSchema.ast)
  })
})
