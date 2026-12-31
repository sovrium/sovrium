/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionBaseFields } from '../base'

/** The longest wait after closure a listing may ask for, in days: ten years. */
const MAX_CLOSED_DAYS = 3650

/**
 * Auth List Organizations Action (type: auth, operator: listOrganizations)
 *
 * List the organisations of the app, open or closed, for a job serving them
 * all: a billing run over every customer, an erasure thirty days after closure.
 * Each entry holds `id`, `name` and `closedAt` (null while open). An erased
 * organisation is never listed.
 *
 * Accepted only in an automation declaring `organizations: all`
 * (`app-organization-automation-validation.ts`).
 */
export const AuthListOrganizationsActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('auth').pipe(
    Schema.annotate({
      description: "Constant value 'auth' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('listOrganizations').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'auth' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    status: Schema.optional(
      Schema.Literals(['open', 'closed']).pipe(
        Schema.annotate({
          defaultNote: 'open',
          description: 'Which organisations are listed: those still open, or those closed',
        })
      )
    ),
    closedForDays: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          description:
            'Keeps only the organisations closed at least this many days ago. Needs `status: closed`',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: MAX_CLOSED_DAYS }))
      )
    ),
  })
    .annotate({ description: 'Which organisations are listed.' })
    .pipe(
      Schema.check(
        Schema.makeFilter((props) =>
          props.closedForDays !== undefined && props.status !== 'closed'
            ? 'closedForDays counts the days since an organisation closed: add status: closed beside it.'
            : undefined
        )
      )
    ),
}).pipe(
  Schema.annotate({
    identifier: 'AuthListOrganizationsAction',
    title: 'Auth List Organizations Action',
    description:
      'List the organisations of the app, open or closed, each with its id, its name and the day it closed',
  })
)

/** @public */
export type AuthListOrganizationsAction = Schema.Schema.Type<
  typeof AuthListOrganizationsActionSchema
>
