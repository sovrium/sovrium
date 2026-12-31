/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Tier-2 check that `src/domain/models/api/` holds a wire contract for every
 * `/api/<x>` route group a user story's `> **API Routes**:` header names.
 *
 * ## One law with `Layout Drift`, not a second one
 *
 * `Layout Drift`'s `unknown-api-slug` requires every directory of `models/api/`
 * to be a canonical slug, and a route group is a URL segment. Both read
 * `API_ROUTE_FOLDS` in `eslint/layout.ts`: a route group whose segment is not a
 * slug is satisfied by its `home` inside the slug directory that owns it, and a
 * slug directory that receives folds is not an orphan.
 *
 * ## What it keeps checking
 *
 * A story naming `/api/scim` with no contract still errors: the check asks for
 * `models/api/auth/scim.ts` (or `auth/scim/index.ts`), not merely for `auth/`,
 * which exists for `/api/auth` and would make the check vacuous. A directory
 * home is deep-checked against its OWN group's sub-resources exactly as a
 * top-level directory is; a file home is a single-file group, which the deep
 * check never covered.
 *
 * Kept out of `check-progress.ts`, which is at its physical-line ceiling. Pure
 * over a snapshot, so the tests drive it with a literal tree instead of a fixture
 * directory.
 */

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { apiRouteFoldFor, isSlug } from '../../eslint/layout'

/** The issue shape `check-progress.ts` prints — structurally its `StoryValidationIssue`. */
export interface ApiSchemaIssue {
  readonly file: string
  readonly severity: 'error' | 'warning'
  readonly message: string
}

/** One directory of `src/domain/models/api/`, as this check reads it. */
export interface ApiSchemaDir {
  /** `.ts` file STEMS, tests excluded (`index`, `auth`, `scim`). */
  readonly files: readonly string[]
  /** Child directory names. */
  readonly dirs: readonly string[]
  /** Stems `index.ts` re-exports; `undefined` when there is no `index.ts`. */
  readonly reexports: ReadonlySet<string> | undefined
}

/** Every directory of the tree, keyed by its path relative to `models/api` (`''` is the root). */
export type ApiSchemaTree = ReadonlyMap<string, ApiSchemaDir>

export const API_SCHEMA_ROOT = 'src/domain/models/api'

/** Directories no route names, held by `Layout Drift` rather than by this check. */
const EXEMPT_DIRS = new Set(['_shared'])

/**
 * Slug directories that hold a wire contract served by NO `/api/` route, each
 * with the transport it is served over instead. The layout law files every
 * wire shape under `models/api/<slug>/` (`.claude/rules/layout.md`, step 4),
 * whatever its transport, while this check derives "reached" from the stories'
 * `> **API Routes**:` headers — so a stdio or CLI contract would read as an
 * orphan, and the only way to green it would be a story claiming a route that
 * does not exist.
 *
 * A row is a claim this check holds both ways, so it never becomes a blanket
 * pass: a row whose directory is gone is a stale-exemption warning, and a row
 * whose directory a story's route group DOES reach is an error, since the
 * directory would then mix an HTTP contract with one declared off HTTP. Every
 * directory not named here is still an orphan when no route reaches it.
 */
export const NON_HTTP_WIRE_CONTRACTS: ReadonlyMap<string, string> = new Map([
  [
    'config',
    'the typed config edit operations, served over stdio and `sovrium op` only: ADR-041 bans a config-mutation transport over HTTP (ADR-092)',
  ],
])

/** Files exempt from the deep check (utility files, not route-mapped). */
const UTILITY_STEMS = new Set(['params', 'request', 'common', 'error'])

/** Where one route domain's contract lives. */
interface RouteTarget {
  readonly domain: string
  /** The `models/api/` child directory that holds it. */
  readonly dir: string
  /** Set only for a FOLDED group: its stem inside {@link dir}. */
  readonly home?: string
}

/**
 * Resolve a route domain to the directory that holds it. A folded group still
 * sitting in a directory of its own URL segment resolves THERE: whether that
 * directory may exist is `Layout Drift`'s question (`unknown-api-slug`), not
 * this check's, which asks only whether the contract exists. That division is
 * what makes the two gates one law rather than two — and it is also what lets
 * the fold land as plain moves, with this check green before and after.
 */
const targetFor = (domain: string, actualDirs: ReadonlySet<string>): RouteTarget => {
  const fold = apiRouteFoldFor(domain)
  return fold === undefined || actualDirs.has(domain)
    ? { domain, dir: domain }
    : { domain, dir: fold.slug, home: fold.home }
}

const foldNote = (target: RouteTarget): string =>
  target.home === undefined
    ? ''
    : ` — /api/${target.domain} folds into the \`${target.dir}\` slug (API_ROUTE_FOLDS in eslint/layout.ts)`

/** Is `<dir>/<home>.ts` or `<dir>/<home>/index.ts` present? */
const hasHome = (tree: ApiSchemaTree, dir: string, home: string): boolean =>
  (tree.get(dir)?.files.includes(home) ?? false) ||
  (tree.get(`${dir}/${home}`)?.files.includes('index') ?? false)

/**
 * The deep check for one route group inside one directory: every non-utility
 * file maps to a route sub-resource, and every sub-resource has a file.
 *
 * `foreignHomes` are the homes of OTHER groups folded into this directory
 * (`auth/scim.ts` inside `auth/`): another group's contract, so neither a
 * sub-resource file of this one nor an orphan. A file the directory's
 * `index.ts` does not re-export is a private helper composed into a sibling
 * contract (`tables/record-blocks.ts`, read by `tables/tables.ts`), so it is
 * not reported as a sub-resource with no route — it is still counted, so a
 * re-exported sub-resource file is never mistaken for missing.
 */
const deepCheck = (
  path: string,
  domainStem: string,
  subResources: ReadonlySet<string>,
  entry: ApiSchemaDir,
  foreignHomes: ReadonlySet<string>
): readonly ApiSchemaIssue[] => {
  const schemaFiles = new Set(
    entry.files.filter(
      (stem) =>
        stem !== 'index' &&
        stem !== domainStem &&
        !UTILITY_STEMS.has(stem) &&
        !foreignHomes.has(stem)
    )
  )
  if (subResources.size === 0 || schemaFiles.size === 0) return []

  const routes = [...subResources].join(', ')
  const unmapped = [...schemaFiles]
    .filter((stem) => !subResources.has(stem))
    .filter((stem) => entry.reexports === undefined || entry.reexports.has(stem))
    .map((stem): ApiSchemaIssue => ({
      file: `${API_SCHEMA_ROOT}/${path}/${stem}.ts`,
      severity: 'warning',
      message: `API schema file "${stem}.ts" in ${path}/ does not match any route sub-resource (routes have: ${routes})`,
    }))
  const missing = [...subResources]
    .filter((sub) => !schemaFiles.has(sub))
    .map((sub): ApiSchemaIssue => ({
      file: `${API_SCHEMA_ROOT}/${path}/`,
      severity: 'warning',
      message: `API route sub-resource "${sub}" (from /api/${domainStem}/${sub}) has no matching schema file ${API_SCHEMA_ROOT}/${path}/${sub}.ts`,
    }))
  return [...unmapped, ...missing]
}

/**
 * Validate the tree against the route groups the stories name.
 *
 * Level 1 (directories): every route group has its directory — and, when
 * folded, its home inside the slug directory; every directory is reached by a
 * route group or a fold; every reached directory has an `index.ts`.
 * Level 2 (files): the deep check, per group, in the directory that holds it.
 */
export function validateApiSchemaTree(
  routeStructure: ReadonlyMap<string, ReadonlySet<string>>,
  tree: ApiSchemaTree,
  nonHttp: ReadonlyMap<string, string> = NON_HTTP_WIRE_CONTRACTS
): readonly ApiSchemaIssue[] {
  const root = tree.get('')
  if (root === undefined) {
    return [
      { file: `${API_SCHEMA_ROOT}/`, severity: 'error', message: 'API schema root not found' },
    ]
  }
  const actualDirs = new Set(root.dirs.filter((name) => !EXEMPT_DIRS.has(name)))
  const targets = [...routeStructure.keys()].map((domain) => targetFor(domain, actualDirs))
  const reachedDirs = new Set(targets.map((target) => target.dir))
  // Every fold home of a named route group, resolved or not, so a home that
  // lands before its old directory is deleted is never read as a sub-resource.
  const homesByDir = new Map<string, Set<string>>()
  for (const domain of routeStructure.keys()) {
    const fold = apiRouteFoldFor(domain)
    if (fold === undefined) continue
    const homes = homesByDir.get(fold.slug) ?? new Set<string>()
    homes.add(fold.home)
    homesByDir.set(fold.slug, homes)
  }

  const missing = targets.flatMap((target): readonly ApiSchemaIssue[] => {
    if (!actualDirs.has(target.dir)) {
      return [
        {
          file: `${API_SCHEMA_ROOT}/`,
          severity: 'error',
          message: `API route domain "${target.domain}" (from user stories) has no matching directory ${API_SCHEMA_ROOT}/${target.dir}/${foldNote(target)}`,
        },
      ]
    }
    if (target.home !== undefined && !hasHome(tree, target.dir, target.home)) {
      return [
        {
          file: `${API_SCHEMA_ROOT}/${target.dir}/`,
          severity: 'error',
          message: `API route domain "${target.domain}" has no wire contract: expected ${API_SCHEMA_ROOT}/${target.dir}/${target.home}.ts or ${target.home}/index.ts${foldNote(target)}`,
        },
      ]
    }
    return []
  })

  const orphans = [...actualDirs]
    .filter((dir) => !reachedDirs.has(dir) && !nonHttp.has(dir))
    .map((dir): ApiSchemaIssue => ({
      file: `${API_SCHEMA_ROOT}/${dir}/`,
      severity: 'warning',
      message: `API schema directory "${dir}" does not correspond to any API route in user stories (orphan — add \`> **API Routes**:\` header to relevant US files, an API_ROUTE_FOLDS row in eslint/layout.ts when a route group with another segment lives here, or a NON_HTTP_WIRE_CONTRACTS row in scripts/progress/api-schema-structure.ts when no HTTP route serves it)`,
    }))

  const nonHttpIssues = [...nonHttp.keys()].flatMap((dir): readonly ApiSchemaIssue[] => {
    if (!actualDirs.has(dir)) {
      return [
        {
          file: `${API_SCHEMA_ROOT}/${dir}/`,
          severity: 'warning',
          message: `NON_HTTP_WIRE_CONTRACTS names "${dir}", which is not a directory of ${API_SCHEMA_ROOT}/ (stale exemption — remove the row)`,
        },
      ]
    }
    if (reachedDirs.has(dir)) {
      return [
        {
          file: `${API_SCHEMA_ROOT}/${dir}/`,
          severity: 'error',
          message: `API schema directory "${dir}" is declared non-HTTP in NON_HTTP_WIRE_CONTRACTS, yet a user story's API Routes reach it: one directory cannot hold both an HTTP contract and one served off HTTP`,
        },
      ]
    }
    return []
  })

  const noIndex = [...actualDirs]
    .filter(
      (dir) =>
        (reachedDirs.has(dir) || nonHttp.has(dir)) &&
        !(tree.get(dir)?.files.includes('index') ?? false)
    )
    .map((dir): ApiSchemaIssue => ({
      file: `${API_SCHEMA_ROOT}/${dir}/`,
      severity: 'error',
      message: `API schema directory "${dir}" is missing index.ts entry point`,
    }))

  const deep = targets.flatMap((target): readonly ApiSchemaIssue[] => {
    if (!actualDirs.has(target.dir)) return []
    const subResources = routeStructure.get(target.domain) ?? new Set<string>()
    if (target.home === undefined) {
      const entry = tree.get(target.dir)
      if (entry === undefined) return []
      const foreign = homesByDir.get(target.dir) ?? new Set<string>()
      return deepCheck(target.dir, target.domain, subResources, entry, foreign)
    }
    // A directory home is its own group's directory, one level down; a file
    // home is a single-file group, which the deep check never covered.
    const path = `${target.dir}/${target.home}`
    const entry = tree.get(path)
    return entry === undefined ? [] : deepCheck(path, target.home, subResources, entry, new Set())
  })

  return [...missing, ...orphans, ...nonHttpIssues, ...noIndex, ...deep]
}

/**
 * The root-file rule: a `.ts` directly under `models/api/` is the cross-cutting
 * wire envelope every endpoint group shares (the error body, pagination, the
 * list-search term). A root file named after a slug or a route group is a group's
 * contract in the wrong place, and that is what this reports — by NAME, so a
 * new envelope file needs no list entry and a misplaced contract cannot hide.
 */
export function validateApiSchemaRootFiles(
  rootFiles: readonly string[],
  routeDomains: ReadonlySet<string>
): readonly ApiSchemaIssue[] {
  return rootFiles
    .filter((stem) => stem !== 'index')
    .filter((stem) => isSlug(stem) || routeDomains.has(stem))
    .map((stem) => {
      const dir = apiRouteFoldFor(stem)?.slug ?? stem
      return {
        file: `${API_SCHEMA_ROOT}/${stem}.ts`,
        severity: 'warning',
        message: `API schema convention: "${stem}.ts" names an endpoint group, so it belongs in "${API_SCHEMA_ROOT}/${dir}/". Only the cross-cutting wire envelope sits at the root.`,
      }
    })
}

/** Read the tree once, every level, into the snapshot {@link validateApiSchemaTree} reads. */
export async function readApiSchemaTree(
  repoRoot: string,
  reexportsOf: (fsDir: string) => Promise<Set<string> | undefined>
): Promise<ApiSchemaTree> {
  const tree = new Map<string, ApiSchemaDir>()
  const walk = async (rel: string): Promise<void> => {
    const fsDir = join(repoRoot, API_SCHEMA_ROOT, rel)
    const entries = await readdir(fsDir, { withFileTypes: true })
    const dirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    const files = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
      .filter((entry) => !entry.name.endsWith('.test.ts'))
      .map((entry) => entry.name.replace(/\.ts$/, ''))
    tree.set(rel, { files, dirs, reexports: await reexportsOf(fsDir) })
    await Promise.all(dirs.map((name) => walk(rel === '' ? name : `${rel}/${name}`)))
  }
  await walk('')
  return tree
}
