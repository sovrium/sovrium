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

import type { CommentCreateResponse, GuestIdentity } from './comment-thread-types'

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
  return `${threadAddress(props.tableName, props.recordId)}?${params.toString()}`
}

/** A record's comment thread, or one comment of it. */
const threadAddress = (tableName: string, recordId: string, commentId?: string): string =>
  `/api/tables/${tableName}/records/${encodeURIComponent(recordId)}/comments${commentId === undefined ? '' : `/${encodeURIComponent(commentId)}`}`

/**
 * Send one write of the thread through the page's write entry point, loaded as
 * the write starts: the write is named, and once answered every figure of the
 * thread (its counts) reads again. A refusal rejects, which marks the write
 * failed; the thread words it itself. Answers the body.
 */
async function sendWrite(
  thread: { readonly tableName: string; readonly recordId: string },
  address: string,
  method: string,
  body?: unknown
): Promise<unknown> {
  const { beginWrite, answerOf } = await import('../runtime/apply-write')
  const write = beginWrite({
    table: thread.tableName,
    kind: 'comment',
    ids: [thread.recordId],
    quiet: true,
  })
  const answer = await answerOf(
    await fetch(address, {
      method,
      credentials: 'include',
      headers:
        body === undefined || body instanceof FormData
          ? write.headers
          : { ...write.headers, 'Content-Type': 'application/json' },
      // `undefined` for a delete, which sends no body; a post with files is a form.
      body: body instanceof FormData ? body : JSON.stringify(body),
    }).catch(() => undefined)
  )
  const ok = await write.settle(answer)
  // The thread words a refusal itself: the error carries nothing it reads.
  if (!ok) throw new Error()
  return answer.body
}

export async function postComment(input: {
  readonly tableName: string
  readonly recordId: string
  readonly content: string
  readonly parentCommentId?: string
  /** A signed-out guest's name and email, on a table that takes guest comments. */
  readonly guest?: GuestIdentity
}): Promise<CommentCreateResponse> {
  const body = {
    content: input.content,
    ...(input.parentCommentId !== undefined ? { parentCommentId: input.parentCommentId } : {}),
    ...input.guest,
  }
  // The files chosen in the server's « Attach files » beside the thread's own box.
  const picker =
    input.parentCommentId === undefined
      ? document.querySelector<HTMLInputElement>(
          `[data-comment-attach="${CSS.escape(`${input.tableName}/${input.recordId}`)}"] input`
        )
      : null
  const files = [...(picker?.files ?? [])]
  const form = new FormData()
  form.set('content', input.content)
  files.forEach((file) => form.append('files', file))
  const address = threadAddress(input.tableName, input.recordId)
  const created = await sendWrite(input, address, 'POST', files.length > 0 ? form : body)
  if (picker !== null && files.length > 0) {
    picker.value = ''
    picker.dispatchEvent(new Event('change'))
  }
  return created as CommentCreateResponse
}

export async function patchComment(input: {
  readonly tableName: string
  readonly recordId: string
  readonly commentId: string
  readonly content: string
}): Promise<void> {
  const address = threadAddress(input.tableName, input.recordId, input.commentId)
  await sendWrite(input, address, 'PATCH', { content: input.content })
}

export async function deleteCommentApi(input: {
  readonly tableName: string
  readonly recordId: string
  readonly commentId: string
}): Promise<void> {
  const address = threadAddress(input.tableName, input.recordId, input.commentId)
  await sendWrite(input, address, 'DELETE')
}
