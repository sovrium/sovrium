/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'

/**
 * AI Extract Action (type: ai, operator: extract)
 *
 * Extract structured data from text using a language model.
 * The output conforms to the provided JSON Schema shape.
 */
export const AiExtractActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('ai').pipe(
    Schema.annotate({
      description: "Constant value 'ai' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('extract').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'ai' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    /** Text to extract from */
    input: TemplateStringSchema.pipe(
      Schema.annotate({
        description: 'Text input to extract data from (supports template variables)',
      })
    ),

    /** JSON Schema describing the expected output shape */
    schema: Schema.Record(Schema.String, Schema.Unknown).pipe(
      Schema.annotate({
        description:
          'JSON Schema object describing the extraction output, sent to the provider unchanged: `type: object`, its `properties` and the `required` ones; a list is `type: array` with `items`. Example: { "type": "object", "properties": { "name": { "type": "string" }, "age": { "type": "number" } }, "required": ["name"] }. The step output is the extracted object itself, read as `{{steps.<name>.<field>}}`',
      })
    ),

    /** Instruction prepended to the extraction request */
    prompt: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description:
            'Optional instruction prepended to the input + schema sent to the model (supports template variables)',
        })
      )
    ),

    /** System prompt */
    systemPrompt: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description: 'System prompt to set model behavior and context',
        })
      )
    ),

    /** Connection name for API authentication */
    connection: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description: 'Connection name for API auth (must reference app.connections[])',
        }),
        Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/))
      )
    ),
  }).annotate({
    description:
      "What to extract from and the shape to extract into. The model is the operator's `AI_MODEL`.",
  }),
}).pipe(
  Schema.annotate({
    identifier: 'AiExtractAction',
    title: 'AI Extract Action',
    description: 'Extract structured data from text using a language model and JSON Schema',
  })
)

/** @public */
export type AiExtractAction = Schema.Schema.Type<typeof AiExtractActionSchema>
