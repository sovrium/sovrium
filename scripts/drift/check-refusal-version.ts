#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refusal Version Drift: no release carries a warning that promises a refusal
 * for that release or an earlier one.
 *
 * ADR-039 lets a config shape be refused only after a release that warned about
 * it, and the warning names the release that will refuse it. This check
 * compares that version (a `REFUSED_FROM = '<version>'` constant, a "will be
 * refused from <version>" sentence, a manual fragment, the upgrade guide) with
 * the release being cut, so that a binary and its manual never promise a
 * refusal it does not make (DEC-1814).
 *
 * ## What an announcement is
 *
 * A version a user can read as a promise of a refusal, found in:
 *
 *   - the TypeScript under `src/` (tests and generated payloads excluded):
 *     a constant or property named like `REFUSED_FROM`, `REMOVED_IN`,
 *     `removedIn` or `until` whose value is a bare version, and every string,
 *     template or JSX text, read through the TypeScript parser so a COMMENT is
 *     never read (a comment is history or a note, never a user-facing line);
 *   - the Markdown under `src/` (the manual: `*.docs.md`, `src/docs/**`, the
 *     shipped skills), generated files excluded.
 *
 * A sentence announces when it reads "refused from X" (or rejected, in, as
 * of, starting with), "from X it is refused", "until X", "X refuses it" (or
 * rejects, "X, which refuses them", "X will refuse this") or "refusing them in
 * X". "Refused since X" is the past-tense spelling and is not read; "a later
 * release" names no version and cannot be checked.
 *
 * The active voice is read only with a PRONOUN for its object. "0.52.0 refuses
 * it" closes a warning about the shape just described, and two manual lines
 * spelled so were missed when their release moved (DEC-2051). "The thirteen
 * shapes 0.51 refuses" and "0.51 refuses nine shapes" are how the guide titles
 * a refusal already in force, so a noun object stays unread, and so does "0.51
 * said 0.52.0 would refuse these", which reports a promise that moved.
 *
 * ## Which version it compares against: the release being cut
 *
 * `package.json` says the LAST release until the cut's CI job bumps it, so a
 * comparison with it would pass every warning naming the next release right up
 * to the cut, which is the miss. The check computes the next version the way
 * the release does (`analyze()` of `analyze-commits.ts`: the commits since the
 * newest release tag, the highest bump) and compares with the greater of the
 * two. With no releasable commit since the tag, nothing is being cut and the
 * next version is the current one; after a `fix:` only, the patch (a patch
 * never refuses, so "refused from 0.52" still passes); after a `feat:` or a
 * breaking change, the next minor, and every announcement naming it fails from
 * that commit on, while the refusal can still land or move.
 *
 * A clone without the release history (CI's depth-1 lint checkout) cannot
 * compute it: the check then compares with `package.json` alone and SAYS so in
 * its report. The cut's own gate (`bun run quality` on the release manager's
 * full clone) always computes it.
 *
 * ## The upgrade guide's history
 *
 * A `## Upgrading from A to B` (or `to B`) section is the record of release B.
 * When B is an older minor than the release being cut, its lines are history:
 * "warns until 0.51, which refuses it" in the 0.48 section is what 0.48's
 * readers were told, not a promise still pending. Those sections are counted
 * but not judged. The rule is computed from the heading, never listed, and
 * the live carriers of every promise (the warning's text in `src/`, the
 * fragment beside the schema, the newest section) are always judged, so a
 * missed refusal still fails through them.
 *
 * ## Kind
 *
 * ENFORCING against a drain-only baseline
 * (`scripts/baselines/refusal-version-baseline.json`): a manual sentence that
 * states a refusal already in force with the schedule wording ("is refused from
 * 0.46") is listed there until its owner rewords it; `--update-baseline` only
 * ever removes rows.
 */

import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import * as Schema from 'effect/Schema'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  diffAgainstBaseline,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import {
  analyze,
  createRealGitAdapter,
  ReleaseBaselineError,
  type GitAdapter,
} from '../release/analyze-commits'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-refusal-version'

export const BASELINE_PATH = join(
  REPO_ROOT,
  'scripts',
  'baselines',
  'refusal-version-baseline.json'
)
const UPDATE_COMMAND = `bun run scripts/drift/check-refusal-version.ts ${BASELINE_UPDATE_FLAG}`

// ─── Versions ─────────────────────────────────────────────────────

export type Version = readonly [number, number, number]

const VERSION = String.raw`v?(\d+\.\d+(?:\.\d+)?)`
const BARE_VERSION = /^v?\d+\.\d+(?:\.\d+)?$/

export const parseVersion = (text: string): Version => {
  const [major = 0, minor = 0, patch = 0] = text.replace(/^v/, '').split('.').map(Number)
  return [major, minor, patch]
}

export const compareVersions = (a: Version, b: Version): number =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

export const formatVersion = (version: Version): string => version.join('.')

/** Whether `version` is an older MINOR line than `release` (0.49.x before 0.51.0). */
const olderMinor = (version: Version, release: Version): boolean =>
  version[0] < release[0] || (version[0] === release[0] && version[1] < release[1])

// ─── Announcements ────────────────────────────────────────────────

export interface Announcement {
  /** Repository-relative POSIX path. */
  readonly file: string
  readonly line: number
  /** The version as written. */
  readonly version: string
  /** The words that announce it, as written. */
  readonly phrase: string
  readonly form: 'constant' | 'sentence'
  /** In an upgrade-guide section of an older release: counted, not judged. */
  readonly history: boolean
}

/** What the active voice must refuse to be a promise: the shape the sentence just described. */
const PRONOUN = '(?:it|them|this|these|those)'

/** The sentence grammar. Each captures the version in group 1. */
const SENTENCE_PATTERNS: readonly RegExp[] = [
  new RegExp(
    String.raw`\b(?:refused|rejected)\s+(?:from|in|as\s+of|starting(?:\s+(?:with|at|in))?)\s+${VERSION}\b`,
    'gi'
  ),
  new RegExp(
    String.raw`\bfrom\s+${VERSION}\b,?\s+(?:on,?\s+)?(?:[a-z]+\s+){0,3}(?:is|are|will\s+be|gets?)\s+(?:refused|rejected)\b`,
    'gi'
  ),
  new RegExp(String.raw`\buntil\s+${VERSION}\b`, 'gi'),
  new RegExp(
    String.raw`\b${VERSION},?\s+(?:which\s+|that\s+)?(?:will\s+)?(?:refuses?|rejects?)\s+${PRONOUN}\b`,
    'gi'
  ),
  new RegExp(
    String.raw`\b(?:refus(?:es?|ing)|reject(?:s|ing)?)\s+${PRONOUN}\s+(?:from|in|as\s+of|starting(?:\s+(?:with|at|in))?)\s+${VERSION}\b`,
    'gi'
  ),
]

/** Every announcing phrase in one piece of text, each version span once. */
export const sentenceAnnouncements = (
  text: string
): readonly { readonly version: string; readonly phrase: string }[] => {
  const seen = new Set<number>()
  return SENTENCE_PATTERNS.flatMap((pattern) =>
    [...text.matchAll(pattern)].flatMap((match) => {
      const version = match[1] ?? ''
      const at = (match.index ?? 0) + match[0].indexOf(version)
      if (seen.has(at)) return []
      seen.add(at)
      return [{ version, phrase: match[0].replace(/\s+/g, ' ') }]
    })
  )
}

/** A constant or property whose name says it holds the refusing release. */
const CONSTANT_NAME = /^(?:refused?_?(?:from|in)|removed_?in|until)(?:_?version)?$/i

/** Cheap pre-filter: a file with neither a version nor an announcing word is never parsed. */
const MAY_ANNOUNCE = /refus|reject|until|removed_?in/i
const HAS_VERSION = /\d+\.\d+/

const nameText = (name: ts.Node): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined

/** The announcements of one TypeScript source, comments never read. */
export const announcementsInTypeScript = (file: string, text: string): readonly Announcement[] => {
  if (!HAS_VERSION.test(text) || !MAY_ANNOUNCE.test(text)) return []
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const found: Announcement[] = []
  const lineOf = (node: ts.Node): number =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
  const sentences = (node: ts.Node, value: string): void => {
    for (const { version, phrase } of sentenceAnnouncements(value)) {
      found.push({ file, line: lineOf(node), version, phrase, form: 'sentence', history: false })
    }
  }
  const visit = (node: ts.Node): void => {
    if (
      (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) &&
      node.initializer !== undefined &&
      (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))
    ) {
      const name = nameText(node.name)
      const value = node.initializer.text
      if (name !== undefined && CONSTANT_NAME.test(name) && BARE_VERSION.test(value)) {
        found.push({
          file,
          line: lineOf(node),
          version: value,
          phrase: `${name} = '${value}'`,
          form: 'constant',
          history: false,
        })
      }
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      sentences(node, node.text)
    } else if (ts.isTemplateExpression(node)) {
      sentences(
        node,
        node.head.text + node.templateSpans.map((span) => `\${…}${span.literal.text}`).join('')
      )
    } else if (ts.isJsxText(node)) {
      sentences(node, node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** `## Upgrading from 0.48 to 0.49`, `## Upgrading to 0.50.1`: the release a section records. */
const UPGRADE_HEADING = /^##\s+Upgrading\s+(?:from\s+v?\S+\s+)?to\s+v?(\d+\.\d+(?:\.\d+)?)/i

/** The announcements of one Markdown page; a section of an older release is history. */
export const announcementsInMarkdown = (
  file: string,
  text: string,
  release: Version
): readonly Announcement[] => {
  let fenced = false
  let section: Version | undefined
  return text.split('\n').flatMap((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    if (!fenced && /^#{1,2}\s/.test(line)) {
      const heading = UPGRADE_HEADING.exec(line)
      section = heading?.[1] === undefined ? undefined : parseVersion(heading[1])
    }
    const history = section !== undefined && olderMinor(section, release)
    return sentenceAnnouncements(line).map(({ version, phrase }) => ({
      file,
      line: index + 1,
      version,
      phrase,
      form: 'sentence' as const,
      history,
    }))
  })
}

/** Due: a judged announcement naming the release being cut or an earlier one. */
export const isDue = (announcement: Announcement, release: Version): boolean =>
  !announcement.history && compareVersions(parseVersion(announcement.version), release) <= 0

/** The baseline key: file and phrase, never a line number a reflow would move. */
export const baselineKey = (announcement: Announcement): string =>
  `${announcement.file} :: ${announcement.phrase}`

// ─── Canaries ─────────────────────────────────────────────────────

interface CanaryInput {
  readonly kind: 'ts' | 'md'
  readonly text: string
  readonly release: string
}

const classify = ({ kind, text, release }: CanaryInput): boolean => {
  const cut = parseVersion(release)
  const found =
    kind === 'ts'
      ? announcementsInTypeScript('canary.ts', text)
      : announcementsInMarkdown('canary.md', text, cut)
  return found.some((announcement) => isDue(announcement, cut))
}

export const CANARIES: readonly Canary<CanaryInput>[] = [
  {
    name: 'the 0.50.0 constant',
    input: { kind: 'ts', text: "const REFUSED_FROM = '0.50.0'\n", release: '0.50.0' },
    expect: 'flag',
    why: 'the constant form of the 0.50.0 miss passes, so a warning built on it ships again',
  },
  {
    name: 'a removedIn property',
    input: { kind: 'ts', text: "export const X = [{ removedIn: '0.50' }]\n", release: '0.50.0' },
    expect: 'flag',
    why: 'the DEPRECATED_KEYS shape is no longer read, so a key past its removal keeps warning',
  },
  {
    name: 'a warning sentence',
    input: {
      kind: 'ts',
      text: 'const m = `${s} This combination will be refused from 0.50.0.`\n',
      release: '0.50.0',
    },
    expect: 'flag',
    why: 'a template-literal warning is no longer read, which is where most warnings live',
  },
  {
    name: 'a manual sentence after the version',
    input: {
      kind: 'md',
      text: '- It starts with a warning; from 0.51.0 it is refused.\n',
      release: '0.51.0',
    },
    expect: 'flag',
    why: 'the "from X it is refused" spelling of the manual is no longer read',
  },
  {
    name: 'until, in the newest section',
    input: {
      kind: 'md',
      text: '## Upgrading from 0.50 to 0.51\n\n- It warns until 0.51, which refuses it.\n',
      release: '0.51.0',
    },
    expect: 'flag',
    why: 'the section of the release being cut is treated as history, so its promises go unjudged',
  },
  {
    name: 'the release that refuses it',
    input: {
      kind: 'md',
      text: '- `sovrium validate` warns; 0.52.0 refuses it. Use another name.\n',
      release: '0.52.0',
    },
    expect: 'flag',
    why: 'the active voice is no longer read, so a manual line promises a refusal its release lacks',
  },
  {
    name: 'a refusal in force, titled',
    input: {
      kind: 'md',
      text: '> The thirteen config shapes Sovrium 0.51 refuses, each with the fix.\n',
      release: '0.52.0',
    },
    expect: 'silent',
    why: "the guide's titles are read as promises, so every cut fails on pages that are right",
  },
  {
    name: 'a later release',
    input: { kind: 'ts', text: "const m = 'it is refused from 0.52.0.'\n", release: '0.51.0' },
    expect: 'silent',
    why: 'a promise for a later release fails, so no release can announce anything',
  },
  {
    name: 'an older section',
    input: {
      kind: 'md',
      text: '## Upgrading from 0.48 to 0.49\n\n- It warns until 0.51, which refuses it.\n',
      release: '0.51.0',
    },
    expect: 'silent',
    why: "the guide's history is judged as pending, so every cut fails on lines nobody may rewrite",
  },
  {
    name: 'a comment',
    input: {
      kind: 'ts',
      text: '// deprecated in 0.40, refused from 0.41\nconst a = 1\n',
      release: '0.51.0',
    },
    expect: 'silent',
    why: "comments are read as user-facing text, and the removed-key tables' history fails",
  },
  {
    name: 'the past tense',
    input: { kind: 'md', text: 'This shape has been refused since 0.46.\n', release: '0.51.0' },
    expect: 'silent',
    why: 'the spelling a fulfilled refusal is meant to use is flagged, so no line can comply',
  },
  {
    name: 'a template until',
    input: { kind: 'ts', text: "const p = { until: '{{atTen.instant}}' }\n", release: '0.51.0' },
    expect: 'silent',
    why: 'an automation `until` value is read as a version, so a template config fails the gate',
  },
]

// ─── The release being cut ────────────────────────────────────────

export interface ReleaseUnderCut {
  readonly version: Version
  /** How it was obtained, for the report. */
  readonly basis: string
}

const packageVersion = (root: string): string =>
  (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { readonly version: string })
    .version

/** The greater of `package.json` and the version `analyze()` computes for the next cut. */
export const resolveRelease = async (
  git: GitAdapter,
  current: string
): Promise<ReleaseUnderCut> => {
  const result = await analyze(git).catch((error: unknown) => {
    if (error instanceof ReleaseBaselineError) return error
    throw error
  })
  if (result instanceof ReleaseBaselineError) {
    return {
      version: parseVersion(current),
      basis:
        `package.json ${current} only: no release history in this checkout ` +
        `(${result.message.split('\n')[0]}); the cut's full-clone run computes the next version`,
    }
  }
  const next = result.newVersion ?? current
  const version = [parseVersion(current), parseVersion(next)].reduce((a, b) =>
    compareVersions(a, b) >= 0 ? a : b
  )
  return {
    version,
    basis:
      result.newVersion === null
        ? `${current}: no releasable commit since ${result.baselineRef ?? 'the first commit'}`
        : `${next}: the ${result.bump === 'major' ? 'breaking' : result.bump} bump of ${result.commitCount} commit(s) since ` +
          `${result.baselineRef ?? 'the first commit'} (package.json says ${current})`,
  }
}

// ─── The scan ─────────────────────────────────────────────────────

/**
 * Floors on the walk and on the grammars. The walk and the guide's history only
 * grow (the notes are one `upgrade-*.md` page per release, none is deleted, and
 * a later release turns more lines into history), so a reading below is a walk
 * that lost its root or a grammar that stopped matching. The PENDING
 * announcements are not floored: they reach zero whenever nothing is in flight.
 */
export const FLOORS = {
  typeScriptFiles: 6000,
  markdownFiles: 600,
  historyAnnouncements: 5,
  upgradeSections: 12,
} as const

const BaselineSchema = Schema.Array(Schema.String)

const posix = (root: string, path: string): string => relative(root, path).split(sep).join('/')

const isGenerated = (path: string): boolean => /\.generated\.[a-z]+$/.test(path)

export interface RunOptions {
  /** The tree to read; the repository by default (a replay passes an extracted tag). */
  readonly root?: string
  /** The release being cut; computed when absent. */
  readonly release?: ReleaseUnderCut
  /** The baselined keys; the committed baseline when absent. */
  readonly baseline?: readonly string[]
  readonly argv?: readonly string[]
  /** Skip the floors (a replay of an older, smaller tree). */
  readonly floors?: boolean
}

export const runRefusalVersionDrift = async (options: RunOptions = {}): Promise<DriftOutcome> => {
  runCanaries(CHECK, CANARIES, classify)

  const root = options.root ?? REPO_ROOT
  const current = packageVersion(root)
  const release = options.release ?? (await resolveRelease(createRealGitAdapter(root), current))
  const src = join(root, 'src')

  const typeScriptFiles = walkSync({
    root: src,
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
    filter: (path) => !isGenerated(path),
  })
  const markdownFiles = walkSync({
    root: src,
    extensions: ['.md'],
    filter: (path) => !isGenerated(path),
  })

  const announcements = [
    ...typeScriptFiles.flatMap((path) =>
      announcementsInTypeScript(posix(root, path), readFileSync(path, 'utf8'))
    ),
    ...markdownFiles.flatMap((path) =>
      announcementsInMarkdown(posix(root, path), readFileSync(path, 'utf8'), release.version)
    ),
  ]
  const upgradeSections = markdownFiles
    .map((path) => readFileSync(path, 'utf8'))
    .flatMap((text) => text.split('\n').filter((line) => UPGRADE_HEADING.test(line))).length

  const history = announcements.filter((a) => a.history).length
  if (options.floors !== false) {
    const floor = (name: string, actual: number, min: number, why: string) => ({
      check: CHECK,
      name,
      actual,
      min,
      why,
    })
    assertFloors([
      floor(
        'TypeScript file(s) under src/',
        typeScriptFiles.length,
        FLOORS.typeScriptFiles,
        'The walk lost its root, so no warning source was read.'
      ),
      floor(
        'Markdown file(s) under src/',
        markdownFiles.length,
        FLOORS.markdownFiles,
        'The walk lost the manual, so no fragment or guide was read.'
      ),
      floor(
        'announcement(s) in older upgrade sections',
        history,
        FLOORS.historyAnnouncements,
        "The guide's history only grows, so a low reading is a grammar or a heading rule that stopped matching."
      ),
      floor(
        'upgrade-guide section(s)',
        upgradeSections,
        FLOORS.upgradeSections,
        'The heading rule stopped matching, so every section would be judged or none.'
      ),
    ])
  }

  const due = announcements.filter((announcement) => isDue(announcement, release.version))
  const constants = announcements.filter((a) => a.form === 'constant').length
  const baseline =
    options.baseline ??
    readBaseline(BASELINE_PATH, BaselineSchema, { check: CHECK, updateCommand: UPDATE_COMMAND })
  const { added, removed } = diffAgainstBaseline(new Set(due.map(baselineKey)), baseline)

  if (options.root === undefined && baselineUpdateRequested(options.argv ?? [])) {
    // Drain only: a row leaves when its line is reworded, none is ever added.
    writeBaseline(
      BASELINE_PATH,
      baseline.filter((key) => !removed.includes(key))
    )
  }

  censusLine('refusal-version', [
    `release being cut ${formatVersion(release.version)} (${release.basis})`,
    `${typeScriptFiles.length} TypeScript and ${markdownFiles.length} Markdown file(s) under src/`,
    `${announcements.length} announcement(s) (${constants} constant(s)), ${history} in ` +
      `${upgradeSections} upgrade section(s) of which the older are history`,
    `${due.length} due, ${baseline.length} baselined`,
    canaryCensus(CANARIES),
    'not covered: comments, a promise naming no version ("a later release"), JSON and YAML ' +
      'under src/, the generated payloads (read through their sources)',
  ])

  const releaseLine = `the release being cut is ${formatVersion(release.version)} (${release.basis})`
  if (added.length === 0) {
    return {
      ok: true,
      report:
        `Refusal Version Drift — no announcement names ${formatVersion(release.version)} or an ` +
        `earlier release; ${releaseLine}.` +
        (removed.length > 0
          ? `\n${removed.length} baselined row(s) are gone: run \`${UPDATE_COMMAND}\` to drain them.`
          : ''),
    }
  }
  const failing = due.filter((announcement) => added.includes(baselineKey(announcement)))
  return {
    ok: false,
    report: [
      `Refusal Version Drift — ${failing.length} announcement(s) promise a refusal for the ` +
        `release being cut or an earlier one; ${releaseLine}:`,
      ...failing.map((a) => `  ${a.file}:${a.line}  "${a.phrase}"`),
      'Land the refusal (its sentence then names no version, DEC-1814 point 2), or move the ' +
        "promise to a later release in the warning, its fragment and the guide's newest section.",
      'A line stating a refusal already in force: write "refused since X", not "refused from X".',
    ].join('\n'),
  }
}

if (import.meta.main) {
  try {
    const outcome = await runRefusalVersionDrift({ argv: process.argv.slice(2) })
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(outcome.report)
  } catch (error: unknown) {
    printStderr(`${CHECK} failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(2)
  }
}
