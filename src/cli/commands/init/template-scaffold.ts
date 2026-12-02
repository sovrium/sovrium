/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium init --template <slug>` takes from an embedded template tree,
 * and the wrapper files it renders beside it.
 *
 * A template directory holds config, its `seed/` and `public/`, and one
 * `template.yaml` of prose. `init` copies the config into the project and
 * renders `CLAUDE.md` and `.env.example` from the manifest; it never copies the
 * manifest, the published repository's own `README.md` and `LICENSE`, or a
 * host's deploy manifest (`scalingo.json`, `.buildpacks`, `Procfile`): a
 * project deploys with `sovrium deploy`, or by running the binary anywhere.
 * Nor does it copy the design records a template commits (`PRODUCT.md`,
 * `DESIGN.md`, anything under `.impeccable/`): `init` writes them afresh, and
 * add-only (`design-records.ts`), so a committed copy must not land first.
 */

import { stopCommand } from '@/cli/runtime/run-command'
import { collectTemplateFacts, isTemplateConfigText } from './template-facts'
import { decodeTemplateManifest, TEMPLATE_MANIFEST_FILE } from './template-manifest'
import { writeTemplateWrappers } from './template-wrappers'
import type { TemplateCatalogFacts } from './template-facts'
import type { TemplateManifest } from './template-manifest'

/** Files of a template directory that describe the template and are never copied out of it. */
export const TEMPLATE_META_FILES: ReadonlySet<string> = new Set([TEMPLATE_MANIFEST_FILE])

/**
 * Root files a project never receives from the template tree: the published
 * repository's own README and licence, which are statements about that
 * repository, a hosting provider's deploy manifest, and the design records
 * `init` renders itself.
 */
const NEVER_SCAFFOLDED: ReadonlySet<string> = new Set([
  'README.md',
  'LICENSE',
  'scalingo.json',
  '.buildpacks',
  'Procfile',
  'PRODUCT.md',
  'DESIGN.md',
])

/** The folder of the design sidecar and surface briefs, which `init` renders too. */
const DESIGN_RECORDS_DIR = '.impeccable/'

/** Whether `init` copies this template file (a path relative to the template root). */
export const isScaffoldedTemplateFile = (relPath: string): boolean =>
  !TEMPLATE_META_FILES.has(relPath) &&
  !NEVER_SCAFFOLDED.has(relPath) &&
  !relPath.startsWith(DESIGN_RECORDS_DIR)

/**
 * The template's `template.yaml`, decoded, or `undefined` for a tree that has
 * none. `tree` maps each path relative to the template root to its embedded
 * path. A manifest that does not decode exits 1: an embedded template whose
 * manifest is unreadable is a build defect, not a user error, and the binary
 * cannot scaffold that template at all.
 */
export const readTemplateManifest = async (
  slug: string,
  tree: Readonly<Record<string, string>>
): Promise<TemplateManifest | undefined> => {
  const manifestPath = tree[TEMPLATE_MANIFEST_FILE]
  if (manifestPath === undefined) return undefined
  const decoded = decodeTemplateManifest(await Bun.file(manifestPath).text())
  if (decoded._tag === 'Success') return decoded.success
  return stopCommand(
    1,
    `Error: template ${slug} ships an unreadable ${TEMPLATE_MANIFEST_FILE}: ${decoded.failure.message}`
  )
}

/**
 * Write the template's `CLAUDE.md` and `.env.example`, rendered from its
 * `template.yaml`, unless the project already has them (`init` never
 * overwrites a file it did not just create), through the writer the mirror
 * publisher shares (`template-wrappers.ts`). A template tree with no manifest
 * keeps the files it checks in, which the tree copy already wrote.
 *
 * `tree` is the tree actually scaffolded (without the demo under `--no-demo`),
 * so the facts count what was written. `catalogEntry` is the template's
 * catalogue entry, handed to the facts exactly as the mirror publisher hands
 * it, so a project and the published repository render the same
 * `.env.example`. `demo` is false when the demo was left out, which drops the
 * manifest's demo line from `CLAUDE.md`. Returns the relative paths written.
 */
export const writeRenderedTemplateWrappers = async (
  slug: string,
  tree: Readonly<Record<string, string>>,
  targetDir: string,
  context: {
    readonly manifest: TemplateManifest | undefined
    readonly catalogEntry?: TemplateCatalogFacts
    readonly demo: boolean
  }
): Promise<readonly string[]> => {
  const { manifest, catalogEntry, demo } = context
  if (manifest === undefined) return []
  const texts = await Promise.all(
    Object.entries(tree).map(
      async ([relPath, embedded]) =>
        [relPath, isTemplateConfigText(relPath) ? await Bun.file(embedded).text() : ''] as const
    )
  )
  const facts = collectTemplateFacts(slug, Object.fromEntries(texts), catalogEntry)
  return writeTemplateWrappers(targetDir, { slug, manifest, facts }, { demo })
}
