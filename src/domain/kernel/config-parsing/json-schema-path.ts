/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * Narrowing a JSON Schema document to the node a dotted CONFIG path names.
 *
 * The dotted form (`tables.fields`) is the vocabulary a config author already
 * writes and the one a decode finding's `path` speaks, rather than the JSON
 * pointer the document itself would want (`/properties/tables/items/...`). The
 * walk therefore has to see through the three things a rendered schema puts
 * between one key and the next: a `$ref` into `$defs`, a nullable union, and an
 * array standing for its element.
 *
 * Pure: the document is passed in, so a caller that renders it once can narrow
 * it any number of times.
 */

/** One node of a JSON Schema document. */
export type JsonSchemaNode = Readonly<Record<string, unknown>>

/** What a dotted path resolved to, or the segment that did not resolve. */
export type JsonSchemaPathResult =
  | { readonly found: true; readonly schema: JsonSchemaNode }
  | {
      readonly found: false
      /** The segment that named nothing. */
      readonly segment: string
      /** The dotted path that DID resolve before it; `''` is the root. */
      readonly resolved: string
      /** The keys that resolve where the walk stopped, for the refusal. */
      readonly availableKeys: ReadonlyArray<string>
    }

/** How far a `$ref` chain or a union nest is followed before the walk stops. */
const MAX_DEPTH = 16

/** Follow `$ref: '#/$defs/X'` to the definition it names. Cycle-safe by depth. */
export const deref = (node: JsonSchemaNode, root: JsonSchemaNode, depth = 0): JsonSchemaNode => {
  const ref = node['$ref']
  if (typeof ref !== 'string' || !ref.startsWith('#/$defs/') || depth > MAX_DEPTH) return node
  const defs = root['$defs']
  if (!isRecord(defs)) return node
  const target = defs[ref.slice('#/$defs/'.length)]
  return isRecord(target) ? deref(target, root, depth + 1) : node
}

/**
 * The branches of a union node, each dereferenced, a nested union flattened
 * into its own branches; `[]` for a node that is not a union.
 */
export const unionBranches = (
  node: JsonSchemaNode,
  root: JsonSchemaNode,
  depth = 0
): ReadonlyArray<JsonSchemaNode> => {
  const branches = node['anyOf'] ?? node['oneOf']
  if (!Array.isArray(branches) || depth > MAX_DEPTH) return []
  return branches
    .filter((branch): branch is JsonSchemaNode => isRecord(branch))
    .map((branch) => deref(branch, root))
    .flatMap((branch) => {
      const nested = unionBranches(branch, root, depth + 1)
      return nested.length > 0 ? nested : [branch]
    })
}

/**
 * Drop the `null` arm of a nullable union and follow into the real branch.
 *
 * Every optional root key renders as `anyOf: [{ $ref }, { type: 'null' }]`, so
 * a walk that did not unwrap would stop at the union and report that `tables`
 * declares nothing. A union of SEVERAL real branches (the field types, the
 * component types) is kept: choosing its first branch would answer one field
 * type for all of them.
 */
const unwrapUnion = (node: JsonSchemaNode, root: JsonSchemaNode, depth = 0): JsonSchemaNode => {
  if (depth > MAX_DEPTH) return node
  const real = unionBranches(node, root).filter((branch) => branch['type'] !== 'null')
  const [only] = real
  return real.length === 1 && only !== undefined ? unwrapUnion(only, root, depth + 1) : node
}

/** The string values a branch's `type` member is fixed to (`const` or `enum`). */
const constantsOf = (node: unknown): ReadonlyArray<string> => {
  if (!isRecord(node)) return []
  if (typeof node['const'] === 'string') return [node['const']]
  const values = node['enum']
  return Array.isArray(values) ? values.filter((v): v is string => typeof v === 'string') : []
}

/**
 * The member that tells the branches of a union apart, when there is one: the
 * `type` of a field or of a component. Each branch is named by the values it
 * fixes that member to, so `tables.fields.currency` names the currency branch.
 */
export const discriminatedBranches = (
  node: JsonSchemaNode,
  root: JsonSchemaNode
): ReadonlyArray<{ readonly values: ReadonlyArray<string>; readonly branch: JsonSchemaNode }> => {
  const branches = unionBranches(node, root).filter((branch) => branch['type'] !== 'null')
  const named = branches.map((branch) => {
    const { properties } = branch
    const member = isRecord(properties) ? properties['type'] : undefined
    return { values: constantsOf(isRecord(member) ? deref(member, root) : member), branch }
  })
  // A catch-all branch (a field type this build does not know) names nothing and is left out.
  const told = named.filter((entry) => entry.values.length > 0)
  return told.length > 1 ? told : []
}

/** An array node stands for its element: `tables.fields` means a TABLE's fields. */
export const throughArray = (node: JsonSchemaNode, root: JsonSchemaNode): JsonSchemaNode => {
  const { items } = node
  return isRecord(items) ? unwrapUnion(deref(items, root), root) : node
}

/** The node a dotted path names, normalised so the caller gets a usable schema. */
export const normalise = (node: JsonSchemaNode, root: JsonSchemaNode): JsonSchemaNode =>
  unwrapUnion(deref(node, root), root)

/** The segments that resolve below a node: its keys, or the names of its branches. */
export const keysAt = (node: JsonSchemaNode, root: JsonSchemaNode): ReadonlyArray<string> => {
  const { properties } = node
  if (isRecord(properties)) return Object.keys(properties)
  return discriminatedBranches(node, root).flatMap((entry) => entry.values)
}

/** The member `segment` of a node, a union's branch named `segment`, or `undefined`. */
const childOf = (
  here: JsonSchemaNode,
  segment: string,
  root: JsonSchemaNode
): JsonSchemaNode | undefined => {
  const { properties } = here
  if (isRecord(properties)) {
    const next = properties[segment]
    return isRecord(next) ? next : undefined
  }
  const named = discriminatedBranches(here, root).find((entry) => entry.values.includes(segment))
  if (named !== undefined) return named.branch
  // A key every branch may hold (`tables.fields.name`): the first branch that has it.
  const holder = unionBranches(here, root)
    .map((branch) => branch['properties'])
    .find((members) => isRecord(members) && isRecord(members[segment]))
  return isRecord(holder) && isRecord(holder[segment]) ? holder[segment] : undefined
}

/**
 * The children of a node by the segment that names each: its members, or the
 * branches of a union by their `type`. The node is read as a path segment
 * reads it: through a nullable union and an array.
 */
export const childrenAt = (
  node: JsonSchemaNode,
  root: JsonSchemaNode
): ReadonlyArray<readonly [string, JsonSchemaNode]> => {
  const here = throughArray(normalise(node, root), root)
  return keysAt(here, root).flatMap((segment) => {
    const child = childOf(here, segment, root)
    return child === undefined ? [] : [[segment, child] as const]
  })
}

interface WalkState {
  readonly node: JsonSchemaNode
  readonly resolved: string
  readonly miss?: Extract<JsonSchemaPathResult, { readonly found: false }>
}

const walkSegment = (state: WalkState, segment: string, root: JsonSchemaNode): WalkState => {
  if (state.miss !== undefined) return state
  const here = throughArray(normalise(state.node, root), root)
  const next = childOf(here, segment, root)
  if (next === undefined)
    return {
      ...state,
      miss: { found: false, segment, resolved: state.resolved, availableKeys: keysAt(here, root) },
    }
  return {
    node: next,
    resolved: state.resolved === '' ? segment : `${state.resolved}.${segment}`,
  }
}

/**
 * The whole document, or the sub-schema at a dotted config path.
 *
 * The returned sub-schema is DEREFERENCED at its root but keeps any nested
 * `#/$defs/...` pointers, so it stays a fraction of the whole document while
 * remaining resolvable against it. A blank path, or one made only of dots,
 * names the root.
 */
export const resolveJsonSchemaPath = (
  root: JsonSchemaNode,
  path: string | undefined
): JsonSchemaPathResult => {
  const segments = (path ?? '')
    .split('.')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
  if (segments.length === 0) return { found: true, schema: root }
  const walked = segments.reduce<WalkState>((state, segment) => walkSegment(state, segment, root), {
    node: root,
    resolved: '',
  })
  return walked.miss ?? { found: true, schema: normalise(walked.node, root) }
}
