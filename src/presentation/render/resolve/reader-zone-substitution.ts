/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `timeZone: local` moment substituted into page text, kept as STRUCTURE.
 *
 * The server prints a `$record.<field>` token at the operator's zone, which is
 * the only zone it knows. A record-field of a `local` field draws that text
 * inside `<time datetime data-reader-zone>`, and the body-end script writes it
 * again in each reader's zone. Text that substitutes the same field must read
 * the same hour, so the text is split into segments: the text around the token,
 * and the token's own text with its moment. The renderer draws each moment in
 * the record-field's element (`elements/reader-zone-time.tsx`).
 *
 * Segments are carried beside the substituted string, never inside it: a
 * string reaches meta tags, attributes and addresses, where no element can
 * stand, and those keep the operator's text untouched.
 */

import {
  substituteScopedVars,
  withRecordText,
} from '@/domain/models/app/pages/substitute-record-vars'
import {
  READER_ZONE_CHILDREN_PROP,
  READER_ZONE_CONTENT_PROP,
  type ReaderZoneSegment,
} from '@/presentation/render/elements/reader-zone-time'
import {
  READER_ZONE_KEY,
  type ReaderZoneMoment,
} from '@/presentation/render/props/reader-zone-moments'
import type { ComponentContent, RenderProps } from './component-rewrite'

type Scopes = Readonly<Record<string, Readonly<Record<string, unknown>>>>

/**
 * Content after `$record.` substitution (`record-substitution.ts`): the text,
 * whether it is pinned to the text branch, and, for a TEXT template writing a
 * `timeZone: local` moment, its segments.
 */
export interface SubstitutedContent {
  readonly content: ComponentContent
  readonly forcePlainText: boolean
  readonly readerZone?: readonly ReaderZoneSegment[] | undefined
}

/**
 * One whole `$record.<field>` token, as the substitutor reads it: not escaped,
 * not part of a fallback chain, and not continued by a path or `.raw` (each of
 * those names something other than the field's own moment, and keeps reading
 * as text). An ESCAPED token before a `|` heads no chain, so the token after
 * it stands alone (`\$record.a|$record.b` fills `b`), as the substitutor reads it.
 */
const LOCAL_TOKEN =
  /(?<!\\)(?<!(?<!\\)\$record(?:\.\w+)+\|)\$record\.(\w+)(?!\w|\.\w|\|\$record\.)/g

/** The moments the `$record.` scope carries, by field name. */
const momentsOf = (scopes: Scopes): Readonly<Record<string, ReaderZoneMoment>> | undefined => {
  const moments = scopes['record']?.[READER_ZONE_KEY]
  return moments !== null && typeof moments === 'object'
    ? (moments as Readonly<Record<string, ReaderZoneMoment>>)
    : undefined
}

/**
 * `template` substituted against `scopes` (already projected for a text site),
 * as segments, or `undefined` when no token of it names a local moment. The
 * segments' texts join into exactly what the whole template substitutes to,
 * since every split falls between two tokens.
 */
export function readerZoneSegmentsOf(
  template: string,
  scopes: Scopes
): readonly ReaderZoneSegment[] | undefined {
  const moments = momentsOf(scopes)
  if (moments === undefined) return undefined
  const tokens = [...template.matchAll(LOCAL_TOKEN)].filter(
    (match) => match[1] !== undefined && Object.hasOwn(moments, match[1])
  )
  if (tokens.length === 0) return undefined
  const fill = (part: string): readonly ReaderZoneSegment[] =>
    part === '' ? [] : [{ text: substituteScopedVars(part, scopes) }]
  const walked = tokens.reduce<{
    readonly segments: readonly ReaderZoneSegment[]
    readonly end: number
  }>(
    (acc, match) => ({
      segments: [
        ...acc.segments,
        ...fill(template.slice(acc.end, match.index)),
        { text: substituteScopedVars(match[0], scopes), moment: moments[match[1] as string] },
      ],
      end: match.index + match[0].length,
    }),
    { segments: [], end: 0 }
  )
  return [...walked.segments, ...fill(template.slice(walked.end))]
}

/** `props` carrying a content's segments, unchanged when it has none. */
export const withReaderZoneContent = (
  props: RenderProps | undefined,
  segments: readonly ReaderZoneSegment[] | undefined
): RenderProps | undefined =>
  segments === undefined ? props : { ...(props ?? {}), [READER_ZONE_CONTENT_PROP]: segments }

/**
 * `props` carrying the segments of each STRING child that writes a local
 * moment, substituted against `record` as a string child is (its text
 * projection); unchanged when none does.
 */
export const withReaderZoneChildren = (
  props: RenderProps | undefined,
  children: readonly unknown[],
  record: Readonly<Record<string, unknown>>
): RenderProps | undefined => {
  const scopes = { record: withRecordText(record) }
  const lists = children.flatMap((child) => {
    const segments = typeof child === 'string' ? readerZoneSegmentsOf(child, scopes) : undefined
    return segments === undefined ? [] : [segments]
  })
  return lists.length === 0 ? props : { ...(props ?? {}), [READER_ZONE_CHILDREN_PROP]: lists }
}

/**
 * A breadcrumb's `currentLabel` local moments, under the key its renderer
 * reads, substituted against `prose` (the crumb's text projection); nothing when
 * it writes none.
 */
export const readerZoneCurrentLabelOf = (
  currentLabel: unknown,
  prose: Readonly<Record<string, unknown>>
): { readonly _readerZoneCurrentLabel?: readonly ReaderZoneSegment[] } => {
  const segments =
    typeof currentLabel === 'string'
      ? readerZoneSegmentsOf(currentLabel, { record: prose })
      : undefined
  return segments === undefined ? {} : { _readerZoneCurrentLabel: segments }
}

/** A description-list text detail's local moments, as the item key the list draws them from. */
export const readerZoneDetailOf = (
  detail: unknown,
  prose: Readonly<Record<string, unknown>>
): { readonly _readerZoneDetail?: readonly ReaderZoneSegment[] } => {
  const segments =
    typeof detail === 'string' ? readerZoneSegmentsOf(detail, { record: prose }) : undefined
  return segments === undefined ? {} : { _readerZoneDetail: segments }
}
