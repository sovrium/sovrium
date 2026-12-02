/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One island's props as their reader may see them: nothing in them names a
 * field she may not read.
 *
 * Every island props object is written into the page, so whatever it carries
 * is readable with "view source". Per-component narrowing (`caller-table-
 * inputs.ts`, `record-view-for-reader.ts`) decides what each component DRAWS
 * for her; this walk is the structural guarantee behind it, applied to the
 * whole payload of every island at the one place the page is emitted
 * (`page-payload-for-reader.ts`), so a component nobody has narrowed yet is
 * covered without opting in. It knows no component type. It reads the shape:
 *
 *  - a string value that IS a hidden field's name (`rowColorField`,
 *    `searchFields[]`, `kpiAggregate.field`) is dropped — the key, or the
 *    array element;
 *  - a string value whose `$record.` template names a hidden field (a card
 *    line, an event's path, a list item's subtitle) is dropped the same way —
 *    except a `url` button's `url`, which loses only the hidden tokens, so the
 *    button stays drawn and opens its address with that part empty;
 *  - when the dropped value sat under a key that says what its object is ABOUT
 *    (`field`, `name`, `path`, `content`, …), the whole object goes with it:
 *    a column, a form input, a card line, a navigation action — the part,
 *    never a husk of it;
 *  - a key that IS a hidden field's name, label or option value is dropped
 *    (`fieldMeta.<name>`, `rowColorFieldColors.<option>`), and so is every
 *    sibling key derived from a dropped one (`rowColorField` takes
 *    `rowColorFieldColors` with it) — except the attributes (`name`, `field`,
 *    `label`, `type`) of an entry in a list of field descriptions (`fields`,
 *    `columns`, `inputs`) that names a field its table declares — recognised
 *    by where it sits and what it names, its field judged by that value
 *    instead; any other entry there is judged key by key, as a record is.
 *
 * Inside the rows a payload carries (`records`, `rows`, …) and an option list,
 * only KEYS are judged: a stored value is the reader's data, never a field
 * reference, and it was read through the records API's own mask already.
 *
 * Which fields are hidden is the table's: an object that names its table
 * (`table`, `dataSource.table`) is judged against that table's hidden fields,
 * and against the names hidden on EVERY table that declares them — the only
 * ones an object naming no table can be judged against without dropping a
 * readable field of another table that happens to share the name.
 */

import { recordFieldRefsIn } from '@/domain/models/app/pages/substitute-record-vars'
import { buttonUrlForReader } from '@/domain/models/app/tables/fields/field-types/advanced/button-url-redaction-service'
import {
  DATA_KEYS,
  DESCRIPTOR_ATTRIBUTES,
  FIELD_DESCRIPTION_LIST_KEYS,
  REFERENCE_KEYS,
  STRUCTURAL_KEYS,
  TABLE_NAMING_PATHS,
} from './island-props-reader-keys'

/** What one reader may not read of one table, or of every table at once. */
export interface ReaderFieldScope {
  /** The names of the fields she may not read. */
  readonly hiddenNames: ReadonlySet<string>
  /** Their labels and option values, none of them also a readable field's. */
  readonly hiddenTerms: ReadonlySet<string>
  /** Every field the table declares, read or not: what a field description can name. */
  readonly fieldNames?: ReadonlySet<string>
}

/** A reader's hidden fields, per table and across every table. */
export interface ReaderFieldModel {
  readonly byTable: ReadonlyMap<string, ReaderFieldScope>
  /** The names and terms hidden on every table that declares them. */
  readonly everywhere: ReaderFieldScope
  /** Every table's declared field names, read or not: what a description of its fields names. */
  readonly tableFields?: ReadonlyMap<string, ReadonlySet<string>>
}

/** The marker a dropped value travels up the walk as. */
const DROP: unique symbol = Symbol('drop')
type Walked = unknown

const EMPTY_SCOPE: ReaderFieldScope = { hiddenNames: new Set(), hiddenTerms: new Set() }

/** True when the model hides nothing at all — the walk has nothing to do. */
export function hidesNothing(model: ReaderFieldModel): boolean {
  return (
    model.everywhere.hiddenNames.size === 0 &&
    [...model.byTable.values()].every((scope) => scope.hiddenNames.size === 0)
  )
}

/** Two scopes as one. */
const union = (a: ReaderFieldScope, b: ReaderFieldScope): ReaderFieldScope => ({
  hiddenNames: new Set([...a.hiddenNames, ...b.hiddenNames]),
  hiddenTerms: new Set([...a.hiddenTerms, ...b.hiddenTerms]),
  fieldNames: new Set([...(a.fieldNames ?? []), ...(b.fieldNames ?? [])]),
})

type Bag = Readonly<Record<string, unknown>>

const bagOf = (value: unknown): Bag | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Bag) : undefined

/** The table an object says it is about, when it names one ({@link TABLE_NAMING_PATHS}). */
function tableNamedBy(bag: Bag): string | undefined {
  const named = TABLE_NAMING_PATHS.map((path) =>
    path.reduce<unknown>((value, key) => bagOf(value)?.[key], bag)
  ).find((value) => typeof value === 'string')
  return named as string | undefined
}

interface WalkContext {
  readonly model: ReaderFieldModel
  readonly scope: ReaderFieldScope
  /** Inside stored values or an option list: only keys are judged. */
  readonly inData: boolean
  /** The value sits under a descriptor list's key ({@link FIELD_DESCRIPTION_LIST_KEYS}). */
  readonly underDescriptorList?: boolean
  /** The object is an entry of a descriptor list: it DESCRIBES a field, its keys are attributes. */
  readonly describing?: boolean
  /** The table the walk is inside, named by this object or the nearest one above. */
  readonly table?: string | undefined
  /** The scope this object's NESTED values are judged in, when its own differs. */
  readonly childScope?: ReaderFieldScope
  /** An HTML string that itself carries island props (a server-rendered panel). */
  readonly scrubHtml: (html: string) => string
}

/** True for a string that names a field hidden in `scope`. */
function namesHidden(value: string, scope: ReaderFieldScope): boolean {
  return (
    scope.hiddenNames.has(value) ||
    recordFieldRefsIn(value).some((field) => scope.hiddenNames.has(field))
  )
}

function walkString(value: string, ctx: WalkContext): Walked {
  if (value.includes('data-island-props=')) return ctx.scrubHtml(value)
  if (ctx.inData) return value
  return namesHidden(value, ctx.scope) ? DROP : value
}

function walkArray(values: readonly unknown[], ctx: WalkContext): Walked {
  // Each entry of a descriptor list describes one field; nothing deeper does.
  const entryCtx = { ...ctx, underDescriptorList: false, describing: ctx.underDescriptorList }
  const walked = values.map((value) => walkValue(value, entryCtx))
  const kept = walked.filter((value) => value !== DROP)
  return kept.length === values.length && walked.every((value, i) => value === values[i])
    ? values
    : kept
}

/** The scope an object is judged in: its own table's, when it names one. */
function scopeOf(bag: Bag, ctx: WalkContext): ReaderFieldScope {
  const table = tableNamedBy(bag)
  if (table === undefined) return ctx.scope
  return union(ctx.model.byTable.get(table) ?? EMPTY_SCOPE, ctx.model.everywhere)
}

/**
 * One key of an object: kept as walked; omitted, being itself a hidden name;
 * dropped, its value naming a hidden field — which takes its derived siblings
 * along; or dropping its whole object.
 */
type KeyOutcome =
  | { readonly kind: 'keep'; readonly key: string; readonly value: unknown }
  | { readonly kind: 'omit' }
  | { readonly kind: 'drop'; readonly key: string }
  | { readonly kind: 'dropObject' }

/**
 * Whether a key is itself a hidden field's name, label or option value — left
 * out with its value. A field description's own attributes
 * ({@link DESCRIPTOR_ATTRIBUTES}) are never fields; any other key of it still is.
 */
function isHiddenKey(key: string, ctx: WalkContext): boolean {
  if (ctx.describing === true && DESCRIPTOR_ATTRIBUTES.has(key)) return false
  return ctx.scope.hiddenNames.has(key) || ctx.scope.hiddenTerms.has(key)
}

/**
 * The context a key's value is walked in. A description's own strings are
 * judged against its table; anything nested in it, in the wider scope, as before.
 */
function childContextOf(key: string, value: unknown, ctx: WalkContext): WalkContext {
  const inData = ctx.inData || DATA_KEYS.has(key)
  const underDescriptorList = !inData && FIELD_DESCRIPTION_LIST_KEYS.has(key)
  const scope = typeof value === 'string' ? ctx.scope : (ctx.childScope ?? ctx.scope)
  return { ...ctx, scope, inData, underDescriptorList, describing: false, childScope: undefined }
}

function walkEntry(key: string, value: unknown, ctx: WalkContext): KeyOutcome {
  if (isHiddenKey(key, ctx)) return { kind: 'omit' }
  if (STRUCTURAL_KEYS.has(key) && typeof value === 'string') return { kind: 'keep', key, value }
  const walked = walkValue(value, childContextOf(key, value, ctx))
  if (walked !== DROP) return { kind: 'keep', key, value: walked }
  return REFERENCE_KEYS.has(key) && !ctx.inData ? { kind: 'dropObject' } : { kind: 'drop', key }
}

/**
 * A `url` button's config with the tokens naming a hidden field taken out of
 * its `url`: the button stays drawn, and the browser resolves what is left
 * against the record she holds, where the hidden field is absent anyway.
 */
function withButtonUrlForReader(bag: Bag, ctx: WalkContext): Bag {
  const { url } = bag
  if (ctx.inData || bag['action'] !== 'url' || typeof url !== 'string') return bag
  const kept = buttonUrlForReader(url, (field) => ctx.scope.hiddenNames.has(field))
  // Nothing left to open: the url still names the hidden field, so the walk
  // drops the button whole, as it drops any part naming one.
  return kept === undefined || kept === url ? bag : { ...bag, url: kept }
}

/**
 * Whether an entry of a description list really describes a field: its `name`
 * or `field` is one the table in scope declares. Any other entry there (a row of
 * values a component put under `columns`) is judged key by key, as a record is.
 */
function namesAField(bag: Bag, scope: ReaderFieldScope, declared?: ReadonlySet<string>): boolean {
  return [bag['name'], bag['field']].some(
    (named) =>
      typeof named === 'string' &&
      (scope.hiddenNames.has(named) ||
        scope.fieldNames?.has(named) === true ||
        declared?.has(named) === true)
  )
}

/** Whether the description's `name` or `field` is a field its own table declares. */
const declaresOwnField = (bag: Bag, declared: ReadonlySet<string> | undefined): boolean =>
  [bag['name'], bag['field']].some(
    (named) => typeof named === 'string' && declared?.has(named) === true
  )

/**
 * The scope a description is judged in: its own table's, when the reader model
 * holds it — never the names hidden on OTHER tables, which would strip a field
 * of this table that only shares a name with one hidden elsewhere. A table the
 * model does not hold keeps the wider scope: nothing is judged more loosely.
 */
function descriptionScope(ctx: WalkContext, table: string | undefined, wide: ReaderFieldScope) {
  const own = table === undefined ? undefined : ctx.model.byTable.get(table)
  return own === undefined ? wide : own
}

/**
 * The context an object's keys are judged in: its table's scope, and — for an
 * entry of a description list that names one of its table's fields — that
 * table's own scope rather than the names hidden across tables.
 */
function objectContextOf(object: Bag, ctx: WalkContext): WalkContext {
  const wide = scopeOf(object, ctx)
  const table = tableNamedBy(object) ?? ctx.table
  const declared = table === undefined ? undefined : ctx.model.tableFields?.get(table)
  const describing = ctx.describing === true && !ctx.inData && namesAField(object, wide, declared)
  // Its own table's scope only for a field that table declares; any other keeps the wider one.
  const scope =
    describing && declaresOwnField(object, declared) ? descriptionScope(ctx, table, wide) : wide
  return { ...ctx, scope, describing, table, childScope: wide }
}

/** The object less its dropped keys and every sibling derived from one. */
function walkObject(object: Bag, ctx: WalkContext, root: boolean): Walked {
  const scoped = objectContextOf(object, ctx)
  const bag = withButtonUrlForReader(object, scoped)
  const outcomes = Object.entries(bag).map(([key, value]) => walkEntry(key, value, scoped))
  if (!root && outcomes.some((outcome) => outcome.kind === 'dropObject')) return DROP
  const dropped = outcomes.flatMap((outcome) => (outcome.kind === 'drop' ? [outcome.key] : []))
  const kept = outcomes.flatMap((outcome) =>
    outcome.kind === 'keep' && !dropped.some((key) => outcome.key.startsWith(key))
      ? [[outcome.key, outcome.value] as const]
      : []
  )
  const unchanged =
    kept.length === outcomes.length && kept.every(([key, value]) => bag[key] === value)
  return unchanged ? bag : Object.fromEntries(kept)
}

function walkValue(value: unknown, ctx: WalkContext): Walked {
  if (typeof value === 'string') return walkString(value, ctx)
  if (Array.isArray(value)) return walkArray(value, ctx)
  const bag = bagOf(value)
  return bag === undefined ? value : walkObject(bag, ctx, false)
}

/**
 * True for a sign-in form's props that name no table: its inputs are the
 * credentials of the method it signs in with (an address, a password, a code)
 * and its other strings the method, the strategy and the provider — none of
 * them read from a table, so none of them can name a field of one. Judged
 * against the names hidden across tables, they lost the `email` input beside a
 * table hiding its `email` column, and a social sign-in its `provider`. A form
 * BOUND to a table names it (`table`), and is judged against it like any other
 * island.
 */
function isTablelessAuthForm(island: string | undefined, bag: Bag | undefined): boolean {
  return island === 'auth-form' && bag !== undefined && tableNamedBy(bag) === undefined
}

/**
 * `props` as the reader `model` describes may see them — see the module
 * header. The props object itself is never dropped, only emptied of what names
 * a hidden field; the same reference back when nothing does. `island` is the
 * island's name, when the host names it: a sign-in form naming no table is
 * passed through whole ({@link isTablelessAuthForm}).
 */
export function islandPropsForReader(
  props: unknown,
  model: ReaderFieldModel,
  scrubHtml: (html: string) => string,
  island?: string
): unknown {
  const bag = bagOf(props)
  if (isTablelessAuthForm(island, bag)) return props
  const ctx: WalkContext = { model, scope: model.everywhere, inData: false, scrubHtml }
  if (bag === undefined) {
    const walked = walkValue(props, ctx)
    return walked === DROP ? {} : walked
  }
  return walkObject(bag, ctx, true)
}
