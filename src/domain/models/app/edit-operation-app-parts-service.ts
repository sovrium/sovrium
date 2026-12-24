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
 * a value of the wrong shape is skipped, never trusted. Also the one mapping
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
import type { Glossary } from './glossary'
import type { FieldKind } from '@/domain/models/api/config'

/** One detail of a kind of thing. */
export interface FieldPart {
  readonly name: string
  readonly display: string
  readonly type: string
  readonly id: number | undefined
  readonly raw: Readonly<Record<string, unknown>>
}

/** One kind of thing the app tracks (a table). */
export interface EntityPart {
  readonly name: string
  readonly id: number | undefined
  /** How the app names several of them: "Invoices". */
  readonly display: string
  readonly label: string | undefined
  readonly labelPlural: string | undefined
  readonly fields: readonly FieldPart[]
  /** Its access rules as written; empty when it declares none. */
  readonly permissions: Readonly<Record<string, unknown>>
}

/** A page or a form, and the kinds of thing it shows. */
export interface ScreenPart {
  readonly name: string
  readonly path: string
  readonly display: string
  /** Table name → the fields it shows, `'all'` when every one. */
  readonly shows: ReadonlyMap<string, readonly string[] | 'all'>
  /** Its top-level components as written; none for a form. */
  readonly components: readonly unknown[]
  /** The page as the file holds it, for an operation that rewrites it whole. */
  readonly raw: Readonly<Record<string, unknown>>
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

/** `due_date` → "Due date". */
export const humanize = (stored: string): string => {
  const words = stored.replace(/[_-]+/g, ' ').trim()
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

const readField = (raw: Readonly<Record<string, unknown>>): FieldPart | undefined => {
  const name = text(raw['name'])
  if (name === undefined) return undefined
  return {
    name,
    display: text(raw['label']) ?? humanize(name),
    type: text(raw['type']) ?? '',
    id: integer(raw['id']),
    raw,
  }
}

const readEntity = (raw: Readonly<Record<string, unknown>>): EntityPart | undefined => {
  const name = text(raw['name'])
  if (name === undefined) return undefined
  const label = text(raw['label'])
  const labelPlural = text(raw['labelPlural'])
  return {
    name,
    id: integer(raw['id']),
    display: labelPlural ?? (label === undefined ? humanize(name) : pluralOf(label)),
    label,
    labelPlural,
    fields: records(raw['fields']).flatMap((field) => readField(field) ?? []),
    permissions: isRecord(raw['permissions']) ? raw['permissions'] : {},
  }
}

const FIELD_KEYS = new Set(['field', 'dateField', 'endDateField', 'labelField', 'column'])

/** Every field name a component subtree mentions. */
const fieldsMentioned = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap(fieldsMentioned)
  if (!isRecord(node)) return []
  return Object.entries(node).flatMap(([key, value]) =>
    FIELD_KEYS.has(key) && typeof value === 'string' ? [value] : fieldsMentioned(value)
  )
}

/** Each table a component tree shows, with the fields it names (`'all'` for none named). */
const tablesShown = (
  node: unknown
): ReadonlyArray<readonly [string, readonly string[] | 'all']> => {
  if (Array.isArray(node)) return node.flatMap(tablesShown)
  if (!isRecord(node)) return []
  const source = isRecord(node['dataSource']) ? text(node['dataSource']['table']) : undefined
  if (source !== undefined) {
    const named = fieldsMentioned(node)
    return [[source, named.length === 0 ? 'all' : named]]
  }
  return Object.values(node).flatMap(tablesShown)
}

const readPage = (raw: Readonly<Record<string, unknown>>): ScreenPart | undefined => {
  const name = text(raw['name'])
  const path = text(raw['path'])
  if (name === undefined || path === undefined) return undefined
  return {
    name,
    path,
    display: humanize(name),
    shows: new Map(tablesShown(raw['components'])),
    components: Array.isArray(raw['components']) ? raw['components'] : [],
    raw,
  }
}

const readForm = (raw: Readonly<Record<string, unknown>>): ScreenPart | undefined => {
  const name = text(raw['name'])
  if (name === undefined) return undefined
  const table = isRecord(raw['submitTo']) ? text(raw['submitTo']['table']) : undefined
  return {
    name,
    path: text(raw['path']) ?? `/forms/${name}`,
    display: text(raw['title']) ?? humanize(name),
    shows: new Map(table === undefined ? [] : [[table, 'all' as const]]),
    components: [],
    raw,
  }
}

/** Read the parts of a configuration as parsed. */
export const readAppParts = (parsed: unknown): AppParts => {
  const root = isRecord(parsed) ? parsed : {}
  const forms = records(root['forms'])
  return {
    entities: records(root['tables']).flatMap((table) => readEntity(table) ?? []),
    pages: records(root['pages']).flatMap((page) => readPage(page) ?? []),
    forms: forms.flatMap((form) => readForm(form) ?? []),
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

/** Every name an entity answers to. */
const entityNames = (entity: EntityPart): readonly string[] => [
  entity.name,
  entity.display,
  ...(entity.label === undefined ? [] : [entity.label]),
]

/** The entity a person named, or the nearest names when none is. */
export const resolveEntity = (
  parts: AppParts,
  said: string
): { readonly entity: EntityPart } | { readonly suggestions: readonly string[] } => {
  const entity = parts.entities.find((candidate) =>
    entityNames(candidate).some((name) => isSameBusinessName(said, name))
  )
  if (entity !== undefined) return { entity }
  return {
    suggestions: nearestBusinessNames(
      said,
      parts.entities.map((candidate) => candidate.display)
    ),
  }
}

/** The page a person named, by its title, its stored name or its address (`/invoices`). */
export const resolvePage = (parts: AppParts, said: string): ScreenPart | undefined => {
  const trimmed = said.trim()
  if (trimmed.startsWith('/')) return parts.pages.find((page) => page.path === trimmed)
  return parts.pages.find(
    (page) =>
      isSameBusinessName(said, page.name) ||
      isSameBusinessName(said, page.display) ||
      page.path === `/${trimmed.toLowerCase()}`
  )
}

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

/** The detail of `entity` a person named, by stored name or label. */
export const resolveField = (entity: EntityPart, said: string): FieldPart | undefined =>
  entity.fields.find(
    (field) => isSameBusinessName(said, field.name) || isSameBusinessName(said, field.display)
  )

/** The page that shows `table` (and `field`, when given) best: a page, else a form. */
export const showMeFor = (parts: AppParts, table: string, field?: string): string | undefined => {
  const showing = [...parts.pages, ...parts.forms].filter((screen) => screen.shows.has(table))
  const withField = showing.find((screen) => {
    const shown = screen.shows.get(table)
    return field === undefined || shown === 'all' || (shown ?? []).includes(field)
  })
  return (withField ?? showing[0])?.path
}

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
