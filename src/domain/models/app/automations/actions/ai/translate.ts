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
 * A language code of `languages.supported`, written as two lowercase letters.
 * A factory, so each use carries its own description ahead of the check.
 */
const languageCode = (description: string) =>
  Schema.String.pipe(
    Schema.annotate({ description, examples: ['fr'] }),
    Schema.check(
      Schema.isPattern(/^[a-z]{2}$/, {
        message: 'Language code must be 2 lowercase letters (ISO 639-1 format, e.g., en, fr, es)',
      })
    )
  )

/**
 * AI Translate Action (type: ai, operator: translate)
 *
 * Translates the translatable fields of one record into the app's other
 * languages, following `languages.translation` (tone, formality, glossary,
 * terms never translated). A language a person wrote is kept unless
 * `replace: all`; a translation this step wrote is reused while its source
 * text and the settings are unchanged, so an unchanged record costs no call.
 */
export const AiTranslateActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('ai').pipe(
    Schema.annotate({
      description: "Constant value 'ai' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('translate').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'ai' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    // No `provider`, no `connection` and no `model`: the step's provider is the
    // instance's, chosen by the provider precedence resolver, and its model is
    // the operator's `AI_MODEL`, so a prop naming either would promise a choice
    // the step never makes.
    table: Schema.String.pipe(
      Schema.annotate({
        description: 'The table whose record is translated, by name.',
        examples: ['products'],
      }),
      Schema.check(Schema.isMinLength(1))
    ),

    record: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          'The id of the record translated, usually from the trigger: `{{trigger.data.record.id}}`.',
        examples: ['{{trigger.data.record.id}}'],
      })
    ),

    fields: Schema.optional(
      Schema.Array(Schema.String.check(Schema.isMinLength(1))).pipe(
        Schema.annotate({
          description:
            'The translatable fields translated, by name. Left out, every translatable field of the table.',
          examples: [['name', 'description']],
        }),
        Schema.check(Schema.isMinLength(1))
      )
    ),

    from: Schema.optional(
      languageCode(
        'The language translated from. Left out, the app’s default language (`languages.default`).'
      )
    ),

    to: Schema.optional(
      Schema.Array(
        languageCode('A language translated into, declared in `languages.supported`.')
      ).pipe(
        Schema.annotate({
          description:
            'The languages translated into. Left out, every language of `languages.supported` but the one translated from.',
          examples: [['fr', 'de']],
        }),
        Schema.check(Schema.isMinLength(1))
      )
    ),

    replace: Schema.optional(
      Schema.Literals(['own', 'all']).pipe(
        Schema.annotate({
          description:
            '`own` (the default) writes a language that is empty, or that this step wrote from a source text or settings that have since changed; a value a person wrote is kept. `all` also replaces a value a person wrote; a translation this step wrote is still reused while its source text and settings are unchanged.',
        })
      )
    ),

    maxCharacters: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          description:
            'The most source characters one run sends to the provider, every field and language counted (1-200000, default 20000). A field that would pass the limit is not sent and is reported as skipped.',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 200_000 }))
      )
    ),
  }).annotate({
    description:
      "Which record and fields are translated, from and into which languages, and what may be replaced. The model is the operator's `AI_MODEL`.",
  }),
}).pipe(
  Schema.annotate({
    identifier: 'AiTranslateAction',
    title: 'AI Translate Action',
    description:
      "Translate a record's translatable fields into the app's other languages, following the app's translation settings",
  })
)

/** @public */
export type AiTranslateAction = Schema.Schema.Type<typeof AiTranslateActionSchema>
