/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * SELECTION ORDER — why this is not a `.sort()`
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `check-quality.ts` takes `slice(0, MAX_E2E_SPECS)`. Over a lexicographic sort of the
 * repo-relative paths, the cap would be a prefix of the ALPHABET, not of any relevance order: it
 * would drop the same whole tiers every single time, tiers the matching rule named as relevant. The
 * determinism is the harm: it is not "we sample 20 of 141", it is "we run the same 20 forever and
 * never the other 121".
 *
 * The cap stays (it buys real wall-clock; see MAX_E2E_SPECS in
 * check-quality.ts), and this order decides WHAT it keeps, in three tiers:
 *
 *   1. PINNED — specs a rule enumerated literally via `specPatterns`, plus any
 *      spec file the change set edited DIRECTLY. Always emitted first, so they
 *      are inside the cap structurally rather than by alphabetical luck. This is
 *      what makes `specs/api/error-response-contract.spec.ts` survivable without
 *      depending on `specs/api/` sorting early — see the ERROR-PATH block in
 *      `spec-mapping-service.ts`.
 *   2. AFFINITY — within each glob group, specs whose path shares naming tokens
 *      with the changed source bubble to the front (`islands/data-table/**` ->
 *      `component-types/data/data-table.spec.ts` before `.../feedback/*`).
 *   3. ROUND-ROBIN across glob groups — one spec per group per pass, so every
 *      glob a matching rule declared gets representation before any single glob
 *      takes its 21st slot. This is what stops a whole tier being erased.
 *
 * The result is deterministic: the same change set always yields the same order.
 * There is no rotation: a gate whose selection differs between two runs of the
 * same change makes "I fixed it, re-run" unverifiable.
 */

/** Path segments that carry no discriminating information for affinity. */
const AFFINITY_STOPWORDS: ReadonlySet<string> = new Set([
  'src',
  'specs',
  'index',
  'app',
  'apps',
  'models',
  'domain',
  'presentation',
  'infrastructure',
  'application',
  'routes',
  'islands',
  'island',
  'components',
  'component',
  'types',
  'type',
  'shared',
  'utils',
  'helpers',
  'lib',
  'use',
  'get',
  'set',
  'live',
  'spec',
  'test',
  'ts',
  'tsx',
])

/**
 * Naming tokens of a path, for affinity scoring.
 *
 * `src/presentation/islands/data-table/frozen-columns.ts`
 *   -> {data, table, frozen, columns}
 * `specs/design-system/component-types/data/data-table.spec.ts`
 *   -> {design, system, data, table}
 * -> affinity 2 ({data, table}), which is what lifts the data-table visual
 * contract above the 33 unrelated component-type specs in the same glob.
 */
export const pathTokens = (filePath: string): ReadonlySet<string> => {
  const withoutExt = filePath.replace(/\.(spec|test)?\.?(tsx|ts)$/, '')
  const tokens = withoutExt
    .split(/[/\-_.]+/)
    .map((t) => t.toLowerCase())
    .filter((t) => t.length > 2 && !AFFINITY_STOPWORDS.has(t))
  return new Set(tokens)
}

export const affinityScore = (sourceTokens: ReadonlySet<string>, specPath: string): number => {
  let score = 0
  for (const token of pathTokens(specPath)) {
    if (sourceTokens.has(token)) score += 1
  }
  return score
}

/**
 * A selected spec plus the provenance the ordering needs.
 *
 * `groupKey` identifies the (changed file, glob pattern) pair that produced it.
 * Grouping on the PAIR rather than on the glob alone matters for multi-file
 * change sets: two different changed files hitting `specs/tables/**` are two
 * independent relevance claims and each deserves round-robin representation.
 */
export interface RankedSpec {
  readonly path: string
  readonly groupKey: string
  readonly affinity: number
  readonly pinned: boolean
}

/**
 * Order a ranked selection: pinned first, then round-robin across glob groups
 * with each group internally sorted by affinity (desc) then path (asc).
 *
 * Deduplication keeps the STRONGEST claim on a path — pinned beats un-pinned,
 * and higher affinity beats lower — so a spec that one rule merely globbed and
 * another rule pinned is treated as pinned.
 */
export const orderRankedSpecs = (entries: readonly RankedSpec[]): readonly string[] => {
  const best = new Map<string, RankedSpec>()
  for (const entry of entries) {
    const existing = best.get(entry.path)
    const stronger =
      existing === undefined ||
      (entry.pinned && !existing.pinned) ||
      (entry.pinned === existing.pinned && entry.affinity > existing.affinity)
    if (stronger) best.set(entry.path, entry)
  }

  const pinned: string[] = []
  // Insertion-ordered: group order is first-appearance order, which is a pure
  // function of (changedFiles order x rule order x glob order).
  const groups = new Map<string, RankedSpec[]>()

  for (const entry of best.values()) {
    if (entry.pinned) {
      pinned.push(entry.path)
      continue
    }
    const bucket = groups.get(entry.groupKey)
    if (bucket) bucket.push(entry)
    else groups.set(entry.groupKey, [entry])
  }

  for (const bucket of groups.values()) {
    bucket.sort((a, b) => b.affinity - a.affinity || a.path.localeCompare(b.path))
  }

  const interleaved: string[] = []
  const buckets = [...groups.values()]
  const deepest = buckets.reduce((max, b) => Math.max(max, b.length), 0)
  for (let round = 0; round < deepest; round++) {
    for (const bucket of buckets) {
      const entry = bucket[round]
      if (entry) interleaved.push(entry.path)
    }
  }

  return [...pinned.sort(), ...interleaved]
}
