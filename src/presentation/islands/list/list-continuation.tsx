/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeListLoadMoreClasses } from '@/presentation/design/list-default-classes'
import { InfiniteLoadMore } from '../parts/infinite-load-more'
import { LoadMoreButton } from '../parts/load-more-button'
import { ReadPaused } from '../runtime/read-paused'
import type { ReactElement } from 'react'

/** The list's load-more footer. Pure: resolved once, not per page loaded. */
const LIST_LOAD_MORE_CLASSES = computeListLoadMoreClasses()

/**
 * How a list reaches its next page: `button` draws a Load more control,
 * `infinite` the end-of-list sentinel with that control kept for the keyboard
 * and a polite count of the items loaded. Nothing once every item is drawn.
 * Its words are the page language's (`list.loadMore`, `list.loaded`), English
 * where the host sent none. A next page answered busy is marked "Updating
 * paused" above it.
 */
export function ListContinuation({
  mode,
  hasMore,
  isLoading,
  loaded,
  total,
  onLoadMore,
  words,
  paused,
}: {
  readonly mode: string | undefined
  readonly hasMore: boolean
  readonly isLoading: boolean
  readonly loaded: number
  readonly total: number
  readonly onLoadMore: () => void
  /** The list's words in the page language, where they differ from English. */
  readonly words?: Readonly<Record<string, string>> | undefined
  /**
   * The next page was answered busy: "Updating paused" above the control, and
   * once it was refused twice (`refused`) a Retry that asks for the next page.
   */
  readonly paused?: 'waiting' | 'refused' | undefined
}): ReactElement | undefined {
  const control = continuationOf({ mode, hasMore, isLoading, loaded, total, onLoadMore, words })
  if (paused === undefined) return control
  return (
    <>
      <ReadPaused
        paused={words?.['datatable.updatingPaused']}
        retry={words?.['datatable.retry']}
        onRetry={paused === 'refused' ? onLoadMore : undefined}
      />
      {control}
    </>
  )
}

/** The control itself: the sentinel and its button, the button, or nothing. */
function continuationOf({
  mode,
  hasMore,
  isLoading,
  loaded,
  total,
  onLoadMore,
  words,
}: {
  readonly mode: string | undefined
  readonly hasMore: boolean
  readonly isLoading: boolean
  readonly loaded: number
  readonly total: number
  readonly onLoadMore: () => void
  readonly words?: Readonly<Record<string, string>> | undefined
}): ReactElement | undefined {
  const label = words?.['list.loadMore'] ?? 'Load More'
  if (mode === 'infinite') {
    const status = (words?.['list.loaded'] ?? '{loaded} of {total} loaded')
      .replace('{loaded}', String(loaded))
      .replace('{total}', String(Math.max(total, loaded)))
    return (
      <InfiniteLoadMore
        hasMore={hasMore}
        isLoading={isLoading}
        onLoadMore={onLoadMore}
        status={status}
        label={label}
        footerClassName={LIST_LOAD_MORE_CLASSES}
      />
    )
  }
  if (mode !== 'button' || !hasMore) return undefined
  return (
    <LoadMoreButton
      onClick={onLoadMore}
      isLoading={isLoading}
      footerClassName={LIST_LOAD_MORE_CLASSES}
      label={label}
    />
  )
}
