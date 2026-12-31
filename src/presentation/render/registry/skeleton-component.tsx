/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SSR renderer for the `skeleton` page component.
 *
 * Renders a loading-placeholder block sized by the author-declared
 * `skeletonWidth` / `skeletonHeight` CSS lengths. The `skeletonVariant`
 * controls the shape:
 *  - `text` (default): slightly-rounded bar.
 *  - `circular`: a full circle (avatar placeholder).
 *  - `rectangular`: a square-cornered block (card/image placeholder).
 *
 * `animate` (default `true`) applies Tailwind's `animate-pulse` so the
 * placeholder visibly shimmers; setting it `false` renders a static block.
 * The author-declared `props.id` is placed on the element so layout
 * assertions can resolve and measure it via `#id`.
 *
 * Pure SSR component — no interactivity, no island required.
 *
 * Visual tone comes from {@link computeSkeletonClasses}: shadcn/ui's
 * `Skeleton` (`data-slot="skeleton"`), a `bg-muted` block with `animate-pulse`,
 * on the radius each of the three shapes names.
 */

import {
  hostClassName,
  hostComponentType,
} from '@/presentation/render/registry/island-host-attributes'
import { computeSkeletonClasses, type SkeletonVariant } from '../../design/feedback-default-classes'
import { mergePrestyle } from './interactive-prestyle-builders'
import type { ComponentRenderer } from './component-dispatch-config'
import type { ComponentOfType } from '@/domain/models/app/pages/components'
import type { ReactElement } from 'react'

const SKELETON_VARIANTS = new Set<SkeletonVariant>(['text', 'circular', 'rectangular'])

function resolveSkeletonVariant(value: unknown): SkeletonVariant {
  return typeof value === 'string' && SKELETON_VARIANTS.has(value as SkeletonVariant)
    ? (value as SkeletonVariant)
    : 'text'
}

interface SkeletonFields {
  readonly variant: SkeletonVariant
  readonly width: string
  readonly height: string
  readonly animate: boolean
  readonly id: string | undefined
}

/** Resolve the skeleton fields from the component definition + raw props. */
function resolveSkeletonFields(
  component: ComponentOfType<'skeleton'> | undefined,
  rawProps: Record<string, unknown> | undefined
): SkeletonFields {
  const props = rawProps ?? {}
  return {
    variant: resolveSkeletonVariant(component?.skeletonVariant),
    width: typeof component?.skeletonWidth === 'string' ? component.skeletonWidth : '100%',
    height: typeof component?.skeletonHeight === 'string' ? component.skeletonHeight : '1rem',
    animate: component?.animate !== false,
    id: typeof props.id === 'string' ? props.id : undefined,
  }
}

/**
 * Skeleton component renderer.
 */
export const skeletonComponent: ComponentRenderer<'skeleton'> = ({
  component,
  rawProps,
  elementProps,
}) => {
  const f = resolveSkeletonFields(component, rawProps)
  const className = computeSkeletonClasses({ variant: f.variant, animate: f.animate })
  const skeleton: ReactElement = (
    <div
      id={f.id}
      data-skeleton=""
      data-slot="skeleton"
      data-component="skeleton"
      data-component-type={hostComponentType(elementProps)}
      data-skeleton-variant={f.variant}
      data-animate={f.animate ? 'true' : 'false'}
      aria-hidden="true"
      className={mergePrestyle(className, hostClassName(elementProps))}
      style={{ width: f.width, height: f.height }}
    />
  )
  return skeleton
}
