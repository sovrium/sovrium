/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a change set needs from E2E — the classification BOTH selection callers
 * share: `bun run quality`'s Smart E2E (capped, local) and the CI shadow
 * selection (uncapped, `scripts/quality/check-e2e-selection.ts`).
 *
 * ## Why this exists
 *
 * `selectSpecsFromCorpus` answers "which specs does the rule table name for
 * this change". It cannot answer "is that enough": a file no rule names simply
 * contributes nothing, and a local Smart E2E would report green while running
 * nothing. And the rules are deliberately narrow:
 * `src/infrastructure/database/**` selects migrations + tables, while every
 * spec in the suite boots a database.
 *
 * So every changed file is put in exactly ONE class, and two of the classes
 * say out loud that the rule table is NOT enough:
 *
 *   - `core`     — a declared cross-cutting path ({@link CORE_PATHS}). Its
 *                  mapped specs still run, but the honest scope is the suite.
 *   - `unmapped` — runtime source the rule table selects nothing for. Never
 *                  silent: see `Spec Mapping Coverage` (`scripts/drift/check-spec-mapping-coverage.ts`), the gate that keeps
 *                  this class empty for `.ts`/`.tsx`, by failing closed on a
 *                  new `src/` directory that is neither mapped nor core.
 *   - `harness`  — the E2E machinery itself (fixtures, Playwright config,
 *                  lockfile, workflows, build scripts, migrations, the E2E
 *                  job's own scripts). A change here can break any spec
 *                  without touching `src/`.
 *   - `tooling`  — repository tooling and prose no spec can observe
 *                  ({@link TOOLING_PATHS}): `docs/`, `.claude/`, `eslint/`,
 *                  root `*.md`, and `scripts/` outside `scripts/lib/` and
 *                  `scripts/build/`. CI's change-class gate
 *                  (`scripts/release/e2e-gate.ts`) skips E2E only for a push
 *                  made of nothing else. Locally it behaves like `ignored`.
 *
 * Any file in those three classes makes the change a FULL-SUITE change. Locally
 * the full suite is not allowed (`.claude/rules/e2e-scope.md`), so Smart E2E
 * runs the mapped specs plus a breadth sample and WARNS, naming the files and
 * the domain commands; CI runs everything.
 *
 * This module is plain TypeScript: the caller hands it the spec corpus.
 */

import { join } from 'node:path'
import { REPO_ROOT, isConsoleDesignReference, walkSync } from './drift/walk'
import {
  isRuleTableInput,
  isTemplateSourceFile,
  selectSpecsFromCorpus,
} from './effect/spec-mapping-service'
import { posixRelative } from './posix-path'

const toRepoPath = (absolute: string): string => posixRelative(REPO_ROOT, absolute)

/**
 * The spec corpus, as the mapping lists it (`specs/**\/*.spec.ts`), relative
 * to the repository root.
 * @public
 */
export const listSpecCorpus = (): readonly string[] =>
  walkSync({ root: join(REPO_ROOT, 'specs'), extensions: ['.ts'] })
    .map(toRepoPath)
    .filter((p) => p.endsWith('.spec.ts'))

/** Every shipped file under `src/` ({@link isRuntimeSource}). @public */
export const listRuntimeSource = (): readonly string[] =>
  walkSync({ root: join(REPO_ROOT, 'src') })
    .map(toRepoPath)
    .filter(isRuntimeSource)

/** One declared prefix, with the reason a narrow selection would be a lie. */
export interface DeclaredPath {
  readonly prefix: string
  readonly reason: string
}

/**
 * Source paths whose change can reach (nearly) every spec. Declared, not
 * derived: deriving "core" from an import graph would make it agree with the
 * tree by construction, and a cross-cutting module that gains one more
 * importer would never be noticed.
 *
 * Each entry is a PREFIX — a directory ends in `/` (the whole subtree), a
 * directory ending in `/*` holds its DIRECT files only, anything else is one
 * file.
 *
 * @public — consumed by the coverage gate and its test
 */
export const CORE_PATHS: readonly DeclaredPath[] = [
  { prefix: 'src/index.ts', reason: 'library entry and Live composition root' },
  { prefix: 'src/cli/index.ts', reason: 'every spec boots the server through the CLI entry' },
  { prefix: 'src/cli/runtime/', reason: 'CLI runtime shared by every command, `start` included' },
  // The `start` command and the local modules on its boot and reload path: every
  // spec server is `bun run src/cli/index.ts` (specs/fixtures/server.ts), i.e.
  // `start`. `runtime/lazy-modules.ts`, on the same path, is covered by the
  // `runtime/` row.
  { prefix: 'src/cli/commands/start.ts', reason: 'every spec server is `start`' },
  { prefix: 'src/cli/commands/reload-server.ts', reason: 'imported by `start`' },
  { prefix: 'src/cli/commands/reload-restart.ts', reason: 'imported by `reload-server`' },
  { prefix: 'src/cli/commands/option-parsing.ts', reason: 'imported by `start`' },
  { prefix: 'src/cli/commands/config-graph-watcher.ts', reason: 'imported by `start`' },
  { prefix: 'src/cli/commands/reload-scheduler.ts', reason: 'imported by `start`' },
  { prefix: 'src/cli/commands/config-snapshot-history.ts', reason: 'imported by `start`' },
  {
    prefix: 'src/infrastructure/database/',
    reason: 'every spec boots a database; the mapping names migrations + tables only',
  },
  { prefix: 'src/infrastructure/server/', reason: 'the HTTP server every spec talks to' },
  { prefix: 'src/infrastructure/layers/', reason: 'Layer composition for every service' },
  { prefix: 'src/infrastructure/process/', reason: 'boot and process lifecycle' },
  { prefix: 'src/infrastructure/config/', reason: 'config discovery and loading at boot' },
  { prefix: 'src/infrastructure/logging/', reason: 'logger on every code path, boot included' },
  {
    prefix: 'src/infrastructure/assets/',
    reason: 'embedded assets and island preload on every page',
  },
  {
    prefix: 'src/infrastructure/auth/',
    reason: 'most spec apps enable auth; the mapping names the auth tiers only',
  },
  { prefix: 'src/infrastructure/crypto/', reason: 'token encryption read by auth and connections' },
  { prefix: 'src/infrastructure/egress/', reason: 'every outbound call goes through the policy' },
  { prefix: 'src/domain/errors/', reason: 'the error taxonomy decides every HTTP status' },
  { prefix: 'src/domain/kernel/', reason: 'feature-free helpers imported by every layer' },
  { prefix: 'src/domain/models/process-env/', reason: 'process env read at boot' },
  {
    prefix: 'src/domain/models/app/*',
    reason: 'the AppSchema root files every config decodes through (app.ts, parsing, checksum)',
  },
  { prefix: 'src/domain/models/app/env/', reason: 'the `env` schema property, read at boot' },
  {
    prefix: 'src/domain/models/api/*',
    reason: 'the barrel and the shared envelope every wire contract is built from',
  },
  { prefix: 'src/application/ports/', reason: 'port contracts every use-case and Live implements' },
  { prefix: 'src/application/errors/', reason: 'application error taxonomy' },
  {
    prefix: 'src/application/use-cases/config/',
    reason: 'config decode, config and env validation run on every boot',
  },
  { prefix: 'src/infrastructure/devtools/', reason: 'dev-mode layer composed at boot' },
  { prefix: 'src/presentation/api/middleware/', reason: 'app-wide middleware on every route' },
  {
    prefix: 'src/presentation/api/runtime/',
    reason: 'shared route runtime (envelopes, sanitizer)',
  },
  { prefix: 'src/presentation/api/compose-api-routes.ts', reason: 'mounts every API slug' },
  { prefix: 'src/presentation/design/', reason: 'class recipes used by render AND islands' },
]

/**
 * Files under a {@link CORE_PATHS} prefix whose TRUE reach is one feature: a
 * port in `application/ports/` that only that feature's use-cases and Live
 * implement. Exact files, never prefixes; each one is classified like any
 * other file, so it must be MAPPED (its row is in `spec-mapping-slug-tiers.ts`)
 * or `Spec Mapping Coverage` reports it unmapped. An entry matching no file is
 * a dead declaration. A port that gains a consumer outside the named tier goes
 * back to core by deleting its entry.
 *
 * @public — consumed by the coverage gate and its test
 */
export const NARROWER_THAN_CORE: readonly DeclaredPath[] = [
  {
    prefix: 'src/application/ports/services/admin-read-host.ts',
    reason: 'consumed by the console read operations and the MCP admin reads only',
  },
  {
    prefix: 'src/application/ports/services/auth-secret.ts',
    reason: 'consumed by the record call-room name only',
  },
  {
    prefix: 'src/application/ports/services/image-variant-cache.ts',
    reason: 'consumed by the bucket image variants only',
  },
  {
    prefix: 'src/application/ports/services/live-connections.ts',
    reason: 'consumed by the auth use-cases and routes that close live sockets only',
  },
]

/**
 * Non-`src/` paths that are part of the E2E machinery. A change here can break
 * any spec, so it forces the full suite in CI.
 *
 * @public
 */
export const HARNESS_PATHS: readonly DeclaredPath[] = [
  { prefix: 'bun.lock', reason: 'lockfile: every dependency of the server and the runner' },
  { prefix: 'package.json', reason: 'dependency ranges and scripts' },
  { prefix: 'patches/', reason: 'dependency patches, whose content the lockfile does not record' },
  { prefix: 'bunfig.toml', reason: 'Bun runtime configuration' },
  { prefix: 'tsconfig.json', reason: 'path aliases the server resolves at runtime' },
  { prefix: 'playwright.config.ts', reason: 'the suite runner configuration' },
  { prefix: 'specs/fixtures.ts', reason: 'the fixture entry every spec imports' },
  { prefix: 'specs/fixtures/', reason: 'shared fixtures (server boot, database, auth)' },
  { prefix: 'specs/global-setup.ts', reason: 'runs before every spec' },
  { prefix: 'specs/global-teardown.ts', reason: 'runs after every spec' },
  { prefix: 'specs/ci/', reason: 'CI container setup' },
  { prefix: 'scripts/build/', reason: 'asset generation and the binary build the suite runs' },
  { prefix: 'scripts/dev/e2e-run.ts', reason: 'the wrapper behind every test:e2e script' },
  { prefix: '.github/workflows/ci.yml', reason: 'the workflow that runs the suite' },
  // The E2E job's own scripts, which would otherwise be `tooling`: a change
  // to one is proven only by a sweep that runs it.
  { prefix: 'scripts/test/', reason: 'reporters and preloads the test runners load' },
  { prefix: 'scripts/quality/check-e2e-ran.ts', reason: 'the E2E floor gate' },
  { prefix: 'scripts/release/e2e-gate.ts', reason: 'the E2E change-class gate' },
  { prefix: 'scripts/harness/report-e2e-failures.ts', reason: 'the E2E failure report' },
  { prefix: 'drizzle/', reason: 'migrations every spec database applies' },
]

/**
 * Repository tooling and prose: a change made only of these cannot change
 * what any spec observes, so CI's change-class gate skips E2E for it. Checked
 * AFTER {@link HARNESS_PATHS} (the E2E job's own scripts stay harness) and
 * never matching `src/` (the templates included), `specs/` or `drizzle/` by
 * construction.
 * Root `*.md` files ({@link isToolingPath}) belong here too.
 *
 * @public
 */
export const TOOLING_PATHS: readonly DeclaredPath[] = [
  { prefix: 'docs/', reason: 'repository documentation, never shipped' },
  { prefix: '.claude/', reason: 'agent configuration and rules' },
  { prefix: '.cursor/', reason: 'the generated pointer to AGENTS.md' },
  { prefix: 'eslint/', reason: 'lint rules, held by the Lint job' },
  { prefix: 'scripts/', reason: 'repository tooling outside the build and its shared libraries' },
]

/** `scripts/` subtrees that are NOT tooling: the build, and what it imports. */
const TOOLING_EXCEPTIONS: readonly string[] = ['scripts/lib/', 'scripts/build/']

/** Is this repository tooling ({@link TOOLING_PATHS}, or a root `*.md`)? @public */
export const isToolingPath = (file: string): boolean =>
  (!file.includes('/') && file.endsWith('.md')) ||
  (TOOLING_PATHS.some((entry) => file.startsWith(entry.prefix)) &&
    !TOOLING_EXCEPTIONS.some((prefix) => file.startsWith(prefix)))

const matchesPrefix = (file: string, prefix: string): boolean => {
  if (prefix.endsWith('/*')) {
    const dir = prefix.slice(0, -1)
    return file.startsWith(dir) && !file.slice(dir.length).includes('/')
  }
  return prefix.endsWith('/') ? file.startsWith(prefix) : file === prefix
}

/** The first declared path a file falls under, if any. @public */
export const declaredPathOf = (
  file: string,
  table: readonly DeclaredPath[]
): DeclaredPath | undefined => table.find((entry) => matchesPrefix(file, entry.prefix))

/**
 * Runtime source the rule table SHOULD answer for: anything under `src/` that
 * ships, i.e. not a unit test, a declaration file, prose, an `.example`, or a
 * unit test's `__fixtures__/` data. A
 * generated `*.generated.ts` is excluded on the mapping's own ground: its
 * content is a function of the whole tree, so it carries no information about
 * which part changed, and the source edit that regenerated it is classified
 * on its own.
 *
 * Also not runtime: the console's design reference
 * (`isConsoleDesignReference`, `src/admin/design/{design-system,canvas,prototype}/`).
 * It sits under `src/` beside the console it describes, but nothing imports it
 * and the binary never embeds it, so no spec can observe it — an edit selects
 * nothing, which also lets CI's change-class gate skip E2E for it.
 *
 * Nor are a skill's evaluations (`src/skills/<name>/evals/`, ADR-035 A2.8): the
 * `claude plugin eval` cases, mocks, scaffolds and fixture apps are excluded
 * from the embedded payload, so no spec can observe them either.
 *
 * NOT covered, and stated rather than hidden: `src/**\/*.md` (the manual's
 * prose ships in the binary through a generated payload). A prose edit is
 * treated like documentation — it selects nothing — because no spec asserts a
 * sentence of the manual and the docs-structure gates cover its shape.
 */
export const isRuntimeSource = (file: string): boolean =>
  file.startsWith('src/') &&
  !/\.test\.tsx?$/.test(file) &&
  !file.endsWith('.d.ts') &&
  !file.endsWith('.md') &&
  !file.endsWith('.example') &&
  !file.includes('/__fixtures__/') &&
  !/\.generated\.[a-z]+$/.test(file) &&
  file !== 'src/infrastructure/css/generated-css-assets.generated.ts' &&
  !isConsoleDesignReference(file) &&
  !/^src\/skills\/[^/]+\/evals\//.test(file)

export type FileClass = 'spec' | 'mapped' | 'core' | 'unmapped' | 'harness' | 'tooling' | 'ignored'

export interface ClassifiedFile {
  readonly file: string
  readonly cls: FileClass
  readonly reason: string
}

export interface ChangeClassification {
  readonly files: readonly ClassifiedFile[]
  /** The rule table's ranked selection for the whole change set. */
  readonly mappedSpecs: readonly string[]
  /** Files that make this a full-suite change (`core`, `unmapped`, `harness`). */
  readonly fullSuiteFiles: readonly ClassifiedFile[]
  /** True when no spec is selected AND nothing forces the suite. */
  readonly noE2E: boolean
}

const FULL_SUITE_CLASSES: ReadonlySet<FileClass> = new Set(['core', 'unmapped', 'harness'])

/** Classify one file, given the corpus. @public */
export const classifyFile = (file: string, corpus: readonly string[]): ClassifiedFile => {
  const harness = declaredPathOf(file, HARNESS_PATHS)
  if (harness) return { file, cls: 'harness', reason: harness.reason }
  if (file.startsWith('specs/') && file.endsWith('.spec.ts')) {
    return { file, cls: 'spec', reason: 'edited spec, pinned' }
  }
  if (isToolingPath(file)) {
    const entry = TOOLING_PATHS.find((t) => file.startsWith(t.prefix))
    return { file, cls: 'tooling', reason: entry?.reason ?? 'root documentation' }
  }
  const core = declaredPathOf(file, NARROWER_THAN_CORE)
    ? undefined
    : declaredPathOf(file, CORE_PATHS)
  if (core && isRuntimeSource(file)) return { file, cls: 'core', reason: core.reason }
  if (isRuleTableInput(file) || isRuntimeSource(file)) {
    const selected = isRuleTableInput(file) ? selectSpecsFromCorpus([file], corpus).length : 0
    if (selected > 0) return { file, cls: 'mapped', reason: `${selected} spec(s)` }
    // A file loose in the template tree that no rule names (the rules name every
    // `src/templates/<slug>/`, the catalogue and the index) is not engine source.
    if (isTemplateSourceFile(file))
      return { file, cls: 'ignored', reason: 'loose file of the template tree' }
    if (isRuntimeSource(file)) {
      return { file, cls: 'unmapped', reason: 'runtime source no mapping rule selects a spec for' }
    }
  }
  return { file, cls: 'ignored', reason: 'not runtime source' }
}

/** Classify a whole change set. @public */
export const classifyChangeSet = (
  changedFiles: readonly string[],
  corpus: readonly string[]
): ChangeClassification => {
  const files = changedFiles.map((file) => classifyFile(file, corpus))
  const mappedSpecs = selectSpecsFromCorpus(changedFiles, corpus)
  const fullSuiteFiles = files.filter((f) => FULL_SUITE_CLASSES.has(f.cls))
  return {
    files,
    mappedSpecs,
    fullSuiteFiles,
    noE2E: mappedSpecs.length === 0 && fullSuiteFiles.length === 0,
  }
}

/**
 * A breadth sample for a full-suite change run LOCALLY, where the full suite is
 * not allowed: one spec per top-level `specs/<domain>/`, the alphabetically
 * first, so the same change always yields the same sample. It is appended
 * AFTER the mapped selection, so the cap trims the sample, never the mapping.
 *
 * It is a smoke pass, not coverage, and the caller says so.
 *
 * @public
 */
export const breadthSample = (corpus: readonly string[]): readonly string[] => {
  const firstPerDomain = new Map<string, string>()
  for (const spec of [...corpus].sort()) {
    const domain = spec.split('/')[1]
    if (domain === undefined || spec.split('/').length < 3) continue
    if (!firstPerDomain.has(domain)) firstPerDomain.set(domain, spec)
  }
  return [...firstPerDomain.values()]
}

/**
 * The `test:e2e:domain` arguments that cover a selection: the spec's directory
 * two levels down (`tables/views`), or one level for a spec filed directly in
 * a domain. Two levels because the wrapper refuses a directory holding more
 * than 60 `@regression` files, and `pages`, `tables`, `automations` and
 * `admin` are all over that today.
 * @public
 */
export const domainCommandDirsOf = (specs: readonly string[]): readonly string[] =>
  [
    ...new Set(
      specs.map((s) => {
        const parts = s.split('/')
        return parts.length > 3 ? `${parts[1]}/${parts[2]}` : (parts[1] ?? '')
      })
    ),
  ]
    .filter((d) => d.length > 0)
    .sort()

/**
 * The commands that cover the specs Smart E2E dropped over its cap: one
 * `test:e2e:domain` run per directory, never one `bun test:e2e` over every
 * dropped file. That multi-file run took neither the domain cap nor the
 * machine-wide lock, so following the hint started an uncapped sweep beside
 * whatever else held the machine (`.claude/rules/e2e-scope.md`).
 * @public
 */
export const droppedSpecsHint = (dropped: readonly string[]): string => {
  const dirs = domainCommandDirsOf(dropped)
  return dirs.length > 0
    ? `To cover the dropped ones, run their domains: ${dirs
        .map((d) => `bun test:e2e:domain ${d} --wait`)
        .join(' ; ')}`
    : 'To cover the dropped ones: bun test:e2e -- <spec file> --grep @regression, per file'
}

/** What `bun run quality`'s Smart E2E runs, and what it must say about it. */
export interface LocalE2EPlan {
  readonly specs: readonly string[]
  /** Set for a full-suite change: names the files and the commands to run. */
  readonly warning: string | undefined
  /** Appended to the decision reason (empty for an ordinary change). */
  readonly scopeNote: string
}

/**
 * The local plan for a change set.
 *
 * A FULL-SUITE change cannot be covered locally — the full suite runs at a
 * release only (`.claude/rules/e2e-scope.md`) and the cap is 24 — so it runs
 * the mapped specs FIRST, then the {@link breadthSample}, and the warning says
 * that is a smoke pass, that CI runs everything, and which `test:e2e:domain`
 * runs cover what was mapped. It warns rather than fails: a core change has no
 * local fix but a skip flag, and a gate whose only exit is `--skip-e2e` trains
 * everyone to pass it.
 *
 * @public
 */
export const planLocalE2E = (
  changedFiles: readonly string[],
  mappedSpecs: readonly string[],
  corpus: readonly string[]
): LocalE2EPlan => {
  const { fullSuiteFiles } = classifyChangeSet(changedFiles, corpus)
  if (fullSuiteFiles.length === 0) return { specs: mappedSpecs, warning: undefined, scopeNote: '' }
  const shown = fullSuiteFiles
    .slice(0, 8)
    .map((f) => `${f.file} [${f.cls}: ${f.reason}]`)
    .join('; ')
  const more = fullSuiteFiles.length > 8 ? `; and ${fullSuiteFiles.length - 8} more` : ''
  const dirs = domainCommandDirsOf(mappedSpecs)
  const commands =
    dirs.length > 0
      ? ` Before handing back, run: ${dirs.map((d) => `bun test:e2e:domain ${d}`).join(' ; ')}`
      : ''
  return {
    specs: [...new Set([...mappedSpecs, ...breadthSample(corpus)])],
    warning:
      `${fullSuiteFiles.length} changed file(s) reach beyond any one spec tier — ${shown}${more}. ` +
      'CI runs the FULL suite for this change. Here: the mapped specs, then one spec per domain ' +
      `as a smoke pass, which is NOT coverage.${commands}`,
    scopeNote: ` (full-suite change: ${mappedSpecs.length} mapped + breadth sample)`,
  }
}

/** The distinct top-level `specs/<domain>` directories of a selection. @public */
export const domainsOf = (specs: readonly string[]): readonly string[] =>
  [...new Set(specs.map((s) => s.split('/')[1]).filter((d): d is string => d !== undefined))].sort()
