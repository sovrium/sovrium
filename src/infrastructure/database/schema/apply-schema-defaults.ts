/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { withEffectivePrimaryKey } from '@/domain/models/app/tables/record-id-service'
import { recordLanguageOrder } from '@/domain/models/app/tables/translatable-field-service'
import { stampAiStatusKeys } from '../generators/ai-field-triggers'
import {
  isBtreeUniqueField,
  isLiveUniqueField,
  liveUniqueIndexName,
  LIVE_ROWS_PREDICATE,
  REFERENCED_KEY_COLUMNS,
  tableConstraintPrefix,
  type TableWithReferencedKeys,
} from '../sql/sql-key-constraints'
import { stampOrganizationColumn } from '../sql/sql-organization-column'
import { stampPostgresColumnTypes } from '../sql/sql-postgres-column-types'
import {
  SHARED_UNIQUE_NAME_COLUMNS,
  type TableWithSharedUniqueNames,
} from '../sql/sql-shared-unique-names'
import { stampRecordLanguages } from '../sql/sql-translatable-columns'
import {
  ACROSS_ORGANIZATIONS_COLUMNS,
  UNIQUE_INDEXES,
  type TableWithAcrossColumns,
  type TableWithUniqueIndexes,
} from '../sql/sql-unique-indexes'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/**
 * [internal ref] (file-uploads): Upgrade single-attachment columns referenced by
 * any top-level form to storeMetadata true so the column type becomes
 * JSONB (via mapFieldTypeToPostgres special case). This makes the column
 * accept the canonical url/name/size/mimeType payload the form submit
 * pipeline writes, without forcing schema authors to repeat
 * storeMetadata true on every column they expose through a form.
 *
 * The set key is tableName::columnName so an attachment column on one
 * table is not auto-upgraded just because another table happens to have
 * the same column name.
 *
 * Also resolved INTO the schema snapshot (`migration-audit-trail.ts`): a form
 * that starts referencing an attachment column changes how that column is
 * stored, so it must change the checksum too, or a form-only deploy would take
 * the fast path and the column would stay `VARCHAR` while the form writes
 * metadata objects into it. For an app with no such form the upgrade is a
 * no-op, so its checksum — and every snapshot an older binary wrote — is
 * unchanged.
 */
export const upgradeFormReferencedAttachments = (
  tables: readonly Table[],
  app: Readonly<App>
): readonly Table[] => {
  const referenced = new Set<string>(
    (app.forms ?? []).flatMap((form) => {
      const tableName = form.submitTo.table
      if (typeof tableName !== 'string') return []
      return form.fields
        .filter(
          (f): f is typeof f & { readonly kind: 'table-field'; readonly column: string } =>
            f.kind === 'table-field'
        )
        .map((f) => tableName + '::' + f.column)
    })
  )
  if (referenced.size === 0) return tables
  return tables.map((t) => {
    const fields = t.fields.map((f) => {
      if (f.type !== 'single-attachment') return f
      if (!referenced.has(t.name + '::' + f.name)) return f
      const hasFlag =
        'storeMetadata' in f && (f as { storeMetadata?: boolean }).storeMetadata === true
      if (hasFlag) return f
      return { ...f, storeMetadata: true } as typeof f
    })
    return { ...t, fields } as Table
  })
}

/** The column lists the `foreignKeys` entries reference, by referenced config table name. */
type ReferencedKeys = ReadonlyMap<string, readonly (readonly string[])[]>

const referencedKeysOf = (tables: readonly Table[]): ReferencedKeys => {
  const entries = tables.flatMap((t) => t.foreignKeys ?? [])
  const grouped = Map.groupBy(entries, (entry) => entry.referencedTable)
  return new Map(
    [...grouped].map(([name, keys]) => [name, keys.map((key) => key.referencedFields)])
  )
}

/** Whether a `foreignKeys` entry references exactly `columns` of `tableName`, in any order. */
const isReferencedKey = (
  references: ReferencedKeys,
  tableName: string,
  columns: readonly string[]
): boolean =>
  (references.get(tableName) ?? []).some(
    (key) => key.length === columns.length && key.every((column) => columns.includes(column))
  )

/**
 * Mark on each table the unique columns a `foreignKeys` entry references on
 * their own (`REFERENCED_KEY_COLUMNS`): such a field keeps a table-level
 * `UNIQUE` over every row instead of the live-rows index, because neither engine
 * accepts a reference to a partial index.
 */
const markReferencedKeyColumns = (
  tables: readonly Table[],
  references: ReferencedKeys
): readonly Table[] =>
  tables.map((t) => {
    const columns = (references.get(t.name) ?? []).flatMap((key) =>
      key.length === 1 && key[0] !== undefined ? [key[0]] : []
    )
    if (columns.length === 0) return t
    const marked: TableWithReferencedKeys = { ...t, [REFERENCED_KEY_COLUMNS]: columns }
    return marked
  })

/** One top-level `unique` entry as the normalization reads it. */
interface UniqueEntry {
  readonly fields: ReadonlyArray<string>
  readonly where?: string | undefined
  readonly name?: string | undefined
  readonly across?: string | undefined
}

/**
 * The condition of the unique index an entry becomes: live records only
 * (`WHERE deleted_at IS NULL`) unless a `foreignKeys` entry references those
 * columns, joined with the entry's own `where`.
 */
const uniqueIndexCondition = (
  entry: UniqueEntry,
  referenced: boolean
): { readonly where?: string } => {
  const own = entry.where === undefined ? undefined : `(${entry.where})`
  const live = referenced ? undefined : LIVE_ROWS_PREDICATE
  const where = [live, own].filter((part): part is string => part !== undefined).join(' AND ')
  return where === '' ? {} : { where }
}

/**
 * the pages access publishing requirement (slug-management): Normalize the table-
 * level `unique: [{ fields: [...] }]` rules into what constraint-sync and
 * index-sync build:
 *
 *   - single-field entry with neither `where` nor `name` → set
 *     `field.unique = true` on the matching field (idempotent — leaves an
 *     already-unique field alone).
 *   - any other entry → a unique btree index, listed on the table under
 *     {@link UNIQUE_INDEXES} (an engine-internal key, no option of the app
 *     schema), under its `name`, else a deterministic one (`uq_<table>_<f1>_<f2>__<i>`, the
 *     table sanitized), over live records only (`WHERE deleted_at IS NULL`),
 *     like a single-field `unique` — unless a `foreignKeys` entry references
 *     those columns: a reference needs a key unique over every row, so that
 *     index keeps no live-rows condition. An entry's `where` joins the
 *     condition, so the rule holds among the live records meeting it.
 *   - a rule saying `across` holds over every organisation of the app; any
 *     other holds inside each one (`organizationKeyOf`).
 *
 * Unknown field names are silently dropped — they would have failed
 * upstream Effect Schema validation if the author meant a real column.
 */
const normalizeTopLevelUnique = (
  tables: readonly Table[],
  references: ReferencedKeys
): readonly Table[] =>
  tables.map((t) => {
    const uniqueGroups = (t as Table & { readonly unique?: ReadonlyArray<UniqueEntry> }).unique
    if (!uniqueGroups || uniqueGroups.length === 0) return t

    const knownFieldNames = new Set(t.fields.map((f) => f.name))
    const groups = uniqueGroups.filter((g) => g.fields.every((name) => knownFieldNames.has(name)))
    if (groups.length === 0) return t

    const isFieldUnique = (g: UniqueEntry): boolean =>
      g.fields.length === 1 && g.where === undefined && g.name === undefined
    const singleFieldNames = new Set(groups.filter(isFieldUnique).map((g) => g.fields[0]!))
    const newFields = t.fields.map((f) =>
      singleFieldNames.has(f.name) && !('unique' in f && f.unique)
        ? ({ ...f, unique: true } as typeof f)
        : f
    )

    const acrossFields = groups
      .filter((g) => isFieldUnique(g) && g.across !== undefined)
      .map((g) => g.fields[0]!)
    const indexGroups = groups.filter((g) => !isFieldUnique(g))
    const compositeIndexes = indexGroups.map((g, idx) => ({
      // A key a `foreignKeys` entry references is unique over every row.
      across: g.across !== undefined || isReferencedKey(references, t.name, g.fields),
      name: g.name ?? `uq_${sanitizeTableName(t.name)}_${g.fields.join('_')}__${idx}`.slice(0, 60),
      fields: g.fields,
      ...uniqueIndexCondition(g, isReferencedKey(references, t.name, g.fields)),
    }))
    const normalized: TableWithUniqueIndexes & TableWithAcrossColumns = {
      ...t,
      fields: newFields,
      ...(acrossFields.length === 0 ? {} : { [ACROSS_ORGANIZATIONS_COLUMNS]: acrossFields }),
      ...(compositeIndexes.length === 0 ? {} : { [UNIQUE_INDEXES]: compositeIndexes }),
    }
    return normalized
  })

/**
 * The uniqueness half of {@link applySchemaDefaults}: top-level `unique` sugar
 * flattened, and the keys a `foreignKeys` entry references marked. Exported for
 * the boot fast path, which compares the catalog with the config's tables
 * before any other default applies, and must read uniqueness exactly as the
 * migration writes it — or a top-level `unique` read as no uniqueness at all,
 * and the boot took the full migration every time.
 */
export const applyUniqueDefaults = (tables: readonly Table[]): readonly Table[] => {
  const references = referencedKeysOf(tables)
  return markSharedUniqueNames(
    markReferencedKeyColumns(normalizeTopLevelUnique(tables, references), references)
  )
}

/**
 * The index name each single-field uniqueness of `table` derives, with whether
 * it is a live-rows index (renameable) or a table-level constraint's.
 */
const uniqueNamesOf = (
  table: Table
): readonly { readonly field: string; readonly name: string; readonly live: boolean }[] =>
  table.fields.filter(isBtreeUniqueField).map((field) => {
    const live = isLiveUniqueField(table)(field)
    const name = live
      ? liveUniqueIndexName(table.name, field.name)
      : `${tableConstraintPrefix(table.name)}_${field.name}_key`
    return { field: field.name, name, live }
  })

/**
 * Mark on each table the live-unique fields whose `<table>_<field>_key` another
 * (table, field) pair of the app derives too (`SHARED_UNIQUE_NAME_COLUMNS`):
 * such a field is built under `<table>__<field>_key`, so each of the two holds
 * an index of its own whatever order the tables are declared or were built in.
 */
const markSharedUniqueNames = (tables: readonly Table[]): readonly Table[] => {
  const derived = tables.flatMap(uniqueNamesOf)
  const counts = Map.groupBy(derived, (entry) => entry.name)
  return tables.map((t) => {
    const columns = uniqueNamesOf(t)
      .filter((entry) => entry.live && (counts.get(entry.name)?.length ?? 0) > 1)
      .map((entry) => entry.field)
    if (columns.length === 0) return t
    const marked: TableWithSharedUniqueNames = { ...t, [SHARED_UNIQUE_NAME_COLUMNS]: columns }
    return marked
  })
}

/**
 * `tables` with the text key a table in `auth.scopeTables` is created with when
 * it declares none (`withEffectivePrimaryKey`). Exported for the boot fast
 * path, whose check of the installed views must compare them with the views
 * the migration writes — over a text key, not the serial key the config
 * literally implies — or every boot read them as stale.
 */
export const withScopeTableKeys = (
  tables: readonly Table[],
  app: Readonly<App>
): readonly Table[] => tables.map((t) => withEffectivePrimaryKey(t, app.auth?.scopeTables))

/**
 * Apply schema-author-friendly defaults to the sorted table list:
 *   - Z-1/Z-2: tables in `auth.scopeTables` get a TEXT primary key when
 *     none was declared, so applications can store portable string IDs
 *     in `user_access.record_ids`.
 * - [internal ref]: form-referenced `single-attachment` columns get
 *     `storeMetadata: true` so the column type becomes JSONB and accepts
 *     the canonical `{ url, name, size, mimeType }` metadata produced by
 *     the form-submit pipeline.
 *   - Pages-002: top-level `unique: [{ fields: [...] }]` flattens into
 *     field-level `unique: true` (single field) or composite unique
 *     indexes so existing migration paths apply without modification.
 *   - A unique key some `foreignKeys` entry references stays unique over
 *     every row, trash included (see {@link markReferencedKeyColumns}).
 */
export const applySchemaDefaults = (
  sortedTables: readonly Table[],
  app: Readonly<App>
): readonly Table[] => {
  const withScopePk = withScopeTableKeys(sortedTables, app)
  const withFormAttachments = upgradeFormReferencedAttachments(withScopePk, app)
  // The app's languages, on each text field, for the translatable-column DDL.
  const withLanguages = stampRecordLanguages(
    withFormAttachments,
    recordLanguageOrder(app.languages)
  )
  // The column types the app's `postgres` block declares, on the fields they name.
  const withColumnTypes = stampPostgresColumnTypes(withLanguages, app.postgres)
  // The key the AI-field triggers record a field's `pending` mark under.
  const withAiKeys = stampAiStatusKeys(applyUniqueDefaults(withColumnTypes), app.name)
  // Which tables hold the records of each organisation, for the column they carry.
  return stampOrganizationColumn(withAiKeys, app)
}
