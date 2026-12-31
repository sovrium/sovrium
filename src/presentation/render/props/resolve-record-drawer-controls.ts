/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a record sheet's typed control needs from its column, beyond a name and
 * a type: the scale of a rating, the options of a multi-select, the language of
 * a code value, the related table of a multi-valued link, that a `user` field
 * holds several people, the format a duration reads in, and the value a new
 * record starts with.
 *
 * And one decision: whether the field is read at all rather than written. A
 * computed field (formula, rollup, lookup, count, autonumber), an AI field and
 * a field the engine stamps (created/updated/deleted at and by) are drawn as
 * their value — nobody types into them, and Save never sends them.
 */

import { takesSeveralLinks } from '@/domain/models/app/forms/form-several-links-service'
import { isServerResolvedDefault } from '@/domain/models/app/tables/authorship-fields'
import {
  FIELD_TYPE_CATEGORIES,
  isReadOnlyFieldType,
} from '@/domain/models/app/tables/fields/field-types/catalog'
import {
  formattedDateDefaultOf,
  isMomentDefault,
  type DatedField,
} from '@/domain/models/app/tables/fields/field-types/date-time/moment-default-service'
import {
  selectionMetaOf,
  type LinkSelectionMeta,
} from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'
import { readColumnOptions } from '@/presentation/render/forms/form-table-field'
import { relatedCreateOverlay } from './related-create-gates'
import type { DrawerFieldLocale } from './resolve-record-drawer-fields'

type Column = Readonly<Record<string, unknown>> | undefined

/** The category the domain files a field type under, or `''` for an unknown type. */
const categoryOf = (type: string): string =>
  FIELD_TYPE_CATEGORIES.find((entry) => entry.types.includes(type))?.category ?? ''

/**
 * Types a record sheet has no control for, which it draws as their value and
 * never sends: an `array` (its items, as a list) and a `geolocation` (its
 * latitude and longitude), whose text box could not give the value back.
 */
const SHOWN_NOT_EDITED: ReadonlySet<string> = new Set(['sheet', 'array', 'geolocation'])

/** Whether a field of this type is read, never written, in a record sheet. */
export const isReadOnlyEntryType = (type: string): boolean =>
  SHOWN_NOT_EDITED.has(type) || isReadOnlyFieldType(type, categoryOf(type))

/** The overlay a typed control reads; every member is absent when it does not apply. */
export interface DrawerControlOverlay {
  readonly max?: number
  readonly ratingStyle?: string
  readonly options?: ReadonlyArray<{ readonly value: string; readonly label: string }>
  readonly language?: string
  readonly relatedTable?: string
  readonly displayField?: string
  /** That the link has a selection, as its meta: the picker asks the server for its records. */
  readonly selection?: LinkSelectionMeta
  /** The link's picker offers this reader to create the record a search did not find. */
  readonly createsRelated?: true
  readonly allowMultiple?: true
  readonly displayFormat?: string
  readonly defaultValue?: string
  /** The server fills the field on create (`$currentUser`, a date's `now` or `today`): left blank, it is not refused. */
  readonly serverFills?: true
}

/** A rating's scale and its glyph. */
const ratingOverlay = (column: Column): DrawerControlOverlay => {
  if (column?.['type'] !== 'rating') return {}
  const { max, style } = column
  return {
    ...(typeof max === 'number' ? { max } : {}),
    ...(typeof style === 'string' ? { ratingStyle: style } : {}),
  }
}

/** A multi-select's options, labelled in the page language. */
const multiSelectOverlay = (column: Column, locale: DrawerFieldLocale): DrawerControlOverlay => {
  if (column?.['type'] !== 'multi-select') return {}
  const options = readColumnOptions(column, locale.languages, locale.currentLang)
  return options === undefined ? {} : { options }
}

/**
 * Whether a link holds several records: when its column says so, and a
 * many-to-many link unless its column says it takes one, as a form reads it.
 */
export const holdsSeveralLinks = (column: Readonly<Record<string, unknown>>): boolean =>
  column['allowMultiple'] === true || takesSeveralLinks({ ...column, type: String(column['type']) })

/** A multi-valued link: its related table and the field its records are named by. */
const multiLinkOverlay = (column: Column, tableName: string | undefined): DrawerControlOverlay => {
  if (column?.['type'] !== 'relationship' || !holdsSeveralLinks(column)) return {}
  const { relatedTable, displayField } = column
  if (typeof relatedTable !== 'string') return {}
  const selection = tableName === undefined ? undefined : selectionMetaOf(tableName, column)
  return {
    relatedTable,
    allowMultiple: true,
    ...(typeof displayField === 'string' ? { displayField } : {}),
    ...(selection === undefined ? {} : { selection }),
  }
}

/** A field holding several people: the sheet draws it with the people picker, as a list. */
const multiUserOverlay = (column: Column): DrawerControlOverlay =>
  column?.['type'] === 'user' && column['allowMultiple'] === true ? { allowMultiple: true } : {}

/** A code value's language, and a duration's display format. */
const formatOverlay = (column: Column): DrawerControlOverlay => {
  const { type, language, displayFormat } = column ?? {}
  return {
    ...(type === 'code' && typeof language === 'string' ? { language } : {}),
    ...(type === 'duration' && typeof displayFormat === 'string' ? { displayFormat } : {}),
  }
}

/**
 * The value a new record starts with: the column's declared `default`, as text.
 * A default the server resolves — `$currentUser`, or a date's `now` or
 * `today` in any spelling — is no value a control can
 * hold: the control starts empty, the untouched field is left out of the
 * create, and the server fills it as it does for any create. Any other text,
 * even one beginning with `$` ("$5 plan"), is a plain default.
 */
/** A declared default as text: a date written the way the field writes one, as the ISO date it names. */
const startingValueOf = (column: Column, declared: string | number): string => {
  const dated = { ...column, type: String(column?.['type'] ?? '') } as DatedField
  return formattedDateDefaultOf(dated, declared) ?? String(declared)
}

const defaultOverlay = (column: Column): DrawerControlOverlay => {
  const declared = column?.['default']
  if (isServerResolvedDefault(declared) || isMomentDefault(column?.['type'], declared)) {
    return { serverFills: true }
  }
  if (typeof declared === 'string' || typeof declared === 'number') {
    return { defaultValue: startingValueOf(column, declared) }
  }
  return typeof declared === 'boolean' ? { defaultValue: String(declared) } : {}
}

/** Everything a typed control reads from its column. */
export const controlOverlay = (
  column: Column,
  locale: DrawerFieldLocale,
  tableName?: string
): DrawerControlOverlay => ({
  ...ratingOverlay(column),
  ...multiSelectOverlay(column, locale),
  ...multiLinkOverlay(column, tableName),
  ...relatedCreateOverlay(column, locale.creatableTables),
  ...multiUserOverlay(column),
  ...formatOverlay(column),
  ...defaultOverlay(column),
})

/**
 * `readOnly: true` for a computed, AI or stamped field, and for the one-to-many
 * side of a link — the records pointing here, which are written on THEIR side
 * — and nothing for any other.
 */
export const readOnlyTypeOverlay = (column: Column): { readonly readOnly?: true } => {
  const type = String(column?.['type'] ?? '')
  const reverseLink = type === 'relationship' && column?.['relationType'] === 'one-to-many'
  return isReadOnlyEntryType(type) || reverseLink ? { readOnly: true } : {}
}
