/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { EmailCategorySchema } from './send-headers'

/**
 * Email Unsuppress Action (type: email, operator: unsuppress)
 *
 * Takes an address off the suppression list `email/suppress` and the one-click
 * unsubscribe link write to: a member who left a list by mistake, or who asks
 * to receive it again. With `category`, only that category's entry is lifted;
 * without it, every entry of the address. An entry recorded for a bounce or a
 * complaint is lifted only with `force: true`. `validate` refuses the step
 * wherever it refuses `email/suppress`: a stranger must not be able to put
 * someone back on a list.
 */
export const EmailUnsuppressActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('email').pipe(
    Schema.annotate({
      description: "Constant value 'email' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('unsuppress').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'email' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    address: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          "The address to mail again ('{{trigger.data.email}}'). Compared without case. A value that is not exactly one address fails the step.",
      })
    ),
    category: Schema.optional(
      EmailCategorySchema.pipe(
        Schema.annotate({
          description:
            'The one category to put the address back on. Without it, every entry of the address is lifted, including one that stops every category.',
        })
      )
    ),
    force: Schema.optional(
      Schema.Boolean.pipe(
        Schema.annotate({
          description:
            "Also lift an entry recorded for a 'bounce' or a 'complaint'. Without it, such an entry is kept, nothing is lifted and the step fails naming the reason: mailing that address again can harm the sender's reputation.",
          defaultNote: 'false',
        })
      )
    ),
  }).annotate({
    description:
      'The address to put back on a list, for which category, and whether to lift a bounce or complaint.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'EmailUnsuppressAction',
    title: 'Email Unsuppress Action',
    description:
      'Put an address back on a list: take it off the suppression list later bulk sends consult, for one category or every one',
  })
)

/** @public */
export type EmailUnsuppressAction = Schema.Schema.Type<typeof EmailUnsuppressActionSchema>
