/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * $ref Resolver - Infrastructure Layer
 *
 * Resolves $ref properties in parsed config objects by loading
 * referenced external YAML/JSON files and replacing the $ref
 * with the loaded content.
 */

import { dirname, resolve } from 'node:path'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { isFileRefValue } from '@/domain/kernel/config-parsing/ref-value-kind'
import { sharedFolderOf } from '@/domain/kernel/config-parsing/shared-folder-rules'
import { isPathWithin, parseProjectDirJail } from '@/domain/models/process-env/desktop'
import { readLanding } from './landing-read'
import { assertReadable, landingPathOf } from './shared-folders'
import type { ConfigConfinement } from './shared-folders'

/**
 * Check if a value is a file include: an object with exactly one key "$ref"
 * whose value is a PATH (see `isFileRefValue`).
 *
 * A lone `$ref` holding a bare name (`{ $ref: plan-card }`) is not an include —
 * it places the component template of that name, so it is left in the tree for
 * the schema and never looked up on disk. A name that matches no template is
 * refused by AppSchema, with the file spelling in the message.
 */
const isRefObject = (value: unknown): value is { readonly $ref: string } => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  if (Object.keys(value).length !== 1) return false
  const ref = (value as Record<string, unknown>)['$ref']
  return typeof ref === 'string' && isFileRefValue(ref)
}

/**
 * Stand-in bytes for one file of the graph, asked with its ABSOLUTE path as the
 * config names it and its `landing`, the real path it is read from: a graph may
 * name one file several ways, and only the landing says which file it is.
 *
 * Returning `undefined` means "read this one from disk", so an overlay that
 * knows about one file leaves every other file of the graph untouched.
 *
 * It exists for one caller and one question: `_config_write_file` has to know
 * whether a candidate edit would still decode BEFORE the bytes reach the disk.
 * Resolving the graph with the candidate standing in for the file it replaces is
 * the only way to ask that of a `$ref` PARTIAL — judged on its own a partial is
 * just a document that happens to parse, and `tables[0].fields[2]` is not a
 * position it has.
 *
 * @public
 */
export type ConfigGraphOverlay = (absolutePath: string, landing: string) => string | undefined

/**
 * A caller's own rule on where a `$ref` may point, asked with the path as the
 * config names it, its `landing`, the real path that would be read, and the
 * real path of the shared folder holding it, when one does. Before the file
 * is opened, it throws to refuse (the load fails with that error), or answers
 * `left-out`: the config is then read without that `$ref`, file unopened.
 *
 * @public
 */
export type ConfigRefAdmission = (
  absolutePath: string,
  landing: string,
  sharedRoot?: string
) => Promise<'left-out' | undefined>

/**
 * A `$ref` names a file that does not exist (yet).
 *
 * It carries the graph the load got through, because a watcher re-derives what
 * it follows from what a load READ: without it, the file this refusal names
 * would be the one file of the graph nobody follows, and creating it — the
 * author's obvious next save — would reload nothing. `files` is the chain of
 * `$ref`ed files that led to the missing one, then the missing path itself;
 * siblings resolved in parallel are not reported (the watcher already follows
 * them from the last accepted load).
 */
export class MissingRefFileError extends Error {
  override readonly name = 'MissingRefFileError'

  constructor(
    readonly missingPath: string,
    readonly files: ReadonlyArray<string> = [missingPath]
  ) {
    super(`Referenced file not found: ${missingPath}`)
  }
}

/**
 * Load and parse a referenced file, or the overlay's stand-in for it.
 */
const loadReferencedFile = async (
  refPath: string,
  landing: string,
  overlay: ConfigGraphOverlay | undefined
): Promise<unknown> => {
  // An overlaid file need not exist yet: a candidate is judged on its bytes,
  // and a write that creates a partial has none on disk to check for.
  const content = overlay?.(refPath, landing) ?? (await readLanding(landing, `$ref ${refPath}`))

  if (content === undefined) {
    throw new MissingRefFileError(refPath)
  }

  const format = detectFormat(refPath)

  try {
    if (format === 'json') {
      return JSON.parse(content) as unknown
    }
    if (format === 'yaml') {
      return Bun.YAML.parse(content) as unknown
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Failed to parse referenced file ${refPath}: ${message}`, { cause: error })
  }

  throw new Error(`Unsupported file format for $ref: ${refPath}`)
}

/**
 * Recursively resolve all $ref properties in a parsed config object.
 *
 * When a property value is `{ $ref: "./path.yaml" }`, the referenced file
 * is loaded, parsed, and its content replaces the $ref object. Resolution
 * is recursive — referenced files may themselves contain $ref properties.
 *
 * @param data - The parsed config object (or sub-object)
 * @param baseDir - The directory to resolve relative $ref paths against
 * @param visited - Set of resolved absolute paths to detect circular references
 */
/**
 * Collect $ref source mappings from a parsed config object (pre-resolution).
 *
 * Scans top-level properties for $ref objects and builds a map of
 * property names to their resolved absolute file paths. When a top-level
 * property is itself an array, each `{ $ref: "..." }` element is recorded
 * as `key[index]` (e.g. `tables[0]`, `tables[1]`) so that watch-mode can
 * track every referenced file, even when entities are split across one
 * file per item.
 *
 * @param data - The parsed config object (before ref resolution)
 * @param baseDir - The directory to resolve relative $ref paths against
 * @returns Map of property names (and indexed array elements) to absolute file paths
 */
export const collectRefSources = (data: unknown, baseDir: string): ReadonlyMap<string, string> => {
  if (data === null || data === undefined || typeof data !== 'object' || Array.isArray(data)) {
    return new Map()
  }

  const obj = data as Record<string, unknown>
  const entries: ReadonlyArray<readonly [string, string]> = Object.entries(obj).flatMap(
    ([key, value]) => {
      // Top-level property is itself a $ref — keep existing behavior
      if (isRefObject(value)) {
        return [[key, resolve(baseDir, value.$ref)] as const]
      }

      // Top-level property is an array — record each $ref element with an indexed key
      if (Array.isArray(value)) {
        return value.flatMap((item, index): ReadonlyArray<readonly [string, string]> => {
          if (isRefObject(item)) {
            return [[`${key}[${index}]`, resolve(baseDir, item.$ref)] as const]
          }
          return []
        })
      }

      return []
    }
  )

  return new Map(entries)
}

/**
 * A resolved node together with every file that was read to produce it.
 *
 * `files` holds ABSOLUTE paths in first-encounter order and may repeat a path
 * when two `$ref`s name the same file — `resolveRefsWithSources` deduplicates
 * once at the top.
 */
interface ResolvedNode {
  readonly value: unknown
  readonly files: ReadonlyArray<string>
  /** A `$ref` the caller's rule left out: the node holding it is made without it. */
  readonly leftOut?: true
}

/** What one resolution carries down the graph: what {@link resolveRefsWithSources} takes. */
export interface ResolveContext {
  /** Stand-ins for files not yet on disk. */
  readonly overlay?: ConfigGraphOverlay | undefined
  /** What the root's `sharedFolders` lets the graph read. */
  readonly confinement?: ConfigConfinement | undefined
  /** The environment naming the project jail; the process's own when absent. */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined
  /** Asked of every `$ref` before its file is opened. */
  readonly admitRef?: ConfigRefAdmission | undefined
}

/** The project folder a supervisor declared, as named and at its real path. */
interface ProjectJail {
  readonly root: string
  readonly realRoot: string
}

/** What one resolution carries down the graph, once its project folder is known. */
interface ResolveState extends ResolveContext {
  readonly jail: ProjectJail | undefined
}

/**
 * The declared project folder, taken ONCE per resolution at its real path.
 *
 * The engine runs in the project folder: a reference resolved from
 * `process.cwd()` carries the folder's real path (`/private/var/…` on macOS)
 * while the declared root may name it through a link (`/var/…`), and the same
 * folder is no escape. Inert unless something declared a root: see
 * `parseProjectDirJail`.
 */
const stateOf = async (context: ResolveContext): Promise<ResolveState> => {
  const root = parseProjectDirJail(context.env ?? process.env)
  return {
    ...context,
    jail: root === undefined ? undefined : { root, realRoot: await landingPathOf(root) },
  }
}

/**
 * The declared project root a reference leaves, judged where both really land:
 * a path that reads as inside the project but leads out of it is outside.
 */
const projectJailEscape = (
  refPath: string,
  landing: string,
  jail: ProjectJail | undefined
): { readonly root: string; readonly escaped: string } | undefined => {
  if (jail === undefined || isPathWithin(jail.realRoot, landing)) return undefined
  return { root: jail.root, escaped: refPath }
}

/**
 * Follow one `$ref`: load the file it names, then resolve THAT document
 * against its own directory, recording the file on the way.
 */
const followRef = async (
  refPath: string,
  visited: ReadonlySet<string>,
  context: ResolveState
): Promise<ResolvedNode> => {
  const { overlay, confinement } = context
  if (visited.has(refPath)) {
    throw new Error(`Circular $ref detected: ${refPath}`)
  }

  // Every check below judges the real path the reference lands on, and that
  // same path is the one opened: what is read is what was judged.
  const landing = await landingPathOf(refPath)

  // An app that lists shared folders may read its own folder and those, and
  // nothing else, in every command. Checked before the file is opened: a `../`
  // or a link that leaves a listed folder is outside it.
  if (confinement !== undefined) await assertReadable(confinement, refPath, landing)

  // The project directory is a jail for the WHOLE config graph, not just its
  // root. That containment is what lets a supervising shell hand a folder to
  // the engine without also handing it the rest of the filesystem — a `$ref`
  // reaching out of the project would otherwise read any file the engine's own
  // user can read. Checked before the file is opened, so a refused reference
  // never discloses so much as its existence.
  const escape = projectJailEscape(refPath, landing, context.jail)
  // A folder the root config lists is part of the project the jail guards.
  const shared =
    confinement === undefined ? undefined : sharedFolderOf(confinement.folders, landing)
  if (escape && shared === undefined) {
    throw new Error(
      `$ref resolves outside the project directory: ${escape.escaped}\n` +
        `The project directory is ${escape.root}, and the whole config graph must stay inside it.`
    )
  }

  if ((await context.admitRef?.(refPath, landing, shared?.root)) === 'left-out') {
    return { value: undefined, files: [], leftOut: true }
  }

  const newVisited = new Set([...visited, refPath])
  const loaded = await loadReferencedFile(refPath, landing, overlay)
  const nested = await resolveNode(loaded, dirname(refPath), newVisited, context).catch(
    (error: unknown) => {
      // The file that named the missing one is the other file the author may
      // save next (to rename the reference rather than create its target).
      throw error instanceof MissingRefFileError
        ? new MissingRefFileError(error.missingPath, [refPath, ...error.files])
        : error
    }
  )
  return { ...nested, files: [refPath, ...nested.files] }
}

const resolveNode = async (
  data: unknown,
  baseDir: string,
  visited: ReadonlySet<string>,
  context: ResolveState
): Promise<ResolvedNode> => {
  if (data === null || data === undefined || typeof data !== 'object') {
    return { value: data, files: [] }
  }

  // Top-level $ref object (e.g. an array element that is itself `{ $ref: "..." }`)
  // The referenced file's content replaces this node verbatim — no splicing.
  if (isRefObject(data)) {
    return followRef(resolve(baseDir, data.$ref), visited, context)
  }

  if (Array.isArray(data)) {
    const items = await Promise.all(
      data.map((item) => resolveNode(item, baseDir, visited, context))
    )
    return {
      value: items.filter((item) => item.leftOut !== true).map((item) => item.value),
      files: items.flatMap((item) => item.files),
    }
  }

  const obj = data as Record<string, unknown>
  const entries = Object.entries(obj)

  const resolvedEntries = await Promise.all(
    entries.map(async ([key, value]): Promise<readonly [string, ResolvedNode]> => {
      const resolved = isRefObject(value)
        ? await followRef(resolve(baseDir, value.$ref), visited, context)
        : await resolveNode(value, baseDir, visited, context)
      return [key, resolved] as const
    })
  )

  return {
    value: Object.fromEntries(
      resolvedEntries
        .filter(([, node]) => node.leftOut !== true)
        .map(([key, node]) => [key, node.value] as const)
    ),
    files: resolvedEntries.flatMap(([, node]) => node.files),
  }
}

export const resolveRefs = async (
  data: unknown,
  baseDir: string,
  visited: ReadonlySet<string> = new Set(),
  confinement?: ConfigConfinement | undefined
): Promise<unknown> =>
  (await resolveNode(data, baseDir, visited, await stateOf({ confinement }))).value

/**
 * The result of {@link resolveRefsWithSources}: the fully resolved document
 * and the deduplicated list of every file a `$ref` (at ANY depth) pulled in.
 */
export interface ResolvedRefs {
  readonly resolved: unknown
  readonly files: ReadonlyArray<string>
}

/**
 * Resolve every `$ref` exactly as {@link resolveRefs} does AND report the
 * absolute path of every file read along the way. The root document itself is
 * not listed — the caller already holds it.
 *
 * This is what a watcher needs: {@link collectRefSources} only sees the
 * top-level properties of the root, so a `$ref` inside a `$ref`-ed file (the
 * one-file-per-page split) is invisible to it. Callers recompute the set after
 * every reload, because a reload can add or drop a `$ref`.
 */
export const resolveRefsWithSources = async (
  data: unknown,
  baseDir: string,
  options: ResolveContext = {}
): Promise<ResolvedRefs> => {
  const node = await resolveNode(data, baseDir, new Set(), await stateOf(options))
  return { resolved: node.value, files: [...new Set(node.files)] }
}
