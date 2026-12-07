/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page's drafts button (`openAiDrafts`) keeps of the model's answer:
 * the drafts it wrote as a JSON array of objects keyed by field name (the
 * array alone, or inside one fenced block), each value checked as a create
 * checks it. A value its field refuses and a key outside the action's fields
 * are left out of their draft; a draft left with nothing is dropped; more
 * drafts than asked are cut. Text is kept exactly as the model wrote it: no
 * placeholder is filled and no `$` is read, so a draft created as a record
 * holds that literal text.
 *
 * Pure: nothing here writes.
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'
import { findColumnFormatViolations } from './column-formats-validation'
import { optionValue, type SelectOptionLike } from './select-option'

/** A field a draft may fill, as the table declares it. */
export interface DraftField {
  readonly name: string
  readonly type: string
  readonly options?: readonly SelectOptionLike[] | undefined
}

const TEXT_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'email',
  'url',
  'phone-number',
])
const NUMBER_TYPES: ReadonlySet<string> = new Set(['decimal', 'currency', 'percentage'])

/** The JSON array an answer holds: alone, or inside one fenced block. */
export const draftsArrayOf = (answer: string): readonly unknown[] | undefined => {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(answer)
  const candidate = (fenced?.[1] ?? answer).trim()
  const parsed = parseJsonText(candidate)
  return Array.isArray(parsed) ? parsed : undefined
}

const isIsoDate = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

const isText = (field: DraftField, value: unknown): boolean =>
  typeof value === 'string' &&
  value.length > 0 &&
  findColumnFormatViolations([field], { [field.name]: value }).length === 0

const isNumber = (_field: DraftField, value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value)

/** Per draftable type, whether a value is one its field would store. */
const ACCEPTS: Readonly<Record<string, (field: DraftField, value: unknown) => boolean>> = {
  ...Object.fromEntries([...TEXT_TYPES].map((type) => [type, isText])),
  ...Object.fromEntries([...NUMBER_TYPES].map((type) => [type, isNumber])),
  integer: (_field, value) => typeof value === 'number' && Number.isInteger(value),
  checkbox: (_field, value) => typeof value === 'boolean',
  date: (_field, value) => typeof value === 'string' && isIsoDate(value),
  datetime: (_field, value) => typeof value === 'string' && !Number.isNaN(Date.parse(value)),
  'single-select': (field, value) =>
    typeof value === 'string' && (field.options ?? []).some((o) => optionValue(o) === value),
}

/** Whether one value is one its field would store, as a create judges it. */
export const draftValueAccepted = (field: DraftField, value: unknown): boolean =>
  ACCEPTS[field.type]?.(field, value) ?? false

/** One draft: the values of `fields` the model wrote that their fields accept. */
const draftOf = (
  entry: unknown,
  fields: readonly DraftField[]
): Readonly<Record<string, unknown>> | undefined => {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return undefined
  const written = entry as Readonly<Record<string, unknown>>
  const kept = fields.flatMap((field) =>
    field.name in written && draftValueAccepted(field, written[field.name])
      ? [[field.name, written[field.name]] as const]
      : []
  )
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}

/** The drafts an answer holds, at most `count`; empty when it holds none usable. */
export const draftsFromAnswer = (
  answer: string,
  fields: readonly DraftField[],
  count: number
): readonly Readonly<Record<string, unknown>>[] =>
  (draftsArrayOf(answer) ?? [])
    .flatMap((entry) => {
      const draft = draftOf(entry, fields)
      return draft === undefined ? [] : [draft]
    })
    .slice(0, count)
