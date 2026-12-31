/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Schema path extraction for the progress schema-coherence checks.
 *
 * Walks the generated AppSchema JSON Schema into the set of legal dot-paths a
 * documented YAML block or API response may use, the open-record paths whose
 * sub-keys are free, and the prefixes the recursion guard truncated (folded back
 * by `foldRecursivePath`). Extracted from `check-progress.ts`, its only runtime
 * caller, along the one seam that is pure: JSON Schema in, path sets out — plus
 * `appSchemaPaths`, the real AppSchema walked once per process.
 */

import { generateAppJsonSchema } from '../../src/domain/models/app/app-json-schema'

/**
 * Does this schema node — or ANY node in its union/array branch closure — carry
 * named `properties`?
 *
 * A node that constrains nothing ANYWHERE in its branch set is an open record.
 * A node with a structured branch is NOT, even when a sibling branch (or an
 * under-specified `items: { type: 'object' }`) expresses no constraint.
 *
 * This resolves `$ref` with its OWN cycle guard, independently of the caller's
 * traversal guard. That independence is the point: `extractValidPaths` stops
 * descending into a recursive `$def` it is already expanding, so component
 * `children` reaches the caller looking empty even though it resolves to
 * `ComponentChildElement`, a union of object variants with real `properties`
 * (`type`, `props`, `content`, ...). Without this lookahead, `children` would be
 * misread as free-form and its sub-keys would silently stop being checked —
 * trading a noisy false positive for an invisible false negative, which is the
 * worse failure for a drift check.
 */
function branchHasNamedProperties(
  node: Record<string, unknown> | undefined,
  defs: Record<string, unknown> | undefined,
  seen: Set<string> = new Set()
): boolean {
  if (!node || typeof node !== 'object') return false

  const ref = schemaRefOf(node)
  if (ref) {
    if (seen.has(ref)) return false
    seen.add(ref)
    const target = defs?.[ref.replace(/^#\/\$defs\//, '')] as Record<string, unknown> | undefined
    return branchHasNamedProperties(target, defs, seen)
  }

  const props = node['properties'] as Record<string, unknown> | undefined
  if (props && Object.keys(props).length > 0) return true

  const branches =
    (node['anyOf'] as Array<Record<string, unknown>> | undefined) ??
    (node['oneOf'] as Array<Record<string, unknown>> | undefined)
  if (branches?.some((b) => branchHasNamedProperties(b, defs, seen))) return true

  const items = node['items'] as Record<string, unknown> | undefined
  return branchHasNamedProperties(items, defs, seen)
}

/**
 * JSON Schema keywords that carry documentation only and constrain nothing.
 * A schema node composed exclusively of these accepts ANY value.
 */
const JSON_SCHEMA_ANNOTATION_KEYS = new Set([
  'title',
  'description',
  'default',
  'examples',
  'deprecated',
  'readOnly',
  'writeOnly',
  '$comment',
])

/** Whether a schema node carries documentation keywords only. */
const isAnnotationOnly = (node: unknown): boolean =>
  typeof node === 'object' &&
  node !== null &&
  Object.keys(node).every((key) => JSON_SCHEMA_ANNOTATION_KEYS.has(key))

/**
 * The `$ref` a node stands for: its own, or that of a DESCRIBED REFERENCE.
 *
 * Effect 4 renders a property carrying a key-level description beside a shared
 * `$def` as `{ allOf: [{ $ref }, { description }] }` (a bucket file condition's
 * `when` and `exemptRoles`). That node IS the reference, documented at its use
 * site, so every reader here takes it exactly as it took the plain `$ref` the
 * same property rendered as before it was described. Read anywhere else, `when`
 * walked to nothing below it, so every legal key under it was reported absent.
 *
 * Only that exact shape: one `$ref` member, every other member and the node's
 * own keys documentation only. Any other `allOf` in the schema is a check
 * (`pattern`, `minLength`) or, on the component reference,
 * `{ type: 'object', additionalProperties: {} }`; reading THAT as structure would
 * make `components` an open record and stop every key below it being checked.
 */
export function schemaRefOf(node: Record<string, unknown> | undefined): string | undefined {
  const own = node?.['$ref']
  if (typeof own === 'string') return own
  const members = node?.['allOf']
  if (node === undefined || !Array.isArray(members)) return undefined
  const refs = members.flatMap((member: Record<string, unknown> | undefined) =>
    typeof member?.['$ref'] === 'string' ? [member['$ref']] : []
  )
  const restIsDocs =
    members.every((member) => typeof member?.['$ref'] === 'string' || isAnnotationOnly(member)) &&
    Object.keys(node).every((key) => key === 'allOf' || JSON_SCHEMA_ANNOTATION_KEYS.has(key))
  return refs.length === 1 && restIsDocs ? refs[0] : undefined
}

/** Joins arm segments in an arm scope; a control char no dot-path or literal holds. */
const ARM_SCOPE_SEPARATOR = '\u0001'

/**
 * The discriminant signature of a union member: every property pinned to ONE
 * literal (`const`, or a one-value `enum` — how Effect 4 emits `Schema.Literal`),
 * as sorted `key=value` pairs. `undefined` when the member pins nothing, i.e. it
 * is not a discriminated arm and opens no scope of its own.
 */
function armTagOf(
  props: Record<string, unknown> | undefined,
  resolve: (node: Record<string, unknown>) => Record<string, unknown>
): string | undefined {
  if (!props) return undefined
  const pins = Object.entries(props).flatMap(([key, raw]) => {
    if (!raw || typeof raw !== 'object') return []
    const prop = resolve(raw as Record<string, unknown>)
    if ('const' in prop) return [`${key}=${JSON.stringify(prop['const'])}`]
    const values = prop['enum']
    return Array.isArray(values) && values.length === 1
      ? [`${key}=${JSON.stringify(values[0])}`]
      : []
  })
  return pins.length > 0 ? pins.sort().join(',') : undefined
}

/**
 * Two arm scopes are related when one encloses the other (or they are equal):
 * a config CAN be in both at once, so structure seen in one vetoes an inferred
 * record in the other. Diverging scopes are sibling arms — mutually exclusive.
 */
function armScopeEncloses(outer: string, inner: string): boolean {
  return outer === inner || inner.startsWith(`${outer}${ARM_SCOPE_SEPARATOR}`)
}

function armScopesRelated(a: string, b: string): boolean {
  return armScopeEncloses(a, b) || armScopeEncloses(b, a)
}

/**
 * Recursively extract all valid dot-paths from a JSON Schema object.
 * Handles $ref, anyOf/oneOf (union types), a described reference (`schemaRefOf`), properties, and Record types
 * (patternProperties/additionalProperties).
 *
 * Returns { paths, recordPaths, truncatedPaths } where:
 * - paths: Set of all explicitly named dot-paths
 * - recordPaths: Set of paths that accept arbitrary sub-keys (Record types)
 * - truncatedPaths: prefix → ancestor prefix, for branches the cycle guard cut
 *   short (see `truncatedPaths` below and `foldRecursivePath`)
 */
export function extractValidPaths(
  schema: Record<string, unknown>,
  defs?: Record<string, unknown>,
  prefix?: string
): {
  paths: Set<string>
  recordPaths: Set<string>
  truncatedPaths: Map<string, string>
  refTargets: Map<string, string>
} {
  const paths = new Set<string>()
  // Records proven by an explicit JSON Schema keyword (patternProperties /
  // object additionalProperties). Always authoritative.
  const recordPaths = new Set<string>()
  // Dot-path -> the `$defs` key the node AT that path references directly.
  //
  // This is the schema stating, in its own vocabulary, that two positions hold
  // the same sub-schema — strictly better evidence than the name-plus-shape
  // heuristic `computeSchemaPathFingerprint` otherwise falls back on. It is what
  // lets the 85 keys of `design.components`, each a `$ref` to one generated def,
  // count as ONE coverage unit instead of 85.
  const refTargets = new Map<string, string>()
  // Prefixes where the CYCLE GUARD below stopped the walk, each mapped to the
  // ancestor prefix at which that same `$def` was ALREADY being expanded.
  //
  // This is deliberately NOT merged into `recordPaths`. Both mean "do not judge
  // a sub-key by name", but they are different facts and the distinction is the
  // only way a reader can tell WHY a path went unchecked:
  //
  //   recordPaths    — an open `Schema.Record`: ANY key is legal there.
  //   truncatedPaths — a legal recursion (component → children → component)
  //                    that the guard refused to re-enter. Keys below it are
  //                    exactly as constrained as at the anchor; we simply had
  //                    not walked there.
  //
  // Because the anchor expands the SAME `$def`, a truncated sub-path can be
  // folded back onto it and checked for real rather than abstained on — see
  // `foldRecursivePath`. That is strictly stronger than abstaining: an illegal
  // key below `children` still fails.
  const truncatedPaths = new Map<string, string>()
  // Records inferred from the ABSENCE of a constraint. Weaker evidence, so a
  // structured branch anywhere in the node's closure vetoes them (see below).
  //
  // Both are keyed by dot-path AND by the discriminated-union ARM SCOPE the walk
  // was in (see `armTagOf`). Dot-paths erase union arms — `flow/stop`'s free-form
  // `props.output` and `document/generatePdf`'s structured `props.output` are the
  // same string `automations.actions.props.output` — so a path-only veto let one
  // arm's structure switch the record off in a DIFFERENT arm that no config can
  // be in at the same time. The scope restores that one distinction and no other.
  const inferredRecordPaths = new Map<string, Set<string>>()
  const structuredPaths = new Map<string, Set<string>>()
  const note = (into: Map<string, Set<string>>, path: string, scope: string) => {
    const scopes = into.get(path) ?? new Set<string>()
    scopes.add(scope)
    into.set(path, scopes)
  }
  const resolvedDefs = defs ?? (schema['$defs'] as Record<string, unknown> | undefined)

  // Resolve $ref
  const resolve = (node: Record<string, unknown>): Record<string, unknown> => {
    const ref = schemaRefOf(node)
    if (ref && resolvedDefs) {
      const defKey = ref.replace(/^#\/\$defs\//, '')
      return (resolvedDefs[defKey] as Record<string, unknown>) ?? node
    }
    return node
  }

  // `branchHasNamedProperties` with a FRESH guard is a pure function of the node and
  // `resolvedDefs`, both fixed for this call — yet the walk asks it about the same
  // shared `$defs` nodes thousands of times, once per path that reaches them, and each
  // answer re-walks that node's whole branch closure. Remembering the answer per node
  // changes no result and saves most of this function's cost.
  const namedPropertiesByNode = new WeakMap<object, boolean>()
  const hasNamedProperties = (node: Record<string, unknown>): boolean => {
    const known = namedPropertiesByNode.get(node)
    if (known !== undefined) return known
    const answer = branchHasNamedProperties(node, resolvedDefs)
    namedPropertiesByNode.set(node, answer)
    return answer
  }

  // Track $defs currently being expanded in the ancestor chain to detect cycles.
  // Recursive schemas (e.g., ViewFilterNode → ViewFilterNode, SectionItem → Children → SectionItem)
  // would cause infinite recursion without this guard.
  const expandingDefs = new Set<string>()
  // Mirrors `expandingDefs` (same add/delete sites): the prefix at which each
  // in-flight `$def` began expanding, i.e. where its properties were recorded.
  const expansionAnchors = new Map<string, string>()

  // `scope` is the chain of discriminated-union arms the walk is inside;
  // `asUnionBranch` says this node was reached as a member of an anyOf/oneOf
  // (directly or through alias hops), which is the only place an arm can open.
  const walk = (
    node: Record<string, unknown>,
    currentPrefix: string,
    scope: string = '',
    asUnionBranch: boolean = false
  ) => {
    // Cycle detection: if this node is a $ref, check if the target def is already being expanded
    const ref = schemaRefOf(node)
    const defKey = ref?.replace(/^#\/\$defs\//, '')
    // Recorded BEFORE the cycle guard: a truncated position still holds that
    // def, and that identity is exactly what the fingerprint wants.
    //
    // FIRST arrival wins, deliberately. A prefix is re-entered for each union
    // branch and for each alias hop, so last-write-wins would record whichever
    // branch happened to be walked last — conflating a union with ONE of its
    // members, and doing so in an order nothing guarantees. The first arrival is
    // the outermost node, which is literally the def this path references.
    if (defKey && currentPrefix && !refTargets.has(currentPrefix)) {
      refTargets.set(currentPrefix, defKey)
    }
    if (defKey) {
      if (expandingDefs.has(defKey)) {
        // Cycle detected — stop recursion, but REMEMBER where we stopped and
        // which ancestor prefix carries the same def's properties. Without this,
        // "absent from `paths`" would be indistinguishable from "invalid" for
        // every key below a legal recursion.
        const anchor = expansionAnchors.get(defKey)
        // A strictly shorter anchor guarantees `foldRecursivePath` terminates.
        // An equal-length anchor (a self-referencing union branch at the SAME
        // prefix) loses nothing: the outer expansion already recorded there.
        if (anchor !== undefined && anchor.length < currentPrefix.length) {
          truncatedPaths.set(currentPrefix, anchor)
        }
        return
      }
      expandingDefs.add(defKey)
      expansionAnchors.set(defKey, currentPrefix)
    }

    const resolved = resolve(node)

    // Schema.Unknown fields accept any sub-key (e.g., structuredData, analytics custom config).
    // These serialize as {"$id": "/schemas/unknown", "title": "unknown"} with no properties/items.
    if (resolved['$id'] === '/schemas/unknown' && currentPrefix) {
      recordPaths.add(currentPrefix)
      if (defKey) {
        expandingDefs.delete(defKey)
        expansionAnchors.delete(defKey)
      }
      return
    }

    // Handle properties directly
    const props = resolved['properties'] as Record<string, unknown> | undefined
    // A union member pinning a literal discriminant (`type: 'flow'`,
    // `operator: 'stop'`) is an ARM: everything below it lives in its own scope.
    // The arm node itself stays in the parent scope — the veto AT the union's
    // own path must still see every branch (the under-specified-branch case).
    const armTag = asUnionBranch ? armTagOf(props, resolve) : undefined
    const childScope = armTag ? `${scope}${ARM_SCOPE_SEPARATOR}${currentPrefix}#${armTag}` : scope
    if (props) {
      for (const key of Object.keys(props)) {
        const fullPath = currentPrefix ? `${currentPrefix}.${key}` : key
        paths.add(fullPath)
        walk(props[key] as Record<string, unknown>, fullPath, childScope)
      }
    }

    // Detect Record types: patternProperties or object additionalProperties with no named props.
    // These accept any sub-key (e.g., theme.colors, theme.spacing, theme.shadows).
    const hasPatternProps = resolved['patternProperties'] !== undefined
    const hasObjectAdditionalProps =
      resolved['additionalProperties'] !== undefined &&
      typeof resolved['additionalProperties'] === 'object'
    const hasNoNamedProps = !props || Object.keys(props).length === 0

    // `type: 'object'` carrying NO property constraint at all, and not explicitly
    // closed, accepts arbitrary sub-keys by JSON Schema semantics. This is how
    // Effect 4 serialises `Schema.Record(Schema.String, Schema.Unknown)` — an
    // `unknown` VALUE type constrains nothing, so no `additionalProperties`
    // schema is emitted and the branch above cannot see it (e.g.
    // `pages.scripts.config`).
    const isOpenObject =
      resolved['type'] === 'object' &&
      !hasPatternProps &&
      resolved['additionalProperties'] !== false

    // A node carrying only annotations (`{}`, `{ description: '...' }`) constrains
    // nothing and therefore also accepts arbitrary sub-keys. This is a bare
    // `Schema.Unknown` whose `$id: '/schemas/unknown'` marker was dropped by an
    // enclosing `annotate()` / `optional()` / `NullOr()` wrapper — the marker check
    // above only fires while that annotation survives (e.g. `pages.meta.schema`,
    // which serialises to `anyOf: [{}, { type: 'null' }]`).
    const isUnconstrained = Object.keys(resolved).every((k) => JSON_SCHEMA_ANNOTATION_KEYS.has(k))

    if (currentPrefix && hasNamedProperties(node)) {
      note(structuredPaths, currentPrefix, scope)
    }

    if ((hasPatternProps || hasObjectAdditionalProps) && hasNoNamedProps && currentPrefix) {
      recordPaths.add(currentPrefix)
    } else if ((isOpenObject || isUnconstrained) && hasNoNamedProps && currentPrefix) {
      note(inferredRecordPaths, currentPrefix, scope)
    }

    // Follow an ALIAS `$def` — one whose whole body is a bare `$ref`
    // (`ComponentChildren -> Arrays_1`, `PageComponentItem -> Union_286`).
    // `resolve()` is single-hop, so such a def resolves to a node with no
    // `properties`/`anyOf`/`items` of its own and the walk would dead-end
    // SILENTLY — recording the alias's own path and nothing beneath it. That is
    // indistinguishable downstream from "this path has no sub-keys", which is
    // how a legal `pages.components.children.type` came to be reported as absent
    // from the AppSchema. Re-entering `walk` (rather than looping inside
    // `resolve`) keeps the cycle guard in charge: an alias chain that closes back
    // on an in-flight def truncates and is recorded above.
    if (resolved !== node && schemaRefOf(resolved) !== undefined) {
      walk(resolved, currentPrefix, scope, asUnionBranch)
    }

    // Handle anyOf / oneOf (union types like boolean | object)
    const branches =
      (resolved['anyOf'] as Array<Record<string, unknown>> | undefined) ??
      (resolved['oneOf'] as Array<Record<string, unknown>> | undefined)
    if (branches) {
      for (const branch of branches) {
        walk(branch, currentPrefix, scope, true)
      }
    }

    // Handle array items (traverse into array element schema)
    const items = resolved['items'] as Record<string, unknown> | undefined
    if (items) {
      walk(items, currentPrefix, scope)
    }

    // Remove from expanding set so sibling branches can still reference this def
    if (defKey) {
      expandingDefs.delete(defKey)
      expansionAnchors.delete(defKey)
    }
  }

  walk(schema, prefix ?? '')

  // An inferred record survives only where NO walk of that path, in a RELATED
  // arm scope, ever saw a structured branch. This keeps the inference from
  // silently switching off key checking for a union that merely has one
  // under-specified branch — the branches of one union share a scope, so that
  // case vetoes exactly as before. Only two DIVERGING arm scopes (sibling arms
  // of a discriminated union, neither enclosing the other) are independent.
  for (const [candidate, inferredScopes] of inferredRecordPaths) {
    const structuredScopes = structuredPaths.get(candidate)
    const vetoed =
      structuredScopes !== undefined &&
      [...inferredScopes].every((inferred) =>
        [...structuredScopes].some((structured) => armScopesRelated(inferred, structured))
      )
    if (!vetoed) recordPaths.add(candidate)
  }

  return { paths, recordPaths, truncatedPaths, refTargets }
}

/**
 * Fold a dot-path through every cycle-truncated prefix it sits under, so it can
 * be checked against the paths that WERE walked.
 *
 * `extractValidPaths` stops at the first revisit of a `$def`, so a legal
 * recursion records `pages.components.children` and nothing beneath it. But the
 * truncated branch resolves to the SAME `$def` as its anchor, so
 * `pages.components.children.type` is legal exactly when `pages.components.type`
 * is. Rewriting the longest matching truncated prefix to its anchor — repeatedly,
 * so `children.children.type` folds twice — turns "not walked" back into a real
 * check instead of an abstention.
 *
 * Terminates: every fold replaces a prefix with a STRICTLY shorter one (enforced
 * where `truncatedPaths` is populated), so `current` shrinks each iteration.
 *
 * Known slack: the anchor prefix may also carry paths contributed by SIBLING
 * union branches walked at that same prefix, so folding can accept a key that
 * belongs to a sibling variant rather than to this one. That is a bounded
 * over-acceptance within one union, not a blanket abstention — an unknown key
 * still folds to something absent from `paths` and is still reported.
 */
export function foldRecursivePath(
  docPath: string,
  truncatedPaths: ReadonlyMap<string, string>
): string {
  if (truncatedPaths.size === 0) return docPath
  let current = docPath
  for (;;) {
    let longest = ''
    for (const prefix of truncatedPaths.keys()) {
      if (prefix.length > longest.length && current.startsWith(`${prefix}.`)) {
        longest = prefix
      }
    }
    if (longest === '') return current
    const anchor = truncatedPaths.get(longest) ?? ''
    const rest = current.slice(longest.length + 1)
    current = anchor === '' ? rest : `${anchor}.${rest}`
  }
}

/**
 * The AppSchema JSON Schema and the dot-paths walked out of it, computed ONCE per
 * process.
 *
 * Both are a pure function of `AppSchema`, which cannot change while a process
 * runs, and the walk is the expensive half (~1.5–2 s idle, ~4 s under load): a
 * progress run asked for it twice and the unit suite once per coverage test. No
 * caller mutates either the document or the returned sets, so sharing them changes
 * no verdict. A test that needs a DIFFERENT schema calls `extractValidPaths` on its
 * own document, as every synthetic case in `check-progress.test.ts` already does.
 */
let appSchemaPathsCache:
  | (ReturnType<typeof extractValidPaths> & { readonly jsonSchema: Record<string, unknown> })
  | undefined
export const appSchemaPaths = (): NonNullable<typeof appSchemaPathsCache> => {
  if (appSchemaPathsCache === undefined) {
    const jsonSchema = generateAppJsonSchema() as Record<string, unknown>
    appSchemaPathsCache = { jsonSchema, ...extractValidPaths(jsonSchema) }
  }
  return appSchemaPathsCache
}
