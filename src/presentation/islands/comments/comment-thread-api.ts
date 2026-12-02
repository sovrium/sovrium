/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Comment-thread API helpers — thin `fetch` wrappers calling the existing
 * `/api/tables/:tableName/records/:recordId/comments` endpoints. Kept in a
 * dedicated module so the main island file stays under the per-island
 * `max-lines: 250` cap.
 */

import type { CommentCreateResponse } from './comment-thread-types'

/**
 * The comment list's page ceiling, `MAX_PAGE_SIZE` of the records list. Kept
 * as a literal: importing the kernel constant adds a shared chunk to every
 * island's import graph, re-hashing all of them for one number.
 */
const COMMENT_PAGE_CEILING = 100

/**
 * The page size the thread asks for: the component's `limit`, capped at the
 * comment list's ceiling. The endpoint refuses a larger `limit` with 400, and
 * the component's key has no upper bound, so the request is capped rather
 * than refused. The thread steps its offset by this same figure, so a capped
 * page never skips a comment.
 */
export const pageSizeOf = (limit: number): number => Math.min(limit, COMMENT_PAGE_CEILING)

export function buildListUrl(props: {
  readonly tableName: string
  readonly recordId: string
  readonly limit: number
  readonly offset: number
  readonly sort: 'newest' | 'oldest'
}): string {
  const sortParam = props.sort === 'newest' ? 'createdAt:desc' : 'createdAt:asc'
  const params = new URLSearchParams({
    limit: String(props.limit),
    offset: String(props.offset),
    sort: sortParam,
  })
  return `/api/tables/${props.tableName}/records/${encodeURIComponent(props.recordId)}/comments?${params.toString()}`
}

export async function postComment(input: {
  readonly tableName: string
  readonly recordId: string
  readonly content: string
  readonly parentCommentId?: string
}): Promise<CommentCreateResponse> {
  const body =
    input.parentCommentId !== undefined
      ? { content: input.content, parentCommentId: input.parentCommentId }
      : { content: input.content }
  const response = await fetch(
    `/api/tables/${input.tableName}/records/${encodeURIComponent(input.recordId)}/comments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    }
  )
  if (!response.ok) {
    throw new Error(`Failed to post comment (${response.status})`)
  }
  return (await response.json()) as CommentCreateResponse
}

export async function patchComment(input: {
  readonly tableName: string
  readonly recordId: string
  readonly commentId: string
  readonly content: string
}): Promise<void> {
  const response = await fetch(
    `/api/tables/${input.tableName}/records/${encodeURIComponent(input.recordId)}/comments/${encodeURIComponent(input.commentId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ content: input.content }),
    }
  )
  if (!response.ok) {
    throw new Error(`Failed to update comment (${response.status})`)
  }
}

export async function deleteCommentApi(input: {
  readonly tableName: string
  readonly recordId: string
  readonly commentId: string
}): Promise<void> {
  const response = await fetch(
    `/api/tables/${input.tableName}/records/${encodeURIComponent(input.recordId)}/comments/${encodeURIComponent(input.commentId)}`,
    { method: 'DELETE', credentials: 'include' }
  )
  if (!response.ok) {
    throw new Error(`Failed to delete comment (${response.status})`)
  }
}
