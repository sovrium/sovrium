/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { BaseFieldSchema } from '../base-field'

/**
 * Who a `user` field may name: the accounts whose role is one of `roles`.
 *
 * A business rule ("only engineers lead a project"), so it lives on the field
 * and binds every road a record is written by, not only the picker: the
 * directory narrows the picker to these accounts, and a create or update
 * naming anyone else is refused. A value stored before the rule, or before its
 * person changed role, is kept and still reads as a name.
 *
 * There is deliberately no `status` key. An account that cannot act (banned,
 * or deactivated by the identity provider, which bans it) is never offered by
 * any picker: that has one right answer, and the engine already gives it.
 */
const UserFieldCandidatesSchema = Schema.Struct({
  roles: Schema.Array(Schema.String).pipe(
    Schema.annotate({
      description:
        'Roles whose accounts this field may name, by the role names the app uses (`admin`, `member`, `viewer` and any role declared under `auth.roles`).',
      examples: [['admin', 'engineer']],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
}).annotate({
  title: 'User Field Candidates',
  description:
    'Narrows the people this field may hold to the accounts whose role is listed. A picker for the field offers only them, and a write naming anyone else is refused with 400, naming the field. A record that already names someone outside the list keeps that person, who still shows by name, and saving the record without changing the field is accepted. Without it, every account the reader may pick from can be chosen. Banned and deactivated accounts are never offered, whatever the list says.',
  howTo:
    'Use it when the field means a job only some people do: a project lead among engineers, a reviewer among admins. Name the roles, not the people, so someone who joins with that role can be picked at once.',
})

/**
 * User Field
 *
 * Reference field that links to users from the authentication system.
 * Stores user IDs and can be used for assignments, ownership, or collaboration.
 * Supports single or multiple user selection via allowMultiple flag.
 *
 * @example
 * ```typescript
 * const field = {
 *   id: 1,
 *   name: 'assigned_to',
 *   type: 'user',
 *   required: true,
 *   allowMultiple: false
 * }
 * ```
 */
export const UserFieldSchema = BaseFieldSchema.pipe(
  Schema.fieldsAssign({
    type: Schema.Literal('user').pipe(
      Schema.annotate({
        description: "Constant value 'user' for type discrimination in discriminated unions",
      })
    ),
    allowMultiple: Schema.optional(
      Schema.Boolean.annotate({
        description:
          'Lets the field hold several people instead of exactly one: its value is then a list of account ids, kept in the order written, each person once.',
      })
    ),
    default: Schema.optional(
      Schema.Literal('$currentUser').annotate({
        description:
          'Fills the field with the signed-in person when a record is created without a value for it, from a form, a dialog or the API. The field stays editable afterwards, unlike `created-by`.',
      })
    ),
    candidates: Schema.optional(UserFieldCandidatesSchema),
  }),
  Schema.annotate({
    title: 'User Field',
    description:
      'Reference field linking to users from authentication system. Supports single or multiple user selection.',
    examples: [
      {
        id: 1,
        name: 'assigned_to',
        type: 'user',
        required: true,
        allowMultiple: false,
      },
    ],
  })
)

/** @public */
export type UserField = Schema.Schema.Type<typeof UserFieldSchema>
