/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where Sovrium's documentation lives, as one list.
 *
 * ## Why this is one list
 *
 * The manual lives in two places: `*.docs.md` fragments co-located with the code
 * they document, and the cross-cutting articles under `src/docs/`. The published
 * documentation is generated from it (ADR-038), so the manual is the whole
 * corpus the gates check here.
 *
 * One private constant per gate would mean as many chances to add a root to only
 * some of them. That failure is SILENT in every one of those gates, and in
 * the worst possible direction: a documented `type:` value AppSchema rejects, a
 * `sovrium <verb>` that no longer dispatches, a config fence with a property
 * name the decoder refuses — each stays green for exactly as long as the gate
 * is not looking at the file that carries it. Coverage loss reads identically
 * to correctness.
 *
 * So the roots are declared ONCE, here, and every gate that walks documentation
 * takes this list.
 *
 * ## What counts as documentation under `src/`
 *
 * Not every markdown file. Two shapes, by the placement rule:
 *
 *   - a fragment named `<feature>.docs.md`, anywhere under `src/`, beside the
 *     code it documents.
 *   - any `.md` under `src/docs/` — the cross-cutting articles, which belong
 *     to no single feature.
 *
 * The filter is a DECLARATION rather than "every `.md` we happen to find": an
 * internal note dropped beside a schema is not an article, and admitting it
 * would put prose nobody publishes through the published-docs gates.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT, walkSync } from './drift/walk'
import { posixRelative } from './posix-path'

/**
 * The trees every documentation gate walks, repo-relative. Still a LIST of one,
 * deliberately: a second root is one entry here and every gate follows.
 */
export const DOCS_ROOTS: readonly string[] = ['src']

/** Whether a repo-relative path is part of the in-binary manual. */
export const isManualPath = (path: string): boolean =>
  path.endsWith('.docs.md') || (path.startsWith('src/docs/') && path.endsWith('.md'))

/**
 * Whether a repo-relative path is part of an Agent Skill Sovrium ships to its
 * users (ADR-035 A2): the entry file `src/skills/<name>/SKILL.md`, or a file
 * one level deep under that skill's `references/`.
 *
 * Deliberately NOT part of {@link isManualPath}. A skill is not the manual —
 * `sovrium docs` never renders one — so widening that predicate would put
 * skill prose through the manual's renderer and census. What the two share is
 * that both are PUBLIC prose, shipped verbatim in the binary; that is
 * {@link isPublicProsePath}.
 *
 * Three boundaries, each held by a test:
 *
 *   - `evals/` is excluded. Evaluations are internal fixtures, never embedded
 *     and never written into a user's project.
 *   - `references/` is exactly one level deep, as the Agent Skills format
 *     requires; `references/x/y.md` is not a skill file.
 *   - the entry file's name is exact. The format is discovered by the literal
 *     name `SKILL.md`, so `Skill.md` is not an entry file anywhere.
 *
 * Plus the loose agent files, `src/skills/<kebab>.agent.md` directly under the
 * tree (ADR-035 A2.9): a Claude Code subagent written into the user's project
 * from the same payload, so it is the same public prose under the same gates.
 */
export const isSkillPath = (path: string): boolean =>
  /^src\/skills\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\.agent\.md|\/(?:SKILL\.md|references\/[^/]+\.md))$/.test(
    path
  )

/**
 * Whether a repo-relative path is prose that ships to the public verbatim: the
 * in-binary manual, or an Agent Skill. `Docs Internal References` reads this set.
 */
export const isPublicProsePath = (path: string): boolean => isManualPath(path) || isSkillPath(path)

/** The tree Agent Skills live in, repo-relative (ADR-035 A2). */
export const SKILLS_ROOT = 'src/skills'

/**
 * Every Agent Skill file under {@link SKILLS_ROOT}, repo-relative and sorted —
 * the `SKILL.md` entries and their one-level `references/`, never `evals/`.
 *
 * Returns `[]` while the tree does not exist, and ONLY then: the tree is
 * declared ahead of its first skill (a `'target'` row in the layout policy),
 * and an absent declared tree is an empty corpus rather than an unreadable one.
 * Once the directory exists, an unreadable one still throws, as every walk here
 * does.
 */
export const collectSkillsCorpus = (repoRoot: string = REPO_ROOT): readonly string[] => {
  const root = join(repoRoot, SKILLS_ROOT)
  if (!existsSync(root)) return []
  return walkSync({ root, extensions: ['.md'] })
    .map((absolute) => posixRelative(repoRoot, absolute))
    .filter(isSkillPath)
    .toSorted((a, b) => a.localeCompare(b))
}

/**
 * Every PUBLIC-PROSE file across {@link DOCS_ROOTS}: the manual plus the Agent
 * Skills (ADR-035 A2), repo-relative and sorted.
 *
 * The corpus of the gates that check what prose CLAIMS about the product — a
 * `sovrium <verb>` that dispatches, a `type:` value AppSchema accepts, a config
 * fence that decodes, a `src/` path that exists. A skill makes the same claims
 * to an agent that acts on them, so it is held to the same checks.
 *
 * It REPLACED a manual-only `collectDocsCorpus` rather than sitting beside it:
 * those four gates were that collector's only readers. The gates about the
 * manual as a DOCUMENT — its links, its coverage, its sections — keep their own
 * walks over {@link isManualPath}, because a skill is not an article.
 *
 * Sorted so a census is a function of the corpus rather than of the order a
 * directory walk returned, which is what makes two runs comparable at all.
 */
export const collectPublicProseCorpus = (
  roots: readonly string[] = DOCS_ROOTS
): readonly string[] =>
  roots
    .flatMap((root) =>
      walkSync({ root: join(REPO_ROOT, root), extensions: ['.md'] }).map((absolute) =>
        posixRelative(REPO_ROOT, absolute)
      )
    )
    .filter((path) => !path.startsWith('src/') || isPublicProsePath(path))
    .toSorted((a, b) => a.localeCompare(b))
