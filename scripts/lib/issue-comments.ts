/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Idempotent issue comments for the issue-management scripts
 * (`scripts/dev/relabel-issues.ts`, `scripts/dev/file-issue.ts`).
 *
 * A comment the scripts post carries a hidden marker, an HTML comment holding
 * the sha256 of its normalised text. Before posting, the scripts read the
 * issue's comments and skip when one already carries that marker — or, for a
 * comment posted before markers existed, when one has the same normalised
 * text. Re-running an interrupted `--apply` therefore never posts twice.
 */

import { createHash } from 'node:crypto'
import * as Effect from 'effect/Effect'
import { ghList, type GhError, type GhRunner } from './github-cli'

const MARKER = /<!-- sovrium-comment:[0-9a-f]{64} -->/g

/** Line endings to LF, trailing spaces per line dropped, outer blank space trimmed. Pure. */
export const normaliseText = (text: string): string =>
  text
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()

/** {@link normaliseText} with every marker removed: what a reader sees. Pure. */
export const normaliseCommentBody = (text: string): string =>
  normaliseText(text.replace(MARKER, ''))

/** The hidden marker for one comment text. Pure. */
export const commentMarker = (body: string): string =>
  `<!-- sovrium-comment:${createHash('sha256').update(normaliseCommentBody(body)).digest('hex')} -->`

/** The text to post: the normalised body, then its marker. Pure. */
export const withCommentMarker = (body: string): string =>
  `${normaliseCommentBody(body)}\n\n${commentMarker(body)}`

/** True when one of `existing` is this comment: same marker, or the same text. Pure. */
export const isAlreadyPosted = (existing: readonly string[], body: string): boolean => {
  const marker = commentMarker(body)
  const text = normaliseCommentBody(body)
  return existing.some((other) => other.includes(marker) || normaliseCommentBody(other) === text)
}

/** Every comment body on a GitHub issue (all pages). */
export const githubCommentBodies = (
  gh: GhRunner,
  repo: string,
  issue: number
): Effect.Effect<readonly string[], GhError> =>
  Effect.map(
    ghList<{ readonly body?: string | null }>(gh, `repos/${repo}/issues/${issue}/comments`),
    (comments) => comments.map((c) => c.body ?? '')
  )
