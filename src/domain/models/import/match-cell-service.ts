/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One cell of the app beside the value a source gives for it: whether they
 * are the same, whatever form each is written in, and what a person reads.
 *
 * The app's side is the cell as its database stores it; the source's is a seed
 * value, where a link is `@companies.c-1`, a person `@user:<email>` and a file
 * `@asset:<path>`. A link is compared by the records it points to, and one to
 * a record deleted in the app points to nothing, on both sides.
 */

import { canonicalJson } from '@/domain/kernel/format/canonical-json'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { stripStorageKeyUuidPrefix } from '@/domain/kernel/identity/storage-key'
import { checkRecordWriteValues } from '@/domain/models/app/tables/record-write-values-validation'
import { isLanguageMapShape } from '@/domain/models/app/tables/translatable-field-service'
import { storedValuesIn } from '@/domain/models/app/tables/user-list-field-service'
import { declaresWriteOnly } from '@/domain/models/app/tables/write-only-field-service'
import {
  assetFileName,
  parseAssetReference,
  parseSeedReference,
  parseUserReference,
} from '@/domain/models/seed/references'
import { sameStored } from '@/domain/models/seed/seed-replay-service'
import type { AppField } from './match-app-service'

/** The parts of a field a cell is read by: one of the app, or one it is about to gain. */
export type CellField = Pick<AppField, 'name' | 'type' | 'entry'>

/** A record a link points to: by its key in this run's seed, or by its id in the app's database. */
export type LinkedRecord = { readonly key: string } | string

/** Which record of the app a link points to, and what it is called. */
export interface LinkReader {
  /** The database id behind `@table.key`, in the bin or not; nothing for a record not there. */
  readonly idOf: (table: string, key: string) => string | undefined
  /** Whether a record is deleted from the app for good: nothing can point to it. */
  readonly isGone: (table: string, record: LinkedRecord) => boolean
  /** Whether the app still has a record its source no longer has. */
  readonly isAbsent: (table: string, id: string) => boolean
  readonly nameOf: (table: string, record: LinkedRecord) => string
}

/** What reading a cell needs besides it. */
export interface CellReader {
  readonly links: LinkReader
  /** The accounts of the app: id by lower-cased email. */
  readonly accounts: ReadonlyMap<string, string>
  /** The key a file of the seed is stored under, at one place of one record. */
  readonly fileKeyOf: (
    slot: {
      readonly table: string
      readonly key: string
      readonly field: string
      readonly position: number
    },
    path: string
  ) => string
  readonly zone: string
  /** The app's first language, in which a translated field takes an imported text. */
  readonly language?: string
}

const FILE_TYPES: ReadonlySet<string> = new Set(['single-attachment', 'multiple-attachments'])

const listed = (value: unknown): readonly unknown[] => {
  if (value === undefined || value === null || value === '') return []
  if (Array.isArray(value)) return value
  const read =
    typeof value === 'string' && value.startsWith('[') ? parseJsonOr(value, value) : value
  return Array.isArray(read) ? read : [value]
}

/** Whether a cell holds nothing: an unticked box is an empty one, as the sources write it. */
export const isEmptyCell = ({ type }: Pick<CellField, 'type'>, value: unknown): boolean => {
  if (value === undefined || value === null || value === '') return true
  if (type === 'checkbox') return value === false || Number(value) === 0
  return Array.isArray(value) ? value.length === 0 : value === '[]'
}

/** An empty cell as the database gives it: `undefined` would leave the value that is there. */
// eslint-disable-next-line unicorn/no-null -- an emptied cell is written as SQL NULL, and kept as JSON
export const EMPTY_CELL = null

/** What an emptied value writes. */
export const emptiedValue = ({ type }: Pick<CellField, 'type'>): unknown =>
  type === 'checkbox' ? false : EMPTY_CELL

/** A cell as JSON holds it, so that one read back later compares with it. */
export const plainCell = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString()
  if (value === undefined) return EMPTY_CELL
  return typeof value === 'bigint' ? String(value) : value
}

/** Whether two cells of the same database, read at two moments, hold the same. */
export const sameCell = (left: unknown, right: unknown): boolean =>
  canonicalJson(plainCell(left)) === canonicalJson(plainCell(right))

const isLink = ({ type }: Pick<CellField, 'type'>): boolean => type === 'relationship'

const linkedTo = (field: CellField): string => String(field.entry['relatedTable'] ?? '')

const refOf = (item: unknown) => (typeof item === 'string' ? parseSeedReference(item) : undefined)

/** The records a link points to, in the app or on their way to it, without the ones gone for good. */
const linkedRecords = (field: CellField, value: unknown, links: LinkReader): readonly string[] => {
  const table = linkedTo(field)
  return [
    ...new Set(
      listed(value).flatMap((item) => {
        const ref = refOf(item)
        if (links.isGone(ref?.table ?? table, ref ?? String(item))) return []
        if (ref === undefined) return [String(item)]
        return [links.idOf(ref.table, ref.key) ?? `@${ref.table}.${ref.key}`]
      })
    ),
  ].toSorted()
}

/** A database id as a seed writes it. */
const writtenId = (id: string): string | number => (/^\d+$/.test(id) ? Number(id) : id)

/** A value as it is written: a link by the ids the app has, without the records gone for good. */
export const writableValue = (field: CellField, value: unknown, links: LinkReader): unknown => {
  if (!isLink(field)) return value
  const kept = linkedRecords(field, value, links).map((one) =>
    refOf(one) === undefined ? writtenId(one) : one
  )
  if (Array.isArray(value)) return kept.length === 0 ? EMPTY_CELL : kept
  return kept[0] ?? EMPTY_CELL
}

/**
 * What a source gives, with the ties it lost only because the record they led
 * to is gone from it: that record stays in the app, and so does the tie.
 */
export const withAbsentTies = (
  field: CellField,
  { before, now }: { readonly before: unknown; readonly now: unknown },
  links: LinkReader
): unknown => {
  if (!isLink(field)) return now
  const given = linkedRecords(field, now, links)
  const lost = linkedRecords(field, before, links).filter(
    (id) => !given.includes(id) && links.isAbsent(linkedTo(field), id)
  )
  if (lost.length === 0) return now
  if (field.entry['relationType'] === 'many-to-many') return [...listed(now), ...lost]
  return given.length === 0 ? lost[0] : now
}

/** What the source gave, in the form two imports are compared in. */
export const broughtOf = (field: CellField, value: unknown, links: LinkReader): unknown => {
  if (isLink(field)) return linkedRecords(field, value, links)
  return isEmptyCell(field, value) ? EMPTY_CELL : value
}

/** Whether the source gives what it gave last time. */
export const sameBrought = (
  field: CellField,
  before: unknown,
  now: unknown,
  links: LinkReader
): boolean =>
  canonicalJson(broughtOf(field, before, links)) === canonicalJson(broughtOf(field, now, links))

const personOf = (item: unknown, accounts: CellReader['accounts']): unknown => {
  const email = typeof item === 'string' ? parseUserReference(item) : undefined
  return email === undefined ? item : (accounts.get(email.toLowerCase()) ?? item)
}

/** A value a source gives one record. */
export interface GivenValue {
  readonly table: string
  readonly key: string
  readonly value: unknown
}

/** A value of the source in the form the app stores it, links aside. */
const storedForm = (
  field: CellField,
  { table, key, value }: GivenValue,
  reader: CellReader
): unknown => {
  const { name, type } = field
  if (type === 'user') {
    const people = listed(value).map((item) => personOf(item, reader.accounts))
    return field.entry['allowMultiple'] === true ? people : people[0]
  }
  if (FILE_TYPES.has(type)) {
    const files = listed(value).map((item, position) => {
      const path = typeof item === 'string' ? parseAssetReference(item) : undefined
      return path === undefined
        ? item
        : reader.fileKeyOf({ table, key, field: name, position }, path)
    })
    return type === 'single-attachment' ? files[0] : files
  }
  const { values } = checkRecordWriteValues([{ name, type }], { [name]: value }, reader.zone)
  return storedValuesIn([{ name: 'cell', fields: [{ name, type }] }], 'cell', values)[name]
}

/** The text of a translated cell in the language an import writes. */
const inLanguage = (field: CellField, cell: unknown, language: string | undefined): unknown => {
  if (field.entry['translatable'] !== true || language === undefined) return cell
  const read = typeof cell === 'string' ? parseJsonOr(cell, cell) : cell
  return isLanguageMapShape(read) ? read[language] : cell
}

/** Whether a cell of the app already holds what the source gives for it. */
export const holdsValue = (
  field: CellField,
  cell: unknown,
  given: GivenValue,
  reader: CellReader
): boolean => {
  if (isLink(field)) return sameBrought(field, cell, given.value, reader.links)
  if (isEmptyCell(field, cell) || isEmptyCell(field, given.value)) {
    return isEmptyCell(field, cell) && isEmptyCell(field, given.value)
  }
  try {
    return sameStored(inLanguage(field, cell, reader.language), storedForm(field, given, reader))
  } catch {
    // A cell that does not read as its field's type is not what the source gives.
    return false
  }
}

const personText = (text: string, { accounts }: CellReader): string =>
  parseUserReference(text) ?? [...accounts].find(([, id]) => id === text)?.[0] ?? text

const fileText = (text: string): string => {
  const path = parseAssetReference(text)
  return path === undefined ? stripStorageKeyUuidPrefix(text) : assetFileName(path)
}

const plainText = (item: unknown): string => {
  if (item instanceof Date) return item.toISOString()
  return typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item)
}

const itemText = (field: CellField, item: unknown, reader: CellReader): string => {
  const text = plainText(item)
  if (isLink(field)) {
    const ref = refOf(item)
    return reader.links.nameOf(ref?.table ?? linkedTo(field), ref ?? text)
  }
  if (field.type === 'user') return personText(text, reader)
  if (FILE_TYPES.has(field.type)) return fileText(text)
  return field.type === 'checkbox' ? (isEmptyCell(field, item) ? 'no' : 'yes') : text
}

/** A cell, or a value of the source, as a person reads it. */
export const cellText = (field: CellField, value: unknown, reader: CellReader): string => {
  // A value nobody may read back is not read out by a report either.
  if (declaresWriteOnly(field.entry)) return 'hidden'
  if (field.type === 'checkbox') return itemText(field, value ?? false, reader)
  return isEmptyCell(field, value)
    ? ''
    : listed(inLanguage(field, value, reader.language))
        .map((item) => itemText(field, item, reader))
        .join(', ')
}
