/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react'
import {
  commentCountLabel,
  type CountFormatForms,
} from '@/domain/models/app/pages/comment-count-label-service'
import { derivedReads, pageReads, type DerivedRead } from '../runtime/page-write-state'
import type { ReactElement } from 'react'

/**
 * Comment count island: the user-facing label of a record's comment total.
 *
 * Props (from SSR `data-island-props` JSON):
 * - `tableName` — table identifier (name OR id; the API resolves both)
 * - `recordId`  — record identifier
 * - `count`     — the total the server drew in the page; absent only where the
 *   render had no reader of comments (a static build), the island then reads it
 * - `format`    — the author's display template, e.g. "{count} notes"; absent,
 *   `words` (the page language's "{count} comment" / "{count} comments", its
 *   plural rule picking one for the live number)
 * - `emptyText` — the author's copy for zero, when set
 *
 * @see the comment count specs in
 *   `specs/pages/social/comments/comment-count-component.spec.ts`
 */
interface CommentCountIslandProps {
  readonly tableName?: string
  readonly recordId?: string
  readonly count?: number
  readonly format?: string | CountFormatForms
  readonly emptyText?: string
  readonly words: { readonly one: string; readonly other: string; readonly locale?: string }
  readonly 'data-testid'?: string
}

/**
 * The record's comment count. It starts from the number the server drew and
 * reads nothing at mount. It is a figure of the page's write state
 * (`runtime/page-write-state.ts`): a comment written in a thread of the same
 * record, once answered, or someone else's change to that thread heard on the
 * page's connection, reads it again through the write runtime, in the batched
 * read the page's figures share. The figure is the server's published total,
 * never moved in the browser; a refused read is zero (the 404 of a record
 * hidden from the reader). Where the server drew no number (a static build),
 * it is read at mount.
 */
function useCommentCount(props: CommentCountIslandProps): number {
  const { tableName, recordId } = props
  const [count, setCount] = useState(props.count ?? 0)
  const drawn = props.count !== undefined
  useEffect(() => {
    if (!tableName || !recordId) return undefined
    const state = { live: true }
    const address = `/api/tables/${tableName}/records/${encodeURIComponent(recordId)}/comments/count`
    const take = async (response: Response): Promise<void> => {
      const body = response.ok ? ((await response.json()) as { readonly count?: unknown }) : {}
      if (state.live) setCount(typeof body.count === 'number' ? body.count : 0)
    }
    const figure: DerivedRead = {
      reads: [],
      thread: { table: tableName, recordId },
      batches: true,
      refresh: (read) => read(address).then(take, () => undefined),
    }
    derivedReads.add(figure)
    // The read stops with the island: a record left before its count came asks for nothing more.
    const stop = new AbortController()
    // A static build drew no number: it is read once, in the page's batched read.
    if (!drawn) {
      void import('../runtime/batched-read')
        .then(() => pageReads.batched?.(address, stop.signal))
        .then((response) => (response === undefined ? undefined : take(response)))
        .catch(() => undefined)
    }
    return () => {
      state.live = false
      stop.abort()
      derivedReads.delete(figure)
    }
  }, [tableName, recordId, drawn])
  return count
}

export default function CommentCountIsland(props: CommentCountIslandProps): ReactElement {
  const { tableName, recordId, format, 'data-testid': testId } = props
  const count = useCommentCount(props)
  const label = commentCountLabel(count, props)

  return (
    // UNNAMED on purpose: `createRoot(host)` renders this INSIDE the SSR
    // `<span>` that already carries the author's `props.id`, so stamping it
    // here too would put the same id on two nested elements from the moment the
    // island mounts — making a `#count` assertion pass before hydration and
    // fail after it.
    //
    // The same holds for the accessible NAME, which stayed here by oversight
    // when the id moved: a lookup by that name found one element before
    // hydration and two nested ones after it. The host is the element that
    // exists whether or not this subtree ever mounts, so it keeps both.
    <span
      data-component="comment-count"
      data-component-type="comment-count"
      data-comment-count-format={typeof format === 'string' ? format : undefined}
      data-comment-count-table={tableName}
      data-comment-count-record-id={recordId}
      data-testid={testId}
      className="comment-count text-muted-foreground text-xs"
    >
      {label}
    </span>
  )
}
