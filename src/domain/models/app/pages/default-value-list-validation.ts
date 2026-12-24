/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `defaultValue` given a list without `multiple: true` — refused.
 *
 * A `combobox` or `record-picker` holding several values starts from a LIST of
 * them. One that holds a single value has nowhere to put the second, so an
 * author writing a list there would get a control that silently keeps one of
 * them. The message names `multiple`, the key that makes a list mean something.
 *
 * The walk is the loose-typed recursion its siblings use, so it finds a control
 * wherever one is nested: a page's `components[]`, a container's `children[]`,
 * or inside a `form`.
 */

/** Minimal shape needed to validate starting values. */
interface AppForDefaultValueListValidation {
  readonly pages?: unknown
}

/** The types whose `defaultValue` takes a list beside `multiple: true`. */
const LIST_TYPES: Readonly<Record<string, string>> = {
  combobox: 'Combobox',
  'record-picker': 'Record picker',
}

/** The authored `props.id` of a component node, when it declares one. */
const authoredId = (record: Readonly<Record<string, unknown>>): string | undefined => {
  const { props } = record
  if (props === null || typeof props !== 'object') return undefined
  const { id } = props as Record<string, unknown>
  return typeof id === 'string' ? id : undefined
}

/** The name of a control whose list default has no `multiple`, or undefined. */
const offenderName = (record: Readonly<Record<string, unknown>>): string | undefined => {
  const { type } = record
  const noun = typeof type === 'string' ? LIST_TYPES[type] : undefined
  if (noun === undefined) return undefined
  if (!Array.isArray(record['defaultValue']) || record['multiple'] === true) return undefined
  const id = authoredId(record)
  return id === undefined ? `A ${noun.toLowerCase()}` : `${noun} '${id}'`
}

/** Every offending control, by its name in the message. */
const collectOffenders = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap(collectOffenders)
  if (node === null || typeof node !== 'object') return []
  const record = node as Record<string, unknown>
  const nested = Object.values(record).flatMap(collectOffenders)
  const name = offenderName(record)
  return name === undefined ? nested : [name, ...nested]
}

/**
 * Validate every `combobox` and `record-picker` giving `defaultValue` a list.
 *
 * Returns `true` when each one also declares `multiple: true`, or an error
 * message naming the first that does not.
 */
export const validateAllDefaultValueLists = (
  app: AppForDefaultValueListValidation
): string | true => {
  if (!app.pages) return true
  const [subject] = collectOffenders(app.pages)
  if (subject === undefined) return true
  return `${subject} gives \`defaultValue\` a list without \`multiple: true\` — a control holding one value starts from one value. Add \`multiple: true\`, or give \`defaultValue\` a single value.`
}
