/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { computerFolderProp, computerPathProp } from './folder'

/**
 * `computer/print` — a document sent to the default printer of the machine
 * the engine runs on: a packing slip when an order is paid, a label when a
 * parcel is booked.
 *
 * The document is a bucket file or a file of a granted folder, exactly one of
 * the two. Which printer is the machine's business: the default one is used,
 * and no key names another. Done by the engine itself through the system's
 * print queue, so it works without the desktop app where the family is on and
 * the operating system has an adapter.
 */

/** The fewest and the most copies a step may ask for. */
export const MIN_COMPUTER_PRINT_COPIES = 1
export const MAX_COMPUTER_PRINT_COPIES = 20

/** The refusal of a `print` step's props, or `true` when they name exactly one document. */
const printSourceRefusal = (props: {
  readonly bucket?: string
  readonly key?: string
  readonly folder?: string
  readonly path?: string
}): string | true => {
  const bucket = [props.bucket, props.key].filter((value) => value !== undefined).length
  const file = [props.folder, props.path].filter((value) => value !== undefined).length
  if (bucket > 0 && file > 0) {
    return 'a print step takes either bucket with key, or folder with path, never both'
  }
  if (bucket === 1) return 'a print step on a bucket file needs both bucket and key'
  if (file === 1) return 'a print step on a folder file needs both folder and path'
  return bucket + file === 0
    ? 'a print step needs a document: bucket with key, or folder with path'
    : true
}

export const ComputerPrintActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('print').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'print' sends a document to the machine's default printer",
    })
  ),
  props: Schema.Struct({
    bucket: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description:
            'The bucket the document is in: a name from buckets. Written literally, never a template. Goes with key.',
          examples: ['packing-slips'],
        }),
        Schema.check(Schema.isMinLength(1))
      )
    ),
    key: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description:
            "The document's key in the bucket, often an earlier step's result. In an automation anyone may start, a template is refused at validation.",
          examples: ['{{steps.renderSlip.result.key}}'],
        }),
        Schema.check(Schema.isMinLength(1))
      )
    ),
    folder: Schema.optional(computerFolderProp('The folder the document to print is in.')),
    path: Schema.optional(
      computerPathProp(
        'The document to print: a PDF, an image or plain text; anything else fails file_type_refused.'
      )
    ),
    copies: Schema.optional(
      Schema.Number.pipe(
        Schema.annotate({
          description: `How many copies to print, a whole number from ${String(MIN_COMPUTER_PRINT_COPIES)} to ${String(MAX_COMPUTER_PRINT_COPIES)}. Written as a number, never a template.`,
          defaultNote: '1',
          examples: [2],
        }),
        Schema.check(
          Schema.isInt(),
          Schema.isBetween({
            minimum: MIN_COMPUTER_PRINT_COPIES,
            maximum: MAX_COMPUTER_PRINT_COPIES,
          })
        )
      )
    ),
  }).pipe(
    Schema.annotate({
      description:
        'Exactly one document, bucket with key or folder with path, and optionally how many copies.',
    }),
    Schema.check(Schema.makeFilter(printSourceRefusal))
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerPrintAction',
    title: 'Computer Print Action',
    description:
      "Send a document to the default printer of the machine Sovrium runs on: a bucket file or a file of a granted folder, a PDF, an image or plain text. Its output is { sent: true } once the document is in the print queue; whether paper came out is the printer's story. Anything but a PDF, an image or plain text fails file_type_refused; a document over SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES fails file_too_large; a machine with no default printer, or a system Sovrium cannot print on, fails computer_unsupported saying which. In an automation anyone may start, no prop holds a template.",
  })
)

/** @public */
export type ComputerPrintAction = Schema.Schema.Type<typeof ComputerPrintActionSchema>
