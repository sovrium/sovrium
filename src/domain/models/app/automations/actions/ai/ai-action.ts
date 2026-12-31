/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { AiAgentActionSchema } from './agent'
import { AiClassifyActionSchema } from './classify'
import { AiExtractActionSchema } from './extract'
import { AiGenerateActionSchema } from './generate'
import { AiTranscribeActionSchema } from './transcribe'
import { AiTranslateActionSchema } from './translate'

/**
 * AI Action — union of all AI/LLM operators
 */
export const AiActionSchema = Schema.Union([
  AiGenerateActionSchema,
  AiClassifyActionSchema,
  AiExtractActionSchema,
  AiTranscribeActionSchema,
  AiAgentActionSchema,
  AiTranslateActionSchema,
]).pipe(
  Schema.annotate({
    identifier: 'AiAction',
    title: 'AI Action',
    description:
      'AI operations: text generation, classification, structured extraction, audio transcription, agent task delegation, and record translation',
  })
)

/** @public */
export type AiAction = Schema.Schema.Type<typeof AiActionSchema>
