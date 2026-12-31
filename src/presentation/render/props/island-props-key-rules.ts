/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one key of an island's props is judged by, where the walk stands
 * (`island-props-for-reader.ts`): whether it is left out, kept as it is, or
 * goes with a dropped sibling, and the context its value is walked in.
 *
 * Read through a view, a key is judged as for a reader of the table, but it
 * stays where it is the configuration's own word (`isOwnWord`), so a field called
 * `content` or `label` leaves the author's configuration whole: a prop of the
 * component itself, or a config word in an object KNOWN to be configuration. A
 * map keyed by field name or option value (`KEYED_MAPS`) and a stored row hold no
 * such word, and an object nothing is known of is judged as a map of fields. An
 * option of a field she may read stays where an option value stands, whatever
 * field has its name.
 */

import { isSystemField } from '@/domain/models/app/tables/field-read-filter-service'
import { holdsForeignKey, isConfigWord, isWordUnder } from './island-props-config-words'
import {
  COMPARED_VALUE_KEYS,
  CONDITION_KEYS,
  CONDITION_OPERATOR_KEYS,
  CONFIGURATION_KEYS,
  DATA_KEYS,
  DATE_RECIPE_KEYS,
  DATE_RECIPE_PLACES,
  DESCRIPTOR_ATTRIBUTES,
  FIELD_DESCRIPTION_LIST_KEYS,
  KEYED_MAPS,
  OPTION_TEXT_HOLDERS,
  REFERENCE_KEYS,
  STRUCTURAL_KEYS,
} from './island-props-reader-keys'
import {
  bagOf,
  hidesKey,
  isShownOption,
  listsHidden,
  readsHidden,
  type Bag,
  type ReaderFieldModel,
  type ReaderFieldScope,
} from './island-props-reader-scope'
import { AUTHOR_TEXT_KEYS, AUTHOR_TEXT_MAP_KEYS } from './island-props-text-keys'

export interface WalkContext {
  readonly model: ReaderFieldModel
  readonly scope: ReaderFieldScope
  /** Inside stored values or an option list: only keys are judged. */
  readonly inData: boolean
  /** The island's props object itself: its keys are the component's own props. */
  readonly root?: boolean
  /** Inside stored rows, at any depth. */
  readonly inRows?: boolean
  /** What keys the object, when it is a map or a row ({@link KEYED_MAPS}). */
  readonly keyedBy?: 'field' | 'option' | undefined
  /** The key the object, or the list it is an entry of, sits under. */
  readonly under?: string
  /** Every key from the props down to the object, each after a dot. */
  readonly path: string
  /** The object is configuration whatever its keys ({@link CONFIGURATION_KEYS}, a map's entry). */
  readonly configured?: boolean
  /** The string stands for an option value or its label, never for a field. */
  readonly ofOption?: boolean
  /** The string is the author's own, a field only by a `$record.` reference ({@link isOwnText}). */
  readonly ofText?: boolean
  /** Inside what names no field of a table, at any depth ({@link namesNoField}). */
  readonly fieldless?: boolean
  /** Inside what a step sends, at any depth, on a page keeping its author's ({@link isSent}). */
  readonly sent?: boolean
  /** The object is an icon's `props`: its `name` is the icon's. */
  readonly ofIcon?: boolean
  /** Inside a setting no component declares, at any depth ({@link isUnknownSetting}). */
  readonly unknown?: boolean
  /** The field of the column whose cells a `cellStyle` rule colours: what its `when` compares. */
  readonly styledField?: unknown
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

/** Whether a key is no field where it sits, whatever it is spelled like. */
const isNeverAField = (key: string, ctx: WalkContext): boolean =>
  ctx.fieldless === true ||
  ctx.sent === true ||
  (ctx.describing === true && DESCRIPTOR_ATTRIBUTES.has(key))

/** The key an action keeps what it sends under, by its `type`, or a form's `operation`. */
const SENT_UNDER: ReadonlyMap<unknown, string> = new Map([
  ['crud', 'data'],
  ['automation', 'inputData'],
  ['fetch', 'body'],
])

/**
 * Whether the value under `key` is what a step sends, on a page whose steps send
 * what their author wrote ({@link ReaderFieldModel.keepsQuestions}): a step writing
 * a field its reader may neither read nor write is left out whole before the page
 * is drawn (`page-step-gating.ts`). A text naming a field there is the author's own; a
 * `$record.` reference to one she may not read is not.
 */
const isSent = (key: string, bag: Bag, ctx: WalkContext): boolean =>
  ctx.sent === true ||
  (ctx.model.keepsQuestions === true &&
    !ctx.inData &&
    SENT_UNDER.get(bag['type'] ?? bag['operation']) === key)

/**
 * Whether a key is itself a hidden field's name, label or option value — left
 * out with its value. A field description's own attributes
 * ({@link DESCRIPTOR_ATTRIBUTES}) are never fields; any other key of it still
 * is, and so is, through a view, any key but the configuration's own word.
 */
export function isHiddenKey(key: string, bag: Bag, ctx: WalkContext): boolean {
  if (isNeverAField(key, ctx)) return false
  if (ctx.unknown === true && listsHidden(key, ctx.scope)) return true
  if (!hidesKey(key, ctx.scope)) return false
  if (ctx.keyedBy === 'option' && isShownOption(key, ctx.scope)) return false
  return ctx.scope.throughView?.has(key) !== true || !isOwnWord(key, bag, ctx)
}

/**
 * Whether a key is the configuration's own word where it sits: any prop of the
 * component, never a key of a listed map or of a row; elsewhere a config word, in
 * an object known to be configuration by the key it sits under or by a key no
 * field of the table explains. In a setting no component declares, no key is one:
 * a map of fields may hold a key that is no field (`{ default: 100, title: 40 }`).
 */
function isOwnWord(key: string, bag: Bag, ctx: WalkContext): boolean {
  if (ctx.root === true) return true
  if (ctx.keyedBy !== undefined || ctx.unknown === true || !isConfigWord(key)) return false
  return ctx.configured === true || isWordUnder(key, ctx.under) || holdsForeignKey(bag, ctx.scope)
}

/**
 * Whether the value under `key` belongs to a setting no component declares
 * there, in the configuration of a component read through a view. What it holds
 * is known by nothing but itself, so a list or a path of field names in it
 * (`-grade`, `full_name,grade`, `grade.name`) names each of them.
 */
function isUnknownSetting(key: string, ctx: WalkContext): boolean {
  if (ctx.model.leavesBound !== true || ctx.scope.throughView === undefined) return false
  if (ctx.unknown === true) return true
  if (key.startsWith('_') || ctx.keyedBy !== undefined || ctx.under === 'i18n') return false
  const isDeclared = isWordUnder(key, ctx.root === true ? '' : ctx.under)
  return !isDeclared && !(ctx.configured === true && isConfigWord(key))
}

/** What keys the object under `key`: a stored row and a listed map, by field or by option value. */
function keyedByUnder(key: string, value: unknown, inRows: boolean, ctx: WalkContext) {
  const { byField, byOption } = ctx.model.keyedMaps ?? KEYED_MAPS
  if (inRows) return 'field'
  if (bagOf(value) === undefined) return undefined
  return byOption.has(key) ? 'option' : byField.has(key) ? 'field' : undefined
}

/** Whether the string under `key` of `bag` stands for an option value or its label. */
const standsForOption = (key: string, bag: Bag, under: string | undefined): boolean =>
  COMPARED_VALUE_KEYS.has(key) ||
  (under !== undefined && OPTION_TEXT_HOLDERS.has(under)) ||
  (key === 'value' && (under === 'when' || typeof bag['operator'] === 'string'))

/** The field a cell's colour rule compares: its column's, handed down `cellStyle` to `when` alone. */
function styledFieldUnder(key: string, bag: Bag, ctx: WalkContext): unknown {
  if (key === 'cellStyle') return bag['field']
  return key === 'when' && ctx.under === 'cellStyle' ? ctx.styledField : undefined
}

/**
 * Whether the text under `key` is what a condition compares a field she may read
 * with: the author's own data, whatever field is spelled like it. A condition on
 * a field she may not read, or on one that is neither the table's nor a system
 * column, is judged as any other text.
 */
function comparesOpenField(key: string, bag: Bag, ctx: WalkContext): boolean {
  const { scope } = ctx
  const isOperand =
    CONDITION_OPERATOR_KEYS.has(key) || (key === 'value' && typeof bag['operator'] === 'string')
  const [field = ''] = String(bag['field'] ?? ctx.styledField).split('.')
  const isColumn = scope.fieldNames?.has(field) === true || isSystemField(field)
  return isOperand && isColumn && !scope.hiddenNames.has(field)
}

/** The conditions of a `visibility` that test who reads, the page or the deployment, never a field. */
const FIELDLESS_GATES: ReadonlySet<string> = new Set([
  'capability',
  'condition',
  'declares',
  'media',
  'query',
  'roles',
  'runtime',
  'when',
])

/** The keys of a component holding Tailwind classes, or the name of an icon. */
const CLASS_AND_ICON_KEYS: ReadonlySet<string> = new Set(['classes', 'className', 'emptyIcon'])

/** Whether `key` of a component's `props` is an `aria-*` or `data-*` attribute, or an icon's name. */
const isAttributeOrIconName = (key: string, { under, ofIcon }: WalkContext): boolean =>
  (key === 'name' && ofIcon === true) ||
  ((under === 'props' || under === 'itemProps') && /^(?:aria|data)-/.test(key))

/**
 * Whether the value under `key`, of a component read through a view, names no
 * field whatever it is spelled like: a gate on who reads or on the page's
 * address, the classes a part is drawn with, an icon's name, an `aria-*` or
 * `data-*` attribute. A `$record.` reference in one still reads its field.
 */
function namesNoField(key: string, ctx: WalkContext): boolean {
  if (ctx.fieldless === true) return true
  if (ctx.scope.throughView === undefined || ctx.unknown === true) return false
  if (ctx.inData || ctx.keyedBy !== undefined) return false
  if (ctx.under === 'visibility') return FIELDLESS_GATES.has(key)
  return CLASS_AND_ICON_KEYS.has(key) || isAttributeOrIconName(key, ctx)
}

/**
 * Whether the string under `key` is a text of the author's: what a condition
 * compares a field with and, in a component read through a view, by its key or
 * as an entry of a map of the author's words.
 */
function isOwnText(key: string, bag: Bag, ctx: WalkContext): boolean {
  if (namesNoField(key, ctx) || isSent(key, bag, ctx)) return true
  if (comparesOpenField(key, bag, ctx)) return true
  if (ctx.scope.throughView === undefined) return false
  if (ctx.under !== undefined && AUTHOR_TEXT_MAP_KEYS.has(ctx.under)) return true
  return AUTHOR_TEXT_KEYS.has(key) && ctx.keyedBy === undefined
}

/**
 * Whether the walk stands in the conditions a component is shown under, read
 * through a view: `visibility.record` is the test of a row there, never a row.
 */
const inVisibility = (ctx: WalkContext): boolean =>
  ctx.scope.throughView !== undefined && /\.visibility(?:\.|$)/.test(ctx.path)

/** Whether the value under a key is stored data, and stored rows, whose keys are fields. */
function heldUnder(key: string, ctx: WalkContext, fieldless: boolean) {
  const isTest = fieldless || inVisibility(ctx)
  const { rows } = ctx.model.keyedMaps ?? KEYED_MAPS
  return {
    inData: ctx.inData || (DATA_KEYS.has(key) && !isTest),
    inRows: ctx.inRows === true || (rows.has(key) && !isTest),
  }
}

/**
 * The context a key's value is walked in. A description's own strings are
 * judged against its table; anything nested in it, in the wider scope.
 */
export function childContextOf(key: string, bag: Bag, ctx: WalkContext): WalkContext {
  const value = bag[key]
  const fieldless = namesNoField(key, ctx)
  const { inData, inRows } = heldUnder(key, ctx, fieldless)
  const underDescriptorList = !inData && FIELD_DESCRIPTION_LIST_KEYS.has(key)
  const scope = typeof value === 'string' ? ctx.scope : (ctx.childScope ?? ctx.scope)
  return {
    ...ctx,
    scope,
    inData,
    inRows,
    keyedBy: keyedByUnder(key, value, inRows, ctx),
    under: key,
    path: `${ctx.path}.${key}`,
    // A map's entry, and each language's own bag under `i18n`, are configuration again.
    configured: ctx.keyedBy !== undefined || ctx.under === 'i18n' || CONFIGURATION_KEYS.has(key),
    ofOption: standsForOption(key, bag, ctx.under),
    ofText: isOwnText(key, bag, ctx),
    fieldless,
    sent: isSent(key, bag, ctx),
    ofIcon: key === 'props' && bag['type'] === 'icon',
    unknown: !fieldless && isUnknownSetting(key, ctx),
    styledField: styledFieldUnder(key, bag, ctx),
    underDescriptorList,
    describing: false,
    childScope: undefined,
    // The `props` bag of a component read through a view holds its own props, as its root does.
    root: ctx.root === true && key === 'props' && ctx.scope.throughView !== undefined,
  }
}

/**
 * Whether a key is the condition the component itself is shown under: it tests
 * the page, or the row the component sits in, never the rows the component reads.
 */
export const isOwnGate = (key: string, ctx: WalkContext): boolean =>
  key === 'visibility' && ctx.root === true && ctx.scope.throughView !== undefined

/** Whether a key holds a date's recipe, where the engine draws a field read through a view. */
export const isDateRecipe = (key: string, ctx: WalkContext): boolean =>
  DATE_RECIPE_KEYS.has(key) &&
  ctx.scope.throughView !== undefined &&
  DATE_RECIPE_PLACES.test(ctx.path)

/** Whether a key holds a kind, a token or an id, a `view` beside the `table` a component reads included. */
const isStructuralKey = (key: string, bag: Bag): boolean =>
  STRUCTURAL_KEYS.has(key) || (key === 'view' && typeof bag['table'] === 'string')

/**
 * Whether a value is a kind, a token or an id: never a field reference, unless,
 * through a view, it reads one she is not served (`variant: '$record.grade'`).
 * Beside the `table` a component reads, `reads` is the other tables its records
 * draw from. In a setting no component declares, no key is known to hold one.
 */
export function isStructural(key: string, bag: Bag, { scope, unknown }: WalkContext): boolean {
  const value = bag[key]
  if (key === 'reads') return typeof bag['table'] === 'string'
  if (typeof value !== 'string' || unknown === true || !isStructuralKey(key, bag)) return false
  return scope.throughView === undefined || !readsHidden(value, scope)
}

/** Whether the key holds a condition, or its operand, of a component read through a view. */
const isCondition = (key: string | undefined, ctx: WalkContext): boolean =>
  key !== undefined && CONDITION_KEYS.has(key) && ctx.scope.throughView !== undefined

/**
 * What a part read through a view does (`action`) and what it is drawn with
 * (`props`). A part without either would stay as a button that does nothing, or
 * a line shown under no condition, so it goes with them.
 */
const CARRIES_ITS_OBJECT: ReadonlySet<string> = new Set(['action', 'props'])

/** Whether a kind, a token or an id says what its object is: a part's `type`, any word of an action. */
const saysWhatItIs = (key: string, ctx: WalkContext): boolean =>
  key === 'type' || (ctx.under === 'action' && STRUCTURAL_KEYS.has(key))

/**
 * Whether a dropped value takes its whole object with it: it said what the object
 * is about, or it was the object's condition, which is never taken off a part that stays.
 */
export const takesItsObject = (key: string, ctx: WalkContext): boolean => {
  if (ctx.inData) return false
  if (REFERENCE_KEYS.has(key) || inVisibility(ctx)) return true
  const viewed = ctx.keyedBy === undefined && ctx.scope.throughView !== undefined
  return (
    viewed && (CONDITION_KEYS.has(key) || CARRIES_ITS_OBJECT.has(key) || saysWhatItIs(key, ctx))
  )
}

/** Whether a list goes whole with any of its entries: the several values a condition compares. */
export const goesWhole = (ctx: WalkContext): boolean =>
  !ctx.inData && (isCondition(ctx.under, ctx) || inVisibility(ctx))

/**
 * Whether a key is the `displayField` of a column read through a view: a field
 * of the RELATED table, which a hidden field of this one may only share its name with.
 */
export const isRelatedField = (key: string, value: unknown, ctx: WalkContext): boolean =>
  key === 'displayField' &&
  ctx.describing === true &&
  ctx.scope.throughView !== undefined &&
  !ctx.model.everywhere.hiddenNames.has(String(value))

/**
 * Whether a key's value was read off the field a dropped `reference` names: a
 * sibling spelled after it (`colorField` → `colorFieldColors`) and, through a
 * view, the `colors` of the field that colours a component, a list's `badgePaints`.
 */
export const isDerivedFrom = (key: string, reference: string, scope: ReaderFieldScope): boolean =>
  key.startsWith(reference) ||
  (scope.throughView !== undefined &&
    ((key === 'colors' && reference === 'colorField') ||
      (key === 'badgePaints' && reference === 'badgeField')))
