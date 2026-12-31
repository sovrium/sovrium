#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Effect Runtime Drift
 *
 * Three counts that no single file decides, and that therefore no ESLint rule
 * and no type can hold. Each is an invariant of the whole tree:
 *
 *   **Named runtime construction sites only.** `ManagedRuntime.make` builds a
 *   fiber runtime and, with it, a Scope that owns every resource its layers
 *   acquire. How many exist and who owns them is a WHOLE-TREE property: any one
 *   file looks fine. One appearing quietly — especially a module-level one —
 *   would break in-process E2E, where the server boots many times per process
 *   and a singleton frozen on the first app's auth config would serve every
 *   later spec.
 *
 *   **Every lifecycle resource is scoped.** Counts {@link SCOPED_CALLEE} calls, floored at
 *   {@link SCOPED_FLOOR} (cron + the two pg listeners). It does NOT also count `Layer.scoped`: that
 *   export does not exist in Effect 4 (`rg 'declare const scoped'
 *   node_modules/effect/dist/Layer.d.ts` returns nothing). `Layer.effect` IS the scoped
 *   constructor — it runs its effect under `Scope.provide(effect, scope)` and returns
 *   `Layer<I, E, Exclude<R, Scope>>` (`vendor/effect/packages/effect/src/Layer.ts:1014`
 *   → `:1029` → `:1075`) — so "a scoped layer" here means a `Layer.effect` whose body
 *   acquires with `Effect.acquireRelease`, and the acquire is the only half a detector
 *   can see. A dependency probe in the co-located test pins the premise that
 *   `Layer.scoped` does not exist.
 *
 *   **One automation runtime composition**, `AutomationRuntimeLayer`
 *   (`automations/runtime-layer.ts`). A second `Layer.mergeAll` list would
 *   sooner or later provide a different set of services, and the same handler
 *   would then work from one trigger and silently do nothing from another.
 *
 * IT PARSES; IT DOES NOT GREP — and here that is not a stylistic preference.
 * Prose about scoping outnumbers scoping: every scoped resource carries a
 * docblock explaining the shape, and several other sites carry one explaining
 * why they cannot use it. So the check counts the text occurrences of
 * {@link SCOPED_CALLEE} over the same walked corpus and narrates BOTH numbers
 * on every run. The same trap is documented next door for `Admin Config Only`,
 * where the Tailwind candidate corpus harvests identifiers out of comments.
 *
 * FAIL-CLOSED IN BOTH DIRECTIONS. Every allowlist comparison is an equality,
 * not a containment: an unlisted site fails, AND a listed site that no longer
 * exists fails. A containment over a shrinking corpus is the failure mode where
 * the gate goes green because the thing it watched was deleted.
 *
 * FLOORS. The file WALK is floored at {@link MIN_SOURCE_FILES}: a walk that
 * finds nothing satisfies every "no unlisted site" assertion perfectly. The
 * allowlist itself is floored at one entry, because an empty manifest would do
 * the same.
 *
 *   **ADR-055 — one run per handler.** The `Effect.run*` sites under
 *   `src/presentation/api/` are counted per directory and narrated on every run;
 *   `api/agents/` holds a ceiling of zero. Its one remaining run, a cron tick
 *   with no request, goes through `runOnDomain`.
 *
 * Manifest: {@link MANIFEST_PATH}. Refresh with `--update-manifest`, in the
 * SAME commit as the change that moves a runtime — never as a way to clear red.
 *
 * Skip flag: `--skip-effect-runtime-drift` (forwarded from `bun run quality`).
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloor } from '../lib/drift/floors'
import { toRepoRelative, walkSync } from '../lib/drift/walk'
import {
  enclosingFunctionName,
  fail,
  lineOf,
  memberCalleeOf,
  parseModule,
  visitAll,
} from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

/** Repository root — this file lives at `scripts/`. */
const REPO_ROOT = join(import.meta.dir, '..', '..')

/** The committed allowlist. */
export const MANIFEST_PATH = join(import.meta.dir, '..', 'baselines', 'effect-runtime-sites.json')

const UPDATE_COMMAND = 'bun run scripts/drift/check-effect-runtime-drift.ts --update-manifest'

/**
 * The walk must see a real tree. `src/` holds several thousand `.ts` files; a
 * walk returning fewer than this has lost its root, and every assertion below
 * would then pass over an empty set.
 */
export const MIN_SOURCE_FILES = 500

/**
 * The floor of scoped resources: the cron scheduler plus the two pg listeners
 * (`ai-compute-listener.ts`, `ai-knowledge-listener.ts`). The two listeners
 * share one acquire, in the factory `makePgNotifyListenerLayer`
 * (`pg-notify-listener.ts`), so the census counts that file once for both; the
 * floor names the three resources, not the call sites. A named constant so
 * raising it is a deliberate edit.
 */
export const SCOPED_FLOOR = 3

/**
 * The one callee I6 counts. `Layer.scoped` is deliberately absent — see the
 * I6 paragraph in this file's header, and the dependency probe in
 * `check-effect-runtime-drift.test.ts` that fails if Effect ever reinstates it.
 */
export const SCOPED_CALLEE = 'Effect.acquireRelease'

interface Site {
  readonly file: string
  readonly symbol: string
  readonly line: number
}

interface Manifest {
  readonly managedRuntimeSites: readonly { readonly file: string; readonly symbol: string }[]
  readonly automationCompositions: readonly { readonly file: string; readonly name: string }[]
  readonly enforceScoped: boolean
}

/** The tree whose `Effect.run*` sites are counted per directory (ADR-055). */
const API_ROOT = 'src/presentation/api/'

/**
 * A handler runs its whole program once, through `runHandlerEffect`; a raw
 * `Effect.run*` under the API tree is a step on its own root fiber. Counted per
 * directory on every run; a directory here is held to its ceiling.
 */
export const API_RUN_SITE_CEILINGS: Readonly<Record<string, number>> = { agents: 0 }

const API_RUN_CALLEES: ReadonlySet<string> = new Set([
  'Effect.runPromise',
  'Effect.runPromiseExit',
  'Effect.runSync',
  'Effect.runSyncExit',
  'Effect.runFork',
])

/** The API directory a file sits in: `agents` for `src/presentation/api/agents/x.ts`. */
const apiDirectoryOf = (file: string): string | undefined =>
  file.startsWith(API_ROOT) ? file.slice(API_ROOT.length).split('/')[0] : undefined

/** The composition names I9 looks for: the one that exists, and a retired second one that must not return. */
export const AUTOMATION_COMPOSITION_NAMES: readonly string[] = [
  'AutomationRuntimeLayer',
  'TableWithAutomationsLive',
]

// =============================================================================
// Walking
// =============================================================================

/**
 * Every non-test `.ts`/`.tsx` file under `src/`, repo-relative.
 *
 * The traversal is `scripts/lib/drift/walk.ts` (SC6). `memberCalleeOf` and the
 * node walk moved to `lib/ts-ast-reader.ts` in the same pass: they were
 * byte-identical to the copies in `check-effect-span-census.ts`, and two gates
 * that both count Effect call sites must agree on what one IS.
 */
export const sourceFiles = (root: string = join(REPO_ROOT, 'src')): readonly string[] =>
  walkSync({ root, extensions: ['.ts', '.tsx'], excludeTests: true }).map(toRepoRelative)

export interface Census {
  readonly fileCount: number
  readonly managedRuntimeSites: readonly Site[]
  readonly scopedResources: readonly Site[]
  readonly automationCompositions: readonly Site[]
  /** `Effect.run*` call sites under {@link API_ROOT}. */
  readonly apiRunSites: readonly Site[]
  /**
   * How many times {@link SCOPED_CALLEE} appears as TEXT across the same walked
   * corpus — comments, strings and calls alike. Reported beside
   * `scopedResources.length` so the parse-versus-grep gap is measured on every
   * run instead of asserted from a comment. Not an assertion: no floor, no
   * ceiling. It is narration, and its whole job is to rot-proof itself.
   */
  readonly scopedTextOccurrences: number
}

/** Count non-overlapping occurrences of a literal in a string. */
const countOccurrences = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1

/**
 * Parse every source file once and collect all three censuses together. One
 * pass, because parsing `src/` three times is the difference between a gate
 * that runs in the drift batch and one people skip.
 */
export const collectCensus = (files: readonly string[] = sourceFiles()): Census => {
  assertFloor({
    check: 'check-effect-runtime-drift',
    name: 'source file(s) under src/',
    actual: files.length,
    min: MIN_SOURCE_FILES,
    why: 'Every assertion in this check would pass over an empty set, so the walk itself is the failure.',
  })

  const managedRuntimeSites: Site[] = []
  const scopedResources: Site[] = []
  const automationCompositions: Site[] = []
  const apiRunSites: Site[] = []
  const wantedCompositions = new Set(AUTOMATION_COMPOSITION_NAMES)
  let scopedTextOccurrences = 0

  for (const file of files) {
    const text = readFileSync(join(REPO_ROOT, file), 'utf8')
    // Counted over EVERY walked file, before the pre-filter, so the grep-side
    // number narrated below is the one a text scan of this corpus would give.
    scopedTextOccurrences += countOccurrences(text, SCOPED_CALLEE)
    // Cheap pre-filter: parsing every file is the cost, and most hold none of
    // the three tokens. A text hit is NOT the verdict — the AST decides — so a
    // comment mentioning `Effect.acquireRelease` only costs one wasted parse.
    if (
      !text.includes('ManagedRuntime') &&
      !text.includes('acquireRelease') &&
      !(file.startsWith(API_ROOT) && text.includes('Effect.run')) &&
      !AUTOMATION_COMPOSITION_NAMES.some((n) => text.includes(n))
    ) {
      continue
    }

    const sf = parseModule(join(REPO_ROOT, file), text)
    visitAll(sf, (node) => {
      const callee = memberCalleeOf(node)
      if (callee !== undefined && API_RUN_CALLEES.has(callee) && file.startsWith(API_ROOT)) {
        apiRunSites.push({ file, symbol: callee, line: lineOf(sf, node) })
        return
      }
      if (callee === 'ManagedRuntime.make') {
        managedRuntimeSites.push({
          file,
          symbol: enclosingFunctionName(node),
          line: lineOf(sf, node),
        })
        return
      }
      if (callee === SCOPED_CALLEE) {
        scopedResources.push({ file, symbol: callee, line: lineOf(sf, node) })
        return
      }
      // A composition is a `const <Name> = Layer.mergeAll(...)` DECLARATION, not
      // a mention. Counting mentions would report every importer.
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        wantedCompositions.has(node.name.text) &&
        node.initializer !== undefined &&
        memberCalleeOf(node.initializer) === 'Layer.mergeAll'
      ) {
        automationCompositions.push({
          file,
          symbol: node.name.text,
          line: lineOf(sf, node),
        })
      }
    })
  }

  return {
    fileCount: files.length,
    managedRuntimeSites,
    scopedResources,
    automationCompositions,
    apiRunSites,
    scopedTextOccurrences,
  }
}

/** The `Effect.run*` sites of each API directory, directories sorted. */
export const apiRunSitesByDirectory = (sites: readonly Site[]): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>()
  for (const site of sites) {
    const directory = apiDirectoryOf(site.file) ?? ''
    counts.set(directory, (counts.get(directory) ?? 0) + 1)
  }
  return new Map([...counts].sort(([a], [b]) => a.localeCompare(b)))
}

/** One problem per directory over its ceiling in {@link API_RUN_SITE_CEILINGS}. */
export const apiRunSiteProblems = (sites: readonly Site[]): readonly string[] => {
  const counts = apiRunSitesByDirectory(sites)
  return Object.entries(API_RUN_SITE_CEILINGS).flatMap(([directory, ceiling]) => {
    const count = counts.get(directory) ?? 0
    return count <= ceiling
      ? []
      : [
          `${count} \`Effect.run*\` site(s) in ${API_ROOT}${directory}/ against a ceiling of ` +
            `${ceiling}. A handler runs its whole program once through \`runHandlerEffect\` ` +
            `(ADR-055); compose the step into that program.`,
        ]
  })
}

// =============================================================================
// Manifest
// =============================================================================

const readManifest = (): Manifest => {
  if (!existsSync(MANIFEST_PATH)) {
    fail(
      `check-effect-runtime-drift: ${relative(REPO_ROOT, MANIFEST_PATH)} is missing. It is the ` +
        `allowlist this check compares against; without it the check asserts nothing. ` +
        `Recreate it with \`${UPDATE_COMMAND}\` and REVIEW the result before committing.`
    )
  }
  const parsed = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Partial<Manifest>
  const runtimes = parsed.managedRuntimeSites ?? []
  const compositions = parsed.automationCompositions ?? []
  if (runtimes.length === 0 || compositions.length === 0) {
    fail(
      `check-effect-runtime-drift: ${relative(REPO_ROOT, MANIFEST_PATH)} declares ` +
        `${runtimes.length} runtime site(s) and ${compositions.length} automation ` +
        `composition(s). An empty allowlist makes "nothing unlisted" trivially true, which is ` +
        `the one shape this check must never be in.`
    )
  }
  return {
    managedRuntimeSites: runtimes,
    automationCompositions: compositions,
    enforceScoped: parsed.enforceScoped === true,
  }
}

const keyOfRuntime = (s: { readonly file: string; readonly symbol: string }): string =>
  `${s.file}::${s.symbol}`
const keyOfComposition = (s: { readonly file: string; readonly name: string }): string =>
  `${s.file}::${s.name}`

const writeManifest = (census: Census, enforceScoped: boolean): void => {
  const body = {
    $comment:
      'Allowlist for scripts/drift/check-effect-runtime-drift.ts. Regenerate with ' +
      `\`${UPDATE_COMMAND}\` in the SAME commit as the change that moves a runtime. ` +
      'Never as a way to clear a red gate: every entry is a claim that a fiber runtime, ' +
      'or a merged automation layer, belongs exactly where it is.',
    managedRuntimeSites: census.managedRuntimeSites.map((s) => ({
      file: s.file,
      symbol: s.symbol,
    })),
    automationCompositions: census.automationCompositions.map((s) => ({
      file: s.file,
      name: s.symbol,
    })),
    enforceScoped,
  }
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(body, null, 2)}\n`)
}

// =============================================================================
// Reporting
// =============================================================================

const describe = (sites: readonly Site[]): readonly string[] =>
  sites.map((s) => `      ${s.file}:${s.line}  (${s.symbol})`)

const formatReport = (census: Census, manifest: Manifest, problems: readonly string[]): string =>
  [
    'Effect Runtime Drift found drift.',
    '',
    ...problems.map((p) => `  - ${p}`),
    '',
    `  ManagedRuntime.make sites found (${census.managedRuntimeSites.length}):`,
    ...describe(census.managedRuntimeSites),
    `  Automation runtime compositions found (${census.automationCompositions.length}):`,
    ...describe(census.automationCompositions),
    `  Scoped resources found (${census.scopedResources.length} \`${SCOPED_CALLEE}\` call(s), ` +
      `floor ${SCOPED_FLOOR}, ${manifest.enforceScoped ? 'ENFORCING' : 'report-only'}):`,
    ...describe(census.scopedResources),
    '',
    '  If a move is intentional, refresh the allowlist IN THE SAME COMMIT:',
    `      ${UPDATE_COMMAND}`,
  ].join('\n')

// =============================================================================
// The check
// =============================================================================

export const runEffectRuntimeDrift = (
  options: { readonly updateManifest?: boolean; readonly enforceScoped?: boolean } = {}
): DriftOutcome => {
  const census = collectCensus()

  if (options.updateManifest === true) {
    writeManifest(census, options.enforceScoped === true)
    return {
      ok: true,
      report:
        `Effect Runtime Drift — allowlist refrozen at ` +
        `${census.managedRuntimeSites.length} runtime site(s) and ` +
        `${census.automationCompositions.length} automation composition(s): ` +
        `${relative(REPO_ROOT, MANIFEST_PATH)}`,
    }
  }

  const manifest = readManifest()
  const enforceScoped = options.enforceScoped === true || manifest.enforceScoped

  const problems: string[] = []

  // I5 — equality, both directions.
  const foundRuntimes = new Set(census.managedRuntimeSites.map(keyOfRuntime))
  const allowedRuntimes = new Set(manifest.managedRuntimeSites.map(keyOfRuntime))
  for (const key of foundRuntimes) {
    if (!allowedRuntimes.has(key)) {
      problems.push(
        `UNLISTED ManagedRuntime.make at ${key}. A new fiber runtime owns a new Scope; a ` +
          `module-level one additionally breaks in-process E2E, where the server boots many ` +
          `times per process (specs/fixtures/server-inprocess.ts). Name it in the allowlist ` +
          `with a reason, or hand the work to an existing runtime.`
      )
    }
  }
  for (const key of allowedRuntimes) {
    if (!foundRuntimes.has(key)) {
      problems.push(
        `ALLOWLISTED ManagedRuntime.make at ${key} no longer exists. The allowlist is an ` +
          `equality, not a containment: a gate that goes green because what it watched was ` +
          `deleted is worse than no gate. Remove the entry deliberately.`
      )
    }
  }

  // I9 — equality, both directions.
  const foundCompositions = new Set(
    census.automationCompositions.map((s) => keyOfComposition({ file: s.file, name: s.symbol }))
  )
  const allowedCompositions = new Set(manifest.automationCompositions.map(keyOfComposition))
  for (const key of foundCompositions) {
    if (!allowedCompositions.has(key)) {
      problems.push(
        `UNLISTED automation runtime composition at ${key}. Two merged layer lists drift ` +
          `apart, and an automation then silently does nothing when it is started through the ` +
          `list that lacks a service it needs. Extend the single composition instead.`
      )
    }
  }
  for (const key of allowedCompositions) {
    if (!foundCompositions.has(key)) {
      problems.push(
        `ALLOWLISTED automation runtime composition ${key} no longer exists. If it was ` +
          `merged into the other one, that is the good outcome: refresh the allowlist in the same commit so the new ` +
          `count is the one being defended.`
      )
    }
  }

  // I6 — a floor, and only once enforcing.
  if (enforceScoped && census.scopedResources.length < SCOPED_FLOOR) {
    problems.push(
      `Only ${census.scopedResources.length} scoped resource(s) (\`${SCOPED_CALLEE}\` inside a ` +
        `\`Layer.effect\`, which is Effect 4's scoped layer constructor) against a floor of ` +
        `${SCOPED_FLOOR}. The scoped resources are the cron scheduler ` +
        `and the two pg listeners; a count below the floor means one of them went back to a ` +
        `\`start()\`/\`stop()\` class or a root \`runFork\` (standing rule E3).`
    )
  }

  // ADR-055 — a ceiling per API directory that holds one.
  problems.push(...apiRunSiteProblems(census.apiRunSites))

  const ok = problems.length === 0

  const apiRunCounts = [...apiRunSitesByDirectory(census.apiRunSites)]
    .map(([directory, count]) => `${directory} ${count}`)
    .join(', ')

  console.log(
    `  Effect Runtime Drift scope — parsed ${census.fileCount} non-test source file(s) under ` +
      `src/ (floor ${MIN_SOURCE_FILES}); ${census.managedRuntimeSites.length} ` +
      `ManagedRuntime.make site(s) against ${manifest.managedRuntimeSites.length} allowlisted, ` +
      `${census.automationCompositions.length} automation composition(s) against ` +
      `${manifest.automationCompositions.length} allowlisted, ${census.scopedResources.length} ` +
      `scoped resource(s) ` +
      `(${enforceScoped ? `ENFORCING, floor ${SCOPED_FLOOR}` : 'REPORT-ONLY'}). ` +
      `It PARSES rather than greps, measured on this run: \`${SCOPED_CALLEE}\` appears ` +
      `${census.scopedTextOccurrences} time(s) as TEXT across the same corpus where the AST ` +
      `finds ${census.scopedResources.length} call(s) — the remainder is docblock prose, on ` +
      `both the converted resources and the sites explaining why they cannot be. ` +
      `\`Layer.scoped\` is NOT counted: it does not exist in Effect 4, and \`Layer.effect\` ` +
      `is itself the scoped constructor. Not covered: a runtime built through an alias or ` +
      `a re-export (the call must read \`ManagedRuntime.make\` literally), the RELEASE half ` +
      `of a scoped resource (only the acquire is syntactically visible), and whether the ` +
      `single automation composition is CORRECT — only that there is one. ` +
      `\`Effect.run*\` sites under ${API_ROOT}: ${apiRunCounts === '' ? 'none' : apiRunCounts}; ` +
      `a helper running a program for a caller (\`runOnDomain\`) is not counted.`
  )

  return { ok, report: ok ? '' : formatReport(census, manifest, problems) }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

if (import.meta.main) {
  try {
    const outcome = runEffectRuntimeDrift({
      updateManifest: process.argv.includes('--update-manifest'),
      enforceScoped: process.argv.includes('--enforce-scoped'),
    })
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(outcome.report === '' ? '✓ Effect Runtime Drift — no drift' : outcome.report)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-effect-runtime-drift failed: ${message}`)
    process.exit(2)
  }
}
