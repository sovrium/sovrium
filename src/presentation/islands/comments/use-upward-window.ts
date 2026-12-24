/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An oldest-first thread read as a conversation: it opens on its latest
 * comments, the latest at the bottom right above the comment box, and older
 * ones are drawn above as the reader reaches the top.
 *
 * The thread asks the list for its pages newest first (offset 0 is the latest
 * page) and draws what it holds in writing order. Pages are MERGED by id, never
 * replaced: the latest page read again after a post brings the new comment
 * without dropping the older pages already drawn, and a page that overlaps one
 * already held (a comment written since shifts every offset by one) adds no row
 * twice. A page read again also says what is gone: a comment held within the
 * stretch of the thread the page covers that the page no longer lists was
 * deleted, and leaves. After a change made elsewhere every page held is read
 * again, so a deleted comment leaves wherever it was, and the comment its
 * delete slid across a page's edge is drawn.
 *
 * Two things the browser cannot do on its own:
 *
 * - **Keep what the reader reads in place.** Rows drawn ABOVE the viewport push
 *   everything below them down. The first row's position is noted before the
 *   older page is drawn and the page is scrolled back by what it moved, so the
 *   comment the reader was reading stays under their eyes. The thread opts out
 *   of the browser's own scroll anchoring (`overflow-anchor: none`), which would
 *   otherwise correct the same move a second time.
 * - **Show the reader the comment they posted.** It lands at the bottom, below
 *   the latest; once drawn, it is scrolled into view if it is not already.
 */

import { useLayoutEffect, type RefObject } from 'react'
import type { CommentRecord } from './comment-thread-types'

/**
 * Writing order: the server's own, creation time then id. The list writes every
 * time as one ISO 8601 form, so the text sorts as the instant does; no two
 * comments held share an id.
 */
const writingKey = (comment: CommentRecord | undefined): string =>
  comment === undefined ? '' : comment.createdAt + comment.id
const byWriting = (a: CommentRecord, b: CommentRecord): number =>
  writingKey(a) < writingKey(b) ? -1 : 1

/** Where a page read newest first sits: at the latest end of the thread, at its oldest end. */
export interface PageEnds {
  readonly latest: boolean
  readonly oldest: boolean
}

/**
 * `held` with every comment of `page`, in writing order. The page, read newest
 * first, covers the thread from its oldest comment to its newest, and on to the
 * thread's end at an end it reaches: a held comment in that stretch is either
 * in the page or gone, so the page stands for all of it.
 */
export const mergeInWritingOrder = (
  held: ReadonlyArray<CommentRecord>,
  page: ReadonlyArray<CommentRecord>,
  { latest, oldest }: PageEnds
): ReadonlyArray<CommentRecord> => {
  // An empty page at the latest end is an empty thread; any other covers nothing.
  if (page.length === 0) return latest ? page : held
  const low = oldest ? '' : writingKey(page.at(-1))
  const high = latest ? '~' : writingKey(page[0])
  const outside = (comment: CommentRecord): boolean =>
    writingKey(comment) < low || writingKey(comment) > high
  return [...held.filter(outside), ...page].toSorted(byWriting)
}

const ROW = '[data-testid="comment"]'

/** The first row and where it sat before older rows were drawn; `reveal` once the reader posted. */
export interface UpwardPlace {
  readonly row?: Element | null
  readonly top?: number
  readonly reveal?: boolean
}

/** Note where the first row sits, before an older page is drawn above it. */
export const noteFirstRow = (
  root: RefObject<HTMLElement | null>,
  place: RefObject<UpwardPlace>
): void => {
  const row = root.current?.querySelector(ROW)
  // eslint-disable-next-line no-param-reassign -- a ref cell is the sanctioned mutable slot, read by the next draw
  place.current = { ...place.current, row, top: row?.getBoundingClientRect().top }
}

/**
 * After each draw of `visible`: scroll back by what the noted row moved, and
 * bring the last row into view when the reader has just posted.
 */
export function useKeepPlace(
  root: RefObject<HTMLElement | null>,
  place: RefObject<UpwardPlace>,
  visible: ReadonlyArray<CommentRecord>
): void {
  useLayoutEffect(() => {
    const { row, top = 0, reveal } = place.current
    // eslint-disable-next-line no-param-reassign -- a ref cell is the sanctioned mutable slot; a noted place serves one draw
    place.current = {}
    if (row?.isConnected) window.scrollBy(0, row.getBoundingClientRect().top - top)
    const rows = root.current?.querySelectorAll(ROW)
    if (reveal) rows?.[rows.length - 1]?.scrollIntoView({ block: 'nearest' })
  }, [root, place, visible])
}
