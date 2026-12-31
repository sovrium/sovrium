/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The places of an app that repeat the choices of a detail: a menu narrowing a
 * list by it, a question of a form, the picker of a button. They offer a choice
 * added where its neighbour is offered, and lose one that goes. And whether
 * anything on a page lets a person choose it at all: a list of fixed buttons
 * does not.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { valueAt, type Pointer } from '@/domain/kernel/config-parsing/ref-tree-compare'
import { changedAt, menusIn } from './edit-operation-choice-spelling-service'
import { detailUsesIn, type DetailName } from './edit-operation-detail-uses-service'

type Node = Readonly<Record<string, unknown>>

/** The choices of a detail, as they were (in their new spelling) and as they are asked. */
export interface NewChoices {
  readonly before: readonly string[]
  readonly said: readonly string[]
  /** What a choice added is called, as the app writes the names of the others. */
  readonly labelOf: (choice: string) => string
}

const valueOf = (option: unknown): string => String(isRecord(option) ? option['value'] : option)

/** A choice added, written as the ones beside it. */
const optionLike = (options: readonly unknown[], choice: string, label: string): unknown => {
  const named = options.filter(isRecord)
  if (named.length === 0) return choice
  return named.some((option) => option['label'] !== undefined)
    ? { value: choice, label }
    : { value: choice }
}

/** The nearest choice that was there before `said[from]`, going one way. */
const neighbour = (
  { before, said }: NewChoices,
  from: number,
  step: 1 | -1
): string | undefined => {
  const beside = step === 1 ? said.slice(from + 1) : said.slice(0, from).toReversed()
  return beside.find((choice) => before.includes(choice))
}

/**
 * `options` with the choices as they are now. One left out on purpose stays
 * out; one added is offered where the choice just before it is, or, first of
 * all, the one just after. What is no choice of the detail ("All") stays.
 */
export const withChoices = (
  options: readonly unknown[],
  choices: NewChoices
): readonly unknown[] => {
  const { before, said, labelOf } = choices
  const offered = new Map(options.map((option) => [valueOf(option), option]))
  const isChoice = (option: unknown): boolean => before.includes(valueOf(option))
  const first = options.findIndex(isChoice)
  if (first === -1) return options
  const now = said.flatMap((choice, index) => {
    const kept = offered.get(choice)
    if (kept !== undefined) return [kept]
    const beside = neighbour(choices, index, -1) ?? neighbour(choices, index, 1)
    const isOffered = beside === undefined || offered.has(beside)
    return before.includes(choice) || !isOffered
      ? []
      : [optionLike(options, choice, labelOf(choice))]
  })
  const others = (from: number, to?: number) =>
    options.slice(from, to).filter((option) => !isChoice(option) && !said.includes(valueOf(option)))
  // A picker left with nothing to pick offers every choice.
  const picks = now.length > 0 ? now : said.map((each) => optionLike(options, each, labelOf(each)))
  return [...others(0, first), ...picks, ...others(first)]
}

/** The mapping a use of a detail is written in: the entry itself, or what names it under a key. */
const holderOf = (doc: unknown, use: Pointer): Pointer | undefined => {
  if (isRecord(valueAt(doc, use))) return use
  const last = use.at(-1)
  return last === 'field' || last === 'column' ? use.slice(0, -1) : undefined
}

const holdersOf = (doc: Node, detail: DetailName): readonly Pointer[] => {
  const { listed, needed } = detailUsesIn(doc, detail)
  return [...listed, ...needed].flatMap((use) => {
    const holder = holderOf(doc, use)
    return holder === undefined || holder[0] === 'tables' ? [] : [holder]
  })
}

/** `doc` with every list repeating the choices of `detail` as they are now. */
export const followChoices = (doc: unknown, detail: DetailName, choices: NewChoices): unknown => {
  if (!isRecord(doc)) return doc
  return [...holdersOf(doc, detail), ...menusIn(doc, detail)]
    .map((holder) => [...holder, 'options'])
    .filter((at) => Array.isArray(valueAt(doc, at)))
    .reduce<unknown>(
      (current, at) => changedAt(current, at, (options) => withChoices(arrayOf(options), choices)),
      doc
    )
}

/** Whether a question, or a picker, is one a person answers with `choice` among its answers. */
const offers = (node: Node, choice: string): boolean =>
  !['hidden', 'readOnly', 'disabled'].some((key) => node[key] === true) &&
  (!Array.isArray(node['options']) || node['options'].some((option) => valueOf(option) === choice))

/** What decides whether the cells of a list are filled in place. */
interface Cells {
  readonly doc: Node
  readonly choice: string
  /** Whether someone signed in may change the records: a list is then filled in place. */
  readonly isEditable: boolean
}

/** Whether a column of `list` is filled in place: said on the column, else what the list allows. */
const isFilledInPlace = (list: Node, column: Node, isEditable: boolean): boolean =>
  list['type'] === 'table' &&
  list['readOnly'] !== true &&
  (column['editable'] ?? isEditable) === true

/** Whether an entry of one of the lists of `owner` lets a person choose. */
const entryLetsChoose = (
  owner: Node,
  list: string | number | undefined,
  entry: Node,
  { choice, isEditable }: Cells
): boolean => {
  if (list === 'fields') return offers(entry, choice)
  if (list === 'recordFields') return owner['canEdit'] !== false
  return list === 'columns' && isFilledInPlace(owner, entry, isEditable)
}

/** Whether the place at `holder` lets a person choose. */
const letsChoose = (holder: Pointer, cells: Cells): boolean => {
  const node = valueAt(cells.doc, holder)
  const key = holder.at(-1)
  if (!isRecord(node)) return false
  if (key === 'editSelect') return offers(node, cells.choice)
  const owner = valueAt(cells.doc, holder.slice(0, typeof key === 'number' ? -2 : -1))
  if (!isRecord(owner)) return false
  if (typeof key === 'number') return entryLetsChoose(owner, holder.at(-2), node, cells)
  // The cards of a board are moved from one choice to another.
  const { drag } = owner
  return key === 'kanbanGroupBy' && isRecord(drag) && drag['enabled'] !== false
}

/** Whether a page or a form lets a person choose `choice` for `detail`. */
export const isChosenOnAPage = (
  doc: unknown,
  detail: DetailName,
  choice: string,
  isEditable: boolean
): boolean =>
  isRecord(doc) &&
  holdersOf(doc, detail)
    .filter(([root]) => root !== 'automations')
    .some((holder) => letsChoose(holder, { doc, choice, isEditable }))
