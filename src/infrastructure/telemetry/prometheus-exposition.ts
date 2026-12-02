/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The server's metric instruments, in the Prometheus text exposition format
 * (version 0.0.4), for the scrape endpoint.
 *
 * The values are the ones the OTLP push reads: Effect's process-wide metric
 * registry, read through `Metric.snapshot`. Nothing here records anything, and
 * there is no second registry.
 *
 * - **Names.** The instrument name with every character outside
 *   `[a-zA-Z0-9_:]` replaced by `_`; a counter gains `_total`. No unit suffix.
 * - **Families.** One `# HELP` line (the instrument's description) and one
 *   `# TYPE` line, then every series of that instrument.
 * - **Labels.** The instrument's attributes, less `unit` and `time_unit`, which
 *   carry the OTLP unit and are not dimensions. A label name keeps
 *   `[a-zA-Z0-9_]` only; one the format reserves (`__…`, `le` on a histogram)
 *   is prefixed with `attr_`.
 * - **Histograms.** Cumulative `_bucket{le="…"}` samples up to `+Inf`, then
 *   `_sum` and `_count`.
 *
 * Counters, gauges and histograms are rendered; the registry holds no other
 * kind today, and a frequency or summary is left out rather than guessed at.
 */

import { Effect, Metric } from 'effect'

/** Attributes that carry the OTLP unit rather than a dimension. */
const UNIT_ATTRIBUTES: ReadonlySet<string> = new Set(['unit', 'time_unit'])

/** A name with every `disallowed` character replaced by `_`, a leading digit prefixed with `_`. */
const sanitizeWith =
  (disallowed: RegExp) =>
  (name: string): string => {
    const replaced = name.replace(disallowed, '_')
    return /^[0-9]/.test(replaced) ? `_${replaced}` : replaced
  }

/** A metric name: `[a-zA-Z_:][a-zA-Z0-9_:]*`. */
const sanitizeMetricName = sanitizeWith(/[^a-zA-Z0-9_:]/g)

/** A label name: `[a-zA-Z_][a-zA-Z0-9_]*`, a colon included in what is replaced. */
const sanitizeLabelName = sanitizeWith(/[^a-zA-Z0-9_]/g)

/**
 * A label name as rendered: sanitized, then prefixed with `attr_` when it would
 * take a name the format reserves (`__…`, or `le` on a histogram's buckets).
 */
const labelNameOf = (key: string, histogram: boolean): string => {
  const name = sanitizeLabelName(key)
  return name.startsWith('__') || (histogram && name === 'le') ? `attr_${name}` : name
}

/** A label value, escaped as the format requires. */
const escapeLabelValue = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')

/** A HELP text, escaped as the format requires. */
const escapeHelp = (text: string): string => text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')

/** A sample value in the format's spelling. */
const formatValue = (value: number | bigint): string => {
  if (typeof value === 'bigint') return value.toString()
  if (Number.isNaN(value)) return 'NaN'
  if (value === Infinity) return '+Inf'
  if (value === -Infinity) return '-Inf'
  return String(value)
}

/** The label pairs of one series, the unit attributes left out. */
const labelPairsOf = (snapshot: Metric.Metric.Snapshot): readonly (readonly [string, string])[] =>
  Object.entries(snapshot.attributes ?? {})
    .filter(([key]) => !UNIT_ATTRIBUTES.has(key))
    .map(([key, value]) => [labelNameOf(key, snapshot.type === 'Histogram'), value] as const)

/** `{a="1",b="2"}`, or nothing for a series without labels. */
const renderLabels = (pairs: readonly (readonly [string, string])[]): string =>
  pairs.length === 0
    ? ''
    : `{${pairs.map(([key, value]) => `${key}="${escapeLabelValue(value)}"`).join(',')}}`

/** The `# TYPE` word of a snapshot, or `undefined` for a kind left out. */
const typeWordOf = (snapshot: Metric.Metric.Snapshot): string | undefined => {
  switch (snapshot.type) {
    case 'Counter':
      return 'counter'
    case 'Gauge':
      return 'gauge'
    case 'Histogram':
      return 'histogram'
    case 'Frequency':
    case 'Summary':
      return undefined
  }
}

/** The family name of a snapshot: counters end in `_total`. */
const familyNameOf = (snapshot: Metric.Metric.Snapshot): string => {
  const base = sanitizeMetricName(snapshot.id)
  return snapshot.type === 'Counter' && !base.endsWith('_total') ? `${base}_total` : base
}

/** The sample lines of one series. */
const sampleLinesOf = (family: string, snapshot: Metric.Metric.Snapshot): readonly string[] => {
  const pairs = labelPairsOf(snapshot)
  switch (snapshot.type) {
    case 'Counter':
      return [`${family}${renderLabels(pairs)} ${formatValue(snapshot.state.count)}`]
    case 'Gauge':
      return [`${family}${renderLabels(pairs)} ${formatValue(snapshot.state.value)}`]
    case 'Histogram': {
      const { buckets, count, sum } = snapshot.state
      const bucketLines = [
        ...buckets.map(([boundary, cumulative]) => ({ le: formatValue(boundary), cumulative })),
        { le: '+Inf', cumulative: count },
      ].map(
        ({ le, cumulative }) =>
          `${family}_bucket${renderLabels([...pairs, ['le', le]])} ${formatValue(cumulative)}`
      )
      return [
        ...bucketLines,
        `${family}_sum${renderLabels(pairs)} ${formatValue(sum)}`,
        `${family}_count${renderLabels(pairs)} ${formatValue(count)}`,
      ]
    }
    case 'Frequency':
    case 'Summary':
      return []
  }
}

/**
 * One family's HELP, TYPE and sample lines. Two instruments whose names
 * sanitize to one family but whose kinds differ cannot share it: the first
 * seen is shown, the other left out.
 */
const renderFamily = (
  family: string,
  members: readonly Metric.Metric.Snapshot[]
): readonly string[] => {
  const [first] = members
  const typeWord = first === undefined ? undefined : typeWordOf(first)
  if (first === undefined || typeWord === undefined) return []
  return [
    `# HELP ${family} ${escapeHelp(first.description ?? first.id)}`,
    `# TYPE ${family} ${typeWord}`,
    ...members
      .filter((member) => member.type === first.type)
      .flatMap((member) => sampleLinesOf(family, member)),
  ]
}

/**
 * Render registry snapshots as one text exposition. Series of one instrument
 * are grouped under one family, families in the order they were first seen.
 */
export const renderPrometheusExposition = (
  snapshots: readonly Metric.Metric.Snapshot[]
): string => {
  const families = Map.groupBy(snapshots, familyNameOf)
  const lines = [...families].flatMap(([family, members]) => renderFamily(family, members))
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

/** The current exposition of the process-wide metric registry. */
export const prometheusExposition: Effect.Effect<string> = Metric.snapshot.pipe(
  Effect.map(renderPrometheusExposition)
)
