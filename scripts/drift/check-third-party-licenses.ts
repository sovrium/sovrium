#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Third-Party License Drift
 *
 * Holds the rule that a third-party license whose terms require its TEXT to
 * travel with the code actually travels with it, inside the binary and the
 * desktop app.
 *
 * Why this check exists
 * ---------------------
 * Some licences require their TEXT to travel with the software: the OFL of the
 * fonts, the MPL-2.0 of `@resvg/resvg-wasm` and of `lightningcss` (whose
 * JavaScript bindings are bundled into the binary through `@tailwindcss/node`).
 * So the dependency tree is compared to `licenses/`, and `licenses/` to what the
 * binary embeds.
 *
 * Four assertions
 * ---------------
 *   1. CLOSURE. Every package in the PRODUCTION dependency closure (root
 *      `dependencies`, then each package's `dependencies` and
 *      `optionalDependencies`, resolved the way Node resolves them) whose
 *      license requires attribution — MPL, OFL, EPL, CDDL, (L)GPL, AGPL, PSF,
 *      CC-BY, EUPL — or that ships an Apache-2.0 `NOTICE` file, is covered by a
 *      `THIRD_PARTY_NOTICES` row. A license this check cannot classify (no
 *      `license` field and no recognisable LICENSE file, or a string outside
 *      its vocabulary) is a finding too: unknown is never read as permissive.
 *   2. FILES. `licenses/*.txt` and the rows are the same set — the reconcile
 *      the generator itself refuses to build without.
 *   3. ASSETS. Every font module — one inlining a font under
 *      `src/infrastructure/css/theme/fonts/`, or one importing a font file
 *      `with { type: 'file' }` under `src/infrastructure/assets/` — names a
 *      `licenses/<file>` whose asset row lists it in `embeddedIn`; every module
 *      an asset row lists names its file; and every font file under
 *      `src/infrastructure/assets/fonts/` is imported by such a module.
 *   4. SHIPPING. `build-binary.ts` checks the embedded
 *      payload, and — when the desktop scaffold exists — `tauri.conf.json`
 *      bundles `licenses/` as a resource. These are literal-occurrence checks
 *      over a build script and a JSON file: they prove nobody deleted the step,
 *      not that it works.
 *
 * What it does NOT check, stated plainly
 * --------------------------------------
 *   - Payload FRESHNESS. `Generated Assets Drift` regenerates
 *     `embedded-licenses.generated.json` and byte-compares it.
 *   - Permissive licenses (MIT, ISC, BSD, Apache-2.0 without NOTICE). Their
 *     terms also ask for the copyright notice to be kept in copies; this gate
 *     does not hold that, and the embedded payload does not carry them.
 *   - The desktop shell's own Rust crates and front-end packages
 *     (`desktop/`), which have their own dependency trees.
 *   - That a covered package is actually bundled: the closure over-approximates
 *     (a dependency the bundler tree-shakes away still counts). Over-attribution
 *     is harmless; under-attribution is the defect.
 *
 * Floors: the closure walk must reach at least {@link MIN_CLOSURE} packages — a
 * population that does not shrink when the work succeeds. A tree with no
 * `node_modules/` FAILS rather than passing on an empty walk.
 *
 * Skip flag: `--skip-third-party-licenses`
 * Exit code: 0 when every assertion holds, 1 otherwise.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  DESKTOP_NOTICES_PATH,
  hashInputs,
  parseRecordedInputs,
} from '../build/generate-desktop-notices'
import {
  THIRD_PARTY_NOTICES,
  attributedComponents,
  coveredByRow,
  licensesPaths,
  listLicenseFiles,
  reconcileNoticeFiles,
  type ThirdPartyNotice,
} from '../build/generate-embedded-licenses'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { censusLine, floorViolationMessage } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { LICENSE_SUPPLEMENTS } from '../lib/third-party-license-supplements'
import {
  classifyLicense,
  extractNotice,
  walkProductionClosure,
  type ClosurePackage,
} from '../lib/third-party-licenses'
import type { DriftOutcome } from '../lib/drift-types'

/** The production closure is ~450 packages; under this the walk is broken. */
export const MIN_CLOSURE = 100

/** The desktop shell links ~500 crates; under this the cargo walk is broken. */
export const MIN_CRATES = 200

const CANARIES: readonly Canary<string | undefined>[] = [
  {
    name: 'MPL-2.0',
    input: 'MPL-2.0',
    expect: 'flag',
    why: 'the license that started this check is no longer recognised as requiring its text, so an uncovered MPL dependency would pass.',
  },
  {
    name: 'OFL-1.1',
    input: 'OFL-1.1',
    expect: 'flag',
    why: 'font licenses are no longer recognised as requiring their text.',
  },
  {
    name: 'GPL-3.0-only',
    input: 'GPL-3.0-only',
    expect: 'flag',
    why: 'a copyleft dependency would enter the tree with no notice and no review.',
  },
  {
    name: 'no license field',
    input: undefined,
    expect: 'flag',
    why: 'an unclassifiable package is being read as permissive, which is the false green this check exists to refuse.',
  },
  {
    name: 'a string outside the vocabulary',
    input: 'SEE LICENSE IN LICENSE.txt',
    expect: 'flag',
    why: 'an unrecognised license string is being read as permissive.',
  },
  {
    name: 'MIT',
    input: 'MIT',
    expect: 'silent',
    why: 'the most common permissive license is being flagged, so every run would fail on ~400 packages.',
  },
  {
    name: 'an elected permissive alternative',
    input: '(MPL-2.0 OR Apache-2.0)',
    expect: 'silent',
    why: 'an OR expression no longer takes its least demanding alternative, so dual-licensed packages would demand an MPL notice they do not need.',
  },
  {
    name: 'an AND of two permissive terms',
    input: 'MIT and ISC',
    expect: 'silent',
    why: 'a lower-case `and` between permissive terms is no longer parsed.',
  },
]

/** The closure packages that need a hand-written notice and have none. */
export const uncoveredPackages = (
  closure: readonly ClosurePackage[],
  notices: readonly ThirdPartyNotice[] = THIRD_PARTY_NOTICES
): readonly { readonly pkg: ClosurePackage; readonly reason: string }[] =>
  closure.flatMap((pkg) => {
    const cls = classifyLicense(pkg.license)
    if (coveredByRow(pkg.name, notices)) return []
    if (cls === 'unknown')
      return [{ pkg, reason: `license not classifiable (${pkg.license ?? 'none declared'})` }]
    if (cls === 'attribution') return [{ pkg, reason: `${pkg.license} requires its text` }]
    if (pkg.hasNotice) return [{ pkg, reason: `${pkg.license} with a NOTICE file (Apache §4d)` }]
    return []
  })

/**
 * Per-platform native packages are left out of the committed payload (which
 * of them is installed depends on the machine), on the ground that their
 * family package carries the notice. That ground is checked: one with no
 * family package in the closure is a finding.
 */
export const orphanPlatformPackages = (
  closure: readonly ClosurePackage[]
): readonly ClosurePackage[] => {
  const families = closure.filter((pkg) => !pkg.platformSpecific).map((pkg) => pkg.name)
  return closure.filter(
    (pkg) => pkg.platformSpecific && !families.some((family) => pkg.name.startsWith(`${family}-`))
  )
}

/** Supplement rows and files that no longer match anything. */
const supplementFindings = (
  root: string,
  closure: readonly ClosurePackage[]
): readonly string[] => {
  const { supplements } = licensesPaths(root)
  const onDisk = existsSync(supplements)
    ? readdirSync(supplements).filter((f) => f.endsWith('.txt'))
    : []
  const referenced = new Set(LICENSE_SUPPLEMENTS.flatMap((row) => row.files))
  const desktopManifest = join(root, 'desktop', 'package.json')
  const desktopDeps = existsSync(desktopManifest)
    ? Object.keys(
        (
          JSON.parse(readFileSync(desktopManifest, 'utf8')) as {
            dependencies?: Record<string, string>
          }
        ).dependencies ?? {}
      )
    : []
  const npmNames = new Set([...closure.map((pkg) => pkg.name), ...desktopDeps])
  // A name is stale only when EVERY installed version now ships a license file.
  const needsSupplement = new Set(
    closure.filter((pkg) => extractNotice(pkg.dir) === undefined).map((pkg) => pkg.name)
  )
  const shipsOwn = new Set(
    closure.map((pkg) => pkg.name).filter((name) => !needsSupplement.has(name))
  )
  return [
    ...onDisk
      .filter((f) => !referenced.has(f))
      .map((f) => `[supplement] licenses/supplements/${f} is used by no row`),
    ...[...referenced]
      .filter((f) => !onDisk.includes(f))
      .map((f) => `[supplement] licenses/supplements/${f} is missing`),
    ...LICENSE_SUPPLEMENTS.filter((row) => row.ecosystem === 'npm').flatMap((row) =>
      row.packages.flatMap((name) =>
        !npmNames.has(name)
          ? [`[supplement] ${name} has a supplement row but is no longer a production dependency`]
          : shipsOwn.has(name)
            ? [`[supplement] ${name} now ships its own license file — delete its supplement row`]
            : []
      )
    ),
  ]
}

/** The desktop notices file exists and was generated from the current inputs. */
export const desktopFindings = (root: string): readonly string[] => {
  if (!existsSync(join(root, 'desktop', 'src-tauri', 'Cargo.lock'))) return []
  const path = join(root, DESKTOP_NOTICES_PATH)
  if (!existsSync(path))
    return [`[desktop] ${DESKTOP_NOTICES_PATH} is missing — run \`bun run build:desktop-notices\``]
  const text = readFileSync(path, 'utf8')
  const recorded = parseRecordedInputs(text)
  const counts = /^Rust crates: (\d+); front-end npm packages: (\d+)/m.exec(text)
  return [
    ...hashInputs(root)
      .filter((input) => recorded.get(input.path) !== input.sha256)
      .map(
        (input) =>
          `[desktop] ${DESKTOP_NOTICES_PATH} is stale: ${input.path} changed since it was generated — run \`bun run build:desktop-notices\``
      ),
    ...(counts === null || Number(counts[1]) < MIN_CRATES
      ? [
          `[desktop] ${DESKTOP_NOTICES_PATH} attributes fewer than ${MIN_CRATES} crates — the cargo walk is broken`,
        ]
      : []),
  ]
}

/** Where the CSS inlines its fonts as base64 `@font-face` rules. */
const INLINED_FONTS_DIR = join('src', 'infrastructure', 'css', 'theme', 'fonts')

/** Where binary-embedded assets live; their font files sit in `fonts/` below it. */
const EMBEDDED_ASSETS_DIR = join('src', 'infrastructure', 'assets')

const FONT_FILE = /\.(?:woff2?|ttf|otf)$/

/** A `with { type: 'file' }` import of a font file — what embeds its bytes in the binary. */
const FONT_FILE_IMPORT =
  /from\s+['"]([^'"]+\.(?:woff2?|ttf|otf))['"]\s+with\s*\{\s*type:\s*['"]file['"]\s*\}/g

/** The `.ts` modules of one directory (no tests, no declaration shims), with their text. */
const modulesOf = (root: string, dir: string): readonly { path: string; text: string }[] => {
  const abs = join(root, dir)
  return existsSync(abs)
    ? readdirSync(abs)
        .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.d.ts'))
        .toSorted()
        .map((f) => ({ path: join(dir, f), text: readFileSync(join(abs, f), 'utf8') }))
    : []
}

/**
 * Font modules and asset rows that do not name each other. A module embeds a
 * font either by inlining it (base64 `@font-face` under {@link INLINED_FONTS_DIR})
 * or by importing a font file `with { type: 'file' }` (under
 * {@link EMBEDDED_ASSETS_DIR}). Either way it must name a `licenses/` file
 * whose asset row lists it in `embeddedIn` — so the payload says where the
 * font came from — and every font file under `<assets>/fonts/` must be
 * imported by such a module, so a file dropped there cannot ship unattributed.
 */
export const assetFindings = (
  root: string,
  notices: readonly ThirdPartyNotice[]
): readonly string[] => {
  const assets = notices.flatMap((n) => (n.kind === 'asset' ? [n] : []))
  const fromRows = assets.flatMap((notice) =>
    notice.embeddedIn.flatMap((module) => {
      const path = join(root, module)
      if (!existsSync(path)) return [`[asset] ${module} (row for ${notice.file}) does not exist`]
      return readFileSync(path, 'utf8').includes(`licenses/${notice.file}`)
        ? []
        : [`[asset] ${module} does not name licenses/${notice.file}`]
    })
  )
  const attributed = (module: string, text: string): boolean =>
    [...text.matchAll(/licenses\/([A-Za-z0-9.-]+\.txt)/g)].some((m) =>
      assets.some((row) => row.file === m[1] && row.embeddedIn.includes(module))
    )
  const inlining = modulesOf(root, INLINED_FONTS_DIR).filter(
    ({ text }) => /@font-face/.test(text) && /base64,/.test(text)
  )
  const importing = modulesOf(root, EMBEDDED_ASSETS_DIR).flatMap(({ path, text }) => {
    const imported = [...text.matchAll(FONT_FILE_IMPORT)].map((m) =>
      join(EMBEDDED_ASSETS_DIR, m[1] ?? '')
    )
    return imported.length > 0 ? [{ path, text, imported }] : []
  })
  const unattributedModules = [
    ...inlining.map(({ path, text }) => ({ path, text, how: 'inlines a font' })),
    ...importing.map(({ path, text }) => ({ path, text, how: 'embeds a font file' })),
  ].flatMap(({ path, text, how }) =>
    attributed(path, text)
      ? []
      : [`[font] ${path} ${how} but names no licenses/ file whose asset row lists it in embeddedIn`]
  )
  const fontsDir = join(EMBEDDED_ASSETS_DIR, 'fonts')
  const importedFiles = new Set(importing.flatMap(({ imported }) => imported))
  const unimportedFiles = existsSync(join(root, fontsDir))
    ? readdirSync(join(root, fontsDir))
        .filter((f) => FONT_FILE.test(f))
        .toSorted()
        .flatMap((f) =>
          importedFiles.has(join(fontsDir, f))
            ? []
            : [
                `[font] ${join(fontsDir, f)} is imported by no module under ${EMBEDDED_ASSETS_DIR}/, so nothing names its license`,
              ]
        )
    : []
  return [...fromRows, ...unattributedModules, ...unimportedFiles]
}

/** The places that ship `licenses/`, by literal occurrence. */
const shippingFindings = (root: string): readonly string[] => {
  const build = join(root, 'scripts', 'build', 'build-binary.ts')
  const buildText = existsSync(build) ? readFileSync(build, 'utf8') : ''
  const tauri = join(root, 'desktop', 'src-tauri', 'tauri.conf.json')
  const tauriResources: unknown = existsSync(tauri)
    ? (JSON.parse(readFileSync(tauri, 'utf8')) as { bundle?: { resources?: unknown } }).bundle
        ?.resources
    : 'no desktop scaffold'
  return [
    ...(buildText.includes("'scripts/build/generate-embedded-licenses.ts', '--check'")
      ? []
      : ['[binary] scripts/build/build-binary.ts no longer checks the embedded license payload']),
    ...(tauriResources === 'no desktop scaffold' ||
    (typeof tauriResources === 'object' &&
      tauriResources !== null &&
      Object.keys(tauriResources).some((key) => key.includes('licenses/')))
      ? []
      : ['[desktop] desktop/src-tauri/tauri.conf.json bundle.resources does not ship licenses/']),
  ]
}

export const runThirdPartyLicenses = (
  root: string = REPO_ROOT,
  notices: readonly ThirdPartyNotice[] = THIRD_PARTY_NOTICES
): DriftOutcome => {
  runCanaries(
    'check-third-party-licenses',
    CANARIES,
    (license) => classifyLicense(license) !== 'permissive'
  )

  if (!existsSync(licensesPaths(root).nodeModules)) {
    return {
      ok: false,
      report:
        'Third-party license drift: no node_modules/ — the dependency closure cannot be read. Run `bun install`.',
    }
  }
  const closure = walkProductionClosure(root)
  const files = listLicenseFiles(licensesPaths(root).dir)
  const floor = floorViolationMessage({
    check: 'check-third-party-licenses',
    name: 'package(s) in the production dependency closure',
    actual: closure.length,
    min: MIN_CLOSURE,
    why: 'the walk resolved almost nothing, so an uncovered dependency would pass unseen.',
  })
  const uncovered = uncoveredPackages(closure, notices)
  const { components, missing } = attributedComponents(root, notices, closure)
  const { orphanFiles, missingFiles } = reconcileNoticeFiles(files, notices)

  censusLine('Third-Party License Drift', [
    `${closure.length} production package(s) walked, ${components.length} attributed from their own license file or a supplement, ${notices.length} hand-written notice row(s)`,
    `desktop notices held by input hashes (${DESKTOP_NOTICES_PATH})`,
    canaryCensus(CANARIES),
    'not covered: payload freshness (Generated Assets Drift); the desktop file is regenerated only where cargo exists — its hashes are what this gate reads',
  ])

  const findings = [
    ...(floor === null ? [] : [floor]),
    ...uncovered.map(({ pkg, reason }) => `[uncovered] ${pkg.name}@${pkg.version} — ${reason}`),
    ...missing.map(
      (pkg) =>
        `[no notice] ${pkg.name}@${pkg.version} ships no license file and has no supplement (licenses/supplements/)`
    ),
    ...orphanPlatformPackages(closure).map(
      (pkg) =>
        `[platform] ${pkg.name}@${pkg.version} is per-platform and no family package in the closure carries its notice`
    ),
    ...supplementFindings(root, closure),
    ...desktopFindings(root),
    ...orphanFiles.map((file) => `[no row] licenses/${file}`),
    ...missingFiles.map((file) => `[no file] licenses/${file}`),
    ...assetFindings(root, notices),
    ...shippingFindings(root),
  ]
  if (findings.length === 0) {
    return {
      ok: true,
      report:
        `Third-party license drift check passed: ${closure.length} production package(s), ` +
        `${components.length} attributed component(s), ${notices.length} hand-written notice(s), desktop notices current — every license covered and shipped`,
    }
  }
  return {
    ok: false,
    report: [
      `Third-party license drift: ${findings.length} finding(s).`,
      ...findings.map((finding) => `  ${finding}`),
      '',
      '  Fix: put the license text in licenses/<SPDX>-<name>.txt, add its row to',
      '  THIRD_PARTY_NOTICES in scripts/build/generate-embedded-licenses.ts, then run',
      '  `bun run build:licenses`. A package with no license file needs its upstream',
      '  text under licenses/supplements/ and a row in third-party-license-supplements.ts.',
      '  A package this check cannot classify needs its license read by a person —',
      '  never a row added to make the gate quiet.',
    ].join('\n'),
  }
}

if (import.meta.main) {
  const outcome = runThirdPartyLicenses()
  if (outcome.ok) console.log(outcome.report)
  else printStderr(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
