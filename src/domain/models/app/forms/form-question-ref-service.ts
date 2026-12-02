/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Question references (`{ kind: question-ref, form, field }`), expanded when
 * the config is read, BEFORE the schema decodes it and before every other
 * check: each reference becomes a copy of its home question, with the
 * reference's own `required` and `visibleWhen` laid over it. Steps, shuffle,
 * conditions, recall, prefill and the review page then name the question by
 * its name as they name a local one, and no code after this seam ever sees the
 * kind (the field union decodes a stray reference as a refusal).
 *
 * Works on the config as written (plain data), in one pass over the forms:
 * linear in the number of fields. Each form's names are counted once and each
 * home form is indexed once, so a reference costs a bounded number of lookups
 * whatever the size of its form or its home. A reference to a reference is
 * refused, so no chain and no cycle can form.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** What the expansion produced: the config with every reference replaced, or why it could not. */
export interface QuestionRefExpansion {
  readonly config: unknown
  readonly refusals: readonly string[]
}

const isRecord = (value: unknown): value is RawRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isReference = (field: unknown): field is RawRecord =>
  isRecord(field) && field['kind'] === 'question-ref'

/** The name a field is answered under: its column, its name, or (a reference) the field it places. */
const fieldNameOf = (field: unknown): string | undefined => {
  if (!isRecord(field)) return undefined
  const name =
    field['kind'] === 'table-field'
      ? field['column']
      : field['kind'] === 'question-ref'
        ? field['field']
        : field['name']
  return typeof name === 'string' ? name : undefined
}

/** The fields of a written form, as an array (anything else: none). */
const fieldsOf = (form: RawRecord): readonly unknown[] =>
  Array.isArray(form['fields']) ? form['fields'] : []

/** The keys a field's own conditions sit under, at its level and on its options. */
const CONDITION_KEYS = ['visibleWhen', 'enabledWhen', 'requiredWhen'] as const

/** Every `field` a condition tree names (`{ field }`, under `and` / `or` at any depth). */
const conditionFields = (condition: unknown): readonly string[] => {
  if (Array.isArray(condition)) return condition.flatMap(conditionFields)
  if (!isRecord(condition)) return []
  const own = typeof condition['field'] === 'string' ? [condition['field']] : []
  return [
    ...own,
    ...Object.entries(condition)
      .filter(([key]) => key !== 'field')
      .flatMap(([, value]) => conditionFields(value)),
  ]
}

/** Every word inside a `{{ … }}` of the field's text (a recall, a mask or a formula's references). */
const templateWords = (value: unknown): readonly string[] => {
  if (typeof value === 'string') {
    return [...value.matchAll(/\{\{([^}]*)\}\}/g)].flatMap((match) =>
      (match[1] ?? '').split(/[\s(),]+/).filter((word) => word !== '')
    )
  }
  if (Array.isArray(value)) return value.flatMap(templateWords)
  return isRecord(value) ? Object.values(value).flatMap(templateWords) : []
}

/**
 * The other fields of its home form a question names: its conditions, its
 * options' and its texts'. `home` holds every field of the form, the question
 * itself included, which a name equal to its own is not.
 */
const namedSiblings = (
  question: RawRecord,
  own: string,
  home: ReadonlyMap<string, RawRecord>
): readonly string[] => {
  const options = Array.isArray(question['options']) ? question['options'] : []
  const conditions = [
    ...CONDITION_KEYS.map((key) => question[key]),
    ...options.map((option) => (isRecord(option) ? option['visibleWhen'] : undefined)),
  ]
  const named = [...conditions.flatMap(conditionFields), ...templateWords(question)]
  return [...new Set(named.filter((name) => name !== own && home.has(name)))]
}

/** The home forms, by name: each with its fields by the name they are answered under. */
const homesOf = (forms: readonly unknown[]): ReadonlyMap<string, ReadonlyMap<string, RawRecord>> =>
  new Map(
    forms.filter(isRecord).flatMap((form) =>
      typeof form['name'] === 'string'
        ? [
            [
              form['name'],
              new Map(
                fieldsOf(form).flatMap((field) => {
                  const name = fieldNameOf(field)
                  return name === undefined || !isRecord(field) ? [] : [[name, field] as const]
                })
              ),
            ] as const,
          ]
        : []
    )
  )

/** One reference resolved: the home question as placed here, or why it cannot travel. */
const resolveReference = (
  formName: string,
  reference: RawRecord,
  homes: ReadonlyMap<string, ReadonlyMap<string, RawRecord>>
): { readonly field: RawRecord } | { readonly refusal: string } => {
  const homeName = String(reference['form'])
  const fieldName = String(reference['field'])
  const where = `Form "${formName}": question-ref to field "${fieldName}" of form "${homeName}"`
  const home = homes.get(homeName)
  if (home === undefined) return { refusal: `${where}: no form is named "${homeName}"` }
  const question = home.get(fieldName)
  if (question === undefined) {
    return { refusal: `${where}: form "${homeName}" has no field "${fieldName}"` }
  }
  if (question['kind'] === 'question-ref') {
    return {
      refusal: `${where}: that field is itself a question-ref; place the question from its home form`,
    }
  }
  if (question['kind'] !== 'standalone') {
    return {
      refusal: `${where}: it is a ${String(question['kind'])}, and only a standalone question can be placed in another form`,
    }
  }
  const siblings = namedSiblings(question, fieldName, home)
  if (siblings.length > 0) {
    return {
      refusal: `${where}: the question names ${siblings.map((name) => `"${name}"`).join(', ')} of its form, which means nothing in "${formName}"`,
    }
  }
  return {
    field: {
      ...question,
      ...(reference['required'] === undefined ? {} : { required: reference['required'] }),
      ...(reference['visibleWhen'] === undefined ? {} : { visibleWhen: reference['visibleWhen'] }),
    },
  }
}

/** A form with its references expanded, or the refusals it meets. */
const expandForm = (
  form: unknown,
  homes: ReadonlyMap<string, ReadonlyMap<string, RawRecord>>
): { readonly form: unknown; readonly refusals: readonly string[] } => {
  if (!isRecord(form) || !fieldsOf(form).some(isReference)) return { form, refusals: [] }
  const formName = String(form['name'])
  const fields = fieldsOf(form)
  // Each name counted once, so whether a reference's name is taken is one lookup.
  const uses = Map.groupBy(fields.map(fieldNameOf), (name) => name)
  const resolved = fields.map((field) => {
    if (!isReference(field)) return { field }
    const name = fieldNameOf(field)
    const taken = name !== undefined && (uses.get(name)?.length ?? 0) > 1
    return taken
      ? {
          refusal: `Form "${formName}": question-ref "${String(name)}" takes a name the form already uses`,
        }
      : resolveReference(formName, field, homes)
  })
  const refusals = resolved.flatMap((entry) => ('refusal' in entry ? [entry.refusal] : []))
  return refusals.length > 0
    ? { form, refusals }
    : {
        form: {
          ...form,
          fields: resolved.map((entry) => ('field' in entry ? entry.field : undefined)),
        },
        refusals: [],
      }
}

/**
 * Replace every question reference of the config's forms by its home
 * question, or name each reference that cannot travel. A config with no
 * reference is returned as it is.
 */
export const expandQuestionReferences = (config: unknown): QuestionRefExpansion => {
  if (!isRecord(config) || !Array.isArray(config['forms'])) return { config, refusals: [] }
  const { forms } = config as { readonly forms: readonly unknown[] }
  if (!forms.some((form) => isRecord(form) && fieldsOf(form).some(isReference))) {
    return { config, refusals: [] }
  }
  const homes = homesOf(forms)
  const expanded = forms.map((form) => expandForm(form, homes))
  const refusals = expanded.flatMap((entry) => entry.refusals)
  return refusals.length > 0
    ? { config, refusals }
    : { config: { ...config, forms: expanded.map((entry) => entry.form) }, refusals: [] }
}
