#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Impeccable Version Drift — the vendored Impeccable skill is the version the
 * repository pins, and runs the engine the lockfile installs.
 *
 * ## What it holds
 *
 * Impeccable reaches this repository twice: as the `impeccable` devDependency
 * (an npm launcher whose per-platform engine binaries arrive as the
 * `@impeccable/cli-<os>-<arch>` optional dependencies) and as ONE vendored skill
 * copy, `.claude/skills/impeccable/`, written whole by that package's
 * installer. Nothing ties the two together: `bun update` moves the pin and the
 * lockfile and leaves the skill on the old version, and a re-vendor with an
 * unpinned `npx impeccable update` moves the skill and leaves the pin behind.
 * Either way the skill's prose describes verbs, flags and rules of one release
 * while its launcher runs the engine of another.
 *
 *   (1) PIN     — `package.json` pins `impeccable` EXACTLY (no range), and
 *                 `bun.lock` carries that same version both as the workspace
 *                 specifier and as the resolution.
 *   (2) SKILL   — `.claude/skills/impeccable/SKILL.md` front matter says
 *                 `version: <pin>`.
 *   (3) ENGINE  — one engine version E: every `@impeccable/cli-*` package in
 *                 `bun.lock`, every optional dependency of the resolution, the
 *                 skill's `scripts/VERSION`, and every row of its
 *                 `scripts/engine-checksums.txt` name E, and every platform
 *                 package has a checksum row.
 *   (4) ONE COPY — no Copilot copy exists (`.github/skills/impeccable*`,
 *                 `.github/agents/impeccable*`, `.github/hooks/impeccable*`).
 *                 Copilot is not used here, so a second copy is one nobody
 *                 refreshes. No `.claude/agents/impeccable-*.md` sub-agent
 *                 exists either ({@link ASSERT_CLAUDE_AGENT_COPIES_ABSENT}).
 *   (5) LICENCES — the copy carries its upstream licence, its notice and the
 *                 licences of what it bundles ({@link LICENCE_FILES}). The
 *                 installer writes none of them, so a refresh drops them.
 *
 * Byte equality with the published package is NOT checked: the installer
 * renders the skill per harness, so the vendored copy never equals the
 * package's `skill/` tree. This gate holds VERSIONS, not bytes.
 *
 * ## The instrument
 *
 * Enforcing, no baseline, no ignore list. Three floors throw rather than
 * returning a verdict: platform packages read from the lockfile, checksum rows,
 * and files in the skill copy. Eight canaries prove the comparison flags each
 * clause and stays silent on a consistent set; three parser probes prove the
 * readers still read.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-impeccable-version-drift.ts`
 *   - `bun run quality` -> `check-drift.ts` (skip with `--skip-impeccable-version-drift`)
 *
 * Exit codes: 0 consistent, 1 drift.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CanaryFailure, canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { Canary } from '../lib/drift/canaries'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-impeccable-version-drift'
const TAG = 'impeccable-version'

/** The one vendored skill copy. */
export const SKILL_DIR = '.claude/skills/impeccable'

/** The gitignored engine download inside the copy; never counted. */
const SKILL_BIN_DIR = 'scripts/bin'

/** Directories that may never hold an Impeccable entry (clause 4). */
export const FORBIDDEN_COPY_DIRS: readonly string[] = [
  '.github/skills',
  '.github/agents',
  '.github/hooks',
]

/** The licence texts the copy travels with (clause 5), and a line each must hold. */
export const LICENCE_FILES: Readonly<Record<string, string>> = {
  LICENSE: 'Copyright 2025 Paul Bakaus',
  'NOTICE.md': 'Third-Party Notices',
  'LICENSE-modern-screenshot.txt': 'Copyright (c) 2021-present wxm',
  'LICENSE-platform-design-skills.txt': 'MIT License',
}

/**
 * Clause 4's second half: no `.claude/agents/impeccable-*.md` sub-agent. Each
 * serves only a workflow the design policy refuses, and a re-vendor drops what
 * the installer adds beyond the skill. Kept as a switch so the census line can
 * still say when this half is off.
 */
export const ASSERT_CLAUDE_AGENT_COPIES_ABSENT = true

/**
 * Floors on the CORPUS.
 *
 * The floors ask "did the readers read at all": a lockfile whose format moved
 * returns zero packages, and a skill directory resolved from the wrong root
 * returns a handful of files.
 */
const MIN_PLATFORM_PACKAGES = 4
const MIN_CHECKSUM_ROWS = 4
const MIN_SKILL_FILES = 50

const FIX = [
  'Refresh the copy from the pinned package, never from `latest`:',
  '  1. set the `impeccable` pin in package.json, then `bun install`',
  '  2. bunx impeccable install -y --providers=claude --scope=project --no-hooks --force',
  '     (the pinned CLI from node_modules; never `impeccable update`, which installs the latest)',
  '  3. delete what the installer adds beyond the skill (`.claude/agents/impeccable-*.md`,',
  '     any `.github/` copy), restore the licence files it does not write, and re-apply the',
  '     repository-local edits, if any',
  '  4. bun run scripts/drift/check-impeccable-version-drift.ts',
  'Recipe: docs/infrastructure/quality/impeccable.md',
].join('\n')

// =============================================================================
// Pure readers
// =============================================================================

/** What `bun.lock` says about Impeccable. */
export interface LockFacts {
  /** The workspace specifier, `"impeccable": "<x>"`. */
  readonly specifier: string | undefined
  /** The resolution, `"impeccable": ["impeccable@<x>", …`. */
  readonly resolved: string | undefined
  /** The resolution's optional dependencies, platform → version. */
  readonly optional: Readonly<Record<string, string>>
  /** Every `@impeccable/cli-<platform>` package resolution, platform → version. */
  readonly platformPackages: Readonly<Record<string, string>>
}

/** Read the Impeccable facts out of `bun.lock` text. PURE. */
export const readLockFacts = (lock: string): LockFacts => {
  const specifier = /^\s*"impeccable": "([^"]+)",?\s*$/m.exec(lock)?.[1]
  const resolutionLine = /^\s*"impeccable": \["impeccable@([^"]+)".*$/m.exec(lock)
  const optional: Record<string, string> = {}
  const optionalBlock = /"optionalDependencies": \{([^}]*)\}/.exec(resolutionLine?.[0] ?? '')?.[1]
  for (const match of (optionalBlock ?? '').matchAll(
    /"@impeccable\/cli-([a-z0-9-]+)": "([^"]+)"/g
  )) {
    optional[match[1]!] = match[2]!
  }
  const platformPackages: Record<string, string> = {}
  for (const match of lock.matchAll(
    /^\s*"@impeccable\/cli-([a-z0-9-]+)": \["@impeccable\/cli-([a-z0-9-]+)@([^"]+)"/gm
  )) {
    platformPackages[match[1]!] = match[3]!
  }
  return { specifier, resolved: resolutionLine?.[1], optional, platformPackages }
}

/** The `version:` of a SKILL.md front matter, or undefined. PURE. */
export const readSkillVersion = (skillMd: string): string | undefined => {
  const frontMatter = /^---\n([\s\S]*?)\n---/.exec(skillMd)?.[1]
  return frontMatter === undefined
    ? undefined
    : /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(frontMatter)?.[1]
}

/** One `<engine-version> <asset> <sha256>` row of engine-checksums.txt. */
export interface ChecksumRow {
  readonly version: string
  readonly asset: string
}

/** The non-comment rows of engine-checksums.txt. PURE. */
export const readChecksumRows = (text: string): readonly ChecksumRow[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const [version = '', asset = ''] = line.split(/\s+/)
      return { version, asset }
    })

/** The checksum asset a platform package ships: `impeccable-<platform>`, `.exe` on Windows. */
export const assetFor = (platform: string): readonly string[] => [
  `impeccable-${platform}`,
  `impeccable-${platform}.exe`,
]

// =============================================================================
// Pure detection
// =============================================================================

/** Everything the comparison reads, gathered by the I/O shell. */
export interface ImpeccableFacts {
  readonly pin: string | undefined
  readonly lock: LockFacts
  readonly skillVersion: string | undefined
  readonly engineVersion: string | undefined
  readonly checksumRows: readonly ChecksumRow[]
  /** Repo-relative paths of Impeccable copies that must not exist. */
  readonly forbiddenCopies: readonly string[]
  /** The {@link LICENCE_FILES} that are absent or no longer hold their line. */
  readonly missingLicences: readonly string[]
}

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** Every disagreement between the sources, as one human-readable line each. PURE. */
export const detectImpeccableDrift = (facts: ImpeccableFacts): readonly string[] => {
  const { pin, lock, skillVersion, engineVersion, checksumRows } = facts
  const pinFindings =
    pin === undefined
      ? ['package.json pins no `impeccable` devDependency, yet the skill copy is vendored']
      : EXACT_VERSION.test(pin)
        ? []
        : [`package.json pins \`impeccable\` as "${pin}", a range: pin the exact version`]
  const lockFindings = [
    ...(lock.specifier === pin
      ? []
      : [`bun.lock workspace specifier is "${lock.specifier}", package.json pins "${pin}"`]),
    ...(lock.resolved === pin
      ? []
      : [`bun.lock resolves impeccable@${lock.resolved}, package.json pins "${pin}"`]),
  ]
  const skillFindings =
    skillVersion === pin
      ? []
      : [`${SKILL_DIR}/SKILL.md says version: ${skillVersion}, package.json pins "${pin}"`]
  const engineFindings = [
    ...(engineVersion === undefined ? [`${SKILL_DIR}/scripts/VERSION is missing or empty`] : []),
    ...Object.entries(lock.platformPackages)
      .filter(([, version]) => version !== engineVersion)
      .map(
        ([platform, version]) =>
          `bun.lock resolves @impeccable/cli-${platform}@${version}, the skill's engine is ${engineVersion}`
      ),
    ...Object.entries(lock.optional)
      .filter(([, version]) => version !== engineVersion)
      .map(
        ([platform, version]) =>
          `impeccable@${lock.resolved} asks for @impeccable/cli-${platform}@${version}, the skill's engine is ${engineVersion}`
      ),
    ...Object.keys(lock.optional)
      .filter((platform) => !(platform in lock.platformPackages))
      .map(
        (platform) => `bun.lock lists @impeccable/cli-${platform} as optional but never resolves it`
      ),
    ...checksumRows
      .filter((row) => row.version !== engineVersion)
      .map(
        (row) =>
          `engine-checksums.txt row ${row.asset} is for engine ${row.version}, the skill's engine is ${engineVersion}`
      ),
    ...Object.keys(lock.platformPackages)
      .filter((platform) => !checksumRows.some((row) => assetFor(platform).includes(row.asset)))
      .map(
        (platform) =>
          `engine-checksums.txt has no row for @impeccable/cli-${platform}, so its download is unverifiable`
      ),
  ]
  const copyFindings = facts.forbiddenCopies.map(
    (path) => `${path} is a second Impeccable copy; one copy only (${SKILL_DIR}/), delete it`
  )
  const licenceFindings = facts.missingLicences.map(
    (file) =>
      `${SKILL_DIR}/${file} is missing or is not the upstream text; the copy travels with its licences`
  )
  return [
    ...pinFindings,
    ...lockFindings,
    ...skillFindings,
    ...engineFindings,
    ...copyFindings,
    ...licenceFindings,
  ]
}

/** The verdict, rendered. Never opens with a mark; the printer supplies the word. */
export const formatImpeccableReport = (findings: readonly string[], pin?: string): string =>
  findings.length === 0
    ? `Impeccable ${pin ?? ''} consistent: pin, lockfile, skill copy and engine agree.`
    : [
        `${findings.length} Impeccable version disagreement(s):`,
        ...findings.map((finding) => `  ${finding}`),
        '',
        FIX,
      ].join('\n')

// =============================================================================
// Canaries
// =============================================================================

const CONSISTENT: ImpeccableFacts = {
  pin: '4.8.0',
  lock: {
    specifier: '4.8.0',
    resolved: '4.8.0',
    optional: { 'darwin-arm64': '0.1.18', 'linux-x64': '0.1.18', 'windows-x64': '0.1.18' },
    platformPackages: { 'darwin-arm64': '0.1.18', 'linux-x64': '0.1.18', 'windows-x64': '0.1.18' },
  },
  skillVersion: '4.8.0',
  engineVersion: '0.1.18',
  checksumRows: [
    { version: '0.1.18', asset: 'impeccable-darwin-arm64' },
    { version: '0.1.18', asset: 'impeccable-linux-x64' },
    { version: '0.1.18', asset: 'impeccable-windows-x64.exe' },
  ],
  forbiddenCopies: [],
  missingLicences: [],
}

const CANARIES: readonly Canary<ImpeccableFacts>[] = [
  {
    name: 'a consistent set',
    input: CONSISTENT,
    expect: 'silent',
    why: 'agreement no longer reads as agreement, so this gate fails every green run.',
  },
  {
    name: 'a range pin',
    input: {
      ...CONSISTENT,
      pin: '^4.8.0',
      lock: { ...CONSISTENT.lock, specifier: '^4.8.0' },
    },
    expect: 'flag',
    why: 'a caret pin passes, so `bun update` can move the engine with nothing in review saying so.',
  },
  {
    name: 'the lockfile resolves another version',
    input: { ...CONSISTENT, lock: { ...CONSISTENT.lock, resolved: '4.9.0' } },
    expect: 'flag',
    why: 'a pin the lockfile does not honour reads as consistent.',
  },
  {
    name: 'the skill copy is a release behind',
    input: { ...CONSISTENT, skillVersion: '4.7.0' },
    expect: 'flag',
    why: 'the exact drift this gate exists for (a bumped pin, a stale vendored skill) is invisible.',
  },
  {
    name: 'one platform package on another engine',
    input: {
      ...CONSISTENT,
      lock: {
        ...CONSISTENT.lock,
        platformPackages: { ...CONSISTENT.lock.platformPackages, 'linux-x64': '0.1.19' },
      },
    },
    expect: 'flag',
    why: 'CI (linux-x64) could run a different engine from the one the skill documents.',
  },
  {
    name: 'scripts/VERSION behind the lockfile',
    input: { ...CONSISTENT, engineVersion: '0.1.17' },
    expect: 'flag',
    why: 'the launcher would download and verify an engine the lockfile no longer installs.',
  },
  {
    name: 'a platform with no checksum row',
    input: {
      ...CONSISTENT,
      checksumRows: CONSISTENT.checksumRows.filter((row) => !row.asset.includes('windows')),
    },
    expect: 'flag',
    why: 'a platform whose download the launcher cannot verify passes as covered.',
  },
  {
    name: 'a Copilot copy present',
    input: { ...CONSISTENT, forbiddenCopies: ['.github/skills/impeccable'] },
    expect: 'flag',
    why: 'a second skill copy that nobody refreshes can reappear unnoticed.',
  },
  {
    name: 'a refresh that dropped the licence',
    input: { ...CONSISTENT, missingLicences: ['LICENSE'] },
    expect: 'flag',
    why: 'the copy could be published without the licence it is redistributed under.',
  },
]

const SAMPLE_LOCK = [
  '      "devDependencies": {',
  '        "impeccable": "4.8.0",',
  '      },',
  '    "@impeccable/cli-darwin-arm64": ["@impeccable/cli-darwin-arm64@0.1.18", "", {}, "sha512-x"],',
  '    "impeccable": ["impeccable@4.8.0", "", { "optionalDependencies": { "@impeccable/cli-darwin-arm64": "0.1.18" }, "bin": {} }, "sha512-y"],',
].join('\n')

/**
 * Probes on the READERS, which the comparison canaries cannot reach: a reader
 * that returns nothing makes every set "consistent" in the most vacuous way.
 *
 * @throws {CanaryFailure}
 */
const assertReadersRead = (): void => {
  const lock = readLockFacts(SAMPLE_LOCK)
  if (
    lock.specifier !== '4.8.0' ||
    lock.resolved !== '4.8.0' ||
    lock.optional['darwin-arm64'] !== '0.1.18' ||
    lock.platformPackages['darwin-arm64'] !== '0.1.18'
  ) {
    throw new CanaryFailure(
      `${CHECK} canary FAILED (lock reader): a four-line bun.lock sample read as ` +
        `${JSON.stringify(lock)}. The lockfile reader no longer matches bun.lock's shape.`
    )
  }
  if (readSkillVersion('---\nname: impeccable\nversion: 4.8.0\n---\nbody') !== '4.8.0') {
    throw new CanaryFailure(
      `${CHECK} canary FAILED (skill reader): a SKILL.md front matter's version was not read.`
    )
  }
  const rows = readChecksumRows('# comment\n0.1.18 impeccable-linux-x64 abc\n\n')
  if (rows.length !== 1 || rows[0]?.asset !== 'impeccable-linux-x64') {
    throw new CanaryFailure(
      `${CHECK} canary FAILED (checksum reader): one data row among a comment and a blank ` +
        `line read as ${JSON.stringify(rows)}.`
    )
  }
}

// =============================================================================
// I/O shell
// =============================================================================

const readText = (relativePath: string): string | undefined => {
  const absolute = join(REPO_ROOT, relativePath)
  return existsSync(absolute) ? readFileSync(absolute, 'utf8') : undefined
}

/** Files in the skill copy, the gitignored engine download excluded. */
const countSkillFiles = (): number => {
  const root = join(REPO_ROOT, SKILL_DIR)
  if (!existsSync(root)) return 0
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => {
    if (!entry.isFile()) return false
    const relative = join(entry.parentPath, entry.name).slice(root.length + 1)
    return relative !== SKILL_BIN_DIR && !relative.startsWith(`${SKILL_BIN_DIR}/`)
  }).length
}

/** Impeccable entries in the directories that may hold none. */
export const findForbiddenCopies = (root: string = REPO_ROOT): readonly string[] => {
  const github = FORBIDDEN_COPY_DIRS.flatMap((dir) =>
    existsSync(join(root, dir))
      ? readdirSync(join(root, dir))
          .filter((name) => name.toLowerCase().startsWith('impeccable'))
          .map((name) => `${dir}/${name}`)
      : []
  )
  const claudeAgents =
    ASSERT_CLAUDE_AGENT_COPIES_ABSENT && existsSync(join(root, '.claude/agents'))
      ? readdirSync(join(root, '.claude/agents'))
          .filter((name) => name.startsWith('impeccable-'))
          .map((name) => `.claude/agents/${name}`)
      : []
  return [...github, ...claudeAgents]
}

/** The {@link LICENCE_FILES} of `skillRoot` that are absent or do not hold their line. */
export const findMissingLicences = (
  skillRoot: string = join(REPO_ROOT, SKILL_DIR)
): readonly string[] =>
  Object.entries(LICENCE_FILES)
    .filter(([file, line]) => {
      const path = join(skillRoot, file)
      return !existsSync(path) || !readFileSync(path, 'utf8').includes(line)
    })
    .map(([file]) => file)

export const runImpeccableVersionDrift = (): DriftOutcome => {
  runCanaries(CHECK, CANARIES, (facts) => detectImpeccableDrift(facts).length > 0)
  assertReadersRead()

  const packageJson = JSON.parse(readText('package.json') ?? '{}') as {
    readonly devDependencies?: Readonly<Record<string, string>>
    readonly dependencies?: Readonly<Record<string, string>>
  }
  const pin = packageJson.devDependencies?.impeccable ?? packageJson.dependencies?.impeccable
  const lock = readLockFacts(readText('bun.lock') ?? '')
  const checksumRows = readChecksumRows(readText(`${SKILL_DIR}/scripts/engine-checksums.txt`) ?? '')
  const skillFiles = countSkillFiles()

  assertFloors([
    {
      check: CHECK,
      name: '@impeccable/cli-* package(s) in bun.lock',
      actual: Object.keys(lock.platformPackages).length,
      min: MIN_PLATFORM_PACKAGES,
      why: 'The engine ships per platform; a reading this low means the lockfile reader no longer matches bun.lock, not that platforms were dropped.',
    },
    {
      check: CHECK,
      name: `row(s) in ${SKILL_DIR}/scripts/engine-checksums.txt`,
      actual: checksumRows.length,
      min: MIN_CHECKSUM_ROWS,
      why: 'Every engine download is verified against this file; too few rows means it is missing or truncated.',
    },
    {
      check: CHECK,
      name: `file(s) in ${SKILL_DIR}/`,
      actual: skillFiles,
      min: MIN_SKILL_FILES,
      why: 'The skill copy is the subject of this gate; a handful of files means it is gone or the path is wrong.',
    },
  ])

  const facts: ImpeccableFacts = {
    pin,
    lock,
    skillVersion: readSkillVersion(readText(`${SKILL_DIR}/SKILL.md`) ?? ''),
    engineVersion: readText(`${SKILL_DIR}/scripts/VERSION`)?.trim() || undefined,
    checksumRows,
    forbiddenCopies: findForbiddenCopies(),
    missingLicences: findMissingLicences(),
  }
  const findings = detectImpeccableDrift(facts)

  censusLine(TAG, [
    `impeccable ${pin} with engine ${facts.engineVersion} over ` +
      `${Object.keys(lock.platformPackages).length} platform package(s), ` +
      `${checksumRows.length} checksum row(s) and ${skillFiles} skill file(s), ` +
      `${Object.keys(LICENCE_FILES).length} licence text(s) held`,
    `${canaryCensus(CANARIES)} plus 3 reader probe(s)`,
    `not covered: the skill's BYTES against the package (the installer renders per harness)` +
      (ASSERT_CLAUDE_AGENT_COPIES_ABSENT
        ? ''
        : ', and the .claude/agents/impeccable-*.md copies (staged, ASSERT_CLAUDE_AGENT_COPIES_ABSENT)'),
  ])

  return { ok: findings.length === 0, report: formatImpeccableReport(findings, pin) }
}

const main = (): number => {
  const outcome = runImpeccableVersionDrift()
  if (outcome.ok) {
    console.log(outcome.report)
    return 0
  }
  printStderr(outcome.report)
  return 1
}

if (import.meta.main) {
  process.exit(main())
}
