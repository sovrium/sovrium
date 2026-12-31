/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useRef, useState, type RefObject } from 'react'
import { readAddress } from '../runtime/island-read'
import { usePlannedQuery } from '../runtime/planned-query'
import { buildListUrl, pageSizeOf } from './comment-thread-api'
import { useCommentMutations } from './use-comment-mutations'
import { useScrollFetch } from './use-scroll-fetch'
import { useThreadFollow, useThreadReread } from './use-thread-follow'
import { useMarkThreadRead } from './use-thread-read-state'
import {
  mergeInWritingOrder,
  noteFirstRow,
  useKeepPlace,
  type UpwardPlace,
} from './use-upward-window'
import type { CommentsListResponse, CommentThreadIslandProps } from './comment-thread-types'

type Sort = 'newest' | 'oldest'

/** One page of the thread, accumulated across pages when the thread scrolls. */
function useCommentPages(input: {
  readonly tableName: string
  readonly recordId: string
  readonly limit: number
  readonly paginationStyle: CommentThreadIslandProps['paginationStyle']
  readonly sort: Sort
  readonly offset: number
  /** Called before a page is drawn: an older one goes above the rows already there. */
  readonly beforeOlderPage: () => void
}) {
  const { tableName, recordId, limit, paginationStyle, sort, offset } = input
  // An oldest-first thread paged as the reader scrolls opens on its latest
  // comments and reads older ones upward (`use-upward-window.ts`).
  const upward = sort === 'oldest' && paginationStyle === 'loadMore'
  const [loadedComments, setLoadedComments] = useState<CommentsListResponse['comments']>([])
  const listQuery = usePlannedQuery<CommentsListResponse>({
    queryKey: ['comments', tableName, recordId, sort, offset, limit],
    // A record's comments are no table's rows: the thread's own writes and its live follow refresh them.
    meta: { reads: [], class: 'derived' },
    queryFn: async ({ signal }) => {
      // An upward thread reads newest first: offset 0 is its latest page.
      const url = buildListUrl({
        tableName,
        recordId,
        limit,
        offset,
        sort: upward ? 'newest' : sort,
      })
      const response = await readAddress(url, { signal })
      if (!response.ok) {
        return { comments: [], pagination: { total: 0, limit, offset, hasMore: false } }
      }
      const json = (await response.json()) as CommentsListResponse
      if (upward) {
        input.beforeOlderPage()
        const ends = { latest: offset === 0, oldest: json.pagination?.hasMore === false }
        setLoadedComments((prev) => mergeInWritingOrder(prev, json.comments, ends))
      } else if (paginationStyle === 'loadMore') {
        setLoadedComments((prev) => (offset === 0 ? json.comments : [...prev, ...json.comments]))
      } else {
        setLoadedComments(json.comments)
      }
      return json
    },
    staleTime: 5000,
  })
  const visible = paginationStyle === 'loadMore' ? loadedComments : (listQuery.data?.comments ?? [])
  const forget = (): void => setLoadedComments([])
  return { listQuery, visible, forget, upward }
}

/**
 * THE BUSY STATE IS WRITTEN ON THE HOST, not only on the island's section.
 * `island-client` calls `createRoot(host)` on the SSR
 * `<section data-component="comments">`, so the island renders INSIDE it — and
 * the host is the element a reader's assistive technology has been given as
 * the Comments region since first paint. Announcing the wait on the inner
 * section alone would announce it to nobody. The host ships
 * `aria-busy="false"`; this keeps it true.
 */
function useHostBusy(rootRef: RefObject<HTMLElement | null>, isFetching: boolean): void {
  useEffect(() => {
    rootRef.current?.parentElement?.setAttribute('aria-busy', String(isFetching))
  }, [rootRef, isFetching])
}

/**
 * Everything a comment thread KNOWS: its order (the configured `sort`, which
 * the reader does not change), the pages it has read, the writes it can make,
 * and the reads it keeps in step (read mark, live follow). The island draws
 * from this and holds no state of its own.
 */
export function useCommentThread(props: CommentThreadIslandProps) {
  const { tableName, recordId, paginationStyle, sort } = props
  const limit = pageSizeOf(props.limit)
  const rootRef = useRef<HTMLElement | null>(null)
  const { offset, goToOffset, restart, sentinelRef } = useScrollFetch(limit)
  const place = useRef<UpwardPlace>({})
  const { listQuery, visible, forget, upward } = useCommentPages({
    ...{ tableName, recordId, limit, paginationStyle, sort, offset },
    beforeOlderPage: () => noteFirstRow(rootRef, place),
  })
  useKeepPlace(rootRef, place, visible)

  // A new comment lands on the first page asked for. A downward thread forgets
  // the pages already asked for, or its next scroll would be read as a page
  // already served; an upward one keeps them, the post landing below them.
  const onPosted = (): void => {
    restart()
    if (upward) place.current = { ...place.current, reveal: true }
    else forget()
  }
  useHostBusy(rootRef, listQuery.isFetching)
  // An upward thread reads every page it holds again: a comment deleted in any leaves it.
  const reread = useThreadReread(tableName, recordId, upward)
  const mutations = useCommentMutations({ tableName, recordId, onListReset: onPosted, reread })
  useMarkThreadRead({ tableName, recordId, unreadCount: listQuery.data?.unreadCount })
  useThreadFollow({ tableName, recordId, reread })

  const total = listQuery.data?.pagination?.total
  return {
    sort,
    upward,
    /** An upward thread holds fewer comments than the list has: older ones wait above. */
    hasOlder: upward && visible.length < (total ?? 0),
    visible,
    pagination: listQuery.data?.pagination,
    isFetching: listQuery.isFetching,
    rootRef,
    mutations,
    goToOffset,
    sentinelRef,
  }
}

/** What {@link useCommentThread} answers, for the parts that draw it. */
export type CommentThreadState = ReturnType<typeof useCommentThread>
