/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The checks of `tables[].dataProtection` and `permissions.export` that read
 * the rest of the app, run by `sovrium validate` and the boot:
 *
 *  - a covered field exists and is a text field (a rule over a number or an
 *    attachment would recognise nothing, silently);
 *  - every role `revealTo` names is declared (a typo would reveal to nobody);
 *  - `export` is no wider than `read`: it names who among the readers may take
 *    the records out in bulk, and can never let in someone `read` keeps out;
 *  - nothing compares or shows a masked field's stored text for someone else
 *    (`maskedFieldReadRefusal`): a view sorting, grouping or filtering by it, a
 *    formula, lookup, rollup or AI-compute field reading it, a relationship
 *    displaying it, a page data source (a placed template's included) filtering,
 *    sorting or matching a route parameter on it, a collection page keyed,
 *    filtered or scoped by it, and `unique` on it (a refused duplicate says whether a
 *    value exists). Each config node is visited once: linear in its size;
 *  - no page component groups, sorts, labels or searches by a masked field
 *    (`masked-component-key-validation.ts`).
 *
 * The detector, the action and the `revealTo`-on-`block` refusal are the
 * schema's own (`data-protection.ts`).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isGroupReference } from '@/domain/models/app/auth/groups/group-reference'
import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import { BUILT_IN_ROLES } from '@/domain/models/app/auth/roles/role'
import { DATA_PROTECTION_TEXT_TYPES, coveredFieldsOf } from './data-protection-service'
import { isAiComputeFieldType } from './fields/field-types/ai/ai-field-types'
import { formulaInputsOf } from './formula-read-set-service'
import { maskedComponentKeyRefusal, placedTemplateBodies } from './masked-component-key-validation'
import type { DataProtectionRule } from './data-protection'

interface CheckedField {
  readonly name: string
  readonly type: string
  readonly [key: string]: unknown
}

interface CheckedTable {
  readonly name: string
  readonly fields: ReadonlyArray<CheckedField>
  readonly permissions?: { readonly read?: unknown; readonly export?: unknown } | undefined
  readonly dataProtection?: readonly DataProtectionRule[] | undefined
  readonly views?: ReadonlyArray<unknown> | undefined
}

interface CheckedApp {
  readonly auth?: { readonly roles?: ReadonlyArray<{ readonly name: string }> } | undefined
  readonly tables?: ReadonlyArray<CheckedTable> | undefined
  readonly pages?: ReadonlyArray<unknown> | undefined
  readonly components?: ReadonlyArray<unknown> | undefined
}

/** The first covered field of a rule that is missing or holds no free text. */
const ruleFieldRefusal = (table: CheckedTable, rule: DataProtectionRule): string | undefined => {
  // A `block` rule may also name an AI-compute field: the model's output is held to it.
  const refused = (rule.fields ?? []).find(
    (name) =>
      !table.fields.some(
        (field) =>
          field.name === name &&
          (DATA_PROTECTION_TEXT_TYPES.has(field.type) ||
            (rule.action === 'block' && isAiComputeFieldType(field.type)))
      )
  )
  return refused === undefined
    ? undefined
    : `Table "${table.name}": dataProtection rule "${rule.detect}" covers "${refused}", which is not a text field of the table — a rule reads text fields only (${[...DATA_PROTECTION_TEXT_TYPES].join(', ')}).`
}

/** The first role a `revealTo` names that the app does not declare. */
const revealRoleRefusal = (
  table: CheckedTable,
  rule: DataProtectionRule,
  declared: ReadonlySet<string>
): string | undefined => {
  if (rule.action !== 'mask') return undefined
  const refused = (rule.revealTo ?? []).find(
    (role) => !isGroupReference(role) && !declared.has(role)
  )
  return refused === undefined
    ? undefined
    : `Table "${table.name}": dataProtection rule "${rule.detect}" reveals to "${refused}", a role the app does not declare (declared: ${[...declared].join(', ')}).`
}

/** The rung a permission value stands on, from the narrowest to the widest. */
const rungOf = (value: unknown): 'roles' | 'authenticated' | 'all' | undefined => {
  if (value === 'all') return 'all'
  if (value === 'authenticated') return 'authenticated'
  return Array.isArray(value) ? 'roles' : undefined
}

const RUNG_ORDER = { roles: 0, authenticated: 1, all: 2 } as const

/** Who an `export` names that its `read` does not admit, or `undefined` when none. */
const exportWiderThanRead = (table: CheckedTable): string | undefined => {
  const read = table.permissions?.read
  const exported = table.permissions?.export
  const readRung = rungOf(read)
  const exportRung = rungOf(exported)
  if (exportRung === undefined || readRung === undefined) return undefined
  if (RUNG_ORDER[exportRung] > RUNG_ORDER[readRung]) return String(exported)
  if (exportRung !== 'roles' || readRung !== 'roles') return undefined
  const readers = new Set(read as readonly string[])
  return (exported as readonly string[]).find((role) => !isAdminRole(role) && !readers.has(role))
}

/** The refusal of one table's export audience, or `undefined`. */
const exportRefusal = (table: CheckedTable): string | undefined => {
  const wider = exportWiderThanRead(table)
  return wider === undefined
    ? undefined
    : `Table "${table.name}": permissions.export admits "${wider}", whom permissions.read does not — export names who among the readers may take the records out in bulk, and may not be wider than read.`
}

// ---------------------------------------------------------------------------
// Nothing compares or shows a masked field's stored text for someone else
// ---------------------------------------------------------------------------

/** Each table's fields a `mask` rule covers, by table name (lowercased field names). */
const maskedFieldsByTable = (app: CheckedApp): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    (app.tables ?? []).flatMap((table) => {
      const masked = (table.dataProtection ?? [])
        .filter((rule) => rule.action === 'mask')
        .flatMap((rule) => coveredFieldsOf(table, rule))
      return masked.length === 0 ? [] : [[table.name, new Set(masked)] as const]
    })
  )

/** Why the reading is refused, said once for every place. */
const MASKED_READ_REASON =
  'it would compare or show its stored text for readers the mask hides it from. Draw the field itself instead: the mask applies to it per reader.'

const covered = (field: string) => `"${field}", which a mask rule covers`

/** Every field name a view filter tree compares. */
const filterTreeFields = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap(filterTreeFields)
  if (!isRecord(node)) return []
  const own = typeof node['field'] === 'string' ? [node['field']] : []
  return [
    ...own,
    ...Object.entries(node)
      .filter(([key]) => key !== 'field' && key !== 'value')
      .flatMap(([, child]) => filterTreeFields(child)),
  ]
}

/** The field names of a list of `{ field }` entries. */
const entryFields = (entries: unknown): readonly string[] =>
  Array.isArray(entries)
    ? entries.flatMap((entry) =>
        isRecord(entry) && typeof entry['field'] === 'string' ? [entry['field']] : []
      )
    : []

/** A view of the table that sorts, groups or filters by a masked field. */
const viewRefusal = (table: CheckedTable, masked: ReadonlySet<string>): string | undefined =>
  (table.views ?? [])
    .filter(isRecord)
    .flatMap((view) => {
      const name = String(view['id'] ?? view['name'])
      const groupBy = isRecord(view['groupBy']) ? entryFields([view['groupBy']]) : []
      const uses: ReadonlyArray<readonly [string, readonly string[]]> = [
        ['sorts by', entryFields(view['sorts'])],
        ['groups by', groupBy],
        ['filters on', filterTreeFields(view['filters'])],
      ]
      return uses.flatMap(([verb, fields]) =>
        fields
          .filter((field) => masked.has(field))
          .map(
            (field) =>
              `Table "${table.name}": view "${name}" ${verb} ${covered(field)} — ${MASKED_READ_REASON}`
          )
      )
    })
    .at(0)

/**
 * The fields a computed field of a table reads on the same table: a formula's
 * read set, every name in any spelling, directly or through another formula
 * ({@link formulaInputsOf}), in table order.
 */
const ownTableReads = (table: CheckedTable, field: CheckedField): readonly string[] => {
  if (field.type === 'formula') {
    const reads = formulaInputsOf(table, field.name)
    return table.fields.map((candidate) => candidate.name).filter((name) => reads.has(name))
  }
  if (!isAiComputeFieldType(field.type)) return []
  const sources = Array.isArray(field['sourceFields']) ? field['sourceFields'].map(String) : []
  const prompt = typeof field['prompt'] === 'string' ? field['prompt'] : ''
  const templated = [...prompt.matchAll(/\{\{\s*([\w.-]{1,128})\s*\}\}/g)].map(
    (match) => match[1] as string
  )
  return [...sources, ...templated]
}

/** The related field a lookup, a rollup or a relationship's display reads, with its table. */
const relatedRead = (
  table: CheckedTable,
  field: CheckedField
): { readonly table: string; readonly field: string } | undefined => {
  if (field.type === 'relationship') {
    return typeof field['relatedTable'] === 'string' && typeof field['displayField'] === 'string'
      ? { table: field['relatedTable'], field: field['displayField'] }
      : undefined
  }
  if (field.type !== 'lookup' && field.type !== 'rollup') return undefined
  const link = table.fields.find((candidate) => candidate.name === field['relationshipField'])
  return typeof link?.['relatedTable'] === 'string' && typeof field['relatedField'] === 'string'
    ? { table: link['relatedTable'], field: field['relatedField'] }
    : undefined
}

/** A field of the table that reads, displays or makes unique a masked field. */
const fieldRefusal = (
  table: CheckedTable,
  maskedByTable: ReadonlyMap<string, ReadonlySet<string>>
): string | undefined => {
  const own = maskedByTable.get(table.name) ?? new Set<string>()
  const ownLower = new Set([...own].map((name) => name.toLowerCase()))
  return table.fields
    .flatMap((field) => {
      const unique =
        field['unique'] === true && own.has(field.name)
          ? [
              `Table "${table.name}": field "${field.name}" is unique, but a mask rule covers it — a refused duplicate would tell a reader whether a value exists. Remove one of the two.`,
            ]
          : []
      const reads = ownTableReads(table, field)
        .filter((name) => ownLower.has(name.toLowerCase()))
        .map(
          (name) =>
            `Table "${table.name}": field "${field.name}" reads ${covered(name)} — ${MASKED_READ_REASON}`
        )
      const related = relatedRead(table, field)
      const relatedRefusal =
        related !== undefined && maskedByTable.get(related.table)?.has(related.field) === true
          ? [
              `Table "${table.name}": field "${field.name}" reads ${covered(related.field)} on table "${related.table}" — ${MASKED_READ_REASON}`,
            ]
          : []
      return [...unique, ...reads, ...relatedRefusal]
    })
    .at(0)
}

/** Every config node holding a `dataSource` under `node`, each visited once. */
const dataSourcesOf = (node: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  if (Array.isArray(node)) return node.flatMap(dataSourcesOf)
  if (!isRecord(node)) return []
  const own = isRecord(node['dataSource']) ? [node['dataSource']] : []
  return [...own, ...Object.values(node).flatMap(dataSourcesOf)]
}

/** What one reading of a table compares, each use with the fields it names. */
interface TableUses {
  /** How the refusal names the reading: `a data source`, `the collection`. */
  readonly reading: string
  readonly table: unknown
  readonly uses: ReadonlyArray<readonly [string, readonly string[]]>
}

/** A data source's uses: its filter, its sort, and the column its route parameter is matched against. */
const sourceUses = (source: Readonly<Record<string, unknown>>): TableUses => ({
  reading: 'a data source',
  table: source['table'],
  uses: [
    ['filters on', entryFields(source['filter'])],
    ['sorts by', entryFields(source['sort'])],
    [
      'matches its route parameter against',
      typeof source['param'] === 'string' ? [source['param']] : [],
    ],
  ],
})

/**
 * A page collection's uses: the slug field (one, or one per language) its
 * route segment is matched against, its filter, and the field its neighbours
 * share (`scope`), whose stored text links a record to the next.
 */
const collectionUses = (page: Readonly<Record<string, unknown>>): readonly TableUses[] => {
  const { collection } = page
  if (!isRecord(collection)) return []
  const slug = collection['slugField']
  const slugFields =
    typeof slug === 'string'
      ? [slug]
      : isRecord(slug)
        ? Object.values(slug).filter((field): field is string => typeof field === 'string')
        : []
  const scope = typeof collection['scope'] === 'string' ? [collection['scope']] : []
  return [
    {
      reading: 'the collection',
      table: collection['table'],
      uses: [
        ['matches its route parameter against', slugFields],
        ['filters on', entryFields(collection['filter'])],
        ['keeps its neighbours among records sharing', scope],
      ],
    },
  ]
}

/**
 * A page reading that filters, sorts or matches a route parameter on a masked
 * field: the page's own data sources and collection, and the data sources of
 * the templates it places, each as its placement draws it ({@link placedTemplateBodies}).
 */
const pageRefusal = (
  page: unknown,
  maskedByTable: ReadonlyMap<string, ReadonlySet<string>>,
  components: ReadonlyArray<unknown> | undefined
): string | undefined => {
  if (!isRecord(page)) return undefined
  const name = String(page['name'] ?? page['path'])
  return [
    ...collectionUses(page),
    ...dataSourcesOf([page, ...placedTemplateBodies(page, components)]).map(sourceUses),
  ]
    .flatMap(({ reading, table: tableName, uses }) => {
      const masked = typeof tableName === 'string' ? maskedByTable.get(tableName) : undefined
      if (masked === undefined) return []
      return uses.flatMap(([verb, fields]) =>
        fields
          .filter((field) => masked.has(field))
          .map(
            (field) =>
              `Page "${name}": ${reading} on table "${String(tableName)}" ${verb} ${covered(field)} — ${MASKED_READ_REASON}`
          )
      )
    })
    .at(0)
}

/** The first configuration that would compare or show a masked field's stored text, or `undefined`. */
const maskedFieldReadRefusal = (app: CheckedApp): string | undefined => {
  const maskedByTable = maskedFieldsByTable(app)
  if (maskedByTable.size === 0) return undefined
  const tableRefusal = (app.tables ?? [])
    .map((table) => {
      const masked = maskedByTable.get(table.name)
      return (
        (masked === undefined ? undefined : viewRefusal(table, masked)) ??
        fieldRefusal(table, maskedByTable)
      )
    })
    .find((message) => message !== undefined)
  return (
    tableRefusal ??
    (app.pages ?? [])
      .map((page) => pageRefusal(page, maskedByTable, app.components))
      .find((message) => message !== undefined)
  )
}

/** The first refusal of the app's data-protection rules and export audiences, or `undefined`. */
export const validateDataProtection = (app: CheckedApp): string | undefined => {
  const declared = new Set<string>([
    ...BUILT_IN_ROLES,
    ...(app.auth?.roles ?? []).map((role) => role.name),
  ])
  return (
    (app.tables ?? [])
      .flatMap((table) => [
        ...(table.dataProtection ?? []).flatMap((rule) => [
          ruleFieldRefusal(table, rule),
          revealRoleRefusal(table, rule, declared),
        ]),
        exportRefusal(table),
      ])
      .find((message): message is string => message !== undefined) ??
    maskedFieldReadRefusal(app) ??
    maskedComponentKeyRefusal(app)
  )
}
