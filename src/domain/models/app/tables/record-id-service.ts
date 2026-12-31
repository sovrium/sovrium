/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record id, as every surface outside the database carries it: a string.
 *
 * The drivers decode a serial id to a number (and PostgreSQL's `bigint` to a
 * string), so a row read straight from the database and a row the records API
 * returned name the same record in two types. The records API, its webhooks,
 * its realtime events and the data an automation is triggered with all read
 * the id as a string — exact beyond 2^53, and one type whichever road the row
 * took.
 */

/** `record` with its `id`, when it has one, read as a string. */
export const withStringRecordId = <R extends Readonly<Record<string, unknown>>>(record: R): R =>
  record['id'] === undefined || record['id'] === null || typeof record['id'] === 'string'
    ? record
    : { ...record, id: String(record['id']) }

/**
 * A relationship value is a record id too — the related record's — and reads
 * as a string wherever a record is answered: the records API, webhooks,
 * realtime events and the data an automation is triggered with. A number (or a
 * PostgreSQL `bigint`) becomes its decimal string; a many-to-many list becomes
 * a list of strings; anything else (`null`, an id already a string) is kept.
 */
export const toStringRelationshipValue = (value: unknown): unknown => {
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  if (Array.isArray(value)) {
    return value.some((item) => typeof item === 'number' || typeof item === 'bigint')
      ? value.map((item) =>
          typeof item === 'number' || typeof item === 'bigint' ? String(item) : item
        )
      : value
  }
  return value
}

/** The names of a table's relationship fields. */
export const relationshipFieldNames = (
  table:
    { readonly fields?: readonly { readonly name: string; readonly type: string }[] } | undefined
): readonly string[] =>
  (table?.fields ?? []).filter((field) => field.type === 'relationship').map((field) => field.name)

/** `record` with each of `fieldNames` it carries read as a string relationship value. */
export const withStringRelationshipValues = (
  record: Readonly<Record<string, unknown>>,
  fieldNames: readonly string[]
): Readonly<Record<string, unknown>> => {
  const changed = fieldNames.filter(
    (name) =>
      Object.hasOwn(record, name) && toStringRelationshipValue(record[name]) !== record[name]
  )
  return changed.length === 0
    ? record
    : {
        ...record,
        ...Object.fromEntries(
          changed.map((name) => [name, toStringRelationshipValue(record[name])])
        ),
      }
}

/** The largest id a `SERIAL` (int4) key holds. */
export const MAX_SERIAL_KEY = 2_147_483_647n

/** The largest id a `BIGSERIAL` (int8) key holds. */
const MAX_BIGSERIAL_KEY = 9_223_372_036_854_775_807n

/**
 * The spellings a `uuid` key the engine creates is addressed by: 32 hex digits,
 * hyphens and braces optional. SQLite now writes the hyphenated form, but a
 * record an earlier engine created there keeps its 32 hex digits, so both stay
 * addressable. An outside table's `uuid` key is not judged here: it is
 * addressed only in its hyphenated form (`keyCanHold`).
 */
const UUID_SPELLING = /^\{?[0-9a-f]{4}(?:-?[0-9a-f]{4}){7}\}?$/i

/** A table's primary key, as far as the shape of its record ids depends on it. */
export type RecordKeyShape = {
  readonly name?: string | undefined
  readonly primaryKey?: { readonly type?: string | undefined } | undefined
  readonly fields?: readonly { readonly name?: string }[]
}

/** The key the engine gives a scope table that declares none: generated text in an `id` column. */
const SCOPE_TABLE_KEY = { type: 'text', field: 'id' } as const

/**
 * The primary-key type a table is created with, given the app's `auth.scopeTables`.
 *
 * A table that declares a key keeps it. A table listed in `auth.scopeTables`
 * that declares none is keyed by generated text, so the record ids an access
 * grant stores are portable strings. Any other table takes the default serial
 * key (`undefined` here). Every surface that reads the shape of a record id
 * — the schema the migration writes, the records routes, the MCP tools —
 * reads it through this one rule.
 */
export const effectiveKeyType = (
  table: RecordKeyShape,
  scopeTables: readonly string[] | undefined
): string | undefined => {
  if (table.primaryKey !== undefined) return table.primaryKey.type
  return table.name !== undefined && scopeTables?.includes(table.name) === true
    ? SCOPE_TABLE_KEY.type
    : undefined
}

/** `table` with the primary key {@link effectiveKeyType} gives it written out. */
export const withEffectivePrimaryKey = <T extends RecordKeyShape>(
  table: T,
  scopeTables: readonly string[] | undefined
): T =>
  table.primaryKey === undefined && effectiveKeyType(table, scopeTables) !== undefined
    ? ({ ...table, primaryKey: SCOPE_TABLE_KEY } as T)
    : table

/**
 * Whether `recordId`, taken from a URL, could name a record of `table` at all.
 *
 * A records route answers an id that names no record with 404, whatever the id
 * looks like. PostgreSQL refuses to cast `abc`, `1.5` or a 20-digit number to
 * an integer key and the refusal read as a 400 — so an id that cannot be a key
 * is answered before any query runs, exactly as a key no record holds is.
 *
 * Only the keys the engine generates are checked: the default serial key and
 * `bigserial` take a plain non-negative integer in range, `uuid` takes a UUID.
 * A `text` key — including the one a scope table gets (see
 * {@link effectiveKeyType}), a hyphenated UUID on both engines unless an earlier
 * engine wrote 32 hex digits on SQLite — takes any string, and a composite key, or a table declaring its
 * own `id` field, is left to the query, which knows its type.
 */
export const isRecordKeyShaped = (
  recordId: string,
  table: RecordKeyShape,
  scopeTables: readonly string[] | undefined
): boolean => {
  if (table.fields?.some((field) => field.name === 'id')) return true
  const keyType = effectiveKeyType(table, scopeTables)
  if (keyType === 'uuid') return UUID_SPELLING.test(recordId)
  if (keyType === 'text' || keyType === 'composite') return true
  if (!/^\d{1,19}$/.test(recordId)) return false
  const max = keyType === 'bigserial' ? MAX_BIGSERIAL_KEY : MAX_SERIAL_KEY
  return BigInt(recordId) <= max
}

/**
 * Whether `text` is written as an id of `table`, so that a person who gives it
 * means a record and not a name: digits alone where records are numbered, a
 * UUID where they have one, and either where the key takes any text.
 *
 * It reads the text and the table, never the records: the answer is the same
 * for an id nobody holds and for one held by a record the reader may not read.
 * Unlike {@link isRecordKeyShaped}, digits beyond the largest key still count,
 * and a word does not where any text could be a key.
 */
export const isWrittenAsRecordId = (
  text: string,
  table: RecordKeyShape,
  scopeTables: readonly string[] | undefined
): boolean => {
  const ownId = table.fields?.some((field) => field.name === 'id') === true
  const keyType = ownId ? 'text' : effectiveKeyType(table, scopeTables)
  const isUuid = UUID_SPELLING.test(text)
  if (keyType === 'uuid') return isUuid
  const takesAnyText = keyType === 'text' || keyType === 'composite'
  return /^\d+$/.test(text) || (takesAnyText && isUuid)
}

/** The hyphenated, lower-case form PostgreSQL writes 32 hex digits of a UUID in. */
const hyphenated = (hex: string): string =>
  [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')

/**
 * `recordId` in every form a key of `table` naming the same record is stored
 * in, so it can be compared with a stored key as text: a serial key without
 * its leading zeros (`01` is record 1), a `uuid` key in lower case, hyphenated
 * and as the 32 hex digits an earlier engine wrote on SQLite. A key compared
 * character by character (`text`, a composite key, a table's own `id` field),
 * and an id that could name no record of `table` ({@link isRecordKeyShaped}),
 * is returned as written.
 */
export const recordKeySpellings = (
  recordId: string,
  table: RecordKeyShape,
  scopeTables: readonly string[] | undefined
): readonly string[] => {
  const keyType = effectiveKeyType(table, scopeTables)
  const asWritten =
    keyType === 'text' ||
    keyType === 'composite' ||
    table.fields?.some((field) => field.name === 'id') === true ||
    !isRecordKeyShaped(recordId, table, scopeTables)
  if (asWritten) return [recordId]
  if (keyType !== 'uuid') return [BigInt(recordId).toString()]
  const hex = recordId.replace(/[{}-]/g, '').toLowerCase()
  return [hyphenated(hex), hex]
}
