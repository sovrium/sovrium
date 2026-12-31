/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The span arithmetic a sheet's layout operations and their carry work with
 * (`sheet-layout-service.ts`, `sheet-layout-carry-service.ts`): a span added,
 * removed or sized along one axis, sizes joined, groups ordered, a run named,
 * and the lines an axis leaves undrawn. The reading half of the layout, which
 * drawing a stored sheet needs, stays in `sheet-layout-copy-service.ts`.
 * Pure for its callers: no I/O, no Effect.
 */

import { columnLettersOf } from './sheet-address-service'
import {
  byFrom,
  collapsedSpansOf,
  firstSpanEndingFrom,
  joinedSpans,
  lastOf,
  type AxisLayout,
  type LayoutAxis,
  type LineSpan,
  type SizedSpan,
  type WorkingLayout,
} from './sheet-layout-copy-service'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the layout of one batch's working copy, local to one call, changed in place like its cells (see sheet-working-copy-service.ts) */

/** A run of lines as a label: `3` alone, `3–5` for a run; columns by their letters. */
export const runLabelOf = (axis: LayoutAxis, from: number, count: number): string => {
  const name = (line: number) => (axis === 'rows' ? String(line) : columnLettersOf(line))
  return `${name(from)}–${name(from + count - 1)}`
}

/** One axis of a layout. */
export const axisLayoutOf = (layout: WorkingLayout, axis: LayoutAxis): AxisLayout =>
  axis === 'rows' ? layout.rows : layout.columns

/**
 * `spans` (sorted, disjoint, never touching) with the lines `from` to
 * `from + count - 1` added: spans meeting or touching them are joined. Only
 * the spans the run reaches are walked.
 */
export const withSpanAdded = (
  spans: readonly LineSpan[],
  from: number,
  count: number,
  counter?: { comparisons: number }
): LineSpan[] => {
  const start = firstSpanEndingFrom(spans, from - 1, counter)
  let first = from
  let last = from + count - 1
  let end = start
  while (end < spans.length && spans[end]!.from <= last + 1) {
    first = Math.min(first, spans[end]!.from)
    last = Math.max(last, lastOf(spans[end]!))
    end += 1
  }
  return [...spans.slice(0, start), { from: first, count: last - first + 1 }, ...spans.slice(end)]
}

/**
 * `spans` (sorted, disjoint) with the lines `from` to `from + count - 1`
 * taken out: a span may be cut in two. Each piece keeps the properties of the
 * span it was cut from.
 */
export const withSpanRemoved = <S extends LineSpan>(
  spans: readonly S[],
  from: number,
  count: number,
  counter?: { comparisons: number }
): S[] => {
  const last = from + count - 1
  const start = firstSpanEndingFrom(spans, from, counter)
  let end = start
  const kept: S[] = []
  while (end < spans.length && spans[end]!.from <= last) {
    const span = spans[end]!
    if (span.from < from) kept.push({ ...span, count: from - span.from })
    if (lastOf(span) > last) kept.push({ ...span, from: last + 1, count: lastOf(span) - last })
    end += 1
  }
  return [...spans.slice(0, start), ...kept, ...spans.slice(end)]
}

/** Sized spans that touch with the same size joined, in one pass. */
export const joinedSizes = (spans: readonly SizedSpan[]): SizedSpan[] =>
  spans.reduce<SizedSpan[]>((joined, span) => {
    const previous = joined.at(-1)
    if (
      previous !== undefined &&
      previous.size === span.size &&
      lastOf(previous) + 1 === span.from
    ) {
      previous.count += span.count
      return joined
    }
    joined.push({ ...span })
    return joined
  }, [])

/**
 * `spans` (sorted, disjoint) with the lines `from` to `from + count - 1`
 * given `size`, or the default again (`null`); spans of equal size that touch
 * are joined.
 */
export const withSize = (
  spans: readonly SizedSpan[],
  from: number,
  count: number,
  size: number | null
): SizedSpan[] => {
  const cut = withSpanRemoved(spans, from, count)
  if (size === null) return cut
  const at = firstSpanEndingFrom(cut, from)
  return joinedSizes([...cut.slice(0, at), { from, count, size }, ...cut.slice(at)])
}

/** How many lines of an axis are not drawn: hidden, or inside a collapsed group. */
export const undrawnLinesOf = (axis: AxisLayout): number =>
  joinedSpans([...axis.hidden, ...collapsedSpansOf(axis.groups)].toSorted(byFrom)).reduce(
    (total, span) => total + span.count,
    0
  )
