/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AiAgentActionSchema } from './agent'
import { AiActionSchema } from './ai-action'
import { AiClassifyActionSchema } from './classify'
import { AiExtractActionSchema } from './extract'
import { AiGenerateActionSchema } from './generate'
import { AiTranscribeActionSchema } from './transcribe'
import { AiTranslateActionSchema } from './translate'

describe('AiActionSchema', () => {
  test('should union exactly the declared ai operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = AiActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(6)
    expect(arms[0]).toBe(AiGenerateActionSchema.ast)
    expect(arms[1]).toBe(AiClassifyActionSchema.ast)
    expect(arms[2]).toBe(AiExtractActionSchema.ast)
    expect(arms[3]).toBe(AiTranscribeActionSchema.ast)
    expect(arms[4]).toBe(AiAgentActionSchema.ast)
    expect(arms[5]).toBe(AiTranslateActionSchema.ast)
  })
})
