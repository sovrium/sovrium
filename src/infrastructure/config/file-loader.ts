/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * File Loader - Infrastructure Layer
 *
 * File system I/O operations for loading schema files.
 */

import { dirname, resolve } from 'node:path'
import { detectFormat, getFileExtension } from '@/domain/kernel/config-parsing/format-detection'
import { parseJsonContent, parseYamlContent } from '@/domain/models/app/app-content-parsing'
import { readLanding, rootConfigLanding } from './landing-read'
import { resolveRefs, resolveRefsWithSources } from './ref-resolver'
import { assertReadable, confinementOfRoot, refuseSharedFoldersFromPartial } from './shared-folders'
import { loadTsConfigGraph, requireDefaultExportObject, scanTsConfigGraph } from './ts-config-graph'
import type { ConfigGraphOverlay, ConfigRefAdmission } from './ref-resolver'
import type { ConfigConfinement } from './shared-folders'
import type { SharedFolder } from '@/domain/kernel/config-parsing/shared-folder-rules'
import type { AppEncoded } from '@/domain/models/app'

/**
 * What a caller may hand {@link loadSchemaGraphFromFile} beyond the path.
 *
 * The config writer hands its candidate and its rule on where a `$ref` may
 * point (see {@link ConfigGraphOverlay}). Every other load leaves both unset
 * and reads the graph entirely from disk.
 */
export interface ConfigGraphLoadOptions {
  /** Stand-in bytes for one or more files of the graph, by ABSOLUTE path. */
  readonly readFile?: ConfigGraphOverlay | undefined
  /**
   * The environment whose `SOVRIUM_PROJECT_DIR` jails the `$ref` graph, for a
   * caller serving several projects from one process; the process's own when absent.
   */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined
  /** Asked of every `$ref` before its file is opened; throws to refuse it. */
  readonly admitRef?: ConfigRefAdmission | undefined
}

/**
 * A config together with the absolute path of every file it was read from:
 * the root, plus every TypeScript module it imports or every YAML/JSON file
 * it reaches through `$ref`, at any depth. `--watch` watches exactly this set.
 */
export interface LoadedConfigGraph {
  readonly config: AppEncoded
  readonly files: ReadonlyArray<string>
  /**
   * The text of a YAML or JSON root, the very one `config` was parsed from: a
   * caller that edits it, or hashes it, never reads the file a second time.
   */
  readonly rootText?: string | undefined
  /**
   * The folders outside the app its root lists under `sharedFolders`, real
   * paths; empty without the key. A file of `files` inside one of them was
   * read from that folder.
   */
  readonly sharedFolders?: ReadonlyArray<SharedFolder> | undefined
}

/**
 * A root document parsed but not yet `$ref`-resolved — the shared first step
 * of every YAML/JSON load, with the existence and format checks applied.
 */
interface ParsedRoot {
  readonly format: 'json' | 'yaml' | 'typescript'
  readonly absolutePath: string
  readonly parsed: unknown
  /** The text `parsed` came from; absent for a TypeScript root, which is evaluated. */
  readonly text?: string | undefined
  /** What the root's `sharedFolders` lets the graph read; absent without the key. */
  readonly confinement?: ConfigConfinement | undefined
}

const readRoot = async (
  filePath: string,
  overlay: ConfigGraphOverlay | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<ParsedRoot> => {
  const absolutePath = resolve(filePath)
  // Judged before anything is opened, and the judged path is the one read.
  const landing = await rootConfigLanding(filePath, env)
  const standIn = overlay?.(absolutePath, landing)
  const exists = standIn !== undefined || (await Bun.file(landing).exists())

  if (!exists) {
    throw new Error(`File not found: ${filePath}`)
  }

  const format = detectFormat(filePath)

  if (format === 'typescript') {
    return { format, absolutePath, parsed: undefined }
  }

  if (format === 'unsupported') {
    const extension = getFileExtension(filePath)
    throw new Error(`Unsupported file format: .${extension}. Supported: .json, .yaml, .yml, .ts`)
  }

  const content = standIn ?? (await readLanding(landing, filePath))
  if (content === undefined) {
    throw new Error(`File not found: ${filePath}`)
  }
  const parsed = format === 'json' ? parseJsonContent(content) : parseYamlContent(content, Bun.YAML)
  return {
    format,
    absolutePath,
    parsed,
    text: content,
    confinement: await confinementOfRoot(parsed, absolutePath),
  }
}

/**
 * Load and parse schema from a file (throws on error, no process.exit)
 *
 * Automatically resolves $ref properties pointing to external files.
 *
 * @throws Error if file doesn't exist, format is unsupported, or parsing fails
 */
export const loadSchemaFromFile = async (filePath: string): Promise<AppEncoded> => {
  const root = await readRoot(filePath, undefined)

  if (root.format === 'typescript') {
    return loadSchemaFromTsFile(filePath)
  }

  const resolved = await resolveRefs(
    root.parsed,
    dirname(root.absolutePath),
    new Set(),
    root.confinement
  )
  refuseSharedFoldersFromPartial(root.parsed, resolved, root.absolutePath)
  return resolved as AppEncoded
}

/**
 * Load a config AND the set of files it is made of, evaluating a `.ts` root
 * FRESH rather than through Bun's ESM registry.
 *
 * This is the loader `--watch` reloads through. {@link loadSchemaFromFile}
 * keeps the plain `import()` for every other command: it is the cheapest path
 * and none of them ever loads the same file twice in one process. A reload
 * does — and a plain `import()` of a `.ts` root then returns the module
 * evaluated at boot, so the served HTML never changes.
 *
 * @throws Error on the same conditions as {@link loadSchemaFromFile}
 */
export const loadSchemaGraphFromFile = async (
  filePath: string,
  options: ConfigGraphLoadOptions = {}
): Promise<LoadedConfigGraph> => {
  const root = await readRoot(filePath, options.readFile, options.env)

  if (root.format === 'typescript') {
    // A `.ts` root is BUNDLED rather than read, so an overlay cannot stand in
    // for one of its modules. Refused rather than silently ignored: a caller
    // that believed it was judging a candidate would otherwise be handed the
    // config already on disk and told it decodes.
    if (options.readFile !== undefined) {
      throw new Error(
        'A TypeScript config cannot be overlaid: its partials are module imports, not `$ref` ' +
          'files. Edit the `.ts` config directly.'
      )
    }
    const graph = await loadTsConfigGraph(root.absolutePath)
    const confinement = await assertTsGraphConfined(root.absolutePath, graph.config, graph.files)
    return { ...graph, sharedFolders: confinement?.folders ?? [] }
  }

  const { resolved, files } = await resolveRefsWithSources(
    root.parsed,
    dirname(root.absolutePath),
    {
      overlay: options.readFile,
      confinement: root.confinement,
      env: options.env,
      admitRef: options.admitRef,
    }
  )
  refuseSharedFoldersFromPartial(root.parsed, resolved, root.absolutePath)
  return {
    config: resolved as AppEncoded,
    files: [root.absolutePath, ...files],
    rootText: root.text,
    sharedFolders: root.confinement?.folders ?? [],
  }
}

/**
 * The files a config is made of, without evaluating a `.ts` root — for the
 * initial watched set, once the boot path has already loaded the config.
 *
 * A YAML/JSON root is re-read and its `$ref`s followed (cheap, side-effect
 * free); a `.ts` root is bundled without being imported. `env` names the
 * project folder, as in {@link ConfigGraphLoadOptions}.
 */
export const collectConfigGraphFiles = async (
  filePath: string,
  env?: Readonly<Record<string, string | undefined>> | undefined
): Promise<ReadonlyArray<string>> => {
  const root = await readRoot(filePath, undefined, env)

  if (root.format === 'typescript') {
    return scanTsConfigGraph(root.absolutePath)
  }

  const { files } = await resolveRefsWithSources(root.parsed, dirname(root.absolutePath), {
    confinement: root.confinement,
    env,
  })
  return [root.absolutePath, ...files]
}

/**
 * Hold a TypeScript config to its `sharedFolders`, as a YAML root is held:
 * the list comes from the evaluated export, and every module the config
 * imports must sit in the app's folder or a listed one.
 */
const assertTsGraphConfined = async (
  absolutePath: string,
  config: AppEncoded,
  files: ReadonlyArray<string>
): Promise<ConfigConfinement | undefined> => {
  const confinement = await confinementOfRoot(config, absolutePath)
  if (confinement === undefined) return undefined
  await Promise.all(files.map((file) => assertReadable(confinement, file)))
  return confinement
}

/**
 * Load schema from a TypeScript config file.
 *
 * Uses dynamic import() to load the file — Bun natively executes .ts files,
 * including inside compiled binaries (which embed the Bun runtime).
 *
 * The file must have a default export containing the app configuration object.
 *
 * @throws Error if the file has no default export or the export is not an object
 */
export const loadSchemaFromTsFile = async (filePath: string): Promise<AppEncoded> => {
  const absolutePath = resolve(filePath)

  // Dynamic import works with .ts files in both Bun runtime and compiled binaries.
  // It is also CACHED for the life of the process — see `loadSchemaGraphFromFile`
  // for the path a reload must take instead.
  const module = (await import(absolutePath)) as { readonly default?: unknown }
  const config = requireDefaultExportObject(module)
  // The list is checked here as on every other path; the imports themselves
  // are checked where the graph is known (`loadSchemaGraphFromFile`).
  await confinementOfRoot(config, absolutePath)
  return config
}

/**
 * Check if a file exists
 */
export const fileExists = async (filePath: string): Promise<boolean> => Bun.file(filePath).exists()

/**
 * Read file content as text
 */
export const readFileContent = async (filePath: string): Promise<string> =>
  Bun.file(filePath).text()
