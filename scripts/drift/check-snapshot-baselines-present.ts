#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Snapshot Baselines Present — every baseline a gated `*baselines.spec.ts`
 * will assert has its Linux file under `specs/**\/__snapshots__/`.
 *
 * ## Why this check exists
 *
 * Snapshot specs run only behind `requireSnapshotGate()` (`SOVRIUM_SNAPSHOTS=1`),
 * on Linux (`.claude/rules/e2e-snapshots.md`). On macOS they SKIP, so a local run
 * passes while a baseline is missing: a spec that iterates the catalogue asserts
 * a file for every component type, a new one included. Comparing a baseline needs
 * a Linux browser.
 *
 * PRESENCE needs neither. Each gated spec names its baselines from an
 * enumerated set (the catalogue's reference pages, a `const` list of sections,
 * a call per template); this check re-derives that set without a browser and
 * asserts each `<name>-chromium-linux.<ext>` file exists, so the gap is a
 * local failure instead of a CI failure.
 *
 * ## How the expected set is derived
 *
 * One {@link BaselineSet} per gated spec, each reading the SPEC'S OWN SOURCE
 * for its enumeration (a `const X = [...]` literal list, the literal argument
 * of a helper call) plus the literal names every spec shares (`name: '…'`,
 * `toHaveScreenshot('…')`, and a `` `prefix-${dark ? 'dark' : 'light'}.png` ``
 * pair). The component-types spec reads its TYPES from the reference app it
 * mounts (`designSystemReferenceApp.pages`), exactly as `typesOf` does in the
 * spec, so a type added to the catalogue joins the expected set on the spot.
 *
 * Two fail-closed rules keep it from going vacuous:
 *
 *   - a spec under `specs/` that calls `requireSnapshotGate()` with no
 *     registered set FAILS (a new baselines spec must say how its names are
 *     derived), and
 *   - a registered set whose derivation reads nothing — an enumeration the
 *     spec no longer spells the way the deriver parses it — FAILS rather than
 *     expecting zero files.
 *
 * The file name follows `playwright.config.ts`'s `snapshotPathTemplate`
 * (`{arg}{-projectName}{-platform}{ext}`, project `chromium`, platform `linux`).
 * Baseline CONTENT stays the gated spec's job; minting stays
 * `update-snapshots.yml`'s alone.
 *
 * ENFORCING, no baseline, no ignore list. Skip flag:
 * `--skip-snapshot-baselines-present`. Also a stage of `release:preflight`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { designSystemReferenceApp } from '../../specs/design-system/fixtures/reference-app'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import type { DriftOutcome } from '../lib/drift-types'

/** The Playwright project and platform every committed baseline is minted for. */
export const BASELINE_SUFFIX = '-chromium-linux'

/** What a deriver may read besides the spec's own source. */
export interface DeriveContext {
  /** Every string `path` of the design-system reference app's pages. */
  readonly referencePagePaths: readonly string[]
}

/** How one gated spec's baseline names are derived. */
export interface BaselineSet {
  /** Repository-relative path of the gated spec. */
  readonly spec: string
  /**
   * The spec-specific names (Playwright `name` arguments, e.g. `foo-dark.png`,
   * `foo.aria.yml`). Throws {@link DerivationError} when its enumeration reads
   * nothing. The literal names every spec shares are added by the caller.
   */
  readonly derive: (source: string, ctx: DeriveContext) => readonly string[]
}

/** A deriver read nothing: the spec changed shape under it. */
export class DerivationError extends Error {}

// ── source readers (pure) ───────────────────────────────────────────────────

const QUOTED = /'([^'\n]+)'/g
const BASELINE_EXT = /\.(?:png|aria\.yml)$/

/** The string literals of `const NAME = [ ... ]`. Throws when absent or empty. */
export const constStringArray = (source: string, name: string): readonly string[] => {
  const match = new RegExp(`const ${name}\\s*=\\s*\\[([^\\]]*)\\]`).exec(source)
  const items = [...(match?.[1] ?? '').matchAll(QUOTED)].map((m) => m[1] ?? '')
  if (items.length === 0) {
    throw new DerivationError(`no string literal list \`const ${name} = [...]\``)
  }
  return items
}

/** The distinct first string-literal argument after `page, ` of every `fn(page, '…')` call. */
export const literalCallArgs = (source: string, fn: string): readonly string[] => {
  const items = [...source.matchAll(new RegExp(`${fn}\\(page,\\s*'([^'\\n]+)'\\)`, 'g'))].map(
    (m) => m[1] ?? ''
  )
  if (items.length === 0) throw new DerivationError(`no \`${fn}(page, '…')\` call`)
  return [...new Set(items)]
}

/**
 * The literal baseline names any spec spells out: `name: '…'`,
 * `toHaveScreenshot('…')`, and a template literal whose only substitution is
 * `${dark ? 'dark' : 'light'}` (expanded to both).
 */
export const sharedLiteralNames = (source: string): readonly string[] => {
  const plain = [
    ...source.matchAll(/name:\s*'([^'\n]+)'/g),
    ...source.matchAll(/toHaveScreenshot\(\s*'([^'\n]+)'/g),
  ]
    .map((m) => m[1] ?? '')
    .filter((name) => BASELINE_EXT.test(name))
  const schemes = [
    ...source.matchAll(/`([^`$\n]*)\$\{dark \? 'dark' : 'light'\}([^`$\n]*)`/g),
  ].flatMap((m) => {
    const name = (scheme: string): string => `${m[1] ?? ''}${scheme}${m[2] ?? ''}`
    return BASELINE_EXT.test(name('dark')) ? [name('dark'), name('light')] : []
  })
  return [...plain, ...schemes]
}

/** A Playwright `name` argument → the file the Linux regenerator writes. */
export const baselineFileName = (name: string): string => {
  const ext = name.endsWith('.aria.yml') ? '.aria.yml' : '.png'
  return `${name.slice(0, -ext.length)}${BASELINE_SUFFIX}${ext}`
}

/** The directory a spec's baselines land in (`{testFileDir}/__snapshots__/{testFileName}-snapshots`). */
export const snapshotDirOf = (spec: string): string => {
  const file = spec.slice(spec.lastIndexOf('/') + 1)
  return `${dirname(spec)}/__snapshots__/${file}-snapshots`
}

/** Whether a spec source enrols in the snapshot gate. */
export const isGatedSpecSource = (source: string): boolean =>
  /^\s*requireSnapshotGate\(\)/m.test(source)

// ── the registered sets ─────────────────────────────────────────────────────

/** Types per category, read from the reference app exactly as the spec's `typesOf` does. */
const typesOf = (paths: readonly string[], category: string): readonly string[] =>
  paths
    .filter((path) => path.startsWith(`/component-types/${category}/`))
    .map((path) => path.slice(`/component-types/${category}/`.length))

export const BASELINE_SETS: readonly BaselineSet[] = [
  {
    spec: 'specs/design-system/component-types/baselines.spec.ts',
    derive: (source, ctx) => {
      const structure = literalCallArgs(source, 'expectCategoryStructure')
      const pixels = new Set(literalCallArgs(source, 'expectCategoryPixels'))
      return structure.flatMap((category) => {
        const types = typesOf(ctx.referencePagePaths, category)
        if (types.length === 0) {
          throw new DerivationError(`category "${category}" has no reference page`)
        }
        return types.flatMap((type) => [
          `${category}-${type}.aria.yml`,
          ...(pixels.has(category)
            ? [`${category}-${type}-light.png`, `${category}-${type}-dark.png`]
            : []),
        ])
      })
    },
  },
  {
    spec: 'specs/design-system/foundations-baselines.spec.ts',
    derive: (source) =>
      constStringArray(source, 'SECTIONS').flatMap((s) => [`${s}-light.png`, `${s}-dark.png`]),
  },
  {
    spec: 'specs/admin/console/baselines.spec.ts',
    derive: (source) =>
      constStringArray(source, 'DESIGN_SYSTEM_PAGES').map(
        (slug) => `design-system-${slug}.aria.yml`
      ),
  },
  {
    spec: 'specs/theming/baselines.spec.ts',
    derive: () => [],
  },
  {
    spec: 'specs/templates/baselines.spec.ts',
    derive: (source) =>
      literalCallArgs(source, 'expectPublicPageStructure').map((slug) => `${slug}-home.aria.yml`),
  },
]

// ── evaluation (pure) ───────────────────────────────────────────────────────

export interface GatedSpec {
  readonly path: string
  readonly source: string
}

export interface PresenceInput {
  readonly gatedSpecs: readonly GatedSpec[]
  /** Repository-relative baseline paths that exist. */
  readonly baselines: ReadonlySet<string>
  readonly ctx: DeriveContext
  readonly sets?: readonly BaselineSet[]
}

export interface PresenceResult {
  readonly expected: number
  readonly missing: readonly { readonly spec: string; readonly file: string }[]
  readonly unregistered: readonly string[]
  readonly broken: readonly { readonly spec: string; readonly reason: string }[]
}

export const measurePresence = (input: PresenceInput): PresenceResult => {
  const sets = input.sets ?? BASELINE_SETS
  const unregistered = input.gatedSpecs
    .filter((g) => !sets.some((s) => s.spec === g.path))
    .map((g) => g.path)
  const results = sets.map((set) => {
    const spec = input.gatedSpecs.find((g) => g.path === set.spec)
    if (spec === undefined) {
      return { spec: set.spec, error: 'registered but not a gated spec on disk', files: [] }
    }
    try {
      const names = [
        ...new Set([...set.derive(spec.source, input.ctx), ...sharedLiteralNames(spec.source)]),
      ]
      if (names.length === 0)
        return { spec: set.spec, error: 'derived no baseline name', files: [] }
      const dir = snapshotDirOf(set.spec)
      return {
        spec: set.spec,
        error: undefined,
        files: names.map((n) => `${dir}/${baselineFileName(n)}`),
      }
    } catch (error) {
      if (!(error instanceof DerivationError)) throw error
      return { spec: set.spec, error: error.message, files: [] }
    }
  })
  return {
    expected: results.reduce((sum, r) => sum + r.files.length, 0),
    missing: results.flatMap((r) =>
      r.files.filter((f) => !input.baselines.has(f)).map((file) => ({ spec: r.spec, file }))
    ),
    unregistered,
    broken: results.flatMap((r) =>
      r.error === undefined ? [] : [{ spec: r.spec, reason: r.error }]
    ),
  }
}

/** The dispatch that mints the missing baselines, printed verbatim on failure. */
export const dispatchInstructions = (specs: readonly string[]): readonly string[] => {
  const spec = specs.length === 1 ? (specs[0] ?? '') : ''
  return [
    '  Mint them on the Linux runner (never on macOS, .claude/rules/e2e-snapshots.md):',
    '  push the branch, then dispatch update-snapshots.yml on it:',
    '',
    '    git push origin <branch>',
    `    gh workflow run update-snapshots.yml --ref <branch> -f ref=<branch> -f spec='${spec}'`,
    '',
    spec === ''
      ? '  (a blank `spec` auto-discovers every baseline-bearing spec). Pull the commit it pushes back.'
      : '  Pull the commit it pushes back.',
  ]
}

export const evaluatePresence = (result: PresenceResult): DriftOutcome => {
  if (
    result.missing.length === 0 &&
    result.unregistered.length === 0 &&
    result.broken.length === 0
  ) {
    return {
      ok: true,
      report: `Snapshot Baselines Present: all ${result.expected} expected baseline file(s) exist.`,
    }
  }
  const specs = [...new Set(result.missing.map((m) => m.spec))]
  return {
    ok: false,
    report: [
      'Snapshot Baselines Present: FAILED',
      ...(result.missing.length === 0
        ? []
        : [
            '',
            `  ${result.missing.length} of ${result.expected} expected baseline file(s) are MISSING:`,
            ...result.missing.map((m) => `    ${m.file}`),
            '',
            ...dispatchInstructions(specs),
          ]),
      ...(result.unregistered.length === 0
        ? []
        : [
            '',
            '  Gated spec(s) with no registered baseline set — add a BaselineSet to',
            '  scripts/drift/check-snapshot-baselines-present.ts saying how its names are derived:',
            ...result.unregistered.map((s) => `    ${s}`),
          ]),
      ...(result.broken.length === 0
        ? []
        : [
            '',
            '  Derivation read nothing (the spec changed shape; update its BaselineSet):',
            ...result.broken.map((b) => `    ${b.spec}: ${b.reason}`),
          ]),
    ].join('\n'),
  }
}

// ── the filesystem run ──────────────────────────────────────────────────────

export const runSnapshotBaselinesPresent = (): DriftOutcome => {
  const specsRoot = join(REPO_ROOT, 'specs')
  const specFiles = walkSync({ root: specsRoot }).filter((p) => p.endsWith('.spec.ts'))
  assertFloor({
    check: 'check-snapshot-baselines-present',
    name: '*.spec.ts file(s) under specs/',
    actual: specFiles.length,
    min: 100,
    why: 'The specs/ walk collapsed, so "no gated spec" would mean "read nothing".',
  })
  const gatedSpecs = specFiles
    .map((absolute) => ({
      path: toPosixPath(relative(REPO_ROOT, absolute)),
      source: readFileSync(absolute, 'utf8'),
    }))
    .filter((spec) => isGatedSpecSource(spec.source))
  assertFloor({
    check: 'check-snapshot-baselines-present',
    name: 'gated baselines spec(s)',
    actual: gatedSpecs.length,
    min: 1,
    why: 'No spec calls requireSnapshotGate(), so the gate marker moved and nothing is checked.',
  })
  const referencePagePaths = (designSystemReferenceApp.pages ?? []).flatMap((page) =>
    typeof page.path === 'string' ? [page.path] : []
  )
  const expectedDirs = BASELINE_SETS.map((s) => snapshotDirOf(s.spec))
  const baselines = new Set(
    expectedDirs.flatMap((dir) =>
      existsSync(join(REPO_ROOT, dir))
        ? walkSync({ root: join(REPO_ROOT, dir) }).map((p) => toPosixPath(relative(REPO_ROOT, p)))
        : []
    )
  )
  const result = measurePresence({ gatedSpecs, baselines, ctx: { referencePagePaths } })
  censusLine('Snapshot Baselines Present', [
    `${gatedSpecs.length} gated spec(s), ${BASELINE_SETS.length} registered set(s)`,
    `${result.expected} expected baseline file(s), ${result.missing.length} missing`,
    'not covered: baseline CONTENT, and a file present on disk but untracked',
  ])
  return evaluatePresence(result)
}

if (import.meta.main) {
  const outcome = runSnapshotBaselinesPresent()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
