/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The definitions of a sheet document: its named ranges and its named
 * functions, kept in `settings.names` and `settings.functions`. Computed by
 * the server only: nothing the editor in the browser loads imports this
 * module, so the island carries no formula language and no definition rule.
 *
 * - **The version rule** ({@link mayApplyDefinitionsOn}). A batch writing
 *   either list replaces it whole, so two editors adding a definition at once
 *   must not lose one: such a batch is applied only on the version it was
 *   made on. A batch changing content alone rebases as before.
 * - **The checks** ({@link definitionsRefusalOf}), judged when a batch that
 *   changes a list applies, each refusing the whole batch: a definition named
 *   like a cell, an R1C1 reference, `TRUE` or `FALSE`, a function named like
 *   any spelling of the formula catalogue, two definitions sharing a key (the
 *   name in ASCII capitals), a name on a sheet the document does not hold or
 *   past its edge or over 100,000 cells, a function's formula over the length
 *   or depth ceiling, one a sheet cannot read, or one reading a cell.
 *
 * Every look-up is an own-key look-up in a `Map`, so no definition is ever a
 * property key. Pure for its callers.
 */

import { catalogueEntriesFor } from '@/domain/models/app/tables/formula/catalogue/catalogue-index'
import { codePointCount } from '@/domain/models/app/tables/formula/catalogue/formula-text-service'
import { FORMULA_LIMITS } from '@/domain/models/app/tables/formula/formula-limits'
import {
  isSheetAddress,
  parseSheetFormula,
  type SheetFormulaNode,
  type SheetFormulaParse,
} from '@/domain/models/app/tables/formula/formula-sheet-parser'
import { rectangleOf, type SheetRectangle } from './sheet-address-service'
import { MOVES_REFERENCES } from './sheet-operation-service'
import {
  fits,
  outside,
  refuse,
  workingSheetOf,
  type SheetBatchRefusal,
  type SheetSettings,
  type WorkingCopy,
} from './sheet-working-copy-service'
import type { SheetOperation } from './sheet-field-operations'
import type { SheetDefinitions } from '@/domain/models/app/tables/formula/formula-evaluator'

/** A named range as a document stores it. */
export type SheetNamedRange = NonNullable<SheetSettings['names']>[number]

/** A named function as a document stores it. */
export type SheetNamedFunction = NonNullable<SheetSettings['functions']>[number]

/** The key a definition is found by: its name in ASCII capitals, so `Rent` and `RENT` are one. */
export const definitionKeyOf = (name: string): string => name.toUpperCase()

/** Whether a batch writes the named ranges or the named functions. */
export const changesDefinitions = (operations: readonly SheetOperation[]): boolean =>
  operations.some(
    (op) =>
      op.op === 'setSettings' &&
      (op.settings.names !== undefined || op.settings.functions !== undefined)
  )

/**
 * Whether a batch made on version `madeOn` may be applied to a document at
 * `storedVersion` as far as its definitions go: always on the version it was
 * made on; on a newer one only when it writes neither list.
 */
export const mayApplyDefinitionsOn = (
  storedVersion: number,
  madeOn: number,
  operations: readonly SheetOperation[]
): boolean => madeOn === storedVersion || !changesDefinitions(operations)

/** An R1C1 reference in any letter case: `R1C1`, `R2`, `C3`, `R`, `C`, `R10C`. */
const R1C1 = /^(?:R\d*C\d*|R\d*|C\d*)$/i

/** `TRUE` and `FALSE`, in any letter case. */
const BOOLEAN = /^(?:true|false)$/i

/** Whether a name reads as something else in a formula: a cell, an R1C1 reference, a boolean. */
const readsAsReference = (name: string): boolean =>
  isSheetAddress(name) || R1C1.test(name) || BOOLEAN.test(name)

const LOOKS_LIKE = 'cannot be named like a cell address, an R1C1 reference, TRUE or FALSE'

/** Whether a name is a spelling of the formula catalogue, in any letter case. */
const isBuiltIn = (name: string): boolean => catalogueEntriesFor(name).length > 0

/** The first named range that may not be used, as the batch's refusal. */
const rangeNameRefusalOf = (settings: SheetSettings): SheetBatchRefusal | undefined => {
  const name = (settings.names ?? []).find((each) => readsAsReference(each.name))
  if (name !== undefined)
    return refuse(`Name ${name.name}: a named range ${LOOKS_LIKE}`, 'sheet-definition-name')
  const spelled = (settings.names ?? []).find((each) => isBuiltIn(each.name))
  return spelled === undefined
    ? undefined
    : refuse(
        `Name ${spelled.name}: a named range cannot be named like a built-in function, in any letter case`,
        'sheet-definition-name'
      )
}

/** The first name, function name or placeholder that may not be used, as the batch's refusal. */
const nameRefusalOf = (settings: SheetSettings): SheetBatchRefusal | undefined => {
  const ranged = rangeNameRefusalOf(settings)
  if (ranged !== undefined) return ranged
  const functions = settings.functions ?? []
  const named = functions.find((each) => readsAsReference(each.name))
  if (named !== undefined)
    return refuse(`Function ${named.name}: a named function ${LOOKS_LIKE}`, 'sheet-definition-name')
  const builtIn = functions.find((each) => isBuiltIn(each.name))
  if (builtIn !== undefined)
    return refuse(
      `Function ${builtIn.name}: a named function cannot be named like a built-in function, in any letter case`,
      'sheet-definition-name'
    )
  const holder = functions.find((each) => each.params.some(readsAsReference))
  const param = holder?.params.find(readsAsReference)
  return holder === undefined || param === undefined
    ? undefined
    : refuse(
        `Function ${holder.name}: the placeholder ${param} ${LOOKS_LIKE}`,
        'sheet-definition-name'
      )
}

/** The first of `names` whose key an earlier one already has. */
const firstRepeated = (names: readonly string[]): string | undefined => {
  const keys = names.map(definitionKeyOf)
  return names.find((_name, index) => keys.indexOf(keys[index] ?? '') !== index)
}

/** Two definitions sharing a key, or two placeholders of one function, as the batch's refusal. */
const takenRefusalOf = (settings: SheetSettings): SheetBatchRefusal | undefined => {
  const functions = settings.functions ?? []
  const repeated = firstRepeated([
    ...(settings.names ?? []).map((each) => each.name),
    ...functions.map((each) => each.name),
  ])
  if (repeated !== undefined)
    return refuse(
      `Definition ${repeated}: two named ranges or functions cannot share a name, in any letter case`,
      'sheet-definition-taken'
    )
  const holder = functions.find((each) => firstRepeated(each.params) !== undefined)
  return holder === undefined
    ? undefined
    : refuse(
        `Function ${holder.name}: two placeholders cannot share a name, in any letter case (${firstRepeated(holder.params) ?? ''})`,
        'sheet-definition-taken'
      )
}

/** The cells a rectangle covers, rows times columns. */
const areaOf = (box: SheetRectangle): number =>
  (box.bottom - box.top + 1) * (box.right - box.left + 1)

/** A named range that cannot be kept on this document: its sheet, its edge, its size. */
const rangeRefusalOf = (
  copy: Readonly<WorkingCopy>,
  name: SheetNamedRange
): SheetBatchRefusal | undefined => {
  const sheet = workingSheetOf(copy, name.sheet)
  if (sheet === undefined)
    return refuse(
      `Name ${name.name}: the document has no sheet with the id "${name.sheet}"`,
      'sheet-not-found'
    )
  const box = rectangleOf(name.range)
  if (box === undefined)
    return refuse(`Name ${name.name}: "${name.range}" is not a cell range`, 'sheet-not-a-range')
  if (!fits(sheet, box)) return outside(sheet, `Name ${name.name}: ${name.range}`)
  const area = areaOf(box)
  return area > FORMULA_LIMITS.listElements
    ? refuse(
        `Name ${name.name}: a range covers at most ${FORMULA_LIMITS.listElements} cells; ${name.range} covers ${area}`,
        'sheet-formula-range'
      )
    : undefined
}

/** The length of a function's formula in characters after its `=`, judged before any token is read. */
const formulaLengthOver = (formula: string): number | undefined => {
  const text = formula.slice(1)
  if (text.length <= FORMULA_LIMITS.textCharacters) return undefined
  const length = codePointCount(text)
  return length > FORMULA_LIMITS.textCharacters ? length : undefined
}

/* eslint-disable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- one walk's own stack, local to one call: a run of 4,096 operands is walked without recursing */

/** What a formula's tree names, read once: its bare words, the calls of names no catalogue entry spells, and any table form. */
export interface SheetTreeWords {
  /** Every bare word, as written, in the order met. */
  readonly names: readonly string[]
  /** Every call to a name the catalogue does not spell, as written, in the order met. */
  readonly calls: readonly string[]
  /** Whether the tree holds a form of the table language a sheet does not read. */
  readonly unsupported: boolean
}

/** The nodes a node holds, in the order they are written. */
const childrenOf = (node: SheetFormulaNode): readonly SheetFormulaNode[] => {
  if (node.kind === 'prefix') return [node.operand]
  if (node.kind === 'binary') return node.operands
  return node.kind === 'call' ? node.args : []
}

/** The words of a tree, walked with an explicit stack. */
export const wordsOf = (tree: SheetFormulaNode): SheetTreeWords => {
  const names: string[] = []
  const calls: string[] = []
  let unsupported = false
  const stack: SheetFormulaNode[] = [tree]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (node.kind === 'name') names.push(node.name)
    if (node.kind === 'unsupported') unsupported = true
    if (node.kind === 'call' && catalogueEntriesFor(node.name).length === 0) calls.push(node.name)
    stack.push(...childrenOf(node).toReversed())
  }
  return { names, calls, unsupported }
}

/* eslint-enable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the walk ends here */

/** A function's formula that cannot be kept, judged on its parse. */
const parsedRefusalOf = (
  fn: SheetNamedFunction,
  parsed: SheetFormulaParse
): SheetBatchRefusal | undefined => {
  const label = `Function ${fn.name}`
  if (!parsed.ok && parsed.nested)
    return refuse(
      `${label}: a formula nests at most ${FORMULA_LIMITS.depth} levels; this one nests more than ${FORMULA_LIMITS.depth}`,
      'sheet-formula-depth'
    )
  if (parsed.ok && parsed.depth > FORMULA_LIMITS.depth)
    return refuse(
      `${label}: a formula nests at most ${FORMULA_LIMITS.depth} levels; this one nests ${parsed.depth}`,
      'sheet-formula-depth'
    )
  if (!parsed.ok || wordsOf(parsed.tree).unsupported)
    return refuse(`${label}: a sheet cannot read its formula ${fn.formula}`, 'sheet-function-parse')
  return parsed.references.length > 0
    ? refuse(
        `${label}: a function reads its placeholders, named ranges and literals, never a cell or a range; give the cell a name`,
        'sheet-function-reference'
      )
    : undefined
}

/** How a function's formula is read: the sheet's parser, or a test's counting stand-in. */
export type SheetFormulaParser = (text: string) => SheetFormulaParse

/** A function's formula read: the refusal of its length, judged before any token is read, or its parse. */
export type FunctionFormula = { readonly parsed: SheetFormulaParse } | SheetBatchRefusal

/** A function read for its checks: the refusal of its length, before any token is read, or its parse. */
const readFunctionFormula = (
  fn: SheetNamedFunction,
  parse: SheetFormulaParser
): FunctionFormula => {
  const over = formulaLengthOver(fn.formula)
  return over === undefined
    ? { parsed: parse(fn.formula.slice(1)) }
    : refuse(
        `Function ${fn.name}: a formula holds at most ${FORMULA_LIMITS.textCharacters} characters; this one holds ${over}`,
        'sheet-formula-length'
      )
}

/** Whether a function's parse is one a call may run: read, within the depth ceiling, reading no cell. */
export const isRunnable = (fn: SheetNamedFunction, parsed: SheetFormulaParse): boolean =>
  parsedRefusalOf(fn, parsed) === undefined

/**
 * The refusal of the definitions the working copy holds after a batch that
 * changes them, in the order the checks are listed: the names a definition
 * may take, the keys they share, each name's range, then each function's
 * formula. `undefined` when every definition is kept.
 */
export const definitionsRefusalOf = (
  copy: Readonly<WorkingCopy>,
  formulaOf: (fn: SheetNamedFunction) => FunctionFormula
): SheetBatchRefusal | undefined => {
  const settings = copy.settings ?? {}
  const named = nameRefusalOf(settings) ?? takenRefusalOf(settings)
  if (named !== undefined) return named
  const ranged = (settings.names ?? []).reduce<SheetBatchRefusal | undefined>(
    (refusal, name) => refusal ?? rangeRefusalOf(copy, name),
    undefined
  )
  if (ranged !== undefined) return ranged
  return (settings.functions ?? []).reduce<SheetBatchRefusal | undefined>((refusal, fn) => {
    if (refusal !== undefined) return refusal
    const read = formulaOf(fn)
    return 'kind' in read ? read : parsedRefusalOf(fn, read.parsed)
  }, undefined)
}

/** A rectangle a formula reads through a name, on the sheet `sheet` (an id). */
export interface DefinitionBox extends SheetRectangle {
  readonly sheet: string
}

/** A named range as one application reads it: the box it labels and the node a formula reads it as. */
interface NamedRangeRead {
  readonly box: DefinitionBox
  readonly node: SheetFormulaNode
}

/** A named function as one application reads it: its placeholders, its body, what its body names. */
interface FunctionRead {
  readonly params: readonly string[]
  readonly body: SheetFormulaNode | undefined
  /** The keys of the named ranges its body reads, each once: a word naming no range adds nothing. */
  readonly names: readonly string[]
  /** The keys of the functions its body calls. */
  readonly calls: readonly string[]
}

/** Keys of names and of functions: what a function reaches, or what a change of definitions changed. */
export interface DefinitionReach {
  readonly names: ReadonlySet<string>
  readonly functions: ReadonlySet<string>
}

/** What a function reaches through its call closure, built once per application, with the boxes of its names. */
export interface FunctionReach extends DefinitionReach {
  /** The boxes of the named ranges it reaches that the working copy holds. */
  readonly boxes: readonly DefinitionBox[]
  /** What indexing those boxes costs: one step, plus one per column, each. */
  readonly indexSteps: number
}

/**
 * What a formula reaches: its own defined names and calls, and the reaches of
 * the functions it calls, held by reference: nothing of them is copied.
 */
export interface FormulaReach {
  /** The keys of the named ranges its own words read, each once. */
  readonly names: readonly string[]
  /** The keys of the functions it calls directly, each once, defined or not. */
  readonly calls: readonly string[]
  /** The cached reaches of the functions it calls directly that the document defines. */
  readonly reaches: readonly FunctionReach[]
}

/** The keys a change of definitions touches: the names it changed, and every call that must be computed again. */
export interface DefinitionChange {
  readonly names: ReadonlySet<string>
  /** The functions changed, and every function whose reach meets a changed name or function. */
  readonly calls: ReadonlySet<string>
}

/** The steps of one application, as the definitions charge them. */
interface DefinitionSteps {
  readonly take: (steps: number) => boolean
}

/** The node a named range is read as: one cell, or the rectangle, on its sheet by name. */
const rangeNodeOf = (sheetName: string, box: SheetRectangle, written: string): SheetFormulaNode =>
  box.top === box.bottom && box.left === box.right
    ? {
        kind: 'cell',
        reference: {
          sheet: sheetName,
          row: box.top,
          column: box.left,
          rowAnchored: false,
          columnAnchored: false,
        },
      }
    : { kind: 'range', reference: { sheet: sheetName, ...box, written } }

/** The named ranges of the working copy by key; a name whose sheet or range does not read is left out. */
const namedRangesOf = (copy: Readonly<WorkingCopy>): ReadonlyMap<string, NamedRangeRead> =>
  new Map(
    (copy.settings?.names ?? []).flatMap((name) => {
      const sheet = workingSheetOf(copy, name.sheet)
      const box = rectangleOf(name.range)
      if (sheet === undefined || box === undefined || !fits(sheet, box)) return []
      const read = {
        box: { sheet: sheet.id, ...box },
        node: rangeNodeOf(sheet.name, box, name.range),
      }
      return [[definitionKeyOf(name.name), read] as const]
    })
  )

/** The steps reading a name costs: one, plus one per column its range spans. */
const nameSteps = (box: SheetRectangle): number => 1 + (box.right - box.left + 1)

/** The steps reading a function costs: one, plus one per placeholder, plus one per token of its formula. */
const functionSteps = (fn: SheetNamedFunction, parsed: SheetFormulaParse | undefined): number =>
  1 + fn.params.length + (parsed?.tokens ?? 0)

/** The keys of `words` that name a range the application counts, each once, `skipped` left out. */
const definedKeysOf = (
  words: readonly string[],
  counted: ReadonlySet<string>,
  skipped?: ReadonlySet<string>
): readonly string[] => [
  ...new Set(
    words.map(definitionKeyOf).filter((key) => counted.has(key) && skipped?.has(key) !== true)
  ),
]

/**
 * A function read: its body when a call may run it, the keys of the named
 * ranges it reads (a word that is neither a placeholder nor a counted name can
 * only give `#NAME?`, so it is kept nowhere) and the keys of what it calls.
 */
const functionReadOf = (
  fn: SheetNamedFunction,
  parsed: SheetFormulaParse | undefined,
  counted: ReadonlySet<string>
): FunctionRead => {
  const params = fn.params.map(definitionKeyOf)
  if (parsed === undefined || !parsed.ok || !isRunnable(fn, parsed))
    return { params, body: undefined, names: [], calls: [] }
  const words = wordsOf(parsed.tree)
  return {
    params,
    body: parsed.tree,
    names: definedKeysOf(words.names, counted, new Set(params)),
    calls: [...new Set(words.calls.map(definitionKeyOf))],
  }
}

/* eslint-disable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- one application's own memo of the functions read and of what each reaches, local to one call */

/** Whether a function's reach holds a changed name or function, by look-ups only. */
const meets = (reach: DefinitionReach, changed: DefinitionReach): boolean => {
  for (const key of changed.names) if (reach.names.has(key)) return true
  for (const key of changed.functions) if (reach.functions.has(key)) return true
  return false
}

/**
 * The definitions of one application, built once: the named ranges by key,
 * and the named functions read the first time a formula reaches them, each
 * charged once. The names an application counts are the working copy's, and,
 * when `stored` is given (a batch changing the definitions), the stored
 * document's too, so a removed name still finds what read it. What a function
 * reaches is built once and charged one step per entry before it is added.
 * `stopped` names the definition being read when the counter refused.
 */
export const openDefinitions = (
  copy: Readonly<WorkingCopy>,
  steps: DefinitionSteps,
  stored?: SheetSettings,
  parse: SheetFormulaParser = parseSheetFormula
) => {
  const names = namedRangesOf(copy)
  const counted = new Set([
    ...(copy.settings?.names ?? []).map((name) => definitionKeyOf(name.name)),
    ...(stored?.names ?? []).map((name) => definitionKeyOf(name.name)),
  ])
  let allocated = 0
  const sources = new Map(
    (copy.settings?.functions ?? []).map((fn) => [definitionKeyOf(fn.name), fn] as const)
  )
  const read = new Map<string, FunctionRead>()
  /** Each function's formula as it was read once, by key: the checks reuse it. */
  const formulas = new Map<string, FunctionFormula>()
  const reaches = new Map<string, FunctionReach>()
  let stopped: string | undefined

  /** The function of `key`, read and charged the first time; `undefined` when none or out of steps. */
  const functionOf = (key: string): FunctionRead | undefined => {
    const known = read.get(key)
    if (known !== undefined) return known
    const fn = sources.get(key)
    if (fn === undefined || stopped !== undefined) return undefined
    const formula = readFunctionFormula(fn, parse)
    formulas.set(key, formula)
    const parsed = 'kind' in formula ? undefined : formula.parsed
    if (!steps.take(functionSteps(fn, parsed))) {
      stopped = `function ${fn.name}`
      return undefined
    }
    const each = functionReadOf(fn, parsed, counted)
    read.set(key, each)
    return each
  }

  /** One entry of a reach, charged before it is added; false once out of steps. */
  const added = (into: Set<string>, entry: string, label: string): boolean => {
    if (into.has(entry)) return true
    if (!steps.take(1)) {
      stopped = label
      return false
    }
    into.add(entry)
    allocated += 1
    return true
  }

  /** One function of a closure added to a reach being built: its names, then its calls queued; false once out of steps. */
  const grow = (
    fn: FunctionRead,
    reach: { readonly names: Set<string>; readonly functions: Set<string> },
    queue: string[],
    label: string
  ): boolean => {
    if (!fn.names.every((name) => added(reach.names, name, label))) return false
    return fn.calls.every((call) => {
      if (reach.functions.has(call)) return true
      queue.push(call)
      return added(reach.functions, call, label)
    })
  }

  /** The boxes of a reach's names the working copy holds, and what indexing them costs. */
  const boxesOf = (reached: ReadonlySet<string>) => {
    const boxes = [...reached].flatMap((name) => names.get(name)?.box ?? [])
    const indexSteps = boxes.reduce((total, box) => total + 1 + (box.right - box.left + 1), 0)
    return { boxes, indexSteps }
  }

  /** What the function `key` reaches, itself included, through the functions it calls: built once. */
  const reachOfFunction = (key: string): FunctionReach => {
    const known = reaches.get(key)
    if (known !== undefined) return known
    const label = `function ${sources.get(key)?.name ?? key}`
    const reach = { names: new Set<string>(), functions: new Set<string>() }
    const queue = [key]
    const partial = { ...reach, boxes: [], indexSteps: 0 }
    if (stopped !== undefined || !added(reach.functions, key, label)) return partial
    for (let at = 0; at < queue.length; at += 1) {
      const fn = functionOf(queue[at]!)
      if (stopped !== undefined) return partial
      if (fn !== undefined && !grow(fn, reach, queue, label)) return partial
    }
    const built = { ...reach, ...boxesOf(reach.names) }
    reaches.set(key, built)
    return built
  }

  /** What a formula whose tree names `words` reaches: its own defined names and calls, its functions' reaches by reference. */
  const reachOf = (words: SheetTreeWords): FormulaReach => {
    const own = definedKeysOf(words.names, counted)
    allocated += own.length
    const calls = [...new Set(words.calls.map(definitionKeyOf))]
    const reached = calls.flatMap((call) =>
      sources.has(call) && stopped === undefined ? [reachOfFunction(call)] : []
    )
    return { names: own, calls, reaches: reached }
  }

  /**
   * The change a batch made to the definitions, as the formulas are examined
   * against it: the changed names, and the calls to recompute, found once per
   * application among the document's functions.
   */
  const changeOf = (changed: DefinitionReach): DefinitionChange => {
    const calls = new Set(changed.functions)
    for (const key of sources.keys()) {
      if (calls.has(key)) continue
      const reach = reachOfFunction(key)
      if (meets(reach, changed)) calls.add(key)
    }
    return { names: changed.names, calls }
  }

  /** Every definition the working copy holds read, as a batch changing them reads them; false once out of steps. */
  const readAll = (): boolean => {
    for (const name of copy.settings?.names ?? []) {
      const box = rectangleOf(name.range)
      if (box !== undefined && !steps.take(nameSteps(box))) {
        stopped = `name ${name.name}`
        return false
      }
    }
    for (const key of sources.keys())
      if (functionOf(key) === undefined && stopped !== undefined) return false
    return true
  }

  const context: SheetDefinitions = {
    range: (key) => names.get(key)?.node,
    fn: (key) => {
      const fn = read.get(key)
      return fn === undefined ? undefined : { params: fn.params, body: fn.body }
    },
  }

  return {
    context,
    reachOf,
    /** What the function `key` reaches through its call closure, built once per application. */
    functionReach: reachOfFunction,
    changeOf,
    readAll,
    /** A function's formula as this application read it, read now only if it never was. */
    formulaOf: (fn: SheetNamedFunction): FunctionFormula =>
      formulas.get(definitionKeyOf(fn.name)) ?? readFunctionFormula(fn, parse),
    /** The box a name labels, by key; none for a name the document does not hold. */
    boxOf: (key: string): DefinitionBox | undefined => names.get(key)?.box,
    /** Whether a function of `key` was read. */
    isFunction: (key: string): boolean => read.has(key),
    stopped: (): string | undefined => stopped,
    /** The entries added to reach structures so far in this application. */
    allocatedReachEntries: (): number => allocated,
  }
}

/* eslint-enable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the application's memo ends here */

/** The definitions of one application, as {@link openDefinitions} builds them. */
export type DocumentDefinitions = ReturnType<typeof openDefinitions>

/** A name's entry as a change is judged: its sheet and its rectangle. */
const nameEntryOf = (name: SheetNamedRange): string => {
  const box = rectangleOf(name.range)
  return box === undefined
    ? `${name.sheet}\u0000${name.range}`
    : `${name.sheet}\u0000${box.top}:${box.left}:${box.bottom}:${box.right}`
}

/** A function's entry as a change is judged: its placeholders and its formula. */
const functionEntryOf = (fn: SheetNamedFunction): string =>
  `${fn.params.map(definitionKeyOf).join('\u0000')}\u0001${fn.formula}`

/** The keys whose entry differs between two lists, or that one of them lacks. */
const changedKeysOf = <T extends { readonly name: string }>(
  before: readonly T[],
  after: readonly T[],
  entryOf: (each: T) => string
): ReadonlySet<string> => {
  const was = new Map(before.map((each) => [definitionKeyOf(each.name), entryOf(each)] as const))
  const is = new Map(after.map((each) => [definitionKeyOf(each.name), entryOf(each)] as const))
  return new Set(
    [...new Set([...was.keys(), ...is.keys()])].filter((key) => was.get(key) !== is.get(key))
  )
}

/**
 * The definitions a batch changed: the keys of the names added, removed or
 * given another range, and of the functions added, removed or rewritten.
 */
export const changedDefinitionsOf = (
  before: SheetSettings | undefined,
  after: SheetSettings | undefined
): DefinitionReach => ({
  names: changedKeysOf(before?.names ?? [], after?.names ?? [], nameEntryOf),
  functions: changedKeysOf(before?.functions ?? [], after?.functions ?? [], functionEntryOf),
})

/**
 * Whether a formula is affected by a change of definitions: one look-up per
 * name of its own and per function it calls directly, nothing copied.
 */
export const reachesChanged = (reach: FormulaReach, change: DefinitionChange): boolean =>
  reach.names.some((key) => change.names.has(key)) ||
  reach.calls.some((key) => change.calls.has(key))

/** Whether settings hold a named range. */
const holdsNames = (settings: SheetSettings | undefined): boolean =>
  (settings?.names?.length ?? 0) > 0

/**
 * The refusal of a batch moving rows, columns, cells or sheets while the
 * document holds a named range, before or after the batch: a name is a
 * reference, and references are not rewritten yet. A named function reads no
 * cell, so it holds nothing.
 */
export const namedRangesHoldRefusal = (
  before: SheetSettings | undefined,
  after: SheetSettings | undefined,
  operations: readonly SheetOperation[]
): SheetBatchRefusal | undefined =>
  (holdsNames(before) || holdsNames(after)) && operations.some((op) => MOVES_REFERENCES.has(op.op))
    ? refuse(
        'This document holds named ranges, and references are not rewritten yet: rows, columns and cells cannot be inserted, deleted or moved, nor sheets renamed or deleted, while it holds one',
        'sheet-formula-references'
      )
    : undefined
