/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `time-picker` — the server half: the field, and the list of times it opens.
 *
 * The field is the native time input `renderTimePicker` draws, which types and
 * submits without script. The times its list offers are computed here, from
 * `minTime`, `maxTime` and `minuteStep` (`timeListOf`), with their classes
 * finished — recipe, the `content` and `item` parts of
 * `design.components.time-picker`, and their floors — so the island that
 * opens the list only draws what it is handed.
 *
 * Source: src/domain/models/app/pages/components/component-types/specialty/time-picker.ts
 * Specs: specs/pages/form-controls/time-picker.spec.ts
 */

import { timeListOf } from '@/domain/models/app/pages/components/component-types/specialty/time-picker-service'
import { cn } from '@/presentation/design/class-merge'
import {
  computeTimePickerContentClasses,
  computeTimePickerItemClasses,
} from '@/presentation/design/time-picker-default-classes'
import { renderTimePicker } from '@/presentation/render/elements/time-picker-renderer'
import type { ComponentRenderer } from './component-dispatch-config'
import type { ComponentOfType } from '@/domain/models/app/pages/components'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'

/** One part's finished classes: the recipe (unless the design replaces it), the part, its floor. */
const partClass = (
  recipe: string,
  design: ComponentDesignResolution | undefined,
  part: 'content' | 'item'
): string =>
  cn(design?.replace === true ? '' : recipe, design?.parts?.[part], design?.partFloors?.[part])

export const timePickerComponent: ComponentRenderer<'time-picker'> = ({
  elementProps,
  component,
  rawProps,
  designStyles,
}) => {
  // `timeFormat`, `minTime`, `maxTime`, `minuteStep` are top-level schema
  // fields per `time-picker.ts` (siblings of `props`). `minuteStep` is in
  // MINUTES at the schema layer; the native `<input type="time">` `step`
  // attribute is in SECONDS, so it is multiplied by 60.
  const declared: Partial<ComponentOfType<'time-picker'>> = component ?? {}
  const { timeFormat, minTime, maxTime, minuteStep } = declared
  const label = rawProps?.['label'] as string | undefined
  return renderTimePicker({
    props: elementProps,
    label,
    timeFormat,
    minTime,
    maxTime,
    stepSeconds: typeof minuteStep === 'number' ? minuteStep * 60 : undefined,
    listProps: {
      ...timeListOf({ minTime, maxTime, minuteStep, timeFormat }),
      label: label ?? (elementProps['aria-label'] as string | undefined),
      contentClass: partClass(computeTimePickerContentClasses(), designStyles, 'content'),
      itemClass: partClass(computeTimePickerItemClasses(), designStyles, 'item'),
    },
  })
}
