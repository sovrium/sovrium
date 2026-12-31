/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The business brief `sovrium init` writes into a new project: `PRODUCT.md`,
 * opening `# Product` and the neutral marker, with a template's own prose
 * (its glance, extra sections, "Coming from <tool>" steps and notes for the AI)
 * under their own headings. No `init` road writes a design agent's records
 * (`DESIGN.md`, `.impeccable/`): those come with `sovrium add impeccable`, and
 * `sovrium design-system --format design-md` exports them on demand.
 *
 * ─── RUN ONLY A CONFIG THE BINARY WROTE ────────────────────────────────────
 *
 * The brief is drawn from the decoded app when `init` wrote the config itself
 * (the bare scaffold and an embedded `--template`), since decoding an `app.ts`
 * RUNS it. A project received from elsewhere (a GitHub template, a forked
 * document, a bundle) gets a brief drawn from a YAML or JSON config read as
 * data, never run.
 *
 * ─── ADD-ONLY, EVEN UNDER --force ──────────────────────────────────────────
 *
 * `PRODUCT.md` is meant to be completed by hand, so it is written only when
 * absent.
 */

import { access, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { DEFAULT_CONFIG_FILENAMES } from '@/domain/kernel/config-parsing/default-config-files'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { embeddedTemplateDir } from '@/infrastructure/assets/embedded-static-assets'
import { isRemoteTemplateRef } from './remote-template'
import { decodeTemplateManifest, TEMPLATE_MANIFEST_FILE } from './template-manifest'
import { renderProductMd, type ProductMdInput } from './template-product-md'
import type { TemplateManifest } from './template-manifest'
import type { App } from '@/domain/models/app'

/**
 * How the project's config came to be: written by `init` itself (bare, or an
 * embedded template, whose demo may be left out), or received from a third
 * party and never to be run.
 */
export type ProjectRoad =
  | {
      readonly kind: 'scaffolded'
      readonly templateName?: string
      /** False under `init --no-demo`, which leaves the demo line out of the brief. */
      readonly demo?: boolean
    }
  | { readonly kind: 'received' }

/** A project whose config came from elsewhere: a GitHub template, a forked document, a bundle. */
export const RECEIVED_PROJECT: ProjectRoad = { kind: 'received' }

/** The road of a `sovrium init` that did not open a bundle. */
export const projectRoadFor = (
  templateName: string | undefined,
  forked: boolean,
  demo = true
): ProjectRoad => {
  if (forked || (templateName !== undefined && isRemoteTemplateRef(templateName))) {
    return RECEIVED_PROJECT
  }
  return templateName === undefined
    ? { kind: 'scaffolded' }
    : { kind: 'scaffolded', templateName, demo }
}

/** Whether a path exists. */
const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

/** The project's config file, in the order the server resolves one; undefined when none. */
export const configFileIn = async (targetDir: string): Promise<string | undefined> => {
  const candidates = [...DEFAULT_CONFIG_FILENAMES, 'app.json']
  const found = await Promise.all(candidates.map((name) => exists(join(targetDir, name))))
  return candidates.find((_, index) => found[index] === true)
}

/** The embedded template's `template.yaml`, decoded; undefined when it has none. */
export const embeddedManifestOf = async (
  templateName: string
): Promise<TemplateManifest | undefined> => {
  const manifestPath = embeddedTemplateDir(templateName)[TEMPLATE_MANIFEST_FILE]
  if (manifestPath === undefined) return undefined
  const decoded = decodeTemplateManifest(await Bun.file(manifestPath).text())
  return decoded._tag === 'Success' ? decoded.success : undefined
}

/**
 * The app, loaded as `sovrium validate` loads it: `$ref` partials resolved, an
 * `app.ts` evaluated. A config that does not load or decode yields undefined,
 * and the project is then treated as received: `init` never fails on a record.
 */
const loadApp = async (configPath: string): Promise<App | undefined> => {
  const { loadConfigForValidationWithSources } = await import('../validate')
  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const loaded = await loadConfigForValidationWithSources(configPath).catch(() => undefined)
  if (loaded === undefined) return undefined
  const decoded = decodeAppConfigObject(loaded.parsed, { refSources: loaded.refSources })
  return decoded.valid ? decoded.app : undefined
}

/** A plain object, else an empty one. */
const recordOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** A YAML or JSON config read as data, never run; `{}` for TypeScript or a file that does not parse. */
export const rawConfigOf = async (
  configPath: string
): Promise<Readonly<Record<string, unknown>>> => {
  const format = detectFormat(configPath)
  if (format !== 'yaml' && format !== 'json') return {}
  const text = await readFile(configPath, 'utf-8').catch(() => '')
  try {
    return recordOf(format === 'json' ? parseJsonText(text) : Bun.YAML.parse(text))
  } catch {
    return {}
  }
}

/** Whether a `config/` folder sits beside the config file. */
const hasConfigDirIn = (targetDir: string): Promise<boolean> =>
  stat(join(targetDir, 'config')).then(
    (entry) => entry.isDirectory(),
    () => false
  )

/** What the brief of a received project says: only what its config states as plain data. */
const receivedInput = async (targetDir: string, configFile: string): Promise<ProductMdInput> => {
  const raw = await rawConfigOf(join(targetDir, configFile))
  const design = recordOf(raw['design'])
  const { pronoun } = recordOf(design['voice'])
  return {
    appName: typeof raw['name'] === 'string' ? raw['name'] : basename(targetDir),
    ...(typeof raw['description'] === 'string' ? { description: raw['description'] } : {}),
    entryFile: configFile,
    hasConfigDir: await hasConfigDirIn(targetDir),
    ...(typeof pronoun === 'string' ? { pronoun } : {}),
    hasLogo: design['logo'] !== undefined,
    brief: { demo: true },
  }
}

/** What the brief of a project `init` wrote says: the decoded app and its template's prose. */
const scaffoldedInput = async (
  targetDir: string,
  configFile: string,
  road: Extract<ProjectRoad, { readonly kind: 'scaffolded' }>
): Promise<ProductMdInput> => {
  const app = await loadApp(join(targetDir, configFile))
  if (app === undefined) return receivedInput(targetDir, configFile)
  const manifest =
    road.templateName === undefined ? undefined : await embeddedManifestOf(road.templateName)
  return {
    appName: app.name,
    ...(app.description === undefined ? {} : { description: app.description }),
    ...(manifest === undefined ? {} : { manifest }),
    entryFile: configFile,
    hasConfigDir: await hasConfigDirIn(targetDir),
    ...(app.design?.voice?.pronoun === undefined ? {} : { pronoun: app.design.voice.pronoun }),
    hasLogo: app.design?.logo !== undefined,
    brief: { demo: road.demo !== false },
  }
}

/**
 * Write the project's `PRODUCT.md` unless it has one, and return the absolute
 * paths written. A project with no config file gets none.
 */
export const writeProductRecord = async (
  targetDir: string,
  configFile: string | undefined,
  road: ProjectRoad
): Promise<readonly string[]> => {
  const productPath = join(targetDir, 'PRODUCT.md')
  if (configFile === undefined || (await exists(productPath))) return []
  const input =
    road.kind === 'received'
      ? await receivedInput(targetDir, configFile)
      : await scaffoldedInput(targetDir, configFile, road)
  await writeFile(productPath, renderProductMd(input))
  return [productPath]
}
