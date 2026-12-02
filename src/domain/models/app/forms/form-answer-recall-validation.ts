/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse an answer recall (`{{field_name}}`) that can print nothing, naming
 * the form, the field or step holding it, and the name:
 *
 *  - a name that is not a field of the form, in a field's `label` or
 *    `helpText` or in a step's `title` or `description`;
 *  - a field recalling its own answer, which it has not been given yet;
 *  - a recall inside the address of a markdown link or image (`[words]({{x}})`):
 *    an answer is never an address;
 *  - a recall of an answer with no text to print — a matrix, a file, a
 *    checkbox, a JSON column, a link to other records, a signature — the
 *    message naming the kind of answer;
 *  - any recall in the welcome screen (`display.welcome`), shown before the
 *    first question, when nothing has been answered yet.
 *
 * A translation key (`$t:…`) is checked as the text it stands for is drawn:
 * its names are those of the translations, which this rule does not read.
 */

import { recalledNames } from './form-answer-recall-service'

interface RecallFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly label?: string
  readonly helpText?: string
  readonly inputType?: string
  readonly matrix?: unknown
}

interface RecallFormShape {
  readonly name: string
  readonly submitTo?: { readonly table?: string }
  readonly fields?: ReadonlyArray<RecallFieldShape>
  readonly steps?: ReadonlyArray<{
    readonly id: string
    readonly title?: string
    readonly description?: string
  }>
  readonly display?: {
    readonly welcome?: {
      readonly title?: string
      readonly description?: string
      readonly startLabel?: string
    }
  }
}

interface RecallTableShape {
  readonly name: string
  readonly fields?: ReadonlyArray<{ readonly name: string; readonly type?: string }>
}

/** The name a field's answer is stored under: its column, or its own name. */
const answerNameOf = (field: RecallFieldShape): string | undefined =>
  field.kind === 'table-field' ? field.column : field.name

/** A standalone question whose answer has no text to print, by its input type. */
const UNPRINTABLE_INPUTS: Readonly<Record<string, string>> = {
  matrix: 'a matrix',
  attachment: 'an attachment',
  checkbox: 'a checkbox',
}

/** A column whose answer has no text to print, by its type. */
const UNPRINTABLE_COLUMNS: Readonly<Record<string, string>> = {
  checkbox: 'a checkbox',
  json: 'a JSON column',
  'single-attachment': 'an attachment',
  'multiple-attachments': 'an attachment',
  relationship: 'a link to other records',
  signature: 'a signature',
}

/** The kind of answer a field gives when it has no text to print; nothing otherwise. */
const unprintableKindOf = (
  field: RecallFieldShape,
  columnTypes: ReadonlyMap<string, string>
): string | undefined => {
  if (field.kind === 'signature') return 'a signature'
  if (field.kind === 'standalone') return UNPRINTABLE_INPUTS[field.inputType ?? '']
  if (field.kind !== 'table-field') return undefined
  if (field.matrix !== undefined) return 'a matrix'
  return UNPRINTABLE_COLUMNS[columnTypes.get(field.column ?? '') ?? '']
}

/** The address part of each markdown link or image: what sits between `](` and `)`. */
const LINK_ADDRESS = /\]\(([^)]*)\)/g

/** The first name a text recalls inside a link or image address. */
const recalledInAddress = (text: string | undefined): string | undefined =>
  text === undefined
    ? undefined
    : Array.from(text.matchAll(LINK_ADDRESS), (match) => recalledNames(match[1])[0]).find(
        (name) => name !== undefined
      )

/** What one form's recalls are checked against: its answer names, and the unprintable ones. */
interface RecallScope {
  readonly form: string
  readonly names: ReadonlySet<string>
  readonly unprintable: ReadonlyMap<string, string>
}

/** The first refusal for one text of `where`, which may not recall `self`. */
const refuseText = (
  scope: RecallScope,
  where: string,
  text: string | undefined,
  self?: string
): string | undefined => {
  const form = { name: scope.form }
  const recalled = recalledNames(text)
  const unknown = recalled.find((name) => !scope.names.has(name))
  if (unknown !== undefined)
    return `forms '${form.name}' ${where} quotes {{${unknown}}}, which is not a field of the form`
  if (self !== undefined && recalled.includes(self))
    return `forms '${form.name}' ${where} quotes {{${self}}}, its own answer, which it has not been given yet`
  const inAddress = recalledInAddress(text)
  if (inAddress !== undefined)
    return `forms '${form.name}' ${where} quotes {{${inAddress}}} inside a link or image address; an answer is never an address`
  const unprintable = recalled.find((name) => scope.unprintable.has(name))
  return unprintable === undefined
    ? undefined
    : `forms '${form.name}' ${where} quotes {{${unprintable}}}, ${scope.unprintable.get(unprintable)}, whose answer has no text to print`
}

/** The answer names of a form, and those whose answer has no text to print, by kind. */
const recallScopeOf = (
  form: RecallFormShape,
  tables: ReadonlyArray<RecallTableShape>
): RecallScope => {
  const fields = form.fields ?? []
  const table = tables.find((candidate) => candidate.name === form.submitTo?.table)
  const columnTypes = new Map(
    (table?.fields ?? []).map((column) => [column.name, column.type ?? ''] as const)
  )
  return {
    form: form.name,
    names: new Set(fields.flatMap((field) => answerNameOf(field) ?? [])),
    unprintable: new Map(
      fields.flatMap((field) => {
        const name = answerNameOf(field)
        const kind = unprintableKindOf(field, columnTypes)
        return name === undefined || kind === undefined ? [] : [[name, kind] as const]
      })
    ),
  }
}

/** A recall in the welcome screen, which comes before any answer. */
const refuseWelcome = (form: RecallFormShape): string | undefined => {
  const welcome = form.display?.welcome
  if (welcome === undefined) return undefined
  return (['title', 'description', 'startLabel'] as const).reduce<string | undefined>(
    (acc, key) => {
      const name = acc === undefined ? recalledNames(welcome[key])[0] : undefined
      return (
        acc ??
        (name === undefined
          ? undefined
          : `forms '${form.name}' display.welcome ${key} quotes {{${name}}}; the welcome is shown before any answer is given, so it recalls none`)
      )
    },
    undefined
  )
}

const refuseForm = (
  form: RecallFormShape,
  tables: ReadonlyArray<RecallTableShape>
): string | undefined => {
  const welcome = refuseWelcome(form)
  if (welcome !== undefined) return welcome
  const fields = form.fields ?? []
  const scope = recallScopeOf(form, tables)
  const inFields = fields.reduce<string | undefined>((acc, field) => {
    if (acc !== undefined) return acc
    const self = answerNameOf(field)
    const where = `field '${self ?? field.kind}'`
    return (
      refuseText(scope, `${where} label`, field.label, self) ??
      refuseText(scope, `${where} helpText`, field.helpText, self)
    )
  }, undefined)
  return (
    inFields ??
    (form.steps ?? []).reduce<string | undefined>(
      (acc, step) =>
        acc ??
        refuseText(scope, `step '${step.id}' title`, step.title) ??
        refuseText(scope, `step '${step.id}' description`, step.description),
      undefined
    )
  )
}

/** The first answer-recall refusal across the forms, if any. */
export const validateFormAnswerRecalls = (
  forms: ReadonlyArray<RecallFormShape>,
  tables: ReadonlyArray<RecallTableShape> = []
): string | undefined =>
  forms.reduce<string | undefined>((acc, form) => acc ?? refuseForm(form, tables), undefined)
