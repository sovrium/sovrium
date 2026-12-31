/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `formQuestion` template helper, checked against the automations.
 *
 * It draws a form's first question inside an email, so it is refused in any
 * step but `email/send`, and there the form must be written in the template as
 * a quoted name (`{{{formQuestion "nps-survey"}}}`): a name taken from the
 * run's data, or a sub-expression, is refused, so the helper's output is only
 * ever the question of a form the config names. Whether that form exists and
 * has opted in is the step's to judge when it runs; a step that names one that
 * has not fails and sends nothing.
 */

/** A `formQuestion` call whose one argument is a quoted name written in the template. */
const WRITTEN_CALL = /^\{\{\{?~?\s*formQuestion\s+"[A-Za-z0-9_-]+"\s*~?\}\}\}?$/

/** Every `{{…}}` that names `formQuestion`, as written. */
const callsIn = (text: string): readonly string[] =>
  [...text.matchAll(/\{\{\{?[^{}]*\bformQuestion\b[^{}]*\}?\}\}/g)].map((match) => match[0])

/** Every string leaf of a value, at any depth. */
const stringsOf = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsOf)
  if (value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap(stringsOf)
}

/** Every step of a value, nested steps (a loop's, a branch's) included. */
const stepsOf = (value: unknown): readonly Readonly<Record<string, unknown>>[] => {
  if (Array.isArray(value)) return value.flatMap(stepsOf)
  if (value === null || typeof value !== 'object') return []
  const record = value as Readonly<Record<string, unknown>>
  const own = typeof record['type'] === 'string' && 'props' in record ? [record] : []
  return [...own, ...Object.values(record).flatMap(stepsOf)]
}

interface FormQuestionApp {
  readonly automations?: readonly {
    readonly name: string
    readonly actions?: readonly unknown[]
  }[]
}

/** The refusal of one step's `formQuestion` calls, if any. */
const refusalOf = (
  automation: string,
  step: Readonly<Record<string, unknown>>
): string | undefined => {
  const calls = callsIn(stringsOf(step['props']).join('\n'))
  if (calls.length === 0) return undefined
  const name = typeof step['name'] === 'string' ? step['name'] : String(step['type'])
  if (step['type'] !== 'email' || step['operator'] !== 'send') {
    return `Automation "${automation}" step "${name}": formQuestion draws a form question in an email only (an email/send step), never in a document or another step`
  }
  const loose = calls.find((call) => !WRITTEN_CALL.test(call))
  return loose === undefined
    ? undefined
    : `Automation "${automation}" step "${name}": formQuestion takes the form's name written in the template, such as {{{formQuestion "nps-survey"}}}; ${loose} names it otherwise`
}

/** Every `formQuestion` call of the app's automations is one an email can draw: `true`, or the first refusal. */
export const validateFormQuestionCalls = (app: FormQuestionApp): true | string =>
  (app.automations ?? [])
    .flatMap((automation) =>
      stepsOf(automation.actions ?? []).flatMap((step) => {
        const refusal = refusalOf(automation.name, step)
        return refusal === undefined ? [] : [refusal]
      })
    )
    .at(0) ?? true
