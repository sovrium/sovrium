/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only: the cards
   and the step that gives a field its pictures are read together. */

/**
 * A picture choice: a `radio` or `multi-select` question (or a table field
 * over a single- or multi-select column) whose every option carries an
 * `image`, drawn as a grid of cards: the picture in a fixed 4:3 frame,
 * cropped to fill it and loaded lazily, above the option's own radio or
 * checkbox and its label. The label names the card; the picture only
 * illustrates it (`alt=""`), so a screen reader reads each card once. The
 * controls are the browser's own radios or checkboxes, posted under the
 * field's name exactly as a radio group or a set posts, so the stored answer
 * is unchanged, and the arrow keys move between radio cards as between any
 * radios. Never the chip combobox: a picture has no place in a chip.
 */

import { computeFormFieldClasses } from '@/presentation/design/form-layout-classes'
import { computeFormCheckboxClasses } from '@/presentation/design/forms-default-classes'
import { FieldLabelText } from './form-answer-recall'
import {
  ariaRequired,
  controlsOff,
  describedByHelpOf,
  FIELD_LABEL_CLASS,
  fieldWrapperAttributes,
} from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import type { ResolvedFormField } from './form-resolved-field'
import type { ReactElement } from 'react'

/** The field with each option's picture, when every option the config lists carries one. */
export function withOptionPictures(field: object, resolved: ResolvedFormField): ResolvedFormField {
  const { options } = field as {
    readonly options?: ReadonlyArray<{ readonly value: string; readonly image?: string }>
  }
  if (options === undefined || options.length === 0 || resolved.options === undefined) {
    return resolved
  }
  if (!options.every((option) => option.image !== undefined)) return resolved
  const images = new Map(options.map((option) => [option.value, option.image ?? ''] as const))
  return {
    ...resolved,
    pictureChoice: true,
    options: resolved.options.map((option) => {
      const image = images.get(option.value)
      return image === undefined ? option : { ...option, image }
    }),
  }
}

/** Whether a picture choice takes several answers: a set, not one choice. */
const takesSeveral = (field: ResolvedFormField): boolean =>
  field.multiChoice === true || field.column?.type === 'multi-select'

/** The values chosen to start with: a prefill or default joined by commas, split back. */
const chosenOf = (defaultValue: string | undefined): readonly string[] =>
  (defaultValue ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '')

/** The grid the cards sit in. */
const GRID_CLASS = 'grid grid-cols-2 gap-3 sm:grid-cols-3'

/** One card: its picture in a 4:3 frame, then its own control and its label. */
function PictureCard({
  field,
  option,
  several,
  checked,
}: {
  readonly field: ResolvedFormField
  readonly option: NonNullable<ResolvedFormField['options']>[number]
  readonly several: boolean
  readonly checked: boolean
}): ReactElement {
  const id = `field-${field.name}-${option.value}`
  const withdrawn = option.withdrawn === true
  return (
    <label
      htmlFor={id}
      className="border-border flex cursor-pointer flex-col gap-2 rounded-lg border p-2"
      data-option-row=""
      hidden={withdrawn}
    >
      <img
        src={option.image}
        alt=""
        loading="lazy"
        decoding="async"
        className="bg-muted aspect-4/3 w-full rounded-md object-cover"
      />
      <span className="flex items-center gap-2">
        <input
          id={id}
          type={several ? 'checkbox' : 'radio'}
          name={field.name}
          value={option.value}
          required={!several && field.required}
          disabled={controlsOff(field) || withdrawn}
          defaultChecked={!withdrawn && checked}
          {...(several ? { className: computeFormCheckboxClasses() } : {})}
        />
        <span>{option.label}</span>
      </span>
    </label>
  )
}

/**
 * A picture choice: a radio group, or a group of checkboxes, of picture cards.
 *
 * @cssPart form:picture-choice
 */
export function PictureChoiceInput({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}): ReactElement {
  const several = takesSeveral(field)
  const chosen = chosenOf(defaultValue)
  const legendId = `field-${field.name}-legend`
  return (
    <div
      className={`form-field ${computeFormFieldClasses()}`}
      role={several ? 'group' : 'radiogroup'}
      aria-labelledby={legendId}
      {...(several ? {} : ariaRequired(field.required))}
      {...describedByHelpOf(field)}
      {...fieldWrapperAttributes(field)}
    >
      <div
        id={legendId}
        className={`form-field-legend ${FIELD_LABEL_CLASS}`}
      >
        <FieldLabelText field={field} />
        <RequiredMark required={field.required} />
      </div>
      <FormMediaItem media={field.media} />
      <div className={GRID_CLASS}>
        {(field.options ?? []).map((option) => (
          <PictureCard
            key={option.value}
            field={field}
            option={option}
            several={several}
            checked={several ? chosen.includes(option.value) : defaultValue === option.value}
          />
        ))}
      </div>
      <HelpText field={field} />
    </div>
  )
}
