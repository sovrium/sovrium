#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Boundary Pattern Liveness — does `eslint/boundaries.config.ts` still govern
 * the tree it claims to govern?
 *
 * ## Why a gate rather than a lint rule
 *
 * `eslint-plugin-boundaries` is silent about its own reach, in both directions
 * at once. A file matching NO element type is skipped entirely —
 * `default: 'disallow'` never sees it, so the directory can import anything —
 * and an element type whose pattern matches NO file is a rule naming a set
 * that can never be reached. Neither shows up as a lint finding, because in
 * both cases there is nothing to report. The config stays green while
 * enforcing less than it reads as enforcing.
 *
 * An element type that matches zero files and is written into an allow rule by hand is the
 * expensive shape: the rule reads as a deliberate, narrow permission and permits nothing.
 *
 * ## The seven assertions
 *
 * | # | id | Asks | Enforcing? |
 * |---|---|---|---|
 * | A | `pattern-matches-nothing` | every element pattern matches ≥1 governed file | yes |
 * | B | `rule-names-undeclared-type` | every `from`/`to` type is a declared element | yes |
 * | C | `pinned-path-missing` | every `current` pin in `eslint/layout-policy.ts` exists | yes |
 * | D | `pattern-fully-shadowed` | no pattern is claimed away entirely by an earlier one | yes |
 * | E | `depth2-dir-unclaimed` | every `src/<layer>/<child>/` file is claimed | yes |
 * | F | `descriptor-not-v7-folder` | every element descriptor is a v7 folder (`partialMatch: false`, no `mode`) | yes |
 * | G | `category-in-foreign-element` | a file-category file sits in no element, or in its own host | yes |
 *
 * ## Plugin v7: folder elements and file categories
 *
 * v7 elements are FOLDERS (`partialMatch: false` matches `P/** /*`), so the
 * reader turns each into that glob; single-file types are `boundaries/files`
 * categories, and a host folder carries a catch-all category of its own name.
 * The first-match view is the categories, then the folders minus each host.
 * **F** refuses an element whose reach that reading cannot model (`mode`, or
 * the default suffix match). **G** catches a shape categories make possible: a
 * category file inside a FOREIGN element is that element to every `t()`
 * selector and silently inherits its allowances; only its host may hold it.
 *
 * **B is the one that fails LOUDEST for the smallest cause.** The plugin
 * THROWS on an unknown type rather than skipping it, so a `t('…')` left behind
 * by a deleted element takes the whole lint run down — which is loud, but only
 * once someone runs ESLint over a file the rule applies to. This says it in a
 * gate that runs in under a second.
 *
 * **E** has `boundaries/no-unknown-files` beside it. The two hold one
 * invariant from two directions on purpose: this gate NAMES the directory in
 * under a second, the rule fails per-file on the commit that adds one, and
 * neither has an ignore list. The census prints on every run.
 *
 * ## A directory may resolve to several types
 *
 * E does not assert that every depth-2 directory resolves to exactly one type:
 * some resolve to several BY DESIGN, because first-match ordering is how a
 * specific pattern precedes a catch-all (`src/cli/commands/` is
 * `cli-database`, `cli-database-write` AND `cli`; likewise
 * `infrastructure/layers/`, `application/use-cases/`, `presentation/api/`,
 * `domain/models/`). So the multi-type count is CENSUSED and never flagged;
 * only an UNCLAIMED file is a finding.
 *
 * ## Glob semantics
 *
 * Matching is `Bun.Glob`, not the plugin's micromatch: an approximation that
 * agrees on every construction used (`dir/** /*`, `dir/*.{ts,tsx}`, braces, an
 * exact file), cross-checked by `boundaries/no-unknown-files` on the same
 * config. Re-derive if a pattern ever uses extglob or a negation.
 *
 * Invoked by: `bun run scripts/drift/check-boundary-liveness.ts [--table]`, and
 * `bun run quality` via the Global Drift Check (`--skip-boundary-liveness`).
 *
 * Exit codes: 0 clean, 1 at least one enforcing finding.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'
import { printStderr } from '@/infrastructure/logging/cli-output'
import boundariesConfig from '../../eslint/boundaries.config'
import { PINNED } from '../../eslint/layout-policy'
import { canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import type { Canary } from '../lib/drift/canaries'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-boundary-liveness'
const TAG = 'boundary-liveness'

/** The exact command a human runs to see the whole picture. */
export const FIX_COMMAND = 'bun run scripts/drift/check-boundary-liveness.ts --table'

// =============================================================================
// Floors
// =============================================================================

/**
 * Floors on three populations, and ONE of them shrinks by design — say so.
 *
 * `MIN_ELEMENT_PATTERNS` and `MIN_RULES` guard a config that has stopped being
 * read: an import that resolved to `undefined`, a settings key renamed
 * upstream, a shape change that leaves the arrays empty. Both populations can
 * shrink, so the floors sit well below today's reading.
 *
 * `MIN_DEPTH2_DIRS` has a thin margin, deliberately: a walk that goes blind is
 * the failure this catches, and a floor sitting far below a shrinking
 * population catches nothing. If the tree falls under it, re-derive the floor
 * from the layer manifests in the same change-set.
 *
 * The CORPUS needs no floor of its own: a walk that returns nothing turns every
 * element pattern into an assertion-A finding, which is loud.
 */
const MIN_ELEMENT_PATTERNS = 15
const MIN_RULES = 15
const MIN_DEPTH2_DIRS = 40

// =============================================================================
// Shapes
// =============================================================================

/** One `boundaries/elements` entry, as this check needs to read it. */
export interface ElementDecl {
  readonly type: string
  readonly pattern: string
}

/** One type named by a `boundaries/dependencies` rule, with where it was named. */
export interface TypeReference {
  readonly type: string
  /** `from` or `to`, for the message — the two fail for different reasons. */
  readonly side: 'from' | 'to'
}

/** Everything the pure detector needs. No I/O below this line. */
export interface LivenessInput {
  readonly elements: readonly ElementDecl[]
  readonly references: readonly TypeReference[]
  /** Repo-relative paths of every file the plugin would consider. */
  readonly governed: readonly string[]
  /** Repo-relative paths that exist on disk, for the pin assertion. */
  readonly existingPaths: ReadonlySet<string>
  /** `current` pins only; `target` rows are `eslint/layout.test.ts`'s ratchet. */
  readonly pins: readonly { readonly path: string; readonly reason: string }[]
  /** The two plugin layers, unmerged, for G (folders as `P/** /*` globs). */
  readonly layers?: {
    readonly files: readonly ElementDecl[]
    readonly folders: readonly ElementDecl[]
  }
  /** Element descriptors that are not v7 folders (F), with why. */
  readonly legacyDescriptors?: readonly { readonly type: string; readonly why: string }[]
}

export type LivenessRule =
  | 'pattern-matches-nothing'
  | 'rule-names-undeclared-type'
  | 'pinned-path-missing'
  | 'pattern-fully-shadowed'
  | 'depth2-dir-unclaimed'
  | 'descriptor-not-v7-folder'
  | 'category-in-foreign-element'

/**
 * Rules that FAIL the gate — all five.
 *
 * The `depth2-dir-unclaimed` census line prints on the green path too.
 */
export const ENFORCING_RULES: ReadonlySet<LivenessRule> = new Set<LivenessRule>([
  'pattern-matches-nothing',
  'rule-names-undeclared-type',
  'pinned-path-missing',
  'pattern-fully-shadowed',
  'depth2-dir-unclaimed',
  'descriptor-not-v7-folder',
  'category-in-foreign-element',
])

export interface LivenessFinding {
  readonly rule: LivenessRule
  readonly subject: string
  readonly detail: string
}

/** How the corpus divides, for the census and the `--table` output. */
export interface Claims {
  /** Per element index: how many governed files it CLAIMS (first match wins). */
  readonly claimed: readonly number[]
  /** Per element index: how many governed files it MATCHES, shadowing ignored. */
  readonly matched: readonly number[]
  /** Governed files no pattern matches at all. */
  readonly unclaimed: readonly string[]
  /** `src/<layer>/<child>` -> the element types claiming files inside it. */
  readonly depth2: ReadonlyMap<string, readonly string[]>
  /**
   * Per element index: the EARLIER type that claims every file this one
   * matches, when there is one. Names the element to move it above, which is
   * the actionable half of a shadowing report — "this claims nothing" on its
   * own leaves the reader to re-derive the ordering by hand.
   */
  readonly shadowedBy: readonly (string | undefined)[]
}

// =============================================================================
// Pure core
// =============================================================================

/**
 * Which element claims each governed file, under FIRST-MATCH-WINS.
 *
 * That ordering is the plugin's, and it is load-bearing in this config: the
 * specific-before-catch-all pairs (`infrastructure-app-layer` before
 * `infrastructure-layer`, the five `presentation-api-*` tiers before the
 * captured `presentation-api`, the two `cli-database*` types before `cli`) all
 * depend on it, and swapping any pair silently retires the narrower rule.
 *
 * An edge whose reaching files can be enumerated is a path pin instead
 * (`RENDER_TO_ISLAND_DRAIN` in the boundaries config), and a pin needs no
 * ordering to stay narrow.
 */
export const computeClaims = (input: LivenessInput): Claims => {
  const globs = input.elements.map((element) => new Glob(element.pattern))
  const claimed = input.elements.map(() => 0)
  const matched = input.elements.map(() => 0)
  const shadowedBy: (string | undefined)[] = input.elements.map(() => undefined)
  const unclaimed: string[] = []
  const depth2 = new Map<string, Set<string>>()

  for (const path of input.governed) {
    let winner = -1
    for (const [index, glob] of globs.entries()) {
      if (!glob.match(path)) continue
      matched[index] = (matched[index] ?? 0) + 1
      if (winner === -1) winner = index
      else shadowedBy[index] ??= input.elements[winner]?.type
    }
    if (winner === -1) unclaimed.push(path)
    else claimed[winner] = (claimed[winner] ?? 0) + 1

    // The census counts CLAIMS, so an unclaimed file contributes to
    // `unclaimed` and to nothing else. Folding a `(unclaimed)` pseudo-type in
    // here would inflate the multi-type count — the one figure this gate
    // publishes as "by design" — with the very files it reports as a problem.
    if (winner === -1) continue
    const segments = path.split('/')
    if (segments.length < 4) continue
    const dir = segments.slice(0, 3).join('/')
    const set = depth2.get(dir) ?? new Set<string>()
    set.add(input.elements[winner]?.type ?? '?')
    depth2.set(dir, set)
  }

  return {
    claimed,
    matched,
    shadowedBy,
    unclaimed,
    depth2: new Map([...depth2].map(([dir, types]) => [dir, [...types].sort()])),
  }
}

/** Every finding, enforcing and report-only alike, in rule order. */
export const detectLiveness = (input: LivenessInput): readonly LivenessFinding[] => {
  const claims = computeClaims(input)
  const findings: LivenessFinding[] = []

  // A — a pattern that matches nothing governs nothing.
  input.elements.forEach((element, index) => {
    if ((claims.matched[index] ?? 0) > 0) return
    findings.push({
      rule: 'pattern-matches-nothing',
      subject: element.type,
      detail:
        `\`${element.pattern}\` matches no governed file. The type is declared, every ` +
        'allow rule naming it permits an empty set, and nothing reports that — delete the ' +
        'element together with every `t()` reference to it, or fix the pattern.',
    })
  })

  // B — the plugin THROWS on an unknown type, so this is a lint outage in waiting.
  const declared = new Set(input.elements.map((element) => element.type))
  const seen = new Set<string>()
  for (const reference of input.references) {
    if (declared.has(reference.type)) continue
    const key = `${reference.side}:${reference.type}`
    if (seen.has(key)) continue
    seen.add(key)
    findings.push({
      rule: 'rule-names-undeclared-type',
      subject: reference.type,
      detail:
        `named on the \`${reference.side}\` side of a \`boundaries/dependencies\` rule, but no ` +
        'element declares it. The plugin throws on an unknown type rather than ignoring it, so ' +
        'this takes the whole lint run down the moment a matching file is linted.',
    })
  }

  // C — a pin naming a path that is gone is a licence nobody is using.
  for (const pin of input.pins) {
    if (input.existingPaths.has(pin.path)) continue
    findings.push({
      rule: 'pinned-path-missing',
      subject: pin.path,
      detail:
        `pinned as "${pin.reason}" but absent from the tree. A pin is a sanctioned EXCEPTION; ` +
        'one that names nothing exempts nothing and reads as a rule that has been thought ' +
        "about. Delete the row, or flip it to `status: 'target'` if the change that creates it " +
        'has not landed.',
    })
  }

  // D — matched but never claimed: an earlier pattern takes every one of its files.
  input.elements.forEach((element, index) => {
    if ((claims.matched[index] ?? 0) === 0) return
    if ((claims.claimed[index] ?? 0) > 0) return
    findings.push({
      rule: 'pattern-fully-shadowed',
      subject: element.type,
      detail:
        `\`${element.pattern}\` matches ${claims.matched[index]} file(s) and claims NONE: an ` +
        'earlier element takes all of them, and boundaries stops at the first match. Move this ' +
        `declaration ABOVE the one shadowing it${
          claims.shadowedBy[index] === undefined ? '' : ` (${claims.shadowedBy[index]})`
        }, or delete it.`,
    })
  })

  // E — ENFORCING, beside `boundaries/no-unknown-files`.
  const unclaimedByDir = new Map<string, string[]>()
  for (const path of claims.unclaimed) {
    const segments = path.split('/')
    // A file sitting directly under a layer (`src/<layer>/<file>.ts`, three
    // segments) has no depth-2 directory of its own; report it under the layer
    // rather than under a "directory" that is really the file.
    const dir = segments.slice(0, segments.length >= 4 ? 3 : -1).join('/')
    unclaimedByDir.set(dir, [...(unclaimedByDir.get(dir) ?? []), path])
  }
  for (const [dir, paths] of [...unclaimedByDir].sort()) {
    findings.push({
      rule: 'depth2-dir-unclaimed',
      subject: dir,
      detail:
        `${paths.length} file(s) match no element, so boundaries skips them in BOTH directions ` +
        `— they may import anything and nothing may be said about importing them (${paths
          .slice(0, 3)
          .join(', ')}${paths.length > 3 ? ', …' : ''}).`,
    })
  }

  // F — a descriptor this reader cannot model is refused, not guessed.
  for (const legacy of input.legacyDescriptors ?? []) {
    findings.push({
      rule: 'descriptor-not-v7-folder',
      subject: legacy.type,
      detail:
        `${legacy.why}. Plugin v7 elements are folders: write \`pattern: '<dir>', partialMatch: ` +
        'false` and move a single-file type to `boundaries/files` (`fileType()`).',
    })
  }

  // G — a category file inside an element that is neither absent nor its host.
  if (input.layers !== undefined) {
    const { files, folders } = input.layers
    const categories = new Set(files.map((decl) => decl.type))
    const fileGlobs = files.map((decl) => new Glob(decl.pattern))
    const folderGlobs = folders.map((decl) => new Glob(decl.pattern))
    const reported = new Set<string>()
    for (const path of input.governed) {
      const c = fileGlobs.findIndex((glob) => glob.match(path))
      if (c === -1) continue
      const e = folderGlobs.findIndex((glob) => glob.match(path))
      if (e === -1) continue
      const category = files[c]?.type ?? '?'
      const element = folders[e]?.type ?? '?'
      if (categories.has(element)) continue
      if (reported.has(`${category}|${element}`)) continue
      reported.add(`${category}|${element}`)
      findings.push({
        rule: 'category-in-foreign-element',
        subject: category,
        detail:
          `\`${path}\` is category \`${category}\` inside element \`${element}\`, which has no ` +
          'host category of that name, so its rules govern this file too. Add one after the ' +
          'children and select it with `hostType()`, or move the file.',
      })
    }
  }

  return findings
}

/** The enforcing subset — what decides the exit code. */
export const enforcingFindings = (
  findings: readonly LivenessFinding[]
): readonly LivenessFinding[] => findings.filter((finding) => ENFORCING_RULES.has(finding.rule))

// =============================================================================
// Canaries
// =============================================================================

const livePattern: ElementDecl = { type: 'live', pattern: 'src/live/**/*' }
const liveFile = 'src/live/thing.ts'
const single: ElementDecl = { type: 'single', pattern: liveFile }

const baseline = (overrides: Partial<LivenessInput> = {}): LivenessInput => ({
  elements: [livePattern],
  references: [{ type: 'live', side: 'from' }],
  governed: [liveFile],
  existingPaths: new Set([liveFile]),
  pins: [{ path: liveFile, reason: 'the probe' }],
  ...overrides,
})

/**
 * Six probes, in BOTH directions.
 *
 * The `silent` case is the one that matters most here and is the easiest to
 * omit: a detector that flags everything discriminates exactly as poorly as one
 * that flags nothing, and only a clean input can tell the two apart.
 */
export const CANARIES: readonly Canary<LivenessInput>[] = [
  {
    name: 'a clean config',
    input: baseline(),
    expect: 'silent',
    why: 'the detector flags a correct config, so every reading it produces is noise',
  },
  {
    name: 'a pattern matching nothing',
    input: baseline({ elements: [livePattern, { type: 'dead', pattern: 'src/gone/**/*' }] }),
    expect: 'flag',
    why: 'assertion A no longer sees a dead pattern — the exact eleven this gate was written for',
  },
  {
    name: 'a pattern matching only ignored files',
    input: baseline({
      elements: [livePattern, { type: 'tests-only', pattern: 'src/live/**/*.test.ts' }],
    }),
    expect: 'flag',
    why:
      'a pattern whose only matches are excluded by `boundaries/ignore` governs nothing, and ' +
      'the corpus handed to the detector is already filtered — if this goes silent the filter ' +
      'has stopped being applied',
  },
  {
    name: 'a rule naming a ghost type',
    input: baseline({
      references: [
        { type: 'live', side: 'from' },
        { type: 'ghost', side: 'to' },
      ],
    }),
    expect: 'flag',
    why: 'assertion B no longer sees the reference that makes the plugin throw at lint time',
  },
  {
    name: 'a pattern fully shadowed by an earlier one',
    input: baseline({
      elements: [
        { type: 'catch-all', pattern: 'src/**/*' },
        { type: 'specific', pattern: 'src/live/**/*' },
      ],
      references: [
        { type: 'catch-all', side: 'from' },
        { type: 'specific', side: 'from' },
      ],
    }),
    expect: 'flag',
    why:
      'assertion D no longer sees first-match ordering, so a specific type placed below its ' +
      'catch-all reads as live while claiming nothing',
  },
  {
    name: 'a pin naming a path that is gone',
    input: baseline({ pins: [{ path: 'src/gone.ts', reason: 'the probe' }] }),
    expect: 'flag',
    why: 'assertion C no longer notices a sanctioned exception that exempts nothing',
  },
  {
    name: 'a governed file no element claims',
    input: baseline({ governed: ['src/live/a.ts', 'src/orphan/b.ts'] }),
    expect: 'flag',
    why:
      'assertion E no longer sees an unclaimed file — which boundaries SKIPS in both ' +
      'directions rather than denying, so the file reports green while being unexamined. ' +
      'E enforces from W5a and needed this probe to earn it',
  },
  {
    name: 'an element descriptor still on the v6 `mode` option',
    input: baseline({ legacyDescriptors: [{ type: 'live', why: 'carries `mode`' }] }),
    expect: 'flag',
    why: 'assertion F no longer refuses a descriptor whose reach this reader cannot model',
  },
  {
    name: 'a file category inside a foreign element',
    input: baseline({ layers: { files: [single], folders: [livePattern] } }),
    expect: 'flag',
    why: 'assertion G no longer sees a category file that its folder element also governs',
  },
  {
    name: 'a file category inside its own host',
    input: baseline({ layers: { files: [single, livePattern], folders: [livePattern] } }),
    expect: 'silent',
    why: 'assertion G flags the sanctioned host shape, so the real config could never pass',
  },
]

/** The predicate every canary goes through — the REAL detector, not a copy. */
export const classify = (input: LivenessInput): boolean =>
  enforcingFindings(detectLiveness(input)).length > 0

// =============================================================================
// Report
// =============================================================================

/** The `--table` view: every pattern, then every depth-2 directory. */
export const formatTable = (input: LivenessInput, claims: Claims): string => {
  const lines: string[] = [
    '',
    '  pattern                                            matched  claimed  type',
  ]
  input.elements.forEach((element, index) => {
    lines.push(
      `  ${element.pattern.padEnd(50)} ${String(claims.matched[index] ?? 0).padStart(7)} ` +
        `${String(claims.claimed[index] ?? 0).padStart(8)}  ${element.type}`
    )
  })
  lines.push('', '  depth-2 directory                       claimed by')
  for (const [dir, types] of [...claims.depth2].sort()) {
    lines.push(`  ${dir.padEnd(38)} ${types.join(', ')}`)
  }
  return lines.join('\n')
}

export const formatReport = (
  findings: readonly LivenessFinding[],
  input: LivenessInput,
  claims: Claims,
  table: boolean
): string => {
  const enforcing = enforcingFindings(findings)
  // Kept generic on purpose: all five rules enforce, so this is empty and the
  // block below never renders. It is the seam a NEW report-only rule lands in —
  // deleting it would mean the next one ships with no way to be seen.
  const reportOnly = findings.filter((finding) => !ENFORCING_RULES.has(finding.rule))
  const lines: string[] = []

  if (enforcing.length === 0) {
    lines.push(
      `Every boundary pattern is live: ${input.elements.length} element(s) over ` +
        `${input.governed.length} governed file(s), ${input.references.length} rule type ` +
        `reference(s), ${input.pins.length} pin(s).`
    )
  } else {
    lines.push(`Boundary configuration has ${enforcing.length} dead reference(s).`, '')
    for (const finding of enforcing) {
      lines.push(`  ${finding.rule}  ${finding.subject}`)
      lines.push(`    ${finding.detail}`)
    }
    lines.push('', '  Fix in `eslint/boundaries.config.ts`, then re-run:', `    ${FIX_COMMAND}`)
  }

  if (reportOnly.length > 0) {
    lines.push(
      '',
      `  REPORT-ONLY — ${reportOnly.length} finding(s) not yet enforced; ` +
        `${claims.unclaimed.length} governed file(s) match no element.`
    )
    for (const finding of reportOnly) lines.push(`    ${finding.subject}  ${finding.detail}`)
  }

  if (table) lines.push(formatTable(input, claims))
  return lines.join('\n')
}

// =============================================================================
// I/O shell
// =============================================================================

interface BoundariesSettings {
  readonly 'boundaries/elements'?: readonly {
    readonly type: string
    readonly pattern: string
    readonly partialMatch?: boolean
    readonly mode?: string
  }[]
  readonly 'boundaries/files'?: readonly { readonly category: string; readonly pattern: string }[]
  readonly 'boundaries/ignore'?: readonly string[]
}

interface RuleSelector {
  readonly type?: string
  readonly element?: { readonly type?: string }
  readonly file?: { readonly categories?: string }
}

/**
 * The type a selector names: its file category when it has one (`fileType()`,
 * and `hostType()`, whose category equals its element type), else its element
 * type, else the flat v6 `{ type }`.
 */
const selectorType = (entry: RuleSelector): string | undefined =>
  entry.file?.categories ?? entry.element?.type ?? entry.type

interface DependencyRule {
  readonly from?: readonly RuleSelector[]
  readonly allow?: { readonly to?: readonly RuleSelector[] }
  readonly disallow?: { readonly to?: readonly RuleSelector[] }
}

/**
 * Read the config by IMPORTING it, never by parsing it.
 *
 * The element list is assembled from object literals and the rule tables spread
 * shared arrays (`ALL_DOMAIN`, `ALL_INFRASTRUCTURE`, `CLI_ALLOWLIST`), so the
 * value is AGGREGATED rather than complete in any one literal. A text scan
 * would read `ALL_DOMAIN` as one token and miss the fourteen types it expands
 * to — which is the same rule this repository has paid for twice elsewhere:
 * parse when the literal is COMPLETE, import when it is AGGREGATED.
 */
export const readConfig = (): {
  readonly elements: readonly ElementDecl[]
  readonly references: readonly TypeReference[]
  readonly ignore: readonly string[]
  readonly layers: NonNullable<LivenessInput['layers']>
  readonly legacyDescriptors: NonNullable<LivenessInput['legacyDescriptors']>
} => {
  const block = (boundariesConfig as readonly unknown[])[0] as {
    readonly settings?: BoundariesSettings
    readonly rules?: Record<string, unknown>
  }
  const settings = block.settings ?? {}
  const rawElements = settings['boundaries/elements'] ?? []
  const legacyDescriptors = rawElements.flatMap((element) => {
    if (element.mode !== undefined) return [{ type: element.type, why: `carries \`mode\`` }]
    if (element.partialMatch === false) return []
    return [{ type: element.type, why: 'relies on the default suffix match' }]
  })
  const folders = rawElements.map((element) => ({
    type: element.type,
    pattern: element.partialMatch === false ? `${element.pattern}/**/*` : element.pattern,
  }))
  const files = (settings['boundaries/files'] ?? []).map((file) => ({
    type: file.category,
    pattern: file.pattern,
  }))
  const categories = new Set(files.map((file) => file.type))
  // First-match view: categories, then folders minus each host (header, v7).
  const elements = [...files, ...folders.filter((folder) => !categories.has(folder.type))]

  const dependencies = block.rules?.['boundaries/dependencies']
  const options = Array.isArray(dependencies)
    ? ((dependencies[1] ?? {}) as {
        readonly policies?: readonly DependencyRule[]
        readonly rules?: readonly DependencyRule[]
      })
    : {}
  const references: TypeReference[] = []
  // `policies` is the plugin-v7 name of the v6 `rules` option. Both are read so
  // a config on either spelling is measured; reading only one would compare an
  // EMPTY reference set against the elements, which the floor below catches.
  for (const rule of options.policies ?? options.rules ?? []) {
    // A selector is either the flat v6 shape `{ type }` or a v7 entity
    // selector `{ element: { type }, file: { path } }`; both name a type.
    for (const entry of rule.from ?? []) {
      const type = selectorType(entry)
      if (type !== undefined) references.push({ type, side: 'from' })
    }
    for (const entry of [...(rule.allow?.to ?? []), ...(rule.disallow?.to ?? [])]) {
      const type = selectorType(entry)
      if (type !== undefined) references.push({ type, side: 'to' })
    }
  }

  return {
    elements,
    references,
    ignore: settings['boundaries/ignore'] ?? [],
    layers: { files, folders },
    legacyDescriptors,
  }
}

/**
 * Every file the plugin would consider: `src/**` minus `boundaries/ignore`.
 *
 * The ignore list is the plugin's own (`*.test.ts`, `*.spec.ts` and their
 * `.tsx` siblings), applied here rather than assumed, so a pattern whose only
 * matches are test files is reported by assertion A instead of passing.
 */
export const readGoverned = (ignore: readonly string[]): readonly string[] => {
  const globs = ignore.map((pattern) => new Glob(pattern))
  return walkSync({ root: join(REPO_ROOT, 'src'), extensions: ['.ts', '.tsx'] })
    .map(toRepoRelative)
    .filter((path) => {
      const basename = path.split('/').at(-1) ?? path
      return !globs.some((glob) => glob.match(path) || glob.match(basename))
    })
}

export const runBoundaryLiveness = (options: { readonly table?: boolean } = {}): DriftOutcome => {
  const { elements, references, ignore, layers, legacyDescriptors } = readConfig()
  const governed = readGoverned(ignore)
  const pins = PINNED.filter((pin) => pin.status === 'current').map((pin) => ({
    path: pin.path,
    reason: pin.reason,
  }))

  const input: LivenessInput = {
    elements,
    references,
    governed,
    existingPaths: new Set(
      pins.map((pin) => pin.path).filter((path) => existsSync(join(REPO_ROOT, path)))
    ),
    pins,
    layers,
    legacyDescriptors,
  }

  const claims = computeClaims(input)

  assertFloors([
    {
      check: CHECK,
      name: 'element pattern(s) in eslint/boundaries.config.ts',
      actual: elements.length,
      min: MIN_ELEMENT_PATTERNS,
      why: 'The config was not read: an import resolving to undefined or a renamed settings key reports an empty tree as fully governed.',
    },
    {
      check: CHECK,
      name: 'type reference(s) across the boundaries/dependencies rules',
      actual: references.length,
      min: MIN_RULES,
      why: 'The rule table was not read, so assertion B compares an empty reference set against the elements and can never disagree.',
    },
    {
      check: CHECK,
      name: 'depth-2 director(ies) under src/',
      actual: claims.depth2.size,
      min: MIN_DEPTH2_DIRS,
      why: 'The corpus walk has gone blind, which makes the claim census read as a small tidy tree rather than as a missing one.',
    },
  ])

  runCanaries(CHECK, CANARIES, classify)

  const findings = detectLiveness(input)
  const multi = [...claims.depth2.values()].filter((types) => types.length > 1).length
  censusLine(TAG, [
    `${elements.length} element pattern(s) over ${governed.length} governed file(s) (${layers.files.length} file categor(ies) + ${layers.folders.length} v7 folder element(s))`,
    `${references.length} rule type reference(s), ${pins.length} current pin(s)`,
    `${claims.depth2.size} depth-2 dir(s), ${multi} claimed by several types (by design — first-match ordering)`,
    `${claims.unclaimed.length} governed file(s) claimed by nothing (ENFORCING since W5a, and by \`boundaries/no-unknown-files\` too)`,
    canaryCensus(CANARIES),
    'not covered: whether an ALLOWED edge should exist, and whether Bun.Glob agrees with the plugin on an extglob',
  ])

  const enforcing = enforcingFindings(findings)
  return {
    ok: enforcing.length === 0,
    report: formatReport(findings, input, claims, options.table === true),
  }
}

const main = (argv: readonly string[]): number => {
  const outcome = runBoundaryLiveness({ table: argv.includes('--table') })
  if (outcome.ok) {
    console.log(outcome.report)
    return 0
  }
  printStderr(outcome.report)
  return 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
