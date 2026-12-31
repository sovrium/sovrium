/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isFeedRead } from './calendar-feed-read'
import type { Context } from 'hono'

/** `GET /api/tables/{table}/records/{record}/comments/{comment}/attachments/{id}`, one segment each. */
const COMMENT_FILE_PATH =
  /^\/api\/tables\/[^/]+\/records\/[^/]+\/comments\/[^/]+\/attachments\/[^/]+$/

/**
 * Whether the request reads a file attached to a comment. The route judges it
 * on the record's comment read rule, so this only lets a visitor past the
 * session gate: one who may not read the thread then gets the route's 404,
 * never a 401 saying the file is there to be signed in for (S1).
 */
export const isCommentFileRead = (c: Context): boolean =>
  c.req.method === 'GET' && COMMENT_FILE_PATH.test(c.req.path)

/**
 * A read a visitor reaches past the session gate because its own route checks
 * it: a feed, by the credential in its address; a comment's file, by the
 * record's comment read rule.
 */
export const isSelfGatedRead = (c: Context): boolean => isFeedRead(c) || isCommentFileRead(c)
