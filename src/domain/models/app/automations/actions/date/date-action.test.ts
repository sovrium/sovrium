/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DateAddActionSchema } from './add'
import { DateActionSchema } from './date-action'
import { DateDiffActionSchema } from './diff'
import { DateEndOfActionSchema } from './end-of'
import { DateFormatActionSchema } from './format'
import { DateNowActionSchema } from './now'
import { DateParseActionSchema } from './parse'
import { DateStartOfActionSchema } from './start-of'
import { DateSubtractActionSchema } from './subtract'

describe('DateActionSchema', () => {
  test('should union exactly the declared date operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = DateActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(8)
    expect(arms[0]).toBe(DateFormatActionSchema.ast)
    expect(arms[1]).toBe(DateParseActionSchema.ast)
    expect(arms[2]).toBe(DateAddActionSchema.ast)
    expect(arms[3]).toBe(DateSubtractActionSchema.ast)
    expect(arms[4]).toBe(DateDiffActionSchema.ast)
    expect(arms[5]).toBe(DateStartOfActionSchema.ast)
    expect(arms[6]).toBe(DateEndOfActionSchema.ast)
    expect(arms[7]).toBe(DateNowActionSchema.ast)
  })
})
