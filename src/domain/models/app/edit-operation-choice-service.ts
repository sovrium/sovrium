/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The choices a refusal offers when its call has a few readings the app can
 * count: each a label in the app's own names and the complete call it stands
 * for. Making a choice's call writes exactly what that call written out writes.
 *
 * Only from the call's own arguments and the app's names, never from the
 * person's sentence. No choice carries a value the person must type: a value
 * a choice carries is the one the call already sent. At most six; with more
 * readings, none. Pure.
 */

import {
  CHOICES_MAX,
  type EditOperationResult,
  type OperationRefused,
} from '@/domain/models/api/config'
import { cleanedName } from './edit-operation-app-digest-service'
import type { AppParts, EntityPart } from './edit-operation-app-parts-service'
import type { EditPlan } from './edit-operation-plan-service'

/** One reading of a refused call. */
export type OperationChoice = NonNullable<OperationRefused['choices']>[number]

/**
 * `choices`, each label cleaned as a name of the app is (one line, nothing
 * invisible, at most 60 bytes; the call keeps the name as written), when there
 * are one to six of them and no two labels read the same; none otherwise.
 */
const offered = (choices: readonly OperationChoice[]): readonly OperationChoice[] | undefined => {
  const cleaned = choices.map((choice) => ({ ...choice, label: cleanedName(choice.label) }))
  const distinct = new Set(cleaned.map((choice) => choice.label)).size === cleaned.length
  const readable = cleaned.every((choice) => choice.label.length > 0)
  return cleaned.length > 0 && cleaned.length <= CHOICES_MAX && distinct && readable
    ? cleaned
    : undefined
}

/** `result` with `choices` when it is a refusal and there are one to six of them. */
export const resultWithChoices = (
  result: EditOperationResult,
  choices: readonly OperationChoice[]
): EditOperationResult => {
  const kept = offered(choices)
  return result.status === 'refused' && kept !== undefined ? { ...result, choices: kept } : result
}

/** `plan` with `choices` when it is a refusal and there are one to six of them. */
export const planWithChoices = (plan: EditPlan, choices: readonly OperationChoice[]): EditPlan =>
  plan.kind === 'answer'
    ? { kind: 'answer', result: resultWithChoices(plan.result, choices) }
    : plan

/**
 * A setting of one detail sent on a kind of thing: one choice per detail, each
 * the complete `change` of that detail, with the value the call sent.
 */
export const detailChoicesOf = (
  entity: EntityPart,
  setting: string,
  value: unknown
): readonly OperationChoice[] =>
  entity.fields.map((field) => ({
    label: field.display,
    call: {
      name: 'change',
      args: {
        thing: field.display,
        in: entity.display,
        setting,
        ...(value === undefined ? {} : { value }),
      },
    },
  }))

/**
 * A page of a kind of thing the app does not have: one choice per kind it has,
 * keeping the kind of page asked (a list is what none makes), and one adding
 * the asked kind as new. None in an app that tracks nothing: there is one
 * reading, so no choice, and the refusal hands over the `add_entities` call.
 */
export const pageKindChoicesOf = (
  parts: AppParts,
  said: string,
  pattern: unknown
): readonly OperationChoice[] =>
  parts.entities.length === 0
    ? []
    : [
        ...parts.entities.map((entity) => ({
          label: entity.display,
          call: {
            name: 'add_page',
            args: {
              entity: entity.display,
              ...(typeof pattern === 'string' && pattern !== 'list' ? { pattern } : {}),
            },
          },
        })),
        {
          label: `${said} (new)`,
          call: { name: 'add_entities', args: { entities: [{ name: said }] } },
        },
      ]

/** The one detail a removal named as a kind of thing can mean: the detail in its one kind. */
export const removalChoiceOf = (entity: EntityPart, detail: string): OperationChoice => ({
  label: `${detail} (${entity.display})`,
  call: { name: 'remove', args: { thing: detail, in: entity.display } },
})
