/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure derivation of which relationship columns can show a human label, and of
 * the label block a read surface renders from.
 *
 * A relationship column stores the related row's identifier. A field declaring
 * `displayField` has already named the column that identifies that row to a
 * person, so a read surface has everything it needs — except the join. This
 * module says which columns qualify, which identifiers a page of records
 * references, and how the resolved labels attach to each record.
 *
 * The stored identifier is never replaced. It stays exactly where it was, so
 * filters, sorting, the editors and every write path keep seeing the key they
 * store; the labels ride alongside under `_display`, which read surfaces
 * consult and everything else ignores.
 */

import {
  ALL_LANGUAGES,
  localizeStoredValue,
} from '@/domain/models/app/languages/localized-value-service'
import { unmaskedFieldReader } from '@/domain/models/app/tables/field-read-filter-service'
import { isUserReferenceFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import { recordTitleFields } from '@/domain/models/app/tables/record-title-service'
import { mayReadRelatedField } from '@/domain/models/app/tables/related-field-read-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { readsTranslatableValue } from '@/domain/models/app/tables/translatable-read-service'
import type { App } from '@/domain/models/app'

type SchemaField = {
  readonly name?: unknown
  readonly type?: unknown
  readonly relatedTable?: unknown
  readonly displayField?: unknown
  readonly relationType?: unknown
}

/**
 * The column a relationship field is labelled by: its declared `displayField`,
 * else — for a `one-to-many` field, which lists the related rows rather than
 * storing a key anyone typed — the related table's record title column, so the
 * rows read by name and not as bare ids.
 */
const displayFieldOf = (tables: App['tables'], field: SchemaField): unknown => {
  if (field.displayField !== undefined || field.relationType !== 'one-to-many') {
    return field.displayField
  }
  const related = findTableByName(tables, field.relatedTable)
  return recordTitleFields(related?.fields)[0]
}

/** A relationship column that declared the column identifying its target. */
export interface RelationshipDisplaySpec {
  readonly fieldName: string
  readonly relatedTable: string
  readonly displayField: string
}

/** Per-record labels: field name → the label(s) behind its stored key(s). */
export type RecordDisplayLabels = Record<string, string | readonly string[]>

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0

/** Does `table` declare a field called `fieldName`? */
const tableDeclares = (tables: App['tables'], table: string, fieldName: string): boolean =>
  findTableByName(tables, table)?.fields.some((f) => f.name === fieldName) === true

/**
 * The reader a label is resolved FOR.
 *
 * A label is a value read from the RELATED table, so it is shown only to a
 * caller who could read that value there directly. `groups` are un-prefixed
 * group names, matched by `group:<name>` grants exactly as the record read
 * itself matches them.
 */
export interface LabelReader {
  readonly role: string
  readonly groups?: readonly string[]
  /**
   * The reader is a visitor who is not signed in — her session is the guest
   * sentinel. Decided from the session's identity, never from her role's name:
   * an app may call one of its own roles `guest`.
   */
  readonly signedOut: boolean
}

/**
 * A label a REQUEST asks for — `?labels=<field>:<relatedField>` — rather than
 * one the table declared.
 */
export interface RequestedLabel {
  readonly fieldName: string
  readonly displayField: string
}

/**
 * Turn one relationship field into a spec, or nothing.
 *
 * A column is included only when the table it points at really declares the
 * named column. A typo therefore falls back to showing the identifier — the
 * behaviour before any of this existed — instead of failing the whole list
 * request, which is the wrong price for a misspelling in config or in a URL.
 */
const toSpec = (
  tables: App['tables'],
  raw: unknown,
  displayField: unknown
): readonly RelationshipDisplaySpec[] => {
  const field = raw as SchemaField
  if (field.type !== 'relationship') return []
  if (!isNonEmptyString(field.name)) return []
  if (!isNonEmptyString(field.relatedTable)) return []
  if (!isNonEmptyString(displayField)) return []
  if (!tableDeclares(tables, field.relatedTable, displayField)) return []
  return [{ fieldName: field.name, relatedTable: field.relatedTable, displayField }]
}

/**
 * The declared specs with the requested ones laid over them.
 *
 * A requested pair REPLACES the declared label of the same field for this read:
 * a page column naming the field it shows is the more specific instruction, and
 * the table-level `displayField` stays the default wherever nothing asks. A pair
 * naming a field the reader may not see (`maySee`) replaces nothing: the
 * declared label stands.
 */
const mergeSpecs = (
  tables: App['tables'],
  fields: readonly unknown[],
  asking: Readonly<{
    requested: readonly RequestedLabel[]
    maySee: (spec: RelationshipDisplaySpec) => boolean
  }>
): readonly RelationshipDisplaySpec[] => {
  const { requested, maySee } = asking
  const declared = fields.flatMap((raw) =>
    toSpec(tables, raw, displayFieldOf(tables, raw as SchemaField))
  )
  const asked = requested.flatMap((pair) => {
    const field = fields.find((raw) => (raw as SchemaField).name === pair.fieldName)
    return field === undefined ? [] : toSpec(tables, field, pair.displayField).filter(maySee)
  })
  const byField = new Map([...declared, ...asked].map((spec) => [spec.fieldName, spec] as const))
  return [...byField.values()]
}

/**
 * May `reader` see the label a spec would resolve? The shared related-value
 * rule (the related TABLE must admit the reader and the named FIELD of it must
 * be readable by them), the one a lookup answers to as well; and she must read
 * that field WHOLE. A label names the linked record, so a field the related
 * table's `mask` rules answer her masked gives no label and the cell keeps its
 * stored key. Every label passes here: declared, requested, and the record
 * title a link to many records falls back to.
 */
const readerMaySee = (app: App, reader: LabelReader, spec: RelationshipDisplaySpec): boolean =>
  mayReadRelatedField(app, reader, spec.relatedTable, spec.displayField) &&
  unmaskedFieldReader(app, spec.relatedTable, {
    role: reader.role,
    groups: reader.groups ?? [],
  })(spec.displayField)

/**
 * The relationship columns on `tableName` whose target `reader` may see
 * labelled — the declared `displayField`s, overridden per field by `requested`,
 * then narrowed to the labels the reader is allowed to read.
 */
export const getRelationshipDisplaySpecs = (
  app: App | undefined,
  tableName: string,
  reader: LabelReader,
  requested: readonly RequestedLabel[] = []
): readonly RelationshipDisplaySpec[] => {
  const table = findTableByName(app?.tables, tableName)
  if (!app || !table) return []
  const maySee = (spec: RelationshipDisplaySpec): boolean => readerMaySee(app, reader, spec)
  return mergeSpecs(app.tables, table.fields, { requested, maySee }).filter(maySee)
}

/**
 * Parse `?labels=<field>:<relatedField>[,…]` into the pairs it asks for.
 *
 * Lenient on purpose: a malformed entry is dropped, never a 400, because a
 * label is decoration and a misspelt one should cost the label rather than the
 * page. Whether a well-formed pair names a real relationship is decided later,
 * against the schema, by {@link getRelationshipDisplaySpecs}.
 */
export const parseRequestedLabels = (raw: string | undefined): readonly RequestedLabel[] =>
  (raw ?? '').split(',').flatMap((entry): readonly RequestedLabel[] => {
    const [fieldName, displayField, ...rest] = entry.split(':').map((part) => part.trim())
    if (rest.length > 0 || !isNonEmptyString(fieldName) || !isNonEmptyString(displayField)) {
      return []
    }
    return [{ fieldName, displayField }]
  })

/** The stored key(s) a single relationship cell references, if any. */
const keysOf = (value: unknown): readonly (string | number)[] => {
  if (Array.isArray(value)) {
    return value.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
  }
  if (typeof value === 'string' && value.length > 0) return [value]
  if (typeof value === 'number') return [value]
  return []
}

/**
 * Every identifier a page of records references, per (table, column) pair.
 *
 * Collapsed across records and across columns so two columns pointing at the
 * same table through the same display column resolve in one query rather than
 * two — and so the read stays one query per pair however many rows are listed.
 */
export const collectReferencedKeys = (
  specs: readonly RelationshipDisplaySpec[],
  records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
): readonly { relatedTable: string; displayField: string; ids: readonly (string | number)[] }[] => {
  const byPair = specs.reduce<Record<string, readonly (string | number)[]>>((acc, spec) => {
    const key = `${spec.relatedTable}.${spec.displayField}`
    const ids = records.flatMap((record) => keysOf(record.fields[spec.fieldName]))
    return { ...acc, [key]: [...(acc[key] ?? []), ...ids] }
  }, {})

  return Object.entries(byPair).flatMap(([key, ids]) => {
    const [relatedTable = '', displayField = ''] = key.split('.')
    const unique = [...new Set(ids)]
    return unique.length === 0 ? [] : [{ relatedTable, displayField, ids: unique }]
  })
}

/**
 * Each label request whose display column holds translatable content, given
 * the reader's language to resolve it in: a label is one string, so a `*` read
 * labels in the default language. Requests over any other column, or with no
 * language, pass unchanged.
 */
export const withLabelLanguage = <
  Request extends { readonly relatedTable: string; readonly displayField: string },
>(
  app: App | undefined,
  requests: readonly Request[],
  audience: { readonly language?: string | undefined }
): readonly (Request & { readonly localize?: (label: unknown) => string | undefined })[] => {
  const languages = app?.languages
  if (app === undefined || languages === undefined || audience.language === undefined) {
    return requests
  }
  const lang = audience.language === ALL_LANGUAGES ? languages.default : audience.language
  const localize = (label: unknown): string | undefined => {
    const text = localizeStoredValue(label, lang, languages)
    return typeof text === 'string' ? text : undefined
  }
  return requests.map((request) =>
    readsTranslatableValue(app, request.relatedTable, request.displayField)
      ? { ...request, localize }
      : request
  )
}

/**
 * The `_display` block for one record, or `undefined` when it references
 * nothing that resolved.
 *
 * A key whose row has since been deleted keeps its identifier rather than
 * vanishing: a dangling link should stay visible as a link, and dropping it
 * would also change how many entries a to-many cell renders.
 */
export const buildRecordDisplayLabels = (
  specs: readonly RelationshipDisplaySpec[],
  fields: Readonly<Record<string, unknown>>,
  labels: Readonly<Record<string, Readonly<Record<string, string>>>>
): Readonly<RecordDisplayLabels> | undefined => {
  const entries = specs.flatMap((spec): readonly (readonly [string, string | string[]])[] => {
    const byId = labels[`${spec.relatedTable}.${spec.displayField}`]
    if (!byId) return []
    const raw = fields[spec.fieldName]
    const keys = keysOf(raw)
    if (keys.length === 0) return []
    const resolved = keys.map((key) => byId[String(key)] ?? String(key))
    // Preserve the cell's shape: a to-one column labels to a string, a to-many
    // column to a list, so a renderer can tell one pill from many without
    // re-reading the schema.
    return [[spec.fieldName, Array.isArray(raw) ? resolved : (resolved[0] ?? String(keys[0]))]]
  })
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

/**
 * The fields of `tableName` that store an account id.
 *
 * No reader narrowing here, unlike a relationship's: the label is the account's
 * own name, not a value of another table, and it rides on a field the record
 * read already cleared for this caller — a field the caller may not read never
 * reaches the enrichment, so neither does its label.
 */
export const getUserDisplayFieldNames = (
  app: App | undefined,
  tableName: string
): readonly string[] =>
  (findTableByName(app?.tables, tableName)?.fields ?? []).flatMap((field) => {
    const { name, type } = field as SchemaField
    return isNonEmptyString(name) && typeof type === 'string' && isUserReferenceFieldType(type)
      ? [name]
      : []
  })

/** A record as the label enrichment reads it: its fields and its authorship stamps. */
interface StampedRecord {
  readonly fields: Readonly<Record<string, unknown>>
  readonly createdBy?: string | undefined
  readonly updatedBy?: string | undefined
  readonly deletedBy?: string | undefined
}

/**
 * A record's fields with its authorship stamps put back under their column
 * names. The record transform lifts `created_by`, `updated_by` and `deleted_by`
 * out of `fields` to the record's root, so a `created-by` / `updated-by` /
 * `deleted-by` field of those names would otherwise never be labelled. A stamp
 * reaches the root only when the reader may read its field, so the label rides
 * only where the account id already does. A key `fields` still carries wins.
 */
export const withAuthorshipStamps = (record: StampedRecord): Readonly<Record<string, unknown>> => ({
  ...(record.createdBy === undefined ? {} : { created_by: record.createdBy }),
  ...(record.updatedBy === undefined ? {} : { updated_by: record.updatedBy }),
  ...(record.deletedBy === undefined ? {} : { deleted_by: record.deletedBy }),
  ...record.fields,
})

/** Every account id a page of records stores in `fieldNames` or stamps, once each. */
export const collectReferencedUserIds = (
  fieldNames: readonly string[],
  records: readonly StampedRecord[]
): readonly string[] => [
  ...new Set(
    records.flatMap((record) => {
      const fields = withAuthorshipStamps(record)
      return fieldNames.flatMap((name) => keysOf(fields[name]).map(String))
    })
  ),
]

/**
 * The user-field part of one record's `_display` block, or `undefined` when
 * none of its account ids resolved.
 *
 * An id naming no account keeps its key, as a dangling relationship key does,
 * and the cell's shape is preserved: one id labels to a string, several to a
 * list.
 */
export const buildUserDisplayLabels = (
  fieldNames: readonly string[],
  fields: Readonly<Record<string, unknown>>,
  labels: ReadonlyMap<string, string>
): Readonly<RecordDisplayLabels> | undefined => {
  const entries = fieldNames.flatMap((name): readonly (readonly [string, string | string[]])[] => {
    const raw = fields[name]
    const keys = keysOf(raw).map(String)
    if (!keys.some((key) => labels.has(key))) return []
    const resolved = keys.map((key) => labels.get(key) ?? key)
    return [[name, Array.isArray(raw) ? resolved : (resolved[0] ?? keys[0] ?? '')]]
  })
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}
