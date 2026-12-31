/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * File and folder naming, DERIVED from `DIRECTORY_POLICY`.
 *
 * ## Why derived
 *
 * A hand-written pattern beside the kebab-case default restates a policy row, or
 * says nothing at all: a glob that matches only files whose names already end
 * `-error.ts` and then asks them to end `-error` can never fire, and still reads
 * as enforcement.
 *
 * So the map is generated from the same `DIRECTORY_POLICY` that `Layout Drift`
 * reads. One table, two readers, and no way for the gate and the linter to
 * answer the same question differently.
 *
 * ## The two semantics a reader has to hold
 *
 * **`check-file` ANDs.** It does not stop at the first matching glob: every
 * entry whose glob matches the path must also match the basename, so the
 * kebab-case default composes with the specific rows rather than being overridden
 * by them. (`suffixes()` in `scripts/drift/check-layout.ts` reads the same table
 * the same way, which is why the two agree.)
 *
 * **`ignoreMiddleExtensions: true` truncates at the FIRST dot**, so the pattern
 * is compared against `foo` for `foo.test.ts` as well as for `foo.ts`. That is
 * what lets one row govern a module and its co-located test without naming tests.
 * It also means a `require` entry of `*.ts` or `*.test.ts` collapses to `*` — a
 * catch-all that would silently neutralise every other shape in the same row.
 * {@link namingPattern} returns `undefined` for such a row and the row is
 * SKIPPED, because emitting a pattern that permits everything reads as a rule and
 * enforces nothing. Those directories are still governed: by kebab-case here, and
 * by `foreign-suffix` in `Layout Drift`, which compares FULL basenames and so can
 * still tell `*.ts` from `*.tsx`.
 *
 * ## What is NOT derived
 *
 * The kebab-case default for every file and every folder. It is the floor the
 * whole law rests on rather than a per-directory contract, and `DIRECTORY_POLICY`
 * deliberately does not restate it on 38 rows.
 */

import checkFilePlugin from 'eslint-plugin-check-file'
import { DIRECTORY_POLICY } from './layout-policy'
import type { DirectoryPolicy } from './layout-policy'
import type { Linter } from 'eslint'

/** Basename glob -> the stem `check-file` compares, or `undefined` for a catch-all. */
const stem = (shape: string): string | undefined => {
  const cut = shape.indexOf('.')
  const base = cut === -1 ? shape : shape.slice(0, cut)
  return base === '*' || base === '' ? undefined : base
}

/**
 * The `check-file` naming pattern for one policy row, or `undefined`.
 *
 * `undefined` means "this row cannot be expressed as a filename rule" — either it
 * has no `require` list, or one of its shapes reduces to `*`. Both are rows that
 * would enforce nothing; see the header for why emitting them anyway is worse
 * than omitting them.
 */
export const namingPattern = (row: DirectoryPolicy): string | undefined => {
  if (row.status !== 'current' || row.require.length === 0) return undefined
  const stems = row.require.map(stem)
  if (stems.some((value) => value === undefined)) return undefined
  const unique = [...new Set(stems as readonly string[])]
  // ALWAYS an extglob, even for a single shape. `check-file` validates each
  // pattern with `is-glob` before using it, so a bare `index` is rejected at
  // runtime with `There is an invalid pattern "index"` — on every file the glob
  // matches, which is how one policy row with no wildcard took out 92 files.
  // `@(index)` is a glob and means exactly the same thing.
  return `@(${unique.join('|')})`
}

/**
 * The generated map, specific rows first and the kebab default LAST.
 *
 * Order is presentational rather than semantic — `check-file` evaluates every
 * matching entry — but a reader scanning this config should meet the narrow rules
 * before the catch-all, the same way the policy table reads.
 */
export const buildNamingConvention = (
  policy: readonly DirectoryPolicy[] = DIRECTORY_POLICY
): Readonly<Record<string, string>> => {
  const map: Record<string, string> = {}
  for (const row of policy) {
    const pattern = namingPattern(row)
    if (pattern === undefined) continue
    map[row.glob] = pattern
  }
  // The floor: every file in both trees is kebab-case. Last, so a reader meets
  // the specific contracts first.
  map['**/*.{ts,tsx,js,jsx}'] = 'KEBAB_CASE'
  return map
}

export default [
  {
    files: ['src/**/*.{ts,tsx,js,jsx}', 'scripts/**/*.{ts,tsx,js,jsx}'],
    plugins: {
      'check-file': checkFilePlugin,
    },
    rules: {
      'check-file/filename-naming-convention': [
        'error',
        buildNamingConvention(),
        { ignoreMiddleExtensions: true },
      ],

      // Folder naming: kebab-case, with NO exemptions.
      //
      // Do not add an `ignoreWords` option for a new directory. A leading underscore
      // is a signal a reader has to be TOLD about, which is what the placement law
      // avoids.
      //
      // The Tier-2 schema-structure validator applies `camelToKebab` to BOTH sides
      // at EVERY level, so `systemSources` is a `system-sources/` folder.
      'check-file/folder-naming-convention': ['error', { 'src/**/': 'KEBAB_CASE' }],
    },
  },
] satisfies Linter.Config[]
