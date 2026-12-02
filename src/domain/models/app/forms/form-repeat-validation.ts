/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a repeating group (a `repeat` field) may stand, checked when the config
 * is read, each refusal naming the form and the group:
 *
 * - on a form writing a table (`submitTo.table`), into a child table the app
 *   declares, through `link`, a relationship column of the child table
 *   pointing at the form's table; in an app with `auth`, a child table with a
 *   `created-by` field, so a respondent's erasure reaches her rows;
 * - each row question a column of the child table, with no condition
 *   (`visibleWhen`, `requiredWhen`, `enabledWhen`) and no option `limit`;
 * - never beside `editAfterSubmit` (editing rows is not offered), nor named
 *   by the form's `results`, by another field's condition, by a calculation's
 *   formula or by a recall (`{{name}}`); never under a name another field
 *   already answers under.
 *
 * Reads the config as written, before it is decoded, so the refusal names the
 * group before the schema's own rules speak.
 */

import { validateFormOptionLimits } from './form-option-limit-validation'
import { validateFormPrefetch } from './form-prefetch-validation'

interface RawField {
  readonly kind?: unknown
  readonly name?: unknown
  readonly column?: unknown
  readonly table?: unknown
  readonly link?: unknown
  readonly fields?: unknown
  readonly label?: unknown
  readonly helpText?: unknown
  readonly formula?: unknown
  readonly visibleWhen?: unknown
  readonly requiredWhen?: unknown
  readonly enabledWhen?: unknown
}

interface RawTable {
  readonly name?: unknown
  readonly fields?: unknown
}

interface RawColumn {
  readonly name?: unknown
  readonly type?: unknown
  readonly relatedTable?: unknown
}

interface RawForm {
  readonly name?: unknown
  readonly fields?: unknown
  readonly submitTo?: { readonly table?: unknown }
  readonly editAfterSubmit?: unknown
  readonly results?: { readonly questions?: unknown }
}

const arrayOf = <T>(value: unknown): readonly T[] => (Array.isArray(value) ? (value as T[]) : [])

const CONDITION_KEYS = ['visibleWhen', 'requiredWhen', 'enabledWhen'] as const

/** Every field name a condition rule reads, walking its `and` / `or` branches. */
const conditionFieldsOf = (rule: unknown): readonly string[] => {
  if (typeof rule !== 'object' || rule === null) return []
  const { field, and, or } = rule as {
    readonly field?: unknown
    readonly and?: unknown
    readonly or?: unknown
  }
  return [
    ...(typeof field === 'string' ? [field] : []),
    ...arrayOf<unknown>(and).flatMap(conditionFieldsOf),
    ...arrayOf<unknown>(or).flatMap(conditionFieldsOf),
  ]
}

/** The name a field answers under: a table field's column, else its name. */
const answerNameOf = (field: RawField): string =>
  String(field.kind === 'table-field' ? field.column : field.name)

/** True when a text recalls or computes from `name` (`{{name}}`, or a helper over it). */
const readsName = (text: unknown, name: string): boolean =>
  typeof text === 'string' &&
  [...text.matchAll(/\{\{([^{}]*)\}\}/g)].some((match) =>
    (match[1] ?? '').split(/[\s()]+/).includes(name)
  )

/** Why the group's child table, its link or a row question is refused, if it is. */
const tableRefusals = (
  where: string,
  group: RawField,
  form: RawForm,
  app: { readonly tables: readonly RawTable[]; readonly hasAuth: boolean }
): readonly string[] => {
  const { tables } = app
  const parent = form.submitTo?.table
  if (typeof parent !== 'string') {
    return [
      `${where} needs submitTo.table: its rows are records linked to the record the form writes`,
    ]
  }
  const child = tables.find((table) => table?.name === group.table)
  if (child === undefined) {
    return [
      `${where} writes its rows into table "${String(group.table)}", which the app does not declare`,
    ]
  }
  const columns = arrayOf<RawColumn>(child.fields)
  const link = columns.find((column) => column?.name === group.link)
  const linkRefusal =
    link?.type === 'relationship' && link.relatedTable === parent
      ? []
      : [
          `${where} links its rows through "${String(group.link)}", which is not a relationship column of "${String(group.table)}" pointing at "${parent}"`,
        ]
  const rowFields = arrayOf<RawField>(group.fields)
  const columnRefusals = rowFields.flatMap((field) =>
    columns.some((column) => column?.name === field?.column)
      ? []
      : [
          `${where} asks "${String(field?.column)}", which is not a column of "${String(group.table)}"`,
        ]
  )
  const authorRefusal =
    app.hasAuth && !columns.some((column) => column?.type === 'created-by')
      ? [
          `${where} writes its rows into "${String(group.table)}", which has no created-by field: in an app with accounts each row must name its creator, so the respondent's erasure reaches it`,
        ]
      : []
  return [...linkRefusal, ...columnRefusals, ...authorRefusal]
}

/** Why a row question is refused: a condition, a group in a row, an option limit. */
const rowRefusals = (where: string, group: RawField): readonly string[] =>
  arrayOf<RawField>(group.fields).flatMap((field) => [
    ...(field?.kind === 'table-field'
      ? []
      : [`${where} holds a "${String(field?.kind)}" field; a row asks table-field questions only`]),
    ...CONDITION_KEYS.filter((key) => field?.[key] !== undefined).map(
      (key) =>
        `${where}: row question "${String(field.column)}" sets ${key}, which a row cannot hold`
    ),
    ...(arrayOf<{ readonly limit?: unknown }>(
      (field as { readonly options?: unknown })?.options
    ).some((option) => option?.limit !== undefined)
      ? [
          `${where}: row question "${String(field?.column)}" sets an option limit, which a row cannot count`,
        ]
      : []),
  ])

/** Why the form around a group is refused: an edit link, a summary, a reference to the group. */
const formRefusals = (where: string, group: RawField, form: RawForm): readonly string[] => {
  const name = String(group.name)
  const others = arrayOf<RawField>(form.fields).filter((field) => field !== group)
  const edit =
    form.editAfterSubmit === undefined
      ? []
      : [`${where} cannot sit beside editAfterSubmit: the rows of a submission cannot be edited`]
  const summary = arrayOf<{ readonly name?: unknown }>(form.results?.questions).some(
    (question) => question?.name === name
  )
    ? [
        `Form "${String(form.name)}": results question "${name}" is a repeating group, which a results summary cannot summarise`,
      ]
    : []
  const references = others.flatMap((field) => {
    const label = answerNameOf(field)
    const conditioned = CONDITION_KEYS.some((key) => conditionFieldsOf(field?.[key]).includes(name))
    const computed =
      readsName(field?.formula, name) ||
      readsName(field?.label, name) ||
      readsName(field?.helpText, name)
    return [
      ...(conditioned
        ? [
            `Form "${String(form.name)}": field "${label}" has a condition on "${name}", a repeating group, which no condition can read`,
          ]
        : []),
      ...(computed
        ? [
            `Form "${String(form.name)}": field "${label}" computes or recalls "${name}", a repeating group, which no formula or recall can read`,
          ]
        : []),
      ...(label === name ? [`${where} answers under a name field "${label}" already uses`] : []),
    ]
  })
  return [...edit, ...summary, ...references]
}

/** Every refusal of a misplaced repeating group, in form and group order. */
export const validateFormRepeatGroups = (config: unknown): readonly string[] => {
  const tables = arrayOf<RawTable>((config as { readonly tables?: unknown } | null)?.tables)
  const hasAuth = (config as { readonly auth?: unknown } | null)?.auth !== undefined
  return arrayOf<RawForm>((config as { readonly forms?: unknown } | null)?.forms).flatMap(
    (form) => {
      const groups = arrayOf<RawField>(form?.fields).filter((field) => field?.kind === 'repeat')
      return groups.flatMap((group) => {
        const where = `Form "${String(form.name)}": repeat "${String(group.name)}"`
        return [
          ...tableRefusals(where, group, form, { tables, hasAuth }),
          ...rowRefusals(where, group),
          ...formRefusals(where, group, form),
        ]
      })
    }
  )
}

/**
 * Every refusal of a misplaced option `limit` (`form-option-limit-validation.ts`),
 * of a misplaced repeating group and of a misplaced `prefetch`
 * (`form-prefetch-validation.ts`), read together as the config is read.
 */
export const validateFormRowsAndLimits = (config: unknown): readonly string[] => [
  ...validateFormOptionLimits(config),
  ...validateFormRepeatGroups(config),
  ...validateFormPrefetch(config),
]
