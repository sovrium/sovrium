/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answer of `sovrium check <path> --as <who>`: what one person may do with
 * each kind of thing of the app, read from the configuration with the same
 * permission code the running app applies.
 *
 * Sized for the smallest assistant: a `summary` of at most 500 bytes that
 * answers the question, and a window of kinds of thing that keeps the whole
 * answer under 4,096 bytes, with the true `total` beside it.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/** The most bytes the opening sentence may take. */
export const ACCESS_CHECK_SUMMARY_MAX_BYTES = 500

/** The most bytes the whole answer may take, in its JSON form. */
export const ACCESS_CHECK_ANSWER_MAX_BYTES = 4096

/** Who the check is made as: a role the app has, or a visitor who is not signed in. */
export const ACCESS_CHECK_ANYONE = 'anyone'

const plainWords = (description: string) => Schema.String.annotate({ description })

/** What one person may do with one kind of thing. */
export const AccessCheckTableSchema = Schema.Struct({
  name: plainWords('The kind of thing, as the app shows it.').check(Schema.isMinLength(1)),
  hidden: Schema.Boolean.annotate({
    description:
      'true when this person cannot see these records at all: asking for them, they are told they are not found.',
  }),
  read: Schema.Boolean.annotate({ description: 'Whether this person can see these records.' }),
  create: Schema.Boolean.annotate({ description: 'Whether this person can add one.' }),
  update: Schema.Boolean.annotate({ description: 'Whether this person can change one.' }),
  delete: Schema.Boolean.annotate({ description: 'Whether this person can delete one.' }),
  someRecords: optionalField(
    plainWords(
      'Present when a rule lets this person see only some of these records: that rule, in plain words.'
    )
  ),
  hiddenDetails: Schema.Array(plainWords('One detail, as the app shows it.')).annotate({
    description: 'The details this person cannot read. Empty when every detail is readable.',
  }),
  readOnlyDetails: Schema.Array(plainWords('One detail, as the app shows it.')).annotate({
    description: 'The details this person can read but not change.',
  }),
  because: Schema.Array(plainWords('One rule, in plain words.')).annotate({
    description:
      'The rules of the configuration that decided, in plain words, e.g. "only admin may read Salary".',
  }),
}).annotate({
  identifier: 'AccessCheckTable',
  description: 'What one person may do with one kind of thing.',
})

/** @public */
export type AccessCheckTable = Schema.Schema.Type<typeof AccessCheckTableSchema>

/** The whole answer. */
export const AccessCheckAnswerSchema = Schema.Struct({
  as: plainWords(
    'Who the check was made as: a role the app has, or "anyone" for a visitor who is not signed in.'
  ).check(Schema.isMinLength(1)),
  summary: plainWords(
    'One plain sentence answering the question, at most 500 bytes. Read it to the person.'
  ),
  tables: Schema.Array(AccessCheckTableSchema).annotate({
    description:
      'The kinds of thing answered, as many as fit the answer. Ask with --about for one that was left out.',
  }),
  total: Schema.Int.annotate({
    description: 'How many kinds of thing the question covered, whether or not all fit.',
  }).check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({
  identifier: 'AccessCheckAnswer',
  description: 'What one person may do with each kind of thing of the app.',
})

/** @public */
export type AccessCheckAnswer = Schema.Schema.Type<typeof AccessCheckAnswerSchema>
