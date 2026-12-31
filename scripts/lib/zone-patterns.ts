/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The typed zone map: how `design.zones[]` is READ off a config, and what its
 * patterns MEAN when matched against a route.
 *
 * WHY IT IS ITS OWN MODULE
 *   `check-brand-zone-drift.ts` is capped at 760
 *   effective lines by `eslint/scripts.config.ts`, and `bun run quality` runs
 *   ESLint with `--max-warnings 0`, so the cap FAILS rather than warns.
 *
 * THERE IS ONE SPELLING OF THE MAP: `design.zones[]` in the app's config.
 *
 * WHY `normalizePattern`
 *   It answers "what zone does this pattern name?" of every
 *   entry: a trailing `/*` is redundant with the prefix rule below, so
 *   `'/apps/*'` and `'/apps'` are one zone written two ways.
 *
 * THE PATTERN GRAMMAR, STATED TOTALLY
 *   A `design.zones[]` entry is a `(pattern, zone)` pair. `pattern` is a
 *   root-relative path, or the literal phrase `everything else` (the CATCH-ALL);
 *   `DesignZoneSchema` constrains it to a non-empty string and no further, so
 *   anything else — `'docs'` — is REFUSED by the caller rather than coerced.
 *   A pattern matches a route when its segments are a SEGMENT-WISE PREFIX of the
 *   route's: a zone owns its own index and everything below it. `*` in a segment
 *   matches exactly one segment; a TRAILING `/*` is therefore redundant and is
 *   stripped.
 *   When several patterns match, the MOST SPECIFIC wins (most literal segments,
 *   then most segments, then longest). Declaration order is irrelevant, so
 *   an app may list its `/*` catch-all first without swallowing `/docs/*`.
 *
 * WHY THE LANGUAGE PREFIX IS STRIPPED
 *   A zone map addresses RENDERED URLs. A
 *   route declaration may be literally lang-prefixed (`/en/docs/:slug`); the
 *   engine prefixes the others. Comparing raw declarations against a map written
 *   in rendered-URL terms would flag every unprefixed route as uncovered. So a
 *   leading `/{code}` (a declared language) or the literal `/{lang}` is stripped
 *   from BOTH sides before matching.
 */

/** The literal placeholders an author may write instead of a language code. */
export const LANG_PLACEHOLDERS: ReadonlySet<string> = new Set(['{lang}', ':lang'])

/**
 * The catch-all pattern phrase, matched case-insensitively.
 *
 * A REGEX rather than a literal comparison because `DesignZoneSchema` types
 * `pattern` as a free string: the phrase arrives as the author typed it, casing
 * and surrounding whitespace included, and must be recognised as the catch-all
 * either way.
 */
export const CATCH_ALL_PHRASE = /^everything\s+else$/i

/**
 * One zone entry, reduced to the pattern model the matcher works in.
 *
 * SHARED ON PURPOSE, AND NOT MERGED INTO THE CHECK'S OWN ENTRY TYPE. The
 * matcher, the ranker and `governingEntry` are the pattern semantics and know
 * nothing about accent budgets; `check-brand-zone-drift.ts` extends this with
 * the RESOLVED budget its lock needs. Folding the two together would put the
 * budget vocabulary into the module that decides what a path means.
 */
export interface ZoneEntry {
  /** The entry as written, for the report. */
  readonly raw: string
  readonly catchAll: boolean
  /** Normalized pattern (`undefined` for the catch-all). */
  readonly pattern?: string
  /** Pattern segments after lang-prefix and trailing-`*` normalization. */
  readonly segments: readonly string[]
  readonly zone: string
}

/**
 * One `design.zones[]` entry, read from the config exactly as authored.
 *
 * `accentBudget` is not a key of the schema (ADR-045), and `sovrium validate`
 * refuses it, so no check here judges it.
 */
export interface TypedZone {
  readonly pattern: string
  readonly zone: string
}

/**
 * Tri-state `design.zones[]` extraction.
 *
 * TRI-STATE FOR THE SAME REASON `RouteExtraction` IS. `absent` is a VERIFIED
 * "this app declares no zone map" — `DesignZonesSchema` is `Schema.optional`, so
 * absence is legal and must stay distinguishable from a shape this reader could
 * not make sense of. `malformed` is an UNKNOWN: the key is there but is not an
 * array of `{pattern, zone}` objects, which is never "no zones" and always a
 * finding.
 */
export type TypedZoneExtraction =
  | { readonly kind: 'declared'; readonly zones: readonly TypedZone[] }
  | { readonly kind: 'absent' }
  | { readonly kind: 'malformed'; readonly reason: string }

/**
 * Read `design.zones[]` off a resolved config. Tri-state — see
 * {@link TypedZoneExtraction}. Pure.
 *
 * Deliberately STRUCTURAL rather than decoded through `DesignZonesSchema`: this
 * check must be able to report a config whose zone map is the wrong shape, and a
 * decoder would have thrown before this function ever saw it. `absent` is
 * claimed only for a key that is genuinely not there — every other unexpected
 * shape, `zones: {}` and `zones: [null]` included, is `malformed`.
 */
export const readTypedZones = (config: Record<string, unknown>): TypedZoneExtraction => {
  const { design } = config
  if (design === undefined || design === null) return { kind: 'absent' }
  if (typeof design !== 'object' || Array.isArray(design)) {
    return { kind: 'malformed', reason: '`design` is present but is not an object.' }
  }

  const { zones } = design as Record<string, unknown>
  if (zones === undefined) return { kind: 'absent' }
  if (!Array.isArray(zones)) {
    return { kind: 'malformed', reason: '`design.zones` is present but is not an array.' }
  }

  const out: TypedZone[] = []
  for (const [index, raw] of zones.entries()) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return { kind: 'malformed', reason: `\`design.zones[${index}]\` is not an object.` }
    }
    const { pattern, zone } = raw as Record<string, unknown>
    if (typeof pattern !== 'string' || typeof zone !== 'string') {
      return {
        kind: 'malformed',
        reason: `\`design.zones[${index}]\` is missing a string \`pattern\` and/or \`zone\`.`,
      }
    }
    out.push({ pattern, zone })
  }
  return { kind: 'declared', zones: out }
}

/** Split a path into non-empty segments. Pure. */
export const pathSegments = (path: string): readonly string[] =>
  path.split('/').filter((s) => s !== '')

/**
 * Drop a leading language segment. Accepts a declared code (`/en/docs`) or the
 * literal placeholder an author may write (`/{lang}/docs`). Pure.
 */
export const stripLangPrefix = (path: string, codes: readonly string[]): string => {
  const segments = pathSegments(path)
  const first = segments[0]
  if (first === undefined) return '/'
  if (!codes.includes(first) && !LANG_PLACEHOLDERS.has(first)) return path
  const rest = segments.slice(1)
  return rest.length === 0 ? '/' : `/${rest.join('/')}`
}

/**
 * Normalize a route pattern: strip the lang prefix, then strip a trailing `*`
 * segment. The trailing wildcard is redundant with the segment-wise prefix rule
 * (see the grammar in the header) — `/apps/*` and `/apps` name the same zone.
 * Pure.
 */
export const normalizePattern = (
  pattern: string,
  codes: readonly string[]
): { readonly pattern: string; readonly segments: readonly string[] } => {
  const all = pathSegments(stripLangPrefix(pattern, codes))
  let end = all.length
  while (end > 0 && all[end - 1] === '*') end -= 1
  const segments = all.slice(0, end)
  return { pattern: segments.length === 0 ? '/' : `/${segments.join('/')}`, segments }
}

/**
 * Does a pattern govern a path? Segment-wise PREFIX, so a zone owns its own
 * index and everything below it. `*` matches exactly one segment; `{lang}`
 * matches any declared code. Pure.
 */
export const matchesPattern = (
  entry: ZoneEntry,
  segments: readonly string[],
  codes: readonly string[]
): boolean => {
  if (entry.catchAll) return true
  if (entry.segments.length > segments.length) return false
  for (const [index, patternSegment] of entry.segments.entries()) {
    const pathSegment = segments[index] ?? ''
    if (patternSegment === '*') continue
    if (LANG_PLACEHOLDERS.has(patternSegment)) {
      if (!codes.includes(pathSegment)) return false
      continue
    }
    if (patternSegment !== pathSegment) return false
  }
  return true
}

/**
 * Rank of an entry when several match. Most literal segments wins, then most
 * segments, then longest text. The catch-all sits below everything, so an
 * explicit `/` beats `everything else`. Pure.
 */
const rank = (entry: ZoneEntry): readonly [number, number, number] => {
  if (entry.catchAll) return [-1, -1, 0]
  const literals = entry.segments.filter((s) => s !== '*' && !LANG_PLACEHOLDERS.has(s)).length
  return [literals, entry.segments.length, (entry.pattern ?? '').length]
}

/**
 * The entry that GOVERNS a path — the most specific match, or `undefined` when
 * nothing matches. Ties break on the pattern text so the verdict is stable
 * regardless of declaration order. Pure.
 *
 * Generic in the entry type so the typed evaluator gets its OWN entry back —
 * `design.zones[]` carries a resolved accent budget this module knows nothing
 * about, and a `ZoneEntry`-typed return would force a cast to read it.
 */
export const governingEntry = <E extends ZoneEntry>(
  map: { readonly entries: readonly E[] },
  segments: readonly string[],
  codes: readonly string[]
): E | undefined => {
  const matching = map.entries.filter((e) => matchesPattern(e, segments, codes))
  if (matching.length === 0) return undefined
  return matching.reduce((best, candidate) => {
    const [bl, bs, bp] = rank(best)
    const [cl, cs, cp] = rank(candidate)
    if (cl !== bl) return cl > bl ? candidate : best
    if (cs !== bs) return cs > bs ? candidate : best
    if (cp !== bp) return cp > bp ? candidate : best
    return (candidate.pattern ?? candidate.raw) < (best.pattern ?? best.raw) ? candidate : best
  })
}
