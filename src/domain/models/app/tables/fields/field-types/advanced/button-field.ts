/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  DisabledReasonSchema,
  DisabledWhenSchema,
  FieldConditionSchema,
} from '../../../condition-operators'
import { BaseFieldWithoutLabelSchema } from '../base-field'
import { validateButtonAction } from '../validation-utils'

/**
 * Built on the `label`-LESS base (`BaseFieldWithoutLabelSchema`), unlike every
 * other field type. `button` spends the top-level `label` key on its own
 * required button TEXT, and `Schema.extend` throws at module-import time on a
 * duplicated key — so it cannot also inherit the field-level display `label`.
 * See `BaseFieldWithoutLabelSchema` for the full rationale. `description` is
 * inherited normally.
 */
const ButtonFieldBaseSchema = BaseFieldWithoutLabelSchema.pipe(
  Schema.fieldsAssign({
    type: Schema.Literal('button').pipe(
      Schema.annotate({
        description: "Constant value 'button' for type discrimination in discriminated unions",
      })
    ),
    /** The text printed INSIDE the button — NOT the field's display name. */
    label: Schema.String.pipe(
      Schema.annotate({ description: 'Button text label' }),
      Schema.check(Schema.isNonEmpty({ message: 'label is required' }))
    ),
    /**
     * What pressing the button does. A closed vocabulary because it is a
     * DISPATCH key, not a label: the renderer and the invoke endpoint both
     * switch on it, and a value neither recognises produces a button that
     * renders and does nothing. Leaving it open let `action: 'markComplete'`
     * validate and silently no-op.
     */
    action: Schema.Literals(['url', 'automation', 'call']).pipe(
      Schema.annotate({
        description:
          "What the button does: 'url' opens a link client-side, 'automation' runs a named automation against the record, 'call' opens the record's video room on the operator's video service (VIDEO_ROOM_URL) in a new tab. A 'call' button is not drawn while VIDEO_ROOM_URL is unset.",
      })
    ),
    url: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description:
            "URL to open (when action is 'url'). May name fields of the record the button is drawn on as $record.<field>: a value inside the address is one URL-encoded value of it, a token that is the whole url is the address its record holds (a page of the app, or an address on another site, which opens in a new tab), and a field the reader may not read resolves to nothing. May write mailto: or tel: in front of a value (mailto:$record.email) to open the reader's mail or phone program.",
        })
      )
    ),
    automation: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description: "Automation name to trigger (when action is 'automation')",
        })
      )
    ),
    /**
     * Per-record visibility predicate. Omitted, the button renders on every
     * record; supplied, only on records whose named field satisfies the
     * operator(s). Reuses the shared condition vocabulary the `table`
     * action column already spends, so "show this control on some rows" has
     * one grammar across the config surface.
     */
    visibleWhen: Schema.optional(
      FieldConditionSchema.annotate({
        description:
          'Render the button only on records whose named field satisfies the condition. Omit to show it on every record.',
      })
    ),
    /**
     * Per-record DISABLED predicate: the button stays drawn, marked
     * `aria-disabled`, and pressing it starts nothing. The server checks it on
     * the whole row after the dispatch, write and role gates and after
     * `visibleWhen` (a hidden button answers 404, as an absent one does), and
     * answers a press it holds for with 409 and the reason.
     */
    disabledWhen: Schema.optional(DisabledWhenSchema),
    /** Why the button is disabled: its tooltip and its accessible description. */
    disabledReason: Schema.optional(DisabledReasonSchema),
  })
)

export const ButtonFieldSchema = ButtonFieldBaseSchema.pipe(
  Schema.annotate({
    title: 'Button Field',
    description:
      'Interactive button that triggers actions like opening URLs or running automations.',
    examples: [
      {
        id: 1,
        name: 'approve',
        type: 'button',
        label: 'Approve',
        action: 'automation',
        automation: 'approve_request',
      },
    ],
  }),
  Schema.check(Schema.makeFilter(validateButtonAction))
)

/** @public */
export type ButtonField = Schema.Schema.Type<typeof ButtonFieldSchema>
