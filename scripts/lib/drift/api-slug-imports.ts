/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reads the `api/<slug>/ -> api/<slug>/` import graph off `src/presentation/api/`.
 *
 * The READ half of Layout Drift's `api-cross-slug-edge` census; the classifier
 * that decides which of these imports is undeclared stays in
 * `scripts/drift/check-layout.ts` beside the other detectors. Split that way
 * because this half does I/O and AST work and the other half is pure — which is
 * what lets the canaries and the unit tests push synthetic edges through the
 * REAL classifier rather than through a copy of it.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { API_TIERS } from '../../../eslint/layout'
import { moduleReferencesIn, parseModule, resolveImportSpecifier } from '../ts-ast-reader'
import { REPO_ROOT, toRepoRelative, walkSync } from './walk'

/** The one tree this reader walks. */
export const API_ROOT = 'src/presentation/api'

/** Test and spec siblings, by path. */
const TEST_PATH = /\.(?:test|spec)\.tsx?$/

/** One resolved `api/<slug>/… -> api/<slug>/…` import. */
export interface ApiSlugImport {
  /** The importing file, repo-relative. */
  readonly path: string
  readonly from: string
  readonly to: string
  /** The specifier as written, for the finding. */
  readonly specifier: string
}

/**
 * The slug a path under `src/presentation/api/` belongs to, or `undefined`.
 *
 * `undefined` for the two ROOT files (`client.ts`, `compose-api-routes.ts`) and
 * for anything outside the tree: the pattern requires a segment AFTER the slug,
 * which is what separates a slug directory from a file sitting at the root.
 * `compose-api-routes.ts` imports every slug's `routes.ts` by design — it is the
 * composition root, and must not read as an edge from anywhere to everywhere.
 */
export const apiSlugOf = (path: string): string | undefined =>
  /^src\/presentation\/api\/([^/]+)\/.+$/.exec(path)?.[1]

/**
 * Every resolved cross-slug import under `src/presentation/api/`.
 *
 * Read through the AST (`moduleReferencesIn` + `resolveImportSpecifier`), never
 * by regex, for two measured reasons. A regex over `from '…'` matches the same
 * text inside a comment or a doc block, and this tree is heavily commented — a
 * phantom edge would make a census whose whole claim is "zero" report a finding
 * nobody can fix. And the first cut of this measurement DID use a regex, one
 * that disallowed newlines inside the clause, so it silently lost every
 * multi-line `import { a, b } from '…'`: it found three of the four real edge
 * kinds, looked entirely plausible, and missed `admin -> connections`.
 * Statement-level resolution has neither failure mode.
 *
 * A TIER is never a cross-slug edge in either direction — `runtime`,
 * `middleware` and `openapi` are reachable from every slug, which is what makes
 * them tiers. Tests are excluded: a test's home is decided by its subject, so a
 * spec reaching across slugs to build a fixture is coverage, not an edge.
 */
export const readApiSlugImports = (): readonly ApiSlugImport[] => {
  const tiers = new Set(API_TIERS)
  const files = walkSync({ root: join(REPO_ROOT, API_ROOT), extensions: ['.ts', '.tsx'] })
  const present = new Set(files)
  const found: ApiSlugImport[] = []

  for (const absolute of files) {
    const path = toRepoRelative(absolute)
    if (TEST_PATH.test(path)) continue
    const from = apiSlugOf(path)
    if (from === undefined || tiers.has(from)) continue

    const source = parseModule(absolute, readFileSync(absolute, 'utf8'))
    for (const reference of moduleReferencesIn(source)) {
      const resolved = resolveImportSpecifier(absolute, reference.specifier, (candidate) =>
        present.has(candidate)
      )
      if (resolved === undefined) continue
      const to = apiSlugOf(toRepoRelative(resolved))
      if (to === undefined || to === from || tiers.has(to)) continue
      found.push({ path, from, to, specifier: reference.specifier })
    }
  }
  return found
}
