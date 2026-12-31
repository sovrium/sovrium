/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** How a glob reads its characters other than `*`. */
export interface GlobOptions {
  /** `?` stands for exactly one character when true; otherwise it is itself. */
  readonly questionMarkIsAnyCharacter?: boolean
}

/** Whether `segment` (no `*`) holds at `at` in `chars`. */
const segmentAt = (
  segment: readonly string[],
  chars: readonly string[],
  at: number,
  anyOne: boolean
): boolean =>
  at >= 0 &&
  at + segment.length <= chars.length &&
  segment.every((token, offset) => (anyOne && token === '?') || token === chars[at + offset])

/** The first position in [from, last] where `holdsAt` is true, or -1. */
const firstAt = (from: number, last: number, holdsAt: (at: number) => boolean): number => {
  if (from > last) return -1
  const found = Array.from({ length: last - from + 1 }, (_, index) => from + index).find(holdsAt)
  return found ?? -1
}

/**
 * Whether `text` matches the glob `pattern`: `*` is any run of characters
 * (`/` included, none allowed), `**` the same as `*`, and every other
 * character itself (`?` exactly one character under
 * `questionMarkIsAnyCharacter`).
 *
 * The pattern is cut at its stars: the first piece must hold at the start of
 * the text, the last at its end, and each piece between is taken at its
 * EARLIEST place after the one before (taking it earlier never loses a
 * match, so nothing is ever tried again). Each piece is looked for once,
 * moving forward through the text, so the work is at most the text's length
 * times the pattern's length: no regular expression and no backtracking.
 */
export const matchesGlob = (pattern: string, text: string, options: GlobOptions = {}): boolean => {
  const anyOne = options.questionMarkIsAnyCharacter === true
  const chars = [...text]
  const pieces = pattern.split('*').map((piece) => [...piece])
  const head = pieces[0] ?? []
  if (pieces.length === 1) return head.length === chars.length && segmentAt(head, chars, 0, anyOne)
  const tail = pieces[pieces.length - 1] ?? []
  const tailAt = chars.length - tail.length
  if (
    tailAt < head.length ||
    !segmentAt(head, chars, 0, anyOne) ||
    !segmentAt(tail, chars, tailAt, anyOne)
  ) {
    return false
  }
  // Each middle piece, at its earliest place after the previous one, inside [head, tail).
  const end = pieces.slice(1, -1).reduce<number>((from, piece) => {
    if (from < 0) return -1
    const at = firstAt(from, tailAt - piece.length, (place) =>
      segmentAt(piece, chars, place, anyOne)
    )
    return at < 0 ? -1 : at + piece.length
  }, head.length)
  return end >= 0 && end <= tailAt
}

/**
 * Glob matcher for URL paths, on the linear `matchesGlob`.
 *
 * Supports:
 * - Exact matches: /admin
 * - Wildcard suffix: /admin/* matches /admin/dashboard, /admin/users/123
 * - Wildcard prefix: star/api matches /v1/api, /public/api
 * - Wildcard anywhere: /admin/star/users matches /admin/123/users
 *
 * Every other character, `?` included, stands for itself, and a double
 * asterisk is the same as a single one. Character classes and braces are not
 * read. The work is at most the path's length times the pattern's length.
 *
 * @param pattern - Glob pattern string (e.g., /admin/*)
 * @param path - Path to test (e.g., /admin/dashboard)
 * @returns true if path matches pattern, false otherwise
 */
export function matchGlobPattern(pattern: string, path: string): boolean {
  return matchesGlob(pattern, path)
}

/**
 * Check if a path matches any of the provided glob patterns.
 *
 * @param patterns - Array of glob patterns
 * @param path - Path to test
 * @returns true if path matches any pattern, false otherwise
 */
export function matchesAnyGlobPattern(
  patterns: readonly string[] | undefined,
  path: string
): boolean {
  if (!patterns || patterns.length === 0) return false

  return patterns.some((pattern) => matchGlobPattern(pattern, path))
}
