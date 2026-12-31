/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The graph of a document's formulas, as the recalculation walks it: which
 * formulas read a changed cell (and so are recomputed), which recomputed
 * formulas each reads, and the circles among them in the order they are
 * computed. A formula is a node by its index; what it reads is a list of
 * rectangles of cells by sheet id.
 *
 * Who reads what is an index built once per application: per sheet and per
 * column, the row intervals of the references, in a tree that finds every
 * interval holding a row without visiting the others, so no formula is ever
 * tested against a cell it does not read. Its steps:
 *
 * - **Indexing**: one per reference, plus one per column a range spans
 *   ({@link indexStepsOf}, charged by the caller as it reads each formula).
 * - **Finding the readers of a cell**: one for the look-up and one per formula
 *   found reading it.
 * - **Ordering**: for each reference of a marked formula, one per column of
 *   its rectangle looked up and one per marked formula found inside it.
 *
 * Every walk keeps an explicit stack or queue, so a chain of 200,000 formulas
 * neither overflows nor recurses. Pure for its callers: what is mutable is
 * local to one call.
 */

import { columnOfKey, rowOfKey } from './sheet-working-copy-service'

/** A rectangle of cells a formula reads, on the sheet `sheet` (an id). */
export interface GraphBox {
  readonly sheet: string
  readonly top: number
  readonly left: number
  readonly bottom: number
  readonly right: number
}

/** A formula of the graph: where it is, and what it reads. */
export interface GraphNode {
  readonly sheet: string
  readonly key: number
  readonly reads: readonly GraphBox[]
}

/** A cell of a sheet, by its key. */
export interface GraphCell {
  readonly sheet: string
  readonly key: number
}

/** What every walk counts its steps on: `take` answers false past the ceiling. */
interface Steps {
  readonly take: (steps: number) => boolean
}

/** A walk stopped by its counter, at the node it was about to follow. */
export interface GraphStopped {
  readonly stoppedAt: number
}

/** The steps indexing what one formula reads costs: one per reference, plus one per column of each. */
export const indexStepsOf = (reads: readonly GraphBox[]): number =>
  reads.reduce((total, box) => total + 1 + (box.right - box.left + 1), 0)

/* eslint-disable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- one application's own index, queue and stacks, local to one call: a chain of 200,000 formulas must neither recurse nor copy per step */

/**
 * The row intervals of one column's references, sorted by their top row, with
 * a tree of the lowest bottom row below each node of a binary tree over them:
 * a look-up descends only into the branches holding an interval that covers
 * its row.
 */
interface ColumnIntervals {
  readonly tops: Int32Array
  readonly bottoms: Int32Array
  readonly readers: Int32Array
  /** `maxBottom[v]`: the lowest bottom row of the intervals under node `v`, leaves from `size`. */
  readonly maxBottom: Int32Array
  readonly size: number
}

/** Who reads which cell: per sheet id, per column, the intervals of the references. */
export type ReaderIndex = ReadonlyMap<string, ReadonlyMap<number, ColumnIntervals>>

const intervalsOf = (entries: readonly (readonly [number, number, number])[]): ColumnIntervals => {
  const sorted = entries.toSorted((left, right) => left[0] - right[0])
  let size = 1
  while (size < sorted.length) size *= 2
  const maxBottom = new Int32Array(2 * size).fill(0)
  const tops = new Int32Array(sorted.length)
  const bottoms = new Int32Array(sorted.length)
  const readers = new Int32Array(sorted.length)
  sorted.forEach(([top, bottom, reader], index) => {
    tops[index] = top
    bottoms[index] = bottom
    readers[index] = reader
    maxBottom[size + index] = bottom
  })
  for (let node = size - 1; node >= 1; node -= 1) {
    maxBottom[node] = Math.max(maxBottom[2 * node]!, maxBottom[2 * node + 1]!)
  }
  return { tops, bottoms, readers, maxBottom, size }
}

/** The index of who reads what, over the formulas `nodes`: built once per application. */
export const readerIndexOf = (nodes: readonly GraphNode[]): ReaderIndex => {
  const entries = new Map<string, Map<number, [number, number, number][]>>()
  nodes.forEach((node, reader) => {
    for (const box of node.reads) {
      let bySheet = entries.get(box.sheet)
      if (bySheet === undefined) {
        bySheet = new Map()
        entries.set(box.sheet, bySheet)
      }
      for (let column = box.left; column <= box.right; column += 1) {
        let list = bySheet.get(column)
        if (list === undefined) {
          list = []
          bySheet.set(column, list)
        }
        list.push([box.top, box.bottom, reader])
      }
    }
  })
  return new Map(
    [...entries].map(([sheet, columns]) => [
      sheet,
      new Map([...columns].map(([column, list]) => [column, intervalsOf(list)])),
    ])
  )
}

/** How many intervals start at or above `row`: they alone may cover it. */
const startingBy = (tops: Int32Array, row: number): number => {
  let low = 0
  let high = tops.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (tops[middle]! <= row) low = middle + 1
    else high = middle
  }
  return low
}

/** Every reader of the intervals of `column` covering `row`, appended to `found`. */
const coveringOf = (intervals: ColumnIntervals, row: number, found: number[]): void => {
  const candidates = startingBy(intervals.tops, row)
  if (candidates === 0) return
  const stack: number[] = [1, 0, intervals.size]
  while (stack.length > 0) {
    const high = stack.pop()!
    const low = stack.pop()!
    const node = stack.pop()!
    if (low >= candidates || intervals.maxBottom[node]! < row) continue
    if (high - low === 1) {
      found.push(intervals.readers[low]!)
      continue
    }
    const middle = (low + high) >>> 1
    stack.push(2 * node, low, middle, 2 * node + 1, middle, high)
  }
}

/** The formulas reading the cell `cell`, through the index; each found once per reference holding it. */
export const readersOfCell = (index: ReaderIndex, cell: GraphCell): readonly number[] => {
  const intervals = index.get(cell.sheet)?.get(columnOfKey(cell.key))
  const found: number[] = []
  if (intervals !== undefined) coveringOf(intervals, rowOfKey(cell.key), found)
  return found
}

/**
 * The formulas to recompute: `seeds`, then every formula reading a cell of
 * `changed` or the cell of a formula already marked. Each cell looked up
 * costs one step, and each formula found reading it one more; each formula is
 * marked once, and its own cell looked up once.
 */
export const dependentsOf = (
  { nodes, index }: { readonly nodes: readonly GraphNode[]; readonly index: ReaderIndex },
  seeds: readonly number[],
  changed: readonly GraphCell[],
  steps: Steps
): Uint8Array | GraphStopped => {
  const marked = new Uint8Array(nodes.length)
  const queue: { readonly cell: GraphCell; readonly from: number }[] = changed.map((cell) => ({
    cell,
    from: seeds[0] ?? 0,
  }))
  for (const seed of seeds) {
    marked[seed] = 1
    queue.push({ cell: nodes[seed]!, from: seed })
  }
  for (let at = 0; at < queue.length; at += 1) {
    const { cell, from } = queue[at]!
    if (!steps.take(1)) return { stoppedAt: from }
    const readers = readersOfCell(index, cell)
    if (!steps.take(readers.length)) return { stoppedAt: readers[0] ?? from }
    for (const reader of readers) {
      if (marked[reader] === 1) continue
      marked[reader] = 1
      queue.push({ cell: nodes[reader]!, from: reader })
    }
  }
  return marked
}

/** The marked formulas of each sheet, per column: their rows sorted, with their node. */
type MarkedIndex = ReadonlyMap<string, ReadonlyMap<number, readonly (readonly [number, number])[]>>

const markedIndexOf = (nodes: readonly GraphNode[], marked: Uint8Array): MarkedIndex => {
  const bySheet = new Map<string, Map<number, [number, number][]>>()
  nodes.forEach((node, index) => {
    if (marked[index] !== 1) return
    let columns = bySheet.get(node.sheet)
    if (columns === undefined) {
      columns = new Map()
      bySheet.set(node.sheet, columns)
    }
    const column = columnOfKey(node.key)
    let rows = columns.get(column)
    if (rows === undefined) {
      rows = []
      columns.set(column, rows)
    }
    rows.push([rowOfKey(node.key), index])
  })
  for (const columns of bySheet.values()) {
    for (const rows of columns.values()) rows.sort((left, right) => left[0] - right[0])
  }
  return bySheet
}

/** The first entry of `rows` at or below `row`. */
const firstFrom = (rows: readonly (readonly [number, number])[], row: number): number => {
  let low = 0
  let high = rows.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (rows[middle]![0] < row) low = middle + 1
    else high = middle
  }
  return low
}

/** The marked formulas inside `box`, column by column, each found by a binary search. */
const markedInside = (
  columns: ReadonlyMap<number, readonly (readonly [number, number])[]>,
  box: GraphBox
): number[] => {
  const inside: number[] = []
  for (let column = box.left; column <= box.right; column += 1) {
    const rows = columns.get(column)
    if (rows === undefined) continue
    for (
      let at = firstFrom(rows, box.top);
      at < rows.length && rows[at]![0] <= box.bottom;
      at += 1
    ) {
      inside.push(rows[at]![1])
    }
  }
  return inside
}

/**
 * The marked formulas each marked formula reads: for each of its references
 * on a sheet holding marked formulas, one step per column of its rectangle
 * looked up, then one per marked formula found inside it.
 */
export const readEdgesOf = (
  nodes: readonly GraphNode[],
  marked: Uint8Array,
  steps: Steps
): readonly (readonly number[])[] | GraphStopped => {
  const markedIndex = markedIndexOf(nodes, marked)
  const edges: number[][] = nodes.map(() => [])
  for (let index = 0; index < nodes.length; index += 1) {
    if (marked[index] === 0) continue
    for (const box of nodes[index]!.reads) {
      const columns = markedIndex.get(box.sheet)
      if (columns === undefined) continue
      if (!steps.take(box.right - box.left + 1)) return { stoppedAt: index }
      const inside = markedInside(columns, box)
      if (!steps.take(inside.length)) return { stoppedAt: index }
      edges[index]!.push(...inside)
    }
  }
  return edges
}

/** Tarjan's walk over the marked formulas, one explicit frame per node on the path. */
interface Walk {
  readonly order: Int32Array
  readonly low: Int32Array
  readonly onStack: Uint8Array
  readonly stack: number[]
  readonly components: number[][]
  next: number
}

const visit = (walk: Walk, node: number): void => {
  walk.order[node] = walk.next
  walk.low[node] = walk.next
  walk.next += 1
  walk.stack.push(node)
  walk.onStack[node] = 1
}

/** The circle closed at `root`, popped off the walk's stack. */
const closeComponent = (walk: Walk, root: number): void => {
  const component: number[] = []
  for (let member = walk.stack.pop(); member !== undefined; member = walk.stack.pop()) {
    walk.onStack[member] = 0
    component.push(member)
    if (member === root) break
  }
  walk.components.push(component)
}

const walkFrom = (walk: Walk, root: number, edges: readonly (readonly number[])[]): void => {
  const frames: { readonly node: number; edge: number }[] = [{ node: root, edge: 0 }]
  visit(walk, root)
  while (frames.length > 0) {
    const frame = frames.at(-1)!
    const target = edges[frame.node]?.[frame.edge]
    frame.edge += 1
    if (target !== undefined && walk.order[target] === -1) {
      visit(walk, target)
      frames.push({ node: target, edge: 0 })
    } else if (target !== undefined) {
      if (walk.onStack[target] === 1) {
        walk.low[frame.node] = Math.min(walk.low[frame.node]!, walk.order[target]!)
      }
    } else {
      frames.pop()
      const parent = frames.at(-1)
      if (parent !== undefined) {
        walk.low[parent.node] = Math.min(walk.low[parent.node]!, walk.low[frame.node]!)
      }
      if (walk.low[frame.node] === walk.order[frame.node]) closeComponent(walk, frame.node)
    }
  }
}

/**
 * The marked formulas grouped into their circles (a group of one when on
 * none), each group after every group it reads, so computing them in this
 * order reads every recomputed value once it is known.
 */
export const componentsInOrder = (
  marked: Uint8Array,
  edges: readonly (readonly number[])[]
): readonly (readonly number[])[] => {
  const count = edges.length
  const walk: Walk = {
    order: new Int32Array(count).fill(-1),
    low: new Int32Array(count),
    onStack: new Uint8Array(count),
    stack: [],
    components: [],
    next: 0,
  }
  for (let root = 0; root < count; root += 1) {
    if (marked[root] === 1 && walk.order[root] === -1) walkFrom(walk, root, edges)
  }
  return walk.components
}

/* eslint-enable functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the walks end here */

/** Whether a group is a circle: more than one formula, or one reading its own cell. */
export const isCircle = (
  component: readonly number[],
  edges: readonly (readonly number[])[]
): boolean => {
  const [only] = component
  return component.length > 1 || (only !== undefined && (edges[only] ?? []).includes(only))
}
