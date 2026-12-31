/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  formatKpiValue,
  type KpiAggregateConfig,
  type KpiFormatConfig,
} from '@/domain/models/app/pages/components/component-types/data/kpi/kpi-figure-service'
import { systemReadDoor } from '../runtime/batched-read'
import { resolvePageLocale } from '../runtime/page-locale'
import { KpiCard, type KpiTrendConfig } from './kpi-card'
import {
  resolveKpiThresholdColor,
  type KpiSparklineConfig,
  type KpiThresholdConfig,
} from './kpi-compute'
import { KpiLoading, KpiMissing, KpiReadFailure } from './kpi-skeleton'
import { useKpiTileFigure } from './use-kpi-aggregate'
import { useTileSparkline } from './use-kpi-sparkline'
import { KPI_NEUTRAL_VALUE, useKpiSystemValue } from './use-kpi-system-value'
import type { CurrencyDisplayOptions } from '@/domain/kernel/format/currency-format'
import type { KpiSystemSource } from '@/domain/models/app/pages/components/component-types/data/kpi'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'
import type { ReactElement } from 'react'

/**
 * KPI data source — discriminated: a DB table (`{ table, view?, filter? }`,
 * aggregated by the server's aggregate read) OR a system read endpoint (`{ system: {...} }`,
 * pre-computed scalar value-path).
 */
type KpiTableSource = {
  readonly table: string
  readonly view?: string
  readonly filter?: readonly DataFilter[]
}
type KpiDataSourceProp = KpiTableSource | { readonly system: KpiSystemSource }

/** Presentation config shared by both bindings. */
interface KpiPresentationProps {
  readonly label?: string
  readonly description?: string
  readonly kpiFormat?: KpiFormatConfig
  readonly icon?: string
  /** Server-resolved geometry for `icon` (see `@/presentation/design/lucide-glyph`). */
  readonly iconNode?: unknown
  readonly trend?: KpiTrendConfig
  /** The value's classes and its tone's ink, resolved server-side. */
  readonly valueClassName?: string
  readonly toneClassName?: string
  /** The rate-limited notice's words in the page language (`rateLimit.*`), where they differ from English. */
  readonly uiStrings?: Readonly<Record<string, string>>
}

interface KpiIslandProps extends KpiPresentationProps {
  readonly dataSource?: KpiDataSourceProp
  readonly kpiAggregate?: KpiAggregateConfig
  readonly thresholds?: readonly KpiThresholdConfig[]
  readonly sparkline?: KpiSparklineConfig
  /** The aggregated field's currency display, resolved server-side from `app.tables`. */
  readonly valueCurrency?: CurrencyDisplayOptions
  /** The figure comes from one aggregate read (resolved server-side); else from a page of records. */
  readonly aggregateRead?: boolean
  /** The sparkline comes from one grouped aggregate read (resolved server-side). */
  readonly sparklineRead?: boolean
  /** The figure the server drew for this reader, shown while the tile's first read is out. */
  readonly drawn?: number | null
  /** When the server read that figure: the tile takes it as its first read while fresh. */
  readonly drawnAt?: number
}

/** Narrowing guard: is this data source the system read-endpoint variant? */
function isSystemSource(
  dataSource: KpiDataSourceProp | undefined
): dataSource is { readonly system: KpiSystemSource } {
  return Boolean(dataSource && 'system' in dataSource && dataSource.system)
}

/**
 * System read-endpoint binding — reads a pre-computed scalar at `valuePath`
 * (formatted via `kpiFormat`) or interpolates a `valueTemplate`. While in flight,
 * and on a failed fetch / missing path, it degrades CALMLY to the neutral em-dash
 * value so the card keeps its server-known label (never a raw error region).
 */
function KpiSystemTile({
  system,
  label,
  description,
  kpiFormat,
  icon,
  iconNode,
  trend,
  valueClassName,
  toneClassName,
  thresholds,
  uiStrings,
}: KpiPresentationProps & {
  readonly system: KpiSystemSource
  readonly thresholds?: readonly KpiThresholdConfig[]
}): ReactElement {
  const { data, isError, error, refetch } = useKpiSystemValue(system)
  // A read model's failed read says so, as a figure over a table does.
  if (isError && systemReadDoor(system.endpoint))
    return (
      <KpiReadFailure
        label={label}
        onRetry={() => void refetch()}
        strings={uiStrings}
        error={error}
      />
    )
  const value =
    data?.kind === 'value'
      ? formatKpiValue(data.value, kpiFormat, resolvePageLocale())
      : data?.kind === 'template'
        ? data.value
        : KPI_NEUTRAL_VALUE

  return (
    <KpiCard
      label={label}
      description={description}
      value={value}
      icon={icon}
      iconNode={iconNode}
      trend={trend}
      valueClassName={valueClassName}
      toneClassName={toneClassName}
      thresholdColor={
        data?.kind === 'value' ? resolveKpiThresholdColor(data.value, thresholds) : undefined
      }
    />
  )
}

/** A table-bound tile's props: the binding, how its figure is read, and the server's figure. */
type KpiTableTileProps = KpiPresentationProps & {
  readonly source: KpiTableSource
  readonly kpiAggregate?: KpiAggregateConfig
  readonly thresholds?: readonly KpiThresholdConfig[]
  readonly sparkline?: KpiSparklineConfig
  readonly valueCurrency?: CurrencyDisplayOptions
  readonly aggregateRead?: boolean
  readonly sparklineRead?: boolean
  readonly drawn?: number | null
  readonly drawnAt?: number
}

/**
 * DB-table binding — the figure from one aggregate read (a page of records
 * reduced here when the figure is one the read cannot answer), formatted via
 * `kpiFormat`. A sparkline is one grouped aggregate read when the server says
 * it can be, else it reads its records.
 */
function KpiTableTile({
  source,
  kpiAggregate,
  kpiFormat,
  thresholds,
  sparkline,
  valueCurrency,
  uiStrings,
  aggregateRead,
  sparklineRead,
  drawn,
  drawnAt,
  ...card
}: KpiTableTileProps): ReactElement {
  const tileSparkline = useTileSparkline(source, sparkline, { aggregateRead, sparklineRead })
  const { rows, metric, caption, isLoading, isError, error, retry } = useKpiTileFigure(source, {
    aggregate: kpiAggregate ?? { function: 'count' },
    aggregateRead: aggregateRead === true,
    sparkline: tileSparkline.readsRecords,
    drawn,
    drawnAt,
  })

  if (isLoading)
    return (
      <KpiLoading
        label={uiStrings?.['kpi.loading']}
        valueClassName={card.valueClassName}
      />
    )
  if (isError)
    return (
      <KpiReadFailure
        label={card.label}
        onRetry={retry}
        strings={uiStrings}
        error={error}
      />
    )

  // A ratio over an empty denominator has no figure: the neutral dash, no threshold.
  const formatted =
    metric === null
      ? KPI_NEUTRAL_VALUE
      : formatKpiValue(metric, kpiFormat, resolvePageLocale(), valueCurrency)
  const thresholdColor = metric === null ? undefined : resolveKpiThresholdColor(metric, thresholds)

  return (
    <KpiCard
      {...card}
      value={formatted}
      caption={caption}
      thresholdColor={thresholdColor}
      sparklineSeries={tileSparkline.seriesOf(rows)}
    />
  )
}

/**
 * KPI island — client-side data-bound single-metric card.
 *
 * Dispatches on the discriminated `dataSource`:
 * - `{ system: {...} }` → {@link KpiSystemTile} (pre-computed scalar value-path)
 * - `{ table, ... }`    → {@link KpiTableTile} (one aggregate read)
 * - neither            → the shared missing-binding state
 *
 * The island host names the KPI (`data-component="kpi"`); every branch writes
 * its `data-kpi-state` there.
 */
export default function KpiIsland({ dataSource, ...props }: KpiIslandProps): ReactElement {
  if (isSystemSource(dataSource)) {
    return (
      <KpiSystemTile
        system={dataSource.system}
        {...props}
      />
    )
  }

  if (dataSource && 'table' in dataSource && dataSource.table) {
    return (
      <KpiTableTile
        source={dataSource}
        {...props}
      />
    )
  }

  return <KpiMissing strings={props.uiStrings} />
}
