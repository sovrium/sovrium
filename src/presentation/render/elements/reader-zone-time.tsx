/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Fragment } from 'react'
import { usableLocale } from '@/domain/kernel/format/usable-locale'
import type { ReaderZoneMoment } from '@/presentation/render/props/reader-zone-moments'
import type { ReaderZoneReading } from '@/presentation/render/props/record-value-format'
import type { ReactNode } from 'react'

/**
 * A moment the browser writes again in its reader's zone: the text the server
 * printed (at the operator's zone, what a reader without scripts keeps), inside
 * a `<time>` carrying the instant and how it reads. The body-end
 * `reader-zone-time-script.ts` rewrites it before the page is read; with no
 * reading, the text alone.
 */
export function readerZoneText(
  text: string,
  reading: ReaderZoneReading | undefined,
  locale: string
): ReactNode {
  if (reading === undefined) return text
  return (
    <time
      dateTime={reading.dateTime}
      data-reader-zone={JSON.stringify({ l: usableLocale(locale), r: reading.recipe })}
    >
      {text}
    </time>
  )
}

/**
 * One piece of a text a `$record.` substitution wrote: plain text, or the text
 * of a `timeZone: local` moment, which is drawn inside the reader-zone element.
 */
export interface ReaderZoneSegment {
  readonly text: string
  readonly moment?: ReaderZoneMoment
}

/**
 * The resolver-to-renderer prop a component's `content` carries its segments
 * under (`resolve/reader-zone-substitution.ts`). Underscore-prefixed, so it
 * never reaches the DOM (`omitInternalMarkers`).
 */
export const READER_ZONE_CONTENT_PROP = '_readerZoneContent'

const isSegment = (value: unknown): value is ReaderZoneSegment =>
  value !== null &&
  typeof value === 'object' &&
  typeof (value as ReaderZoneSegment).text === 'string'

/**
 * `text` as segments when `segments` spell exactly that text, each local moment
 * inside its reader-zone element; `text` itself otherwise. The comparison is
 * what keeps the segments honest: a later pass that rewrote the text (a page
 * variable, a translation, a session placeholder) has made them stale, and the
 * text is then drawn as it is, in the operator's zone.
 */
export function readerZoneSegmentsText(text: string | undefined, segments: unknown): ReactNode {
  if (text === undefined || text === '' || !Array.isArray(segments)) return text
  if (!segments.every(isSegment) || segments.map((segment) => segment.text).join('') !== text) {
    return text
  }
  return segments.map((segment, index) => (
    <Fragment key={index}>
      {segment.moment === undefined
        ? segment.text
        : readerZoneText(segment.text, segment.moment, segment.moment.locale)}
    </Fragment>
  ))
}

/**
 * The resolver-to-renderer prop a component carries the segments of its STRING
 * children under: one list per child that writes a local moment.
 */
export const READER_ZONE_CHILDREN_PROP = '_readerZoneChildren'

/** A string child drawn with the segments that spell it, else as it is. */
const childNode = (child: ReactNode, index: number, lists: readonly unknown[]): ReactNode => {
  if (typeof child !== 'string') return child
  const drawn = lists
    .map((segments) => readerZoneSegmentsText(child, segments))
    .find((node) => node !== child)
  return drawn === undefined ? child : <Fragment key={`reader-zone-${index}`}>{drawn}</Fragment>
}

/**
 * What an element holds: its `content`, else its children, with each local
 * moment a `$record.` substitution wrote into either drawn in the reader-zone
 * element (see {@link readerZoneSegmentsText}).
 */
export function readerZoneBody(
  content: string | undefined,
  children: readonly ReactNode[],
  props: Readonly<Record<string, unknown>>
): ReactNode {
  const drawn = readerZoneSegmentsText(content, props[READER_ZONE_CONTENT_PROP])
  if (drawn !== undefined && drawn !== '') return drawn
  const lists = props[READER_ZONE_CHILDREN_PROP]
  return Array.isArray(lists)
    ? children.map((child, index) => childNode(child, index, lists))
    : children
}
