/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * RAG E2E test helpers.
 *
 * AI RAG embedding is correctly asynchronous: a PostgreSQL
 * `AFTER INSERT/UPDATE/DELETE` trigger emits `pg_notify('sovrium_ai_knowledge')`
 * and an in-process listener (`ai-knowledge-listener.ts`) performs the
 * embedding round-trip out of band. A spec that runs
 * `executeQuery("INSERT …")` and then immediately reads `system.ai_embeddings`
 * races that listener — the embedding row may not exist yet.
 *
 * These helpers poll `system.ai_embeddings` until the expected rows appear,
 * so RAG specs assert deterministically without making embedding synchronous.
 * They mirror `AiTestHelper.waitForChatRequest` (which solves the same race
 * for the AI-compute NOTIFY pipeline).
 */

import type { ExecuteQueryFn } from './types'

/** Options for the embedding poll helpers. */
export interface EmbeddingPollOptions {
  /** Maximum time to wait, in milliseconds. Defaults to 8000. */
  readonly timeoutMs?: number
  /** Polling interval, in milliseconds. Defaults to 100. */
  readonly intervalMs?: number
}

const DEFAULT_TIMEOUT_MS = 8000
const DEFAULT_INTERVAL_MS = 100

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Poll `system.ai_embeddings` until at least `minCount` rows match the given
 * SQL `WHERE` predicate, or the timeout elapses.
 *
 * The predicate is the body of a `WHERE` clause — for example
 * `"agent_name = 'support' AND source_type = 'table'"`. Parameters are not
 * supported (RAG specs only ever filter on literal agent/source values).
 *
 * @returns the matching row count once the threshold is reached.
 * @throws if the threshold is not met within the timeout.
 */
export async function waitForEmbeddings(
  executeQuery: ExecuteQueryFn,
  wherePredicate: string,
  minCount = 1,
  options: EmbeddingPollOptions = {}
): Promise<number> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS
  const deadline = Date.now() + timeoutMs

  const countMatching = async (): Promise<number> => {
    const result = await executeQuery(
      `SELECT COUNT(*) as count FROM system.ai_embeddings WHERE ${wherePredicate}`
    )
    return Number(result.rows[0]?.count ?? 0)
  }

  // First attempt — avoid an unnecessary wait when the row already exists.
  const initial = await countMatching()
  if (initial >= minCount) return initial

  while (Date.now() < deadline) {
    await sleep(intervalMs)
    const count = await countMatching()
    if (count >= minCount) return count
  }

  const final = await countMatching()
  if (final >= minCount) return final
  throw new Error(
    `waitForEmbeddings: expected at least ${minCount} row(s) matching ` +
      `"${wherePredicate}" within ${timeoutMs}ms, got ${final}`
  )
}

/**
 * Poll `system.ai_embeddings` until the row count matching the given SQL
 * `WHERE` predicate drops to (or below) `maxCount`, or the timeout elapses.
 *
 * Used by deletion specs (`DELETE FROM table` → async embedding removal):
 * the trigger NOTIFY → listener pipeline removes embeddings out of band, so a
 * read immediately after the `DELETE` may still see the stale rows.
 *
 * @returns the matching row count once the threshold is reached.
 * @throws if the count is still above `maxCount` after the timeout.
 */
export async function waitForEmbeddingsRemoved(
  executeQuery: ExecuteQueryFn,
  wherePredicate: string,
  maxCount = 0,
  options: EmbeddingPollOptions = {}
): Promise<number> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS
  const deadline = Date.now() + timeoutMs

  const countMatching = async (): Promise<number> => {
    const result = await executeQuery(
      `SELECT COUNT(*) as count FROM system.ai_embeddings WHERE ${wherePredicate}`
    )
    return Number(result.rows[0]?.count ?? 0)
  }

  const initial = await countMatching()
  if (initial <= maxCount) return initial

  while (Date.now() < deadline) {
    await sleep(intervalMs)
    const count = await countMatching()
    if (count <= maxCount) return count
  }

  const final = await countMatching()
  if (final <= maxCount) return final
  throw new Error(
    `waitForEmbeddingsRemoved: expected at most ${maxCount} row(s) matching ` +
      `"${wherePredicate}" within ${timeoutMs}ms, still ${final}`
  )
}

/**
 * Poll `system.ai_embeddings` until at least one row matching `wherePredicate`
 * has `content` containing `substring`, then return that row's content.
 *
 * Used by re-embedding specs (`UPDATE table SET …` → async re-embed): after an
 * update the embedding content is replaced out of band, so a read immediately
 * after the `UPDATE` may still observe the pre-update content.
 *
 * @throws if no matching row contains the substring within the timeout.
 */
export async function waitForEmbeddingContent(
  executeQuery: ExecuteQueryFn,
  wherePredicate: string,
  substring: string,
  options: EmbeddingPollOptions = {}
): Promise<string> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS
  const deadline = Date.now() + timeoutMs

  const findMatch = async (): Promise<string | undefined> => {
    const result = await executeQuery(
      `SELECT content FROM system.ai_embeddings WHERE ${wherePredicate}`
    )
    const match = result.rows.find(
      (row: { content?: unknown }) =>
        typeof row.content === 'string' && row.content.includes(substring)
    )
    return match?.content as string | undefined
  }

  const initial = await findMatch()
  if (initial !== undefined) return initial

  while (Date.now() < deadline) {
    await sleep(intervalMs)
    const match = await findMatch()
    if (match !== undefined) return match
  }

  const final = await findMatch()
  if (final !== undefined) return final
  throw new Error(
    `waitForEmbeddingContent: no row matching "${wherePredicate}" contained ` +
      `"${substring}" within ${timeoutMs}ms`
  )
}
