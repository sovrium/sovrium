/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files a frozen config reads from disk, frozen beside it.
 *
 * `sovrium validate` resolves two kinds of path against the config's own
 * directory: an agent's skill directories (`agents[].skills`) and the private
 * files of the app (`assets[].path`). A frozen config is one flat YAML under
 * `config-corpus/<version>/`, so what it names is copied to
 * `config-corpus/<version>/<path>` at freeze time, or the frozen config is
 * refused for a missing file, a refusal that names no replacement (it was, for
 * 0.48). The copies are digested in the manifest like the configs, and never
 * validated on their own.
 *
 * A version whose configs name no such file has no subdirectory, and nothing
 * more is asked of it.
 */

import { createHash } from 'node:crypto'
import { cpSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { isContainedPath } from '@/domain/models/app/asset-path'

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex')

/**
 * Every file at `path` (itself when it is a file, else all below it), as paths
 * relative to `base`, `/`-separated, sorted.
 */
const filesAt = (path: string, base: string): readonly string[] =>
  (statSync(path).isFile()
    ? [path]
    : readdirSync(path, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
  )
    .map((file) => relative(base, file).split(sep).join('/'))
    .sort()

const recordField = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && key in value
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined

const listField = (value: unknown, key: string): readonly unknown[] => {
  const list = recordField(value, key)
  return Array.isArray(list) ? list : []
}

/** The strings of a list, once each, sorted. */
const uniquePaths = (values: readonly unknown[]): readonly string[] =>
  [...new Set(values.filter((value): value is string => typeof value === 'string'))].sort()

/** What a resolved config names on disk, as the relative paths the author wrote. */
export interface DeclaredPaths {
  readonly skills: readonly string[]
  readonly assets: readonly string[]
}

/**
 * The skill directories (`agents[].skills`) and the asset files
 * (`assets[].path`) a resolved config names, once each, sorted. Anything else
 * is ignored: an unreadable shape is `sovrium validate`'s to refuse, not the
 * freeze's.
 */
export const declaredPaths = (config: unknown): DeclaredPaths => ({
  skills: uniquePaths(listField(config, 'agents').flatMap((agent) => listField(agent, 'skills'))),
  assets: uniquePaths(listField(config, 'assets').map((asset) => recordField(asset, 'path'))),
})

/**
 * Every frozen skill and asset file, as `<version>/<path>`, sorted: every file
 * inside a SUBDIRECTORY of a version directory (the configs sit at its top
 * level).
 */
export const frozenDeclaredFiles = (corpusDir: string): readonly string[] =>
  existsSync(corpusDir)
    ? readdirSync(corpusDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .flatMap((version) =>
          readdirSync(join(corpusDir, version.name), { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .flatMap((dir) => filesAt(join(corpusDir, version.name, dir.name), corpusDir))
        )
        .sort()
    : []

/** Same file names, same bytes. */
const sameFiles = (a: string, b: string): boolean => {
  const files = filesAt(a, a)
  return (
    files.join('\n') === filesAt(b, b).join('\n') &&
    files.every((file) => sha256(join(a, file)) === sha256(join(b, file)))
  )
}

/** The copied files of each kind, as `<version>/<path>` for the manifest, or the reason it refused. */
export type FrozenFiles = DeclaredPaths | { readonly refused: string }

/**
 * Copy what each frozen template names into `target` (the version directory).
 *
 * It refuses two things. Two templates naming one path with different content
 * cannot share one corpus. A file named at the top level of its template would
 * sit among the frozen configs, where the check reads configs only.
 *
 * A path that does not exist, or that leaves the template, is left out, so the
 * frozen config keeps the refusal it had at the tag.
 */
export const freezeDeclaredFiles = (
  templatesDir: string,
  configs: readonly ({ readonly slug: string } & DeclaredPaths)[],
  target: string,
  corpusDir: string
): FrozenFiles => {
  const copiedFrom = new Map<string, string>()
  for (const { slug, skills, assets } of configs) {
    for (const path of new Set([...skills, ...assets])) {
      const from = join(templatesDir, slug, path)
      if (!isContainedPath(path) || !existsSync(from)) continue
      if (!path.includes('/') && statSync(from).isFile())
        return {
          refused: `${slug} names ${path} at the top level of its folder, where the corpus holds configs only; move the file into a folder of the template`,
        }
      const previous = copiedFrom.get(path)
      if (previous !== undefined && !sameFiles(from, previous))
        return {
          refused: `${slug} and another template both name ${path} with different content; one corpus cannot hold both`,
        }
      if (previous !== undefined) continue
      cpSync(from, join(target, path), { recursive: true })
      copiedFrom.set(path, from)
    }
  }
  const copied = (kind: keyof DeclaredPaths): readonly string[] =>
    uniquePaths(
      configs
        .flatMap((config) => config[kind])
        .filter((path) => copiedFrom.has(path))
        .flatMap((path) => filesAt(join(target, path), corpusDir))
    )
  return { skills: copied('skills'), assets: copied('assets') }
}
