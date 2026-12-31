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
 * `computer/clipboard` — text put on the clipboard of the computer running the
 * desktop app, ready to paste: a tracking number, a drafted reply, an IBAN.
 *
 * It writes only. Nothing in this family reads the clipboard: reading it is a
 * later capability with a decision of its own. It replaces what the person had
 * copied, so the desktop app does it, never the engine. Run history keeps the
 * length of the text, never the text.
 */

export const ComputerClipboardActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('clipboard').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'clipboard' puts text on the clipboard of the computer running the desktop app",
    })
  ),
  props: Schema.Struct({
    text: TemplateStringSchema.pipe(
      Schema.annotate({
        description: `The text to put on the clipboard, a template rendered when the step is reached. It may read run data, even in an automation anyone may start: it is text pasted, never a place reached. Rendered, it goes to the desktop app in one message of at most 65,536 bytes: about 65,000 plain characters, fewer with accented letters, other scripts, emoji, quotes or line breaks. Past that the step fails text_too_large, naming the limit, and the clipboard is unchanged; the text is never cut, since a cut number pastes wrong.`,
        examples: ['{{steps.bookParcel.result.trackingNumber}}'],
      }),
      Schema.check(Schema.isMinLength(1))
    ),
  }).pipe(Schema.annotate({ description: 'The text to put on the clipboard.' })),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerClipboardAction',
    title: 'Computer Clipboard Action',
    description:
      'Put text on the clipboard of the computer running the desktop app, replacing what the person had copied, ready for her to paste. Its output is { copied: true, length }, and run history keeps only that length. It never reads the clipboard. The rendered text goes to the desktop app in one message of at most 65,536 bytes, about 65,000 plain characters and fewer with accented letters, other scripts, emoji, quotes or line breaks; past it the step fails text_too_large, naming that limit, and the clipboard is unchanged. The text is never cut. Without the desktop app it fails computer_unsupported; with computer access off, computer_unavailable.',
  })
)

/** @public */
export type ComputerClipboardAction = Schema.Schema.Type<typeof ComputerClipboardActionSchema>
