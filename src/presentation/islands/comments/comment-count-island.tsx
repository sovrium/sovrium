/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react'
import { fetchCoalesced } from '../runtime/coalesced-read'
import type { ReactElement } from 'react'

/**
 * Comment count island — fetches the total comment count for a record
 * from the existing comments API (`GET /api/tables/:tableName/records/
 * :recordId/comments?limit=0`) and renders the user-facing label.
 *
 * Props (from SSR `data-island-props` JSON):
 * - `tableName` — table identifier (name OR id; the API resolves both)
 * - `recordId`  — record identifier
 * - `format`    — display template, e.g. "{count} comments"
 * - `emptyText` — copy when count === 0
 * - `emptyTextWasCustomized` — true when the page author explicitly set
 *   `emptyText`. When false the renderer falls back to substituting `0`
 *   into the default format (so "0 comments" appears on first paint).
 *
 * When `tableName` or `recordId` is missing the island shows the
 * already-rendered SSR label (it cannot fetch a count without both).
 *
 * @see [internal ref] … 035 in
 * `[internal ref]`
 */
interface CommentCountIslandProps {
  readonly tableName?: string
  readonly recordId?: string
  readonly format: string
  readonly emptyText: string
  readonly emptyTextWasCustomized: boolean
  readonly 'data-testid'?: string
}

interface CommentsListResponse {
  readonly comments: ReadonlyArray<{ readonly id: string }>
  readonly pagination?: {
    readonly total: number
    readonly limit: number
    readonly offset: number
    readonly hasMore: boolean
  }
}

/**
 * The record's comment count: read once on mount, with a plain request shared
 * with any identical one in flight. No query cache: the figure is one number,
 * and the query observer would weigh more than the island. No write of the page
 * changes it (comments are no table's rows), so nothing registers it for a
 * re-read. A refused or failed read is zero, matching the anti-enumeration 404
 * of the comments list.
 */
function useCommentCount(tableName: string | undefined, recordId: string | undefined): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!tableName || !recordId) return undefined
    const state = { live: true }
    void fetchCoalesced(`/api/tables/${tableName}/records/${recordId}/comments?limit=1&offset=0`)
      .then(async (response) =>
        response.ok ? ((await response.json()) as CommentsListResponse) : undefined
      )
      .catch(() => undefined)
      .then((data) => {
        if (state.live) setCount(data?.pagination?.total ?? data?.comments?.length ?? 0)
      })
    return () => {
      state.live = false
    }
  }, [tableName, recordId])
  return count
}

function resolveCountLabel(
  count: number,
  format: string,
  emptyText: string,
  emptyTextWasCustomized: boolean
): string {
  if (count === 0 && emptyTextWasCustomized) return emptyText
  if (count === 0 && format === '{count} comments') return emptyText
  return format.replace('{count}', String(count))
}

export default function CommentCountIsland({
  tableName,
  recordId,
  format,
  emptyText,
  emptyTextWasCustomized,
  'data-testid': testId,
}: CommentCountIslandProps): ReactElement {
  const count = useCommentCount(tableName, recordId)
  const label = resolveCountLabel(count, format, emptyText, emptyTextWasCustomized)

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
      data-comment-count-format={format}
      data-comment-count-table={tableName}
      data-comment-count-record-id={recordId}
      data-testid={testId}
      className="comment-count text-muted-foreground text-xs"
    >
      {label}
    </span>
  )
}
