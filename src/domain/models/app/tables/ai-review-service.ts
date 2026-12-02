/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules of an AI field declared `review: true`: the engine never writes it,
 * and what the model computes waits beside the record as a proposal until a
 * person accepts it (by writing its value) or dismisses it.
 *
 * Who may see a proposal's text, and who may ask for, accept or dismiss one,
 * are the same question at its core: the text was computed from the field's
 * sources, so it reaches only a reader who may read the field AND every one of
 * its sources. Writing the field is the caller's door's own check.
 */

import { storedFormOf } from '@/domain/models/app/tables/ai-typed-value-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { App } from '@/domain/models/app'
import type { PermissionCaller } from '@/domain/models/app/auth/permission-evaluation'
import type { AiComputeKind } from '@/domain/models/app/tables/ai-compute-baseline'

/** How long a proposal waits before it is no longer shown nor accepted: 30 days. */
export const PROPOSAL_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

/** A field as the config declares it, enough to tell a reviewed AI field. */
interface DeclaredField {
  readonly name: string
  readonly type: string
  readonly review?: boolean | undefined
  readonly sourceFields?: readonly string[] | undefined
}

/** A reviewed AI field: its name, its kind and the sources its proposal is computed from. */
export interface ReviewedField {
  readonly name: string
  readonly kind: AiComputeKind
  readonly sourceFields: readonly string[]
}

/** Whether a declared field is an AI field the engine never writes (`review: true`). */
export const isReviewedAiField = (field: DeclaredField): boolean =>
  isAiComputeFieldType(field.type) && field.review === true

/** The reviewed AI field `fieldName` of a table, or `undefined` for any other field. */
export const reviewedFieldOf = (
  app: App,
  tableName: string,
  fieldName: string
): ReviewedField | undefined => {
  const field = (findTableByName(app.tables, tableName)?.fields ?? []).find(
    (candidate) => candidate.name === fieldName
  ) as DeclaredField | undefined
  if (field === undefined || !isReviewedAiField(field)) return undefined
  return {
    name: field.name,
    kind: field.type as AiComputeKind,
    sourceFields: field.sourceFields ?? [],
  }
}

/** Every reviewed AI field of a table. */
export const reviewedFieldsOf = (app: App, tableName: string): readonly ReviewedField[] =>
  (findTableByName(app.tables, tableName)?.fields ?? []).flatMap((field) => {
    const reviewed = reviewedFieldOf(app, tableName, field.name)
    return reviewed === undefined ? [] : [reviewed]
  })

/**
 * Whether `caller` may read a reviewed field's proposal: she may read the
 * field and every one of its sources. A field that is not reviewed has no
 * proposal anyone may read.
 */
export const mayReadProposal = (
  app: App,
  tableName: string,
  caller: PermissionCaller,
  fieldName: string
): boolean => {
  const reviewed = reviewedFieldOf(app, tableName, fieldName)
  if (reviewed === undefined) return false
  return [reviewed.name, ...reviewed.sourceFields].every((name) =>
    isFieldReadableByCaller(app, tableName, caller, name)
  )
}

/** Whether a proposal made at `proposedAtMs` still waits at `nowMs` (younger than 30 days). */
export const isProposalLive = (proposedAtMs: number, nowMs: number): boolean =>
  Number.isFinite(proposedAtMs) && nowMs - proposedAtMs < PROPOSAL_LIFETIME_MS

/**
 * A reviewed field as the config declares it: its type, and whichever of its
 * categories, tags, `maxTags` and extraction schema its type has.
 */
export interface ReviewedValueRules {
  readonly type: string
  readonly categories?: unknown
  readonly tags?: unknown
  readonly maxTags?: unknown
  readonly schema?: unknown
}

const stringsOf = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** A JSON value a write may carry as its text. */
const parsedIfText = (value: unknown): unknown => {
  if (typeof value !== 'string') return value
  try {
    // @effect-diagnostics effect/preferSchemaOverJson:off
    return JSON.parse(value) as unknown
  } catch {
    return value
  }
}

/** Why a category is refused, or `undefined`: one the field lists. */
const categoryRefusal = (rules: ReviewedValueRules, value: unknown): string | undefined => {
  const categories = stringsOf(rules.categories)
  return typeof value === 'string' && categories.includes(value)
    ? undefined
    : `must be one of ${categories.join(', ')}`
}

/** Why a list of tags is refused, or `undefined`. */
const tagRefusal = (rules: ReviewedValueRules, value: unknown): string | undefined => {
  const tags = parsedIfText(value)
  if (!Array.isArray(tags)) return 'must be a list of tags'
  const allowed = new Set(stringsOf(rules.tags))
  if (tags.some((tag) => typeof tag !== 'string' || !allowed.has(tag))) {
    return `may hold only the tags ${[...allowed].join(', ')}`
  }
  const { maxTags } = rules
  return typeof maxTags === 'number' && tags.length > maxTags
    ? `may hold at most ${String(maxTags)} tags`
    : undefined
}

/** Why an extraction is refused, or `undefined`: an object of the schema's keys only. */
const extractRefusal = (rules: ReviewedValueRules, value: unknown): string | undefined => {
  const parsed = parsedIfText(value)
  if (!isPlainObject(parsed)) return 'must be an object'
  const { schema } = rules
  const keys = new Set(isPlainObject(schema) ? Object.keys(schema) : [])
  const unknown = Object.keys(parsed).filter((key) => !keys.has(key))
  return unknown.length === 0 ? undefined : `has no key ${unknown.join(', ')} in its schema`
}

/** Each kind's own check; a kind not listed holds text. */
const KIND_REFUSALS: Readonly<
  Record<string, (rules: ReviewedValueRules, value: unknown) => string | undefined>
> = {
  'ai-categorize': categoryRefusal,
  'ai-tag': tagRefusal,
  'ai-extract': extractRefusal,
  'ai-sentiment': (_rules, value) =>
    isPlainObject(parsedIfText(value)) ? undefined : 'must be an object',
}

/**
 * Why a value is refused by a reviewed field's own type, as the config
 * declares it NOW, or `undefined` for a value it accepts. An empty value is
 * not refused (it empties the field). The same rule judges a model's answer
 * (no proposal is held from an answer the type refuses) and a value a person
 * writes (accepting a proposal is writing its value, and a category dropped
 * from the list since it was proposed is refused like any other).
 */
export const reviewedValueRefusal = (
  rules: ReviewedValueRules,
  value: unknown
): string | undefined => {
  if (value === null || value === undefined || value === '') return undefined
  const refusal = KIND_REFUSALS[rules.type]
  if (refusal !== undefined) return refusal(rules, value)
  return typeof value === 'string' ? undefined : 'must be text'
}

/** Whether a named record id and a live row's own id are one key (`07` and `7`, a UUID's case). */
const sameRecordKey = (named: string, live: string): boolean => {
  if (/^\d+$/.test(named) && /^\d+$/.test(live)) return BigInt(named) === BigInt(live)
  return named === live || named.toLowerCase() === live.toLowerCase()
}

/**
 * The rows a proposal request names, as their own ids, each once: `undefined`
 * when any named id matches none of the live rows the table returned for them
 * (missing, in the trash), which answers the whole request as not found.
 */
export const resolveNamedRecordIds = (
  named: readonly string[],
  liveIds: readonly string[]
): readonly string[] | undefined => {
  const matched = named.map((id) => liveIds.find((live) => sameRecordKey(id, live)))
  if (matched.some((id) => id === undefined)) return undefined
  return [...new Set(matched as readonly string[])]
}

/** The most bytes (UTF-8) a proposal holds, in the form the field stores values. */
export const MAX_PROPOSAL_BYTES = 32_768

/**
 * Why a proposal is too long to hold, or `undefined`: over
 * {@link MAX_PROPOSAL_BYTES} in every case, and over the field's declared
 * `maxLength` (in characters) where it declares one.
 */
export const proposalSizeRefusal = (
  rules: { readonly maxLength?: unknown },
  storedForm: string
): string | undefined => {
  if (new TextEncoder().encode(storedForm).length > MAX_PROPOSAL_BYTES) {
    return `The answer is longer than the proposal size limit of ${String(MAX_PROPOSAL_BYTES)} bytes`
  }
  const { maxLength } = rules
  return typeof maxLength === 'number' && [...storedForm].length > maxLength
    ? `The answer is longer than the field's size limit of ${String(maxLength)} characters`
    : undefined
}

/** The error of a model answer the field's own type refuses. */
export const UNSHAPED_REPLY_ERROR = 'Provider reply was not shape-valid for the field type'

/**
 * A model's answer as a reviewed field's proposal, in the form the field
 * stores values, or why it is not held: refused by the field's own type, or
 * over the proposal size limit.
 */
export const reviewedProposalOf = (
  rules: ReviewedValueRules & { readonly maxLength?: unknown },
  kind: AiComputeKind,
  value: unknown
): { readonly proposal: string } | { readonly error: string } => {
  if (reviewedValueRefusal(rules, value) !== undefined) return { error: UNSHAPED_REPLY_ERROR }
  const proposal = storedFormOf(kind, value)
  const tooLong = proposalSizeRefusal(rules, proposal)
  return tooLong === undefined ? { proposal } : { error: tooLong }
}
