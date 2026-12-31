/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The syntax tree of a formula: what the parser
 * produces, the resolver checks and, later, the emitter lowers and the
 * evaluator interprets. Every node carries the 1-based character position of
 * its first token, so a refusal can point at it.
 */

/** Where a reference's name came from: `name`, `{name}`, `prop("name")` or `field('name')`. */
export type ReferenceForm = 'bare' | 'brace' | 'prop' | 'field'

/** The binary operators, normalised: `==` is `=`, `<>` is `!=`, `&&` is `and`, `||` stays concatenation. */
export type BinaryOperator =
  | 'or'
  | 'and'
  | '='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | '&'
  | '||'
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
  | '^'
  /** PostgreSQL's pattern match, kept with its PostgreSQL meaning, and refused on SQLite. */
  | '~'
  | '~*'
  | '!~'
  | '!~*'

/** The prefix operators: `not` is the loose SQL word, `!` the tight symbol. */
export type UnaryOperator = 'not' | '!' | '-' | '+'

export type FormulaNode =
  | { readonly kind: 'number'; readonly value: number; readonly raw: string; readonly at: number }
  | { readonly kind: 'text'; readonly value: string; readonly at: number }
  | { readonly kind: 'boolean'; readonly value: boolean; readonly at: number }
  | { readonly kind: 'blank'; readonly at: number }
  | {
      readonly kind: 'reference'
      readonly name: string
      readonly form: ReferenceForm
      readonly at: number
    }
  | { readonly kind: 'cell'; readonly reference: string; readonly at: number }
  | {
      readonly kind: 'call'
      readonly name: string
      readonly args: readonly FormulaNode[]
      /** Written `x.f(…)`: `x` is the first argument. */
      readonly method: boolean
      readonly at: number
    }
  | {
      readonly kind: 'unary'
      readonly operator: UnaryOperator
      readonly operand: FormulaNode
      readonly at: number
    }
  | {
      readonly kind: 'binary'
      readonly operator: BinaryOperator
      readonly left: FormulaNode
      readonly right: FormulaNode
      readonly at: number
    }
  | {
      readonly kind: 'conditional'
      readonly test: FormulaNode
      readonly then: FormulaNode
      readonly otherwise: FormulaNode
      readonly at: number
    }
  | {
      readonly kind: 'case'
      /** `CASE x WHEN …` compares `x`; `CASE WHEN …` tests each condition. */
      readonly subject: FormulaNode | undefined
      readonly branches: readonly { readonly when: FormulaNode; readonly then: FormulaNode }[]
      readonly otherwise: FormulaNode | undefined
      readonly at: number
    }
  | {
      readonly kind: 'cast'
      readonly operand: FormulaNode
      /** The type as written, lower-cased (`text`, `integer`, `double precision`). */
      readonly type: string
      readonly form: 'cast' | 'colon'
      readonly at: number
    }
  | {
      readonly kind: 'is-null'
      readonly operand: FormulaNode
      readonly negated: boolean
      readonly at: number
    }
  | {
      readonly kind: 'in'
      readonly operand: FormulaNode
      readonly list: readonly FormulaNode[]
      readonly negated: boolean
      readonly at: number
    }
  | {
      readonly kind: 'between'
      readonly operand: FormulaNode
      readonly low: FormulaNode
      readonly high: FormulaNode
      readonly negated: boolean
      readonly at: number
    }
  | {
      readonly kind: 'extract'
      readonly part: string
      readonly operand: FormulaNode
      readonly at: number
    }
  | {
      readonly kind: 'substring'
      readonly operand: FormulaNode
      readonly from: FormulaNode
      readonly length: FormulaNode | undefined
      readonly at: number
    }
  | {
      readonly kind: 'overlay'
      readonly operand: FormulaNode
      readonly placing: FormulaNode
      readonly from: FormulaNode
      readonly length: FormulaNode | undefined
      readonly at: number
    }
  | {
      /**
       * PostgreSQL's array subscript `x[i]` or slice `x[a:b]`, kept with its PostgreSQL
       * meaning.
       */
      readonly kind: 'subscript'
      readonly operand: FormulaNode
      readonly index: FormulaNode
      readonly upper: FormulaNode | undefined
      readonly at: number
    }
  | { readonly kind: 'interval'; readonly text: string; readonly at: number }
  | {
      readonly kind: 'clock'
      readonly name: 'CURRENT_DATE' | 'CURRENT_TIMESTAMP'
      readonly at: number
    }

type NodeOf<K extends FormulaNode['kind']> = Extract<FormulaNode, { readonly kind: K }>

const present = (node: FormulaNode | undefined): readonly FormulaNode[] =>
  node === undefined ? [] : [node]

const NO_CHILDREN = (): readonly FormulaNode[] => []

/** Each kind's children, in reading order: one entry per kind, so a new kind cannot be missed. */
const CHILDREN: {
  readonly [K in FormulaNode['kind']]: (node: NodeOf<K>) => readonly FormulaNode[]
} = {
  number: NO_CHILDREN,
  text: NO_CHILDREN,
  boolean: NO_CHILDREN,
  blank: NO_CHILDREN,
  reference: NO_CHILDREN,
  cell: NO_CHILDREN,
  interval: NO_CHILDREN,
  clock: NO_CHILDREN,
  call: (node) => node.args,
  unary: (node) => [node.operand],
  binary: (node) => [node.left, node.right],
  conditional: (node) => [node.test, node.then, node.otherwise],
  case: (node) => [
    ...present(node.subject),
    ...node.branches.flatMap((branch) => [branch.when, branch.then]),
    ...present(node.otherwise),
  ],
  cast: (node) => [node.operand],
  'is-null': (node) => [node.operand],
  extract: (node) => [node.operand],
  in: (node) => [node.operand, ...node.list],
  subscript: (node) => [node.operand, node.index, ...present(node.upper)],
  between: (node) => [node.operand, node.low, node.high],
  substring: (node) => [node.operand, node.from, ...present(node.length)],
  overlay: (node) => [node.operand, node.placing, node.from, ...present(node.length)],
}

/** The nodes directly under `node`, in reading order. */
export const childrenOf = (node: FormulaNode): readonly FormulaNode[] =>
  (CHILDREN[node.kind] as (each: FormulaNode) => readonly FormulaNode[])(node)

/** The kinds that hold a value or name one; every other node is a call or an operator. */
const LEAF_KINDS: ReadonlySet<FormulaNode['kind']> = new Set([
  'number',
  'text',
  'boolean',
  'blank',
  'reference',
  'cell',
  'interval',
  'clock',
])

const isLeaf = (node: FormulaNode): boolean => LEAF_KINDS.has(node.kind)

/**
 * How deep `node` nests (sentence S4b): a leaf is 0, and each call or
 * operator adds one level to the deepest node it wraps. Parentheses are not
 * nodes, so they add none.
 */
export const depthOf = (node: FormulaNode): number =>
  isLeaf(node) ? 0 : 1 + Math.max(0, ...childrenOf(node).map(depthOf))

/** Every node of the tree, `node` first, in reading order. */
export const nodesOf = (node: FormulaNode): readonly FormulaNode[] => [
  node,
  ...childrenOf(node).flatMap(nodesOf),
]
