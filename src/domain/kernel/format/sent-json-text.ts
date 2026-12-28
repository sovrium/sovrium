/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { leavesOutTooManyNumbers } from './json-left-out-numbers'
import { parseJsonOr } from './json-text'

/**
 * JSON written as text inside a value somebody sent: a list field's `["a"]`, a
 * booking answer, a language map, a list an action is handed. The door ahead of
 * the routes counts the body as it is sent and sees one string there, so the
 * text is counted here, before it is parsed
 * (`json-left-out-numbers.ts`); past the bound it reads as text that is no JSON.
 *
 * Server only: a page never parses what somebody else sent, so an island reads
 * JSON through `json-text.ts`, which carries no counter.
 */
export const parseSentJsonOr = (text: string, fallback: unknown): unknown =>
  leavesOutTooManyNumbers(text) ? fallback : parseJsonOr(text, fallback)

/** The value a sent text parses to, `undefined` when it is no JSON or past the bound. */
export const parseSentJson = (text: string): unknown => parseSentJsonOr(text, undefined)
