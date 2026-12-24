/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `$ref`s of a YAML or JSON version that leave it.
 *
 * A version is read as if its folder were the project: a relative `$ref`
 * resolves inside the version's own layout, and an absolute one, or a relative
 * one climbing out of the version's folder, names a file the version never
 * held. `history diff` refuses such a version, and `history restore` writes
 * the version's own files and says the outside file is left as it is.
 */

import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { parseJsonContent, parseYamlContent } from '@/domain/models/app/app-content-parsing'
import { readRegularFile } from './config-history-copy'
import { reachesListedFolder, type ListedFolder } from './history-shared-files'

/**
 * Whether `ref`, written in the version file at `fromFile` (relative to the
 * version), stays inside the version.
 *
 * @public
 */
export const isInsideVersion = (ref: string, fromFile: string): boolean => {
  if (isAbsolute(ref)) return false
  const resolved = normalize(join(dirname(fromFile), ref))
  return resolved !== '..' && !resolved.startsWith(`..${sep}`) && !isAbsolute(resolved)
}

/** Every `$ref` string in a parsed document, in document order. */
const refsIn = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap((item) => refsIn(item))
  if (typeof node !== 'object' || node === null) return []
  return Object.entries(node as Readonly<Record<string, unknown>>).flatMap(([key, value]) =>
    key === '$ref' && typeof value === 'string' ? [value] : refsIn(value)
  )
}

/** A version file's parsed content, or `undefined` for a file that is not YAML or JSON. */
const parseVersionFile = async (directory: string, file: string): Promise<unknown> => {
  const format = detectFormat(file)
  if (format !== 'yaml' && format !== 'json') return undefined
  const bytes = await readRegularFile(join(directory, file))
  if (bytes === undefined) return undefined
  const text = Buffer.from(bytes).toString('utf-8')
  try {
    return format === 'json' ? parseJsonContent(text) : parseYamlContent(text, Bun.YAML)
  } catch {
    return undefined
  }
}

/**
 * The `$ref`s, as written, that leave the version, across every YAML and JSON
 * file it holds. A `$ref` into a folder of `shared` does not: the version
 * holds that file under `shared/`.
 *
 * @public
 */
export const outsideRefs = async (
  directory: string,
  files: readonly string[],
  shared: readonly ListedFolder[] = []
): Promise<readonly string[]> => {
  const found = await Promise.all(
    files.map(async (file) =>
      refsIn(await parseVersionFile(directory, file)).filter(
        (ref) => !isInsideVersion(ref, file) && !reachesListedFolder(shared, file, ref)
      )
    )
  )
  return [...new Set(found.flat())]
}

/** A validation finding, as far as reporting it goes. */
interface ReportedFinding {
  readonly path: string
  readonly message: string
}

/** The type a finding expected, read from its message, or a neutral stand-in. */
const expectedTypeOf = (message: string): string =>
  /^Expected (.+?)(?:, got | \(at |$)/i.exec(message)?.[1] ?? 'a valid value'

/**
 * The file a config path was read from: the `$ref` source of the longest
 * prefix of the path that has one.
 *
 * @public
 */
export const sourceFileOf = (
  path: string,
  refSources: ReadonlyMap<string, string>
): string | undefined =>
  [...refSources]
    .filter(([key]) => path === key || path.startsWith(`${key}.`) || path.startsWith(`${key}[`))
    .toSorted(([a], [b]) => b.length - a.length)[0]?.[1]

/** A file's place relative to the project when it lies outside it. */
const outsidePlace = (file: string | undefined, projectDir: string): string | undefined => {
  if (file === undefined) return undefined
  const place = relative(projectDir, isAbsolute(file) ? file : join(projectDir, file))
  return place === '..' || place.startsWith(`..${sep}`) || isAbsolute(place) ? place : undefined
}

/**
 * One validation finding of a restore as it is printed. A finding whose value
 * came from a file outside the project names where it is and what was
 * expected, never the value: that file is not the project's, and the restore
 * must not echo it.
 *
 * @public
 */
export const reportFinding = (
  finding: ReportedFinding,
  projectDir: string,
  sourceFile: string | undefined
): string => {
  const outside = outsidePlace(sourceFile, projectDir)
  if (outside === undefined) {
    return finding.path === '' ? finding.message : `${finding.path}: ${finding.message}`
  }
  const where = finding.path === '' ? 'the config' : finding.path
  return `${where}: expected ${expectedTypeOf(finding.message)}, got a value read from ${outside} outside the project (not shown)`
}

/**
 * The restore's report of findings, or `undefined` when none came from a file
 * outside the project (the ordinary report then stands).
 *
 * @public
 */
export const outsideSafeReport = (
  findings: readonly ReportedFinding[],
  projectDir: string,
  refSources: ReadonlyMap<string, string>
): readonly string[] | undefined => {
  const sources = findings.map((finding) => sourceFileOf(finding.path, refSources))
  if (!sources.some((source) => outsidePlace(source, projectDir) !== undefined)) return undefined
  return findings.map((finding, index) => reportFinding(finding, projectDir, sources[index]))
}
