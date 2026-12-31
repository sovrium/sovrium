/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a statement only reads, judged from its text, conservatively: a
 * read replica may answer it. A statement that is not plainly a `SELECT` (or a
 * `WITH … SELECT` with no data-modifying part), that locks rows, or that calls
 * a function with an effect (a sequence, an advisory lock, a notification, a
 * setting) is not: it runs on the primary, where it always may.
 */

const LEADING_COMMENTS = /^(?:\s+|--[^\n]*\n|\/\*[\s\S]*?\*\/)*/

const READ_HEAD = /^(select|with)\b/i

/** Words that make a statement write, lock or have an effect, wherever they appear (`SELECT … INTO` creates a table). */
const EFFECTS =
  /\b(insert|into|update|delete|merge|truncate|create|alter|drop|grant|revoke|copy|lock|nextval|setval|currval|lastval|pg_advisory_\w+|pg_try_advisory_\w+|pg_notify|set_config|txid_current|pg_current_xact_id)\b/i

/** Row locks: `FOR UPDATE`, `FOR NO KEY UPDATE`, `FOR SHARE`, `FOR KEY SHARE`. */
const ROW_LOCK = /\bfor\s+(no\s+key\s+update|update|key\s+share|share)\b/i

export const isReadOnlyStatement = (statement: string): boolean => {
  const text = statement.replace(LEADING_COMMENTS, '')
  return READ_HEAD.test(text) && !EFFECTS.test(text) && !ROW_LOCK.test(text)
}
