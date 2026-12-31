/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one reader may not read, per table and across tables, and which of it an
 * object of an island's props is judged by (`island-props-for-reader.ts`).
 */

import { recordFieldRefsIn } from '@/domain/models/app/pages/substitute-record-vars'
import { TABLE_NAMING_PATHS, type KeyedMaps } from './island-props-reader-keys'

/** What one reader may not read of one table, or of every table at once. */
export interface ReaderFieldScope {
  /** The names of the fields she may not read. */
  readonly hiddenNames: ReadonlySet<string>
  /** Their labels and option values, none of them also a readable field's. */
  readonly hiddenTerms: ReadonlySet<string>
  /** The names and terms above hidden through a view alone: a key among them may be a config word. */
  readonly throughView?: ReadonlySet<string>
  /** Every field the table declares, read or not: what a field description can name. */
  readonly fieldNames?: ReadonlySet<string>
  /** Every label and option of its fields, read or not. */
  readonly terms?: ReadonlySet<string>
  /** The option values and labels of the fields she may read. */
  readonly shownOptions?: ReadonlySet<string>
}

/** A reader's hidden fields, per table and across every table. */
export interface ReaderFieldModel {
  readonly byTable: ReadonlyMap<string, ReaderFieldScope>
  /** The tables that answer her nothing: what she may not read of each, through its views. */
  readonly throughView?: ReadonlyMap<string, ReaderFieldScope>
  /** The same through each view listing its fields, by {@link viewKeyOf}: its list decides there. */
  readonly byView?: ReadonlyMap<string, ReaderFieldScope>
  /** The names and terms hidden on every table that declares them. */
  readonly everywhere: ReaderFieldScope
  /** Every table's declared field names, read or not: what a description of its fields names. */
  readonly tableFields?: ReadonlyMap<string, ReadonlySet<string>>
  /** The maps keyed by field or option value; the engine's own list (`KEYED_MAPS`) when absent. */
  readonly keyedMaps?: KeyedMaps
  /**
   * The page's forms are drawn with every question their author wrote, and left
   * whole; its steps send every value their author wrote.
   */
  readonly keepsQuestions?: boolean
  /**
   * The walk is over a component's own configuration, before it is drawn: a
   * component nested there with a binding of its own names the fields of what IT
   * reads, and is reduced by its own answer (`component-for-served-fields.ts`).
   */
  readonly leavesBound?: boolean
}

export const EMPTY_SCOPE: ReaderFieldScope = { hiddenNames: new Set(), hiddenTerms: new Set() }

/** True when the model hides nothing at all — the walk has nothing to do. */
export function hidesNothing(model: ReaderFieldModel): boolean {
  return (
    model.everywhere.hiddenNames.size === 0 &&
    [model.byTable, model.throughView, model.byView]
      .flatMap((scopes) => [...(scopes?.values() ?? [])])
      .every((scope) => scope.hiddenNames.size === 0)
  )
}

/** Whether `key` is a hidden field's name, label or option value in `scope`. */
export const hidesKey = (key: string, scope: ReaderFieldScope): boolean =>
  scope.hiddenNames.has(key) || scope.hiddenTerms.has(key)

/** A table's scope with what is hidden on every table, which no view loosens. */
export const withEverywhere = (
  own: ReaderFieldScope,
  wide: ReaderFieldScope
): ReaderFieldScope => ({
  hiddenNames: new Set([...own.hiddenNames, ...wide.hiddenNames]),
  hiddenTerms: new Set([...own.hiddenTerms, ...wide.hiddenTerms]),
  ...(own.throughView && {
    throughView: new Set([...own.throughView].filter((key) => !hidesKey(key, wide))),
  }),
  fieldNames: new Set([...(own.fieldNames ?? []), ...(wide.fieldNames ?? [])]),
  ...(own.terms && { terms: own.terms }),
  ...(own.shownOptions && { shownOptions: own.shownOptions }),
})

/**
 * Whether `text`, where an option value stands, is one a reader may be told
 * though a field hidden through the view has that name: an option of a field she
 * may read, and none of a hidden field's own words.
 */
export const isShownOption = (text: string, scope: ReaderFieldScope): boolean =>
  scope.throughView?.has(text) === true &&
  scope.shownOptions?.has(text) === true &&
  !scope.hiddenTerms.has(text)

export type Bag = Readonly<Record<string, unknown>>

export const bagOf = (value: unknown): Bag | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Bag) : undefined

/** The table an object says it is about, when it names one ({@link TABLE_NAMING_PATHS}). */
export function tableNamedBy(bag: Bag): string | undefined {
  const named = TABLE_NAMING_PATHS.map((path) =>
    path.reduce<unknown>((value, key) => bagOf(value)?.[key], bag)
  ).find((value) => typeof value === 'string')
  return named as string | undefined
}

/** The key of one view of a table in {@link ReaderFieldModel.byView}. */
export const viewKeyOf = (table: string, view: string): string => JSON.stringify([table, view])

/** What an object reads through a view: the table, and the `view` named beside it. */
function viewReadBy(bag: Bag): { readonly table: string; readonly view: string } | undefined {
  return TABLE_NAMING_PATHS.flatMap((path) => {
    const holder = path.slice(0, -1).reduce<unknown>((value, key) => bagOf(value)?.[key], bag)
    const { [path.at(-1) ?? '']: table, view } = bagOf(holder) ?? {}
    return typeof table === 'string' && typeof view === 'string' ? [{ table, view }] : []
  })[0]
}

/** A scope read through a view: the names it hides may be config words of the component's. */
export const viewedScope = (scope: ReaderFieldScope): ReaderFieldScope => ({
  ...scope,
  throughView: new Set([...scope.hiddenNames, ...scope.hiddenTerms]),
})

/**
 * The model an object and everything nested in it are judged by: a table it
 * reads through a view counts among the tables read (`throughView`, or that
 * view's own list in `byView`), its scope saying so.
 */
export function modelWithin(bag: Bag, model: ReaderFieldModel): ReaderFieldModel {
  if (model.throughView === undefined || model.throughView.size === 0) return model
  const read = viewReadBy(bag)
  if (read === undefined || model.byTable.has(read.table)) return model
  const scope =
    model.byView?.get(viewKeyOf(read.table, read.view)) ?? model.throughView.get(read.table)
  if (scope === undefined) return model
  return { ...model, byTable: new Map([...model.byTable, [read.table, viewedScope(scope)]]) }
}

/**
 * The model a form editing a record is judged by, its record apart: on a page
 * keeping its author's questions, the form's `fields` hold those its reader may
 * fill, read or not, so a name asked there is hidden nowhere in the form.
 */
export function modelAskedBy(bag: Bag, model: ReaderFieldModel): ReaderFieldModel {
  const fields = Array.isArray(bag['fields']) ? bag['fields'] : []
  const asked = new Set(fields.map((field: unknown) => bagOf(field)?.['name']))
  const opened = (scope: ReaderFieldScope): ReaderFieldScope => ({
    ...scope,
    hiddenNames: new Set([...scope.hiddenNames].filter((name) => !asked.has(name))),
  })
  return {
    ...model,
    everywhere: opened(model.everywhere),
    byTable: new Map([...model.byTable].map(([table, scope]) => [table, opened(scope)] as const)),
  }
}

/** True for a string whose `$record.` template reads a field hidden in `scope`. */
export const readsHidden = (value: string, scope: ReaderFieldScope): boolean =>
  recordFieldRefsIn(value).some((field) => scope.hiddenNames.has(field))

/** True for a string that names a field hidden in `scope`. */
export const namesHidden = (value: string, scope: ReaderFieldScope): boolean =>
  scope.hiddenNames.has(value) || readsHidden(value, scope)

/** Whether `name` is a field the table declares, or one hidden from her. */
const isNamed = (name: string, scope: ReaderFieldScope): boolean =>
  scope.hiddenNames.has(name) || scope.fieldNames?.has(name) === true

/** What may stand beside the names in a list of fields: the direction one is sorted in. */
const SORT_DIRECTION = /^(?:asc|desc)$/i

/**
 * True for a string made of names, one of them hidden in `scope`: a sort key
 * (`-grade`), a list (`full_name,grade`), a path (`grade.name`), a call. A
 * sentence is none: with spaces in it, every word has to be a field's name.
 */
export function listsHidden(value: string, scope: ReaderFieldScope): boolean {
  const words = value.match(/\w+/g) ?? []
  if (!words.some((word) => scope.hiddenNames.has(word))) return false
  if (!/\s/.test(value.trim())) return true
  return value
    .split(/[\s,;]+/)
    .map((part) => /\w+/.exec(part)?.[0])
    .every((name) => name === undefined || SORT_DIRECTION.test(name) || isNamed(name, scope))
}
