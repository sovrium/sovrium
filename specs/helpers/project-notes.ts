/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * READ A PROJECT AS AN AI CLIENT READS IT AT THE START.
 *
 * A project scaffolded by `sovrium init` hands every AI client one brief,
 * `AGENTS.md`, and a `CLAUDE.md` that only imports it. A project from before
 * that layout has the brief in `CLAUDE.md` itself. So the brief is read as a
 * client loads it: `AGENTS.md` when there is one, else `CLAUDE.md`.
 *
 * The brief points at `PRODUCT.md`, the business brief that carries what a
 * template says about itself (its sections, its "Coming from" steps, its
 * parity). A criterion about "what the scaffold tells its AI" reads both, in
 * that order: it holds wherever the sentence lives, and fails only when the
 * project no longer says it at all.
 */

/** The portable brief every AI client reads first. */
export const BRIEF_FILE = 'AGENTS.md'

/** The file Claude Code reads; the brief itself in a project from before `AGENTS.md`. */
export const CLAUDE_FILE = 'CLAUDE.md'

/** The business brief the project's brief points at. */
export const PRODUCT_FILE = 'PRODUCT.md'

const readIfPresent = (path: string): string =>
  existsSync(path) ? readFileSync(path, 'utf-8') : ''

/** The brief of the project in `dir`, as a client loads it: `AGENTS.md`, else `CLAUDE.md`. */
export function projectBriefSync(dir: string): string {
  const portable = join(dir, BRIEF_FILE)
  return existsSync(portable)
    ? readFileSync(portable, 'utf-8')
    : readIfPresent(join(dir, CLAUDE_FILE))
}

/** What an AI reads about the project in `dir` at the start: the brief, then `PRODUCT.md`. */
export function projectNotesSync(dir: string): string {
  return `${projectBriefSync(dir)}\n${readIfPresent(join(dir, PRODUCT_FILE))}`
}

/**
 * The first line of the part of the brief every scaffold shares, bare or from
 * any template: what a template writes about itself sits above it.
 */
export const SHARED_PART_MARKER = 'A [Sovrium](https://sovrium.com) application'

/**
 * What the template in `dir` says about itself: the brief above its shared
 * part, then `PRODUCT.md`. A sentence only the engine's shared part carries is
 * not the template's, so it is left out.
 */
export function projectTemplateNotesSync(dir: string): string {
  const brief = projectBriefSync(dir)
  const shared = brief.indexOf(SHARED_PART_MARKER)
  const own = shared === -1 ? brief : brief.slice(0, shared)
  return `${own}\n${readIfPresent(join(dir, PRODUCT_FILE))}`
}

/** {@link projectTemplateNotesSync}, for an async caller. */
export function projectTemplateNotes(dir: string): Promise<string> {
  return Promise.resolve(projectTemplateNotesSync(dir))
}

/** {@link projectBriefSync}, for an async caller. */
export function projectBrief(dir: string): Promise<string> {
  return Promise.resolve(projectBriefSync(dir))
}

/** {@link projectNotesSync}, for an async caller. */
export function projectNotes(dir: string): Promise<string> {
  return Promise.resolve(projectNotesSync(dir))
}
