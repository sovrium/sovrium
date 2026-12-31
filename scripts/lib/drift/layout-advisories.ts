/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Layout Drift rules that read the vocabulary tables. A rule listed in
 * `PENDING_FLIPS` is REPORT-ONLY; the others enforce.
 *
 * ## Why they live here and not in `scripts/drift/check-layout.ts`
 *
 * That gate is frozen at its own physical-line ceiling by `File Size Ceilings` (a
 * baselined file may not grow), so a rule added inside it would have had to buy
 * its lines by deleting rationale. This module takes the precedent the gate's
 * header records for `explainPath`: what leaves is a part that reads TABLES — the
 * vocabulary in `eslint/layout.ts` — rather than the part that walks the tree.
 * The gate wires it in with three lines (the per-entry audit, one entry fact, the
 * canaries) and reports its findings like any other rule's, grouped by id,
 * labelled when the rule is report-only.
 *
 * ## What each rule reports (audit findings in brackets)
 *
 * | rule | finding | status |
 * |---|---|---|
 * | `models-child-not-in-manifest` | a `src/domain/models/<x>/` outside `MODELS_CHILDREN`, or a loose file in `models/` | enforcing |
 * | `import-subarea` | a `models/import/` root file a sub-area claims, or an undeclared sub-area | enforcing |
 * | `unknown-api-slug` | a `models/api/<dir>/` that is not one of the canonical slugs | enforcing |
 * | `loose-use-case` | a file directly in `application/use-cases/` | enforcing |
 * | `pure-logic-in-application` | a use-case importing no Effect, port, infrastructure, driver or host API | advisory |
 *
 * ## The `models/api` law
 *
 * The directories are SLUGS, with no allow-list, although a story names an `/api/<x>` URL
 * segment: `API_ROUTE_FOLDS` in `eslint/layout.ts` says where a non-slug route group's
 * contract lives (`/api/scim` -> `models/api/auth/scim.ts`), this rule names that home in
 * its finding, and the validator (`scripts/progress/api-schema-structure.ts`) accepts the
 * home as satisfying the route group. Below the slug directory a segment is still a URL
 * sub-resource, which is all `SLUG_ALIAS_EXEMPT_PREFIXES` exempts. `combinators/` is the
 * one directory no URL names; its files dissolve into the root envelope and `tables/`.
 *
 * Nothing here is run directly, and there is no `import.meta.main` shim — the
 * written membership rule for `scripts/lib/`.
 */

import {
  IMPORT_SUBAREAS,
  MODELS_CHILDREN,
  SLUG_ALIASES,
  SLUGS,
  apiRouteFoldFor,
  importSubareaFor,
  isSlug,
} from '../../../eslint/layout'
import { withoutComments } from '../ts-ast-reader'
import { runCanaries, type Canary } from './canaries'

/** The facts these rules read — a structural subset of check-layout's `LayoutEntry`. */
export interface AdvisoryEntry {
  readonly path: string
  readonly isTest: boolean
  readonly isGenerated: boolean
  /**
   * Use-cases only: does the file import Effect, a port, infrastructure, a
   * driver, or touch a host API? `undefined` everywhere else, and in a probe
   * that does not set it — an unknown is never a finding.
   */
  readonly effectful?: boolean
}

/** One finding, in check-layout's `LayoutFinding` shape. */
export interface AdvisoryFinding {
  readonly rule: string
  readonly path: string
  readonly detail: string
}

const MODELS = 'src/domain/models/'
const IMPORT_ROOT = `${MODELS}import/`
const API_ROOT = `${MODELS}api/`
const USE_CASES = 'src/application/use-cases/'

/**
 * What makes a use-case a use-case rather than domain code in the wrong layer.
 *
 * Read off the decision tree's steps 3 and 5: a module that imports no driver or
 * framework is DOMAIN, and one that orchestrates ports in an Effect program is
 * APPLICATION. So the markers are an import of `effect`, of a port (by alias or
 * by a relative `ports/` path), of `@/infrastructure`, of a driver or framework
 * (`node:*`, `bun`, `hono`, `drizzle-orm`, `better-auth`, `react`), or a host
 * API read (`Bun.`, `process.env`). Anchored on `from '` so the docblock that
 * DISCUSSES an import does not count as one (comments are stripped first, in
 * {@link effectfulFact}) — a type-only import counts,
 * because an exported `Effect.Effect<A, E, R>` signature is the application
 * shape whether or not a value crosses.
 */
const EFFECTFUL =
  /from '(?:effect(?:\/[^']*)?|@\/infrastructure\/[^']*|@\/application\/ports\/[^']*|node:[^']*|bun(?::[^']*)?|hono(?:\/[^']*)?|drizzle-orm(?:\/[^']*)?|better-auth(?:\/[^']*)?|react(?:-dom)?(?:\/[^']*)?)'|from '(?:\.{1,2}\/)+(?:[^']*\/)?ports\/|\bBun\.|\bprocess\.env\b/

/** The entry fact the gate gathers for {@link pureLogic}; `undefined` off the use-case tree. */
export const effectfulFact = (path: string, text: string): boolean | undefined => {
  if (!path.startsWith(USE_CASES) || !/\.tsx?$/.test(path)) return undefined
  // Cheap pass first: a file the raw text cannot match never pays for the
  // comment strip. The strip is what keeps a docblock that DISCUSSES
  // `from 'effect'` or `process.env` from counting as using it.
  return EFFECTFUL.test(text) && EFFECTFUL.test(withoutComments(text, path))
}

const finding = (rule: string, path: string, detail: string): readonly AdvisoryFinding[] => [
  { rule, path, detail },
]

const modelsManifest = (path: string, segments: readonly string[]): readonly AdvisoryFinding[] => {
  if (!path.startsWith(MODELS)) return []
  const child = segments[3]
  if (child === undefined) return []
  if (segments.length === 4) {
    return finding(
      'models-child-not-in-manifest',
      path,
      `\`models/\` holds no loose file; its children are exactly {${MODELS_CHILDREN.join(', ')}}`
    )
  }
  return MODELS_CHILDREN.includes(child)
    ? []
    : finding(
        'models-child-not-in-manifest',
        path,
        `\`models/${child}/\` is not a declared child; allowed: {${MODELS_CHILDREN.join(', ')}}`
      )
}

const importSubarea = (path: string, segments: readonly string[]): readonly AdvisoryFinding[] => {
  if (!path.startsWith(IMPORT_ROOT)) return []
  const name = segments.at(-1) ?? ''
  if (segments.length === 5) {
    const subarea = importSubareaFor(name)
    return subarea === undefined
      ? []
      : finding(
          'import-subarea',
          path,
          `a ${subarea} file at the \`import/\` root; it belongs in \`import/${subarea}/\``
        )
  }
  const dir = segments[4] ?? ''
  if (!IMPORT_SUBAREAS.includes(dir)) {
    return finding(
      'import-subarea',
      path,
      `\`import/${dir}/\` is not a declared sub-area; allowed: {${IMPORT_SUBAREAS.join(', ')}}`
    )
  }
  const claimed = importSubareaFor(name)
  return claimed === undefined || claimed === dir
    ? []
    : finding('import-subarea', path, `a ${claimed} file inside \`import/${dir}/\``)
}

const apiSlug = (path: string, segments: readonly string[]): readonly AdvisoryFinding[] => {
  if (!path.startsWith(API_ROOT) || segments.length <= 5) return []
  const dir = segments[4] ?? ''
  if (isSlug(dir)) return []
  // The RAW alias table, not `slugAliasFor`: that resolver applies
  // `SLUG_ALIAS_EXEMPT_PREFIXES`, which exempts this whole tree and would answer
  // `undefined` for every directory here — the very blindness this rule reports.
  const fold = SLUG_ALIASES[dir]
  const route = apiRouteFoldFor(dir)
  return finding(
    'unknown-api-slug',
    path,
    route !== undefined
      ? `\`models/api/${dir}/\` is the \`/api/${dir}\` route group; its contract lives at \`models/api/${route.slug}/${route.home}\` (API_ROUTE_FOLDS)`
      : fold === undefined
        ? `\`models/api/${dir}/\` is not one of the ${SLUGS.length} feature slugs; fold it into the slug that owns its endpoints and add an API_ROUTE_FOLDS row if a route group is named after it`
        : `\`models/api/${dir}/\` is a spelling of \`${fold}\`; fold it into \`models/api/${fold}/\``
  )
}

const looseUseCase = (path: string, segments: readonly string[]): readonly AdvisoryFinding[] =>
  path.startsWith(USE_CASES) && segments.length === 4
    ? finding(
        'loose-use-case',
        path,
        '`use-cases/` holds no loose file; its children are the feature slugs — move it to `use-cases/<slug>/`'
      )
    : []

const pureLogic = (entry: AdvisoryEntry): readonly AdvisoryFinding[] =>
  entry.effectful === false && !/\/index\.tsx?$/.test(entry.path)
    ? finding(
        'pure-logic-in-application',
        entry.path,
        'imports no Effect, port, infrastructure, driver or host API — decision-tree step 3 says DOMAIN; move it with a co-located test, import-graph leaves first'
      )
    : []

/** Every advisory finding for one entry. PURE — what the canaries drive. */
export const auditAdvisories = (entry: AdvisoryEntry): readonly AdvisoryFinding[] => {
  if (entry.isTest || entry.isGenerated || entry.path.endsWith('.docs.md')) return []
  const segments = entry.path.split('/')
  return [
    ...modelsManifest(entry.path, segments),
    ...importSubarea(entry.path, segments),
    ...apiSlug(entry.path, segments),
    ...looseUseCase(entry.path, segments),
    ...pureLogic(entry),
  ]
}

interface AdvisoryProbe {
  readonly entry: AdvisoryEntry
  readonly rule?: string
}

const at = (path: string, effectful?: boolean): AdvisoryEntry => ({
  path,
  isTest: false,
  isGenerated: false,
  ...(effectful === undefined ? {} : { effectful }),
})

/**
 * One flag probe per rule, plus the silent shapes each rule must leave alone.
 * Synthetic paths, never real ones: a canary that names a real file is a canary
 * that goes red the day that file moves.
 */
const CANARIES: readonly Canary<AdvisoryProbe>[] = [
  {
    name: 'an undeclared models child',
    input: { entry: at('src/domain/models/shared/x.ts'), rule: 'models-child-not-in-manifest' },
    expect: 'flag',
    why: 'the models manifest stopped being read, so a fifth models/ sibling lands unnoticed',
  },
  {
    name: 'a flow file at the import root',
    input: { entry: at('src/domain/models/import/flow-x-service.ts'), rule: 'import-subarea' },
    expect: 'flag',
    why: 'the import cluster classifier stopped matching, so the flat directory reads as settled',
  },
  {
    name: 'a vendor adapter at the import root',
    input: { entry: at('src/domain/models/import/zapier-x-service.ts'), rule: 'import-subarea' },
    expect: 'flag',
    why: 'the vendor prefixes stopped matching, so product adapters read as shared core',
  },
  {
    name: 'the import core stays at the root',
    input: { entry: at('src/domain/models/import/canonical-x.ts') },
    expect: 'silent',
    why: 'the sub-area rule widened to the shared core, which has no sub-area to go to',
  },
  {
    name: 'a non-slug api directory',
    input: { entry: at('src/domain/models/api/combinators/x.ts'), rule: 'unknown-api-slug' },
    expect: 'flag',
    why: 'the api slug check reads the exempted alias resolver again and goes blind to the tree',
  },
  {
    name: 'a canonical api slug',
    input: { entry: at('src/domain/models/api/tables/x.ts') },
    expect: 'silent',
    why: 'the api slug check inverted and reports the canonical directories',
  },
  {
    name: 'a loose use-case',
    input: { entry: at('src/application/use-cases/x.ts'), rule: 'loose-use-case' },
    expect: 'flag',
    why: 'the use-case root check stopped matching, so loose files there read as placed',
  },
  {
    name: 'a pure use-case',
    input: {
      entry: at('src/application/use-cases/tables/x.ts', false),
      rule: 'pure-logic-in-application',
    },
    expect: 'flag',
    why: 'the purity fact is no longer read, so domain logic in application is invisible again',
  },
  {
    name: 'an effectful use-case',
    input: { entry: at('src/application/use-cases/tables/x.ts', true) },
    expect: 'silent',
    why: 'the purity rule inverted and reports every Effect program',
  },
  {
    name: 'an unknown purity fact is never a finding',
    input: { entry: at('src/application/use-cases/tables/x.ts') },
    expect: 'silent',
    why: 'a probe or a corpus that did not gather the fact would report every use-case as pure',
  },
]

/** Throws through `runCanaries` when a rule here stopped classifying. */
export const runAdvisoryCanaries = (): void =>
  runCanaries('check-layout (advisories)', CANARIES, ({ entry, rule }) => {
    const found = auditAdvisories(entry)
    return rule === undefined ? found.length > 0 : found.some((hit) => hit.rule === rule)
  })
