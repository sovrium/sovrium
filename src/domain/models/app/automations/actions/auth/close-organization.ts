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
 * Auth Close Organization Action (type: auth, operator: closeOrganization)
 *
 * Close one organisation: its people lose access at once (sessions, keys,
 * connected apps, live updates) and nothing is deleted. Closing one already
 * closed succeeds, changes nothing and keeps its first closing date.
 *
 * Accepted only in an automation declaring `organizations: all`
 * (`app-organization-automation-validation.ts`): no customer starts one.
 */
export const AuthCloseOrganizationActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('auth').pipe(
    Schema.annotate({
      description: "Constant value 'auth' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('closeOrganization').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'auth' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    organization: TemplateStringSchema.pipe(
      Schema.annotate({
        description: "The id of the organisation to close, such as '{{trigger.data.organization}}'",
      }),
      Schema.check(Schema.isMinLength(1))
    ),
  }).annotate({
    description: 'Which organisation is closed.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'AuthCloseOrganizationAction',
    title: 'Auth Close Organization Action',
    description:
      'Close one organisation: its people can no longer reach it, and every record is kept until it is erased',
    howTo:
      "Close a customer who ended the contract: in an automation declaring `organizations: all`, watch the `closure_requests` records of your staff and pass `organization: '{{trigger.data.organization}}'`.",
  })
)

/** @public */
export type AuthCloseOrganizationAction = Schema.Schema.Type<
  typeof AuthCloseOrganizationActionSchema
>
