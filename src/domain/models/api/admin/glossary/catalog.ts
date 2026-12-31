/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * API contract for `GET /api/admin/glossary`: the operator's read of the words and
 * rules an app's glossary declares, the vocabulary its owner's assistant writes in.
 *
 * ─── AUTHORISATION ──────────────────────────────────────────────────────────
 *
 * The same introspection invariant as the decisions register: reading the running
 * configuration is observability, changing it is authoring. There is no request
 * schema because there is nothing to write to; a word is changed in the
 * configuration, by the owner or the owner's assistant.
 *
 * ─── WHY THE ENTRY IS FLAT ──────────────────────────────────────────────────
 *
 * A console column binds one flat field. So an entry carries `text` (the word or
 * the rule, whichever it is) and `standsFor` (what it points at, already said in
 * the app's own labels, such as `Clients` or `Invoices › Due date`) rather than
 * the configuration's five pointer keys. The server resolves the label; the
 * console never joins it.
 *
 * ─── WHY THE ORDER IS THE DECLARED ORDER ────────────────────────────────────
 *
 * The glossary is returned as the configuration states it. Ordering is a reading
 * choice that belongs to the surface that makes it.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/** One word or one rule of the glossary, on the wire. */
export const glossaryEntrySchema = Schema.Struct({
  /** Whether the entry is a word of the business or a rule it states */
  kind: Schema.Literals(['term', 'rule']).annotate({
    description: 'Whether the entry is a word of the business or a rule it states',
  }),
  /** The word, or the rule's sentence, exactly as declared */
  text: Schema.String.annotate({
    description: "The word, or the rule's sentence, exactly as declared",
  }),
  /** What the word means to the business, when the entry says */
  meaning: optionalField(
    Schema.String.annotate({ description: 'What the word means to the business' })
  ),
  /** What in the app the entry stands for or is about, in the app's own labels */
  standsFor: optionalField(
    Schema.String.annotate({
      description:
        "What in the app the entry stands for or is about, in the app's own labels, such as Clients or Invoices › Due date",
    })
  ),
  /** Words the business never uses for this, empty when none */
  avoid: Schema.Array(Schema.String).annotate({
    description: 'Words the business never uses for this, empty when none',
  }),
}).annotate({
  identifier: 'AdminGlossaryEntry',
  title: 'Glossary Entry',
  description: "One word or one rule of an app's glossary",
})

/** @public */
export type AdminGlossaryEntry = typeof glossaryEntrySchema.Type

/**
 * The glossary plus its counts, flat.
 *
 * An app declaring no glossary answers 200 with an empty list and zero counts,
 * never 404: the console's empty state is drawn from this body.
 */
export const glossaryCatalogResponseSchema = Schema.Struct({
  /** Every declared entry, in the order the configuration states them */
  entries: Schema.Array(glossaryEntrySchema).annotate({
    description: 'Every declared entry, in the order the configuration states them',
  }),
  /** How many entries the glossary holds */
  total: Schema.Finite.annotate({ description: 'How many entries the glossary holds' }),
  /** How many of them are words */
  terms: Schema.Finite.annotate({ description: 'How many of them are words' }),
  /** How many of them are rules */
  rules: Schema.Finite.annotate({ description: 'How many of them are rules' }),
}).annotate({
  identifier: 'AdminGlossaryCatalogResponse',
  title: 'Glossary Catalog Response',
  description:
    "The words and rules an app's glossary declares, in declared order, with flat counts per kind",
})

/** @public */
export type AdminGlossaryCatalogResponse = typeof glossaryCatalogResponseSchema.Type
