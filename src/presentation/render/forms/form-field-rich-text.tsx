/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A form's rich-text question: a text area named by its label, inside the
 * `rich-text-editor` island's host.
 *
 * Without JavaScript the text area answers and posts, and the server reads a
 * plain answer as paragraphs. With it, the island mounts the record form's
 * editor (the same lazy chunk, behind `RichTextFieldBoundary`) in the host's
 * place, so the text area leaves the page and one control answers to the
 * label: a multi-line text box carrying the field's id, its help text and,
 * once the form refuses it, its error, the answer posted from the editor's
 * hidden input under the question's name.
 */

import {
  holdsHtmlTag,
  plainAnswerToHtml,
} from '@/domain/models/app/forms/form-plain-answer-service'
import { FieldLabelText } from './form-answer-recall'
import {
  ariaRequired,
  controlsOff,
  describedByHelpOf,
  FIELD_LABEL_CLASS,
  FIELD_WRAPPER_CLASS,
  fieldWrapperAttributes,
  helpTextIdOf,
} from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import type { ResolvedFormField } from './form-resolved-field'

/** The editor reads HTML: a plain starting value is its paragraphs. */
const editorValueOf = (value: string | undefined): string =>
  value === undefined || value === '' || holdsHtmlTag(value)
    ? (value ?? '')
    : plainAnswerToHtml(value)

/** What the question adds when it has it: a placeholder, `required`, its help text. */
const optionalPropsOf = (field: ResolvedFormField) => {
  const describedBy = helpTextIdOf(field)
  return {
    ...(field.placeholder === '' ? {} : { placeholder: field.placeholder }),
    ...(field.required ? { required: true } : {}),
    ...(describedBy === undefined ? {} : { describedBy }),
  }
}

/** The editor's island props: the field it stands for, its toolbar, bound and words. */
const editorPropsOf = (field: ResolvedFormField, value: string | undefined) => {
  const { richText } = field
  return {
    form: true,
    id: `field-${field.name}`,
    name: field.name,
    label: field.label,
    value: editorValueOf(value),
    toolbar: richText?.toolbar,
    maxLength: richText?.maxLength,
    ...optionalPropsOf(field),
    ...(richText?.words === undefined ? {} : { words: richText.words }),
  }
}

/**
 * The text area and the editor's host, named by the question's label.
 *
 * @cssPart form:rich-text
 */
export const RichTextInput = ({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}) => (
  <div
    className={FIELD_WRAPPER_CLASS}
    {...fieldWrapperAttributes(field)}
  >
    <label
      htmlFor={`field-${field.name}`}
      className={FIELD_LABEL_CLASS}
    >
      <FieldLabelText field={field} />
      <RequiredMark required={field.required} />
    </label>
    <FormMediaItem media={field.media} />
    <div
      data-island="rich-text-editor"
      data-island-props={JSON.stringify(editorPropsOf(field, defaultValue))}
    >
      <textarea
        id={`field-${field.name}`}
        data-component-type="textarea"
        name={field.name}
        rows={6}
        required={field.required}
        {...ariaRequired(field.required)}
        {...describedByHelpOf(field)}
        disabled={controlsOff(field)}
        placeholder={field.placeholder || undefined}
        defaultValue={defaultValue ?? undefined}
      />
    </div>
    <HelpText field={field} />
  </div>
)
