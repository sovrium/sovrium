/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse a parsed config whose object graph is not a TREE.
 *
 * A YAML alias is a shared REFERENCE, not a copy: `Bun.YAML.parse` stores one node and N
 * pointers to it, while AppSchema's decode reads a config as a tree. A document that
 * shares a node is refused before it is decoded.
 *
 * The guard keys on the SHARING itself (a node reachable by more than one path), never on
 * a measure of size, depth or expansion. The walk stops at the first node it meets twice,
 * so its cost is bounded by the distinct nodes, and a config with no sharing pays one
 * O(nodes) walk.
 *
 * IDENTITY, NOT VALUE. Two sibling objects that merely LOOK alike — two tables
 * each declaring a `title` field, the single most common shape in any config —
 * are distinct objects and are never flagged. Only `===` identity counts.
 *
 * ═══ WHY THIS IS AT THE PARSE SEAM AND NOT IN `decodeAppConfigObject` ═══
 *
 * The decoder is THE config choke point, so a guard there would cover every entry point
 * by construction. But the invariant this guard rests on, "a config is a tree", is a
 * property of TEXT, not of configs. It holds for anything parsed from JSON or YAML: JSON
 * has no sharing construct, and YAML shares only through an anchor. It is FALSE of a
 * TypeScript or in-memory JS config, where sharing a `const` between sections is ordinary
 * DRY authoring, and a decode-time guard would refuse that config. Nor is there a `skip`
 * option, for the reason `decode-app-config.ts` has none for `onExcessProperty`.
 *
 * Every JSON/YAML text-to-config path funnels through `parseJsonContent` /
 * `parseYamlContent` (`app-content-parsing.ts`), so `sovrium validate`, `start`, `build`,
 * `reload` and `seed` are all covered. The automation handler parses separately, by
 * design, and calls the same detector. A `.ts` config is code the operator runs, and is
 * not judged here.
 *
 * `$ref` IS UNAFFECTED, and it is what the error message tells authors to use instead.
 * `resolveRefs` keeps no result cache, so two references to the same partial produce two
 * distinct objects, and it runs strictly AFTER this guard.
 */

/**
 * Child entries of a container, each labelled with the path step that reaches it.
 * Arrays contribute `[0]`, objects contribute `.key`, so a reported path reads
 * like the config an author wrote.
 */
const entriesOf = (node: object): readonly (readonly [string, unknown])[] =>
  Array.isArray(node)
    ? node.map((value, index) => [`[${index}]`, value] as const)
    : Object.entries(node as Record<string, unknown>).map(
        ([key, value]) => [`.${key}`, value] as const
      )

/**
 * Depth-first search for the first node reachable twice, short-circuiting on the
 * first hit.
 *
 * `found ?? walk(...)` is load-bearing: once a collision is found, `??` stops evaluating,
 * so no descendant of a later sibling is ever visited.
 */
const walk = (node: unknown, path: string, seen: WeakSet<object>): string | undefined => {
  if (node === null || typeof node !== 'object') return undefined
  if (seen.has(node)) return path
  // eslint-disable-next-line functional/no-expression-statements -- local accumulator
  void seen.add(node)
  return entriesOf(node).reduce<string | undefined>(
    (found, [step, child]) => found ?? walk(child, `${path}${step}`, seen),
    undefined
  )
}

/**
 * Path of the first multiply-reachable node, or `undefined` when the graph is a
 * tree.
 *
 * Exported for its unit tests and for callers that want the verdict as data;
 * `assertConfigIsTree` is the enforcing wrapper.
 * @public
 */
export const findSharedReferencePath = (parsed: unknown): string | undefined =>
  walk(parsed, '$', new WeakSet<object>())

/**
 * The refusal, written for the author who hand-wrote an anchor for DRY rather
 * than for the attacker. It names the offending path, the construct responsible,
 * and — critically — the supported alternative, since `&name`/`*name` is a
 * reasonable thing to reach for and "rejected" alone leaves nowhere to go.
 * @public
 */
export const sharedReferenceMessage = (path: string): string =>
  `Config rejected: the parsed document is not a tree — the value at \`${path}\` is ` +
  `reachable by more than one path. A YAML anchor/alias (\`&name\` / \`*name\`) makes one ` +
  `node a shared reference across many positions, which expands exponentially when the ` +
  `config is decoded and can exhaust CPU and memory. Use a \`$ref\` to a separate file to ` +
  `share configuration between sections.`

/**
 * Throw unless the parsed config is a tree.
 *
 * Throwing rather than returning a verdict is deliberate at this seam: every
 * caller of `parseJsonContent` / `parseYamlContent` already handles a parse
 * throw (`Bun.YAML.parse` throws a `SyntaxError` on malformed input), so the
 * refusal surfaces through paths that exist, with no new contract and no way to
 * parse a config from text while skipping the check.
 * @public
 */
export const assertConfigIsTree = (parsed: unknown): void => {
  const shared = findSharedReferencePath(parsed)
  if (shared !== undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- parse-seam refusal, see above
    throw new Error(sharedReferenceMessage(shared))
  }
}
