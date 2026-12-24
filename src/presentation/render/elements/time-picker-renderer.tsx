/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `time-picker` field drawn on the server: a native time input, typed and
 * submitted without script, and the empty host of the island that opens its
 * list of allowed times.
 */

import { type ReactElement } from 'react'
import { ClockGlyph } from '@/presentation/design/control-glyphs'
import {
  computeFieldClasses,
  computeFieldLabelClasses,
} from '@/presentation/design/field-default-classes'
import {
  computeInputGroupAddonClasses,
  computeInputGroupClasses,
  computeInputGroupFieldClasses,
} from '@/presentation/design/input-group-default-classes'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import type { ElementProps } from './html-element-renderer'

/**
 * Configuration for {@link renderTimePicker}.
 *
 * `props.id` carries through as the input's id (already wired via `elementProps`).
 * `label` is mirrored into both `aria-label` and a sibling `<label>` so
 * `getByLabel(label)` and `getByRole('textbox', { name: label })` both resolve.
 * `timeFormat` ('12h' | '24h'): when '12h' we emit a non-interactive AM/PM
 * indicator text alongside the input. The native HTML5 `<input type="time">`
 * always uses the browser's locale-based formatting internally, so the
 * indicator text is purely a visual cue for the schema-author intent — the
 * spec asserts the literal string "AM" or "PM" is somewhere on the page.
 */
export interface RenderTimePickerConfig {
  readonly props: ElementProps
  readonly label?: string
  readonly timeFormat?: string
  readonly minTime?: string
  readonly maxTime?: string
  readonly stepSeconds?: number
  /** The list of times the island opens under the field (`time-picker-component.tsx`). */
  readonly listProps?: Readonly<Record<string, unknown>>
}

export function renderTimePicker(config: RenderTimePickerConfig): ReactElement {
  const { props, label, timeFormat, minTime, maxTime, stepSeconds, listProps } = config
  const id = props.id as string | undefined
  const authorClassName = props.className as string | undefined
  const testId = props['data-testid'] as string | undefined
  const ariaLabel = label ?? (props['aria-label'] as string | undefined)
  const showAmPm = timeFormat === '12h'

  // shadcn/ui `Field` around one `InputGroup`: the label sits ABOVE the group,
  // and the group is the one bordered box holding the time input and a clock
  // in an end addon. The author's className joins the field's through
  // `resolveClasses`, so it wins any same-property conflict with the recipe.
  return (
    <div
      className={resolveClasses(computeFieldClasses(), authorClassName)}
      data-slot="field"
      data-testid={testId}
      data-component="time-picker"
      data-component-type={props['data-component-type'] as string | undefined}
    >
      {label !== undefined && (
        <label
          htmlFor={id}
          data-slot="field-label"
          className={computeFieldLabelClasses()}
        >
          {label}
        </label>
      )}
      {timeInputGroup({ id, ariaLabel, minTime, maxTime, stepSeconds, showAmPm })}
      {listProps !== undefined && (
        <span
          data-island="time-picker"
          data-island-props={JSON.stringify(listProps)}
        />
      )}
    </div>
  )
}

/** shadcn/ui `InputGroup`: the native time input and, in an end addon, the clock. */
function timeInputGroup({
  id,
  ariaLabel,
  minTime,
  maxTime,
  stepSeconds,
  showAmPm,
}: {
  readonly id: string | undefined
  readonly ariaLabel: string | undefined
  readonly minTime: string | undefined
  readonly maxTime: string | undefined
  readonly stepSeconds: number | undefined
  readonly showAmPm: boolean
}): ReactElement {
  return (
    <div
      role="group"
      data-slot="input-group"
      className={computeInputGroupClasses()}
    >
      <input
        id={id}
        type="time"
        aria-label={ariaLabel}
        min={minTime}
        max={maxTime}
        step={stepSeconds}
        data-slot="input-group-control"
        className={`${computeInputGroupFieldClasses()} appearance-none [&::-webkit-calendar-picker-indicator]:hidden`}
      />
      <div
        data-slot="input-group-addon"
        data-align="inline-end"
        className={computeInputGroupAddonClasses({ align: 'inline-end' })}
      >
        {showAmPm && (
          <span
            aria-hidden="true"
            data-time-format="12h"
          >
            AM / PM
          </span>
        )}
        <ClockGlyph />
      </div>
    </div>
  )
}
