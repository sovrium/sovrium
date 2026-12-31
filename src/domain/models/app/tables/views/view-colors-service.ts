/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The colours a view's `colors` give one record, for one reader.
 *
 * The rules a reader is coloured by are the ones whose condition reads, and
 * whose target is, a field she may read unmasked ({@link rulesForReader}): a
 * rule naming any other field is dropped before a single record is judged, so
 * neither the colour, nor which rule matched, nor whether one matched can
 * depend on a value she cannot read. For the row, the first row rule that
 * holds wins; for each cell, the first rule targeting that field that holds.
 *
 * A scale fills a number cell by where its value sits between two ends, and
 * the resolved colour of a cell is a matching rule's, then a scale's, then
 * the colour set by hand ({@link resolveViewColors}).
 *
 * The condition is judged by the caller's `matches` (the view filter judge),
 * so this module stays free of every other feature.
 */

import type { ViewColorRule, ViewColors, ViewColorScale } from './colors'

/** The colours resolved for one record: its row's fill and each cell's. */
export interface ResolvedRecordColors {
  readonly row?: string
  readonly cells?: Readonly<Record<string, string>>
}

/** The target a row rule names, or leaves out. */
const ROW_TARGET = 'row'

/** Whether an entry of a view's `colors` is a rule (it has a condition). */
export const isColorRule = (entry: ViewColors[number]): entry is ViewColorRule => 'when' in entry

/** The field a rule colours one cell of, or `undefined` for a row rule. */
export const ruleCellTarget = (rule: ViewColorRule): string | undefined =>
  rule.target === undefined || rule.target === ROW_TARGET ? undefined : rule.target

/** Every field name a condition tree reads, at any depth. */
export const conditionFieldNames = (node: unknown): readonly string[] => {
  if (typeof node !== 'object' || node === null) return []
  const record = node as Readonly<Record<string, unknown>>
  if (typeof record['field'] === 'string') return [record['field']]
  const children = [record['and'], record['or']].filter(Array.isArray) as unknown[][]
  return children.flatMap((list) => list.flatMap(conditionFieldNames))
}

/** Every field a rule depends on: those its condition reads, and the cell it colours. */
export const ruleFieldNames = (rule: ViewColorRule): readonly string[] => {
  const target = ruleCellTarget(rule)
  return [...conditionFieldNames(rule.when), ...(target === undefined ? [] : [target])]
}

/**
 * The rules of `colors` a reader is coloured by: each one every field of which
 * she may read unmasked (`readable`). Order is kept: it decides which wins.
 */
export const rulesForReader = (
  colors: ViewColors | undefined,
  readable: (field: string) => boolean
): readonly ViewColorRule[] =>
  (colors ?? []).filter(isColorRule).filter((rule) => ruleFieldNames(rule).every(readable))

/**
 * The colours `rules` give `record` (its field values by name), or `undefined`
 * when none holds. `matches` judges a rule's condition on the record.
 */
export const resolveRuleColors = (
  rules: readonly ViewColorRule[],
  record: Readonly<Record<string, unknown>>,
  matches: (condition: unknown, record: Readonly<Record<string, unknown>>) => boolean
): ResolvedRecordColors | undefined => {
  const holding = rules.filter((rule) => matches(rule.when, record))
  const row = holding.find((rule) => ruleCellTarget(rule) === undefined)?.color
  const cells = holding.reduce<Readonly<Record<string, string>>>((acc, rule) => {
    const target = ruleCellTarget(rule)
    return target === undefined || Object.hasOwn(acc, target)
      ? acc
      : { ...acc, [target]: rule.color }
  }, {})
  const hasCells = Object.keys(cells).length > 0
  if (row === undefined && !hasCells) return undefined
  return { ...(row !== undefined && { row }), ...(hasCells && { cells }) }
}

/** Whether an entry of a view's `colors` is a scale. */
export const isColorScale = (entry: ViewColors[number]): entry is ViewColorScale => 'scale' in entry

/** The field types a scale reads: numbers of every kind. */
export const SCALE_FIELD_TYPES: ReadonlySet<string> = new Set([
  'number',
  'integer',
  'decimal',
  'currency',
  'percentage',
  'duration',
  'rating',
])

/** The scales of `colors` a reader is coloured by: each one on a field she may read unmasked. */
export const scalesForReader = (
  colors: ViewColors | undefined,
  readable: (field: string) => boolean
): readonly ViewColorScale[] =>
  (colors ?? []).filter(isColorScale).filter((scale) => readable(scale.target))

/** The scales whose ends are not both set: their field's lowest and highest values are read. */
export const scaleFieldsNeedingBounds = (scales: readonly ViewColorScale[]): readonly string[] => [
  ...new Set(
    scales
      .filter((scale) => scale.scale.from === undefined || scale.scale.to === undefined)
      .map((scale) => scale.target)
  ),
]

/** The lowest and highest value of each field, as the server read them over the reader's rows. */
export type ScaleBounds = Readonly<
  Record<string, { readonly min: number | undefined; readonly max: number | undefined }>
>

type Rgb = readonly [number, number, number]

const channelsOf = (hex: string): Rgb => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
]

/** `x` rounded half up; the epsilon absorbs the float error of `a + (b - a) × t`. */
const roundHalfUp = (x: number): number => Math.floor(x + 0.5 + 1e-9)

const mix = (from: Rgb, to: Rgb, t: number): Rgb => [
  roundHalfUp(from[0] + (to[0] - from[0]) * t),
  roundHalfUp(from[1] + (to[1] - from[1]) * t),
  roundHalfUp(from[2] + (to[2] - from[2]) * t),
]

const toHex = (rgb: Rgb): string =>
  `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`

/** A cell value read as a number, or `undefined` when empty or not a number. */
const numberOf = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * The colour of `value` on `scale` between `from` and `to`: `t` is where it
 * sits, held between 0 and 1; with a middle colour the first half runs from
 * `min` to `mid` and the second from `mid` to `max`. Each channel is
 * interpolated and rounded half up. When `from` equals `to`, every value takes
 * `min`.
 */
export const scaleColorAt = (
  scale: ViewColorScale['scale'],
  value: number,
  ends: { readonly from: number; readonly to: number }
): string => {
  const span = ends.to - ends.from
  const t = span === 0 ? 0 : Math.min(1, Math.max(0, (value - ends.from) / span))
  const [min, max] = [channelsOf(scale.min), channelsOf(scale.max)]
  if (scale.mid === undefined) return toHex(mix(min, max, t))
  const mid = channelsOf(scale.mid)
  return toHex(t <= 0.5 ? mix(min, mid, t / 0.5) : mix(mid, max, (t - 0.5) / 0.5))
}

/** The colour a scale gives one record's cell, or `undefined` (an empty value, no ends). */
const scaleColorOf = (
  scale: ViewColorScale,
  record: Readonly<Record<string, unknown>>,
  bounds: ScaleBounds
): string | undefined => {
  const value = numberOf(record[scale.target])
  const from = scale.scale.from ?? bounds[scale.target]?.min
  const to = scale.scale.to ?? bounds[scale.target]?.max
  if (value === undefined || from === undefined || to === undefined) return undefined
  return scaleColorAt(scale.scale, value, { from, to })
}

/**
 * The colours a view gives one record: per cell, a matching rule first, then a
 * scale (the first on that field), then the colour set by hand; the row from
 * its rules. `undefined` when nothing colours it.
 */
export const resolveViewColors = (input: {
  readonly record: Readonly<Record<string, unknown>>
  readonly ruled: ResolvedRecordColors | undefined
  readonly scales: readonly ViewColorScale[]
  readonly bounds: ScaleBounds
  readonly handColors: Readonly<Record<string, string>> | undefined
}): ResolvedRecordColors | undefined => {
  const { record, ruled, scales, bounds } = input
  const scaled = scales.reduce<Readonly<Record<string, string>>>((acc, scale) => {
    const color = Object.hasOwn(acc, scale.target) ? undefined : scaleColorOf(scale, record, bounds)
    return color === undefined ? acc : { ...acc, [scale.target]: color }
  }, {})
  const cells = { ...input.handColors, ...scaled, ...ruled?.cells }
  const hasCells = Object.keys(cells).length > 0
  if (ruled?.row === undefined && !hasCells) return undefined
  return { ...(ruled?.row !== undefined && { row: ruled.row }), ...(hasCells && { cells }) }
}
