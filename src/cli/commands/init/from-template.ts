/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium init --template <name>` from a template embedded in the binary: the
 * catalogue lookup, and the copy of the template's tree into the project.
 * Remote templates are `remote-template.ts`; the strategy is chosen in
 * `init.ts`.
 */

import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Effect } from 'effect'
import { configurationFilesOf, replaceProjectFiles } from '@/cli/commands/init/replaced-files'
import { resolveBundledTemplate, resolveTemplateSlug } from '@/cli/commands/init/template-aliases'
import { declaresDemo, demoNotice, isDemoFile } from '@/cli/commands/init/template-demo'
import {
  isScaffoldedTemplateFile,
  readTemplateManifest,
  writeRenderedTemplateWrappers,
} from '@/cli/commands/init/template-scaffold'
import { isHeadlessEntry, readEmbeddedTemplateCatalog } from '@/cli/commands/templates-catalog'
import { refuseCommand, stopCommand } from '@/cli/runtime/run-command'
import { embeddedTemplateDir } from '@/infrastructure/assets/embedded-static-assets'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { TemplateManifest } from '@/cli/commands/init/template-manifest'
import type { TemplateCatalog } from '@/cli/commands/templates-catalog'

/**
 * The bundled templates, read from the catalogue the binary embeds.
 *
 * Each template is a directory under `src/templates/<template>/`, named after its
 * slug one-to-one (`template-aliases.ts`). Init copies
 * the template's config, `seed/` and `public/` into the target and renders its
 * `CLAUDE.md` and `.env.example` from its `template.yaml`
 * (`template-scaffold.ts`). The agent skills are not part of any
 * template: they come from the binary (`writeSkillsForScaffold`), added beside
 * the tree without overwriting.
 *
 * The slugs and their `headless` flags come from the SAME reader
 * `sovrium templates` prints from, so the list a developer is shown and the
 * names this command accepts cannot disagree. A catalogue that does not
 * decode is a build defect and exits 1.
 */
const loadedCatalog: { value?: TemplateCatalog } = {}

/**
 * The catalogue, read and decoded once per process: `init` consults it from
 * several validation helpers, and the embedded file never changes under a
 * running command.
 */
export const templateCatalog = (): TemplateCatalog => {
  if (loadedCatalog.value !== undefined) return loadedCatalog.value
  // A synchronous read of the embedded catalogue, inside a synchronous helper.
  const outcome = Effect.runSync(Effect.result(readEmbeddedTemplateCatalog))
  if (outcome._tag === 'Failure') {
    return stopCommand(1, `Error: ${outcome.failure.message}`)
  }
  loadedCatalog.value = outcome.success
  return outcome.success
}

/** The template directory a bundled name resolves to, or `undefined` for an unknown name. */
const templateDirOf = (templateName: string): string | undefined =>
  resolveTemplateSlug(templateCatalog(), templateName)?.slug

/** The slug a `--template` name scaffolds; any other name (a GitHub reference) unchanged. */
export const scaffoldedTemplateName = (templateName: string): string =>
  templateDirOf(templateName) ?? templateName

/**
 * The `--template` value `init` goes on with: an old `sovrium/<name>-template`
 * address becomes the bundled slug it stands for, with a hint on stderr, so it
 * never reaches the network; a former name becomes the slug that replaced it,
 * with a notice on stderr. Every later step (the scaffold, the wrappers, the
 * web-facing check) then sees the template's current slug. Any other value is
 * returned unchanged.
 */
export const localTemplateName = (templateName: string | undefined): string | undefined => {
  if (templateName === undefined) return undefined
  const bundled = resolveBundledTemplate(templateCatalog(), templateName)
  if (bundled === undefined) return templateName
  if (bundled.notice !== undefined) printStderr(bundled.notice)
  return bundled.slug
}

/**
 * Templates that ship with a user-facing front-end and benefit from a
 * pre-scaffolded `public/` directory next to `app.yaml`: every template the
 * catalogue does not mark headless (the API and MCP templates, where a blank
 * public/ would just be noise). The default no-template `init` (no positional
 * template arg) also scaffolds `public/` so the convention is discoverable
 * from the very first run.
 */
const isWebFacingCatalogTemplate = (template: string): boolean => {
  const entry = templateCatalog()[template]
  return entry !== undefined && !isHeadlessEntry(entry)
}

/**
 * Resolve and validate a template name, returning its directory under `src/templates/`.
 *
 * Exits with code 1 (and a list of available templates) on an unknown name,
 * and on a known name whose embedded template directory turns out to be empty
 * — the latter is an asset-pipeline bug (the manifest claims this template
 * exists but no files were embedded), not a user error, but still fatal.
 */
const resolveTemplate = (templateName: string): string => {
  const resolved = resolveTemplateSlug(templateCatalog(), templateName)
  if (resolved === undefined) {
    return stopCommand(
      1,
      `Error: Unknown template "${templateName}" — does not exist\n\nAvailable templates: ` +
        Object.keys(templateCatalog()).join(', ')
    )
  }
  const entry = resolved.slug

  const tree = embeddedTemplateDir(entry)
  if (Object.keys(tree).length === 0) {
    return stopCommand(1, `Error: Template directory has no embedded files: ${entry}`)
  }

  return entry
}

/**
 * Copy a single embedded template file into the target, preserving its relative
 * subpath.
 *
 * Additive — a pre-existing file is preserved verbatim and NOT clobbered
 * (mirrors `.gitignore` / `.env.example` / `public/` rules: `init` never
 * overwrites a file it does not own). The configuration files, which it does
 * own under `--force`, are put back first (`replaced-files.ts`); without it, an
 * existing `app.yaml` already exits upstream in `assertNoConflict`. Returns
 * whether bytes were written (skipped files report
 * `false` so the caller's count reflects what actually landed).
 *
 * `Bun.file(embeddedPath)` works for both dev paths and `$bunfs/...` paths in
 * the compiled binary, so this writes the same bytes the manifest embedded.
 * Intermediate directories are created on demand.
 */
const writeOneTreeFile = async (srcEmbeddedPath: string, destAbsPath: string): Promise<boolean> => {
  if (await Bun.file(destAbsPath).exists()) return false
  await mkdir(dirname(destAbsPath), { recursive: true })
  await Bun.write(destAbsPath, Bun.file(srcEmbeddedPath))
  return true
}

/** How a bundled template is scaffolded: `--force`, and whether its declared demo is kept. */
export interface TemplateScaffoldOptions {
  readonly forceFlag: boolean
  readonly demo: boolean
}

/**
 * The template's tree as this scaffold writes it: the whole tree, or, when the
 * demo is left out, the tree without the files its manifest declares as demo
 * (`template-demo.ts`). A template that declares no demo is written whole, with
 * a notice saying so.
 */
const scaffoldedTree = (
  templateName: string,
  tree: Readonly<Record<string, string>>,
  manifest: TemplateManifest | undefined,
  demo: boolean
): Readonly<Record<string, string>> => {
  if (demo) return tree
  if (!declaresDemo(manifest)) {
    printStderr(demoNotice(templateName))
    return tree
  }
  return Object.fromEntries(
    Object.entries(tree).filter(([relPath]) => !isDemoFile(manifest, relPath))
  )
}

/**
 * Under `--force`, put back every configuration file of the template: its root
 * and each file that one leads to. Answers their paths.
 */
const putConfigurationBack = async (
  tree: Readonly<Record<string, string>>,
  relPaths: readonly string[],
  targetDir: string
): Promise<readonly string[]> => {
  const texts = new Map(
    await Promise.all(
      relPaths
        .filter((relPath) => /\.(ya?ml|json)$/.test(relPath))
        .map(async (relPath) => [relPath, await Bun.file(tree[relPath]!).text()] as const)
    )
  )
  const paths = configurationFilesOf(texts)
  const stopped = await replaceProjectFiles(
    targetDir,
    new Map(paths.map((path) => [path, texts.get(path) ?? '']))
  )
  return stopped === undefined ? paths : refuseCommand(stopped)
}

const copyTemplateTree = async (
  templateName: string,
  targetDir: string,
  options: TemplateScaffoldOptions
): Promise<readonly string[]> => {
  const fullTree = embeddedTemplateDir(templateName)
  const manifest = await readTemplateManifest(templateName, fullTree)
  const tree = scaffoldedTree(templateName, fullTree, manifest, options.demo)
  const relPaths = Object.keys(tree).filter(isScaffoldedTemplateFile).toSorted()
  const replaced = options.forceFlag ? await putConfigurationBack(tree, relPaths, targetDir) : []
  // Every other file of the tree (`seed/`, `public/`, …) is additive.
  const written = await Promise.all(
    relPaths.map(async (relPath) =>
      replaced.includes(relPath) ? true : writeOneTreeFile(tree[relPath]!, join(targetDir, relPath))
    )
  )
  const copied = relPaths.filter((_, i) => written[i] === true)
  const rendered = await writeRenderedTemplateWrappers(templateName, tree, targetDir, {
    manifest,
    catalogEntry: templateCatalog()[templateName],
    demo: options.demo,
  })
  return [...copied, ...rendered]
}

/**
 * Scaffold from a `--template <name>`: the template's config, `seed/` and
 * `public/`, plus the `CLAUDE.md` and `.env.example` rendered from its
 * `template.yaml` (see `template-scaffold.ts`). Never the manifest, the
 * published repository's README and licence, or a host's deploy manifest.
 * With `demo: false` (`--no-demo`), the files the manifest declares as demo
 * are left out and the wrappers are rendered from what remains.
 */
export const scaffoldFromTemplate = async (
  templateName: string,
  targetDir: string,
  options: TemplateScaffoldOptions
): Promise<readonly string[]> => {
  const template = resolveTemplate(templateName)
  const relPaths = await copyTemplateTree(template, targetDir, options)
  return relPaths.map((relPath) => join(targetDir, relPath))
}

/**
 * Whether this scaffold should grow a `public/`.
 *
 * Resolves a former name to the template that now carries it first, so it
 * qualifies as the template it opens. Unknown names already exit upstream in `resolveTemplate`, so
 * the lookup here is safe. A bare `init` is always web-facing.
 */
export const isWebFacingTemplate = (templateName: string | undefined): boolean => {
  if (templateName === undefined) return true
  const template = templateDirOf(templateName)
  return template !== undefined && isWebFacingCatalogTemplate(template)
}
