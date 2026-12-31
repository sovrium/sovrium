/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `app.glossary[]` — the business's own words, recorded beside the app.
 *
 * A person says "we call them customers, not clients", or "a job is a booking
 * of three hours or more". The screens can carry one of those facts (a label),
 * never the rest: the word the owner uses when it is not the one on screen, a
 * word the business refuses, what a word means here. The glossary is where
 * they live, so any AI reading the app answers in the person's words and
 * finds things by them.
 *
 * ─── TARGETS ARE STORED NAMES ──────────────────────────────────────────────
 *
 * `table`, `field`, `page` and `role` name what the term stands for by the
 * name the config stores, never by a label. A label changes with every
 * rename; a stored name does not, so renaming a thing never breaks a term.
 *
 * ─── NOTHING AT RUNTIME READS IT ───────────────────────────────────────────
 *
 * No page, route, permission or query reads the glossary: it changes what an
 * AI understands, never what a person using the app sees.
 *
 * The cross-references (a target the app does not have, a duplicate term, a
 * role in an app nobody signs in to) are checked against the whole app, not
 * here: this file is the shape.
 */

import { Schema } from 'effect'

/** The longest word or phrase a term or an avoided word may be. */
export const GLOSSARY_WORD_MAX_LENGTH = 60

/** The longest meaning an entry may carry: a sentence or two, never a page. */
export const GLOSSARY_MEANING_MAX_LENGTH = 280

/** The most words one entry may say the business avoids. */
export const GLOSSARY_AVOID_MAX_ITEMS = 10

/** A stored name the term points at: a table, a field, a page or form, or a role. */
const storedName = (description: string, example: string) =>
  Schema.String.pipe(
    Schema.annotate({ description, examples: [example] }),
    Schema.check(Schema.isMinLength(1))
  )

/** One word or short phrase, as the business says it. */
const businessWord = (description: string, example: string) =>
  Schema.String.pipe(
    Schema.annotate({ description, examples: [example] }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(GLOSSARY_WORD_MAX_LENGTH))
  )

/**
 * One entry: the business's word, what it means, what in the app it names,
 * and the words the business does not use for it.
 */
export const GlossaryTermSchema = Schema.Struct({
  term: businessWord(
    'The word the business uses, as it says it. Unique in the glossary, case and singular or plural ignored',
    'Customer'
  ),
  meaning: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description: 'What the word means for this business, in a sentence or two',
        examples: ['Someone who has bought from us at least once'],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(GLOSSARY_MEANING_MAX_LENGTH))
    )
  ),
  table: Schema.optional(
    storedName(
      'The kind of thing the word stands for, by its stored table name. With field, the detail of that table it stands for',
      'clients'
    )
  ),
  field: Schema.optional(
    storedName(
      'The detail the word stands for, by its stored field name in table. Needs table',
      'due_date'
    )
  ),
  page: Schema.optional(
    storedName('The page or form the word stands for, by its name', 'invoices')
  ),
  role: Schema.optional(
    storedName(
      'The role the word stands for, by its name. Needs an app people sign in to',
      'manager'
    )
  ),
  avoid: Schema.optional(
    Schema.Array(businessWord('One word the business does not use for this', 'client')).pipe(
      Schema.annotate({
        description:
          'Words the business does not use for this. An AI answers with the term instead, and finds the term by these words too',
        examples: [['client', 'buyer']],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(GLOSSARY_AVOID_MAX_ITEMS))
    )
  ),
  rule: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Never beside term: an entry is a word or a rule. Write the rule as an entry of its own',
      })
    )
  ),
}).annotate({
  identifier: 'GlossaryTerm',
  title: 'Glossary Term',
  description:
    'One word of the business: the term, what it means, what in the app it names (a table, a field of it, a page or a role, by stored name; at most one), and the words not used for it',
})

/** @public */
export type GlossaryTerm = Schema.Schema.Type<typeof GlossaryTermSchema>

/** The longest rule an entry may state: one sentence the business says, never a policy. */
export const GLOSSARY_RULE_MAX_LENGTH = 280

/**
 * A rule the business states in passing ("we never send an invoice on a
 * Sunday"), and what it is about when it is about one thing. It changes what
 * an AI understands, never what the app does: no automation or permission
 * reads it.
 */
export const GlossaryRuleSchema = Schema.Struct({
  rule: Schema.String.pipe(
    Schema.annotate({
      description: 'The rule, as the business says it, in one sentence',
      examples: ['We never send an invoice on a Sunday'],
    }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(GLOSSARY_RULE_MAX_LENGTH))
  ),
  table: Schema.optional(
    storedName(
      'The kind of thing the rule is about, by its stored table name. With field, the detail of that table',
      'invoices'
    )
  ),
  field: Schema.optional(
    storedName(
      'The detail the rule is about, by its stored field name in table. Needs table',
      'due_date'
    )
  ),
  page: Schema.optional(storedName('The page or form the rule is about, by its name', 'invoices')),
  role: Schema.optional(
    storedName('The role the rule is about, by its name. Needs an app people sign in to', 'manager')
  ),
}).annotate({
  identifier: 'GlossaryRule',
  title: 'Glossary Rule',
  description:
    'One rule of the business, in a sentence, and what in the app it is about (a table, a field of it, a page or a role, by stored name; at most one; none when it is about nothing in particular)',
})

/** @public */
export type GlossaryRule = Schema.Schema.Type<typeof GlossaryRuleSchema>

/** One entry: a word of the business or a rule it states, never both. */
export const GlossaryEntrySchema = Schema.Union([GlossaryTermSchema, GlossaryRuleSchema]).annotate({
  identifier: 'GlossaryEntry',
  title: 'Glossary Entry',
  description: 'A word of the business (term) or a rule it states (rule): exactly one of the two',
})

/** @public */
export type GlossaryEntry = Schema.Schema.Type<typeof GlossaryEntrySchema>

/** The business's vocabulary and rules, in the order the config states them. */
export const GlossarySchema = Schema.Array(GlossaryEntrySchema).annotate({
  identifier: 'Glossary',
  title: 'Glossary',
  description:
    "The business's own words and rules: what it calls things, what they mean, the words it does not use, and the rules it states. Read by AI assistants; never changes what the app shows",
})

/** @public */
export type Glossary = Schema.Schema.Type<typeof GlossarySchema>
