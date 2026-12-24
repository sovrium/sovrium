/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ToastVariantSchema } from '../../action-response'
import { contentFields } from '../modules/content'
import { coreFields } from '../modules/core'
import { i18nFields } from '../modules/i18n'

export const ToastTypeLiteral = Schema.Literal('toast')

export const toastFields = {
  ...coreFields,
  ...contentFields,
  ...i18nFields,
  /** A first line, in an element of its own, read before the message. */
  title: Schema.optional(
    Schema.String.annotate({
      description:
        "A first line drawn in an element of its own before the toast's `content`, and read first, such as « Sent. ». A $t: key is translated into the page language.",
      examples: ['Sent.', '$t:toast.sent'],
    })
  ),
  /** The toast's tone, as an action's toast `variant`. */
  toastVariant: Schema.optional(ToastVariantSchema),
  /** How long the toast stays, in milliseconds; it stays until dismissed when omitted. */
  duration: Schema.optional(
    Schema.Finite.annotate({
      description:
        'How long the placed toast stays on screen, in milliseconds. Without it the toast stays until its action is used.',
      examples: [2000, 5000],
    }).pipe(Schema.check(Schema.isInt(), Schema.isGreaterThan(0)))
  ),
  /** The label of the toast's action button. */
  actionLabel: Schema.optional(
    Schema.String.annotate({
      description: "Label of the toast's action button. Drawn only together with actionUrl.",
      examples: ['Undo import', 'Retry'],
    })
  ),
  /** Where the action button posts. */
  actionUrl: Schema.optional(
    Schema.String.annotate({
      description:
        'URL the action button posts to, once, when pressed; the toast closes afterwards. Drawn only together with actionLabel. A value filled into this address ($record.<field>, $param.<name>, $query.<name>) is always treated as a single value; one that cannot be is refused and nothing is sent.',
    })
  ),
} as const
