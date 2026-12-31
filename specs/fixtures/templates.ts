/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'

/**
 * Where the shipped templates live, for every spec that reads one.
 *
 * The templates are the fifth declared DATA tree under `src/` (ADR-035 A4):
 * `src/templates/<slug>/` holds one template, `src/templates/catalog.json`
 * indexes them. Specs name the tree through this module only, so a later move
 * is one constant here rather than a codemod across the corpus.
 *
 * Paths are REPO-RELATIVE (the CLI is spawned from the repository root) except
 * {@link templatesDir}, which is absolute for `readdirSync`/`readFileSync`.
 */
export const TEMPLATES_ROOT = 'src/templates'

/** The templates root as an absolute path. */
export const templatesDir = (): string => join(process.cwd(), TEMPLATES_ROOT)

/** One path inside a template, repo-relative: `templatePath('crm', 'seed')` is `src/templates/crm/seed`. */
export const templatePath = (slug: string, ...segments: readonly string[]): string =>
  [TEMPLATES_ROOT, slug, ...segments].join('/')

/** A template's entry config, repo-relative: `src/templates/<slug>/app.yaml`. */
export const templateConfig = (slug: string): string => templatePath(slug, 'app.yaml')
