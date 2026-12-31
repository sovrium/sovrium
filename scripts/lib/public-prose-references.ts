/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the PUBLIC PROSE may not say: the manual (`*.docs.md`, `src/docs/**`) and
 * the Agent Skills (`src/skills/<name>/SKILL.md` and its `references/`).
 *
 * That prose, like the release notes, is read from the binary by someone who has
 * no checkout, so a reference to a file of the repository is a dead end there.
 * {@link INTERNAL_REFERENCE} is the one pattern, shared with the release analysis
 * (`public-changelog-internal-ids.ts`), `Library Entry Validity` and
 * `Issue Taxonomy Drift`; {@link checkPublicProseTree} applies it to the tree for
 * `Docs Internal Reference Drift`.
 */

import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { isPublicProsePath } from './docs-corpus'
import { walkSync } from './drift/walk'
import { FORGE_HOST, INTERNAL_ID } from './internal-reference'

/**
 * The shape of a reference written for a reader INSIDE the repository:
 *
 *   DEC-NNN / GD-NNN   a decision record
 *   ADR-NNN            an architecture decision record
 *   US-<AREA>          a user story
 *   <PREFIX>-…-NNN     a spec id
 *   git.<domain>       a self-hosted forge
 *
 * A blocklist rather than an allowlist, deliberately: the changelog has an
 * enclosing grammar (`- **<scope>**:`) an allowlist can close over, and free
 * prose has none. The grammars live in `scripts/lib/internal-reference.ts`,
 * shared with the manual generator and the comment drift check.
 */
export const INTERNAL_REFERENCE = new RegExp(`${INTERNAL_ID.source}|${FORGE_HOST.source}`)

export interface ProseTreeReport {
  /** Root-relative paths the walk read, sorted. */
  readonly files: readonly string[]
  /** One `path:line: [reason] text` line per leak. */
  readonly leaks: readonly string[]
}

/**
 * The leaks in ONE public-prose file, as `path:line: [reason] text` lines: every
 * line matching {@link INTERNAL_REFERENCE}. Pure — {@link checkPublicProseTree}
 * maps it over a tree, and `scripts/drift/check-docs-internal-references.ts` runs
 * its canaries through it.
 */
export const findPublicProseLeaks = (path: string, text: string): readonly string[] =>
  text
    .split('\n')
    .flatMap((line, index) =>
      INTERNAL_REFERENCE.test(line)
        ? [`${path}:${index + 1}: [internal-reference] ${line.trim()}`]
        : []
    )

/**
 * Every public-prose file under `root` (any tree laid out like the repository),
 * checked for internal references.
 *
 * Selection is {@link isPublicProsePath} on the path RELATIVE to `root`, so
 * `evals/` under a skill is never read — it is not public prose and never
 * ships inside the binary. Walks `<root>/src` only: every public-prose path
 * starts there, and a missing `src/` throws rather than reading as clean.
 */
export const checkPublicProseTree = (root: string): ProseTreeReport => {
  const files = walkSync({ root: join(root, 'src'), extensions: ['.md'] })
    .map((absolute) => relative(root, absolute).split(sep).join('/'))
    .filter(isPublicProsePath)
  const leaks = files.flatMap((path) =>
    findPublicProseLeaks(path, readFileSync(join(root, path), 'utf-8'))
  )
  return { files, leaks }
}
