/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Read an edit operation's arguments as a model sent them: repaired as plainly
 * meant, decoded closed, or refused in words a small model can act on. The
 * first step of `run-edit-operation.ts`.
 */

import { Schema } from 'effect'
import { normalizeBusinessName } from '@/domain/kernel/matching/business-name-match'
import {
  ACCESS_ACTIONS,
  AUTOMATION_DOES,
  AUTOMATION_WHENS,
  CONDITION_TESTS,
  CHANGE_SETTINGS,
  FIELD_KINDS,
  OUT_OF_REACH_DESTINATIONS,
  OUT_OF_REACH_WORDS,
  PAGE_PATTERNS,
  SUMMARY_SHOWS,
  WHO,
  type EditOperationDefinition,
  type EditOperationResult,
  type RefusalReason,
} from '@/domain/models/api/config'
import {
  argumentLevelsOf,
  emptyNeededKey,
  keyTakenNowhere,
  objectsByLevel,
  repairArguments,
} from '@/domain/models/app/edit-operation-argument-repair-service'
import {
  exampleKeepingCall,
  wouldRepeatRefusal,
} from '@/domain/models/app/edit-operation-example-call-service'
import { fitSummary } from '@/domain/models/app/edit-operation-plan-service'

export const refused = (reason: RefusalReason, summary: string): EditOperationResult => ({
  status: 'refused',
  reason,
  summary: fitSummary(summary),
})

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every value a closed word list refuses, with the list it should come from. */
const WORD_LISTS: ReadonlyArray<readonly [string, readonly string[], string]> = [
  ['kind', FIELD_KINDS, 'a kind of detail'],
  ['can', ACCESS_ACTIONS, 'something a rule can allow'],
  ['who', WHO, 'a "who"'],
  ['pattern', PAGE_PATTERNS, 'a kind of page'],
  ['when', AUTOMATION_WHENS, 'a "when"'],
  ['do', AUTOMATION_DOES, 'something an automation does'],
  ['is', CONDITION_TESTS, 'a test of a condition'],
  ['show', SUMMARY_SHOWS, 'something a summary shows'],
  ['setting', CHANGE_SETTINGS, 'a setting change sets'],
]

/** Every object in the arguments, the nested field specs included. */
const objectsIn = (value: unknown): readonly Readonly<Record<string, unknown>>[] => {
  if (Array.isArray(value)) return value.flatMap(objectsIn)
  if (!isRecord(value)) return []
  return [value, ...Object.values(value).flatMap(objectsIn)]
}

/** The first word outside its closed list, said in plain words with the list. */
const wrongWord = (args: unknown): string | undefined =>
  objectsIn(args)
    .flatMap((object) =>
      WORD_LISTS.flatMap(([key, words, what]) => {
        const value = object[key]
        return typeof value === 'string' && !words.includes(value)
          ? [`"${value}" is not ${what}. Use one of: ${words.join(', ')}.`]
          : []
      })
    )
    .at(0)

/**
 * A system outside the app, named in English or in French ("our external
 * system", « une autre application »): no operation sends to one yet.
 */
const OUTSIDE_SYSTEM =
  /\b(?:external systems?|(?:an)?other apps?|(?:an)?other applications?|systemes? externes?|autres? app(?:lication)?s?)\b/

const OUTSIDE_SYSTEM_WORDS = {
  what: 'sending to an outside system',
  page: 'automation-integrations/automation-http-actions',
}

/** A chat channel (`#won`), which no operation posts to yet. */
const CHAT_CHANNEL_WORDS = {
  what: 'posting to a chat channel',
  page: OUT_OF_REACH_DESTINATIONS['slack']?.page ?? OUTSIDE_SYSTEM_WORDS.page,
}

/** The place a message would go that `text` names: by any word in it ("post-to-slack"), or an outside system. */
const destinationIn = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((word) => OUT_OF_REACH_DESTINATIONS[word])
    .find((destination) => destination !== undefined) ??
  (OUTSIDE_SYSTEM.test(normalizeBusinessName(text)) ? OUTSIDE_SYSTEM_WORDS : undefined)

/** Every string inside a value, the keys of its objects included. */
const stringsIn = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  if (!isRecord(value)) return []
  return Object.entries(value).flatMap(([key, inner]) => [key, ...stringsIn(inner)])
}

/** The place an automation's `name` or `to` names: an address is never one, a `#channel` always is. */
const placeNamed = (key: string, value: string) => {
  if (key === 'name') return destinationIn(value)
  if (value.includes('@')) return undefined
  return value.trim().startsWith('#') ? CHAT_CHANNEL_WORDS : destinationIn(value)
}

/**
 * What a value names that no operation reaches yet: a setting or a kind by its
 * whole word, outside its own list; a place an automation sends to by any word
 * of what it does, sent as a word or as a group (`{"slack": {…}}`), of its
 * name, or of whom it sends to (an email address, holding "@", is never a
 * place; a `#channel` always is). Its message is never read: it may mention anything.
 */
const reachedNowhere = (operation: string, key: string, value: unknown) => {
  if (key === 'do')
    return stringsIn(value)
      .map(destinationIn)
      .find((each) => each !== undefined)
  if (key === 'name' || key === 'to')
    return operation === 'add_automation' && typeof value === 'string'
      ? placeNamed(key, value)
      : undefined
  const own = WORD_LISTS.find(([listed]) => listed === key)?.[1] ?? []
  return typeof value === 'string' && !own.includes(value)
    ? OUT_OF_REACH_WORDS[value.trim().toLowerCase()]
    : undefined
}

/**
 * The answer to a setting, a kind or a destination no operation reaches yet:
 * what it is, that nothing stands in its place, and the manual page for a
 * developer, never a guess at how the app is written.
 */
const outOfReach = (operation: string, args: unknown): string | undefined =>
  objectsIn(args)
    .flatMap((object) =>
      ['setting', 'kind', 'do', 'to', 'name'].flatMap((key) => {
        const word = reachedNowhere(operation, key, object[key])
        return word === undefined
          ? []
          : [
              `I can't do that from here yet: ${word.what}. Nothing was changed, and nothing else was made in its place. A developer can read "sovrium docs ${word.page}".`,
            ]
      })
    )
    .at(0)

/** The keys an operation takes, by name. */
const keysOf = (definition: EditOperationDefinition): readonly string[] =>
  Object.keys(definition.arguments.fields)

/**
 * One complete call that fits, for each operation: every refusal of its
 * arguments shows it, so the next call is never a guess.
 */
export const OPERATION_EXAMPLES: Readonly<Record<EditOperationDefinition['name'], string>> = {
  add_entities:
    '{"entities": [{"name": "Rooms", "fields": [{"name": "Hourly rate", "kind": "money"}]}]}',
  add_field: '{"entity": "Invoices", "name": "Due on", "kind": "date"}',
  set_access: '{"entity": "Invoices", "can": "see", "who": "signed-in"}',
  add_page: '{"entity": "Invoices", "pattern": "list"}',
  rename_label: '{"from": "Clients", "to": "Customers"}',
  where_is: '{"query": "due date"}',
  add_automation:
    '{"name": "Welcome", "entity": "Clients", "when": "added", "do": "email", "to": "Email", "subject": "Welcome", "message": "Glad to work with you."}',
  add_summary: '{"entity": "Invoices", "show": "count"}',
  remember: '{"term": "Customer", "for": "Clients"}',
  change: '{"thing": "Status", "in": "Invoices", "setting": "required", "value": true}',
  remove: '{"thing": "Status", "in": "Invoices"}',
  set_brand: '{"name": "Atelier Lune"}',
}

/** The app's own names an example call is made of: its first kind of thing, and details of it. */
export interface ExampleNames {
  readonly entity: string
  /** A detail of `entity`. */
  readonly detail: string | undefined
  /** An email detail of `entity`, which an automation writes to. */
  readonly email: string | undefined
}

/** A name as JSON text, quotes included. */
const quoted = (name: string): string => JSON.stringify(name)

/**
 * The example call of each operation that acts on a kind of thing the app
 * has, made of the app's own names. A new kind of thing (`add_entities`) and a
 * search (`where_is`) keep their own.
 */
const APP_EXAMPLES: Readonly<
  Partial<Record<EditOperationDefinition['name'], (names: ExampleNames) => string | undefined>>
> = {
  add_field: ({ entity }) => `{"entity": ${quoted(entity)}, "name": "Due on", "kind": "date"}`,
  set_access: ({ entity }) => `{"entity": ${quoted(entity)}, "can": "see", "who": "signed-in"}`,
  add_page: ({ entity }) => `{"entity": ${quoted(entity)}, "pattern": "list"}`,
  rename_label: ({ entity }) =>
    `{"from": ${quoted(entity)}, "to": ${quoted(entity === 'Customers' ? 'Clients' : 'Customers')}}`,
  add_automation: ({ entity, email }) =>
    `{"name": "Welcome", "entity": ${quoted(entity)}, "when": "added", "do": "email", "to": ${quoted(email ?? 'me')}, "subject": "Welcome", "message": "Glad to work with you."}`,
  add_summary: ({ entity }) => `{"entity": ${quoted(entity)}, "show": "count"}`,
  remember: ({ entity }) => `{"term": "Records", "for": ${quoted(entity)}}`,
  change: ({ entity, detail }) =>
    detail === undefined
      ? undefined
      : `{"thing": ${quoted(detail)}, "in": ${quoted(entity)}, "setting": "required", "value": true}`,
  remove: ({ entity, detail }) =>
    detail === undefined ? undefined : `{"thing": ${quoted(detail)}, "in": ${quoted(entity)}}`,
}

/** The example call of `name`, on the app's own names when they are known and fit it. */
const exampleOf = (name: EditOperationDefinition['name'], names?: ExampleNames): string =>
  (names === undefined ? undefined : APP_EXAMPLES[name]?.(names)) ?? OPERATION_EXAMPLES[name]

/** The keys naming a new thing, which an example fills only when the call named it. */
const FRESH_KEYS: Readonly<Partial<Record<EditOperationDefinition['name'], readonly string[]>>> = {
  add_entities: ['entities'],
  add_field: ['name', 'kind'],
}

/** Whether `sent`, read as plainly meant, decodes closed: a whole call the operation accepts. */
const decodesClosed = (definition: EditOperationDefinition, sent: unknown): boolean => {
  const args = repairArguments(definition, sent)
  return (
    emptyNeededKey(definition, args) === undefined &&
    Schema.decodeUnknownOption(definition.arguments as Schema.Codec<unknown>)(args, {
      onExcessProperty: 'error',
    })._tag === 'Some'
  )
}

/**
 * The example call of `definition`, made of the names the call `sent` where
 * the operation takes them and the app's own names for the rest, always a
 * whole call that decodes; the operation's own example when nothing sent fits.
 */
const exampleFor = (
  definition: EditOperationDefinition,
  names: ExampleNames | undefined,
  sent: unknown
): string => {
  const example = exampleOf(definition.name, names)
  return (
    exampleKeepingCall(
      {
        levels: argumentLevelsOf(definition),
        example,
        fresh: FRESH_KEYS[definition.name] ?? [],
        wordsOf: (key) => WORD_LISTS.find(([listed]) => listed === key)?.[1],
        fits: (candidate) => decodesClosed(definition, candidate),
      },
      sent
    ) ?? example
  )
}

/**
 * The words introducing an operation's own example call: a shape to fill with
 * the app's names, never a call to make as it is, so the builder's reminder
 * to make a handed call passes over it.
 */
export const SHAPE_EXAMPLE_WORDS = "A call of this shape, with the app's own names:"

/** Whether `summary` already shows a call to make. */
export const showsCall = (summary: string): boolean => /\{"\w+":/.test(summary)

/**
 * `summary` with the operation's example call after it, keeping what the call
 * sent and on the app's own names when given; the operation's own example when
 * that one does not fit beside the reason. The reason always comes first and
 * whole: an example that fits beside it in no form is left out. A summary
 * already showing a call keeps it, and so does the refusal of a value.
 */
export const withExampleCall = (
  definition: EditOperationDefinition,
  summary: string,
  names?: ExampleNames,
  sent?: unknown
): string => {
  const fits = (call: unknown): boolean => decodesClosed(definition, call)
  if (showsCall(summary) || wouldRepeatRefusal(sent, fits)) return summary
  const shown = (call: string): string =>
    `${summary} ${SHAPE_EXAMPLE_WORDS} ${definition.name} ${call}.`
  return (
    [shown(exampleFor(definition, names, sent)), shown(exampleOf(definition.name, names))].find(
      (answer) => fitSummary(answer) === answer
    ) ?? summary
  )
}

/** A key sent at a level that does not take it but another one does, said with where it goes. */
const misplacedKey = (definition: EditOperationDefinition, args: unknown): string | undefined => {
  const example = definition.name === 'add_entities' ? OPERATION_EXAMPLES.add_entities : undefined
  if (example === undefined || !isRecord(args)) return undefined
  const levels = argumentLevelsOf(definition)
  return objectsByLevel(levels, args)
    .flatMap((objects, at) =>
      objects.flatMap((object) =>
        Object.keys(object)
          .filter((key) => !(levels[at]?.keys ?? []).includes(key))
          .flatMap((key) => {
            const home = levels
              .map((level, index) => ({ level, distance: Math.abs(index - at) }))
              .filter(({ level, distance }) => distance > 0 && level.keys.includes(key))
              .toSorted((a, b) => a.distance - b.distance)
              .at(0)
            return home === undefined
              ? []
              : [`"${key}" goes ${home.level.where}, as in ${example}. Nothing was changed.`]
          })
      )
    )
    .at(0)
}

/**
 * A key the call needs and was not sent, said with the words it takes when they
 * are a closed list, and where a word sent under another key belongs.
 */
const missingKey = (definition: EditOperationDefinition, args: unknown): string | undefined => {
  if (!isRecord(args)) return undefined
  const levels = argumentLevelsOf(definition)
  return objectsByLevel(levels, args)
    .flatMap((objects, at) =>
      objects.flatMap((object) =>
        (levels[at]?.keys ?? [])
          .filter((key) => !(levels[at]?.optional ?? []).includes(key) && !(key in object))
          .map((key) => {
            const words = WORD_LISTS.find(([listed]) => listed === key)?.[1]
            const sent = Object.values(object).find(
              (value): value is string => typeof value === 'string' && (words ?? []).includes(value)
            )
            const list = words === undefined ? '' : `: one of ${words.join(', ')}`
            const goes = sent === undefined ? '' : ` "${sent}" goes in ${key}.`
            return `"${key}" is missing${list}.${goes} Nothing was changed.`
          })
      )
    )
    .at(0)
}

/** Why the arguments do not fit, in words a small model can act on. */
const argumentsProblem = (definition: EditOperationDefinition, args: unknown): string => {
  const takes = `${definition.name} takes: ${keysOf(definition).join(', ')}.`
  if (!isRecord(args)) return `Send the arguments as one object. ${takes}`
  const word =
    wrongWord(args) ??
    misplacedKey(definition, args) ??
    missingKey(definition, args) ??
    keyTakenNowhere(definition, args)
  if (word !== undefined) return word
  return `A value of this call is missing, too long, or of the wrong type. Nothing was changed. ${takes}`
}

/**
 * The arguments, read as plainly meant (an empty value is no value; one kind of
 * thing written flat), refused when they name something out of reach, then
 * decoded closed; or the refusal saying what does not fit. A key the change needs, sent empty, is refused even where the decode
 * would take blank text.
 */
export const decodeArguments = (
  definition: EditOperationDefinition,
  sent: unknown
): { readonly args: unknown } | { readonly refused: EditOperationResult } => {
  const args = repairArguments(definition, sent)
  // Out of reach first: a call that would decode (an email "to" a Slack
  // channel) must never be written as something standing in for it.
  const beyond = outOfReach(definition.name, args)
  if (beyond !== undefined) return { refused: refused('out-of-reach', beyond) }
  const empty = emptyNeededKey(definition, args)
  if (empty !== undefined) return { refused: refused('invalid-arguments', empty) }
  const decoded = Schema.decodeUnknownOption(definition.arguments as Schema.Codec<unknown>)(args, {
    onExcessProperty: 'error',
  })
  if (decoded._tag === 'Some') return { args: decoded.value }
  return { refused: refused('invalid-arguments', argumentsProblem(definition, args)) }
}
