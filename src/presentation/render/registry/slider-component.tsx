/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { hostComponentType } from '@/presentation/render/registry/island-host-attributes'
import { baseProps, pickFromComponent, sliderStart, standInClass } from './island-form-props'
import { SliderStandIn } from './slider-stand-in'
import type { ComponentRenderer } from './component-dispatch-config'
import type { Languages } from '@/domain/models/app/languages'

/**
 * A range slider's two ends, each held inside `[min, max]`. Only the
 * top-level `defaultValue` makes a range: a pair reaching the slider through
 * its open `props` record keeps the one-thumb start of {@link sliderStart}.
 */
const rangeOf = (
  value: unknown,
  min: unknown,
  max: unknown
): readonly [number, number] | undefined => {
  if (!Array.isArray(value) || value.length !== 2) return undefined
  const ends = value.map((end) => sliderStart(end, min, max))
  const [low, high] = ends
  return low === undefined || high === undefined ? undefined : [low, high]
}

/** Each thumb's name: the slider's label and the end it holds, in the page language. */
const thumbNamesOf = (
  label: unknown,
  lang: string | undefined,
  languages: Languages | undefined
): readonly [string, string] => {
  const named = typeof label === 'string' ? label : ''
  const end = (key: string) =>
    fillPlaceholders(resolveInterpreterString(key, lang, languages), { label: named }).replace(
      /^, /,
      ''
    )
  return [end('slider.minimum'), end('slider.maximum')]
}

/** Where a slider starts when it declares no number: the middle of the default 0 to 100. */
const UNSET_START = 50

/**
 * A one-thumb slider's start, always a number inside its range, so the mounted
 * slider starts, and its field submits, where the served one stands.
 */
const oneStartOf = (value: unknown, min: unknown, max: unknown): number =>
  sliderStart(value, min, max) ?? sliderStart(UNSET_START, min, max) ?? UNSET_START

/** The form field a slider submits under, when it declares one. */
const nameOf = (name: unknown): string | undefined =>
  typeof name === 'string' && name !== '' ? name : undefined

/**
 * The `slider` island's mount root, its props and its served stand-in. One
 * number draws one thumb; a top-level pair `[low, high]` draws two, named
 * for their ends. A slider named through `props.name` submits its value under
 * that name: one field, or for a range two, low first.
 */
export const sliderComponent: ComponentRenderer = ({
  rawProps,
  elementProps,
  component,
  currentLang,
  languages,
}) => {
  const c = component // `min`…`showValue` are top-level fields (slider.ts)
  const [min, max] = [pickFromComponent(c, rawProps, 'min'), pickFromComponent(c, rawProps, 'max')]
  const range = rangeOf(
    (c as { readonly defaultValue?: unknown } | undefined)?.defaultValue,
    min,
    max
  )
  const label = rawProps?.label ?? rawProps?.fieldLabel
  const name = nameOf(rawProps?.name)
  const props = {
    min,
    max,
    step: pickFromComponent(c, rawProps, 'step'),
    defaultValue: range ?? oneStartOf(pickFromComponent(c, rawProps, 'defaultValue'), min, max),
    showValue: pickFromComponent(c, rawProps, 'showValue'),
    disabled: rawProps?.disabled,
    label,
    name,
    ...(range === undefined ? {} : { thumbNames: thumbNamesOf(label, currentLang, languages) }),
    publishes: pickFromComponent(c, rawProps, 'publishes'),
    ...baseProps(elementProps),
  }
  return (
    <div
      data-island="slider"
      data-component-type={hostComponentType(elementProps)}
      data-island-props={JSON.stringify(props)}
      data-testid={elementProps['data-testid'] as string | undefined}
    >
      <SliderStandIn
        className={standInClass(elementProps)}
        label={typeof label === 'string' ? label : undefined}
        showValue={props.showValue === true}
        range={[min, max]}
        value={props.defaultValue}
        name={name}
      />
    </div>
  )
}
