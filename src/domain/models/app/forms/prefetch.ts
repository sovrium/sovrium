/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * One record fetched when the form opens, to fill several questions: the
 * signed-in respondent's own row of a table, found by one column equal to a
 * property of her account, and read with her own rights.
 */
export const FormPrefetchRecordSchema = Schema.Struct({
  table: Schema.String.annotate({
    description: 'The table the record is read from. Read with the respondent’s own rights.',
    examples: ['members'],
  }).pipe(Schema.check(Schema.isMinLength(1))),
  match: Schema.Record(
    Schema.String,
    Schema.String.pipe(
      Schema.check(
        Schema.isPattern(/^\$user\.[a-zA-Z_][a-zA-Z0-9_]*$/, {
          message: 'A prefetch is matched on a property of the signed-in account: $user.<prop>',
        })
      )
    )
  )
    .annotate({
      description:
        'One column of the table and the property of the signed-in account it must equal, e.g. `{ email: $user.email }`. Only `$user.<prop>`: a value typed in the address would let anyone read another person’s record.',
      examples: [{ email: '$user.email' }],
    })
    .pipe(
      Schema.check(
        Schema.makeFilter((match) =>
          Object.keys(match).length === 1 ? true : 'A prefetch matches on exactly one column'
        )
      )
    ),
  fields: Schema.Record(Schema.String, Schema.String)
    .annotate({
      description:
        'Each question filled and the column of the fetched record it takes its value from, e.g. `{ phone: phone, company: company_name }`. A value the question does not offer is left out.',
      examples: [{ phone: 'phone', company: 'company_name' }],
    })
    .pipe(
      Schema.check(
        Schema.makeFilter((fields) => {
          const count = Object.keys(fields).length
          return count >= 1 && count <= 50 ? true : 'A prefetch fills from 1 to 50 questions'
        })
      )
    ),
}).annotate({
  identifier: 'FormPrefetchRecord',
  title: 'Form Prefetch Record',
  description:
    'The signed-in respondent’s own record, found by one column equal to a property of her account, filling several questions when the form opens.',
})

/** @public */
export type FormPrefetchRecord = Schema.Schema.Type<typeof FormPrefetchRecordSchema>

/**
 * A list of the signed-in respondent's own earlier submissions of this form,
 * one of which she may choose to start a new submission from its answers.
 */
export const FormPrefetchEarlierSubmissionSchema = Schema.Struct({
  limit: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description: 'How many of her newest earlier submissions are listed, from 1 to 20.',
        defaultNote: '5',
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(20))
    )
  ),
  labelField: Schema.optional(
    Schema.String.annotate({
      description:
        'The question whose answer names each earlier submission in the list, beside its date. Without it, the date alone.',
    }).pipe(Schema.check(Schema.isMinLength(1)))
  ),
}).annotate({
  identifier: 'FormPrefetchEarlierSubmission',
  title: 'Form Prefetch Earlier Submission',
  description:
    'Lists the signed-in respondent’s own earlier submissions of this form; choosing one fills a new submission with its answers.',
})

/** @public */
export type FormPrefetchEarlierSubmission = Schema.Schema.Type<
  typeof FormPrefetchEarlierSubmissionSchema
>

/**
 * Values fetched for a signed-in respondent when the form opens: her own
 * record, or one of her own earlier submissions of the form. Both are
 * defaults she may change, never an edit of what they came from.
 */
export const FormPrefetchSchema = Schema.Struct({
  record: Schema.optional(FormPrefetchRecordSchema),
  earlierSubmission: Schema.optional(FormPrefetchEarlierSubmissionSchema),
})
  .annotate({
    identifier: 'FormPrefetch',
    title: 'Form Prefetch',
    description:
      'Fills a signed-in respondent’s form when it opens, from her own record of a table or from one of her own earlier submissions. The values are defaults she may change; submitting files a new submission.',
  })
  .pipe(
    Schema.check(
      Schema.makeFilter((prefetch) =>
        prefetch.record !== undefined || prefetch.earlierSubmission !== undefined
          ? true
          : 'prefetch needs a record, an earlierSubmission, or both'
      )
    )
  )

/** @public */
export type FormPrefetch = Schema.Schema.Type<typeof FormPrefetchSchema>
