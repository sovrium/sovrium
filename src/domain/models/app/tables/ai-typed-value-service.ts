/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseSentJsonOr } from '@/domain/kernel/format/sent-json-text'
import {
  isExplicitUserValue,
  type AiComputeKind,
} from '@/domain/models/app/tables/ai-compute-baseline'

/** The AI kinds whose value is stored as JSON (an array or an object). */
const JSON_KINDS: ReadonlySet<AiComputeKind> = new Set(['ai-tag', 'ai-extract', 'ai-sentiment'])

/** A JSON value with its object keys in one order, so two spellings of it compare equal. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .toSorted()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])])
    )
  }
  return value
}

/**
 * A JSON kind's value as read: a driver may hand back the text of the JSON it
 * stores. A text past the bound a write is held to stays that text.
 */
const parsedJson = (value: unknown): unknown =>
  typeof value === 'string' ? parseSentJsonOr(value, value) : value

/**
 * A value in the form the field stores it, as text two spellings of one value
 * share: what a reviewed field's proposal is held as, and what a write is
 * compared to it by.
 */
export const storedFormOf = (kind: AiComputeKind, value: unknown): string => {
  if (value === null || value === undefined) return ''
  if (JSON_KINDS.has(kind)) return JSON.stringify(canonical(parsedJson(value)))
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/**
 * Whether a write typed a value into an AI field: the one predicate every write
 * path answers "was this value written by the caller" with.
 *
 * The caller named an explicit value (`isExplicitUserValue`) and, on an update,
 * that value differs from the one the field holds, compared in the form the
 * field stores it. Sending the stored value back unchanged, as an edit form that
 * posts every field does, is not writing it: the field is then the engine's to
 * draft and refine. On a create there is no stored value, so any explicit value
 * is typed.
 */
export const isTypedAiValue = (params: {
  readonly op: 'insert' | 'update'
  readonly kind: AiComputeKind
  readonly incoming: unknown
  readonly stored?: unknown
}): boolean => {
  const { op, kind, incoming, stored } = params
  if (!isExplicitUserValue(kind, incoming)) return false
  return op === 'insert' || storedFormOf(kind, incoming) !== storedFormOf(kind, stored)
}

/**
 * Whether a write into a reviewed AI field writes the value of the proposal
 * waiting for it: the same stored-form comparison as a typed value, so a
 * proposal is accepted by sending back exactly what it holds, in any spelling
 * of it (object keys in another order, a JSON kind as its text). An empty
 * value never accepts anything.
 */
export const isAcceptedProposal = (params: {
  readonly kind: AiComputeKind
  readonly incoming: unknown
  readonly proposal: string
}): boolean => {
  const { kind, incoming, proposal } = params
  if (!isExplicitUserValue(kind, incoming)) return false
  return storedFormOf(kind, incoming) === storedFormOf(kind, proposal)
}
