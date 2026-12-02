/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse an appointment question's busy-times sources when the config is
 * read (`sovrium validate`, `start` and a reload alike): a calendar's feed
 * address is its own key, so it is never written in the config but read from
 * a variable the app declares under `env`, through exactly one `$env.NAME`.
 * Two sources of one question never share a name, the one thing a log line
 * says of a source. The address itself is judged at start
 * (`busy-times-address-check.ts`), where the variable has a value.
 */

import { busyVariableOf } from './form-appointment-busy-service'

/** A question as this check reads it. */
interface BusyQuestionShape {
  readonly kind: string
  readonly name?: string
  readonly busyTimes?: {
    readonly sources: ReadonlyArray<{ readonly name: string; readonly url: string }>
  }
}

/** Why one source of a question is refused, if it is. */
const sourceRefusal = (
  where: string,
  source: { readonly name: string; readonly url: string },
  declared: ReadonlySet<string>
): string | undefined => {
  const key = busyVariableOf(source.url)
  if (key === undefined)
    return `${where} writes the address of busy source '${source.name}' in the config; put it in an environment variable declared under env and write $env.NAME, since a calendar's feed address is a secret`
  return declared.has(key)
    ? undefined
    : `${where} reads busy source '${source.name}' from $env.${key}, which env does not declare`
}

/** Why a question's sources are refused, if they are: each source in order, then a name used twice. */
const questionRefusal = (
  formName: string,
  question: BusyQuestionShape,
  declared: ReadonlySet<string>
): string | undefined => {
  const sources = question.busyTimes?.sources ?? []
  const where = `Form '${formName}': appointment question '${question.name ?? ''}'`
  const refused = sources
    .map((source) => sourceRefusal(where, source, declared))
    .find((refusal) => refusal !== undefined)
  if (refused !== undefined) return refused
  const twice = sources.find((source, index) =>
    sources.slice(0, index).some((earlier) => earlier.name === source.name)
  )
  return twice === undefined ? undefined : `${where} names two busy sources '${twice.name}'`
}

/** The first refusal of any form's busy-times sources, if one cannot be read. */
export const validateFormBusyTimes = (
  forms: ReadonlyArray<{
    readonly name: string
    readonly fields?: ReadonlyArray<BusyQuestionShape>
  }>,
  env: ReadonlyArray<{ readonly key: string }> | undefined
): string | undefined => {
  const declared = new Set((env ?? []).map((variable) => variable.key))
  return forms
    .flatMap((form) =>
      (form.fields ?? [])
        .filter((field) => field.kind === 'appointment' && field.busyTimes !== undefined)
        .map((field) => questionRefusal(form.name, field, declared))
    )
    .find((refusal) => refusal !== undefined)
}
