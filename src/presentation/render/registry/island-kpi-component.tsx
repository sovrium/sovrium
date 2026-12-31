/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CARD_SLOT_ATTRIBUTES } from '@/presentation/design/card-default-classes'
import { cn } from '@/presentation/design/class-merge'
import {
  computeKpiCardClasses,
  computeKpiFigureSkeletonClasses,
  KPI_HEADER_CLASSES,
  KPI_SKELETON_CLASSES,
  KPI_STACK_CLASSES,
  computeKpiLabelClasses,
  computeKpiValueClasses,
  computeKpiValueSizeClasses,
} from '@/presentation/design/kpi-default-classes'
import { toneTextClass } from '@/presentation/design/tone-classes'
import { resolveLucideIconNode } from '@/presentation/render/elements/lucide-resolver'
import { plannedReadHostMark } from '@/presentation/render/page/page-data-payload'
import { isSpecimenDrawing } from '@/presentation/render/page/specimen-drawing'
import { mergeCardSurface } from '@/presentation/render/registry/interactive-prestyle-builders'
import { authoredClassName, namedHost } from '@/presentation/render/registry/island-host-attributes'
import { DRAWN_CONTENT_KEY } from '@/presentation/render/resolve/drawn-island-content'
import { drawnKpiCard } from './drawn-kpi-card'
import { islandFallback, renderSpecimenDash } from './specimen-island-states'
import { isWithheldKpi, withheldKpiCard } from './withheld-kpi-card'
import type { ComponentRenderer } from './component-dispatch-config'
import type { PartClassMap } from '@/domain/models/app/design/component-parts'
import type { Tone } from '@/domain/models/app/pages/components/shared-schemas'
import type { ResponsiveValues } from '@/presentation/design/responsive-classes'
import type { DrawnFigure } from '@/presentation/render/resolve/drawn-island-content'
import type { ReactElement } from 'react'

/**
 * The value's classes, resolved here where the class merger is: `valueClassName`
 * is the recipe under the per-breakpoint `size` and the author's `value` part
 * (`design.components.kpi` under the instance's `classes`); `toneClassName` is
 * the `tone`'s ink. The card adds the ink last — a matching threshold's in place
 * of the tone's — so the island needs no merger of its own.
 */
const kpiValueClasses = (
  elementProps: Record<string, unknown>,
  parts: PartClassMap | undefined
): { readonly valueClassName?: string; readonly toneClassName?: string } => {
  const size = elementProps.size as ResponsiveValues<'sm' | 'md' | 'lg'> | undefined
  const tone = toneTextClass(elementProps.tone as Tone | undefined)
  const part = parts?.['value']
  return {
    ...(size === undefined && part === undefined
      ? {}
      : {
          valueClassName: cn(
            computeKpiValueClasses({ sized: size !== undefined }),
            computeKpiValueSizeClasses(size),
            part
          ),
        }),
    ...(tone === undefined ? {} : { toneClassName: tone }),
  }
}

/**
 * Extracts KPI island props from section component props.
 *
 * Forwarded to the KPI island for client-side data fetching, single-metric
 * aggregation, and formatted card rendering.
 */
function extractKpiProps(
  elementProps: Record<string, unknown>,
  parts: PartClassMap | undefined
): Record<string, unknown> {
  return {
    ...kpiValueClasses(elementProps, parts),
    dataSource: elementProps.dataSource,
    label: elementProps.label,
    description:
      typeof elementProps.description === 'string' ? elementProps.description : undefined,
    kpiAggregate: elementProps.kpiAggregate,
    kpiFormat: elementProps.kpiFormat,
    // The aggregated field's currency display, resolved from `app.tables`, so
    // a currency KPI shows the field's precision in the page language.
    valueCurrency: elementProps.valueCurrency,
    // Read the figures from one aggregate read rather than a page of records.
    aggregateRead: elementProps.aggregateRead,
    // Its sparkline from one grouped aggregate read rather than a page of records.
    sparklineRead: elementProps.sparklineRead,
    icon: elementProps.icon,
    // Server-resolved icon geometry. The island draws from this instead of
    // resolving the name itself, which is what keeps lucide's ~2,000-icon set
    // (a measured 668 KB chunk) out of the island graph — see
    // `@/presentation/design/lucide-glyph`.
    iconNode:
      typeof elementProps.icon === 'string' ? resolveLucideIconNode(elementProps.icon) : undefined,
    trend: elementProps.trend,
    thresholds: elementProps.thresholds,
    sparkline: elementProps.sparkline,
    // The rate-limited notice's and loading status's words, where they differ from English.
    uiStrings: elementProps.uiStrings,
  }
}

/**
 * The tile drawn with the figure the server read for its reader
 * (`drawn-island-content.ts`), or `undefined` when none was read.
 */
const drawnKpiOf = (
  elementProps: Record<string, unknown>,
  parts: PartClassMap | undefined,
  currentLang: string | undefined
): ReactElement | undefined => {
  // Stamped with when it was read (`withDrawnContent`), so the island takes it as read.
  const drawn = elementProps[DRAWN_CONTENT_KEY] as (DrawnFigure & { at?: number }) | undefined
  if (drawn === undefined) return undefined
  const props = extractKpiProps(elementProps, parts)
  return drawnKpiCard(elementProps, {
    ...kpiValueClasses(elementProps, parts),
    props,
    planned: plannedReadHostMark('kpi', props),
    metric: drawn.metric,
    at: drawn.at,
    currentLang,
  })
}

/** The skeleton's status name: `kpi.loading` in the page language, English when they agree. */
const kpiLoadingLabel = (elementProps: Record<string, unknown>): string =>
  (elementProps.uiStrings as Readonly<Record<string, string>> | undefined)?.['kpi.loading'] ??
  'Loading KPI...'

/** The figure's stand-in: one line of the figure's own type, so the card keeps its height when it comes. */
const figureSkeleton = (islandProps: Record<string, unknown>): ReactElement => (
  <div
    data-slot="skeleton"
    className={computeKpiFigureSkeletonClasses(islandProps['valueClassName'] as string | undefined)}
  >
    &nbsp;
  </div>
)

/**
 * The KPI tile: an island reading the records API for its figure, its label
 * server-rendered beside the skeleton — or, over a table its visitor may not
 * read, the withheld static card (`withheld-kpi-card.tsx`).
 */
export const islandKpiComponent: ComponentRenderer = ({
  elementProps,
  designStyles,
  currentLang,
}) => {
  if (isWithheldKpi(elementProps)) return withheldKpiCard(elementProps)
  const drawn = drawnKpiOf(elementProps, designStyles?.parts, currentLang)
  if (drawn !== undefined) return drawn
  const islandProps = extractKpiProps(elementProps, designStyles?.parts)
  const propsJson = JSON.stringify(islandProps)
  // GAP-I1: server-render the KPI label as visible text in the SSR skeleton.
  // The label is a static, public binding (not record data), so it can paint
  // pre-hydration and remain visible to anonymous visitors on public pages —
  // independent of the auth-gated records fetch the island performs.
  const kpiLabel = typeof elementProps.label === 'string' ? elementProps.label : undefined
  const specimen = isSpecimenDrawing()

  // The ONE element naming the KPI; the mounted card writes `data-kpi-state` onto it.
  return (
    <div
      id={elementProps.id as string | undefined}
      data-island="kpi"
      data-island-props={propsJson}
      {...plannedReadHostMark('kpi', islandProps)}
      {...namedHost('kpi')}
      data-testid={elementProps['data-testid'] as string | undefined}
      {...CARD_SLOT_ATTRIBUTES}
      className={mergeCardSurface(computeKpiCardClasses(), authoredClassName(elementProps))}
    >
      {/* Loading skeleton — preserved as Suspense fallback.

          The host IS the card, and the skeleton sits in a card header on the
          SAME parts the hydrated `KpiCard` draws, so the card does not change
          at the moment the island mounts, and the label that was
          server-rendered does not jump. */}
      <div
        className={KPI_STACK_CLASSES}
        // A specimen fetches nothing, so its card is not loading: it reads empty.
        {...(specimen ? {} : { 'data-loading-status': '', role: 'status' })}
        aria-label={specimen ? undefined : kpiLoadingLabel(elementProps)}
      >
        <div
          data-slot="card-header"
          className={KPI_HEADER_CLASSES}
        >
          {kpiLabel ? (
            <div
              data-slot="card-description"
              data-role="kpi-label"
              className={computeKpiLabelClasses()}
            >
              {kpiLabel}
            </div>
          ) : specimen ? undefined : (
            <div
              data-slot="skeleton"
              className={`${KPI_SKELETON_CLASSES} h-5 w-32`}
            />
          )}
          {islandFallback(figureSkeleton(islandProps), renderSpecimenDash)}
        </div>
      </div>
    </div>
  )
}
