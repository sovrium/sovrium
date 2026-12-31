/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { declaresTranslatable } from './tables/translatable-field-service'

/**
 * A translate step (`type: ai`, `operator: translate`) names what the app
 * declares: languages, a table with translatable fields, fields that are
 * translatable, and languages it declares, never one into itself.
 *
 * Every refusal names the step. A table that does not exist and a record that
 * does not exist are answered when the step runs, as by any record step. Step
 * names are unique within an automation only, so two steps writing the same
 * field and language are each named with their automation.
 */

/** The app shape this validation reads. */
export interface AppForTranslateStepValidation {
  readonly languages?:
    | {
        readonly default: string
        readonly supported: ReadonlyArray<{ readonly code: string }>
      }
    | undefined
  readonly tables?:
    ReadonlyArray<{ readonly name: string; readonly fields: ReadonlyArray<object> }> | undefined
  readonly automations?: ReadonlyArray<object> | undefined
}

/** The props of a translate step this validation reads. */
interface TranslateStepProps {
  readonly table?: unknown
  readonly fields?: unknown
  readonly from?: unknown
  readonly to?: unknown
}

/** A translate step, as found in an automation. */
interface TranslateStep {
  readonly name: string
  readonly automation: string
  readonly props: TranslateStepProps
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every translate step under `value`, nested steps (paths, loops) included. */
const translateStepsIn = (value: unknown, automation: string): readonly TranslateStep[] => {
  if (Array.isArray(value)) return value.flatMap((item) => translateStepsIn(item, automation))
  if (!isObject(value)) return []
  const own =
    value['type'] === 'ai' && value['operator'] === 'translate' && isObject(value['props'])
      ? [
          {
            name: String(value['name'] ?? ''),
            automation,
            props: value['props'] as TranslateStepProps,
          },
        ]
      : []
  return [...own, ...Object.values(value).flatMap((item) => translateStepsIn(item, automation))]
}

/** Every translate step of the app, in the order the configuration declares them. */
const translateStepsOf = (automations: ReadonlyArray<object>): readonly TranslateStep[] =>
  automations.flatMap((automation) =>
    translateStepsIn(automation, isObject(automation) ? String(automation['name'] ?? '') : '')
  )

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

const fieldName = (field: object): string =>
  'name' in field ? String((field as { readonly name: unknown }).name) : ''

/** The refusal one step's table and fields earn, or `undefined`. */
const tableRefusal = (
  step: TranslateStep,
  table: { readonly name: string; readonly fields: ReadonlyArray<object> }
): string | undefined => {
  const translatable = table.fields.filter(declaresTranslatable).map(fieldName)
  if (translatable.length === 0)
    return `Step "${step.name}" translates table "${table.name}", which has no translatable field: mark a single-line-text or long-text field translatable: true.`
  const untranslatable = strings(step.props.fields).find((name) => !translatable.includes(name))
  return untranslatable === undefined
    ? undefined
    : `Step "${step.name}" translates field "${untranslatable}" of table "${table.name}", which is not translatable: mark it translatable: true, or remove it from fields.`
}

/** The refusal one step's languages earn, or `undefined`. */
const languageRefusal = (
  step: TranslateStep,
  languages: NonNullable<AppForTranslateStepValidation['languages']>
): string | undefined => {
  const codes = languages.supported.map((language) => language.code)
  const declared = `which is not one of the app's languages (${codes.join(', ')})`
  const from = typeof step.props.from === 'string' ? step.props.from : languages.default
  if (!codes.includes(from)) return `Step "${step.name}" translates from "${from}", ${declared}.`
  const to = strings(step.props.to)
  const undeclared = to.find((code) => !codes.includes(code))
  if (undeclared !== undefined)
    return `Step "${step.name}" translates into "${undeclared}", ${declared}.`
  return to.includes(from)
    ? `Step "${step.name}" translates from "${from}" into "${from}": remove ${from} from to.`
    : undefined
}

/** The first refusal one translate step earns, or `undefined`. */
const stepRefusal = (
  step: TranslateStep,
  app: AppForTranslateStepValidation
): string | undefined => {
  const { languages } = app
  if (languages === undefined)
    return `Step "${step.name}" translates records, but the app declares no languages: add a languages block with at least two languages.`
  const table = (app.tables ?? []).find((candidate) => candidate.name === step.props.table)
  return (
    (table === undefined ? undefined : tableRefusal(step, table)) ??
    languageRefusal(step, languages)
  )
}

/** One field and language a step translates, from a language. */
interface Translation {
  readonly step: TranslateStep
  readonly table: string
  readonly field: string
  readonly language: string
  readonly from: string
}

/** Every field and language one accepted step translates: its own lists, else their defaults. */
const translationsOf = (
  step: TranslateStep,
  app: AppForTranslateStepValidation
): readonly Translation[] => {
  const { languages } = app
  const table = (app.tables ?? []).find((candidate) => candidate.name === step.props.table)
  if (languages === undefined || table === undefined) return []
  const listed = strings(step.props.fields)
  const fields =
    listed.length > 0 ? listed : table.fields.filter(declaresTranslatable).map(fieldName)
  const from = typeof step.props.from === 'string' ? step.props.from : languages.default
  const to = strings(step.props.to)
  const targets = (
    to.length > 0 ? to : languages.supported.map((language) => language.code)
  ).filter((code) => code !== from)
  return fields.flatMap((field) =>
    targets.map((language) => ({ step, table: table.name, field, language, from }))
  )
}

/** Whether two translations write the same field of the same table into the same language. */
const sameTarget = (first: Translation, second: Translation): boolean =>
  second.step !== first.step &&
  second.table === first.table &&
  second.field === first.field &&
  second.language === first.language

/** What two steps writing the same field and language would replace each other with, or `undefined`. */
const conflictSentence = (first: Translation, second: Translation): string | undefined => {
  const both = `Step "${first.step.name}" of automation "${first.step.automation}" and step "${second.step.name}" of automation "${second.step.automation}" both translate field "${first.field}" of table "${first.table}" into "${first.language}"`
  return second.from === first.from
    ? undefined
    : `${both} from different languages ("${first.from}" and "${second.from}"): translate it from one language, or translate other fields or languages.`
}

/**
 * Two steps translating the same field of the same table into the same
 * language from different languages would each replace the other's
 * translation, every run, until the event depth limit: the first such pair, in
 * the order the configuration declares them, is refused. Every step asks the
 * instance's model, so two steps can no longer differ by model.
 */
const translationConflict = (translations: readonly Translation[]): string | undefined =>
  translations
    .flatMap((first, index) =>
      translations
        .slice(index + 1)
        .filter((second) => sameTarget(first, second))
        .map((second) => conflictSentence(first, second))
    )
    .find((sentence) => sentence !== undefined)

/** The first translate step of the app that is refused, named; `true` when every one is accepted. */
export const validateTranslateSteps = (app: AppForTranslateStepValidation): true | string => {
  const steps = translateStepsOf(app.automations ?? [])
  return (
    steps.map((step) => stepRefusal(step, app)).find((refusal) => refusal !== undefined) ??
    translationConflict(steps.flatMap((step) => translationsOf(step, app))) ??
    true
  )
}
