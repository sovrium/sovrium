/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The routes that write their body to storage or a spool as it arrives, and
 * refuse it there: a bucket upload (its size limits, the quota, its stall
 * limit), a form post or a comment carrying files (each file's cap, the
 * quota, the uploads in progress, `streamed-multipart-body.ts`), a profile
 * picture and a file sent to a chat (its cap, `multipart-file.ts`).
 *
 * A body sent in chunks is otherwise read up to `API_BODY_LIMIT_BYTES` before
 * its request takes its turn (`request-body-arrival.ts`), so a file under that
 * limit would arrive whole before the route could refuse it. These routes take
 * their turn on arrival instead, held by the listener's idle guard and body
 * deadline while the body arrives. The composition root declares this on the
 * app it builds; the admission line reads it back.
 */

import { isBucketUploadRoute } from '@/presentation/api/middleware/upload-deadline'
import { multipartBoundaryOf } from '@/presentation/api/runtime/multipart-stream'

/** The routes that read a post with its files as it arrives, by method: a form's answers, a comment, a profile picture, a file for a chat. */
const FORM_FILE_ROUTES: readonly (readonly [string, RegExp])[] = [
  ['POST', /^\/api\/tables\/[^/]+\/records\/[^/]+\/comments$/],
  ['POST', /^\/api\/forms\/[^/]+\/submissions$/],
  ['POST', /^\/api\/account\/avatar$/],
  ['POST', /^\/api\/ai\/chat\/attachments$/],
  ['PUT', /^\/api\/forms\/[^/]+\/submissions\/edit\/[^/]+$/],
  ['POST', /^\/api\/forms\/[^/]+\/submissions\/edit\/[^/]+$/],
  ['POST', /^\/api\/forms\/[^/]+\/drafts$/],
  ['PUT', /^\/api\/forms\/[^/]+\/autosave$/],
  ['POST', /^\/api\/forms\/[^/]+\/steps\/[^/]+\/advance$/],
]

/**
 * Whether a request of `method` to `path`, its body of `contentType`, reaches
 * a route that streams its body as it arrives: a bucket upload whatever its
 * body, a form, comment, profile picture or chat file route only when it posts
 * multipart (a JSON post carries no file).
 */
export const routeStreamsItsBody = (
  method: string,
  path: string,
  contentType: string | undefined
): boolean => {
  if (isBucketUploadRoute(method, path)) return true
  if (multipartBoundaryOf(contentType) === undefined) return false
  return FORM_FILE_ROUTES.some(
    ([routeMethod, pattern]) => method === routeMethod && pattern.test(path)
  )
}
