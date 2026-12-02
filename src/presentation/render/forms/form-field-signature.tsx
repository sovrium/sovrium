/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A form's signature field: the statement, the well to draw in, and the two
 * parts the form sends for it.
 *
 * The well is the `signature-pad-form` island, mounted over an inert canvas. It
 * hands each mark to the field's own file input as a PNG (or a typed name to
 * its typed-name part), and enables the consent part beside it, so the form's submit sends the drawing and the
 * consent together, as pressing Sign does on a signing page: sending the form
 * IS the consent, with the statement on screen. The file input is the one the
 * form runtime already judges, so a required signature with no mark is refused
 * in the browser under the field, and nothing is sent.
 */

import { FieldLabelText } from './form-answer-recall'
import {
  controlsOff,
  FIELD_LABEL_CLASS,
  FIELD_WRAPPER_CLASS,
  fieldWrapperAttributes,
} from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import type { ResolvedFormField } from './form-resolved-field'

/** The well's height, in CSS pixels, as the page signature pad draws it by default. */
const WELL_HEIGHT = 160

/** The well, drawn by the island; inert until it mounts. */
const WELL_CLASS =
  'bg-background text-foreground w-full touch-none rounded-lg border border-dashed outline-none'

const WELL_STYLE = { height: WELL_HEIGHT } as const

/** The field's label, by whose id the group is named. */
const SignatureLabel = ({ field }: { readonly field: ResolvedFormField }) => (
  <>
    <span
      id={`field-${field.name}-legend`}
      className={FIELD_LABEL_CLASS}
    >
      <FieldLabelText field={field} />
      <RequiredMark required={field.required} />
    </span>
    <FormMediaItem media={field.media} />
  </>
)

/**
 * Named by its label element: a recall the runtime refills there names the group too.
 *
 * @cssPart form:signature
 */
export const SignatureInput = ({ field }: { readonly field: ResolvedFormField }) => {
  const words = field.signatureWords ?? {}
  return (
    <div
      className={FIELD_WRAPPER_CLASS}
      data-field-name={field.name}
      data-form-signature=""
      {...(field.required ? { 'data-required': '' } : {})}
      role="group"
      aria-labelledby={`field-${field.name}-legend`}
      {...fieldWrapperAttributes(field)}
    >
      <SignatureLabel field={field} />
      <p
        data-slot="signature-pad-statement"
        className="text-muted-foreground text-sm"
      >
        {field.statement ?? <FieldLabelText field={field} />}
      </p>
      <div
        data-island="signature-pad-form"
        data-island-props={JSON.stringify({ height: WELL_HEIGHT, penWidth: 2, uiStrings: words })}
      >
        <canvas
          aria-label={words['signaturePad.well']}
          className={WELL_CLASS}
          style={WELL_STYLE}
        />
      </div>
      <input
        type="file"
        name={field.name}
        data-form-file-input={field.name}
        accept="image/png"
        required={field.required}
        disabled={controlsOff(field)}
        aria-hidden="true"
        tabIndex={-1}
        className="sr-only"
      />
      <input
        type="hidden"
        name={`${field.name}.typedName`}
        data-signature-typed=""
        disabled
      />
      <input
        type="hidden"
        name={`${field.name}.consent`}
        value="true"
        data-signature-consent=""
        disabled
      />
      <HelpText field={field} />
    </div>
  )
}
