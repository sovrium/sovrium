/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a refinement reads a provider's reply and compares a field's value: the
 * reply parsed into the value shape of the field's kind, and a value reduced
 * to one canonical text so the same value compares equal on both engines.
 */

import type { AiComputeKind } from './ai-compute-baseline'

/** Object-shaped kinds whose refined value is parsed from a JSON reply. */
const JSON_KINDS: ReadonlySet<AiComputeKind> = new Set(['ai-extract', 'ai-sentiment'])
/** Array-shaped kinds whose refined value is a list of strings. */
const ARRAY_KINDS: ReadonlySet<AiComputeKind> = new Set(['ai-tag'])

/**
 * Normalize a value for the override re-check comparison. The enqueue-time
 * baseline and the read-back stored value can carry the SAME logical value in
 * different shapes across dialects: an object-kind baseline is a `::text` JSON
 * string in the PG NOTIFY payload but a parsed object when read back (and a JSON
 * string on SQLite). Canonicalize JSON on both sides so the re-check only fires
 * on a genuine user edit — not on a serialization-form difference.
 */
export const normalizeForCompare = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        // @effect-diagnostics effect/preferSchemaOverJson:off
        return JSON.stringify(JSON.parse(trimmed))
      } catch {
        return value
      }
    }
    return value
  }
  // @effect-diagnostics effect/preferSchemaOverJson:off
  return JSON.stringify(value)
}

/**
 * Parse a provider reply into the stored value shape for `kind`. Returns
 * `undefined` when the reply is NOT shape-valid for a structured kind
 * (sentiment/extract) — i.e. it does not parse to a non-array object. The
 * worker treats `undefined` as a refinement failure: the deterministic baseline
 * is the guaranteed floor and must never be clobbered by a malformed reply (a
 * provider that returns prose instead of the requested JSON keeps the baseline).
 */
export const parseRefinedValue = (kind: AiComputeKind, content: string): unknown => {
  const trimmed = content.trim()
  if (JSON_KINDS.has(kind)) {
    try {
      // @effect-diagnostics effect/preferSchemaOverJson:off
      const parsed = JSON.parse(trimmed)
      const isObject = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      return isObject ? parsed : undefined
    } catch {
      return undefined
    }
  }
  if (ARRAY_KINDS.has(kind)) {
    try {
      // @effect-diagnostics effect/preferSchemaOverJson:off
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) return parsed
    } catch {
      // fall through to comma-split
    }
    return trimmed
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
  }
  return trimmed
}
