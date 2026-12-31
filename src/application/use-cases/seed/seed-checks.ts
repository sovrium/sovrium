/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refusal catalogue.
 *
 * Every function here answers the same question — "is there a reading of this
 * seed data that would produce a green run and wrong rows?" — and returns the
 * message that names the file, the row, and what was expected instead.
 *
 * Sovrium's dominant defect class is *well-formed, confident and wrong*, and
 * seeding is unusually exposed to it: the command runs unattended every night
 * on a host nobody is watching, its only signal is an exit code, and every
 * lenient alternative below (skip the unknown file, store the literal text,
 * pick an arbitrary order) exits `0`.
 */

import { findWholeNumberViolations } from '@/domain/models/app/tables/record-write-values-validation'
import { findSeedTable, uniqueFieldNames } from './seed-config'
import { accountEmailsOf, referencesOf } from './seed-values'
import type { SeedTableConfig } from './seed-config'
import type { SeedValue } from './seed-values'

/** One seed file after parsing, before validation. */
export interface LoadedSeedFile {
  /** Basename, e.g. `companies.yaml` — what the operator sees in an error. */
  readonly fileName: string
  readonly table: string
  readonly mergeOn: readonly string[] | undefined
  /**
   * What the rows it creates are noted as, for `sovrium seed --remove`: sample
   * records, or settings of the app. Absent for a person's own data.
   */
  readonly noteAs?: 'record' | 'setting'
  readonly records: readonly LoadedSeedRecord[]
}

/** One row as read from a seed file. */
export interface LoadedSeedRecord {
  readonly key: string
  readonly fields: Readonly<Record<string, unknown>>
}

/** A row whose values have been classified but whose links are still symbolic. */
export interface PlannedSeedRecord {
  readonly key: string
  readonly fields: Readonly<Record<string, SeedValue>>
}

/** A table ready to write, with its merge key and link fields resolved. */
export interface PlannedSeedTable {
  readonly name: string
  readonly fileName: string
  readonly records: readonly PlannedSeedRecord[]
  /**
   * Columns `--mode upsert` matches on. A table no upsert merges carries its
   * file's declared `mergeOn` (or none): only a database lookup for a
   * reference into it reads them.
   */
  readonly mergeOn: readonly string[]
  /** `many-to-many` fields this seed data actually writes to. */
  readonly manyToManyFields: readonly string[]
  /** False when `--table` excluded it; still loaded, so its keys stay resolvable. */
  readonly inScope: boolean
  /** What each row the run creates is noted as, if anything (see `LoadedSeedFile`). */
  readonly noteAs?: 'record' | 'setting'
}

const list = (values: readonly string[]): string => values.toSorted().join(', ')

/**
 * A seed file naming a table the config does not declare.
 *
 * Skipping it and exiting `0` is how a renamed table silently stops being
 * seeded — the file keeps sitting in the repository, reviewed and never run.
 */
export const checkUnknownTables = (
  files: readonly LoadedSeedFile[],
  tables: readonly SeedTableConfig[]
): readonly string[] =>
  files
    .filter((file) => findSeedTable(tables, file.table) === undefined)
    .map(
      (file) =>
        `${file.fileName}: no table named "${file.table}" in the config. ` +
        `Tables declared: ${list(tables.map((table) => table.name))}.`
    )

/**
 * `--table X` where no `X` seed file exists.
 *
 * Exiting `0` on an empty selection is the failure mode that makes a broken
 * nightly reset invisible for weeks: the unit is green and the demo is empty.
 */
export const checkRequestedTables = (
  requested: readonly string[],
  files: readonly LoadedSeedFile[]
): readonly string[] => {
  const available = files.map((file) => file.table)
  return requested
    .filter((name) => !available.includes(name))
    .map(
      (name) =>
        `--table ${name}: no seed file for "${name}". ` +
        `Seed files found for: ${list(available)}.`
    )
}

/**
 * Two rows competing for one natural key.
 *
 * Last-one-wins would make every `@table.key` pointing at it a coin flip
 * between two different rows, decided by file order.
 */
export const checkDuplicateKeys = (files: readonly LoadedSeedFile[]): readonly string[] =>
  files.flatMap((file) => {
    const keys = file.records.map((record) => record.key)
    return [...new Set(keys)]
      .filter((key) => keys.filter((candidate) => candidate === key).length > 1)
      .map((key) => `${file.fileName}: duplicate key "${key}". Each key must name one row.`)
  })

/**
 * The system columns a seed file may set, beside the table's declared fields.
 *
 * `created_at` alone: importing rows from another system must be able to keep
 * the date they were really created. It is written on insert only (the upsert
 * update path drops it), so a seed can never rewrite a row's history.
 * `updated_at` and `deleted_at` stay engine-owned — deliberately NOT every
 * system field name.
 */
export const SEEDABLE_SYSTEM_COLUMNS: readonly string[] = ['created_at']

/**
 * A seed field the table does not declare.
 *
 * Letting it reach the driver instead reports `column "revenue" does not
 * exist`, which names a column rather than the file that wrote it.
 */
export const checkUndeclaredFields = (
  files: readonly LoadedSeedFile[],
  tables: readonly SeedTableConfig[]
): readonly string[] =>
  files.flatMap((file) => {
    const table = findSeedTable(tables, file.table)
    if (!table) return []
    const declared = table.fields.map((field) => field.name)
    return file.records.flatMap((record) =>
      Object.keys(record.fields)
        .filter((name) => !declared.includes(name) && !SEEDABLE_SYSTEM_COLUMNS.includes(name))
        .map(
          (name) =>
            `${file.fileName} (key "${record.key}"): "${file.table}" declares no field ` +
            `"${name}". Fields declared: ${list(declared)}.`
        )
    )
  })

/**
 * A seed value its column cannot hold as a number: a fraction for a
 * whole-number column, or a duration that is neither whole seconds nor clock
 * text. The write roads refuse it with the same sentence;
 * storing it instead keeps the fraction on SQLite and rounds it on
 * PostgreSQL, a green run with a wrong row. Named by file, row, field and the
 * value written, so the operator can find it in the file.
 */
export const checkNumberValues = (
  files: readonly LoadedSeedFile[],
  tables: readonly SeedTableConfig[]
): readonly string[] =>
  files.flatMap((file) => {
    const fields = findSeedTable(tables, file.table)?.fields ?? []
    return file.records.flatMap((record) =>
      findWholeNumberViolations(fields, record.fields).map(
        (violation) =>
          `${file.fileName} (key "${record.key}"): ${violation.message}, ` +
          `not ${JSON.stringify(record.fields[violation.field])}.`
      )
    )
  })

/**
 * A `@table.key` naming a key its target file does not contain.
 *
 * Storing the literal text in an integer foreign key fails at the driver,
 * pointing at a column instead of at the misspelling. A target table with no
 * seed file at all is NOT an error here: the row may already exist in the
 * database (a table added to a template later references parents seeded
 * months ago), so that case is resolved — or refused — at write time.
 */
export const checkReferenceTargets = (planned: readonly PlannedSeedTable[]): readonly string[] => {
  const keysByTable = new Map(
    planned.map((table) => [table.name, new Set(table.records.map((record) => record.key))])
  )
  return planned.flatMap((table) =>
    table.records.flatMap((record) =>
      Object.values(record.fields)
        .flatMap(referencesOf)
        .filter((ref) => keysByTable.has(ref.table) && !keysByTable.get(ref.table)?.has(ref.key))
        .map(
          (ref) =>
            `${table.fileName} (key "${record.key}"): no row keyed "${ref.key}" in ` +
            `"${ref.table}". Keys available: ` +
            `${list([...(keysByTable.get(ref.table) ?? [])])}.`
        )
    )
  )
}

/** One `@user:<email>` in the seed data, with where it was written. */
export interface SeedAccountReference {
  readonly fileName: string
  readonly key: string
  readonly field: string
  readonly email: string
}

/** Every `@user:<email>` the in-scope seed rows name, in file order. */
export const collectAccountReferences = (
  planned: readonly PlannedSeedTable[]
): readonly SeedAccountReference[] =>
  planned
    .filter((table) => table.inScope)
    .flatMap((table) =>
      table.records.flatMap((record) =>
        Object.entries(record.fields).flatMap(([field, value]) =>
          accountEmailsOf(value).map((email) => ({
            fileName: table.fileName,
            key: record.key,
            field,
            email,
          }))
        )
      )
    )

/**
 * A `@user:<email>` naming no account.
 *
 * `known` holds every email that will have an account by the time rows are
 * written — the ones already in the database and the ones `seed/users.yaml`
 * creates — lower-cased, because sign-in treats an email case-insensitively.
 * Writing `NULL` instead would seed a record with no owner and exit `0`, which
 * is how a misspelt email in a template ships an ownerless demo.
 */
export const checkAccountReferences = (
  references: readonly SeedAccountReference[],
  known: ReadonlySet<string>
): readonly string[] =>
  references
    .filter((reference) => !known.has(reference.email.toLowerCase()))
    .map(
      (reference) =>
        `${reference.fileName} (key "${reference.key}"): field "${reference.field}" names ` +
        `@user:${reference.email}, but no account has the email "${reference.email}". ` +
        `Create it with sovrium admin create, or list it in seed/users.yaml.`
    )

const isEmptyValue = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

/**
 * The merge key, unless a record leaves one of its columns empty: such a
 * record matches no row it could update, and the write would refuse it with
 * no name attached, so it is refused here, dry run included.
 */
const mergeKeysFilled = (
  file: LoadedSeedFile,
  mergeOn: readonly string[],
  source: string
):
  | { readonly ok: true; readonly mergeOn: readonly string[] }
  | { readonly ok: false; readonly error: string } => {
  const empties = file.records.flatMap((record) =>
    mergeOn
      .filter((field) => isEmptyValue(record.fields[field]))
      .map((field) => ({ key: record.key, field }))
  )
  const [first] = empties
  if (first === undefined) return { ok: true, mergeOn }
  const more = empties.length > 1 ? ` (${empties.length - 1} more record(s) too)` : ''
  return {
    ok: false,
    error:
      `${file.fileName} (key "${first.key}"): field "${first.field}" is empty, but ` +
      `--mode upsert matches rows on ${list(mergeOn.map((name) => `"${name}"`))} ` +
      `(${source})${more}. Fill it, or ${file.mergeOn === undefined ? 'declare' : 'change'} ` +
      `mergeOn in ${file.fileName}.`,
  }
}

/**
 * Resolve the columns `--mode upsert` matches on: the file's `mergeOn`, else
 * the table's single `unique: true` field.
 *
 * Zero candidates, or more than one, is refused rather than guessed. Degrading
 * to create duplicates the whole data set on the second run — the exact
 * property the nightly reset depends on — and guessing a column silently
 * overwrites unrelated rows, which is not a failure anyone notices in time.
 */
export const resolveMergeOn = (
  file: LoadedSeedFile,
  table: SeedTableConfig
):
  | { readonly ok: true; readonly mergeOn: readonly string[] }
  | { readonly ok: false; readonly error: string } => {
  const declared = table.fields.map((field) => field.name)
  if (file.mergeOn !== undefined) {
    const unknown = file.mergeOn.filter((name) => !declared.includes(name))
    return unknown.length === 0
      ? mergeKeysFilled(file, file.mergeOn, `the file's mergeOn`)
      : {
          ok: false,
          error:
            `${file.fileName}: mergeOn names ${list(unknown)}, which "${table.name}" ` +
            `does not declare. Fields declared: ${list(declared)}.`,
        }
  }

  const unique = uniqueFieldNames(table)
  return unique.length === 1 && unique[0] !== undefined
    ? mergeKeysFilled(file, [unique[0]], `the table's only unique field`)
    : {
        ok: false,
        error:
          `${table.name}: --mode upsert needs a merge key. Declare mergeOn in ` +
          `${file.fileName}, or give "${table.name}" exactly one unique: true field ` +
          `(it has ${unique.length}).`,
      }
}
