/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The synthetic app `Library Entry Validity` decodes each entry inside: the
 * entry plus its requirements, installed as `sovrium library add` would, over
 * stand-ins for what the operator's config is assumed to hold.
 *
 * Its own module because the probe is the part of the gate that grows with the
 * schema (a new reference shape, a field type with a new required key), while
 * the detector's assertions do not.
 */

import { SchemaAST } from 'effect'
import * as fieldTypeSchemas from '@/domain/models/app/tables/fields/field-types'
import { entryForms } from '@/library/manifest/define'
import type {
  LibraryCatalogueApi,
  LibraryEntry,
  LibraryParamValue,
  ResolvedExpectedTable,
} from '@/library/manifest/define'

const CHECK = 'check-library-entries'

export type CatalogueHelpers = Pick<
  LibraryCatalogueApi,
  'LIBRARY_KINDS' | 'LIBRARY_TARGET_KEY' | 'libraryEntryId' | 'expectedTables'
>

/** The `$env.` grammar the runtime resolves (`ENV_VAR_PATTERN` in `automations/template.ts`). */
export const ENV_READ = /\$env\.(\w+)/g

/** Every string in a value, with the key it sits under. */
export const stringsOf = (
  value: unknown,
  key = ''
): readonly { readonly key: string; readonly value: string }[] => {
  if (typeof value === 'string') return [{ key, value }]
  if (Array.isArray(value)) return value.flatMap((item) => stringsOf(item, key))
  if (value !== null && typeof value === 'object')
    return Object.entries(value).flatMap(([childKey, child]) => stringsOf(child, childKey))
  return []
}

/** The name every probe app carries. */
const PROBE_APP = 'library-probe'

/** A value for a required parameter that has no default. */
const placeholderFor = (param: LibraryEntry['params'][number]): LibraryParamValue =>
  param.type === 'number' ? 1 : PROBE_APP

/** The parameters `add` would resolve with no `--set`, plus placeholders for required ones. */
export const probeParams = (
  entry: LibraryEntry
): Readonly<Record<string, LibraryParamValue | undefined>> =>
  Object.fromEntries(
    entry.params.map((param) => [
      param.name,
      param.default ?? (param.required === true ? placeholderFor(param) : undefined),
    ])
  )

type ConfigItem = Readonly<Record<string, unknown>>

/** The id and name of the stand-in table a form stand-in submits to. */
const FORM_TABLE = 'library_probe_submissions'

/** Keys every field carries, which the stand-in writes for every type. */
const BASE_FIELD_KEYS: ReadonlySet<string> = new Set(['id', 'name', 'type'])

/**
 * The keys each field type's schema REQUIRES beyond `id`, `name` and `type`,
 * read off the field-type barrels — the same struct ASTs `AppSchema` decodes
 * through, so a type that gains a required key appears here with no edit.
 * Derived, never listed: a hand-written list is the drift this gate exists to
 * catch, one level down.
 */
const REQUIRED_FIELD_KEYS: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries(fieldTypeSchemas).flatMap(([exportName, value]) => {
    const signatures = (
      value as {
        readonly ast?: {
          readonly propertySignatures?: readonly {
            readonly name: PropertyKey
            readonly type: SchemaAST.AST
          }[]
        }
      }
    )?.ast?.propertySignatures
    if (!exportName.endsWith('FieldSchema') || !Array.isArray(signatures)) return []
    const literal = (
      signatures.find((signature) => signature.name === 'type')?.type as
        { readonly literal?: unknown } | undefined
    )?.literal
    if (typeof literal !== 'string') return []
    const required = signatures
      .filter((signature) => !SchemaAST.isOptional(signature.type))
      .map((signature) => String(signature.name))
      .filter((key) => !BASE_FIELD_KEYS.has(key))
    return [[literal, required] as const]
  })
)

/**
 * The minimal value the probe writes for a required field key. A table stand-in
 * is the operator's table as the entry DECLARES it — the declared type is what
 * the manual and `library add`'s refusal show — so the probe completes the
 * declaration with the smallest valid value rather than rewriting it.
 * `relatedTable` points at the table holding the field: always defined, and a
 * self-relation decodes.
 */
const REQUIRED_KEY_STAND_INS: Readonly<
  Record<string, (fieldType: string, table: string) => unknown>
> = {
  currency: () => 'EUR',
  options: (fieldType) =>
    fieldType === 'status' ? [{ value: 'open', color: '#94A3B8' }] : ['Option'],
  relatedTable: (_fieldType, table) => table,
  relationType: () => 'many-to-one',
}

/**
 * The required keys of a declared field, filled with their stand-in values.
 * A required key with no stand-in THROWS: the probe cannot model that type,
 * which is a broken instrument (the fix is a row in
 * {@link REQUIRED_KEY_STAND_INS}), never a finding against the entry. An
 * unknown type gets nothing and fails the decode, which names it.
 */
const requiredKeysFor = (fieldType: string, table: string): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    (REQUIRED_FIELD_KEYS.get(fieldType) ?? []).map((key) => {
      const standIn = REQUIRED_KEY_STAND_INS[key]
      if (standIn === undefined)
        throw new Error(
          `${CHECK}: a declared \`${fieldType}\` field requires \`${key}\`, which the probe has no stand-in for — add one to REQUIRED_KEY_STAND_INS in scripts/drift/check-library-entries.ts.`
        )
      return [key, standIn(fieldType, table)]
    })
  )

/**
 * What an installed fragment may reference in the OPERATOR's config, stood in
 * for so the probe can decode. Two shapes:
 *
 * - **Declared tables.** An entry that binds to the operator's own data — a
 *   data-bound block, a record-triggered recipe — declares it in `tables`, and
 *   the probe defines each one, named as this install names it
 *   (`expectedTables`), with the declared fields. An entry that reads a table
 *   WITHOUT declaring it fails the decode here, which is the point: `library
 *   add` checks the operator's config against that same declaration, so an
 *   undeclared read would pass the install and fail the config.
 * - **Forms.** A recipe whose trigger is a form names a form the operator
 *   already has; the probe defines it over one more stand-in table.
 * - **Views on a declared table.** A block that reads `{ table, view }` reads a
 *   view the operator declares under that table's `views` (the entry's notes
 *   say so; a table declaration names fields, not views). The probe defines
 *   each such view on a table the entry DECLARED — only there, so a view over
 *   an undeclared table still fails on the table.
 *
 * A new reference shape the probe does not stand in for fails the decode —
 * loud — and the fix is a new stand-in here, never a skipped entry.
 */
/** Every `{ table, view }` read in a value, as `[table, view]` pairs. */
const viewReadsOf = (value: unknown): readonly (readonly [string, string])[] => {
  if (Array.isArray(value)) return value.flatMap(viewReadsOf)
  if (value === null || typeof value !== 'object') return []
  const item = value as ConfigItem
  const own =
    typeof item['table'] === 'string' && typeof item['view'] === 'string'
      ? [[item['table'], item['view']] as const]
      : []
  return [...own, ...Object.values(item).flatMap(viewReadsOf)]
}

const standInsFor = (
  automations: readonly ConfigItem[],
  declared: readonly ResolvedExpectedTable[],
  fragments: readonly ConfigItem[]
): Readonly<Record<string, unknown>> => {
  const viewReads = viewReadsOf(fragments)
  const viewsOn = (table: string): readonly string[] => [
    ...new Set(viewReads.filter(([read]) => read === table).map(([, view]) => view)),
  ]
  const forms = automations.flatMap((automation) => {
    const trigger = automation['trigger'] as ConfigItem | undefined
    return trigger?.['type'] === 'form' && typeof trigger['form'] === 'string'
      ? [trigger['form']]
      : []
  })
  // Two entries of one install may expect the same table: one definition,
  // holding the union of the fields they read.
  const merged = [...new Set(declared.map((table) => table.table))].map((table) => {
    const fields = declared
      .filter((candidate) => candidate.table === table)
      .flatMap((candidate) => candidate.fields)
    const byName = new Map(fields.map((field) => [field.name, field.type]))
    return { table, fields: [...byName.entries()] }
  })
  const formTable =
    forms.length === 0
      ? []
      : [{ table: FORM_TABLE, fields: [['email', 'email'] as const] as const }]
  const tables = [...formTable, ...merged.filter((table) => table.table !== FORM_TABLE)].map(
    (table, index) => ({
      id: index + 1,
      name: table.table,
      fields: table.fields.map(([name, type], fieldIndex) => ({
        id: fieldIndex + 1,
        name,
        type,
        ...requiredKeysFor(type, table.table),
      })),
      ...(viewsOn(table.table).length === 0
        ? {}
        : { views: viewsOn(table.table).map((view) => ({ id: view, name: view })) }),
    })
  )
  return {
    ...(tables.length === 0 ? {} : { tables }),
    ...(forms.length === 0
      ? {}
      : {
          forms: [...new Set(forms)].map((name, index) => ({
            id: index + 1,
            name,
            title: name,
            submitTo: { table: FORM_TABLE },
            fields: [{ kind: 'table-field', column: 'email' }],
          })),
        }),
  }
}

/** The entry plus everything it requires, as `add` would install them. */
export const probeApp = (
  catalogue: CatalogueHelpers,
  entry: LibraryEntry,
  entries: readonly LibraryEntry[]
): Readonly<Record<string, unknown>> => {
  const required = entry.requires.flatMap((id) => {
    const found = entries.find((candidate) => catalogue.libraryEntryId(candidate) === id)
    return found === undefined ? [] : [found]
  })
  const installed = [...required, entry]
  const installs = installed.map((item) => ({
    key: catalogue.LIBRARY_TARGET_KEY[item.kind],
    fragment: item.build({ name: item.slug, params: probeParams(item) }) as ConfigItem,
  }))
  const declared = installed.flatMap((item) => catalogue.expectedTables(item, probeParams(item)))
  const byKey = (key: string): readonly ConfigItem[] =>
    installs.filter((install) => install.key === key).map((install) => install.fragment)
  const keys = [...new Set(installs.map((install) => install.key))]
  // `app.env`: an undeclared `$env.X` fails the decode, and `add` refuses until
  // the entry's variables and its requirements' are declared — so the probe
  // declares that same set. It also declares every variable the installed
  // fragments READ: a read the entry's `env` does not list is the `env-unlisted`
  // rule's finding, reported once there, not a second time as `decodes`.
  const envKeys = [
    ...new Set([
      ...installed.flatMap((item) => item.env),
      ...installs.flatMap(({ fragment }) =>
        stringsOf(fragment).flatMap(({ value }) =>
          [...value.matchAll(ENV_READ)].map((match) => match[1] ?? '')
        )
      ),
    ]),
  ].filter((key) => key !== '')
  // A block that places a form with `formRef` ships that form beside its
  // component, and `add` installs it into `forms:` with the next free id — so
  // the probe does the same, after any stand-in form a recipe's trigger names.
  const standIns = standInsFor(
    byKey('automations'),
    declared,
    installs.map((install) => install.fragment)
  )
  const standInForms = (standIns['forms'] as readonly unknown[] | undefined) ?? []
  const shippedForms = installed
    .flatMap((item) => entryForms(item, { name: item.slug, params: probeParams(item) }))
    .map((form, index) => ({ id: standInForms.length + index + 1, ...form }))
  return {
    name: PROBE_APP,
    ...(envKeys.length === 0 ? {} : { env: envKeys.map((key) => ({ key })) }),
    ...standIns,
    ...(shippedForms.length === 0 ? {} : { forms: [...standInForms, ...shippedForms] }),
    ...Object.fromEntries(keys.map((key) => [key, byKey(key)])),
  }
}
