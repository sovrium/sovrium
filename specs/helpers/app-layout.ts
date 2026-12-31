/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join, posix, relative } from 'node:path'

/**
 * THE LAYOUT EVERY APP IS WRITTEN IN, AS THE STORY STATES IT.
 *
 * Source: docs/user-stories/as-business-owner/ai/app-layout.md
 *
 * Written out here rather than imported: a spec that read the layout from the
 * code under test would agree with whatever the code says.
 */

/** Each member of these has a file of its own, `config/<key>/<name>.yaml`. */
const ONE_FILE_EACH = [
  'tables',
  'pages',
  'forms',
  'automations',
  'components',
  'agents',
  'connections',
  'signatures',
] as const

/** Each of these has one file, `config/<key>.yaml`. */
const ONE_FILE = ['auth', 'design', 'languages'] as const

/** The other first keys whose every member has a file of its own; a decision's is named by its id. */
const OTHERS_ONE_FILE_EACH = [
  'buckets',
  'actions',
  'readModels',
  'systemSources',
  'decisions',
] as const

/** The other first keys kept in one file each, short lists of a line or two an entry included. */
const OTHERS_ONE_FILE = [
  'analytics',
  'consent',
  'notifications',
  'llms',
  'install',
  'palette',
  'postgres',
  'env',
  'redirects',
  'links',
  'assets',
  'glossary',
] as const

/** The files of a project, by path inside its folder. */
type Files = Readonly<Record<string, string>>

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The file a part is kept in; a `$ref` that names a reusable component is not one. */
const refOf = (value: unknown): string | undefined =>
  isObject(value) && typeof value['$ref'] === 'string' && value['$ref'].startsWith('.')
    ? value['$ref']
    : undefined

/** The file a `$ref` written in `from` names, as a path inside the project. */
const targetOf = (from: string, ref: string): string =>
  posix.normalize(posix.join(posix.dirname(from), ref))

/** What `value`, written in the file `at`, says once every `$ref` is read. */
function resolved(files: Files, value: unknown, at: string): unknown {
  const ref = refOf(value)
  if (ref !== undefined) {
    const target = targetOf(at, ref)
    const text = files[target]
    if (text === undefined) throw new Error(`${at} names ${target}, which is not there`)
    return resolved(files, Bun.YAML.parse(text), target)
  }
  if (Array.isArray(value)) return value.map((each) => resolved(files, each, at))
  if (!isObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) => [key, resolved(files, each, at)])
  )
}

/** The whole app the files describe. */
export const appOf = (files: Files): Readonly<Record<string, unknown>> =>
  resolved(files, { $ref: './app.yaml' }, 'app.yaml') as Readonly<Record<string, unknown>>

/** Every configuration file of the project, by path: what an Undo must give back. */
export async function readProject(root: string): Promise<Files> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const paths = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.yaml'))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .filter((path) => !path.startsWith('.sovrium') && !path.startsWith('seed'))
    .sort()
  const texts = await Promise.all(paths.map((path) => readFile(join(root, path), 'utf-8')))
  return Object.fromEntries(paths.map((path, index) => [path, texts[index] ?? '']))
}

/**
 * The app a project describes, as one text: `app.yaml` byte for byte while the
 * whole app is written there, and the app with every file read in once a part
 * has a file of its own.
 */
export async function readAppText(root: string): Promise<string> {
  return readConfigText(join(root, 'app.yaml'))
}

/** The same for an app whose root file has another name. */
export async function readConfigText(configPath: string): Promise<string> {
  const text = await readFile(configPath, 'utf-8')
  if (!/\$ref["']?:\s*["']?\.{1,2}\//.test(text)) return text
  const files = await readProject(dirname(configPath))
  const app = resolved(files, { $ref: `./${basename(configPath)}` }, basename(configPath))
  return `${Bun.YAML.stringify(app, null, 2)}\n`
}

/** Where a member of `key` is not in the file the layout names, in words; none when it is. */
function faultOfMember(files: Files, key: string, member: unknown): string | undefined {
  const ref = refOf(member)
  if (ref === undefined) {
    const name = isObject(member) ? String(member['name']) : '?'
    return `${key}: ${name} is written in app.yaml`
  }
  // What the library installs keeps the place the library gives it.
  if (ref.startsWith('./library/')) return undefined
  const target = targetOf('app.yaml', ref)
  const written = Bun.YAML.parse(files[target] ?? 'null')
  const name = isObject(written) ? (written['name'] ?? written['id']) : undefined
  const place = `config/${key}/${String(name ?? '?')}.yaml`
  return target === place ? undefined : `${key}: ${target} should be ${place}`
}

/** Every part under these keys that is not in the file the layout names, in words. */
function faultsUnder(
  files: Files,
  { each, one }: { readonly each: readonly string[]; readonly one: readonly string[] }
): readonly string[] {
  const root = Bun.YAML.parse(files['app.yaml'] ?? '') as Readonly<Record<string, unknown>>
  const members = each.flatMap((key) => {
    const list = root[key]
    if (list === undefined) return []
    if (!Array.isArray(list)) return [`${key}: the list is not in app.yaml`]
    return list.flatMap((member) => faultOfMember(files, key, member) ?? [])
  })
  const singles = one.flatMap((key) => {
    // `analytics: true` is one word, not a block: it stays in the root file.
    if (root[key] === undefined || typeof root[key] === 'boolean') return []
    return refOf(root[key]) === `./config/${key}.yaml`
      ? []
      : [`${key}: it should be in config/${key}.yaml`]
  })
  return [...members, ...singles]
}

/** Every thing, screen, sign-in, design or language that is not in the file the layout names. */
export const faultsOf = (files: Files): readonly string[] =>
  faultsUnder(files, { each: ONE_FILE_EACH, one: ONE_FILE })

/** Every other first key of the app that is not in the file the layout names. */
export const otherFaultsOf = (files: Files): readonly string[] =>
  faultsUnder(files, { each: OTHERS_ONE_FILE_EACH, one: OTHERS_ONE_FILE })
