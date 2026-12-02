/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { FormNameSchema } from '../../forms/name'
import { TriggerHistorySchema } from './trigger-history'
import { TriggerNameSchema } from './trigger-name'

/**
 * Form Trigger
 *
 * Triggered by submissions to a top-level form referenced by name.
 *
 * **HARD BREAK from earlier semantics**: `form` was previously a free-form
 * string interpreted as a page path (e.g. `/contact`). It is now a kebab-case
 * `forms[].name` reference. The auxiliary `formId` disambiguator is removed
 * entirely — every form has first-class identity in `app.forms[]`.
 *
 * Cross-validation: `form` must match an existing `forms[].name`. The check
 * lives at the `AppSchema` level so the error message can name both sides of
 * the mismatch.
 */
export const FormTriggerSchema = Schema.Struct({
  type: Schema.Literal('form').pipe(
    Schema.annotate({
      description: "Constant value 'form' for type discrimination in discriminated unions",
    })
  ),

  /** Name of this trigger within its automation (defaults to its type) */
  name: Schema.optional(TriggerNameSchema),

  /** How much of a run this trigger starts is kept once it ends (defaults to `full`) */
  history: Schema.optional(TriggerHistorySchema),
  /** Top-level form name from app.forms[].name. Cross-validated. */
  form: FormNameSchema,

  /**
   * What starts the run: a submission of the form (the default), or the
   * form's opening, once per opening, for sending invitations.
   */
  event: Schema.optional(
    Schema.Literals(['submitted', 'opened']).pipe(
      Schema.annotate({
        defaultNote: 'submitted',
        description:
          "submitted: each accepted submission starts a run. opened: one run per opening of the form, when its opensAt passes or when a form seen as a draft is published; a form first seen already open runs nothing. The run's trigger data holds the form's name, its url on the instance's address, the shortUrls of the links pointing at it, opensAt and closesAt.",
      })
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'FormTrigger',
    title: 'Form Trigger',
    description:
      'Trigger automation when a top-level form is submitted, or, with event: opened, when it opens. The `form` property references forms[].name (HARD BREAK: was a page path).',
  })
)

/** @public */
export type FormTrigger = Schema.Schema.Type<typeof FormTriggerSchema>
