/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What each choice of a source field becomes in a choice field of the app: the
 * app's own choice when it has its name, a label or a listed word of it, and
 * otherwise a choice added after the app's, which keep their order and their
 * colours.
 */

import { fieldSettingsOf } from './field-settings-service'
import { matchKeyOf } from './match-name-service'
import { isSelectType } from './select-field-service'
import type { CanonicalField, CanonicalValue } from './canonical-base'
import type { TableSourceTool } from './field-type-mappings'
import type { AppField } from './match-app-service'
import type { FieldType } from '@/domain/models/app/tables/fields/field'

/** The choices of one source field, placed. */
export interface ChoicePlan {
  /** Each source choice, and the app's choice it becomes. */
  readonly placed: ReadonlyMap<string, string>
  /** The options the app's field gains, as its config writes them. */
  readonly added: readonly unknown[]
}

/** Whether a field of the app holds one of a list of choices. */
export const isChoiceField = (field: AppField): boolean => isSelectType(field.type as FieldType)

/** The text a cell gives as a choice; nothing for an empty one or one that is no text. */
export const choiceTexts = (value: CanonicalValue | undefined): readonly string[] =>
  (Array.isArray(value) ? value : [value]).flatMap((item: unknown) => {
    if (typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean') return []
    const text = String(item).trim()
    return text === '' ? [] : [text]
  })

/** One choice of the source: its name, and the option it would be in a config. */
interface SourceChoice {
  readonly name: string
  readonly option: unknown
}

const sourceChoices = (
  tool: TableSourceTool,
  source: CanonicalField,
  values: readonly (CanonicalValue | undefined)[]
): readonly SourceChoice[] => {
  const { options } = fieldSettingsOf('multi-select', {
    tool,
    options: source.options,
    values: values.map(choiceTexts),
  })
  return (Array.isArray(options) ? options : []).map((option: unknown) => ({
    name: String(
      typeof option === 'object' && option !== null
        ? (option as Readonly<Record<string, unknown>>)['value']
        : option
    ),
    option,
  }))
}

/** The form two choices are compared in; a choice of signs alone (`+`, `—`) is itself. */
const keyOf = (name: string): string => matchKeyOf(name) || name.trim()

/** The app's own choice a name is, by its value or label first, then by a listed word. */
const ownChoice = (target: AppField, name: string): string | undefined => {
  const key = keyOf(name)
  const listed = target.choiceWords.get(key)
  return (
    target.choices.find((choice) => choice.value === name)?.value ??
    target.choices.find((choice) => choice.own.has(key))?.value ??
    target.choices.find((choice) => choice.value === listed)?.value
  )
}

/** An added option in the way the app's field writes its own: with its colour, or as plain text. */
const optionFor = (target: AppField, choice: SourceChoice, name: string): unknown => {
  const written = target.entry['options']
  const asObjects =
    Array.isArray(written) && written.some((one) => typeof one === 'object' && one !== null)
  if (!asObjects) return name
  return typeof choice.option === 'object' && choice.option !== null
    ? { ...choice.option, value: name }
    : { value: name }
}

/**
 * Place the choices of a source field, those it declares and those its records
 * hold, on the ones of the app's field.
 *
 * @param decided - the app's choice each became in an earlier import, or that a
 *   person wrote.
 */
export const planChoices = (input: {
  readonly tool: TableSourceTool
  readonly source: CanonicalField
  readonly target: AppField
  readonly values: readonly (CanonicalValue | undefined)[]
  readonly decided?: Readonly<Record<string, string>>
}): ChoicePlan => {
  const { tool, source, target, values, decided = {} } = input
  return sourceChoices(tool, source, values).reduce<
    ChoicePlan & { readonly names: ReadonlyMap<string, string> }
  >(
    (state, choice) => {
      const name = decided[choice.name] ?? choice.name
      const known = ownChoice(target, name) ?? state.names.get(keyOf(name))
      const placed = new Map([...state.placed, [choice.name, known ?? name] as const])
      return known === undefined
        ? {
            placed,
            added: [...state.added, optionFor(target, choice, name)],
            names: new Map([...state.names, [keyOf(name), name] as const]),
          }
        : { ...state, placed }
    },
    { placed: new Map(), added: [], names: new Map() }
  )
}
