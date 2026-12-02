/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * How translations of this app are written: the one place the AI translation
 * step of an automation and the author's own AI client both read, so a record
 * and a page are translated with the same words, register and tone.
 *
 * It configures no translation by itself and sends nothing anywhere: it is
 * read when an `ai` step with the `translate` operator runs, and by
 * `sovrium translations check`. Language codes used as keys below are checked
 * against `languages.supported` by the app's load-time validation.
 */

const FormalitySchema = Schema.Literals(['formal', 'informal']).pipe(
  Schema.annotate({
    identifier: 'TranslationFormality',
    title: 'Translation Formality',
    description:
      'The register a translation addresses its reader in: `formal` (vous, Sie, usted) or `informal` (tu, du, tú).',
  })
)

const GlossaryEntrySchema = Schema.Struct({
  term: Schema.String.pipe(
    Schema.annotate({
      description:
        'The word or phrase as it is written in the source language. Matched whole, ignoring case.',
      examples: ['workspace'],
    }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(100))
  ),
  translations: Schema.Record(Schema.String, Schema.String).pipe(
    Schema.annotate({
      description:
        'The required translation of the term in each target language, keyed by a language code of `languages.supported`.',
      examples: [{ fr: 'espace de travail', de: 'Arbeitsbereich' }],
    })
  ),
  note: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'What the term means here, given to the translator beside it: "the product area, never a desk".',
      }),
      Schema.check(Schema.isMaxLength(300))
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'TranslationGlossaryEntry',
    title: 'Glossary Entry',
    description: 'A term and the translation it must always take.',
  })
)

export const TranslationSettingsSchema = Schema.Struct({
  tone: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'The voice translations keep, in a sentence or two given to the translator: "Warm and direct; short sentences; no jargon".',
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(500))
    )
  ),
  formality: Schema.optional(
    Schema.Union([FormalitySchema, Schema.Record(Schema.String, FormalitySchema)]).pipe(
      Schema.annotate({
        description:
          'The register of every translation, or one per target language keyed by its code (`{ de: formal, fr: informal }`). A language not named keeps the translator’s own choice.',
      })
    )
  ),
  glossary: Schema.optional(
    Schema.Array(GlossaryEntrySchema).pipe(
      Schema.annotate({
        description:
          'Terms that must always be translated the same way. A translation that does not use a glossary term’s translation where the source uses the term is not written.',
      }),
      Schema.check(Schema.isMaxLength(500))
    )
  ),
  exclude: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({ description: 'A term never translated, matched exactly.' }),
        Schema.check(Schema.isMinLength(1), Schema.isMaxLength(100))
      )
    ).pipe(
      Schema.annotate({
        description:
          'Terms kept exactly as written in every language: brand and product names, codes. A translation that changes one is not written.',
        examples: [['Sovrium', 'Linen & Co']],
      }),
      Schema.check(Schema.isMaxLength(200))
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'TranslationSettings',
    title: 'Translation Settings',
    description:
      'How translations of this app are written, read alike by the AI translation step of an automation and by the author’s own AI client: a tone, a formality, a glossary and terms never translated. It sends nothing anywhere by itself.',
  })
)

/** @public */
export type TranslationSettings = Schema.Schema.Type<typeof TranslationSettingsSchema>
