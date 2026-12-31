/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A list or a group a model sent as text holding it in JSON
 * (`'["Draft", "Sent"]'`), read as what it holds wherever an operation takes
 * one: an argument, a detail of a kind of thing, the `value` of a setting that
 * is a list. An argument that takes text keeps it. Pure.
 */

import { Schema } from 'effect'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  FieldSpecSchema,
  NewEntitySchema,
  type ChangeSetting,
  type EditOperationDefinition,
} from '@/domain/models/api/config'

type ArgumentObject = Readonly<Record<string, unknown>>

type Fields = Readonly<Record<string, Schema.Top>>

/** What each entry of a list of objects takes, by the key of the list. */
const ENTRIES: Readonly<Record<string, Fields>> = {
  entities: NewEntitySchema.fields,
  fields: FieldSpecSchema.fields,
}

/** The settings of `change` whose value is a list. */
const LIST_SETTINGS: ReadonlySet<string> = new Set<ChangeSetting>(['choices', 'details'])

const isObject = (value: unknown): value is ArgumentObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `text` read as the list or group it holds in JSON; `undefined` when it holds neither. */
const listOrGroupIn = (text: string): unknown => {
  const trimmed = text.trim()
  if (!/^[[{]/.test(trimmed)) return undefined
  const parsed = parseJsonText(trimmed)
  return typeof parsed === 'object' && parsed !== null ? parsed : undefined
}

/** `args` with each argument of `fields` that takes a list or a group read, and the entries of its lists. */
const readIn = (fields: Fields, args: ArgumentObject): ArgumentObject =>
  Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      const { [key]: field } = fields
      const { [key]: entry } = ENTRIES
      const read =
        typeof value !== 'string' || field === undefined || Schema.is(field)(value)
          ? value
          : (listOrGroupIn(value) ?? value)
      return entry !== undefined && Array.isArray(read)
        ? [key, read.map((item) => (isObject(item) ? readIn(entry, item) : item))]
        : [key, read]
    })
  )

/** The `value` of a setting that is a list, sent as text holding it. */
const readListSetting = (args: ArgumentObject): ArgumentObject => {
  const { setting, value } = args
  if (typeof setting !== 'string' || typeof value !== 'string') return args
  if (!LIST_SETTINGS.has(setting.trim().toLowerCase())) return args
  const read = listOrGroupIn(value)
  return Array.isArray(read) ? { ...args, value: read } : args
}

/** The arguments of a call, each list or group sent as text read as what it holds. */
export const withJsonTextRead = (
  definition: EditOperationDefinition,
  args: ArgumentObject
): ArgumentObject => {
  const { fields }: { readonly fields: Fields } = definition.arguments
  // One kind of thing written flat (`name` beside `fields`) is read as its entry is.
  if (definition.name === 'add_entities')
    return readIn({ ...NewEntitySchema.fields, ...fields }, args)
  return definition.name === 'change' ? readListSetting(args) : readIn(fields, args)
}
