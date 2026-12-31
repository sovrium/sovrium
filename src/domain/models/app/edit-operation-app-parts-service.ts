/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app as an edit operation sees it: the kinds of thing it tracks, their
 * details, the pages that show them and the roles it has, each named the way
 * the person sees it.
 *
 * Read from the configuration as written (`$ref` resolved, not decoded), so a
 * name is what the person typed, and narrowed field by field rather than cast:
 * a value of the wrong shape is skipped, never trusted. A name the file writes
 * as a translation key is read as its word in the app's default language
 * (`edit-operation-app-words-service.ts`), the key kept beside it (`written`)
 * for what is compared with the file or copied into it. Also the one mapping
 * between the business words of a detail's kind and the field types they
 * stand for, so the words a model chooses from and the words a person reads
 * back in a summary are the same list.
 */

import {
  isSameBusinessName,
  nearestBusinessNames,
  pluralOf,
  singularOf,
  storedNameOf,
} from '@/domain/kernel/matching/business-name-match'
import {
  appLanguagesOf,
  appWordReaderOf,
  humanize,
  shownWordsReaderOf,
  type AppShownWordsReader,
  type AppWordReader,
} from './edit-operation-app-words-service'
import { givenIn, givenTablesOf, type GivenTable } from './edit-operation-given-detail-service'
import {
  calledAs,
  calledExactly,
  namesSaid,
  type NameTiers,
} from './edit-operation-said-name-service'
import { readScreens, type ScreenPart } from './edit-operation-screen-parts-service'
import { toldApart } from './edit-operation-told-apart-service'
import type { Glossary } from './glossary'
import type { FieldKind } from '@/domain/models/api/config'

/** One detail of a kind of thing. */
export interface FieldPart {
  readonly name: string
  readonly display: string
  /** Every word the app shows for it: what an answer calls it, then each language's. */
  readonly shown: NameTiers
  /** Its name as the file writes it: a translation key where it holds one. */
  readonly written: string
  /** The words the app shows for each of its choices, what an answer calls it first. */
  readonly choices: readonly (readonly string[])[]
  readonly type: string
  readonly id: number | undefined
  readonly raw: Readonly<Record<string, unknown>>
  /** The detail its value reads as: what it gives when the app works it out, else itself. */
  readonly given: Readonly<Record<string, unknown>>
}

/** One kind of thing the app tracks (a table). */
export interface EntityPart {
  readonly name: string
  readonly id: number | undefined
  /** How the app names several of them: "Invoices"; "Lines of Invoices" when others are "Lines" too. */
  readonly display: string
  /** Every word the app shows for it, for one and for several: its own language's, then each one's. */
  readonly shown: NameTiers
  /** Set when the app shows another kind of thing under the same name. */
  readonly isToldApart?: true
  readonly label: string | undefined
  readonly labelPlural: string | undefined
  /** Its names as the file writes them, for one and for several: translation keys where it holds them. */
  readonly written: { readonly one: string; readonly many: string }
  readonly fields: readonly FieldPart[]
  /** The table as the file holds it, its two names as the app declares them. */
  readonly raw: Readonly<Record<string, unknown>>
  /** Its access rules as written; empty when it declares none. */
  readonly permissions: Readonly<Record<string, unknown>>
}

/** An automation, by its stored name, as written. */
export interface AutomationPart {
  readonly name: string
  readonly raw: Readonly<Record<string, unknown>>
}

/** A storage bucket of the app: its name, and whether anyone may open its files. */
export interface BucketPart {
  readonly name: string
  readonly public: boolean
}

/** Everything an operation reads. */
export interface AppParts {
  /** The app's storage buckets; absent when an operation does not read them. */
  readonly buckets?: readonly BucketPart[] | undefined
  readonly entities: readonly EntityPart[]
  readonly pages: readonly ScreenPart[]
  readonly forms: readonly ScreenPart[]
  readonly formIds: readonly number[]
  readonly automations: readonly AutomationPart[]
  /** The business's own words, when the app records them: names a search also answers to. */
  readonly glossary?: Glossary | undefined
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const records = (value: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

const integer = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) ? value : undefined

/** How a name as written is read: its word in the app's own language, and in each one. */
interface WordReaders {
  readonly word: AppWordReader
  readonly words: AppShownWordsReader
}

/** The words of each choice a detail offers: its label in each language, then its value. */
const choicesOf = (
  raw: Readonly<Record<string, unknown>>,
  words: AppShownWordsReader
): readonly (readonly string[])[] =>
  (Array.isArray(raw['options']) ? raw['options'] : []).flatMap((option: unknown) => {
    const { label, value }: Readonly<Record<string, unknown>> = isRecord(option)
      ? option
      : { value: option }
    const said = [...words(label), ...(text(value) === undefined ? [] : [String(value)])]
    return said.length === 0 ? [] : [said]
  })

const readField = (
  raw: Readonly<Record<string, unknown>>,
  given: Readonly<Record<string, unknown>>,
  { word, words }: WordReaders
): FieldPart | undefined => {
  const name = text(raw['name'])
  if (name === undefined) return undefined
  const display = word(raw['label']) ?? humanize(name)
  return {
    name,
    display,
    shown: [[display], words(raw['label'])],
    written: text(raw['label']) ?? humanize(name),
    choices: choicesOf(raw, words),
    type: text(raw['type']) ?? '',
    id: integer(raw['id']),
    raw,
    given,
  }
}

const readEntity = (
  raw: Readonly<Record<string, unknown>>,
  tables: readonly GivenTable[],
  readers: WordReaders
): EntityPart | undefined => {
  const { word, words } = readers
  const name = text(raw['name'])
  if (name === undefined) return undefined
  const label = word(raw['label'])
  const labelPlural = word(raw['labelPlural'])
  const display = labelPlural ?? (label === undefined ? humanize(name) : pluralOf(label))
  return {
    name,
    id: integer(raw['id']),
    display,
    shown: [
      [display],
      ...(label === undefined ? [] : [[label]]),
      [...words(raw['labelPlural']), ...words(raw['label'])],
    ],
    label,
    labelPlural,
    written: {
      one: text(raw['label']) ?? singularOf(display),
      many: text(raw['labelPlural']) ?? display,
    },
    fields: records(raw['fields']).flatMap(
      (field) => readField(field, givenIn(field, name, tables), readers) ?? []
    ),
    raw,
    permissions: isRecord(raw['permissions']) ? raw['permissions'] : {},
  }
}

/** Read the parts of a configuration as parsed. */
export const readAppParts = (parsed: unknown): AppParts => {
  const root = isRecord(parsed) ? parsed : {}
  const forms = records(root['forms'])
  const tables = givenTablesOf(records(root['tables']))
  const readers = { word: appWordReaderOf(parsed), words: shownWordsReaderOf(parsed) }
  const screens = readScreens(root, readers.words)
  return {
    entities: toldApart(
      records(root['tables']).flatMap((table) => readEntity(table, tables, readers) ?? []),
      screens.pages,
      appLanguagesOf(parsed)[0]?.code
    ),
    ...screens,
    formIds: forms.flatMap((form) => integer(form['id']) ?? []),
    buckets: records(root['buckets']).flatMap((raw) => {
      const name = text(raw['name'])
      return name === undefined ? [] : [{ name, public: raw['public'] === true }]
    }),
    automations: records(root['automations']).flatMap((raw) => {
      const name = text(raw['name'])
      return name === undefined ? [] : [{ name, raw }]
    }),
  }
}

/** The names a part answers to: every word the app shows for it, then the one it is stored under. */
const namesOf = (part: { readonly name: string; readonly shown: NameTiers }): NameTiers => [
  ...part.shown,
  [part.name],
]

/** The kinds of thing a person named: several when the app shows them under the same name. */
export const entitiesNamed = (parts: AppParts, said: string): readonly EntityPart[] =>
  calledAs(parts.entities, said, namesOf)

/** The one entity a person named, or the names to offer: of each when there are several, else the nearest. */
export const resolveEntity = (
  parts: AppParts,
  said: string
): { readonly entity: EntityPart } | { readonly suggestions: readonly string[] } => {
  const [entity, ...others] = entitiesNamed(parts, said)
  if (entity !== undefined && others.length === 0) return { entity }
  if (entity !== undefined)
    return { suggestions: [entity, ...others].map(({ display }) => display) }
  return {
    suggestions: nearestBusinessNames(
      said,
      parts.entities.map((candidate) => candidate.display)
    ),
  }
}

/** The kind of thing the app already calls exactly `name`, in any of its languages: a new one may not. */
export const entityCalled = (parts: AppParts, name: string): EntityPart | undefined =>
  calledExactly(parts.entities, name, namesOf)[0]

/** The pages or forms a person named: by an address (`/invoices`), or by any word the app shows for them. */
export const screensNamed = (
  screens: readonly ScreenPart[],
  said: string
): readonly ScreenPart[] => {
  const trimmed = said.trim()
  if (trimmed.startsWith('/')) return screens.filter((screen) => screen.path === trimmed)
  const named = calledAs(screens, said, namesOf)
  return named.length > 0
    ? named
    : screens.filter((screen) => screen.path === `/${trimmed.toLowerCase()}`)
}

/** Whether `said` names a page as such ("the clients page"), and no kind of thing is called just that. */
export const saysPage = (parts: AppParts, said: string): boolean =>
  entityCalled(parts, said) === undefined && namesSaid(said).some(({ part }) => part === 'page')

/** The page a person named. */
export const resolvePage = (parts: AppParts, said: string): ScreenPart | undefined =>
  screensNamed(parts.pages, said)[0]

/** The automation a person named: by its name as said, or the stored name it was given. */
export const resolveAutomation = (parts: AppParts, said: string): AutomationPart | undefined => {
  const stored = storedNameOf(said)?.replaceAll('_', '-')
  return parts.automations.find(
    (automation) =>
      automation.name === stored ||
      isSameBusinessName(said, automation.name) ||
      isSameBusinessName(said, humanize(automation.name))
  )
}

/** The kind of thing an automation acts on: the table its trigger names, else the first its steps read. */
export const automationTableOf = (raw: Readonly<Record<string, unknown>>): string | undefined => {
  const find = (node: unknown): string | undefined => {
    if (Array.isArray(node)) return node.map(find).find((table) => table !== undefined)
    if (!isRecord(node)) return undefined
    if (typeof node['table'] === 'string') return node['table']
    return Object.values(node)
      .map(find)
      .find((table) => table !== undefined)
  }
  return find(raw['trigger']) ?? find(raw['actions'])
}

/** The detail of `entity` a person named, by any word the app shows for it or its stored name. */
export const resolveField = (entity: EntityPart, said: string): FieldPart | undefined =>
  calledAs(entity.fields, said, namesOf)[0]

/** The detail `entity` already calls exactly `name`, in any language of the app: a new one may not. */
export const fieldCalled = (entity: EntityPart, name: string): FieldPart | undefined =>
  calledExactly(entity.fields, name, namesOf)[0]

/** Whether `name` is the detail's name in the app's own language, or the one it is stored under. */
export const isOwnName = (field: FieldPart, name: string): boolean =>
  [field.display, field.name].some((known) => isSameBusinessName(name, known))

/** The business word of each field kind, and the field type it is written as. */
const KIND_TYPES: Readonly<Record<FieldKind, string>> = {
  text: 'single-line-text',
  'long-text': 'long-text',
  'rich-text': 'rich-text',
  number: 'decimal',
  money: 'currency',
  percent: 'percentage',
  rating: 'rating',
  date: 'date',
  'date-and-time': 'datetime',
  time: 'time',
  duration: 'duration',
  'yes-no': 'checkbox',
  choice: 'single-select',
  choices: 'multi-select',
  status: 'status',
  email: 'email',
  phone: 'phone-number',
  'web-address': 'url',
  person: 'user',
  link: 'relationship',
  file: 'single-attachment',
  files: 'multiple-attachments',
  'added-on': 'created-at',
  'added-by': 'created-by',
  'changed-on': 'updated-at',
  'number-in-order': 'autonumber',
}

/** Field types that read as a kind they were not written from. */
const TYPE_ALIASES: Readonly<Record<string, FieldKind>> = {
  number: 'number',
  integer: 'number',
}

/** The kinds a record holds one of a list of options in: a board or a chart groups by them. */
export const isChoiceKind = (kind: FieldKind | undefined): boolean =>
  kind === 'choice' || kind === 'status'

/** The options of a choice or status detail, as their values: plain or `{ value }`. */
export const optionValuesOf = (field: FieldPart): readonly string[] =>
  (Array.isArray(field.raw['options']) ? field.raw['options'] : []).flatMap((option: unknown) => {
    if (typeof option === 'string') return [option]
    const value =
      typeof option === 'object' && option !== null
        ? (option as { readonly value?: unknown }).value
        : undefined
    return typeof value === 'string' ? [value] : []
  })

/** The field type a kind is written as. */
export const typeOfKind = (kind: FieldKind): string => KIND_TYPES[kind]

/** The kind a field type reads as, or `undefined` for a type no kind names. */
export const kindOfType = (type: string): FieldKind | undefined =>
  TYPE_ALIASES[type] ??
  (Object.entries(KIND_TYPES).find(([, written]) => written === type)?.[0] as FieldKind | undefined)

/** "money", or "another kind" for a type no business word names. */
export const kindWordOf = (type: string): string => kindOfType(type) ?? 'another kind'

/** The singular the app uses for one of an entity: "Invoice". */
export const singularDisplayOf = (entity: EntityPart): string =>
  entity.label ?? singularOf(entity.display)
