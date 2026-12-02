/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two form-field inputs that the inline runtime upgrades after load — the
 * `user` picker and the file upload (with its optional browser recorder) —
 * split out of `form-field-elements.tsx` to keep that file under its size cap.
 */

import { canonicalAcceptAttribute } from '@/domain/models/app/forms/form-file-upload-validation'
import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { computeFormFieldClasses } from '@/presentation/design/form-layout-classes'
import { FieldLabelText } from './form-answer-recall'
import { AudioRecorderControls } from './form-audio-recorder'
import {
  controlsOff,
  ariaRequired,
  describedByHelpOf,
  FIELD_LABEL_CLASS,
  fieldWrapperAttributes,
} from './form-field-chrome'
import { ChipsInput, SelectInput } from './form-field-elements-design'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import type { ResolvedFormField } from './form-resolved-field'
import type { ReactNode } from 'react'

/**
 * SSR picker for `user`-typed columns ([internal ref] / the forms specs).
 *
 * Emits a `<div data-field-type="user" data-field-name="..."
 * data-allow-multiple="true|false">` wrapping the choice of the app's
 * accounts — the Select for one account, its chip combobox for a set — each named by its label and valued by the account id — read on the server for a signed-in visitor, none for anyone
 * else. The wrapper's `data-field-type="user"` marker is the contract the
 * spec asserts.
 */
export const UserInput = ({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}) => {
  const multiple = field.allowMultiple === true
  const className = `form-field form-field-user ${computeFormFieldClasses()}`
  const markers = {
    'data-field-type': 'user',
    'data-field-name': field.name,
    'data-allow-multiple': multiple ? 'true' : 'false',
  }
  // One account is the design system's Select; a set of accounts is its chip
  // combobox — the Select holding a set, one removable chip per person.
  const wrapper = { className, attributes: markers }
  if (multiple) {
    return (
      <ChipsInput
        field={field}
        defaultValue={defaultValue}
        wrapper={wrapper}
      />
    )
  }
  return (
    <SelectInput
      field={{ ...field, placeholder: field.placeholder || 'Select a user...' }}
      defaultValue={defaultValue}
      wrapper={wrapper}
    />
  )
}

/** The size and count limits the runtime checks a file input's picks against. */
const fileLimitAttributes = (
  field: ResolvedFormField,
  multiple: boolean
): Readonly<Record<string, string>> => ({
  ...(field.maxFileSize === undefined ? {} : { 'data-max-file-size': String(field.maxFileSize) }),
  ...(multiple && field.maxFiles !== undefined ? { 'data-max-files': String(field.maxFiles) } : {}),
})

/**
 * The focus ring the hidden input lends the label holding it, in the input
 * group's own classes: the input is the tab stop, the label is what is seen.
 */
const HELD_FOCUS_RING = 'focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50'

/**
 * shadcn's outline Button at its `sm` size, drawn on the `<label>` that opens
 * the chooser, and drawn off while the input it holds is (`enabledWhen`).
 */
const PICKER_BUTTON_CLASSES = `${computeButtonDefaultClasses({ variant: 'outline', size: 'sm' })} cursor-pointer has-disabled:pointer-events-none has-disabled:opacity-50 ${HELD_FOCUS_RING}`

/** The drop zone that stands in for the picker button. */
const DROP_ZONE_CLASSES = `form-dropzone flex cursor-pointer items-center justify-center rounded-lg border border-dashed border-input px-4 py-6 text-center text-sm text-muted-foreground transition-colors hover:bg-muted has-disabled:pointer-events-none has-disabled:opacity-50 ${HELD_FOCUS_RING}`

/** The id of the status line an attachment field's input names as its description. */
const fileStatusIdOf = (field: ResolvedFormField): string => `field-${field.name}-file-status`

/**
 * The one picker an attachment field draws, holding its hidden input: the drop
 * zone when the field asks for one, else the picker button, then the status
 * line that names what is picked. Either is the `<label>` wrapping the input,
 * so a click opens the chooser with no script, and neither takes the focus:
 * the input does, and its ring is drawn on the label.
 */
const FilePicker = ({
  field,
  children,
}: {
  readonly field: ResolvedFormField
  readonly children: ReactNode
}) => {
  if (field.dropZone === true)
    return (
      <label
        className={DROP_ZONE_CLASSES}
        data-testid={`dropzone-${field.name}`}
        data-form-dropzone={field.name}
      >
        {children}
        <span>{field.dropZoneLabel ?? 'Drop files here or click to browse'}</span>
      </label>
    )
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label
        {...buttonSlotAttributes('sm')}
        className={PICKER_BUTTON_CLASSES}
        data-form-file-picker={field.name}
      >
        {children}
        {field.pickerLabel}
      </label>
      <span
        id={fileStatusIdOf(field)}
        className="text-muted-foreground text-sm"
        aria-live="polite"
        data-form-file-status={field.name}
        data-empty-text={field.noFileLabel}
      />
    </div>
  )
}

/** The input's description: its help text, then (beside a picker button) its status line. */
const fileDescribedBy = (field: ResolvedFormField): { readonly 'aria-describedby'?: string } => {
  const ids = [
    describedByHelpOf(field)['aria-describedby'],
    field.dropZone === true ? undefined : fileStatusIdOf(field),
  ].filter((id): id is string => id !== undefined)
  return ids.length === 0 ? {} : { 'aria-describedby': ids.join(' ') }
}

/**
 * File-input component for `single-attachment` / `multiple-attachments`
 * columns and standalone `attachment` fields. The browser's `<input
 * type="file">` stays in the page, visually hidden (`sr-only`), named by the
 * field label alone and the one tab stop; the picker holding it is the
 * page-language button with its status line, or the drop zone
 * (`dropZone: true`). A host `<div>` takes the file chips. The inline runtime
 * (`form-runtime-file-handlers.ts`) wires up multipart pre-upload, accept /
 * maxFileSize / maxFiles validation, the status line, thumbnail previews, and
 * remove buttons against these elements via stable `data-*` markers.
 *
 * Field-level required/disabled/help-text rendering matches the rest of
 * the form-field family for consistency.
 *
 * @cssPart form:file
 */
export const FileInput = ({
  field,
  multiple,
}: {
  readonly field: ResolvedFormField
  readonly multiple: boolean
}) => (
  <div
    className={`form-field form-field-file ${computeFormFieldClasses()}`}
    data-field-name={field.name}
    {...fieldWrapperAttributes(field)}
  >
    <label
      id={`field-${field.name}-label`}
      htmlFor={`field-${field.name}`}
      className={FIELD_LABEL_CLASS}
    >
      <FieldLabelText field={field} />
      <RequiredMark required={field.required} />
    </label>
    <FormMediaItem media={field.media} />
    <FilePicker field={field}>
      <input
        id={`field-${field.name}`}
        type="file"
        className="sr-only"
        aria-labelledby={`field-${field.name}-label`}
        data-component-type="file-upload"
        name={field.name}
        required={field.required}
        {...ariaRequired(field.required)}
        {...fileDescribedBy(field)}
        disabled={controlsOff(field)}
        multiple={multiple}
        accept={field.accept ? canonicalAcceptAttribute(field.accept) || undefined : undefined}
        capture={field.capture}
        data-form-file-input={field.name}
        {...fileLimitAttributes(field, multiple)}
      />
    </FilePicker>
    {field.recordAudioMaxSeconds !== undefined && (
      <AudioRecorderControls
        fieldName={field.name}
        maxSeconds={field.recordAudioMaxSeconds}
        label={field.recordAudioLabel}
      />
    )}
    <div
      className="form-file-chips"
      data-form-file-chips={field.name}
    />
    <HelpText field={field} />
  </div>
)
