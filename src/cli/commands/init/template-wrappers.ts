/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The wrapper files rendered beside a template's config from its
 * `template.yaml`, and the one place they are written.
 *
 * A project scaffolded by `sovrium init --template` gets `CLAUDE.md` and
 * `.env.example`, each written only where the project has none, so a file the
 * template checks in, or the user already wrote, wins. A template ships only
 * inside the binary; its source is `src/templates/<slug>` of the public
 * repository, and no separate template repository is published.
 *
 * The `published` option renders three more files (`README.md`, the MIT
 * `LICENSE` and, for a web-facing template with a `public/`,
 * `public/README.md`). They were written for the per-template repositories,
 * which are retired; `init` never asks for them.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PUBLIC_README_BODY } from './scaffold-content'
import { renderTemplateClaudeMd } from './template-claude-md'
import { renderTemplateEnvExample } from './template-env'
import { renderTemplateReadme, TEMPLATE_LICENSE_MIT } from './template-mirror'
import type { TemplateFacts } from './template-facts'
import type { TemplateManifest } from './template-manifest'

/** What the wrappers are rendered from: the template's slug, its manifest and its facts. */
export interface TemplateWrapperSource {
  readonly slug: string
  readonly manifest: TemplateManifest
  readonly facts: TemplateFacts
}

/**
 * Which wrappers to render. `demo` is false under `init --no-demo`, which drops
 * the manifest's demo line from `CLAUDE.md`. `published` asks for the files of
 * the retired per-template repositories as well, which `init` never does;
 * `webFacing` is the catalogue's headless rule, the same one `init` applies when
 * it decides on a `public/`.
 */
export interface TemplateWrapperOptions {
  readonly demo: boolean
  readonly published?: { readonly webFacing: boolean }
}

/** The retired per-template repositories' own files, which a project never receives. */
const publishedWrappers = (
  { slug, manifest, facts }: TemplateWrapperSource,
  webFacing: boolean
): ReadonlyArray<readonly [string, string]> => [
  ['README.md', renderTemplateReadme(manifest, facts, slug)],
  ['LICENSE', TEMPLATE_LICENSE_MIT],
  ...(facts.hasPublic && webFacing ? [['public/README.md', PUBLIC_README_BODY] as const] : []),
]

/** Every wrapper file of one template, as `[path relative to the tree root, content]`. */
export const renderTemplateWrappers = (
  source: TemplateWrapperSource,
  options: TemplateWrapperOptions
): ReadonlyArray<readonly [string, string]> => [
  ['CLAUDE.md', renderTemplateClaudeMd(source.manifest, source.facts, { demo: options.demo })],
  ['.env.example', renderTemplateEnvExample(source.manifest, source.facts)],
  ...(options.published === undefined
    ? []
    : publishedWrappers(source, options.published.webFacing)),
]

/** Write `content` at `path` unless something is there, creating its directory; whether it wrote. */
const writeIfAbsent = (path: string, content: string): boolean => {
  if (existsSync(path)) return false
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return true
}

/**
 * Write the template's wrapper files into `destDir`, each only where the tree
 * has none. Returns the relative paths written, in rendering order.
 */
export const writeTemplateWrappers = (
  destDir: string,
  source: TemplateWrapperSource,
  options: TemplateWrapperOptions
): readonly string[] =>
  renderTemplateWrappers(source, options).flatMap(([relPath, content]) =>
    writeIfAbsent(join(destDir, relPath), content) ? [relPath] : []
  )
