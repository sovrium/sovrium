/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A hosted form's shaped questions: a numbered scale with words under its two
 * ends. A hosted form mounts no React island, so each is drawn with native
 * controls the inline runtime and the browser already know how to post: a
 * scale is a radio group, as a `rating` is, one radio per number.
 */

import { FieldLabelText } from './form-answer-recall'
import {
  controlsOff,
  ariaRequired,
  describedByHelpOf,
  FIELD_LABEL_CLASS,
  FIELD_WRAPPER_CLASS,
  fieldWrapperAttributes,
  helpTextIdOf,
} from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import type { MatrixPrefill, ResolvedFormField } from './form-resolved-field'

/** One number of a scale: drawn as a button, a native radio laid over it. */
const SCALE_STEP_CLASS =
  'relative inline-flex h-9 flex-1 items-center justify-center rounded-md border border-input bg-background px-2 text-sm font-medium transition-colors hover:bg-accent has-checked:bg-primary has-checked:text-primary-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-disabled:opacity-50'

/**
 * A number of a scale: a step that shrinks to an equal share of the row, so a
 * scale of up to eleven points stays one row at every width (eleven targets of
 * 24 pixels fit a 320 pixel screen once the steps touch).
 */
const SCALE_NUMBER_CLASS = `${SCALE_STEP_CLASS} min-w-0 px-0`

/** The radio inside a step: invisible, covering the step so a press anywhere on it chooses it. */
const SCALE_RADIO_CLASS = 'absolute inset-0 m-0 cursor-pointer opacity-0'

/** The numbers a scale offers, both ends included. */
const scaleNumbers = (min: number, max: number): ReadonlyArray<number> =>
  Array.from({ length: max - min + 1 }, (_unused, index) => min + index)

/** The words under a scale's first and last numbers. */
function ScaleEnds({
  id,
  scale,
}: {
  readonly id: string
  readonly scale: { readonly minLabel: string; readonly maxLabel: string }
}) {
  return (
    <div
      id={id}
      className="text-muted-foreground flex justify-between gap-4 text-xs"
    >
      <span>{scale.minLabel}</span>
      <span className="text-end">{scale.maxLabel}</span>
    </div>
  )
}

/** A question's legend, naming its group by `id`, then its media. */
function QuestionLegend({ field, id }: { readonly field: ResolvedFormField; readonly id: string }) {
  return (
    <>
      <div
        id={id}
        className={`form-field-legend ${FIELD_LABEL_CLASS}`}
      >
        <FieldLabelText field={field} />
        <RequiredMark required={field.required} />
      </div>
      <FormMediaItem media={field.media} />
    </>
  )
}

/**
 * A `scale` question: a radio group named by the question, one radio per
 * number named by that number, and the words of each end printed under it.
 * An unanswered scale sends nothing, as a browser posts no unchecked radio.
 *
 * @cssPart form:scale
 */
export function ScaleInput({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}) {
  const scale = field.scale ?? { min: 1, max: 5, minLabel: '', maxLabel: '' }
  const legendId = `field-${field.name}-legend`
  const endsId = `field-${field.name}-ends`
  const hasEnds = scale.minLabel !== '' || scale.maxLabel !== ''
  const describedBy = [hasEnds ? endsId : undefined, helpTextIdOf(field)].filter(Boolean).join(' ')
  return (
    <div
      className={`${FIELD_WRAPPER_CLASS} form-field-scale`}
      {...fieldWrapperAttributes(field)}
    >
      <QuestionLegend
        field={field}
        id={legendId}
      />
      <div
        role="radiogroup"
        aria-labelledby={legendId}
        {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
        {...ariaRequired(field.required)}
        data-scale-question="true"
        className="flex sm:gap-1.5"
      >
        {scaleNumbers(scale.min, scale.max).map((number) => (
          <label
            key={number}
            className={SCALE_NUMBER_CLASS}
          >
            <input
              type="radio"
              name={field.name}
              value={String(number)}
              required={field.required}
              disabled={controlsOff(field)}
              defaultChecked={defaultValue === String(number)}
              className={SCALE_RADIO_CLASS}
            />
            {number}
          </label>
        ))}
      </div>
      {hasEnds && (
        <ScaleEnds
          id={endsId}
          scale={scale}
        />
      )}
      <HelpText field={field} />
    </div>
  )
}

/** One statement of a matrix: its words, then the answers it offers as one group. */
function MatrixRow({
  field,
  row,
  rowId,
  answer,
}: {
  readonly field: ResolvedFormField
  readonly row: { readonly value: string; readonly label: string }
  readonly rowId: string
  /** The column, or columns, this statement was already answered with. */
  readonly answer: string | readonly string[] | undefined
}) {
  const multiple = field.matrix?.multiple === true
  const chosen: readonly string[] = answer === undefined ? [] : [answer].flat()
  return (
    <div className="flex flex-col gap-1.5">
      <span
        id={rowId}
        className="text-sm"
      >
        {row.label}
      </span>
      <div
        role={multiple ? 'group' : 'radiogroup'}
        aria-labelledby={rowId}
        {...ariaRequired(field.required && !multiple)}
        data-matrix-row=""
        className="flex flex-1 flex-wrap gap-1.5"
      >
        {(field.matrix?.columns ?? []).map((column) => (
          <label
            key={column.value}
            className={SCALE_STEP_CLASS}
          >
            <input
              type={multiple ? 'checkbox' : 'radio'}
              name={`${field.name}[${row.value}]`}
              value={column.value}
              data-answer-of={field.name}
              required={field.required && !multiple}
              disabled={controlsOff(field)}
              defaultChecked={chosen.includes(column.value)}
              className={SCALE_RADIO_CLASS}
            />
            {column.label}
          </label>
        ))}
      </div>
    </div>
  )
}

/**
 * A `matrix` question: its statements in rows, each its own radio group (a
 * group of checkboxes with `multiple`) named by the statement and offering
 * every column. Each control posts under `name[row]`, which the server folds
 * into the one answer object; a row left unanswered posts nothing. `value` is
 * the answer already given (an edit, a resumed draft, a refused page), each
 * statement drawn with its columns checked.
 *
 * @cssPart form:matrix
 */
export function MatrixInput({
  field,
  value,
}: {
  readonly field: ResolvedFormField
  readonly value?: MatrixPrefill | undefined
}) {
  const legendId = `field-${field.name}-legend`
  return (
    <div
      className={`${FIELD_WRAPPER_CLASS} form-field-matrix`}
      {...fieldWrapperAttributes(field)}
      role="group"
      aria-labelledby={legendId}
      {...describedByHelpOf(field)}
    >
      <div
        id={legendId}
        className={`form-field-legend ${FIELD_LABEL_CLASS}`}
      >
        <FieldLabelText field={field} />
        <RequiredMark required={field.required} />
      </div>
      <FormMediaItem media={field.media} />
      <div className="flex flex-col gap-3">
        {(field.matrix?.rows ?? []).map((row, index) => (
          <MatrixRow
            key={row.value}
            field={field}
            row={row}
            rowId={`field-${field.name}-row-${index}`}
            answer={
              value !== undefined && Object.hasOwn(value, row.value) ? value[row.value] : undefined
            }
          />
        ))}
      </div>
      <HelpText field={field} />
    </div>
  )
}
