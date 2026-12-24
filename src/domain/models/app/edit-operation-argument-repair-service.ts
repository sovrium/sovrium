/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The arguments of an edit operation as a model sent them, read the one way
 * they plainly mean before they are decoded closed.
 *
 * These readings, and only where the intent is plain:
 *
 * - **A list or a group sent as text holding it in JSON is what it holds**,
 *   for an argument that takes one and never text.
 * - **An empty value is no value.** A key sent as `null` or blank text is
 *   passed over when it is optional where it is sent, or taken nowhere there.
 *   A key the change needs, sent empty, stays, and is refused naming it.
 * - **One kind of thing written flat.** `add_entities` with a `name` beside
 *   the details (`fields`), beside a list of details (`entities` whose every
 *   entry has a `kind` and no `fields`), or beside a list holding one kind of
 *   thing that carries no name or the same name, is that one kind of thing,
 *   named by the outer `name`. A name beside two kinds of thing, or beside one
 *   with another name, is left as sent: which one it names is not plain, and
 *   the closed decode refuses it with where the name goes.
 * - **Kinds of thing keyed by name.** `add_entities` with `entities` as a group
 *   keyed by each kind's name is the list of those kinds.
 * - **A detail named with its kind.** `remove` or `change` with `thing` as a
 *   group of an `entity` and a `field` (or its `name`) is that detail `in`
 *   that kind of thing.
 * - **A name sent as a group.** `{"name": "Clients"}` where a name goes is that name.
 * - **A word saying which part is meant.** A `kind` of entity, field or detail
 *   beside a name, at the top of an operation that takes no `kind` or inside
 *   `thing`, says what the name is; it is never a kind of detail there.
 * - **The operation's own words.** `where_is` asked with `thing` is its
 *   `query`; `can` as `view` or `read`, `create`, `edit` or `update`,
 *   `remove`, or in French (`voir`, `ajouter`, `modifier`, `supprimer`), is
 *   see, add, change, delete, as a word or a list of one; `when` as `new` or
 *   `create` is added, as `change` or `update` changed; `setting: "color"` is
 *   `colour`.
 *
 * A non-empty word an operation takes nowhere is never passed over: it may
 * carry the person's intent. {@link keyTakenNowhere} says it and what that
 * part of the call takes.
 */

import { Schema } from 'effect'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { isSameBusinessName } from '@/domain/kernel/matching/business-name-match'
import {
  AddEntitiesArgumentsSchema,
  FieldSpecSchema,
  NewEntitySchema,
  PAGE_PATTERNS,
  type EditOperationDefinition,
} from '@/domain/models/api/config'

type ArgumentObject = Readonly<Record<string, unknown>>

/** What a struct field is read for here: whether its key may be left out. */
type FieldShapes = Readonly<
  Record<string, { readonly ast: { readonly context?: { readonly isOptional: boolean } } }>
>

/** One level of an operation's arguments. */
export interface ArgumentLevel {
  /** The list key reaching this level from the one above; none at the top. */
  readonly via: string | undefined
  /** The keys this level takes, by name. */
  readonly keys: readonly string[]
  /** The keys this level takes that may be left out. */
  readonly optional: readonly string[]
  /** Where this level is, as a refusal says where a key goes. */
  readonly where: string
  /** What this level is, as a refusal says what it takes. */
  readonly what: string
}

const levelOf = (
  via: string | undefined,
  fields: FieldShapes,
  where: string,
  what: string
): ArgumentLevel => ({
  via,
  keys: Object.keys(fields),
  optional: Object.entries(fields)
    .filter(([, field]) => field.ast.context?.isOptional === true)
    .map(([key]) => key),
  where,
  what,
})

/** The levels of an operation's arguments, the top first. Only `add_entities` nests. */
export const argumentLevelsOf = (definition: EditOperationDefinition): readonly ArgumentLevel[] =>
  definition.name === 'add_entities'
    ? [
        levelOf(undefined, AddEntitiesArgumentsSchema.fields, 'at the top', definition.name),
        levelOf('entities', NewEntitySchema.fields, 'inside each kind of thing', 'a kind of thing'),
        levelOf('fields', FieldSpecSchema.fields, 'inside each detail', 'a detail'),
      ]
    : [levelOf(undefined, definition.arguments.fields, 'at the top', definition.name)]

const isRecord = (value: unknown): value is ArgumentObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `null`, or text with nothing but spaces in it. */
const isEmptyValue = (value: unknown): boolean =>
  value === null || (typeof value === 'string' && value.trim() === '')

/** The objects found at each level, the top object first. */
export const objectsByLevel = (
  levels: readonly ArgumentLevel[],
  args: ArgumentObject
): readonly (readonly ArgumentObject[])[] =>
  levels.slice(1).reduce<readonly (readonly ArgumentObject[])[]>(
    (found, level) => [
      ...found,
      (found.at(-1) ?? []).flatMap((object) => {
        const items = level.via === undefined ? undefined : object[level.via]
        return Array.isArray(items) ? items.filter(isRecord) : []
      }),
    ],
    [[args]]
  )

/** `object` at level `at`, without the empty values its level may go without. */
const withoutEmptyValues = (
  levels: readonly ArgumentLevel[],
  at: number,
  object: ArgumentObject
): ArgumentObject => {
  const level = levels[at]
  const child = levels[at + 1]?.via
  return Object.fromEntries(
    Object.entries(object)
      .filter(
        ([key, value]) =>
          !isEmptyValue(value) ||
          (level !== undefined && level.keys.includes(key) && !level.optional.includes(key))
      )
      .map(([key, value]) =>
        key === child && Array.isArray(value)
          ? [
              key,
              value.map((item) =>
                isRecord(item) ? withoutEmptyValues(levels, at + 1, item) : item
              ),
            ]
          : [key, value]
      )
  )
}

/** An entry of `entities` that is a detail rather than a kind of thing. */
const isDetail = (entry: unknown): boolean =>
  isRecord(entry) && entry['kind'] !== undefined && entry['fields'] === undefined

/** The one entry of `entities`, when it is a kind of thing named nothing or `name` itself. */
const onlyEntityNamed = (
  entities: readonly unknown[],
  name: string
): ArgumentObject | undefined => {
  const [only] = entities
  if (entities.length !== 1 || !isRecord(only) || isDetail(only)) return undefined
  const inner = only['name']
  const same = inner === undefined || (typeof inner === 'string' && isSameBusinessName(inner, name))
  return same ? only : undefined
}

/** One kind of thing written flat beside `entities`, or `undefined` when that is not plain. */
const entityBesideList = (name: string, entities: unknown): ArgumentObject | undefined => {
  if (!Array.isArray(entities) || entities.length === 0) return undefined
  if (entities.every(isDetail)) return { name, fields: entities }
  const only = onlyEntityNamed(entities, name)
  return only === undefined ? undefined : { ...only, name }
}

/** The one kind of thing an outer `name` names, or the arguments as they were sent. */
const readFlatEntity = (args: ArgumentObject): ArgumentObject => {
  const { name, fields, entities, ...rest } = args
  if (typeof name !== 'string') return args
  if (fields !== undefined)
    return entities === undefined ? { ...rest, entities: [{ name, fields }] } : args
  const entity = entityBesideList(name, entities)
  return entity === undefined ? args : { ...rest, entities: [entity] }
}

/**
 * `entities` sent as a group keyed by each kind's name (`{"Suppliers": {"fields": […]}}`)
 * is the list of those kinds. A group whose entry is no group, or names another
 * kind inside, is left as sent.
 */
const readKeyedEntities = (args: ArgumentObject): ArgumentObject => {
  const { entities } = args
  if (!isRecord(entities)) return args
  const listed = Object.entries(entities).map(([name, entity]) =>
    isRecord(entity) &&
    (entity['name'] === undefined ||
      (typeof entity['name'] === 'string' && isSameBusinessName(entity['name'], name)))
      ? { ...entity, name }
      : undefined
  )
  return listed.length > 0 && listed.every((entity) => entity !== undefined)
    ? { ...args, entities: listed }
    : args
}

/** The words a `kind` beside a name says which part is meant with; never a kind of detail there. */
const PART_WORDS: ReadonlySet<string> = new Set(['entity', 'field', 'detail'])

const isPartWord = (value: unknown): boolean =>
  typeof value === 'string' && PART_WORDS.has(value.trim().toLowerCase())

/** The part word sent as `kind`, lowercased; `false` for any other value. */
const partWordOf = (kind: unknown): string | undefined | false => {
  if (kind === undefined) return undefined
  return isPartWord(kind) ? String(kind).trim().toLowerCase() : false
}

/**
 * The parts of a `thing` group: its kind of thing and its detail, the word
 * saying which is meant passed over; `undefined` for any other group.
 */
const thingGroupParts = (
  thing: ArgumentObject
): { readonly entity?: unknown; readonly detail?: unknown; readonly kind?: string } | undefined => {
  const { kind, entity, field, name, ...other } = thing
  const word = partWordOf(kind)
  if (Object.keys(other).length > 0 || word === false) return undefined
  if (field !== undefined && name !== undefined) return undefined
  // `{"kind": "entity", "name": "Clients"}` names the kind of thing itself.
  if (word === 'entity')
    return entity === undefined && field === undefined ? { entity: name } : undefined
  return { entity, detail: field ?? name, ...(word === undefined ? {} : { kind: word }) }
}

/**
 * `thing` sent as a group naming a kind of thing and one of its details
 * (`{"entity": "Invoices", "field": "Status"}`, or its `name`, a `kind` of
 * entity, field or detail beside it) is that detail `in` that kind; a group
 * naming a detail alone is that detail. A group naming a kind of thing alone
 * is that kind for `change`, and kept for `remove`, whose app-aware reading
 * tells a kind from a detail. Any other group, or one beside an `in`, is left as sent.
 */
const readThingGroup =
  (operation: string) =>
  (args: ArgumentObject): ArgumentObject => {
    const { thing, ...rest } = args
    if (!isRecord(thing) || rest['in'] !== undefined) return args
    const parts = thingGroupParts(thing)
    const read = parts === undefined ? undefined : thingOfParts(operation, parts)
    return read === undefined ? args : { ...rest, ...read }
  }

/** The `thing` (and `in`) a group's parts say; `undefined` when they say neither. */
const thingOfParts = (
  operation: string,
  { entity, detail }: { readonly entity?: unknown; readonly detail?: unknown }
): ArgumentObject | undefined => {
  if (typeof detail === 'string')
    return typeof entity === 'string'
      ? { thing: detail, in: entity }
      : entity === undefined
        ? { thing: detail }
        : undefined
  if (typeof entity !== 'string' || detail !== undefined) return undefined
  return operation === 'remove' ? { thing: { entity } } : { thing: entity }
}

/** A `kind` of entity, field or detail sent beside a name to an operation that takes no `kind`. */
const withoutPartWord = (args: ArgumentObject): ArgumentObject => {
  const { kind, ...rest } = args
  return isPartWord(kind) ? rest : args
}

/** `where_is` asked with the `thing` every other operation names its part with: that is the `query`. */
const readWhereIsThing = (args: ArgumentObject): ArgumentObject => {
  const { thing, ...rest } = withoutPartWord(args)
  return typeof thing === 'string' && rest['query'] === undefined
    ? { ...rest, query: thing }
    : withoutPartWord(args)
}

/**
 * The other words for each access word, in English and in French, each the
 * operation's own word: a closed list, as the colour words are.
 */
const ACCESS_WORDS: Readonly<Record<string, string>> = {
  view: 'see',
  read: 'see',
  create: 'add',
  edit: 'change',
  update: 'change',
  remove: 'delete',
  voir: 'see',
  ajouter: 'add',
  modifier: 'change',
  supprimer: 'delete',
}

/** The other words for each `when`, each the operation's own word. */
const WHEN_WORDS: Readonly<Record<string, string>> = {
  new: 'added',
  create: 'added',
  change: 'changed',
  update: 'changed',
}

/**
 * The kinds of page said in French, each the operation's own word. « Tableau »
 * is not one: in French it also means a list.
 */
const PAGE_KIND_WORDS: Readonly<Record<string, string>> = {
  liste: 'list',
  calendrier: 'calendar',
  formulaire: 'form',
}

/** The kind of page `said` names, in English or in French; `undefined` when it names none. */
export const pageKindSaid = (said: string): string | undefined => {
  const word = said.trim().toLowerCase()
  if (Object.hasOwn(PAGE_KIND_WORDS, word)) return PAGE_KIND_WORDS[word]
  return (PAGE_PATTERNS as readonly string[]).includes(word) ? word : undefined
}

/**
 * `key` read through `words`: a word, or a list holding one word (`["view"]`),
 * is the operation's own word for it; anything else is left as sent.
 */
const readOwnWord =
  (key: string, words: Readonly<Record<string, string>>) =>
  (args: ArgumentObject): ArgumentObject => {
    const sent = args[key]
    const [only] = Array.isArray(sent) && sent.length === 1 ? sent : [sent]
    const word = typeof only === 'string' ? (words[only.trim().toLowerCase()] ?? only) : undefined
    return word === undefined || (word === only && !Array.isArray(sent))
      ? args
      : { ...args, [key]: word }
  }

/** `color` is the operation's own word `colour`: one spelling, not close spelling in general. */
const readColorSetting = (args: ArgumentObject): ArgumentObject =>
  typeof args['setting'] === 'string' && args['setting'].trim().toLowerCase() === 'color'
    ? { ...args, setting: 'colour' }
    : args

/** The readings of one operation's own shape, before empty values are passed over. */
const SHAPE_READINGS: Readonly<Record<string, (args: ArgumentObject) => ArgumentObject>> = {
  add_entities: readKeyedEntities,
  remove: (args) => readThingGroup('remove')(withoutPartWord(args)),
  change: (args) => readColorSetting(readThingGroup('change')(args)),
  where_is: readWhereIsThing,
  set_access: readOwnWord('can', ACCESS_WORDS),
  add_automation: readOwnWord('when', WHEN_WORDS),
  add_page: readOwnWord('pattern', PAGE_KIND_WORDS),
}

/**
 * A group holding only a name (`{"name": "Clients"}`), sent where a name goes,
 * is that name: for every key whose own value is text and never a group.
 */
const withNamedGroupsRead = (
  definition: EditOperationDefinition,
  args: ArgumentObject
): ArgumentObject => {
  const { fields }: { readonly fields: Readonly<Record<string, Schema.Top>> } = definition.arguments
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      const { [key]: field } = fields
      if (field === undefined || !isRecord(value) || Object.keys(value).length !== 1)
        return [key, value]
      const { name } = value
      return typeof name === 'string' && Schema.is(field)(name) ? [key, name] : [key, value]
    })
  )
}

/** `text` read as the list or group it holds in JSON; `undefined` when it holds neither. */
const listOrGroupIn = (text: string): unknown => {
  const trimmed = text.trim()
  if (!/^[[{]/.test(trimmed)) return undefined
  const parsed = parseJsonText(trimmed)
  return typeof parsed === 'object' && parsed !== null ? parsed : undefined
}

/**
 * `args` with each argument that takes a list or a group, sent as text holding
 * one in JSON, read as what it holds. An argument that takes text keeps it.
 */
const withJsonTextRead = (
  definition: EditOperationDefinition,
  args: ArgumentObject
): ArgumentObject => {
  const { fields }: { readonly fields: Readonly<Record<string, Schema.Top>> } = definition.arguments
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      const { [key]: field } = fields
      if (typeof value !== 'string' || field === undefined || Schema.is(field)(value))
        return [key, value]
      return [key, listOrGroupIn(value) ?? value]
    })
  )
}

/**
 * The arguments read as plainly meant: a list or a group sent as JSON text
 * read as what it holds, empty values the call may go without passed over,
 * and one kind of thing written flat put where it goes. Anything else is
 * returned as it was sent, for the closed decode to judge.
 */
export const repairArguments = (definition: EditOperationDefinition, args: unknown): unknown => {
  if (!isRecord(args)) return args
  const levels = argumentLevelsOf(definition)
  const read = withNamedGroupsRead(definition, withJsonTextRead(definition, args))
  const filled = withoutEmptyValues(levels, 0, SHAPE_READINGS[definition.name]?.(read) ?? read)
  return definition.name === 'add_entities'
    ? withoutEmptyValues(levels, 0, readFlatEntity(filled))
    : filled
}

/** Every key at every level, with the level it was found at. */
const keysByLevel = (
  definition: EditOperationDefinition,
  args: ArgumentObject
): readonly { readonly key: string; readonly value: unknown; readonly level: ArgumentLevel }[] => {
  const levels = argumentLevelsOf(definition)
  return objectsByLevel(levels, args).flatMap((objects, at) => {
    const level = levels[at]
    return level === undefined
      ? []
      : objects.flatMap((object) =>
          Object.entries(object).map(([key, value]) => ({ key, value, level }))
        )
  })
}

/** A key the change needs, sent empty, said with what needs it. */
export const emptyNeededKey = (
  definition: EditOperationDefinition,
  args: unknown
): string | undefined => {
  if (!isRecord(args)) return undefined
  const found = keysByLevel(definition, args).find(({ value }) => isEmptyValue(value))
  return found === undefined
    ? undefined
    : `"${found.key}" was sent empty, and ${found.level.what} needs it. Nothing was changed.`
}

/** A key no level of the call takes where it was sent, said with what that level takes. */
export const keyTakenNowhere = (
  definition: EditOperationDefinition,
  args: unknown
): string | undefined => {
  if (!isRecord(args)) return undefined
  const found = keysByLevel(definition, args).find(({ key, level }) => !level.keys.includes(key))
  return found === undefined
    ? undefined
    : `"${found.key}" is not something ${found.level.what} takes: ${found.level.keys.join(', ')}.`
}
