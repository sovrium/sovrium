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
 * Auth Erase Organization Action (type: auth, operator: eraseOrganization)
 *
 * Delete for good what one closed organisation holds: records, files, history,
 * people's membership, keys. The step fails, and deletes nothing, on an
 * organisation that is open. Records of a table stating a `legalKeep` stay until
 * their date. Erasing one already erased succeeds and changes nothing.
 *
 * Accepted only in an automation declaring `organizations: all`
 * (`app-organization-automation-validation.ts`): no customer starts one.
 */
export const AuthEraseOrganizationActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('auth').pipe(
    Schema.annotate({
      description: "Constant value 'auth' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('eraseOrganization').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'auth' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    organization: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          "The id of the organisation to erase, such as '{{loop.item.id}}'. It must be closed first: the step fails on one that is open",
      }),
      Schema.check(Schema.isMinLength(1))
    ),
  }).annotate({
    description: 'Which closed organisation is erased.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'AuthEraseOrganizationAction',
    title: 'Auth Erase Organization Action',
    description:
      'Delete for good the records, files and memberships of one closed organisation, except the records a table must keep by law',
    howTo:
      "Erase customers thirty days after they close: in a daily automation declaring `organizations: all`, list them with `auth/listOrganizations` and `closedForDays: 30`, loop over the result, and pass `organization: '{{loop.item.id}}'` to this step.",
  })
)

/** @public */
export type AuthEraseOrganizationAction = Schema.Schema.Type<
  typeof AuthEraseOrganizationActionSchema
>
