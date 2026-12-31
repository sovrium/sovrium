#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Layout Drift — is every file in the one place its kind and its feature put it?
 *
 * ## What this gate is for
 *
 * One criterion: *a contributor must never have to think about where a piece of
 * code goes*. The four-layer skeleton is ESLint-enforced, but a grab-bag
 * directory that accepts any file, a second home for one concern, or a
 * declaration inside an `index.ts` makes placement NON-DETERMINISTIC. None of
 * that is visible to `tsc`, to `boundaries`, or to any lint rule, because none
 * of it is a type error or an illegal import: it is a SHAPE, and shapes need a
 * walk.
 *
 * This is that walk. It reads `eslint/layout.ts` — the same data module the
 * ESLint configs read — so the law has one source and the gate cannot drift
 * away from the linter.
 *
 * ## What fails and what is only printed
 *
 * Every rule below is implemented and every finding is printed, but the verdict
 * is `ok` unless a finding lands on a rule {@link ENFORCED_RULES} holds for its
 * tree. The other ids of {@link ALL_RULES} are report-only, and the census line
 * names how many enforce per tree.
 *
 * Report-only is NOT the same as untested. The floors throw, the canaries
 * throw, and both run on every invocation — so a broken walk or a classifier
 * that stopped classifying fails the build. A report-only check whose
 * instrument can die silently reports a clean tree forever.
 *
 * ## Scope note
 *
 * Depth and singleton findings INSIDE `src/domain/models/app/**` are reported
 * and will never be gated. That subtree's shape is owned by
 * `scripts/progress/check-progress.ts`, which mirrors `AppSchema` by directory name and
 * requires one-file directories this law would otherwise call singletons. Two
 * gates with opposite opinions about one tree is worse than one gate with a
 * stated blind spot.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-layout.ts` (standalone)
 *   - `bun run scripts/drift/check-layout.ts --explain <path>` (the tree, for one path)
 *   - `bun run quality` → `check-drift.ts` (skip with `--skip-layout`)
 *
 * Exit codes: 0, except when the instrument itself is broken.
 */

import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  ALL_RULES,
  API_CROSS_SLUG_EDGES,
  CAPABILITY_HOMES,
  DIRECTORY_POLICY,
  ENFORCED_RULES,
  KERNEL_TOPICS,
  LAYER_CHILDREN,
  MAX_DEPTH,
  MIN_FILES_PER_DIR,
  SCHEMA_ONLY_MIRRORS,
  SCRIPTS_CHILDREN,
  SINGLETON_EXEMPT_PARENTS,
  SLUG_ALIASES,
  ceilingForPath,
  enforcementLabel,
  globToRegExp,
  isBannedDirName,
  isAtHome,
  isBarrelPassThrough,
  isDomainProperty,
  isExternallyNamed,
  isExternallyShapedDir,
  isGeneratedPath,
  isPinnedPath,
  isSlug,
  slugAliasFor,
} from '../../eslint/layout'
import { API_ROOT, readApiSlugImports, type ApiSlugImport } from '../lib/drift/api-slug-imports'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { countCodeLines, countPhysicalLines } from '../lib/drift/code-lines'
import { assertFloor, censusLine } from '../lib/drift/floors'
import * as advisories from '../lib/drift/layout-advisories'
import { SHAPE_OWNED_ELSEWHERE, explainPath, rootOf, segmentsOf } from '../lib/drift/layout-paths'
import { REPO_ROOT, isAuthored, toRepoRelative, walkSync } from '../lib/drift/walk'
import { asEstreeStatement, parseModule, withoutComments } from '../lib/ts-ast-reader'
import type { DirectoryPolicy, LayoutRoot } from '../../eslint/layout'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// The entry — every fact a rule needs, gathered once
// =============================================================================

/** What a file is, for the rules that care about the distinction. */
export type EntryKind = 'source' | 'barrel' | 'test' | 'generated'

/**
 * One file, reduced to the facts the rules read.
 *
 * Deliberately a flat record rather than a handle to the file: the audit is
 * PURE, so the canaries push a synthetic entry through the REAL classifier
 * rather than through a copy of it. A rule that had to re-read the file would
 * be a rule the canaries cannot reach, which is the failure mode
 * `lib/drift/canaries.ts` exists to prevent.
 */
export interface LayoutEntry {
  /** Repo-relative, POSIX separators. */
  readonly path: string
  readonly kind: EntryKind
  /** Code lines, blanks and comments excluded — the basis `max-lines` and the barrel cap use. */
  readonly lines: number
  /** Physical lines (`wc -l`) — the basis of the file-size ceilings (rule 12). */
  readonly physicalLines: number
  readonly isTest: boolean
  readonly isGenerated: boolean
  /** Is this file named by its directory's `index.*`? `check-progress.ts` reads this too. */
  readonly reexportedFromIndex: boolean
  /** Barrels only: does it DECLARE anything, rather than purely re-export? */
  readonly declaresInBarrel: boolean
  /** Barrels only: the basenames this index re-exports. */
  readonly reexports: readonly string[]
  /** `scripts/` only: does the file carry an `import.meta.main` shim? */
  readonly hasImportMetaMain: boolean
  /** Capability markers found by the scan — see {@link CAPABILITY_HOMES}. */
  readonly capabilities: readonly string[]
  /** Use-cases only: imports Effect/a port/infrastructure/a driver? (`lib/drift/layout-advisories.ts`) */
  readonly effectful?: boolean
}

/** One finding. `rule` is an anchor in `.claude/rules/layout.md`. */
export interface LayoutFinding {
  readonly rule: string
  readonly path: string
  readonly detail: string
}

// =============================================================================
// Pure audit
// =============================================================================

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SEGMENT_EXEMPT = /^(?:__fixtures__|__snapshots__)$/

const dirOf = (path: string): string => {
  const at = path.lastIndexOf('/')
  return at === -1 ? '' : path.slice(0, at)
}

const isBarrel = (path: string): boolean => /(?:^|\/)index\.tsx?$/.test(path)

/** Test and spec siblings, by path. */
const TEST_PATH = /\.(?:test|spec)\.tsx?$/

/**
 * A markdown fragment co-located with the code it documents — `<feature>.docs.md`.
 *
 * Treated EXACTLY as {@link TEST_PATH} is, and for the same reason. A
 * `*.test.ts` is not a member of its directory's file-shape contract: it is a
 * sibling ABOUT the file beside it, so `require`/`forbid` must not adjudicate
 * it and {@link MIN_FILES_PER_DIR} must not count it — a directory holding one
 * source and its test has not earned its name twice over. ADR-035 puts the
 * manual on the same footing: `llms.docs.md` is prose about `llms.ts`, not a
 * second member of `llms/`.
 *
 * What it is NOT exempt from is {@link naming}. The stem before the first dot
 * is still kebab-checked — so `_intro.docs.md` is `non-kebab`, exactly as
 * `_intro.test.ts` would be — the directory segments are still checked, and the
 * 200-line ceiling in `CEILINGS` still applies, because a fragment documents
 * one thing.
 *
 * A `.md` under `src/docs/{get-started,guides,operations,use-cases}/` is deliberately NOT
 * matched by this: those are the cross-cutting articles, they have their own
 * `DIRECTORY_POLICY` rows, and those rows are how the tree says the directory
 * holds markdown and nothing else.
 */
const DOCS_SIBLING = /\.docs\.md$/

/** Whether a path names a co-located documentation fragment. */
const isDocsSibling = (path: string): boolean => DOCS_SIBLING.test(path)

/**
 * What a file IS, from its path alone.
 *
 * Declared here beside the other path predicates because the canary probes call
 * it at module load: a `const` arrow declared after `CANARIES` is a
 * temporal-dead-zone throw on import.
 */
const kindOf = (path: string, isTest: boolean, isGenerated: boolean): EntryKind =>
  isGenerated ? 'generated' : isTest ? 'test' : isBarrel(path) ? 'barrel' : 'source'

/**
 * Re-exported from `eslint/layout.ts`, which now owns the ceiling table's readers.
 *
 * Kept exported here because `check-layout.test.ts` and the scorecard already
 * import it from this module; a move that breaks its own callers is a rename.
 */
export { ceilingForPath, isGeneratedPath } from '../../eslint/layout'

/**
 * Re-exported from `lib/drift/layout-paths.ts`, which now OWNS them.
 *
 * They moved when this file hit its own 820-line ceiling landing ADR-035, on
 * the precedent the header records: what leaves is the part that reads a TABLE
 * rather than the part that walks the tree. Kept exported here because
 * `check-layout.test.ts`, `check-layout-scorecard.ts` and `check-drift.ts`
 * already import them from this module, and a move that breaks its own callers
 * is a rename.
 */
export { explainPath, rootOf }

/** Whether a finding fails the gate, given the tree it lands in. */
export const isEnforced = (finding: LayoutFinding): boolean => {
  const roots = ENFORCED_RULES.get(finding.rule)
  if (roots === undefined) return false
  const root = rootOf(finding.path)
  return root !== undefined && roots.has(root)
}

const naming = (entry: LayoutEntry, root: LayoutRoot): readonly LayoutFinding[] => {
  const findings: LayoutFinding[] = []
  const segments = segmentsOf(entry.path)

  for (const segment of segments.slice(1, -1)) {
    if (isBannedDirName(root, segment)) {
      findings.push({
        rule: 'banned-dir-name',
        path: entry.path,
        detail: `\`${segment}/\` accepts any file, so no file in it has a derivable home`,
      })
    }
    if (!KEBAB.test(segment) && !SEGMENT_EXEMPT.test(segment)) {
      findings.push({
        rule: 'non-kebab',
        path: entry.path,
        detail: `directory segment \`${segment}\` is not kebab-case`,
      })
    }
  }

  const stem = basename(entry.path).split('.')[0] ?? ''
  // `isPinnedPath` here for the same reason `layerManifest`, `barrels` and
  // `ceilingForPath` already consult it: a pin is this law's ONE sanctioned
  // exception mechanism, and a rule that cannot see it turns a written
  // exception into a permanent finding. Measured at zero on the commit that
  // adds it — every current pin is kebab — so it changes nothing today; it is
  // what lets a pinned non-kebab file name mean something. Scoped to the FILE NAME: a pinned path does not
  // license a non-kebab DIRECTORY, which would exempt every file under it.
  // `isExternallyNamed` is the same allowance by PATTERN, for a name a format
  // decides in every directory of a keyed set (`<skill>/SKILL.md`, ADR-035 A2).
  if (
    stem !== '' &&
    !KEBAB.test(stem) &&
    !SEGMENT_EXEMPT.test(stem) &&
    !isPinnedPath(entry.path) &&
    !isExternallyNamed(entry.path)
  ) {
    findings.push({
      rule: 'non-kebab',
      path: entry.path,
      detail: `file name \`${stem}\` is not kebab-case`,
    })
  }

  if (segments.length - 1 > MAX_DEPTH && !entry.path.startsWith(SHAPE_OWNED_ELSEWHERE)) {
    findings.push({
      rule: 'depth-over-7',
      path: entry.path,
      detail: `${segments.length - 1} segments deep; the law stops at ${MAX_DEPTH}`,
    })
  }
  return findings
}

const vocabulary = (entry: LayoutEntry): readonly LayoutFinding[] =>
  segmentsOf(entry.path)
    .slice(1, -1)
    .flatMap((segment) => {
      // `slugAliasFor`, not a raw `SLUG_ALIASES` lookup: the map says which
      // spellings fold, and the resolver additionally applies two kinds of silence —
      // the subtrees named by another authority, and the per-row carve-outs. Both
      // live in `eslint/layout.ts` beside the data they qualify.
      const canonical = slugAliasFor(entry.path, segment)
      if (canonical === undefined) return []
      return [
        {
          rule: 'slug-alias',
          path: entry.path,
          detail: `\`${segment}\` is a spelling of \`${canonical}\`; two spellings scatter one concern`,
        },
      ]
    })

const layerManifest = (entry: LayoutEntry): readonly LayoutFinding[] => {
  // `src/` ONLY, and now explicitly. {@link LAYER_CHILDREN} is keyed by `src/`
  // layer, so while the rule failed open on an unknown key this guard was
  // implicit — `scripts/lib/` simply fell through the `undefined` branch. The
  // fail-closed fix below makes the implicit guard wrong: without this line
  // every `scripts/<child>/` file reports as an undeclared layer, which is
  // `scriptsShape`'s question and is already answered there against
  // {@link SCRIPTS_CHILDREN}.
  if (rootOf(entry.path) !== 'src') return []
  const [, layer, child] = segmentsOf(entry.path)
  if (layer === undefined || child === undefined) return []
  const allowed = LAYER_CHILDREN[layer]
  // FAIL-CLOSED on an undeclared LAYER: a `src/<anything>/` that
  // `LAYER_CHILDREN` does not declare is a finding, so a new top-level tree goes
  // through the manifest.
  if (allowed === undefined) {
    if (isPinnedPath(entry.path)) return []
    return [
      {
        rule: 'layer-child-not-in-manifest',
        path: entry.path,
        detail:
          `\`${layer}/\` is not a declared layer; the ${Object.keys(LAYER_CHILDREN).length} are ` +
          `{${Object.keys(LAYER_CHILDREN).join(', ')}}. Add it to LAYER_CHILDREN in ` +
          'eslint/layout.ts WITH its children, or put the file in a layer that exists.',
      },
    ]
  }
  if (allowed.includes(child)) return []
  // The same pin the barrel and ceiling rules already read, applied to the
  // third rule that can flag an entry point. `src/cli/index.ts` is the argv
  // entry point and `src/index.ts` the Live composition root: both are LOOSE
  // files at a layer root because the module system put them there, and
  // neither can be moved into a child directory without breaking the thing
  // that invokes it. Reporting them is the gate mistaking a filename for a
  // role — and a rule that flags the one file nobody can action is a rule its
  // reader is trained to skip, which is how a real finding beside it gets
  // missed.
  if (isPinnedPath(entry.path)) return []
  if (!entry.path.includes(`/${child}/`)) {
    return [
      {
        rule: 'loose-file-in-slug-parent',
        path: entry.path,
        detail: `\`${layer}/\` holds a loose file; its children are exactly {${allowed.join(', ')}}`,
      },
    ]
  }
  return [
    {
      rule: 'layer-child-not-in-manifest',
      path: entry.path,
      detail: `\`${layer}/${child}/\` is not a declared child; allowed: {${allowed.join(', ')}}`,
    },
  ]
}

const kernelAndMirrors = (entry: LayoutEntry): readonly LayoutFinding[] => {
  const findings: LayoutFinding[] = []
  const segments = segmentsOf(entry.path)

  const topic = segments[3]
  if (
    entry.path.startsWith('src/domain/kernel/') &&
    topic !== undefined &&
    segments.length > 4 &&
    !KERNEL_TOPICS.includes(topic)
  ) {
    findings.push({
      rule: 'unknown-slug',
      path: entry.path,
      detail: `\`${topic}\` is not a kernel topic; the list is frozen at ${KERNEL_TOPICS.length}`,
    })
  }

  // Checked against DOMAIN_PROPERTY_SLUGS, NOT `isSlug`: `ai` passes `isSlug`
  // and is refused by `check-progress.ts` checks #5/#6, which read the
  // directory off disk and consult no barrel. `> 5` scopes this to a DIRECTORY;
  // `models/app/name.ts` is a scalar property's file.
  const property = segments[4]
  if (
    entry.path.startsWith(SHAPE_OWNED_ELSEWHERE) &&
    property !== undefined &&
    segments.length > 5 &&
    !isDomainProperty(property)
  ) {
    findings.push({
      rule: 'unknown-slug',
      path: entry.path,
      detail:
        `\`${property}/\` is not an AppSchema property; under \`models/app/\` a top-level ` +
        `directory IS a property, so this folds into the property that owns it` +
        (isSlug(property)
          ? ` (\`${property}\` is a valid slug elsewhere in src/ — it is not one here)`
          : ''),
    })
  }

  const mirror = segments.at(-2)
  if (
    entry.path.startsWith(SHAPE_OWNED_ELSEWHERE) &&
    mirror !== undefined &&
    SCHEMA_ONLY_MIRRORS.includes(mirror) &&
    /-(?:service|validation)\.ts$/.test(entry.path)
  ) {
    findings.push({
      rule: 'schema-only-mirror-holds-logic',
      path: entry.path,
      detail: `\`${mirror}/\` mirrors an AppSchema property and holds schema only; the logic belongs to \`${SLUG_ALIASES[mirror] ?? '?'}\``,
    })
  }
  return findings
}

const barrels = (entry: LayoutEntry): readonly LayoutFinding[] => {
  if (!isBarrel(entry.path) || isPinnedPath(entry.path)) return []
  const findings: LayoutFinding[] = []
  if (entry.declaresInBarrel) {
    findings.push({
      rule: 'barrel-declares',
      path: entry.path,
      detail: 'an index re-exports; a declaration here cannot be found by name',
    })
  }
  if (entry.lines > 60) {
    findings.push({
      rule: 'barrel-over-60',
      path: entry.path,
      detail: `${entry.lines} code lines; a barrel past 60 is declaring, not re-exporting`,
    })
  }
  const logic = entry.reexports.filter((name) => /-(?:service|validation|live)$/.test(name))
  if (entry.path.startsWith(SHAPE_OWNED_ELSEWHERE) && logic.length > 0) {
    findings.push({
      rule: 'manifest-reexports-logic',
      path: entry.path,
      detail: `a schema manifest re-exports logic (${logic.join(', ')}); it lists schema files only`,
    })
  }
  return findings
}

const sizes = (entry: LayoutEntry): readonly LayoutFinding[] => {
  // Barrels are `barrel-over-60`'s, in code lines; this row and File Size
  // Ceilings measure every other file in physical lines.
  const ceiling = entry.kind === 'barrel' ? undefined : ceilingForPath(entry.path, entry)
  if (ceiling === undefined || entry.physicalLines <= ceiling) return []
  return [
    {
      rule: 'file-over-ceiling',
      path: entry.path,
      detail: `${entry.physicalLines} physical lines over a ceiling of ${ceiling} (enforced by File Size Ceilings)`,
    },
  ]
}

const capabilities = (entry: LayoutEntry, root: LayoutRoot): readonly LayoutFinding[] =>
  // A test's home is decided by its SUBJECT, not by what it exercises: a route
  // test builds a Hono app and a spawn test spawns, both correctly and both in
  // the only place they could live. Applying capability homes to tests reports
  // the coverage as the defect.
  entry.isTest
    ? []
    : entry.capabilities.flatMap((capability) => {
        const home = CAPABILITY_HOMES.find((row) => row.capability === capability)
        if (home === undefined || !home.roots.includes(root)) return []
        if (isAtHome(entry.path, home.homes)) return []
        return [
          {
            rule: 'capability-outside-home',
            path: entry.path,
            detail: `\`${capability}\` outside {${home.homes.join(', ')}} — ${home.why}`,
          },
        ]
      })

const scriptsShape = (entry: LayoutEntry): readonly LayoutFinding[] => {
  if (!entry.path.startsWith('scripts/')) return []
  const findings: LayoutFinding[] = []
  if (segmentsOf(entry.path).length === 2 && entry.path.endsWith('.ts')) {
    findings.push({
      rule: 'scripts-root-ts',
      path: entry.path,
      detail: `a .ts at the scripts/ root names no reason to run; children are {${SCRIPTS_CHILDREN.join(', ')}}`,
    })
  }
  if (entry.path.startsWith('scripts/lib/') && entry.hasImportMetaMain) {
    findings.push({
      rule: 'lib-has-main',
      path: entry.path,
      detail: 'a lib module is imported, never run; an `import.meta.main` shim says otherwise',
    })
  }
  // The `scripts/` half of the manifest rule. `layerManifest` above reads
  // `LAYER_CHILDREN`, which is keyed by `src/` layer, so a `scripts/` child was
  // never checked by it at all — enforcing that rule for this tree without this
  // clause would have been vacuous, and vacuous in the direction that reads as
  // clean.
  const [, child] = segmentsOf(entry.path)
  if (
    child !== undefined &&
    segmentsOf(entry.path).length > 2 &&
    !SCRIPTS_CHILDREN.includes(child)
  ) {
    findings.push({
      rule: 'layer-child-not-in-manifest',
      path: entry.path,
      detail: `\`scripts/${child}/\` is not a declared child; allowed: {${SCRIPTS_CHILDREN.join(', ')}}`,
    })
  }
  return findings
}

/**
 * Suffix sets: does this file's NAME belong in this directory?
 *
 * Only `'current'` rows participate. A `'target'` row describes a directory
 * that does not exist, so matching against it would report every file in the
 * directory it would replace.
 */
const suffixes = (
  entry: LayoutEntry,
  policy: readonly DirectoryPolicy[]
): readonly LayoutFinding[] => {
  const name = basename(entry.path)
  if (entry.isTest || entry.isGenerated || isDocsSibling(entry.path)) return []
  for (const row of policy) {
    if (row.status !== 'current') continue
    if (!globToRegExp(row.glob).test(entry.path)) continue
    // `require` is an ALLOW-LIST and wins outright. Letting `forbid` veto a
    // required shape is how `src/*.ts` came to report `src/index.ts`: the row
    // reads "index.ts and nothing else", and `forbid: ['*']` is how it says
    // "nothing else" — not a second opinion about index.ts.
    const permitted =
      row.require.length > 0
        ? row.require.some((shape) => globToRegExp(shape).test(name))
        : !row.forbid.some((shape) => globToRegExp(shape).test(name))
    if (!permitted) {
      return [
        {
          rule: 'foreign-suffix',
          path: entry.path,
          detail: `\`${name}\` is not a shape \`${row.glob}\` accepts {${row.require.join(', ')}}`,
        },
      ]
    }
  }
  return []
}

/**
 * The whole per-file audit. PURE — this is what the canaries drive.
 *
 * `policy` is a parameter rather than a direct import so a canary can run a
 * synthetic entry against the real rule set with a trimmed policy, and so the
 * scorecard can ask "what would this corpus score?" without re-implementing
 * anything.
 */
export const auditLayout = (
  entries: readonly LayoutEntry[],
  policy: readonly DirectoryPolicy[] = DIRECTORY_POLICY
): readonly LayoutFinding[] =>
  entries.flatMap((entry) => {
    const root = rootOf(entry.path)
    if (root === undefined || entry.isGenerated) return []
    return [
      ...naming(entry, root),
      ...vocabulary(entry),
      ...layerManifest(entry),
      ...kernelAndMirrors(entry),
      ...barrels(entry),
      ...sizes(entry),
      ...suffixes(entry, policy),
      ...capabilities(entry, root),
      ...scriptsShape(entry),
      ...advisories.auditAdvisories(entry),
    ]
  })

/**
 * A directory the floor does not apply to, for one of two reasons.
 *
 * FIRST: the layer manifest NAMES it, and it therefore earns its name there.
 *
 * `src/infrastructure/crypto/` holds two files and `scripts/test/` holds one, and
 * both are declared children of their layer — `INFRA_AREAS` and
 * {@link SCRIPTS_CHILDREN} respectively. Telling a directory that the manifest
 * lists that it has not earned its name is this law contradicting itself, and it
 * does so in the direction that produces work: the only ways to satisfy the floor
 * are to delete a declared area or to pad it.
 *
 * Derived from the manifests rather than listed, so it cannot go stale: an area
 * that leaves `INFRA_AREAS` stops being exempt the same day.
 */
const isFloorExempt = (dir: string): boolean => {
  // Reason one: one member of a KEYED SET — see {@link SINGLETON_EXEMPT_PARENTS}.
  if (SINGLETON_EXEMPT_PARENTS.some((parent) => dirOf(dir) === parent.dir)) return true
  // A directory shape an outside format decides — see EXTERNALLY_SHAPED_DIRS.
  if (isExternallyShapedDir(dir)) return true
  // Reason two: a child the layer manifest NAMES. `scripts/<child>` is TWO
  // segments where `src/<layer>/<child>` is three, so the scripts arm cannot
  // share the destructuring — getting that wrong is how the first draft left
  // `scripts/hooks/` and `scripts/test/` reporting while claiming to exempt
  // every manifest-declared child.
  const segments = segmentsOf(dir)
  const [root, layer, child] = segments
  if (root === 'scripts') {
    return segments.length === 2 && layer !== undefined && SCRIPTS_CHILDREN.includes(layer)
  }
  if (segments.length !== 3 || layer === undefined || child === undefined) return false
  return LAYER_CHILDREN[layer]?.includes(child) ?? false
}

/**
 * Directories holding fewer than {@link MIN_FILES_PER_DIR} non-test files and no
 * subdirectory — a click that yields nothing.
 *
 * Separate from {@link auditLayout} because it is a property of the CORPUS, not
 * of an entry: a per-file rule cannot see that its file is alone.
 *
 * ## "No subdirectory" means no subdirectory the WALK can see
 *
 * `hasChildDir` is built from the entry list, and the entry list is `.ts`/`.tsx`
 * plus the `.js` the render tree's policy row declares. A directory whose only
 * child directory holds none of those is invisible here and reports as a
 * singleton.
 *
 * So a subdirectory of only `.json`, `.sql` or `.md` is invisible. The only
 * such directories under `src/` and `scripts/` are `__fixtures__` trees
 * (already excluded), `scripts/baselines/` and three `scripts/build/`
 * package-manifest directories, none of whose parents is anywhere near the
 * floor. If that stops holding, the fix is to read directories from the
 * filesystem rather than to add another extension.
 */
export const detectSingletons = (entries: readonly LayoutEntry[]): readonly LayoutFinding[] => {
  const byDir = new Map<string, number>()
  const hasChildDir = new Set<string>()
  for (const item of entries) {
    const dir = dirOf(item.path)
    // A co-located fragment does not help a directory earn its name, for the
    // reason its test sibling does not: both are ABOUT the file beside them.
    // Counting `llms.docs.md` would let a one-file directory buy its way over
    // the floor with prose.
    if (!item.isTest && !isDocsSibling(item.path)) byDir.set(dir, (byDir.get(dir) ?? 0) + 1)
    let parent = dirOf(dir)
    while (parent !== '') {
      hasChildDir.add(parent)
      parent = dirOf(parent)
    }
  }
  return [...byDir.entries()]
    .filter(([dir, count]) => {
      if (count >= MIN_FILES_PER_DIR || hasChildDir.has(dir)) return false
      if (rootOf(dir) === undefined) return false
      if (isFloorExempt(dir)) return false
      return !dir.startsWith(SHAPE_OWNED_ELSEWHERE) && !dir.includes('__fixtures__')
    })
    .map(([dir, count]) => ({
      rule: 'singleton-dir',
      path: dir,
      detail: `${count} non-test file(s), no subdirectory; a directory earns its name at ${MIN_FILES_PER_DIR}`,
    }))
}

/** What the two scripts-kit rules need, injected so they stay pure. */
export interface ScriptsKitInput {
  /** Basenames of the `check-*` modules `check-drift.ts` imports. */
  readonly registeredChecks: readonly string[]
  /** Every path present in the corpus, for the sibling-test lookup. */
  readonly present: ReadonlySet<string>
  /** Orchestrator path → whether it imports `lib/effect/steps`. */
  readonly orchestratorsOnSteps: Readonly<Record<string, boolean>>
}

/** A registered check with no sibling test, and an orchestrator off the step runner. */
export const detectScriptsKit = (input: ScriptsKitInput): readonly LayoutFinding[] => [
  ...input.registeredChecks
    .filter((path) => !input.present.has(path.replace(/\.ts$/, '.test.ts')))
    .map((path) => ({
      rule: 'registered-check-without-test',
      path,
      detail: 'a gate whose only proof is its own green run proves nothing; add a sibling .test.ts',
    })),
  ...Object.entries(input.orchestratorsOnSteps)
    .filter(([, onSteps]) => !onSteps)
    .map(([path]) => ({
      rule: 'orchestrator-not-on-steps',
      path,
      detail: 'steps must run through lib/effect/steps.ts, or a wedged step has no deadline',
    })),
]

// =============================================================================
// The HTTP surface: cross-slug edges
// =============================================================================

/**
 * Cross-slug imports that {@link API_CROSS_SLUG_EDGES} does not declare.
 *
 * REPORT-ONLY, and expected to be EMPTY. The edge list is a measurement that
 * `boundaries.config.ts` turns into `allow` rules, so an undeclared edge is
 * already a lint ERROR — this row is not a second enforcement of the same
 * thing. What it adds is the OTHER direction of the question, which no lint
 * rule asks: it reads the real import graph rather than the rule table, so it
 * answers whether the measurement still describes the tree. A documented
 * exception that nobody re-reads is how a transitional row becomes a permanent
 * one.
 *
 * A TIER is never a cross-slug edge in either direction — see {@link API_TIERS}.
 */
export const detectApiCrossSlugEdges = (
  imports: readonly ApiSlugImport[]
): readonly LayoutFinding[] => {
  const declared = new Set(API_CROSS_SLUG_EDGES.map((edge) => `${edge.from} -> ${edge.to}`))
  return imports
    .filter((entry) => !declared.has(`${entry.from} -> ${entry.to}`))
    .map((entry) => ({
      rule: 'api-cross-slug-edge',
      path: entry.path,
      detail:
        `\`${entry.from}\` imports \`${entry.to}\` (${entry.specifier}), and no row of ` +
        'API_CROSS_SLUG_EDGES in eslint/layout.ts declares it. Move the helper to api/runtime/ ' +
        'if two or more slugs need it, or add the row WITH its reason.',
    }))
}

// =============================================================================
// Canaries — both directions, per the kit's rule
// =============================================================================

/**
 * A synthetic entry for a canary.
 *
 * `isTest`, `isGenerated` and `kind` are DERIVED from the path rather than
 * defaulted, so a canary that names a generated or a test path exercises the
 * real classifier instead of asserting a flag it set itself. A probe that
 * hand-set `isGenerated: true` proved the audit HONOURS the flag and said
 * nothing about whether {@link isGeneratedPath} still produces it — which is
 * the half that can silently stop working.
 */
const probe = (path: string, over: Partial<LayoutEntry> = {}): LayoutEntry => {
  const isTest = TEST_PATH.test(path)
  const isGenerated = isGeneratedPath(path)
  return {
    path,
    kind: kindOf(path, isTest, isGenerated),
    lines: 10,
    physicalLines: 10,
    isTest,
    isGenerated,
    reexportedFromIndex: false,
    declaresInBarrel: false,
    reexports: [],
    hasImportMetaMain: false,
    capabilities: [],
    ...over,
  }
}

/**
 * A probe, plus the rule it is ABOUT.
 *
 * "Did `auditLayout` report anything?" is not the question a canary named after a
 * rule asks: a probe can trip another rule and leave the one it is named after
 * dead.
 *
 * So a `'flag'` row names its rule and the probe must produce THAT rule. A
 * `'silent'` row names none, deliberately: there the assertion is that no rule
 * at all fires, which is strictly stronger.
 */
interface RuleProbe {
  readonly entry: LayoutEntry
  /** Required on `'flag'`; omitted on `'silent'`, where "no finding" is the claim. */
  readonly rule?: string
}

const CANARIES: readonly Canary<RuleProbe>[] = [
  {
    name: 'banned dir name',
    input: { entry: probe('src/domain/utils/thing.ts'), rule: 'banned-dir-name' },
    expect: 'flag',
    why: 'the banned-name list stopped matching, so fourteen grab-bag directories read as legal',
  },
  {
    name: 'lib is legal under scripts/',
    input: { entry: probe('scripts/lib/tool-output.ts') },
    expect: 'silent',
    why: 'the per-root exemption collapsed and the tooling kit now reports as a grab-bag',
  },
  {
    name: 'undeclared scripts/ child',
    input: { entry: probe('scripts/design-system/review.ts'), rule: 'layer-child-not-in-manifest' },
    expect: 'flag',
    why:
      'the scripts manifest stopped matching, so a fourteenth top-level tooling directory ' +
      'reads as legal — and this rule is ENFORCING for scripts/, which makes a silent ' +
      'classifier indistinguishable from a clean tree',
  },
  {
    name: 'declared scripts/ child',
    input: { entry: probe('scripts/drift/check-layout.ts') },
    expect: 'silent',
    why: 'the manifest went too wide and now reports every gate in the tree',
  },
  {
    name: 'non-kebab directory',
    // `pageParts` is the only thing wrong with this path, and that is the point.
    // The previous probe was `src/domain/models/app/system-sources/schema.ts`,
    // which is kebab-case in every segment: it flagged on `slug-alias`, not on
    // the rule it names, so the kebab test was unprobed. `render/` is a declared
    // presentation child, four segments is under the depth cap, `pageParts` is
    // in no fold table, and the render policy row admits any kebab name — so a
    // finding here can only be this rule.
    input: { entry: probe('src/presentation/render/pageParts/thing.ts'), rule: 'non-kebab' },
    expect: 'flag',
    why: 'the kebab test stopped firing, so the 32 PascalCase names read as conforming',
  },
  {
    name: 'depth over seven',
    input: { entry: probe('src/presentation/islands/a/b/c/d/e/f.tsx'), rule: 'depth-over-7' },
    expect: 'flag',
    why: 'the depth count is off by a segment and a ten-deep path reads as legal',
  },
  {
    name: 'depth inside the schema mirror is NOT gated',
    // Nine segments, and deliberately free of every OTHER rule: a canary whose
    // path also trips `slug-alias` proves nothing about the depth exemption.
    input: { entry: probe('src/domain/models/app/tables/fields/types/select/options/choices.ts') },
    expect: 'silent',
    why: 'the check-progress-owned subtree lost its exemption and this gate now fights another',
  },
  {
    name: 'layer child not in the manifest',
    // SYNTHETIC, like every other probe here: `probe()` builds an entry from a
    // string and never reads the disk, so a canary gains nothing from naming a
    // real file and loses the day that file moves.
    input: { entry: probe('src/domain/services/thing.ts'), rule: 'layer-child-not-in-manifest' },
    expect: 'flag',
    why: 'the layer manifest stopped being consulted, so a fifth home for domain logic reads as legal',
  },
  {
    name: 'a declared layer child is silent',
    input: { entry: probe('src/domain/models/app/tables/tables.ts') },
    expect: 'silent',
    why: 'the manifest matcher inverted and every conforming file now reports',
  },
  {
    name: 'slug alias',
    input: { entry: probe('src/application/use-cases/automation/run.ts'), rule: 'slug-alias' },
    expect: 'flag',
    why: 'the fold table stopped resolving, so `automation` beside `automations` reads as two features',
  },
  {
    name: 'barrel that declares',
    input: {
      entry: probe('src/domain/models/app/index.ts', { declaresInBarrel: true }),
      rule: 'barrel-declares',
    },
    expect: 'flag',
    why: 'the barrel classifier stopped reading declarations; an index cannot be trusted to be an index',
  },
  {
    name: 'barrel over sixty lines',
    input: {
      entry: probe('src/domain/models/api/index.ts', { lines: 300 }),
      rule: 'barrel-over-60',
    },
    expect: 'flag',
    why: 'the 60-line barrel ceiling stopped applying and 15,969 lines of index re-appear',
  },
  {
    name: 'island over its ceiling',
    input: {
      entry: probe('src/presentation/islands/data-table/data-table-island.tsx', {
        physicalLines: 400,
      }),
      rule: 'file-over-ceiling',
    },
    expect: 'flag',
    why: 'the island ceiling stopped resolving, so browser payload growth stops being visible',
  },
  {
    name: 'a generated file is exempt from every ceiling',
    // No `isGenerated: true` here, deliberately: the path alone must be enough.
    // This probe therefore exercises GENERATED_GLOBS end to end — if the glob
    // stops matching, the entry classifies as an ordinary 90,000-line source
    // file and the canary flips. It sits under a banned `assets/`-free path and
    // over every ceiling precisely so ONLY the exemption can keep it silent.
    input: {
      entry: probe('src/infrastructure/assets/embedded.generated.ts', {
        lines: 90_000,
        physicalLines: 90_000,
      }),
    },
    expect: 'silent',
    why: 'the generated exemption broke and every regeneration now fails the gate',
  },
  {
    name: 'spawn outside its home',
    input: {
      entry: probe('scripts/quality/check-something.ts', { capabilities: ['spawn'] }),
      rule: 'capability-outside-home',
    },
    expect: 'flag',
    why: 'the capability scan stopped matching, so SC2 is enforced by nothing',
  },
  {
    name: 'spawn inside an allowed home',
    input: { entry: probe('scripts/lib/effect/probe-service.ts', { capabilities: ['spawn'] }) },
    expect: 'silent',
    why: 'the home list collapsed and the one legitimate spawner reports a violation forever',
  },
  {
    name: 'an undeclared src/ LAYER',
    // `LAYER_CHILDREN['foo']` is `undefined`, and the rule must report exactly
    // that. The probe is synthetic and names no real directory, so it stays a name
    // nobody declared.
    input: { entry: probe('src/foo/thing.ts'), rule: 'layer-child-not-in-manifest' },
    expect: 'flag',
    why: 'the layer manifest fails open again, so a sixth top-level tree lands unguarded',
  },
  {
    name: 'a co-located docs fragment is silent',
    input: { entry: probe('src/domain/models/app/llms/llms.docs.md') },
    expect: 'silent',
    why:
      'the `*.docs.md` exemption collapsed and every fragment reports as a foreign suffix ' +
      'in the directory it documents',
  },
  {
    name: 'a docs fragment is still KEBAB-checked',
    // The other half, and the half an exemption usually loses: `*.docs.md` is
    // exempt from the SHAPE rules, never from naming. If this goes silent the
    // exemption has become "markdown is not governed", which is not what
    // ADR-035 says.
    input: { entry: probe('src/domain/models/app/llms/_intro.docs.md'), rule: 'non-kebab' },
    expect: 'flag',
    why: 'the fragment exemption widened from suffixes to naming, so `_intro.docs.md` reads as legal',
  },
  {
    name: 'a lib module carrying a main shim',
    input: {
      entry: probe('scripts/lib/something.ts', { hasImportMetaMain: true }),
      rule: 'lib-has-main',
    },
    expect: 'flag',
    why: 'the lib membership rule stopped being checked, so `lib/` becomes a grab-bag by another name',
  },
]

// =============================================================================
// Corpus — the I/O half
// =============================================================================

/**
 * Re-exported from `lib/drift/code-lines.ts`, which now OWNS it.
 *
 * It is the one definition of "how long is this file". Kept exported here
 * because `check-layout.test.ts` and the scorecard already import it from this
 * module, and a move that breaks its own callers is a rename, not a lift.
 */
export { countCodeLines } from '../lib/drift/code-lines'

/**
 * The capability markers, found by TEXT rather than by AST.
 *
 * A deliberate trade, described honestly: an AST pass over 3,900 files costs
 * seconds on every `quality` run, and the markers below are import specifiers
 * and call heads a string scan places correctly. What a text scan CANNOT do is
 * tell a marker in a comment from one in code — which is why every pattern
 * anchors on syntax that does not appear in prose (`from 'react-dom/server'`,
 * `Bun.spawn(`), and why the rule is report-only while the corpus still
 * contains the prose that discusses it.
 */
const CAPABILITY_MARKERS: readonly (readonly [string, RegExp])[] = [
  ['hono-route', /\.(?:get|post|put|patch|delete|route)\(\s*['"`]\//],
  ['react-dom-server', /from 'react-dom\/server'/],
  // `node:child_process` is in the pattern because the rule is about STARTING a
  // child, not about which API does it. Matching the IMPORT rather than each
  // call head is what makes the set closed: a new spelling from that module is
  // covered the day someone reaches for it.
  ['spawn', /Bun\.spawn(?:Sync)?\(|\bexecSync\(|from 'node:child_process'/],
  ['readdir-sync', /\breaddirSync\(/],
  ['ts-create-source-file', /ts\.createSourceFile\(/],
  ['baseline-json-io', /JSON\.parse\(readFileSync\([^)]*[Bb]aseline/],
  ['canary-interface', /^\s*(?:export )?interface Canary\b/m],
  ['unasserted-floor', /^const MIN_[A-Z_]+ =/m],
]

const capabilitiesIn = (rawText: string): readonly string[] => {
  // Cheap pass first: most files match nothing and never pay for the scan.
  if (!CAPABILITY_MARKERS.some(([, pattern]) => pattern.test(rawText))) return []
  const text = withoutComments(rawText)
  return CAPABILITY_MARKERS.filter(([capability, pattern]) => {
    if (!pattern.test(text)) return false
    // A floor that goes through the kit is the correct shape, not a finding —
    // by EITHER route. `assertFloor` throws; `floorViolationMessage` returns the
    // same sentence for the six checks that fold a below-floor reading into
    // their own report instead of aborting on it. Recognising only the throwing
    // one would have pushed those six toward a behaviour change to satisfy a
    // rule about where the sentence lives.
    if (capability === 'unasserted-floor') {
      return !text.includes('assertFloor') && !text.includes('floorViolationMessage')
    }
    // A hono import is what makes `.get('/…')` a route rather than a Map read.
    if (capability === 'hono-route') return /from 'hono/.test(text)
    return true
  }).map(([capability]) => capability)
}

/**
 * The `import.meta.main` SHIM, not the phrase.
 *
 * `text.includes('import.meta.main')` reported three `scripts/lib/` modules
 * whose docblocks merely DISCUSS the shim — including `drift-types.ts`, whose
 * whole job is to describe it. A rule that reads its own documentation as a
 * violation is worse than no rule.
 */
const IMPORT_META_MAIN = /^if \(import\.meta\.main\)/m

const REEXPORT = /(?:export|import)[^'"]*from '\.\/([^']+)'/g

/**
 * ONE law, TWO parsers — `barrel-declares` and `sovrium/no-declarations-in-barrel`
 * ask the same question and must not answer it differently.
 *
 * The shared definition is {@link isBarrelPassThrough} in `eslint/layout-policy.ts`;
 * the ESLint rule feeds it `Program.body` nodes and this feeds it TypeScript
 * statements through {@link asEstreeStatement}. Only the adapter differs.
 *
 * Why it is worth a parse: a regex enumerating
 * `const|let|var|function|class|enum|interface|type` is a keyword list rather
 * than a law. It would report a legitimate `export type { … } from './x'`
 * re-export and miss a bare expression statement, an `export default` and a
 * re-export with no source. The cost is a TypeScript parse of the barrels;
 * every other file in the two trees is still read as text.
 */
const declaresInBarrelText = (absolutePath: string, text: string): boolean =>
  parseModule(absolutePath, text).statements.some(
    (statement) => !isBarrelPassThrough(asEstreeStatement(statement))
  )

/** Read the two trees into entries. Throws through {@link walkSync} on a bad root. */
export const collectEntries = (): readonly LayoutEntry[] => {
  // `.js` is in the set because `DIRECTORY_POLICY`'s render row declares it and
  // the three static browser scripts under `render/scripts/client/` are the
  // files it means. A corpus that omits a shape the policy names is a policy
  // row that reads as enforcement and is not, and the directory holding those
  // files would be invisible to `detectSingletons`.
  //
  // `.md` is on the SRC list (ADR-035) on the same argument: the
  // manual is co-located with the code it describes (`llms.docs.md` beside
  // `llms.ts`) and lives under `src/docs/{get-started,guides,operations,use-cases}/`, and
  // a policy row naming a shape the walk never produces is a row that reads as
  // enforcement and is not. It is the same defect the `.js` paragraph above
  // records, one extension later.
  //
  // It is deliberately NOT in the SCRIPTS list, and the reason is measured
  // rather than aesthetic: `scripts/` already holds four `.md` files, three of
  // them stemmed `README` or `LICENSE-APPENDIX`, and `non-kebab` is ENFORCING
  // for that tree. Adding the extension there would fail the build on three
  // files this law has never claimed to govern — documentation ABOUT the
  // tooling, not a shape of it. `src/` holds zero `.md` today, so the src half
  // is zero findings on the commit that lands it.
  const codeExtensions = ['.ts', '.tsx', '.js']
  const files = [
    // `isAuthored` on both halves: a booted console's `.sovrium/` + `public/` (src) and the
    // pinned vendor exports of the design adapters (scripts) are never authored, and the
    // law refuses an AUTHORED file only. Each exclusion's reason is in `lib/drift/walk.ts`.
    ...walkSync({
      root: join(REPO_ROOT, 'src'),
      extensions: [...codeExtensions, '.md'],
      filter: isAuthored,
    }),
    ...walkSync({
      root: join(REPO_ROOT, 'scripts'),
      extensions: codeExtensions,
      filter: isAuthored,
    }),
  ]
  const texts = new Map(files.map((absolute) => [absolute, readFileSync(absolute, 'utf8')]))

  // Which files a directory's index names — read once, so the per-entry
  // `reexportedFromIndex` costs a map lookup rather than a second read.
  const namedByIndex = new Map<string, ReadonlySet<string>>()
  for (const [absolute, text] of texts) {
    if (!isBarrel(absolute)) continue
    const names = new Set(
      [...text.matchAll(REEXPORT)].map((m) => (m[1] ?? '').replace(/\.js$/, ''))
    )
    namedByIndex.set(toRepoRelative(absolute).replace(/\/index\.tsx?$/, ''), names)
  }

  return files.map((absolute) => {
    const path = toRepoRelative(absolute)
    const text = texts.get(absolute) ?? ''
    const isTest = TEST_PATH.test(path)
    const isGenerated = isGeneratedPath(path)
    const barrel = isBarrel(path)
    const stem = basename(path).replace(/\.tsx?$/, '')
    return {
      path,
      kind: kindOf(path, isTest, isGenerated),
      lines: countCodeLines(text),
      physicalLines: countPhysicalLines(text),
      isTest,
      isGenerated,
      reexportedFromIndex: namedByIndex.get(dirOf(path))?.has(stem) ?? false,
      declaresInBarrel: barrel && declaresInBarrelText(absolute, text),
      reexports: barrel ? [...(namedByIndex.get(dirOf(path)) ?? [])] : [],
      hasImportMetaMain: IMPORT_META_MAIN.test(text),
      // Markdown declares no capability. The markers are a TEXT scan (see
      // {@link CAPABILITY_MARKERS}), and prose about `Bun.spawn(` inside a
      // fenced example is exactly the false positive the header there admits
      // the scan cannot rule out — in a `.ts` file that prose is rare, in a
      // manual fragment it is the point of the file.
      capabilities: path.endsWith('.md') ? [] : capabilitiesIn(text),
      effectful: advisories.effectfulFact(path, text),
    }
  })
}

const REGISTERED_CHECK = /^import \{[^}]*\} from '\.\.\/drift\/(check-[a-z0-9-]+)'$/gm

/** Does an orchestrator route its steps through the shared runner? */
const onSteps = (text: string): boolean => text.includes("/lib/effect/steps'")

const DRIFT_ORCHESTRATOR = 'scripts/quality/check-drift.ts'
const QUALITY_ORCHESTRATOR = 'scripts/quality/check-quality.ts'

/**
 * The two scripts-kit inputs, read off the real orchestrators.
 *
 * The orchestrators sit in `scripts/quality/` and reach their gates through
 * `../drift/`. A regex matching `./check-…` would find zero registered checks
 * and report both kit rules clean over an empty set — the "triumphant zero"
 * this gate's canaries exist to catch, and which a canary cannot catch here
 * because it probes the classifier rather than the read. {@link
 * MIN_REGISTERED_CHECKS} is the floor that does.
 */
const readScriptsKitInput = (present: ReadonlySet<string>): ScriptsKitInput => {
  const driftSource = readFileSync(join(REPO_ROOT, DRIFT_ORCHESTRATOR), 'utf8')
  const qualitySource = readFileSync(join(REPO_ROOT, QUALITY_ORCHESTRATOR), 'utf8')
  return {
    registeredChecks: [...driftSource.matchAll(REGISTERED_CHECK)].map(
      (match) => `scripts/drift/${match[1] ?? ''}.ts`
    ),
    present,
    orchestratorsOnSteps: {
      [DRIFT_ORCHESTRATOR]: onSteps(driftSource),
      [QUALITY_ORCHESTRATOR]: onSteps(qualitySource),
    },
  }
}

// =============================================================================
// Report
// =============================================================================

const FIX = 'bun run scripts/drift/check-layout.ts --explain <path>'

/** Findings grouped by rule, counts first — a two-thousand-line list is not a report. */
export const formatLayoutReport = (findings: readonly LayoutFinding[]): string => {
  const byRule = new Map<string, LayoutFinding[]>()
  for (const finding of findings) {
    byRule.set(finding.rule, [...(byRule.get(finding.rule) ?? []), finding])
  }

  const lines: string[] = [
    `Layout Drift — ${findings.length} finding(s) across ${byRule.size} rule(s). ` +
      'Each rule says which tree it FAILS on; the rest are reported and gate nothing yet.',
    '',
  ]
  for (const rule of ALL_RULES) {
    const hits = byRule.get(rule) ?? []
    if (hits.length === 0) continue
    lines.push(`  ${rule} (${hits.length}, ${enforcementLabel(rule)})`)
    for (const hit of hits.slice(0, 4)) lines.push(`    ${hit.path} — ${hit.detail}`)
    if (hits.length > 4) lines.push(`    … and ${hits.length - 4} more`)
  }
  lines.push('', `  Where should one path go?  ${FIX}`, '  The law: .claude/rules/layout.md')
  return lines.join('\n')
}

// =============================================================================
// Orchestrator entry point
// =============================================================================

const MIN_SRC_DIRS = 250
const MIN_SRC_FILES = 2500
const MIN_SCRIPTS_FILES = 120
const MIN_POLICY_ROWS = 20
const MIN_INDEX_FILES = 60
/**
 * The `api/<slug>/` tree the cross-slug census walks.
 *
 * A floor rather than a finding, for the reason every floor in this kit exists:
 * `detectApiCrossSlugEdges` reports zero over an empty corpus exactly as it
 * does over a conforming one, so a walk that returns under 120 has stopped
 * reading the tree rather than found it clean.
 */
const MIN_API_FILES = 120

/**
 * Every finding this gate can produce, over one corpus.
 *
 * EXPORTED, and the scorecard calls exactly this rather than assembling its own
 * list — because it already did assemble its own, and left out
 * {@link detectScriptsKit}. The two rows that detector owns then read `0 / 0`
 * forever, which renders identically to two rows at target. That is the
 * "triumphant zero" the scorecard's canary exists to catch and could not,
 * because a canary probes the classifier rather than the assembly. One
 * collector removes the assembly as a place to be wrong.
 */
export const collectFindings = (
  entries: readonly LayoutEntry[],
  apiImports: readonly ApiSlugImport[] = readApiSlugImports()
): readonly LayoutFinding[] => [
  ...auditLayout(entries),
  ...detectSingletons(entries),
  ...detectScriptsKit(readScriptsKitInput(new Set(entries.map((e) => e.path)))),
  ...detectApiCrossSlugEdges(apiImports),
]

export const runLayoutDrift = (): DriftOutcome => {
  runCanaries('check-layout', CANARIES, ({ entry, rule }) => {
    const found = auditLayout([entry])
    return rule === undefined ? found.length > 0 : found.some((finding) => finding.rule === rule)
  })
  advisories.runAdvisoryCanaries()

  const entries = collectEntries()
  const srcEntries = entries.filter((e) => e.path.startsWith('src/'))
  const scriptEntries = entries.filter((e) => e.path.startsWith('scripts/'))
  const dirs = new Set(srcEntries.map((e) => dirOf(e.path)))

  assertFloor({
    check: 'check-layout',
    name: 'directories under src/',
    actual: dirs.size,
    min: MIN_SRC_DIRS,
    why: 'a walk that reads no directories reports a perfectly conforming tree.',
  })
  assertFloor({
    check: 'check-layout',
    name: 'source files under src/',
    actual: srcEntries.length,
    min: MIN_SRC_FILES,
    why: 'every placement rule is per-file, so an empty corpus satisfies all of them.',
  })
  assertFloor({
    check: 'check-layout',
    name: 'source files under scripts/',
    actual: scriptEntries.length,
    min: MIN_SCRIPTS_FILES,
    why: 'the scripts rows would read clean over a tree this walk never opened.',
  })
  assertFloor({
    check: 'check-layout',
    name: 'directory policy rows',
    actual: DIRECTORY_POLICY.length,
    min: MIN_POLICY_ROWS,
    why: 'the policy table IS the law; an emptied one makes every directory conforming.',
  })
  assertFloor({
    check: 'check-layout',
    name: 'index barrels',
    actual: entries.filter((e) => isBarrel(e.path)).length,
    min: MIN_INDEX_FILES,
    why: 'the barrel rules would report nothing, because the barrel classifier stopped matching.',
  })

  const apiImports = readApiSlugImports()
  assertFloor({
    check: 'check-layout',
    name: 'non-test files under src/presentation/api/',
    actual: entries.filter((e) => e.path.startsWith(`${API_ROOT}/`) && !e.isTest).length,
    min: MIN_API_FILES,
    why: 'the cross-slug census reads zero undeclared edges over a tree it never opened.',
  })

  const findings = collectFindings(entries, apiImports)
  const enforced = findings.filter(isEnforced)

  const layers = Object.keys(LAYER_CHILDREN).map((layer) => `src/${layer}`)
  censusLine('layout', [
    `walked ${srcEntries.length} src + ${scriptEntries.length} scripts file(s) across ${dirs.size} src dir(s) of ${layers.length} declared layer(s) (${layers.join(', ')})`,
    `${DIRECTORY_POLICY.length} policy row(s), ${ALL_RULES.length} rule(s), ` +
      `${[...ENFORCED_RULES].filter(([, roots]) => roots.has('scripts')).length} enforcing for ` +
      `scripts/ and ${[...ENFORCED_RULES].filter(([, roots]) => roots.has('src')).length} for src/`,
    `${findings.length} finding(s), ${enforced.length} on an enforcing rule`,
    `${apiImports.length} cross-slug api import(s) over ${API_CROSS_SLUG_EDGES.length} declared edge(s)`,
    'not covered: depth and singletons inside src/domain/models/app/** — check-progress.ts owns that shape',
    'not covered: specs/ — this law governs src/ and scripts/ only',
  ])

  // REPORT-ONLY until a rule is in ENFORCED_RULES; findings print in full regardless.
  return { ok: enforced.length === 0, report: formatLayoutReport(findings) }
}

const main = (argv: readonly string[]): number => {
  const explainAt = argv.indexOf('--explain')
  if (explainAt !== -1) {
    const target = argv[explainAt + 1]
    if (target === undefined) {
      printStderr('check-layout: --explain needs a path.')
      return 1
    }
    printStderr(explainPath(target))
    return 0
  }
  const outcome = runLayoutDrift()
  printStderr(outcome.report)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
