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
 *    button stays drawn and opens its address with that part empty, and, read
 *    through a view, the question an action asks before it runs (`confirm`),
 *    which prints nothing there, so an action always asks what its author wrote.
 *    A line of a `description-list` is told as the server prints it from a
 *    record: about hidden fields alone it goes whole, else the hidden token
 *    prints nothing (`closed-record-fields.ts`). A step unlocked by typing such
 *    a field's value goes whole;
 *  - when the dropped value sat under a key that says what its object is ABOUT
 *    (`field`, `name`, `path`, `content`, …), the whole object goes with it:
 *    a column, a form input, a card line, a navigation action — the part,
 *    never a husk of it. Read through a view, so does the object whose
 *    CONDITION (`visibleWhen`, `when`) names a hidden field. The text a
 *    condition compares a field she may read with is the author's data, kept;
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
 *
 * A table that answers her nothing, but one of whose views admits her, is
 * judged only where the payload reads it THROUGH a view (`dataSource: { table,
 * view }`), with everything nested there: a form creating a record in it
 * elsewhere still offers a field she may write and not read. What one key is
 * judged by, there and anywhere else, is `island-props-key-rules.ts`.
 */

import {
  buttonUrlForReader,
  withoutHiddenUrlTokens,
} from '@/domain/models/app/tables/fields/field-types/advanced/button-url-redaction-service'
import { isClosedPart, withOpenLines } from '@/presentation/render/resolve/closed-record-fields'
import {
  childContextOf,
  goesWhole,
  isDateRecipe,
  isDerivedFrom,
  isHiddenKey,
  isOwnGate,
  isRelatedField,
  isStructural,
  takesItsObject,
  type WalkContext,
} from './island-props-key-rules'
import {
  EMPTY_SCOPE,
  bagOf,
  isShownOption,
  listsHidden,
  modelWithin,
  namesHidden,
  readsHidden,
  modelAskedBy,
  tableNamedBy,
  withEverywhere,
  type Bag,
  type ReaderFieldModel,
  type ReaderFieldScope,
} from './island-props-reader-scope'
import { CONFIRMATION_KEYS } from './island-props-text-keys'

/** The marker a dropped value travels up the walk as. */
const DROP: unique symbol = Symbol('drop')
type Walked = unknown

function walkString(value: string, ctx: WalkContext): Walked {
  if (value.includes('data-island-props=')) return ctx.scrubHtml(value)
  if (ctx.inData || (ctx.ofOption === true && isShownOption(value, ctx.scope))) return value
  if (ctx.ofText === true) return readsHidden(value, ctx.scope) ? DROP : value
  if (ctx.unknown === true && listsHidden(value, ctx.scope)) return DROP
  return namesHidden(value, ctx.scope) ? DROP : value
}

function walkArray(values: readonly unknown[], ctx: WalkContext): Walked {
  // Each entry of a descriptor list describes one field; nothing deeper does.
  const entryCtx = { ...ctx, underDescriptorList: false, describing: ctx.underDescriptorList }
  const walked = values.map((value) => walkValue(value, entryCtx))
  const kept = walked.filter((value) => value !== DROP)
  if (kept.length < values.length && goesWhole(ctx)) return DROP
  return kept.length === values.length && walked.every((value, i) => value === values[i])
    ? values
    : kept
}

/** The scope an object is judged in: its own table's, when it names one. */
function scopeOf(bag: Bag, ctx: WalkContext): ReaderFieldScope {
  const table = tableNamedBy(bag)
  if (table === undefined) return ctx.scope
  return withEverywhere(ctx.model.byTable.get(table) ?? EMPTY_SCOPE, ctx.model.everywhere)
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

function walkEntry(key: string, bag: Bag, ctx: WalkContext): KeyOutcome {
  const value = bag[key]
  if (isHiddenKey(key, bag, ctx)) return { kind: 'omit' }
  const isKept = isStructural(key, bag, ctx) || isOwnGate(key, ctx) || isDateRecipe(key, ctx)
  if (isKept || isRelatedField(key, value, ctx)) return { kind: 'keep', key, value }
  const walked = walkValue(value, childContextOf(key, bag, ctx))
  if (walked !== DROP) return { kind: 'keep', key, value: walked }
  return takesItsObject(key, ctx) ? { kind: 'dropObject' } : { kind: 'drop', key }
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

/** Every string of `value`, at any depth, with the tokens naming a hidden field taken out. */
function withoutHiddenTokens(value: unknown, scope: ReaderFieldScope): unknown {
  if (typeof value === 'string') {
    return withoutHiddenUrlTokens(value, (field) => scope.hiddenNames.has(field))
  }
  const bag = bagOf(value)
  if (bag === undefined) return value
  return Object.fromEntries(
    Object.entries(bag).map(([key, held]) => [key, withoutHiddenTokens(held, scope)])
  )
}

/**
 * A part read through a view with the question it asks before it acts
 * ({@link CONFIRMATION_KEYS}) as its reader is asked it: the author's words, a
 * token naming a hidden field printing nothing among them.
 */
function withConfirmationForReader(bag: Bag, ctx: WalkContext): Bag {
  if (ctx.inData || ctx.keyedBy !== undefined || ctx.scope.throughView === undefined) return bag
  const asked = Object.keys(bag).filter(
    (key) => CONFIRMATION_KEYS.has(key) && readsHidden(JSON.stringify(bag[key]) ?? '', ctx.scope)
  )
  if (asked.length === 0) return bag
  const words = asked.map((key) => [key, withoutHiddenTokens(bag[key], ctx.scope)] as const)
  return { ...bag, ...Object.fromEntries(words) }
}

/**
 * Whether a part read through a view is unlocked by typing the value of a field
 * its reader is not served: a confirmation's `matchValue`, an alert dialog's
 * `confirmText`. Nobody can ask her for it, so the part is left out for her.
 */
function isLockedByHidden(bag: Bag, ctx: WalkContext): boolean {
  if (ctx.inData || ctx.keyedBy !== undefined || ctx.scope.throughView === undefined) return false
  const typed = bagOf(bagOf(bag['confirm'])?.['input'])?.['matchValue']
  return [typed, bag['confirmText']].some(
    (value) => typeof value === 'string' && readsHidden(value, ctx.scope)
  )
}

/**
 * A `description-list` with the lines its reader is told: none about hidden
 * fields alone, and, of a line saying another field too, the hidden token
 * prints nothing, as it does where the server fills it from a record. `DROP`
 * when it is left with no line; any other object as it is.
 */
function withLinesForReader(bag: Bag, ctx: WalkContext): Bag | typeof DROP {
  if (ctx.inData || bag['type'] !== 'description-list') return bag
  const isHidden = (field: string): boolean =>
    ctx.scope.hiddenNames.has(field.split('.')[0] ?? field)
  if (isClosedPart(bag, undefined, isHidden)) return DROP
  const open: Bag = withOpenLines(bag, isHidden)
  const { items } = open
  const isMixed = (item: unknown): boolean => {
    const detail = bagOf(item)?.['detail']
    return typeof detail === 'string' && readsHidden(detail, ctx.scope)
  }
  if (!Array.isArray(items) || !items.some(isMixed)) return open
  const told = items.map((item: unknown) =>
    isMixed(item)
      ? { ...bagOf(item), detail: withoutHiddenTokens(bagOf(item)?.['detail'], ctx.scope) }
      : item
  )
  return { ...open, items: told }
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
function objectContextOf(object: Bag, outer: WalkContext): WalkContext {
  const ctx = { ...outer, model: modelWithin(object, outer.model) }
  const wide = scopeOf(object, ctx)
  const table = tableNamedBy(object) ?? ctx.table
  const declared = table === undefined ? undefined : ctx.model.tableFields?.get(table)
  const describing = ctx.describing === true && !ctx.inData && namesAField(object, wide, declared)
  // Its own table's scope only for a field that table declares; any other keeps the wider one.
  const scope =
    describing && declaresOwnField(object, declared) ? descriptionScope(ctx, table, wide) : wide
  return { ...ctx, scope, describing, table, childScope: wide }
}

/**
 * A component with a binding of its own, nested in the configuration walked
 * ({@link ReaderFieldModel.leavesBound}): kept whole, unless its binding or its
 * gate reads a hidden field of the row it sits in.
 */
function walkBound(object: Bag, ctx: WalkContext): Walked {
  const gates = [object['visibility'], bagOf(object['props'])?.['visibility']]
  const readsRow =
    readsHidden(JSON.stringify(object['dataSource']), ctx.scope) ||
    gates.some((visibility) => walkValue({ visibility }, ctx) === DROP)
  return readsRow ? DROP : object
}

/**
 * A part with the words it says told as its reader is told them, before its keys
 * are judged one by one; `DROP` for one she could not unlock, or left with no line.
 */
function partForReader(object: Bag, ctx: WalkContext): Bag | typeof DROP {
  if (ctx.root !== true && isLockedByHidden(object, ctx)) return DROP
  const told = withLinesForReader(object, ctx)
  return told === DROP ? DROP : withConfirmationForReader(withButtonUrlForReader(told, ctx), ctx)
}

/** The object less its dropped keys and every sibling derived from one. */
function walkObject(object: Bag, ctx: WalkContext): Walked {
  const isBound = ctx.model.leavesBound === true && bagOf(object['dataSource']) !== undefined
  if (isBound && ctx.root !== true) return walkBound(object, ctx)
  const scoped = objectContextOf(object, ctx)
  const bag = partForReader(object, scoped)
  if (bag === DROP) return DROP
  const outcomes = Object.keys(bag).map((key) => walkEntry(key, bag, scoped))
  if (ctx.root !== true && outcomes.some((outcome) => outcome.kind === 'dropObject')) return DROP
  const dropped = outcomes.flatMap((outcome) => (outcome.kind === 'drop' ? [outcome.key] : []))
  const kept = outcomes.flatMap((outcome) =>
    outcome.kind === 'keep' && !dropped.some((key) => isDerivedFrom(outcome.key, key, scoped.scope))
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
  return bag === undefined ? value : walkObject(bag, ctx)
}

/**
 * True for a sign-in form's props that name no table: its inputs are the
 * credentials of the method it signs in with (an address, a password, a code)
 * and its other strings the method, the strategy and the provider — none of
 * them read from a table, so none of them can name a field of one. They are not
 * judged against the names hidden across tables: the form keeps its `email`
 * input beside a table hiding its `email` column, and a social sign-in its
 * `provider`. A form BOUND to a table names it (`table`), and is judged against
 * it like any other island.
 */
function isTablelessAuthForm(island: string | undefined, bag: Bag | undefined): boolean {
  return island === 'auth-form' && bag !== undefined && tableNamedBy(bag) === undefined
}

/**
 * A form editing a record, on a page keeping its author's questions: every one it
 * was drawn with stays ({@link modelAskedBy}), and the record it holds is judged
 * as any record is.
 */
function walkAskingForm(bag: Bag, ctx: WalkContext): Walked {
  const judged = walkObject(bag, ctx)
  if (judged === bag) return bag
  const model = modelAskedBy(bag, ctx.model)
  const asking = bagOf(walkObject(bag, { ...ctx, model, scope: model.everywhere }))
  return { ...asking, record: bagOf(judged)?.['record'] }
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
  const ctx: WalkContext = { model, scope: model.everywhere, inData: false, path: '', scrubHtml }
  if (bag === undefined) {
    const walked = walkValue(props, ctx)
    return walked === DROP ? {} : walked
  }
  const asks = model.keepsQuestions === true && island === 'crud-form'
  return (asks ? walkAskingForm : walkObject)(bag, { ...ctx, root: true })
}
