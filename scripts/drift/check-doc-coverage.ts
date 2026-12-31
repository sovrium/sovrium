/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Doc File Presence — every documented feature has a fragment, and every
 * fragment documents a feature (ADR-035).
 *
 * ## Two questions, two mechanisms, and only one of them gates
 *
 * **1. The DECLARED set, enforcing, reconciled in BOTH directions.**
 * {@link DOC_BEARING_DIRECTORIES} names the directories that must hold a
 * `*.docs.md`. A listed directory without one fails; a fragment in a directory
 * the list does not name fails too. The second half is the one worth arguing
 * for: without it the list is a floor rather than a map, a fragment can be
 * written anywhere, and the tree stops being derivable from the declaration —
 * which is exactly the property ADR-035 bought with the placement rule.
 *
 * **2. The CENSUS, ENFORCING, behind a RATCHET.** The full target set — every schema-property
 * directory, every component category and `data/` type, every field category, the
 * `component-types/` root, the CLI verbs, and the two `configuration` directories — must be
 * covered ({@link CENSUS_ENFORCING}, ADR-035 A5.3): a new target with no fragment fails the
 * build. The census prints covered/total on every run.
 *
 * The ratchet is a second line of defence: the covered count may not go DOWN,
 * against `scripts/baselines/doc-coverage-baseline.json`.
 *
 * ## What a fragment has to BE
 *
 * A file whose whole content is its own heading is a fragment by name and an
 * empty article to a reader, and it would satisfy a presence check perfectly.
 * So presence is not enough: {@link MIN_PROSE_BYTES} of actual prose is
 * required, counting neither headings, nor `sovrium:options` directives, nor
 * fenced code, nor table rows — the four things a fragment can be made
 * entirely of while saying nothing.
 *
 * ## Floors, and what they may not be put on
 *
 * The floors are on the DENOMINATOR and on the bytes read, never on the
 * findings. A floor on findings goes red the day the backlog is drained, which
 * is the one day a gate must not fail. See `scripts/lib/drift-types.ts`.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-doc-coverage.ts` (standalone)
 *   - `bun run quality` → `check-drift.ts` (skip with `--skip-doc-coverage`)
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { runCanaries } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { extractDispatchCommands } from './check-docs-cli-commands'
import type { DriftOutcome } from '../lib/drift-types'

/**
 * Whether a CENSUS shortfall fails the build. An uncovered target is a failure,
 * not a report line (ADR-035 A5.3).
 */
export const CENSUS_ENFORCING = true

/** The baseline the census ratchets against. */
const BASELINE_PATH = 'scripts/baselines/doc-coverage-baseline.json'

/**
 * Prose bytes a fragment must carry beyond its own scaffolding.
 *
 * 200 is roughly two sentences. Set from what the shortest committed fragment
 * carries with room below it, so ordinary brevity never trips it and a
 * heading-plus-directive stub does.
 */
export const MIN_PROSE_BYTES = 200

const APP_MODELS = 'src/domain/models/app'
const COMPONENT_TYPES = `${APP_MODELS}/pages/components/component-types`
const FIELD_TYPES = `${APP_MODELS}/tables/fields/field-types`

/**
 * The directories that MUST hold a `*.docs.md`, and the only ones that may.
 *
 * Grows with the manual. The list is DECLARED rather than derived
 * because derivation would make the gate agree with the tree by construction:
 * a directory that quietly stopped being documented would quietly leave the
 * denominator, and the check would report a clean sweep over a smaller corpus.
 *
 * `src/infrastructure/**` and `src/domain/kernel/**` are never in this list.
 * They are implementation, and the manual documents the CONFIG SURFACE — with
 * the two exceptions the census below admits by name, for the `configuration`
 * articles, which are about how a config file is found and parsed rather than
 * about a module.
 */
export const DOC_BEARING_DIRECTORIES: readonly string[] = [
  // The root: `schema-overview` and `app-metadata`, the two articles that are
  // about the config file as a whole rather than about one of its properties.
  APP_MODELS,
  `${APP_MODELS}/assets`,
  // The "Built with Sovrium" badge: a root property with a union shape and
  // placement rules of its own, so it has its own article rather than a
  // section of `app-metadata`.
  `${APP_MODELS}/badge`,
  // The root `app.components` templates. The `template-inputs` article sits
  // beside the `inputs` key it documents; the `reusable-components` article
  // stays in `component-types/custom/` with `customHTML`.
  `${APP_MODELS}/components`,
  `${APP_MODELS}/decisions`,
  // ONE row for the twelve theming articles. `design` is a single property
  // with sixteen members, so its fragments are sub-fragments named after the
  // article rather than one file per directory — the split follows the
  // reading, and the tree has nowhere to put it.
  `${APP_MODELS}/design`,
  `${APP_MODELS}/glossary`,
  `${APP_MODELS}/languages`,
  `${APP_MODELS}/links`,
  `${APP_MODELS}/llms`,
  `${APP_MODELS}/notifications`,
  // The root `palette` property and the `command` component that replaces
  // the palette it appends: the `command-palette` article.
  `${APP_MODELS}/palette`,
  // ONE row for the pages articles, on the same argument as `design` above:
  // `pages` is a single property whose members split several ways a reader
  // cares about, so its fragments are named after the article. It also holds
  // the two `interactions` / `interactivity-scripts` fragments the published
  // corpus filed under theming — they document `pages[]`, not `design`.
  `${APP_MODELS}/pages`,
  // The page-action slots shared by every control (`onSuccess`, `onError`):
  // `action-allow-origins`, the one article about a slot rather than a type.
  `${APP_MODELS}/pages/components`,
  // The root `sharedFolders` property: the folders outside the app it may
  // read, and what each command does with their files.
  `${APP_MODELS}/shared-folders`,
  // The root `install` property: the web app manifest and the offline shell.
  `${APP_MODELS}/install`,
  // The root `consent` property: the consent banner and the purposes a page
  // script waits for.
  `${APP_MODELS}/consent`,
  // The root `postgres` property: the PostgreSQL-only objects (extensions,
  // types, column types, access methods) — the "PostgreSQL Objects" article.
  `${APP_MODELS}/postgres`,
  // The root `readModels` property: declared reads across tables and the code
  // bridge, the "Read models" article.
  `${APP_MODELS}/read-models`,
  `${APP_MODELS}/redirects`,
  // The root `signatures` property: native e-signature requests.
  `${APP_MODELS}/signatures`,
  // The root `systemSources` catalogue. Its article reads as part of the
  // `pages` section — a reader meets it while binding a component — but the
  // fragment sits beside the schema, which is what the placement rule decides.
  `${APP_MODELS}/system-sources`,
  // The field-type overview sits at the category ROOT, beside the nine
  // categories it introduces.
  FIELD_TYPES,
  `${FIELD_TYPES}/ai`,
  `${FIELD_TYPES}/date-time`,
  `${FIELD_TYPES}/media`,
  `${FIELD_TYPES}/numeric`,
  `${FIELD_TYPES}/relational`,
  `${FIELD_TYPES}/selection`,
  `${FIELD_TYPES}/text`,
  `${FIELD_TYPES}/user`,
  // The component-model root: `components-overview`, the article about the tree
  // and the category map rather than about any one category.
  COMPONENT_TYPES,
  `${COMPONENT_TYPES}/ai`,
  `${COMPONENT_TYPES}/content`,
  `${COMPONENT_TYPES}/custom`,
  // The `data/` category root, for the one data type that is a single file
  // there rather than a directory of its own: `questionnaire`, whose schema,
  // validation and fragment sit side by side. Its siblings below each own a
  // subdirectory, so their fragments live one level down.
  `${COMPONENT_TYPES}/data`,
  `${COMPONENT_TYPES}/data/calendar`,
  `${COMPONENT_TYPES}/data/chart`,
  `${COMPONENT_TYPES}/data/form`,
  `${COMPONENT_TYPES}/data/gallery`,
  `${COMPONENT_TYPES}/data/graph`,
  `${COMPONENT_TYPES}/data/kanban`,
  `${COMPONENT_TYPES}/data/kpi`,
  `${COMPONENT_TYPES}/data/list`,
  `${COMPONENT_TYPES}/data/map`,
  `${COMPONENT_TYPES}/data/matrix`,
  `${COMPONENT_TYPES}/data/spreadsheet`,
  `${COMPONENT_TYPES}/data/table`,
  `${COMPONENT_TYPES}/data/tree`,
  `${COMPONENT_TYPES}/display`,
  `${COMPONENT_TYPES}/feedback`,
  `${COMPONENT_TYPES}/form-controls`,
  `${COMPONENT_TYPES}/interactive`,
  `${COMPONENT_TYPES}/layout`,
  `${COMPONENT_TYPES}/modules`,
  `${COMPONENT_TYPES}/navigation`,
  `${COMPONENT_TYPES}/overlays`,
  `${COMPONENT_TYPES}/specialty`,
  `${COMPONENT_TYPES}/structural`,
  // The CLI. One row for nine article-shaped fragments: the verbs are covered
  // by NAME in the census below, not by a file each, so this row exists to
  // make the directory a legal home rather than to count anything.
  'src/cli/commands',
  // `init`'s private helpers, with the two fragments documenting the
  // bundle and URL forks of the verb beside the code they describe.
  'src/cli/commands/init',
  // The advanced field types: formula, count, autonumber, button, and the five
  // structured value types. Four articles, because 122 stories over two was
  // past the point where a behaviour block reads as a description.
  `${FIELD_TYPES}/advanced`,
  // The tables tree. The root holds the overview, permissions and validation;
  // each of the three subdirectories documents the shape it declares.
  `${APP_MODELS}/tables`,
  `${APP_MODELS}/tables/foreign-keys`,
  `${APP_MODELS}/tables/views`,
  `${APP_MODELS}/tables/webhooks`,
  // The automation tree: the workflow itself, its nine triggers, and the
  // action families. Per ADR-034 the two subdirectories are the unit, not the
  // twenty-three per-family directories under `actions/`.
  `${APP_MODELS}/automations`,
  `${APP_MODELS}/automations/actions`,
  `${APP_MODELS}/automations/trigger`,
  // Three blocks an automation reaches for, each its own property directory:
  // the reusable action templates, the stored credentials, the declared
  // environment variables.
  `${APP_MODELS}/actions`,
  `${APP_MODELS}/connections`,
  `${APP_MODELS}/env`,
  `${APP_MODELS}/forms`,
  `${APP_MODELS}/auth`,
  `${APP_MODELS}/agents`,
  `${APP_MODELS}/buckets`,
  // The two properties whose articles read as "admin" ones and are not. `admin`
  // is the boolean that decides whether the console is served; `analytics` is
  // the property, its event model and its endpoints. Both were in the census
  // denominator and in neither the declared list nor the corpus, which is the
  // census doing its job: it names a property with no article, and this is the
  // article arriving.
  `${APP_MODELS}/admin`,
  `${APP_MODELS}/analytics`,
  // Class B: the articles whose subject is a ROUTE rather than a config
  // property. They sit beside the handlers they describe — records, the MCP
  // protocol surface, and the generated OpenAPI documents — because that is
  // the narrowest thing each one is true of.
  'src/presentation/api/tables',
  'src/presentation/api/mcp',
  'src/presentation/api/openapi',
  // The `configuration` articles. The first two are the directories the
  // census below already admits by name; the CLI directory holds the ones
  // about the environment a command reads and the files it is handed.
  'src/domain/kernel/config-parsing',
  'src/infrastructure/config',
  // The operator console, as the config it now is. TWO page groups rather than
  // five, because only two of the five `admin` articles have the console for
  // their subject: the console's own surface (every page it serves, its
  // sign-in, its read API) and the eight routes of its design-system section.
  // The other three document the `admin` key, the `analytics` key and
  // `GET /api/activity`, and each sits beside the thing it is true of — which
  // for the first two is a schema-property directory this list already reaches
  // through `APP_MODELS`.
  'src/admin/config/pages',
  'src/admin/config/pages/design-system',
]

/** One directory the census asks about, and why it is in the denominator. */
export interface CoverageTarget {
  /** `src/`-relative directory, or `cli:<verb>` for a dispatch key. */
  readonly id: string
  readonly group: string
}

/** One finding. */
export interface CoverageFinding {
  readonly rule: 'missing-fragment' | 'undeclared-fragment' | 'fragment-without-prose'
  readonly path: string
  readonly detail: string
}

/** What one run measured. */
export interface CoverageCensus {
  readonly declared: number
  readonly fragments: number
  readonly bytesRead: number
  readonly targets: readonly CoverageTarget[]
  readonly covered: readonly string[]
  readonly findings: readonly CoverageFinding[]
}

/** Every `*.docs.md` under `src/`, as repo-relative POSIX paths. */
export const collectFragments = (root: string): readonly string[] =>
  walkSync({ root: join(root, 'src'), extensions: ['.md'] })
    .map((absolute) => relative(root, absolute).split(sep).join('/'))
    .filter((path) => path.endsWith('.docs.md'))
    .toSorted((a, b) => a.localeCompare(b))

/**
 * The prose bytes of a fragment: everything that is not scaffolding.
 *
 * Headings, `sovrium:options` directives, fenced code and table rows are all
 * removed, because a fragment made entirely of them documents nothing while
 * satisfying every presence check. Exported so the canaries drive the real
 * function rather than a copy of it.
 */
export const proseBytesOf = (markdown: string): number => {
  const lines = markdown.split('\n')
  const { bytes } = lines.reduce<{ readonly inFence: boolean; readonly bytes: number }>(
    (state, line) => {
      const trimmed = line.trim()
      if (trimmed.startsWith('```')) return { inFence: !state.inFence, bytes: state.bytes }
      if (state.inFence) return state
      const scaffolding =
        trimmed.length === 0 ||
        trimmed.startsWith('#') ||
        trimmed.startsWith('<!--') ||
        trimmed.startsWith('|') ||
        trimmed.startsWith('>')
      return scaffolding ? state : { inFence: false, bytes: state.bytes + trimmed.length }
    },
    { inFence: false, bytes: 0 }
  )
  return bytes
}

/**
 * The full census denominator, derived from the tree.
 *
 * Derived here and DECLARED above, deliberately: the census is a map of what
 * the manual could cover and is allowed to track the tree, while the enforcing
 * list is a promise and must not.
 */
export const coverageTargets = (root: string): readonly CoverageTarget[] => {
  const dirsUnder = (relativeDir: string): readonly string[] => {
    const absolute = join(root, relativeDir)
    if (!existsSync(absolute)) return []
    return [
      ...new Set(
        walkSync({ root: absolute, extensions: ['.ts'] })
          .map((file) => relative(absolute, file).split(sep).join('/'))
          .flatMap((file) => {
            const head = file.split('/')[0]
            return head === undefined || !file.includes('/') ? [] : [head]
          })
      ),
    ].toSorted((a, b) => a.localeCompare(b))
  }

  const cliVerbs = ((): readonly string[] => {
    const index = join(root, 'src/cli/index.ts')
    if (!existsSync(index)) return []
    return extractDispatchCommands(readFileSync(index, 'utf8')).commands
  })()

  return [
    ...dirsUnder(APP_MODELS).map((name) => ({
      id: `${APP_MODELS}/${name}`,
      group: 'schema property',
    })),
    { id: COMPONENT_TYPES, group: 'component-types root' },
    ...dirsUnder(COMPONENT_TYPES).map((name) => ({
      id: `${COMPONENT_TYPES}/${name}`,
      group: 'component category',
    })),
    ...dirsUnder(`${COMPONENT_TYPES}/data`).map((name) => ({
      id: `${COMPONENT_TYPES}/data/${name}`,
      group: 'data component type',
    })),
    ...dirsUnder(FIELD_TYPES).map((name) => ({
      id: `${FIELD_TYPES}/${name}`,
      group: 'field category',
    })),
    // The two `configuration` articles are about how a config file is FOUND and
    // PARSED, so their owning directories are infrastructure and kernel — the
    // only two admitted, by name, from trees the manual otherwise never covers.
    { id: 'src/infrastructure/config', group: 'configuration' },
    { id: 'src/domain/kernel/config-parsing', group: 'configuration' },
    // A CLI verb is covered when some fragment NAMES it, rather than when a
    // directory holds a file: the eight `cli-api` articles are article-shaped,
    // not verb-shaped, so a per-verb file would split prose no reader wants
    // split. The rule is coverage of the vocabulary, not of the tree.
    ...cliVerbs.map((verb) => ({ id: `cli:${verb}`, group: 'cli verb' })),
  ]
}

/** Take the census over a real tree. */
export const takeCoverageCensus = (root: string): CoverageCensus => {
  const fragments = collectFragments(root)
  const bodies = new Map(
    fragments.map((path) => [path, readFileSync(join(root, path), 'utf8')] as const)
  )
  const fragmentDirs = new Set(fragments.map((path) => path.slice(0, path.lastIndexOf('/'))))
  const allProse = [...bodies.values()].join('\n')

  const missing = DOC_BEARING_DIRECTORIES.filter((dir) => !fragmentDirs.has(dir)).map(
    (dir): CoverageFinding => ({
      rule: 'missing-fragment',
      path: dir,
      detail:
        'declared doc-bearing, holds no `*.docs.md`. Write the fragment, or remove the row ' +
        'from DOC_BEARING_DIRECTORIES and say in the commit why the feature needs no article.',
    })
  )

  const declared = new Set(DOC_BEARING_DIRECTORIES)
  const undeclared = fragments
    .filter((path) => !declared.has(path.slice(0, path.lastIndexOf('/'))))
    .map((path): CoverageFinding => ({
      rule: 'undeclared-fragment',
      path,
      detail:
        'a fragment in a directory DOC_BEARING_DIRECTORIES does not name. Add the directory ' +
        'to the list, or move the prose to the feature it is true of.',
    }))

  const thin = fragments.flatMap((path): readonly CoverageFinding[] => {
    const bytes = proseBytesOf(bodies.get(path) ?? '')
    return bytes >= MIN_PROSE_BYTES
      ? []
      : [
          {
            rule: 'fragment-without-prose',
            path,
            detail:
              `${bytes} prose byte(s), under ${MIN_PROSE_BYTES}. Headings, option directives, ` +
              'fences and table rows do not count — a fragment made of them documents nothing ' +
              'while satisfying every presence check.',
          },
        ]
  })

  const targets = coverageTargets(root)
  const covered = targets
    .filter((target) =>
      target.id.startsWith('cli:')
        ? allProse.includes(`sovrium ${target.id.slice(4)}`)
        : fragmentDirs.has(target.id)
    )
    .map((target) => target.id)

  return {
    declared: DOC_BEARING_DIRECTORIES.length,
    fragments: fragments.length,
    bytesRead: [...bodies.values()].reduce((total, body) => total + body.length, 0),
    targets,
    covered,
    findings: [...missing, ...undeclared, ...thin],
  }
}

// =============================================================================
// The ratchet
// =============================================================================

/** The committed baseline shape. */
export interface CoverageBaseline {
  readonly covered: number
  readonly total: number
  readonly note: string
}

const readBaseline = (root: string): CoverageBaseline | undefined => {
  const path = join(root, BASELINE_PATH)
  if (!existsSync(path)) return undefined
  return JSON.parse(readFileSync(path, 'utf8')) as CoverageBaseline
}

const writeBaseline = (root: string, census: CoverageCensus): void => {
  writeFileSync(
    join(root, BASELINE_PATH),
    `${JSON.stringify(
      {
        covered: census.covered.length,
        total: census.targets.length,
        note:
          'Doc File Presence census ratchet. The covered count may never DECREASE. ' +
          'Refreeze with `bun run scripts/drift/check-doc-coverage.ts --update-baseline` ' +
          'only when it has gone UP.',
      },
      null,
      2
    )}\n`
  )
}

// =============================================================================
// Canaries
// =============================================================================

/**
 * The anti-vacuity probes, all on `proseBytesOf` — the one classifier whose
 * silence is indistinguishable from a pass. A presence check that stopped
 * seeing prose would report every fragment as thin (loud); one that counted
 * scaffolding as prose would report every stub as fine (silent), which is the
 * direction that needs a probe.
 */
const PROSE_CANARIES = [
  {
    name: 'a heading and a directive only',
    input: '# Llms\n\n<!-- sovrium:options LlmsSchema depth=1 -->\n',
    expect: 'flag' as const,
    why: 'a fragment made entirely of scaffolding would satisfy the presence check while documenting nothing.',
  },
  {
    name: 'a table only',
    input: `# Fields\n\n| Option | Kind |\n| --- | --- |\n| ${'x'.repeat(400)} | string |\n`,
    expect: 'flag' as const,
    why: 'table rows are generated from the schema at read time, so a fragment of nothing but rows adds no prose a reader cannot already get.',
  },
  {
    name: 'a fenced example only',
    input: `# Links\n\n\`\`\`yaml\n${'a: 1\n'.repeat(80)}\`\`\`\n`,
    expect: 'flag' as const,
    why: 'a fence is an example, not an explanation; counting it would let a config dump pass as an article.',
  },
  {
    name: 'two real paragraphs',
    input: `# Links\n\n${'Short links map a slug onto a destination. '.repeat(6)}\n`,
    expect: 'silent' as const,
    why: 'the classifier no longer recognises ordinary prose, so every real fragment reports as a stub and the gate is noise.',
  },
]

const runProseCanaries = (): void =>
  runCanaries(
    'check-doc-coverage',
    PROSE_CANARIES,
    (markdown) => proseBytesOf(markdown) < MIN_PROSE_BYTES
  )

// =============================================================================
// Report
// =============================================================================

const SAMPLE = 10

export const formatCoverageReport = (
  census: CoverageCensus,
  baseline: CoverageBaseline | undefined
): string => {
  const uncovered = census.targets
    .filter((target) => !census.covered.includes(target.id))
    .map((target) => `${target.id}  (${target.group})`)

  // A shortfall alone fails the check (ENFORCING), so the one-line green form is
  // only for a census with nothing uncovered: without this, a run failing on an
  // uncovered target printed "all documented" and named nothing.
  const shortfall = CENSUS_ENFORCING && uncovered.length > 0
  if (census.findings.length === 0 && !regressed(census, baseline) && !shortfall) {
    return (
      `Doc File Presence — ${census.declared} declared directory(ies) all documented; ` +
      `census ${census.covered.length}/${census.targets.length}.`
    )
  }

  const lines = [
    `Doc File Presence — ${census.findings.length} finding(s) across ` +
      `${new Set(census.findings.map((finding) => finding.rule)).size} rule(s)` +
      (shortfall ? `, and ${uncovered.length} census target(s) with no fragment.` : '.'),
    '',
    '  ADR-035: a paragraph goes to the narrowest thing it is true of. A feature-level',
    '  paragraph belongs in a `<feature>.docs.md` beside the code, and nowhere else.',
    '',
  ]
  for (const rule of [...new Set(census.findings.map((finding) => finding.rule))]) {
    const matching = census.findings.filter((finding) => finding.rule === rule)
    lines.push(`  ${rule} (${matching.length})`)
    for (const finding of matching.slice(0, SAMPLE)) {
      lines.push(`    ${finding.path} — ${finding.detail}`)
    }
    if (matching.length > SAMPLE) lines.push(`    … and ${matching.length - SAMPLE} more`)
  }
  if (regressed(census, baseline)) {
    lines.push(
      '',
      `  The census went BACKWARDS: ${census.covered.length} covered against a baseline of ` +
        `${baseline?.covered ?? 0}. A fragment was deleted or a directory renamed out from ` +
        'under one. Restore it, or refreeze deliberately once it has gone up again:',
      `    bun run scripts/drift/check-doc-coverage.ts --update-baseline`
    )
  }
  if (uncovered.length > 0) {
    lines.push(
      '',
      `  ${CENSUS_ENFORCING ? 'ENFORCING' : 'REPORT-ONLY'} — ${uncovered.length} target(s) with no fragment yet ` +
        `(${census.covered.length}/${census.targets.length} covered):`
    )
    for (const target of uncovered.slice(0, SAMPLE)) lines.push(`    ${target}`)
    if (uncovered.length > SAMPLE) lines.push(`    … and ${uncovered.length - SAMPLE} more`)
  }
  return lines.join('\n')
}

/** Whether the covered count went DOWN against the committed baseline. */
const regressed = (census: CoverageCensus, baseline: CoverageBaseline | undefined): boolean =>
  baseline !== undefined && census.covered.length < baseline.covered

// =============================================================================
// Orchestrator entry point
// =============================================================================

export const runDocCoverage = (): DriftOutcome => {
  runProseCanaries()

  const census = takeCoverageCensus(REPO_ROOT)
  const baseline = readBaseline(REPO_ROOT)

  assertFloor({
    check: 'check-doc-coverage',
    name: 'declared doc-bearing director(y/ies)',
    actual: census.declared,
    min: 10,
    why: 'an empty declaration reconciles perfectly in both directions and proves nothing.',
  })
  assertFloor({
    check: 'check-doc-coverage',
    name: 'census target(s) derived from the tree',
    actual: census.targets.length,
    min: 50,
    why: 'a denominator that collapsed would report a full sweep over a corpus of nothing.',
  })
  assertFloor({
    check: 'check-doc-coverage',
    name: 'fragment byte(s) read',
    actual: census.bytesRead,
    min: 20_000,
    why: 'a walk that opened no file finds no thin fragment, which reads as every fragment being rich.',
  })

  censusLine('doc-coverage', [
    `${census.declared} declared doc-bearing director(y/ies), ${census.fragments} fragment(s), ` +
      `${census.bytesRead} byte(s) read`,
    'declared set reconciled BOTH ways and ENFORCING — a listed directory without a fragment ' +
      'and a fragment outside the list are both findings',
    `census ${census.covered.length}/${census.targets.length} target(s) covered across ` +
      `${new Set(census.targets.map((target) => target.group)).size} group(s)` +
      (baseline === undefined ? '' : `, baseline ${baseline.covered}`) +
      (CENSUS_ENFORCING ? ' — ENFORCING' : ' — REPORT-ONLY with a ratchet: it may only go UP'),
    `${MIN_PROSE_BYTES}-byte prose floor per fragment, counting neither headings, directives, ` +
      'fences nor table rows',
    `${PROSE_CANARIES.length} canary probe(s) (${PROSE_CANARIES.filter((probe) => probe.expect === 'flag').length} flag, ${PROSE_CANARIES.filter((probe) => probe.expect === 'silent').length} silent)`,
    'not covered: whether a fragment is CORRECT or CURRENT, only that it exists and says ' +
      'something; and whether an article reads well, which no gate can ask',
  ])

  const shortfall = CENSUS_ENFORCING && census.covered.length < census.targets.length
  return {
    ok: census.findings.length === 0 && !regressed(census, baseline) && !shortfall,
    report: formatCoverageReport(census, baseline),
  }
}

if (import.meta.main) {
  const outcome = runDocCoverage()
  if (process.argv.includes('--update-baseline')) {
    writeBaseline(REPO_ROOT, takeCoverageCensus(REPO_ROOT))
    printStderr(`Refroze ${BASELINE_PATH}.`)
    process.exit(0)
  }
  printStderr(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
