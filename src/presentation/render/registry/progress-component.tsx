/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SSR renderer for the `progress` page component.
 *
 * Renders an accessible progress indicator with `role="progressbar"` and
 * the `aria-valuenow` / `aria-valuemin` / `aria-valuemax` attributes screen
 * readers expect. Two variants:
 *  - `linear` (default): a horizontal bar whose fill width is the percentage;
 *    `size` (sm/default/lg) controls the bar height so thinner/thicker bars are
 *    visually and dimensionally distinct.
 *  - `circle`: an SVG ring whose stroke dash offset encodes the percentage.
 *
 * `showLabel` renders the rounded percentage (`75%`) — centred for the circle
 * variant, inline beside the bar for the linear variant. The author-declared
 * `props.id` is placed on the progressbar element so layout assertions can
 * resolve it via `#id`, and `props.label` becomes the `aria-label`; a bar without
 * one is named « Progress » in the page language.
 *
 * The parts carry shadcn/ui's `data-slot` names — `progress`, `progress-track`,
 * `progress-indicator`, `progress-value` — beside the `data-component` and
 * `data-progress-variant` hooks. `role="progressbar"` stays on the track of the
 * linear variant, where the author's `id` and `label` land.
 *
 * This is a pure SSR component (no interactivity), so no island is required.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { StepRail } from '@/presentation/design/step-rail'
import {
  hostClassName,
  hostComponentType,
} from '@/presentation/render/registry/island-host-attributes'
import {
  computeProgressBarClasses,
  computeProgressCircleBarStroke,
  computeProgressCircleTrackStroke,
  computeProgressLabelClasses,
  computeProgressTrackClasses,
} from '../../design/feedback-default-classes'
import { mergePrestyle } from './interactive-prestyle-builders'
import type { ComponentRenderer } from './component-dispatch-config'
import type { ComponentOfType } from '@/domain/models/app/pages/components'
import type { StepRailStep } from '@/presentation/design/step-rail'
import type { ReactElement } from 'react'

/** Default maximum when `progressMax` is unset. */
const DEFAULT_MAX = 100

/** Bar heights (px) per size token — `sm` thinner than `default` thinner than `lg`. */
const BAR_HEIGHT_PX: Readonly<Record<string, number>> = { sm: 4, default: 8, lg: 12 }

/** Circle pixel diameters per size token. */
const CIRCLE_SIZE_PX: Readonly<Record<string, number>> = { sm: 48, default: 72, lg: 96 }

interface ProgressFields {
  readonly value: number
  readonly max: number
  readonly percent: number
  readonly variant: 'linear' | 'circle' | 'steps'
  readonly showLabel: boolean
  readonly size: string
  readonly id: string | undefined
  readonly label: string | undefined
  /** The name of a bar whose author wrote no `label`, in the page language. */
  readonly defaultLabel: string
  /** The named positions a `steps` rail draws. Empty for the other variants. */
  readonly steps: readonly StepRailStep[]
  readonly testId: string | undefined
  /** A bound bar's filled `labelTemplate`, printed instead of the percentage. */
  readonly labelText: string | undefined
  /** The type stamp every rendered component carries. */
  readonly componentType: string | undefined
  /** The type's design entry, then the node's `props.className`, for the root. */
  readonly className?: string
}

/** Resolve the numeric value/max/percent triple from the component fields. */
function resolveProgressNumbers(c: Partial<ComponentOfType<'progress'>>): {
  readonly value: number
  readonly max: number
  readonly percent: number
} {
  const value = typeof c.progressValue === 'number' ? c.progressValue : 0
  const max = typeof c.progressMax === 'number' && c.progressMax > 0 ? c.progressMax : DEFAULT_MAX
  const percent = max > 0 ? Math.round((value / max) * 100) : 0
  return { value, max, percent }
}

/** Resolve the progress fields from the component definition + raw props. */
function resolveProgressFields(
  component: ComponentOfType<'progress'> | undefined,
  rawProps: Record<string, unknown> | undefined,
  componentType: string | undefined
): Omit<ProgressFields, 'defaultLabel'> {
  const c: Partial<ComponentOfType<'progress'>> = component ?? {}
  const props = rawProps ?? {}
  const { value, max, percent } = resolveProgressNumbers(c)
  return {
    value,
    max,
    percent,
    variant: resolveVariant(c.progressVariant),
    showLabel: c.showLabel === true,
    size: typeof c.size === 'string' ? c.size : 'default',
    id: typeof props.id === 'string' ? props.id : undefined,
    label: typeof props.label === 'string' ? props.label : undefined,
    steps: resolveSteps(c.steps),
    testId: typeof props['data-testid'] === 'string' ? props['data-testid'] : undefined,
    labelText: typeof props['_progressLabel'] === 'string' ? props['_progressLabel'] : undefined,
    componentType,
  }
}

/**
 * The `steps` schema field, as the rail reads it.
 *
 * Authored as plain strings — a step in a sequence is its NAME and nothing
 * else, which is the whole difference from a form's steps, where a label
 * accompanies the fields the step collects.
 */
function resolveSteps(declared: unknown): readonly StepRailStep[] {
  return Array.isArray(declared)
    ? declared
        .filter((step): step is string => typeof step === 'string')
        .map((label) => ({ label }))
    : []
}

/** Which of the three renderings this progress draws. `linear` is the default. */
function resolveVariant(declared: unknown): 'linear' | 'circle' | 'steps' {
  if (declared === 'circle') return 'circle'
  return declared === 'steps' ? 'steps' : 'linear'
}

/** Render the circular (SVG ring) progress variant. */
function renderCircle(f: ProgressFields): ReactElement {
  const diameter = CIRCLE_SIZE_PX[f.size] ?? CIRCLE_SIZE_PX.default ?? 72
  const stroke = 6
  const radius = (diameter - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - f.percent / 100)
  const center = diameter / 2
  return (
    <div
      id={f.id}
      role="progressbar"
      aria-label={f.label ?? f.defaultLabel}
      aria-valuenow={f.value}
      aria-valuemin={0}
      aria-valuemax={f.max}
      data-slot="progress"
      data-component="progress"
      data-component-type={f.componentType}
      data-progress-variant="circle"
      className={mergePrestyle('relative inline-flex items-center justify-center', f.className)}
      style={{ width: diameter, height: diameter }}
    >
      <svg
        width={diameter}
        height={diameter}
      >
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={computeProgressCircleTrackStroke()}
          strokeWidth={stroke}
        />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={computeProgressCircleBarStroke()}
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${center} ${center})`}
        />
      </svg>
      {f.showLabel && (
        <span
          data-slot="progress-value"
          className={`absolute ${computeProgressLabelClasses()}`}
        >
          {f.labelText ?? `${String(f.percent)}%`}
        </span>
      )}
    </div>
  )
}

/** Render the linear (horizontal bar) progress variant. */
function renderLinear(f: ProgressFields): ReactElement {
  const height = BAR_HEIGHT_PX[f.size] ?? BAR_HEIGHT_PX.default ?? 8
  return (
    <div
      data-slot="progress"
      className={mergePrestyle('flex items-center gap-2', f.className)}
      data-component-type={f.componentType}
    >
      <div
        id={f.id}
        role="progressbar"
        aria-label={f.label ?? f.defaultLabel}
        aria-valuenow={f.value}
        aria-valuemin={0}
        aria-valuemax={f.max}
        data-slot="progress-track"
        data-component="progress"
        data-progress-variant="linear"
        className={computeProgressTrackClasses()}
        style={{ height }}
      >
        <div
          data-slot="progress-indicator"
          className={computeProgressBarClasses()}
          style={{ width: `${f.percent}%` }}
        />
      </div>
      {f.showLabel && (
        <span
          data-slot="progress-value"
          className={computeProgressLabelClasses()}
        >
          {f.labelText ?? `${String(f.percent)}%`}
        </span>
      )}
    </div>
  )
}

/**
 * Render the step-rail variant.
 *
 * The markup is deliberately not this component's own: it is the shared
 * `StepRail` design recipe, so a screen reader hears one vocabulary for one
 * idea.
 *
 * `role="progressbar"` is deliberately ABSENT here, where the other two
 * variants carry it. That role makes its children presentational, which would
 * hide the very list the rail is made of — and the list, with exactly one
 * `aria-current="step"`, already says both how many positions there are and
 * which one this is. The wrapper exists to carry the author's `id` and test id
 * around the rail rather than on it.
 */
function renderSteps(f: ProgressFields): ReactElement {
  // `progressValue` is a 1-based POSITION under this variant, not a percentage:
  // a four-step rail on its second step is `2`, which is what an author counts.
  return (
    <div
      id={f.id}
      aria-label={f.label}
      data-testid={f.testId}
      data-component="progress"
      data-component-type={f.componentType}
      data-progress-variant="steps"
      className={mergePrestyle('flex items-center', f.className)}
    >
      <StepRail
        steps={f.steps}
        current={f.value - 1}
      />
    </div>
  )
}

/**
 * Progress component renderer — dispatches to the step, circle or linear
 * variant.
 */
export const progressComponent: ComponentRenderer<'progress'> = ({
  component,
  rawProps,
  elementProps,
  currentLang,
  languages,
}) => {
  const fields = {
    ...resolveProgressFields(component, rawProps, hostComponentType(elementProps)),
    className: hostClassName(elementProps),
    defaultLabel: resolveInterpreterString('form.progress', currentLang, languages),
  }
  if (fields.variant === 'steps') return renderSteps(fields)
  return fields.variant === 'circle' ? renderCircle(fields) : renderLinear(fields)
}
