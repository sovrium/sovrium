#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Doc Annotation Census — does every option AppSchema accepts say what it is for?
 *
 * [ADR-035](../../docs/architecture/decisions/035-documentation-co-located-with-code.md)
 * puts the narrowest tier of the manual ON THE SCHEMA NODE: a paragraph true of
 * exactly one option is a `description` annotation, so that deleting the node
 * deletes its documentation. That guarantee is the whole reason the tier exists,
 * and it is worth nothing while a node can be added with no prose at all —
 * nothing else in the repository asks. `tsc` sees a schema, ESLint sees a
 * schema, and `Schema Drift` byte-compares a document in which an undescribed
 * option is simply a smaller object.
 *
 * This is that question, asked once per run.
 *
 * ## ENFORCING — and what is REPORT-ONLY beside it
 *
 * {@link ENFORCING} is `true`. **An undescribed option fails the build, with no
 * exemption list and no baseline**. A NEW option therefore carries its sentence
 * in the commit that introduces it, or that commit is red.
 *
 * There is deliberately no ignore list, and adding one would be the wrong
 * repair. An option nobody can explain is an option nobody should ship; the fix
 * is a `description` on the node, or the node not existing.
 *
 * **Three finding classes stay REPORT-ONLY**, each for a reason stated where it
 * is computed, and none of them gates anything:
 *
 *   - {@link AnnotationCensus.describedViaCheck} — prose found on a node's
 *     `check` rather than on the node. Described by ADR-035, and the one shape
 *     where the AST and the published `app.json` can still disagree.
 *   - {@link EMITTER_DROPPING_TAGS} — a description the AST keeps and the JSON
 *     Schema emitter drops. The prose reaches `sovrium docs` and not an editor.
 *   - {@link KeyReachability} — `defaultNote` / `howTo` written in the schema
 *     source and reachable on no AST node. A placement bug in a named file
 *     rather than a corpus property, so it is printed and never floored.
 *
 * Enforcing is not the only thing keeping it honest. Three floors throw, all
 * three anti-vacuity canaries throw, and every one of them runs on every
 * invocation — so a walk that stopped walking fails the build on its own,
 * rather than reporting a beautifully documented schema it never read.
 *
 * ## It walks the AST, and the AST is the source of truth
 *
 * There are two places a description can be read from and they DISAGREE, so the
 * choice has to be made explicitly rather than by whichever was easier to walk.
 *
 *   - **The Effect AST** — what `sovrium docs` will read, what the design-system
 *     console's Configuration tables already read, and where `defaultNote` and
 *     `howTo` live at all.
 *   - **`schemas/app.json`** (served as `sovrium.com/schema/app.json`) — what a config author's editor
 *     reads, and a lossy projection of the first.
 *
 * This gate walks the AST, because that is the corpus ADR-035's manual is built
 * from. What the emitter drops is not thereby ignored: the divergence is a
 * REPORT-ONLY finding class of its own, see {@link EMITTER_DROPPING_TAGS}.
 *
 * ## An annotation "after the checks"
 *
 * How Effect places it:
 *
 * ```
 * String.pipe(annotate({description}), check(makeFilter(…)))   ast.annotations.description = "BEFORE"
 * String.pipe(check(makeFilter(…)), annotate({description}))   ast.annotations.description = undefined
 *                                                              ast.checks[0].annotations.description = "…"
 * Finite.pipe(annotate({description}))                         ast.annotations = null
 *                                                              ast.checks[0].annotations.description = "…"
 * ```
 *
 * The third line settles it. `Schema.Finite`, `Schema.Int` and every other
 * refinement ARE checks on a base node, so an `annotate` written after one —
 * the spelling an author reaches for without thinking — is on the check rather
 * than on the node BY CONSTRUCTION, not by mistake.
 *
 * This census therefore reads a node's own `checks` after the node itself
 * ({@link proseAnnotationOf}), and ADR-035 states the rule it implements: **a
 * description carried by a node's own checks IS the node's description**. It is
 * safe for the reason the whole annotation tier is safe — a check cannot outlive
 * its node, so deleting the node deletes the prose with it. Un-sugaring every
 * `Finite`/`Int` site into `Number.pipe(annotate, check(isFinite))` would churn
 * the byte-gated `app.json` and buy a reader nothing.
 *
 * **What the rule does NOT make go away**, and why {@link AnnotationCensus.describedViaCheck}
 * is printed on every run: the two readers still disagree. `sovrium docs` walks the AST and
 * sees check-carried prose; a config author's editor reads `app.json`, where a `makeFilter`
 * emits no node for a description to land on and a structural check merges it into the
 * emitted node itself. So the advice for NEW prose is `description` BEFORE the checks,
 * `identifier` after them, and the census keeps the class visible rather than declaring it
 * closed.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-doc-annotation-census.ts` (standalone)
 *   - `bun run quality` → `check-drift.ts` (skip with `--skip-doc-annotation-census`)
 *
 * Exit codes: 0 when every option carries prose; 1 on any gap, and on any floor
 * or canary that says the instrument itself is broken.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import {
  astOf,
  proseAnnotationOf,
  unwrapOptional,
  type SchemaNode,
} from '@/domain/models/app/design/type-introspection'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { walkSchema } from '../lib/drift/app-schema-walk'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

/**
 * Whether a finding fails the build. The header names the three classes that
 * stay report-only.
 *
 * Do not turn this back off to unblock a commit. A gap is one sentence on one
 * node; switching the gate off is how every option after it loses its own.
 */
export const ENFORCING = true

/** The annotation keys ADR-035 puts on an option node. */
export const DOC_ANNOTATION_KEYS = ['description', 'defaultNote', 'howTo'] as const

/**
 * Property names that carry a CLOSED set and therefore document themselves.
 *
 * `type: 'table'` is the discriminant of a tagged union: its whole content is
 * the branch it selects, and the prose a reader needs is on the branch. Asking
 * for a sentence here produces 292 copies of "the component type", which is
 * noise that makes the real gaps harder to find.
 *
 * The exemption is NOT the name alone — see {@link isDiscriminant}. A `type`
 * that accepts a free-form string is an ordinary option and a real gap.
 */
const DISCRIMINANT_NAMES: ReadonlySet<string> = new Set(['type', 'kind'])

/**
 * AST tags whose annotations the JSON Schema emitter DISCARDS.
 *
 * Measured on `effect@4.0.0-rc.108` and re-measured unchanged on `4.0.0`, and
 * narrower than the note it came from:
 *
 * ```
 * Unknown.pipe(annotate({description}))  ->  {}                                     DROPPED
 * Never.pipe(annotate({description}))    ->  {"not":{},"description":"…"}           kept
 * Any.pipe(annotate({description}))      ->  {"description":"…"}                    kept
 * ```
 *
 * `Never` is in the note as behaving like `Unknown` and does not, at least in
 * this position, so it is deliberately absent from this list. Re-probe rather
 * than extending the list from prose.
 *
 * A property whose node is one of these and which DOES carry a description is
 * not a gap — the AST has the prose, which is what `sovrium docs` reads — but it
 * is a divergence worth printing, because a config author's editor reads the
 * emitted document and will see nothing. `ActionTemplate.action` is the worked
 * case: a required codec whose encoded side is `Schema.Unknown`.
 */
const EMITTER_DROPPING_TAGS: ReadonlySet<string> = new Set(['Unknown'])

/** How a property is classified. Exactly one applies. */
export type PropertyVerdict = 'described' | 'undescribed' | 'exempt-discriminant' | 'exempt-const'

/** One property, reduced to what the census counts. */
export interface PropertyRecord {
  /** Dotted path from the schema root, for a reader who has to go and fix it. */
  readonly path: string
  readonly verdict: PropertyVerdict
  /** Set only where the AST keeps a description the emitter will drop. */
  readonly emitterDrops?: boolean
  /**
   * Set where the description was found on a `check` rather than on the node.
   *
   * Described, by the rule in the header — and still the one shape where the
   * AST and the published `app.json` can disagree, so it is counted.
   */
  readonly describedViaCheck?: boolean
}

/** What one run measured. */
export interface AnnotationCensus {
  readonly nodes: number
  readonly properties: number
  readonly described: number
  readonly undescribed: number
  readonly exemptDiscriminant: number
  readonly exemptConst: number
  readonly emitterDropped: number
  readonly defaultNote: number
  readonly howTo: number
  /** The undescribed properties, by path, sorted. */
  readonly gaps: readonly string[]
  /** Described in the AST, absent from the emitted document. Report-only. */
  readonly astOnly: readonly string[]
  /**
   * Properties described by one of their node's `checks` rather than by the
   * node. Report-only, and deliberately so — see the header.
   */
  readonly describedViaCheck: number
}

/**
 * One annotation of a node, when it is a non-empty string — the node's own
 * first, then its `checks` in order.
 *
 * The fallback is the whole subject of the "after the checks" section in the
 * header. It lives in the domain module rather than here so the census and the
 * walker `sovrium docs` reads cannot drift apart on what counts as described.
 */
const annotationOf = (node: SchemaNode | undefined, key: string): string | undefined =>
  proseAnnotationOf(node, key)

/** The node's OWN annotation, ignoring its checks — for the divergence census. */
const ownAnnotationOf = (node: SchemaNode | undefined, key: string): string | undefined => {
  const value = node?.annotations?.[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * Whether a literal-bearing node enumerates a closed set.
 *
 * A `Literal`, or a union whose every non-`Undefined` member is a literal. This
 * is the same shape `enumValuesOf` reads in `schema-option-tree.ts`, asked for a
 * different purpose, and it is what keeps the discriminant exemption honest.
 */
const isClosedLiteralSet = (node: SchemaNode): boolean => {
  if (node._tag === 'Literal') return true
  if (node._tag !== 'Union' || node.types === undefined) return false
  const members = node.types.filter((member) => member._tag !== 'Undefined')
  return members.length > 0 && members.every((member) => member._tag === 'Literal')
}

/**
 * A DISCRIMINANT is a closed set under a discriminating name — never the name
 * alone.
 *
 * Exempting every property called `type` would exempt a real gap the moment one
 * accepts a free-form string, and that is precisely the option a reader most
 * needs a sentence about.
 */
export const isDiscriminant = (name: string, inner: SchemaNode): boolean =>
  DISCRIMINANT_NAMES.has(name) && isClosedLiteralSet(inner)

/**
 * The verdict for ONE property. PURE — this is what the canaries drive.
 *
 * `wrapper` is the property's own node and `inner` its `unwrapOptional`. Both
 * are read for a description, inner first, because every optional field in this
 * schema is a `Union` with `Undefined` and the wrapper describes nothing — the
 * same ordering `describedBy` uses in `schema-option-tree.ts`.
 */
export const classifyProperty = (name: string, wrapper: SchemaNode): PropertyRecord => {
  const inner = unwrapOptional(wrapper)
  const described = annotationOf(inner, 'description') ?? annotationOf(wrapper, 'description')
  const verdict: PropertyVerdict = isDiscriminant(name, inner)
    ? 'exempt-discriminant'
    : inner._tag === 'Literal'
      ? 'exempt-const'
      : described === undefined
        ? 'undescribed'
        : 'described'
  const drops = verdict === 'described' && EMITTER_DROPPING_TAGS.has(inner._tag ?? '')
  const viaCheck =
    verdict === 'described' &&
    ownAnnotationOf(inner, 'description') === undefined &&
    ownAnnotationOf(wrapper, 'description') === undefined
  return {
    path: name,
    verdict,
    ...(drops ? { emitterDrops: true } : {}),
    ...(viaCheck ? { describedViaCheck: true } : {}),
  }
}

/**
 * Walk one schema root and count everything the census reports.
 *
 * The walk itself is `scripts/lib/drift/app-schema-walk.ts`, shared with
 * `Infrastructure Key Census` and `Dead Option Census`. It visits by IDENTITY,
 * not by path: a schema object reused at forty paths is ONE definition and
 * needs ONE sentence, and the path-keyed alternative was measured on this
 * schema before it was rejected (1,654 paths at depth 4, 9,301 at depth 8, no
 * return in ten minutes at depth 10). So this census counts DEFINITIONS, its
 * total is smaller than a path-keyed count of the same schema, and the two must
 * not be compared. The census line says which one it is.
 */
export const takeCensus = (root: SchemaNode | undefined): AnnotationCensus => {
  // Accumulators local to one call: nothing outside it can observe them.
  const tally = { defaultNote: 0, howTo: 0, records: [] as PropertyRecord[] }
  const { nodes } = walkSchema(root, {
    onNode: (node) => {
      if (annotationOf(node, 'defaultNote') !== undefined) tally.defaultNote += 1
      if (annotationOf(node, 'howTo') !== undefined) tally.howTo += 1
    },
    onProperty: ({ name, path, type }) => {
      tally.records.push({ ...classifyProperty(name, type), path })
    },
  })
  const by = (verdict: PropertyVerdict): readonly PropertyRecord[] =>
    tally.records.filter((record) => record.verdict === verdict)
  const astOnly = tally.records.filter((record) => record.emitterDrops === true)
  return {
    nodes,
    properties: tally.records.length,
    described: by('described').length,
    undescribed: by('undescribed').length,
    exemptDiscriminant: by('exempt-discriminant').length,
    exemptConst: by('exempt-const').length,
    emitterDropped: astOnly.length,
    defaultNote: tally.defaultNote,
    howTo: tally.howTo,
    gaps: [...by('undescribed')].map((record) => record.path).sort(),
    astOnly: astOnly.map((record) => record.path).sort(),
    describedViaCheck: tally.records.filter((record) => record.describedViaCheck === true).length,
  }
}

// =============================================================================
// Written-but-unreachable — the same trap, one key over
// =============================================================================

/**
 * The schema tree whose SOURCE is scanned for annotation keys.
 *
 * Only this tree: `defaultNote` and `howTo` exist for `AppSchema`'s options and
 * nowhere else, so widening the scan would count a mention in a doc comment
 * somewhere as a lost annotation.
 */
const SCHEMA_SOURCE_ROOT = 'src/domain/models/app'

/**
 * The two keys whose SOURCE occurrences can be counted honestly.
 *
 * `description:` is deliberately absent. It is an ordinary English word and an
 * ordinary object key — it appears in `AppSchema`'s own `description` PROPERTY,
 * in JSDoc, and in unrelated record shapes — so a source count of it would be
 * noise. `defaultNote` and `howTo` are coined for this purpose and appear
 * nowhere else, which is what makes the comparison below mean something.
 */
const COUNTABLE_KEYS: readonly string[] = ['defaultNote', 'howTo']

/**
 * Annotations WRITTEN in the schema source and reachable on no AST node.
 *
 * ## What this looks for
 *
 * `Schema.annotate({…})` piped AFTER a `Schema.check(…)` does not land on the
 * node — proved in the header for `description`. The rule generalises to every
 * key:
 *
 * ```ts
 * Schema.String.pipe(
 *   Schema.check(Schema.isMinLength(1)),
 *   Schema.annotate({ howTo: '…', defaultNote: 'UTC' })   // on NO node
 * )
 * ```
 *
 * — and the prose reads perfectly in the file. Nothing else in the repository
 * asks: these keys never reach `app.json` (by design), so `Schema Drift`
 * cannot see them either. Without this line the prose is absent from the
 * manual it was written for, and the file still looks right.
 *
 * REPORT-ONLY and never floored: the healthy value is zero, and a difference is
 * a placement bug in a specific file rather than a corpus property.
 */
export interface KeyReachability {
  readonly key: string
  readonly inSource: number
  readonly reachable: number
}

/** Count `<key>:` occurrences across the schema source tree. */
export const countKeyInSource = (key: string, files: readonly string[]): number => {
  const pattern = new RegExp(`\\b${key}:`, 'g')
  return files.reduce(
    (total, path) => total + (readFileSync(path, 'utf8').match(pattern)?.length ?? 0),
    0
  )
}

// =============================================================================
// Anti-vacuity — two fixtures, one that MUST flag and one that MUST NOT
// =============================================================================

/**
 * The probe schemas, built with the real `Schema` API and pushed through the
 * real walk.
 *
 * A census over an empty corpus reports a perfectly documented schema, and the
 * floors below catch a walk that read nothing. What a floor CANNOT catch is a
 * classifier that stopped classifying over a corpus it still reads — so these
 * two run on every invocation and throw, in both directions.
 */
const runAntiVacuityProbes = (): void => {
  const flagging = takeCensus(astOf(fixtureWithGap()))
  if (flagging.undescribed !== 1 || flagging.gaps[0] !== 'undocumented') {
    throw new Error(
      'check-doc-annotation-census: the anti-vacuity fixture with ONE undescribed property ' +
        `reported ${flagging.undescribed} gap(s) (${flagging.gaps.join(', ')}). The classifier ` +
        'has stopped classifying; every real gap in AppSchema is being reported as documented.'
    )
  }
  const clean = takeCensus(astOf(fixtureFullyDescribed()))
  if (clean.undescribed !== 0) {
    throw new Error(
      'check-doc-annotation-census: the fully-described fixture reported ' +
        `${clean.undescribed} gap(s) (${clean.gaps.join(', ')}). The classifier flags a node ` +
        'that carries prose, so the census number is noise rather than a backlog.'
    )
  }
  const viaCheck = takeCensus(astOf(fixtureDescribedViaCheck()))
  if (viaCheck.undescribed !== 0 || viaCheck.describedViaCheck !== 1) {
    throw new Error(
      'check-doc-annotation-census: the check-carried fixture reported ' +
        `${viaCheck.undescribed} gap(s) and ${viaCheck.describedViaCheck} via-check ` +
        'propert(y/ies), expected 0 and 1. The `checks` fallback has stopped working, which ' +
        'silently re-opens several hundred `Schema.Finite`/`Schema.Int` options as gaps — or ' +
        'the divergence counter has stopped counting, which hides the one class where ' +
        '`sovrium docs` and app.json disagree.'
    )
  }
}

/**
 * The two probe schemas, built with the real `Schema` API so they travel the
 * real classifier rather than a copy of it.
 */
const fixtureWithGap = (): unknown =>
  Schema.Struct({
    documented: Schema.optional(Schema.String.pipe(Schema.annotate({ description: 'has prose' }))),
    undocumented: Schema.optional(Schema.String),
    type: Schema.Literals(['a', 'b']),
  })

const fixtureFullyDescribed = (): unknown =>
  Schema.Struct({
    documented: Schema.optional(Schema.String.pipe(Schema.annotate({ description: 'has prose' }))),
    type: Schema.Literals(['a', 'b']),
    constant: Schema.Literal('fixed'),
  })

/**
 * The check-carried fixture: `Schema.Int` IS a check on a `Number`, so the
 * `annotate` after it lands on `ast.checks[0]` and on no node.
 *
 * Exactly the shape the header's rule admits, written with the real API so it
 * travels the real classifier. It is the canary for BOTH halves at once — the
 * fallback that counts it described, and the counter that keeps it visible.
 */
const fixtureDescribedViaCheck = (): unknown =>
  Schema.Struct({
    viaCheck: Schema.optional(Schema.Int.pipe(Schema.annotate({ description: 'on the check' }))),
    type: Schema.Literals(['a', 'b']),
  })

// =============================================================================
// Floors
// =============================================================================

/**
 * The property floor, set from the measurement with room to grow DOWNWARD only.
 *
 * The floor sits ~20 % below, which is far enough that ordinary schema churn
 * never trips it and close enough that a walk which lost a whole subtree does.
 *
 * This walk counts DEFINITIONS, not PATHS: a floor taken from a path-keyed
 * count of the same schema would throw on every run.
 */
const MIN_PROPERTIES = 3400

/** The node floor — a walk that descends nowhere still reports the root's own fields. */
const MIN_NODES = 4500

/**
 * The source floor for the reachability scan — 700+ files under
 * `src/domain/models/app/` today. A scan that read none would report every
 * written annotation as reachable, which is the reassuring direction.
 */
const MIN_SCHEMA_SOURCES = 500

// =============================================================================
// Report
// =============================================================================

const SAMPLE = 8

export const formatCensusReport = (
  census: AnnotationCensus,
  reachability: readonly KeyReachability[] = []
): string => {
  const distinct = [...new Set(census.gaps)]
  const lines = [
    `Doc Annotation Census — ${census.undescribed} undescribed propert(y/ies) of ` +
      `${census.properties} walked, across ${distinct.length} distinct path spelling(s) ` +
      `(${ENFORCING ? 'ENFORCING' : 'REPORT-ONLY — the flip is owed'}).`,
    '',
    '  An option with no `description` is an option `sovrium docs` can name and cannot explain,',
    '  and ADR-035 puts that sentence ON THE NODE so deleting the node deletes it.',
    '',
    '  The two counts differ because a union branch keeps its own node: eight action schemas each',
    '  declaring `name` are eight sentences to write and one path to read. Fix by PATH.',
    '',
  ]
  for (const gap of distinct.slice(0, SAMPLE)) lines.push(`    ${gap}`)
  if (distinct.length > SAMPLE) lines.push(`    … and ${distinct.length - SAMPLE} more`)
  const lost = reachability.filter((row) => row.inSource > row.reachable)
  if (lost.length > 0) {
    lines.push(
      '',
      '  REPORT-ONLY — annotation(s) WRITTEN in the schema source and on no AST node. The usual',
      '  cause is `Schema.annotate({…})` piped AFTER a `Schema.check(…)`, which lands the object',
      '  on the check rather than the node. The prose reads right in the file and reaches no',
      '  reader at all. Move the annotate BEFORE the checks:'
    )
    for (const row of lost) {
      lines.push(`    ${row.key}: ${row.inSource} in source, ${row.reachable} reachable`)
    }
  }
  if (census.astOnly.length > 0) {
    lines.push(
      '',
      `  REPORT-ONLY — ${census.astOnly.length} description(s) the AST keeps and the JSON Schema`,
      '  emitter drops (a `Schema.Unknown` node emits a bare `{}`). `sovrium docs` reads the AST',
      "  and sees them; a config author's editor reads app.json and does not:"
    )
    for (const path of census.astOnly.slice(0, SAMPLE)) lines.push(`    ${path}`)
  }
  if (census.describedViaCheck > 0) {
    lines.push(
      '',
      `  REPORT-ONLY — ${census.describedViaCheck} propert(y/ies) described by a CHECK rather than`,
      '  by the node. Counted as described (ADR-035: a check cannot outlive its node), because',
      '  `Schema.Finite` and `Schema.Int` ARE checks and an `annotate` after one has nowhere else',
      "  to land. Still the one shape where `sovrium docs` and a config author's editor can",
      '  disagree: a `makeFilter` emits no JSON Schema node, while a structural check merges it',
      '  into the emitted node (Effect 4.0.0). For NEW prose, put `description` before the checks.'
    )
  }
  lines.push(
    '',
    '  Put `description` BEFORE the checks — an annotation piped after one reaches the AST only',
    '  through its check, and reaches the published app.json unreliably or not at all.',
    ENFORCING
      ? '  There is no ignore list and no baseline: write the sentence on the node, or delete the node.'
      : '  Flip ENFORCING in this file once the count is zero, in the change-set that proves it.'
  )
  return lines.join('\n')
}

/**
 * Whether a census PASSES the gate. Pure, and exported for exactly one reason:
 * it is the only place the {@link ENFORCING} decision is made, so a canary can
 * drive it in BOTH directions over a real fixture rather than asserting the
 * flag's value and hoping the flag is still wired to the verdict.
 *
 * That distinction is not academic. A flipped `ENFORCING` that no longer
 * reaches `ok` looks identical, from every test that reads the constant, to a
 * gate that enforces.
 */
export const censusPasses = (census: AnnotationCensus): boolean =>
  !ENFORCING || census.undescribed === 0

// =============================================================================
// Orchestrator entry point
// =============================================================================

export const runDocAnnotationCensus = (): DriftOutcome => {
  runAntiVacuityProbes()

  const census = takeCensus(astOf(AppSchema))
  const sources = walkSync({ root: join(REPO_ROOT, SCHEMA_SOURCE_ROOT), extensions: ['.ts'] })
  const reachability: readonly KeyReachability[] = COUNTABLE_KEYS.map((key) => ({
    key,
    inSource: countKeyInSource(key, sources),
    reachable: key === 'defaultNote' ? census.defaultNote : census.howTo,
  }))

  assertFloor({
    check: 'check-doc-annotation-census',
    name: 'schema source file(s) scanned for annotation keys',
    actual: sources.length,
    min: MIN_SCHEMA_SOURCES,
    why: 'an empty source walk reports every written annotation as reachable.',
  })
  assertFloor({
    check: 'check-doc-annotation-census',
    name: 'property node(s) walked in AppSchema',
    actual: census.properties,
    min: MIN_PROPERTIES,
    why: 'a walk that reads no properties reports a perfectly documented schema.',
  })
  assertFloor({
    check: 'check-doc-annotation-census',
    name: 'AST node(s) walked in AppSchema',
    actual: census.nodes,
    min: MIN_NODES,
    why: 'a walk that stopped descending still counts the root fields and reports a small backlog.',
  })

  censusLine('doc-annotations', [
    `walked ${census.nodes} AST node(s) by IDENTITY, not by path — a definition reused at many ` +
      'paths needs ONE sentence and is counted once',
    `${census.properties} propert(y/ies): ${census.described} described, ${census.undescribed} ` +
      `undescribed, ${census.exemptDiscriminant + census.exemptConst} exempt ` +
      `(${census.exemptDiscriminant} closed discriminant, ${census.exemptConst} const literal)`,
    `${new Set(census.gaps).size} distinct gap path spelling(s) — a union branch keeps its own ` +
      'node, so the node count above is the sentences to write and this is the paths to read',
    reachability
      .map((row) => `${row.key}: ${row.inSource} in source, ${row.reachable} reachable on a node`)
      .join('; ') +
      ' — report-only; neither key reaches app.json, and one piped AFTER a check reaches nothing',
    `${census.emitterDropped} description(s) the emitter drops (Schema.Unknown) — report-only`,
    `described-via-check: ${census.describedViaCheck} — prose found on a node's CHECK rather than ` +
      'on the node; described by ADR-035, and the one shape where the AST and app.json diverge',
    ENFORCING
      ? 'ENFORCING — an undescribed option FAILS the build, with no ignore list ' +
        'and no baseline; the three classes printed above stay report-only'
      : 'REPORT-ONLY — findings gate nothing; the ENFORCING flip is owed, see the file header',
    'not covered: whether a description is CORRECT, only that one exists; and `examples`, which ' +
      'ADR-035 names and no gap list yet reads',
  ])

  return {
    ok: censusPasses(census),
    report: formatCensusReport(census, reachability),
  }
}

if (import.meta.main) {
  const outcome = runDocAnnotationCensus()
  printStderr(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
