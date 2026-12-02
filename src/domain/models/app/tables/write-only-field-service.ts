/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Write-only fields — `writeOnly: true` on a `single-line-text` or
 * `long-text` field: a value people and automations WRITE, that no read path
 * returns to any role, the admin included.
 *
 * The read predicate (`isFieldReadableByCaller`) refuses such a field before
 * its admin bypass, so every door built on it drops the value. What is here is
 * the rest: the field lookup itself, and the shapes a stored change takes when
 * it must still be NAMED without being kept (the record history).
 */

/** What a write-only value is recorded as where it is named but not kept. */
export const WRITE_ONLY_MASK = '***'

/** The table shape these helpers read — a decoded table, or a projection of one. */
interface WriteOnlyTable {
  readonly name: string
  readonly fields: ReadonlyArray<{ readonly name: string }>
}

/** Whether a declared field carries `writeOnly: true`. */
export const declaresWriteOnly = (field: object): boolean =>
  'writeOnly' in field && (field as { readonly writeOnly?: unknown }).writeOnly === true

/** The names of the write-only fields `tableName` declares, in declaration order. */
export const writeOnlyFieldNames = (
  app: { readonly tables?: ReadonlyArray<WriteOnlyTable> | undefined },
  tableName: string
): readonly string[] =>
  (app.tables?.find((table) => table.name === tableName)?.fields ?? [])
    .filter(declaresWriteOnly)
    .map((field) => field.name)

/** Whether `fieldName` on `tableName` is declared `writeOnly: true`. */
export const isWriteOnlyField = (
  app: { readonly tables?: ReadonlyArray<WriteOnlyTable> | undefined },
  tableName: string,
  fieldName: string
): boolean => writeOnlyFieldNames(app, tableName).includes(fieldName)

/** Every table of the app with at least one write-only field, mapped to their names. */
export const writeOnlyColumnsOf = (app: {
  readonly tables?: ReadonlyArray<WriteOnlyTable> | undefined
}): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    (app.tables ?? []).flatMap((table) => {
      const names = writeOnlyFieldNames(app, table.name)
      return names.length === 0 ? [] : [[table.name, new Set(names)] as const]
    })
  )

/** Whether a stored value counts as set: anything but `null`, `undefined` and `''`. */
export const isStoredValue = (value: unknown): boolean =>
  value !== null && value !== undefined && value !== ''

type Row = Readonly<Record<string, unknown>>

const maskedSide = (row: Row, columns: ReadonlySet<string>, keep: (name: string) => boolean) =>
  Object.fromEntries(
    Object.entries(row).flatMap(([name, value]) => {
      if (!columns.has(name)) return [[name, value] as const]
      if (!keep(name)) return []
      return [[name, isStoredValue(value) ? WRITE_ONLY_MASK : ''] as const]
    })
  )

/**
 * A record-history change set with its write-only values removed, the change
 * still named. Each write-only column is kept as {@link WRITE_ONLY_MASK} when
 * a value is stored (`''` when not) — on both sides of an update only when
 * the value changed, so an update that left the secret alone does not name
 * it. Neither value is ever kept.
 */
export const maskWriteOnlyChanges = (
  changes: { readonly before?: Row | undefined; readonly after?: Row | undefined },
  columns: ReadonlySet<string> | undefined
): { readonly before?: Row; readonly after?: Row } => {
  const { before, after } = changes
  if (columns === undefined || columns.size === 0) {
    return {
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
    }
  }
  const changed = (name: string): boolean =>
    before === undefined || after === undefined || before[name] !== after[name]
  return {
    ...(before === undefined ? {} : { before: maskedSide(before, columns, changed) }),
    ...(after === undefined ? {} : { after: maskedSide(after, columns, changed) }),
  }
}

/**
 * `row` without the write-only fields of `tableName` — for a copy kept where
 * people read it (a submission ledger, an account export), which keeps none.
 */
export const withoutWriteOnlyValues = (
  app: { readonly tables?: ReadonlyArray<WriteOnlyTable> | undefined },
  tableName: string | undefined,
  row: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const hidden = new Set(tableName === undefined ? [] : writeOnlyFieldNames(app, tableName))
  if (hidden.size === 0) return row
  return Object.fromEntries(Object.entries(row).filter(([key]) => !hidden.has(key)))
}

/**
 * `encrypted` on a write-only `long-text` field: `migrating` encrypts
 * every new write while a value stored earlier in plain text still reads, `true`
 * refuses such a value.
 */
export type EncryptionMode = 'migrating' | true

/** The ids an envelope is bound to: its table's and its field's, as written in the config. */
export interface EnvelopeBinding {
  readonly tableId: string
  readonly fieldId: string
}

/**
 * How one write-only column is stored: its `encrypted` mode (`undefined` when
 * it stores plain text) and the ids its envelope is bound to.
 */
export interface WriteOnlyColumnStorage extends EnvelopeBinding {
  readonly encrypted: EncryptionMode | undefined
}

/**
 * Write-only columns of one table, by column name, with how each is stored.
 *
 * Every builder that writes a row takes one as a REQUIRED argument: an empty
 * map is a statement that the table encrypts nothing, never a default a caller
 * fell back on by forgetting.
 */
export type EncryptedColumns = ReadonlyMap<string, WriteOnlyColumnStorage>

/** A table that encrypts nothing — the explicit argument for a write with no config in reach. */
export const NO_ENCRYPTED_COLUMNS: EncryptedColumns = new Map()

/** The `encrypted` mode a declared field carries, or `undefined`. */
export const declaredEncryption = (field: object): EncryptionMode | undefined => {
  const value =
    'encrypted' in field ? (field as { readonly encrypted?: unknown }).encrypted : undefined
  return value === 'migrating' || value === true ? value : undefined
}

/** The table shape the storage helpers read: its id, and each field's id. */
interface StoredTable {
  readonly id?: unknown
  readonly name: string
  readonly fields: ReadonlyArray<{ readonly name: string; readonly id?: unknown }>
}

/**
 * Every write-only field of `tableName`, with how it is stored. A field without
 * `encrypted` is listed too: a well-formed envelope found in it still decrypts
 * ([internal ref] D5), so a configuration rolled back without the flag never hands
 * ciphertext to a reader.
 */
export const writeOnlyStorageOf = (
  app: { readonly tables?: ReadonlyArray<StoredTable> | undefined } | undefined,
  tableName: string
): EncryptedColumns => {
  const table = app?.tables?.find((candidate) => candidate.name === tableName)
  if (table === undefined) return NO_ENCRYPTED_COLUMNS
  return new Map(
    table.fields.filter(declaresWriteOnly).map(
      (field) =>
        [
          field.name,
          {
            encrypted: declaredEncryption(field),
            tableId: String(table.id ?? ''),
            fieldId: String(field.id ?? ''),
          },
        ] as const
    )
  )
}

/** The write-only fields of `tableName` that a write must encrypt: those declaring `encrypted`. */
export const encryptedColumnsOf = (
  app: { readonly tables?: ReadonlyArray<StoredTable> | undefined } | undefined,
  tableName: string
): EncryptedColumns =>
  new Map(
    [...writeOnlyStorageOf(app, tableName)].filter(([, column]) => column.encrypted !== undefined)
  )

/**
 * The first encrypted field `fields` writes the mask to, or `undefined`.
 *
 * A client that read `***` and saved the record back would otherwise replace the
 * secret with the mask ([internal ref] D4), so such a write is refused, naming the field.
 */
export const maskWrittenToEncryptedField = (
  columns: EncryptedColumns,
  fields: Readonly<Record<string, unknown>>
): string | undefined =>
  Object.entries(fields).find(
    ([name, value]) => value === WRITE_ONLY_MASK && columns.get(name)?.encrypted !== undefined
  )?.[0]

/** The refusal of a write of the mask to `field`, naming the field and never a value. */
export const maskWriteRefusal = (field: string): string =>
  `Field "${field}" is encrypted: "${WRITE_ONLY_MASK}" is what a read shows in its place, not a value; send the new value, or leave the field out to keep the stored one`

/**
 * The first encrypted field `fields` writes a structure to (an object, a list),
 * or `undefined`. Such a value has no single plaintext to encrypt, so it is
 * refused as a bad request, before the write, rather than by the builder.
 */
export const structureWrittenToEncryptedField = (
  columns: EncryptedColumns,
  fields: Readonly<Record<string, unknown>>
): string | undefined =>
  Object.entries(fields).find(
    ([name, value]) =>
      typeof value === 'object' && value !== null && columns.get(name)?.encrypted !== undefined
  )?.[0]

/** The refusal of a structure written to `field`, naming the field and never a value. */
export const structureWriteRefusal = (field: string): string =>
  `Field "${field}" is encrypted: it takes a text value, not an object or a list`
