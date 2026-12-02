/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A drawn page cut into the parts it is sent in.
 *
 * The render leaves a mark where each late section belongs
 * (`render/page/page-sections.ts`): an empty element carrying the request's
 * nonce and the section's position. The page's document is cut at each mark
 * and at the end of its main region; a section's own document is cut between
 * the marks of its neighbours. No mark is ever sent.
 *
 * A mark is matched inside an opening tag only, with this request's nonce, so
 * no text a record or an author wrote can be read as one.
 */

import { findRegionOpening, insertAtRegionEnd } from '@/presentation/api/runtime/content-partial'
import { MAIN_REGION_ID, MAIN_REGION_TAG } from '@/presentation/render/page/main-region'
import { SECTION_MARK_ATTRIBUTE } from '@/presentation/render/page/page-sections'

interface Mark {
  readonly slot: number
  readonly start: number
  readonly end: number
}

const marksIn = (html: string, nonce: string): readonly Mark[] =>
  [
    ...html.matchAll(
      new RegExp(
        `<([a-z][a-z0-9]*)\\b[^<>]*\\s${SECTION_MARK_ATTRIBUTE}="${nonce}-(\\d+)"[^<>]*>\\s*</\\1>`,
        'g'
      )
    ),
  ].map((match) => ({
    slot: Number(match[2]),
    start: match.index,
    end: match.index + match[0].length,
  }))

/** Where the main region's content ends in `html`, or `undefined` without one. */
const regionEnd = (html: string, nonce: string): number | undefined => {
  const sentinel = `<!--${nonce}-->`
  const at = insertAtRegionEnd(html, MAIN_REGION_ID, sentinel, MAIN_REGION_TAG)?.indexOf(sentinel)
  return at === undefined || at === -1 ? undefined : at
}

/** Where the main region's content begins in `html`: past its opening tag. */
const regionStart = (html: string): number | undefined =>
  findRegionOpening(html, MAIN_REGION_ID, MAIN_REGION_TAG)?.end

/** A page's document around its late sections. */
export interface PageCut {
  /** The document up to the end of its main region, cut at each mark: one more than `slots`. */
  readonly segments: readonly string[]
  /** The position each cut stands for, in page order. */
  readonly slots: readonly number[]
  /** From the end of the main region to the end of the document. */
  readonly closing: string
}

/**
 * `html` cut at the marks of its late sections, or `undefined` when it holds
 * no main region or none of the marks (the page is then sent whole).
 */
export function cutAtSections(html: string, nonce: string): PageCut | undefined {
  const end = regionEnd(html, nonce)
  if (end === undefined) return undefined
  const marks = marksIn(html.slice(0, end), nonce)
  if (marks.length === 0) return undefined
  const starts = [0, ...marks.map((mark) => mark.end)]
  const ends = [...marks.map((mark) => mark.start), end]
  return {
    segments: starts.map((start, index) => html.slice(start, ends[index])),
    slots: marks.map((mark) => mark.slot),
    closing: html.slice(end),
  }
}

/**
 * The HTML of the section at `slot`, out of the document drawn for it alone:
 * what stands between the marks of its neighbours, within the main region.
 * `undefined` when the document holds no main region.
 */
export function sectionHtmlOf(document: string, nonce: string, slot: number): string | undefined {
  const [from, to] = [regionStart(document), regionEnd(document, nonce)]
  if (from === undefined || to === undefined) return undefined
  const marks = marksIn(document.slice(0, to), nonce)
  const before = marks.findLast((mark) => mark.slot < slot)
  const after = marks.find((mark) => mark.slot > slot)
  return document.slice(before?.end ?? from, after?.start ?? to)
}
