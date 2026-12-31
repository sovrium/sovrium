/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The detail of a `description-list` entry that names a `field`: the bound
 * record's value drawn BY ITS TYPE rather than as the stored text.
 *
 * A select or status reads as its option's label, on the option's own chip
 * colour (record data the author declared — never a platform hue); a date in
 * the page language (`3 Nov 2026`); a checkbox as Yes or No in the page
 * language (`checkbox.yes` / `checkbox.no`, renamed under `sovrium.`); an amount (a
 * currency field, a formula declaring `format: currency`) as the grid prints
 * it; a file as a link to it, one per file; and an empty value as a muted em dash, the way a `record-field` draws
 * one, so the row keeps its place in any page language rather than collapsing
 * as if it had never been declared.
 *
 * The value and its table arrive stamped on the entry by the page binding
 * pass (`withDescriptionFieldValues`), the hand-off `record-field` already uses.
 */

import { isEmptyCell } from '@/domain/kernel/matching/empty-value'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { checkboxLiteralOf } from '@/domain/models/app/tables/checkbox-literal-service'
import { listValuesOf } from '@/domain/models/app/tables/record-text-service'
import { optionColor, optionValue } from '@/domain/models/app/tables/select-option'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import { resolveOptionChipPaint } from '@/presentation/design/option-chip-paint'
import { renderEnv } from '@/presentation/render/page/render-env'
import { optionLabelsOf } from '@/presentation/render/props/option-labels'
import { formatRecordValue } from '@/presentation/render/props/record-value-format'
import { ATTACHMENT_FIELD_TYPES, renderAttachmentLinks } from './record-attachment-links'
import type { Languages } from '@/domain/models/app/languages'
import type { Tables } from '@/domain/models/app/tables'
import type { SelectOptionLike } from '@/domain/models/app/tables/select-option'
import type { ReactElement, ReactNode } from 'react'

const CHIP_CLASSES = 'inline-flex items-center rounded-sm px-1.5 text-xs font-medium'

interface FieldMeta {
  readonly type?: string
  readonly bucket?: unknown
  readonly options?: readonly SelectOptionLike[]
  readonly max?: number
}

function fieldMetaOf(
  tables: Tables | undefined,
  tableName: string | undefined,
  fieldName: string
): FieldMeta | undefined {
  const table = tables?.find((candidate) => candidate.name === tableName)
  return table?.fields.find((field) => field.name === fieldName) as FieldMeta | undefined
}

/**
 * A calendar date — a year, month and day with no time — has no zone: format it
 * as written, at UTC.
 */
function formatDate(value: unknown, lang: string, withTime: boolean): string {
  const instant = new Date(String(value))
  if (Number.isNaN(instant.getTime())) return String(value)
  return new Intl.DateTimeFormat(lang, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime
      ? { hour: '2-digit', minute: '2-digit', timeZone: parseSovriumTimezone(renderEnv()).zoneId }
      : { timeZone: 'UTC' }),
  }).format(instant)
}

/** The page a detail is drawn on: its language, and the app's translations. */
interface PageWords {
  readonly lang: string
  readonly languages: Languages | undefined
}

/** One choice as its option's chip: `labels` holds each option's label in the page language. */
function optionChip(
  value: string,
  options: readonly SelectOptionLike[] | undefined,
  labels: Readonly<Record<string, string>>
): ReactElement {
  const option = options?.find((candidate) => optionValue(candidate) === value)
  const paint = resolveOptionChipPaint(
    option === undefined ? undefined : optionColor(option),
    undefined,
    'chip'
  )
  return (
    <span
      key={value}
      data-description-chip=""
      className={CHIP_CLASSES}
      style={paint?.style}
    >
      {labels[value] ?? value}
    </span>
  )
}

type TextOf = (value: unknown, lang: string, languages: Languages | undefined) => string

const TEXT_BY_TYPE: Readonly<Record<string, TextOf>> = {
  date: (value, lang) => formatDate(value, lang, false),
  datetime: (value, lang) => formatDate(value, lang, true),
  'created-at': (value, lang) => formatDate(value, lang, true),
  'updated-at': (value, lang) => formatDate(value, lang, true),
  checkbox: (value, lang, languages) =>
    resolveInterpreterString(
      checkboxLiteralOf(value) === true ? 'checkbox.yes' : 'checkbox.no',
      lang,
      languages
    ),
}

/** A select or status as its chip, a multi-select as one chip per choice. */
function choiceChips(
  type: string,
  value: unknown,
  meta: FieldMeta | undefined,
  { lang, languages }: PageWords
): ReactNode {
  const several = type === 'multi-select'
  if (!several && type !== 'single-select' && type !== 'status') return undefined
  const labels = optionLabelsOf(meta, languages, { activeLang: lang, keepIdentical: true })
  const chip = (entry: string) => optionChip(entry, meta?.options, labels)
  return several ? listValuesOf(value).map(chip) : chip(String(value))
}

/** A web address as a link to it, as a grid cell draws it; its text alone when it is not one. */
function urlLink(value: unknown): ReactNode {
  const text = String(value)
  const href = toSafeAssetUrl(text)
  return href === undefined ? (
    text
  ) : (
    <a
      href={href}
      className="text-primary underline"
    >
      {text}
    </a>
  )
}

/** A choice as its chips, a file list or an address as its links; `undefined` for text. */
function structuredDetail(
  type: string,
  value: unknown,
  meta: FieldMeta | undefined,
  page: PageWords
): ReactNode {
  if (ATTACHMENT_FIELD_TYPES.has(type)) return renderAttachmentLinks(value, meta)
  if (type === 'url') return urlLink(value)
  return choiceChips(type, value, meta, page)
}

/** The value as text when it is an object (a user, a linked record): its name. */
const plainText = (value: unknown): string => {
  if (typeof value !== 'object' || value === null) return String(value)
  const named = value as { readonly name?: unknown; readonly label?: unknown }
  return String(named.name ?? named.label ?? JSON.stringify(value))
}

/**
 * Any other value as the page reads it (an amount as the grid prints it), else
 * as text.
 */
const formattedText = ({ fieldName, value, tableName, tables, lang }: FieldDetailInput): string => {
  const table = tables?.find((candidate) => candidate.name === tableName)
  return formatRecordValue(value, { table, fieldName, locale: lang, tables }) ?? plainText(value)
}

/** What one field entry is drawn from. */
interface FieldDetailInput {
  readonly fieldName: string
  readonly value: unknown
  readonly tableName: string | undefined
  readonly tables: Tables | undefined
  readonly lang: string
  readonly languages?: Languages
}

/**
 * The detail node for one field entry, or `undefined` when the value is empty
 * (the caller then draws the muted em dash in its own empty style).
 */
export function renderFieldDetail({
  fieldName,
  value,
  tableName,
  tables,
  lang,
  languages,
}: FieldDetailInput): ReactNode {
  // An empty list is empty in either stored shape: `[]`, or its JSON text on SQLite.
  if (isEmptyCell(value)) return undefined
  const meta = fieldMetaOf(tables, tableName, fieldName)
  const type = meta?.type ?? ''
  const nodes = structuredDetail(type, value, meta, { lang, languages })
  if (nodes !== undefined) return nodes
  if (type === 'rating') return `${String(value)} of ${String(meta?.max ?? 5)}`
  const toText = TEXT_BY_TYPE[type]
  return toText === undefined
    ? formattedText({ fieldName, value, tableName, tables, lang })
    : toText(value, lang, languages)
}
