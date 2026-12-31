/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one walk over `AppSchema`'s AST that the schema censuses share.
 *
 * Three gates ask a question of every option the config accepts —
 * `Doc Annotation Census` (does it say what it is for?),
 * `Infrastructure Key Census` (does its NAME say it tunes the engine rather
 * than the business?) and the `Dead Option Census` (does anything in `src/`
 * read it?). The walk is the part that is easy to get subtly wrong (a `Suspend`
 * not expanded, a union member not entered, an array element not reached), and
 * three copies disagree on what "every option" means.
 *
 * ## Visited by IDENTITY, not by path
 *
 * A schema object reused at forty paths is ONE definition. Counting it once is
 * the right unit for every question above, and it is the only unit that
 * terminates: a path-keyed walk of this schema grows without bound with depth
 * (the rationale is in `check-doc-annotation-census.ts`). The cost: a property's
 * `path` is the path of its FIRST visit, and a floor must be stated in
 * definitions, never copied from a path-keyed count.
 *
 * ## Open records
 *
 * `Schema.Record(Schema.String, X)` keeps `X` on an index signature, not on a
 * property. {@link WalkOptions.indexSignatures} enters it, under a `*` path
 * segment. It is opt-in because `Doc Annotation Census` reads its corpus
 * without it.
 */

import {
  astOf,
  proseAnnotationOf,
  type SchemaNode,
} from '@/domain/models/app/design/type-introspection'

/** One property of one object node, as the walk first reaches it. */
export interface PropertyVisit {
  readonly name: string
  /** Dotted path from the root at the first visit (`[]` for an array element, `*` for a record value). */
  readonly path: string
  /** The property's own node: for an optional field, a `Union` with `Undefined`. */
  readonly type: SchemaNode
  /**
   * The label of the nearest enclosing node that carries one, or `undefined`
   * at the root. A node's label is its `identifier` annotation, else the value
   * of a `type` property that is one string literal (a component, a field
   * type, an action branch): `dialog` and `collapsible` both declare `hydrate`,
   * and without the second rule both would read as their container's.
   *
   * A stable name for a row: `DataSource.debounceMs` survives a schema
   * reorganisation that moves the dotted path.
   */
  readonly owner: string | undefined
  /** The property's path relative to its owner's node (`path` itself at the root). */
  readonly ownedPath: string
}

export interface WalkVisitor {
  readonly onNode?: (node: SchemaNode) => void
  readonly onProperty?: (visit: PropertyVisit) => void
}

export interface WalkOptions {
  /** Enter the value schema of an open record (`Schema.Record`). Default `false`. */
  readonly indexSignatures?: boolean
}

/** What a walk saw: definitions, not paths. */
export interface WalkTotals {
  readonly nodes: number
  readonly properties: number
}

/** The node a `Suspend` stands for, expanded once; `undefined` when the thunk throws. */
export const suspendedNode = (node: SchemaNode): SchemaNode | undefined => {
  const { thunk } = node as { readonly thunk?: unknown }
  if (typeof thunk !== 'function') return undefined
  try {
    const resolved = (thunk as () => unknown)()
    return (
      astOf(resolved) ??
      (typeof resolved === 'object' && resolved !== null ? (resolved as SchemaNode) : undefined)
    )
  } catch {
    return undefined
  }
}

/** A `type` property holding exactly one string literal, as a component or field branch declares it. */
const discriminantOf = (node: SchemaNode): string | undefined => {
  const type = node.propertySignatures?.find((property) => property.name === 'type')?.type
  return type?._tag === 'Literal' && typeof type.literal === 'string' ? type.literal : undefined
}

/** The label a node lends the properties beneath it — see {@link PropertyVisit.owner}. */
export const labelOf = (node: SchemaNode): string | undefined =>
  proseAnnotationOf(node, 'identifier') ?? discriminantOf(node)

interface Owner {
  readonly label: string | undefined
  /** The path of the labelled node, the prefix stripped from `ownedPath`. */
  readonly path: string
}

const relativeTo = (path: string, base: string): string =>
  base === ''
    ? path
    : path.startsWith(`${base}.`)
      ? path.slice(base.length + 1)
      : path.slice(base.length)

interface IndexSignatureNode {
  readonly type?: SchemaNode
}

/**
 * Walk a schema root, calling the visitor once per AST node and once per
 * property of every object node. Order is deterministic (declaration order,
 * depth first), so a property's first-visit `path` and `owner` are stable
 * across runs.
 */
export const walkSchema = (
  root: SchemaNode | undefined,
  visitor: WalkVisitor,
  options: WalkOptions = {}
): WalkTotals => {
  const seen = new Set<SchemaNode>()
  // A fold over ~10,000 nodes whose accumulators are local to this call.
  const totals = { nodes: 0, properties: 0 }

  const descend = (node: SchemaNode | undefined, path: string, owner: Owner): void => {
    if (node === undefined || seen.has(node)) return
    seen.add(node)
    totals.nodes += 1
    visitor.onNode?.(node)
    const label = labelOf(node)
    const here: Owner = label === undefined ? owner : { label, path }

    if (node._tag === 'Suspend') {
      descend(suspendedNode(node), path, here)
      return
    }
    for (const property of node.propertySignatures ?? []) {
      const name = String(property.name)
      const childPath = path === '' ? name : `${path}.${name}`
      totals.properties += 1
      visitor.onProperty?.({
        name,
        path: childPath,
        type: property.type,
        owner: here.label,
        ownedPath: relativeTo(childPath, here.path),
      })
      descend(property.type, childPath, here)
    }
    if (options.indexSignatures === true) {
      const indexes = (node as { readonly indexSignatures?: readonly IndexSignatureNode[] })
        .indexSignatures
      for (const index of indexes ?? []) {
        descend(index.type, path === '' ? '*' : `${path}.*`, here)
      }
    }
    for (const member of node.types ?? []) descend(member, path, here)
    for (const element of [...(node.rest ?? []), ...(node.elements ?? [])]) {
      descend(element, `${path}[]`, here)
    }
  }

  descend(root, '', { label: undefined, path: '' })
  return totals
}
