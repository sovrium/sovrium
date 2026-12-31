/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The recalculation of a sheet document's formulas, once per batch, on the
 * batch's working copy, after its last operation (`applySheetBatch` calls it
 * on the server; the editor in the browser never does, it shows what the
 * server computed).
 *
 * 1. **Reading.** Every formula the working copy holds after the batch's
 *    last operation is read, first those the batch writes, in the order it
 *    writes them, then the others in document order (sheets in order, then
 *    row by row, left to right). A formula's length is judged on its text
 *    before it is read: one the batch writes over 8192 characters after its
 *    `=` refuses the whole batch, as does one nesting over 64 levels or
 *    reading a range over 100000 cells; one stored before these ceilings
 *    reads as unreadable. Each distinct text costs one step per token the
 *    first time it is read, and each formula cell one more.
 * 2. **What is recomputed.** Every formula the batch wrote, every formula
 *    holding no value yet, every formula naming a sheet the batch added, and
 *    every formula that reads, through an address or a range, directly or
 *    through another recomputed formula, a cell the batch wrote or emptied.
 *    A formula's references are read from its text, taken branch or not, into
 *    an index of who reads what built once (see sheet-formula-graph-service.ts
 *    for its steps): no formula is tested against a cell it does not read.
 * 3. **In what order.** Each after the formulas it reads. A circle of
 *    references is found from the text, and every cell on it holds `#REF!`
 *    with the code `cycle`; the walk keeps an explicit stack, so a chain of
 *    200,000 cells neither overflows nor recurses.
 * 4. **How much.** Reading, indexing, finding the dependents, ordering them
 *    and evaluating (every node, every cell read, every 32 characters of
 *    text examined or produced) count on one counter, each charge taken
 *    before the work it pays for; past 1,000,000 the batch is refused whole,
 *    naming the cell being read, indexed or evaluated. Steps are counted,
 *    never timed, so the same batch on the same document is always applied
 *    or always refused.
 *
 * Every computed cell is written into the working copy and marked reached, so
 * the batch's answer carries it; the edits log is made from the operations
 * alone, so a computed cell is no edit. Pure for its callers.
 */

import { codePointCount } from '@/domain/models/app/tables/formula/catalogue/formula-text-service'
import {
  BLANK,
  type FormulaValue,
} from '@/domain/models/app/tables/formula/catalogue/formula-value'
import {
  evaluateSheetFormula,
  sheetError,
  sheetFormulaResultOf,
  type SheetFormulaReader,
  type SheetStepCounter,
} from '@/domain/models/app/tables/formula/formula-evaluator'
import { FORMULA_LIMITS } from '@/domain/models/app/tables/formula/formula-limits'
import {
  isRangeReference,
  parseSheetFormula,
  sheetFormulaCeilingOf,
  type SheetCellReference,
  type SheetFormulaCeiling,
  type SheetFormulaParse,
  type SheetRangeReference,
} from '@/domain/models/app/tables/formula/formula-sheet-parser'
import { addressOf, positionOf } from './sheet-address-service'
import {
  changedDefinitionsOf,
  changesDefinitions,
  definitionsRefusalOf,
  namedRangesHoldRefusal,
  openDefinitions,
  reachesChanged,
  wordsOf,
  type DefinitionChange,
  type SheetFormulaParser,
  type FormulaReach,
  type DocumentDefinitions,
} from './sheet-definitions-service'
import {
  componentsInOrder,
  dependentsOf,
  indexStepsOf,
  isCircle,
  readEdgesOf,
  readerIndexOf,
  type GraphBox,
  type GraphNode,
  type GraphStopped,
} from './sheet-formula-graph-service'
import {
  seekGoal,
  type GoalComputation,
  type GoalModel,
  type GoalSeams,
} from './sheet-goal-seek-service'
import { sheetNameKey } from './sheet-name-validation'
import { readingOrderOf, type ToRead } from './sheet-reading-order-service'
import {
  cellOfKey,
  cellsOf,
  columnOfKey,
  keyOf,
  reach,
  refuse,
  rowOfKey,
  workingSheetOf,
  type SheetBatchRefusal,
  type SheetSettings,
  type WorkingCopy,
  type WorkingSheet,
} from './sheet-working-copy-service'
import type { SheetRecalculation } from './sheet-batch-service'
import type { SheetCell } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

/** A recalculation done: how many steps it took, in all and by what they paid for. */
export interface SheetRecalculated {
  readonly kind: 'computed'
  readonly steps: number
  readonly parts: Readonly<Record<StepPhase, number>>
  /** The entries this application added to reach structures, each charged one step first. */
  readonly allocatedReachEntries: number
}

/** What a step pays for: reading the formulas, the graph of who reads what, evaluating. */
type StepPhase = 'reading' | 'graph' | 'evaluating'

/** One formula cell of the document. */
interface FormulaCell {
  readonly index: number
  readonly sheet: WorkingSheet
  readonly key: number
  readonly row: number
  readonly column: number
  readonly cell: SheetCell
  readonly formula: string
  readonly parsed: SheetFormulaParse
  /** Read as unreadable: a formula stored before its ceilings were held, over one. */
  readonly overCeiling: boolean
  /** What it reads, as the graph walks it: references past their sheet's edge left out, named ranges in. */
  readonly reads: readonly GraphBox[]
  /** Its own defined names and calls, and the reaches of the functions it calls, by reference. */
  readonly reach: FormulaReach
}

/** What a formula's text reaches through the definitions, worked out once per text. */
interface TextReach {
  readonly reach: FormulaReach
  /** The boxes of the named ranges its own words read. */
  readonly ownBoxes: readonly GraphBox[]
  /** What indexing its own boxes and its functions' boxes costs. */
  readonly indexSteps: number
  /** The calls of the document's functions it holds. */
  readonly calls: number
}

const NO_REACH: TextReach = {
  reach: { names: [], calls: [], reaches: [] },
  ownBoxes: [],
  indexSteps: 0,
  calls: 0,
}

const formulaTextOf = (cell: SheetCell): string => (cell.f ?? '=').slice(1)

const cellLabel = (sheet: Readonly<WorkingSheet>, row: number, column: number): string =>
  `${sheet.name}!${addressOf({ row, column })}`

/** The refusal of a written formula over a ceiling, naming the cell. */
const ceilingRefusal = (cell: string, crossed: SheetFormulaCeiling): SheetBatchRefusal => {
  switch (crossed.ceiling) {
    case 'length':
      return refuse(
        `Cell ${cell}: a formula holds at most ${FORMULA_LIMITS.textCharacters} characters; this one holds ${crossed.length}`,
        'sheet-formula-length'
      )
    case 'depth':
      return refuse(
        `Cell ${cell}: a formula nests at most ${FORMULA_LIMITS.depth} levels; this one nests ${crossed.depth}`,
        'sheet-formula-depth'
      )
    case 'range':
      return refuse(
        `Cell ${cell}: a range in a formula covers at most ${FORMULA_LIMITS.listElements} cells; ${crossed.range} covers ${crossed.area}`,
        'sheet-formula-range'
      )
  }
}

const stepsRefusal = (cell: string): SheetBatchRefusal =>
  refuse(
    `A batch may compute at most ${FORMULA_LIMITS.sheetSteps} steps of its formulas; this one needed more (it stopped at ${cell})`,
    'sheet-max-steps'
  )

/* eslint-disable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- one recalculation writes into the batch's own working copy, mutable by design and local to one call (see sheet-working-copy-service.ts) */

/** The step counter of one recalculation, tallied by phase: `take` answers false, and counts nothing, past the ceiling. */
const counterOf = () => {
  let used = 0
  let exhausted = false
  let phase: StepPhase = 'reading'
  const parts: Record<StepPhase, number> = { reading: 0, graph: 0, evaluating: 0 }
  return {
    take: (steps: number): boolean => {
      exhausted = exhausted || used + steps > FORMULA_LIMITS.sheetSteps
      if (!exhausted) {
        used += steps
        parts[phase] += steps
      }
      return !exhausted
    },
    enter: (next: StepPhase): void => {
      phase = next
    },
    used: (): number => used,
    parts: (): Readonly<Record<StepPhase, number>> => ({ ...parts }),
  }
}

type Counter = ReturnType<typeof counterOf>

/** The sheets of the working copy by name key, built once per application. */
const sheetsByName = (copy: Readonly<WorkingCopy>): ReadonlyMap<string, WorkingSheet> =>
  new Map(copy.sheets.map((sheet) => [sheet.nameKey, sheet] as const))

const boxOf = (reference: SheetCellReference | SheetRangeReference) =>
  isRangeReference(reference)
    ? { top: reference.top, left: reference.left, bottom: reference.bottom, right: reference.right }
    : { top: reference.row, left: reference.column, bottom: reference.row, right: reference.column }

/**
 * What a formula reads, as boxes on the sheets the document holds: a
 * reference to a sheet it does not hold, or past its sheet's last row or
 * column, reads nothing (it is `#REF!`), so it is no dependency.
 */
const readsOf = (
  byName: ReadonlyMap<string, WorkingSheet>,
  own: Readonly<WorkingSheet>,
  parsed: SheetFormulaParse
): readonly GraphBox[] =>
  (parsed.ok ? parsed.references : []).flatMap((reference) => {
    const target = reference.sheet === undefined ? own : byName.get(sheetNameKey(reference.sheet))
    const box = boxOf(reference)
    return target === undefined || box.bottom > target.rowCount || box.right > target.columnCount
      ? []
      : [{ sheet: target.id, ...box }]
  })

/**
 * What a formula's text reaches through the definitions: the functions it
 * calls read (and charged) the first time, the names it and they read, as
 * boxes. Worked out once per text.
 */
const textReachOf = (reading: Reading, formula: string, parsed: SheetFormulaParse): TextReach => {
  if (!parsed.ok) return NO_REACH
  const known = reading.reaches.get(formula)
  if (known !== undefined) return known
  const words = wordsOf(parsed.tree)
  if (words.names.length === 0 && words.calls.length === 0) return NO_REACH
  const reach = reading.definitions.reachOf(words)
  const ownBoxes = reach.names.flatMap((key) => reading.definitions.boxOf(key) ?? [])
  const indexSteps = reach.reaches.reduce(
    (total, called) => total + called.indexSteps,
    indexStepsOf(ownBoxes)
  )
  const calls = words.calls.filter((call) => reading.definitions.isFunction(call.toUpperCase()))
  const worked = { reach, ownBoxes, indexSteps, calls: calls.length }
  reading.reaches.set(formula, worked)
  return worked
}

/** The length of a formula's text in characters, judged before it is read. */
const lengthOver = (text: string): number | undefined => {
  if (text.length <= FORMULA_LIMITS.textCharacters) return undefined
  const length = codePointCount(text)
  return length > FORMULA_LIMITS.textCharacters ? length : undefined
}

/** A formula that is not read: stored over the length ceiling. */
const UNREAD: SheetFormulaParse = { ok: false, tokens: 0, nested: false }

/** One application's reading: its sheets by name, its parses and reaches by text, its definitions, its counter. */
interface Reading {
  readonly byName: ReadonlyMap<string, WorkingSheet>
  readonly parses: Map<string, SheetFormulaParse>
  readonly reaches: Map<string, TextReach>
  readonly definitions: DocumentDefinitions
  readonly steps: Counter
}

/** A formula read: its tree, the ceiling it crosses if any; its length judged before any token is read. */
const parsedOf = (
  reading: Reading,
  formula: string
): {
  readonly parsed: SheetFormulaParse
  readonly crossed?: SheetFormulaCeiling
  readonly fresh: boolean
} => {
  const over = lengthOver(formula)
  if (over !== undefined)
    return { parsed: UNREAD, crossed: { ceiling: 'length', length: over }, fresh: false }
  const known = reading.parses.get(formula)
  const parsed = known ?? parseSheetFormula(formula)
  reading.parses.set(formula, parsed)
  const crossed = sheetFormulaCeilingOf(formula, parsed)
  return crossed === undefined
    ? { parsed, fresh: known === undefined }
    : { parsed, crossed, fresh: known === undefined }
}

/**
 * One formula cell read, at `index`: its tokens charged the first time its
 * text is read, one step for the cell, and the steps of indexing what it
 * reads; a written formula over a ceiling refuses the batch.
 */
const readOne = (
  reading: Reading,
  { sheet, key, written }: ToRead,
  index: number
): FormulaCell | SheetBatchRefusal | undefined => {
  const cell = cellOfKey(sheet, key)
  if (cell === undefined) return undefined
  const row = rowOfKey(key)
  const column = columnOfKey(key)
  const label = cellLabel(sheet, row, column)
  const formula = formulaTextOf(cell)
  const { parsed, crossed, fresh } = parsedOf(reading, formula)
  if (crossed !== undefined && written) return ceilingRefusal(label, crossed)
  if (!reading.steps.take((fresh ? parsed.tokens : 0) + 1)) return stepsRefusal(label)
  const overCeiling = crossed !== undefined
  const defined = overCeiling ? NO_REACH : textReachOf(reading, formula, parsed)
  const stopped = reading.definitions.stopped()
  if (stopped !== undefined) return stepsRefusal(stopped)
  const references = overCeiling ? [] : readsOf(reading.byName, sheet, parsed)
  reading.steps.enter('graph')
  const indexed = reading.steps.take(indexStepsOf(references) + defined.indexSteps + defined.calls)
  reading.steps.enter('reading')
  if (!indexed) return stepsRefusal(label)
  const reads = [
    ...references,
    ...defined.ownBoxes,
    ...defined.reach.reaches.flatMap((called) => called.boxes),
  ]
  const { reach } = defined
  return { index, sheet, key, row, column, cell, formula, parsed, overCeiling, reads, reach }
}

/**
 * Every formula of the working copy read, as {@link readingOrderOf} orders
 * them: the refusal of the whole batch at a ceiling a written formula
 * crosses or at the step ceiling, or the formulas read.
 */
const readFormulas = (
  copy: WorkingCopy,
  operations: readonly SheetOperation[],
  definitions: DocumentDefinitions,
  steps: Counter
): readonly FormulaCell[] | SheetBatchRefusal => {
  const byName = sheetsByName(copy)
  const reading: Reading = { byName, parses: new Map(), reaches: new Map(), definitions, steps }
  const formulas: FormulaCell[] = []
  for (const each of readingOrderOf(copy, operations)) {
    const read = readOne(reading, each, formulas.length)
    if (read === undefined) continue
    if ('kind' in read) return read
    formulas.push(read)
  }
  return formulas
}

/** Whether a formula is computed whatever it reads: written by the batch, never computed, or naming an added sheet. */
const isSeed = (
  copy: Readonly<WorkingCopy>,
  formula: FormulaCell,
  added: ReadonlySet<string>
): boolean =>
  copy.reached.get(formula.sheet.id)?.has(formula.key) === true ||
  !Object.hasOwn(formula.cell, 'v') ||
  (formula.parsed.ok &&
    formula.parsed.references.some(
      (reference) => reference.sheet !== undefined && added.has(sheetNameKey(reference.sheet))
    ))

/** A stored cell read as a formula value: blank when empty, its error when it holds one. */
const valueOfCell = (cell: SheetCell | undefined): FormulaValue => {
  if (cell?.e !== undefined) return sheetError(cell.e)
  const value = cell?.v
  if (value === undefined || value === null) return BLANK
  if (typeof value === 'number') return { kind: 'number', value }
  return typeof value === 'boolean' ? { kind: 'boolean', value } : { kind: 'text', value }
}

/** The reader a formula on `own` reads the working copy through, by sheet name key. */
const readerOf = (
  byName: ReadonlyMap<string, WorkingSheet>,
  own: WorkingSheet
): SheetFormulaReader<WorkingSheet> => ({
  sheet: (qualifier) => (qualifier === undefined ? own : byName.get(sheetNameKey(qualifier))),
  cell: (sheet, row, column) => valueOfCell(cellsOf(sheet).get(keyOf(row, column))),
})

/** One reader per sheet, made when a formula of that sheet is first evaluated. */
const readersOf = (byName: ReadonlyMap<string, WorkingSheet>) => {
  const readers = new Map<string, SheetFormulaReader<WorkingSheet>>()
  return (own: WorkingSheet): SheetFormulaReader<WorkingSheet> => {
    const known = readers.get(own.id) ?? readerOf(byName, own)
    readers.set(own.id, known)
    return known
  }
}

/** Writes a formula's result into the working copy, and marks the cell reached. */
const store = (copy: WorkingCopy, formula: FormulaCell, value: FormulaValue): void => {
  const { v, e } = sheetFormulaResultOf(value)
  const f = `=${formula.formula}`
  cellsOf(formula.sheet).set(formula.key, e === undefined ? { f, v } : { f, v, e })
  reach(copy, formula.sheet.id, [formula.key])
}

/** What evaluating one application's formulas needs: its copy, its formulas, its readers and its counter. */
interface Evaluation {
  readonly copy: WorkingCopy
  readonly formulas: readonly FormulaCell[]
  readonly readerFor: (own: WorkingSheet) => SheetFormulaReader<WorkingSheet>
  readonly steps: SheetStepCounter
  readonly definitions: DocumentDefinitions
  /** Told of every cell written (a test seam). */
  readonly onWrite?: (() => void) | undefined
}

/** One group computed: a circle written as such, or its one formula evaluated; `false` once out of steps. */
const computeGroup = (
  evaluation: Evaluation,
  group: { readonly members: readonly number[]; readonly circle: boolean }
): boolean => {
  const { copy, formulas, readerFor, steps, definitions } = evaluation
  const members = group.members.map((member) => formulas[member]!)
  const [formula] = members
  if (group.circle)
    return members.every(
      (member) => (store(copy, member, sheetError('cycle')), evaluation.onWrite?.(), true)
    )
  if (formula === undefined) return true
  const value =
    !formula.parsed.ok || formula.overCeiling
      ? sheetError('parse')
      : evaluateSheetFormula(
          formula.parsed.tree,
          readerFor(formula.sheet),
          steps,
          definitions.context
        )
  if (!steps.take(0)) return false
  store(copy, formula, value)
  evaluation.onWrite?.()
  return true
}

/** The recomputed formulas' groups in the order they are computed; where it stopped once out of steps. */
type Groups = readonly { readonly members: readonly number[]; readonly circle: boolean }[]

/** The groups of the marked formulas, each after those it reads, charged in the graph phase. */
const groupsOf = (
  nodes: readonly GraphNode[],
  marked: Uint8Array,
  counter: Counter
): Groups | GraphStopped => {
  const edges = readEdgesOf(nodes, marked, counter)
  if ('stoppedAt' in edges) return edges
  return componentsInOrder(marked, edges).map((members) => ({
    members,
    circle: isCircle(members, edges),
  }))
}

/** The groups computed in order and written; where it stopped once out of steps. */
const evaluateGroups = (evaluation: Evaluation, groups: Groups): GraphStopped | undefined => {
  const stopped = groups.find((group) => !computeGroup(evaluation, group))
  return stopped === undefined ? undefined : { stoppedAt: stopped.members[0] ?? 0 }
}

/** The recomputed formulas in order, computed and written; where it stopped once out of steps. */
const computeInOrder = (
  evaluation: Evaluation,
  nodes: readonly GraphNode[],
  marked: Uint8Array,
  counter: Counter
): GraphStopped | undefined => {
  const groups = groupsOf(nodes, marked, counter)
  if ('stoppedAt' in groups) return groups
  counter.enter('evaluating')
  return evaluateGroups(evaluation, groups)
}

/** The formulas as the graph walks them: their sheet's id, their key, what they read. */
const graphOf = (formulas: readonly FormulaCell[]): readonly GraphNode[] =>
  formulas.map((formula) => ({ sheet: formula.sheet.id, key: formula.key, reads: formula.reads }))

/** The name keys of the sheets the batch adds. */
const addedNamesOf = (operations: readonly SheetOperation[]): ReadonlySet<string> =>
  new Set(operations.flatMap((op) => (op.op === 'addSheet' ? [sheetNameKey(op.name)] : [])))

/**
 * The formulas a change of definitions affects, one step for each found: those
 * reaching a name or a function the batch added, removed or changed.
 */
const affectedOf = (
  formulas: readonly FormulaCell[],
  changed: DefinitionChange | undefined,
  steps: Counter
): readonly number[] | GraphStopped => {
  if (changed === undefined) return []
  const affected = formulas.filter((formula) => reachesChanged(formula.reach, changed))
  const stopped = affected.find(() => !steps.take(1))
  return stopped === undefined
    ? affected.map((formula) => formula.index)
    : { stoppedAt: stopped.index }
}

/**
 * The formulas to recompute: the seeds, those a change of definitions
 * affects, and every formula reading, directly or not, a cell the batch
 * wrote or emptied.
 */
const markedOf = (
  graph: {
    readonly copy: WorkingCopy
    readonly operations: readonly SheetOperation[]
    readonly formulas: readonly FormulaCell[]
    readonly nodes: readonly GraphNode[]
    readonly changed: DefinitionChange | undefined
    /** Formulas computed whatever they read: a goal seek's `set`. */
    readonly seeded?: readonly number[]
  },
  steps: Counter
): Uint8Array | GraphStopped => {
  const { copy, operations, formulas, nodes, changed, seeded = [] } = graph
  const affected = affectedOf(formulas, changed, steps)
  if ('stoppedAt' in affected) return affected
  const added = addedNamesOf(operations)
  const seeds = formulas.filter((formula) => isSeed(copy, formula, added)).map((f) => f.index)
  return dependentsOf(
    { nodes, index: readerIndexOf(nodes) },
    [...new Set([...seeds, ...seeded, ...affected])],
    changedCellsOf(copy),
    steps
  )
}

/** Every cell the batch's operations wrote or emptied. */
const changedCellsOf = (copy: Readonly<WorkingCopy>) =>
  [...copy.reached].flatMap(([sheet, keys]) => [...keys].map((key) => ({ sheet, key })))

/**
 * The definitions of one application: when the batch changes them, every one
 * read and charged, then judged, the refusal of the whole batch at the first
 * that cannot be kept or once out of steps.
 */
const definitionsOfBatch = (
  copy: WorkingCopy,
  batch: {
    readonly changes: boolean
    readonly before: SheetSettings | undefined
    readonly parse: SheetFormulaParser | undefined
  },
  steps: Counter
): DocumentDefinitions | SheetBatchRefusal => {
  const { changes, before, parse } = batch
  const definitions = openDefinitions(copy, steps, changes ? before : undefined, parse)
  if (!changes) return definitions
  if (!definitions.readAll()) return stepsRefusal(definitions.stopped() ?? '')
  return definitionsRefusalOf(copy, definitions.formulaOf) ?? definitions
}

/**
 * The formulas of the batch's working copy computed after its last
 * operation, as the module comment says: the refusal of the whole batch at a
 * ceiling, or how many steps it took. The map of the sheets by name, the
 * parses and the index of who reads what are built once per application.
 */
export const recalculateWorkingCopy = (
  copy: WorkingCopy,
  operations: readonly SheetOperation[],
  before?: SheetSettings,
  seams?: { readonly parseFunction?: SheetFormulaParser }
): SheetRecalculated | SheetBatchRefusal => {
  const steps = counterOf()
  const changes = changesDefinitions(operations)
  const parse = seams?.parseFunction
  const definitions = definitionsOfBatch(copy, { changes, before, parse }, steps)
  if ('kind' in definitions) return definitions
  const computed = (): SheetRecalculated => ({
    kind: 'computed',
    steps: steps.used(),
    parts: steps.parts(),
    allocatedReachEntries: definitions.allocatedReachEntries(),
  })
  if (copy.formulas === 0) return computed()
  const formulas = readFormulas(copy, operations, definitions, steps)
  if (!Array.isArray(formulas)) return formulas as SheetBatchRefusal
  steps.enter('graph')
  const nodes = graphOf(formulas)
  const changed = changes
    ? definitions.changeOf(changedDefinitionsOf(before, copy.settings))
    : undefined
  const halted = definitions.stopped()
  if (halted !== undefined) return stepsRefusal(halted)
  const marked = markedOf({ copy, operations, formulas, nodes, changed }, steps)
  const readerFor = readersOf(sheetsByName(copy))
  const evaluation: Evaluation = { copy, formulas, readerFor, steps, definitions }
  const stopped = 'stoppedAt' in marked ? marked : computeInOrder(evaluation, nodes, marked, steps)
  return stopped === undefined ? computed() : stoppedRefusal(formulas, stopped)
}

/** The refusal at the step ceiling, naming the formula it stopped at. */
const stoppedRefusal = (formulas: readonly FormulaCell[], stopped: GraphStopped) => {
  const at = formulas[stopped.stoppedAt]
  return stepsRefusal(at === undefined ? '' : cellLabel(at.sheet, at.row, at.column))
}

/** The cell key of an address the schema read as one. */
const keyAt = (address: string): number => {
  const position = positionOf(address)
  return position === undefined ? -1 : keyOf(position.row, position.column)
}

/**
 * Every formula read, then the groups to compute again after the cells the
 * copy marks reached, in order: charged once, in the reading and graph phases.
 */
const dependentGroupsOf = (
  copy: WorkingCopy,
  set: { readonly sheet: string; readonly key: number },
  definitions: DocumentDefinitions,
  steps: Counter
): { readonly formulas: readonly FormulaCell[]; readonly groups: Groups } | SheetBatchRefusal => {
  const formulas = readFormulas(copy, [], definitions, steps)
  if (!Array.isArray(formulas)) return formulas as SheetBatchRefusal
  steps.enter('graph')
  const nodes = graphOf(formulas)
  const seeded = formulas
    .filter((formula) => formula.sheet.id === set.sheet && formula.key === set.key)
    .map((formula) => formula.index)
  const graph = { copy, operations: [], formulas, nodes, changed: undefined, seeded }
  const marked = markedOf(graph, steps)
  const groups = 'stoppedAt' in marked ? marked : groupsOf(nodes, marked, steps)
  return 'stoppedAt' in groups ? stoppedRefusal(formulas, groups) : { formulas, groups }
}

/**
 * A goal seek's model on the batch's working copy: once, under one counter,
 * the formulas read, the graph built, the dependents of `changing` and `set`
 * itself (its stored value is never trusted) found and ordered (charged as
 * {@link recalculateWorkingCopy} charges them); then each computation writes
 * x into `changing` and evaluates those formulas again in order on the same
 * counter, answering `set`'s value. A circle is written once, by the first
 * computation: it costs no step, so writing it again on every try would be
 * work no step pays for, and its cells hold the same error whatever x is. The
 * working copy holds the last computation's values.
 */
export const goalModelOf = (
  copy: WorkingCopy,
  goal: { readonly sheet: string; readonly set: string; readonly changing: string },
  before?: SheetSettings,
  seams?: GoalSeams
): GoalModel | SheetBatchRefusal => {
  seams?.onCounter?.()
  const steps = counterOf()
  const sheet = workingSheetOf(copy, goal.sheet)
  const definitions = definitionsOfBatch(copy, { changes: false, before, parse: undefined }, steps)
  if (sheet === undefined || 'kind' in definitions) {
    return 'kind' in definitions
      ? definitions
      : refuse(`The document has no sheet with the id "${goal.sheet}"`, 'sheet-not-found')
  }
  const changingKey = keyAt(goal.changing)
  const held = cellsOf(sheet).get(changingKey)?.v
  const start = typeof held === 'number' ? held : 0
  reach(copy, sheet.id, [changingKey])
  const setKey = keyAt(goal.set)
  const ordered = dependentGroupsOf(copy, { sheet: sheet.id, key: setKey }, definitions, steps)
  if ('kind' in ordered) return ordered
  const { formulas, groups } = ordered
  steps.enter('evaluating')
  const readerFor = readersOf(sheetsByName(copy))
  const evaluation: Evaluation = { copy, formulas, readerFor, steps, definitions, ...seams }
  const later = groups.filter((group) => !group.circle)
  let made = 0
  const compute: GoalComputation = (x) => {
    cellsOf(sheet).set(changingKey, { v: x })
    seams?.onWrite?.()
    made += 1
    const stopped = evaluateGroups(evaluation, made === 1 ? groups : later)
    if (stopped !== undefined) return stoppedRefusal(formulas, stopped)
    const value = valueOfCell(cellsOf(sheet).get(setKey))
    return value.kind === 'number' ? value.value : undefined
  }
  return { start, compute, steps: steps.used, parts: steps.parts }
}

/** A goal seek searched on the working copy: nothing once found (the copy holds the values found), or the refusal. */
const solveGoal = (
  copy: WorkingCopy,
  goal: Extract<SheetOperation, { readonly op: 'goalSeek' }>,
  before: SheetSettings | undefined
): SheetBatchRefusal | undefined => {
  const model = goalModelOf(copy, goal, before)
  if ('kind' in model) return model
  const sought = seekGoal(goal, model.start, model.compute)
  return sought.kind === 'refused' ? sought : undefined
}

/**
 * {@link recalculateWorkingCopy} as `applySheetBatch` takes it, for a batch
 * applied on `stored`: only a refusal matters there. The stored settings are
 * what the batch's definitions are compared with, and a batch moving rows,
 * columns, cells or sheets is refused while the document holds a named
 * range, before or after it.
 */
export const recalculateSheet =
  (stored: { readonly settings?: SheetSettings | undefined }): SheetRecalculation =>
  (copy, operations) => {
    const held = namedRangesHoldRefusal(stored.settings, copy.settings, operations)
    if (held !== undefined) return held
    const [only] = operations
    if (only?.op === 'goalSeek' && operations.length === 1)
      return solveGoal(copy, only, stored.settings)
    const result = recalculateWorkingCopy(copy, operations, stored.settings)
    return result.kind === 'refused' ? result : undefined
  }

/* eslint-enable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the working copy's writers end here */
