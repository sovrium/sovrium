/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure rules of the config history (`<dataDir>/history/`): how a version
 * is named, dated and recorded, which one a reference names, and which ones the
 * limit drops. No filesystem here; `config-snapshot-history.ts` and
 * `config-history-store.ts` read and write, and ask these questions.
 */

import { isAbsolute, normalize, sep } from 'node:path'

/** Where a version came from, as its record file says. */
export type HistorySource = 'boot' | 'reload' | 'before-write' | 'before-restore'

/** A version's source as listed: `unknown` for a version an older binary wrote without a record. */
export type ListedSource = HistorySource | 'unknown'

const HISTORY_SOURCES: ReadonlySet<string> = new Set<HistorySource>([
  'boot',
  'reload',
  'before-write',
  'before-restore',
])

/** Each file a request created, by its path from the root config's folder, and the digest of its text. */
export type MadeFiles = Readonly<Record<string, string>>

/** `value` read as a record of created files; nothing when it is not one. */
export const madeFilesOf = (value: unknown): MadeFiles | undefined =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((digest) => typeof digest === 'string')
    ? (value as MadeFiles)
    : undefined

/** The record file written beside a version directory, `<name>.json`. */
export interface VersionRecord {
  readonly root: string
  readonly source: HistorySource
  readonly message: string | null
  readonly engine: string
  /** The absolute directory of the config it was recorded from; absent from older records. */
  readonly project?: string
  /** The files requests had created by then; absent from older records, which take no file away. */
  readonly made?: MadeFiles
}

/** What a writer is told about the version it records. */
export interface VersionLabel {
  readonly source: HistorySource
  readonly message?: string | null
}

/** A graph whose files total more than this is not recorded. */
export const HISTORY_SIZE_CEILING_BYTES = 5 * 1024 * 1024

/** The warning a config over the ceiling costs. */
export const HISTORY_SIZE_WARNING =
  'This config is larger than 5 MiB, so it was not recorded in the history.'

/** The longest reload message kept, in characters. */
const MESSAGE_MAX_LENGTH = 200

/** The root file names a version without a record is searched for, in order. */
const ROOT_CANDIDATES: readonly string[] = ['app.ts', 'app.yaml', 'app.yml', 'app.json']

/**
 * `<ISO instant with : and . as ->-<hash>`. The milliseconds are optional
 * because hand-seeded histories have been written without them.
 */
const VERSION_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z-(.+)$/

/** Exactly the name a writer gives a version: `<YYYY-MM-DD>T<HH-MM-SS-mmm>Z-<12 hex>`. */
const STRICT_VERSION_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{12}$/

/**
 * Whether a directory under `history/` is a version. Anything else there (a
 * folder of the operator's own, a record without its directory) is never
 * listed, counted, compared against or deleted.
 */
export const isVersionName = (name: string): boolean => STRICT_VERSION_NAME.test(name)

/** The instant and the config hash a version's directory name carries. */
export interface ParsedVersionName {
  /** ISO-8601, or `undefined` when the name is not in the writer's format. */
  readonly recordedAt: string | undefined
  readonly hash: string
}

/** Read a version directory name back into its instant and its hash. */
export const parseVersionName = (name: string): ParsedVersionName => {
  const match = VERSION_NAME.exec(name)
  if (match === null) return { recordedAt: undefined, hash: name }
  const [, day, hours, minutes, seconds, millis, hash] = match
  return {
    recordedAt: `${day}T${hours}:${minutes}:${seconds}.${millis ?? '000'}Z`,
    hash: hash ?? name,
  }
}

/** A length as 8 bytes, big-endian: the frame before each field of the graph hash. */
const lengthFrame = (length: number): Uint8Array => {
  const frame = new Uint8Array(8)
  new DataView(frame.buffer).setBigUint64(0, BigInt(length))
  return frame
}

/**
 * The hash of a whole graph, the tail of a new version's name: SHA-256 over
 * each file, in path order, of the path's byte length (8 bytes, big-endian),
 * the path, the content's byte length (8 bytes, big-endian) and the content,
 * cut to 12 hex characters. Every field is framed by its length, so no two
 * graphs can be spelled into the same bytes; two versions bear the same hash
 * only when they hold the same graph, partials included.
 */
export const graphHash = (
  files: ReadonlyArray<{ readonly inProject: string; readonly bytes: Uint8Array }>
): string => {
  const hasher = new Bun.CryptoHasher('sha256')
  files
    .toSorted((a, b) => (a.inProject < b.inProject ? -1 : a.inProject > b.inProject ? 1 : 0))
    .forEach(({ inProject, bytes }) => {
      const path = new TextEncoder().encode(inProject)
      hasher.update(lengthFrame(path.byteLength))
      hasher.update(path)
      hasher.update(lengthFrame(bytes.byteLength))
      hasher.update(bytes)
    })
  return hasher.digest('hex').slice(0, 12)
}

/** A directory name that is filesystem-safe and sorts chronologically. */
export const versionNameAt = (instant: Readonly<Date>, configHash: string): string =>
  `${instant.toISOString().replace(/[:.]/g, '-')}-${configHash}`

/** An ISO instant as the list prints it, `YYYY-MM-DD HH:MM:SS UTC`; an unknown instant reads `unknown date`. */
export const formatRecordedAt = (recordedAt: string | undefined): string =>
  recordedAt === undefined
    ? 'unknown date'
    : `${recordedAt.slice(0, 10)} ${recordedAt.slice(11, 19)} UTC`

/**
 * The characters a terminal may act on or that hide what a line says: C0
 * controls, DEL, C1 controls, every character of the Unicode format category
 * (zero-width spaces, bidirectional overrides, the byte-order mark, the soft
 * hyphen) and the line and paragraph separators.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const INVISIBLE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/gu

/**
 * The same set less C0: `JSON.stringify` already escapes a C0 control inside a
 * string, and the document's own line breaks must stay line breaks.
 */
const INVISIBLE_IN_JSON = /[\u007f-\u009f\u2028\u2029\p{Cf}]/gu

/** A code point as `\u` and four lowercase hex digits. */
const unicodeEscape = (character: string): string =>
  `\\u${(character.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`

/** Whether a code point is a C0 or C1 control, written `\xNN` in text. */
const isC0OrC1 = (code: number): boolean => code <= 0x1f || (code >= 0x80 && code <= 0x9f)

/**
 * A string read from disk, as the terminal is given it: a C0 or C1 control
 * written as `\x` and two hex digits, any other invisible character as `\u`
 * and four, so a name or a note can never move the cursor, recolour the
 * screen, reverse a line or hide a word. The one printer every string read
 * from the history goes through.
 */
export const printable = (text: string): string =>
  text.replace(INVISIBLE_CHARACTERS, (character) => {
    const code = character.codePointAt(0) ?? 0
    return isC0OrC1(code) ? `\\x${code.toString(16).padStart(2, '0')}` : unicodeEscape(character)
  })

/**
 * A JSON document for stdout with every invisible character, C1 included,
 * written as a JSON `\u` escape: it parses back to the same values, and no
 * raw control or format character reaches a terminal that shows it.
 */
export const jsonOut = (value: unknown): string =>
  JSON.stringify(value, null, 2).replace(INVISIBLE_IN_JSON, unicodeEscape)

/**
 * A `--message` as a version keeps it: one line (line breaks and tabs become
 * spaces), its other control and invisible characters removed, trimmed, at most 200
 * characters (a longer one is cut to 199 and an ellipsis). Empty is no message.
 */
export const normaliseReloadMessage = (text: string | undefined | null): string | null => {
  if (text === undefined || text === null) return null
  const line = text
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .replace(/\t/g, ' ')
    .replace(INVISIBLE_CHARACTERS, '')
    .trim()
  if (line === '') return null
  const characters = [...line]
  return characters.length <= MESSAGE_MAX_LENGTH
    ? line
    : `${characters.slice(0, MESSAGE_MAX_LENGTH - 1).join('')}…`
}

/** Whether two byte strings are equal; an absent side equals nothing. Nothing is decoded. */
export const bytesEqual = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean =>
  a !== undefined && b !== undefined && a.byteLength === b.byteLength && Buffer.compare(a, b) === 0

/** Whether files of these sizes are too large to record. */
export const exceedsSizeCeiling = (sizes: readonly number[]): boolean =>
  sizes.reduce((total, size) => total + size, 0) > HISTORY_SIZE_CEILING_BYTES

/**
 * The versions a prune drops, oldest first. `names` sort chronologically. Never
 * a name in `protect` (a restore protects the version it restored and the
 * record it made). The newest `before-restore` version is kept too, one over
 * the limit at most, until a newer one exists, so a server applying a restore
 * cannot drop the restore's way back. A limit of 0 drops nothing.
 */
export const planPrune = (
  names: readonly string[],
  limit: number,
  protect: ReadonlySet<string>,
  newestBeforeRestore: string | undefined
): readonly string[] => {
  if (limit === 0) return []
  const ordered = names.toSorted()
  const keptByRecord =
    newestBeforeRestore !== undefined &&
    !protect.has(newestBeforeRestore) &&
    ordered.includes(newestBeforeRestore)
  const target =
    keptByRecord && !ordered.slice(-limit).includes(newestBeforeRestore) ? limit + 1 : limit
  const keep = new Set([...protect, ...(keptByRecord ? [newestBeforeRestore] : [])])
  return ordered.filter((name) => !keep.has(name)).slice(0, Math.max(0, ordered.length - target))
}

/** A record file's content, or `undefined` when it is not one this binary can read. */
export const parseVersionRecord = (value: unknown): VersionRecord | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Readonly<Record<string, unknown>>
  const { root, source, message, engine, project, made } = record
  if (typeof root !== 'string' || root === '') return undefined
  if (typeof source !== 'string' || !HISTORY_SOURCES.has(source)) return undefined
  const madeFiles = madeFilesOf(made)
  return {
    root,
    source: source as HistorySource,
    message: typeof message === 'string' ? message : null,
    engine: typeof engine === 'string' ? engine : 'unknown',
    ...projectOf(project),
    ...(madeFiles === undefined ? {} : { made: madeFiles }),
  }
}

/** The `project` a record carries, when it carries a usable one. */
const projectOf = (project: unknown): { readonly project?: string } =>
  typeof project === 'string' && project !== '' ? { project } : {}

/**
 * What a restore says before writing into another directory than the one the
 * version was recorded for; nothing when they match or the record is silent.
 * A project folder is moved or mounted elsewhere often enough (a container, a
 * renamed folder) that refusing would break the common case.
 */
export const projectNote = (
  ref: string,
  recordedFor: string | undefined,
  directory: string
): string | undefined =>
  recordedFor === undefined || recordedFor === directory
    ? undefined
    : `Version ${ref} was recorded for ${recordedFor}; restoring it into ${directory}.`

/** The root of a version with no record: the one `app.ts`, `app.yaml`, `app.yml` or `app.json` at its top. */
export const rootAtTop = (files: readonly string[]): string | undefined => {
  const found = ROOT_CANDIDATES.filter((candidate) => files.includes(candidate))
  return found.length === 1 ? found[0] : undefined
}

/**
 * The root a version is read from. A record's `root` is believed only when it
 * is a relative path with no `..` and no leading `/` that names one of the
 * version's own regular files; otherwise the root is the one found at the
 * version's top. A record is a file anyone with the data directory can write,
 * so it must never point a read outside the version.
 */
export const trustedRoot = (
  recorded: string | undefined,
  files: readonly string[]
): string | undefined => {
  const safe =
    recorded !== undefined &&
    isConfinedRelativePath(recorded) &&
    !recorded.split(/[\\/]/).includes('..') &&
    files.includes(recorded)
  return safe ? recorded : rootAtTop(files)
}

/**
 * Whether a version's file path stays inside the directory it is written to:
 * relative, and never climbing out with `..`.
 */
export const isConfinedRelativePath = (path: string): boolean => {
  if (path === '' || isAbsolute(path)) return false
  const normalised = normalize(path)
  return normalised !== '..' && !normalised.startsWith(`..${sep}`) && !normalised.startsWith('/')
}

/** The part of a kept version a reference is matched against. */
export interface NamedVersion {
  readonly name: string
  readonly hash: string
}

/** What a version reference names. */
export type VersionMatch =
  | { readonly kind: 'found'; readonly index: number }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'ambiguous'; readonly names: readonly string[] }

/** The shortest hash prefix a reference may be. */
const MIN_PREFIX_LENGTH = 4

/** The newest version whose hash starts with `ref`, or the candidates when several distinct hashes do. */
const matchByHash = (ref: string, versions: readonly NamedVersion[]): VersionMatch => {
  if (ref.length < MIN_PREFIX_LENGTH || !/^[0-9a-z]+$/i.test(ref)) return { kind: 'unknown' }
  const matching = versions.flatMap((version, index) =>
    version.hash.startsWith(ref) ? [{ version, index }] : []
  )
  if (matching.length === 0) return { kind: 'unknown' }
  const hashes = new Set(matching.map((match) => match.version.hash))
  if (hashes.size > 1) return { kind: 'ambiguous', names: matching.map((m) => m.version.name) }
  return { kind: 'found', index: matching[0]?.index ?? 0 }
}

/**
 * Which version `ref` names, `versions` being newest first: its number in the
 * list (1 is the newest), its full directory name, or its config hash or a
 * prefix of four characters or more. A hash borne by several versions (a config
 * put back and applied again) names the newest of them. A reference is never a
 * path: `../x` matches nothing.
 */
export const resolveVersionRef = (ref: string, versions: readonly NamedVersion[]): VersionMatch => {
  if (/^\d+$/.test(ref) && ref.length <= 3) {
    const number = Number(ref)
    return number >= 1 && number <= versions.length
      ? { kind: 'found', index: number - 1 }
      : { kind: 'unknown' }
  }
  const byName = versions.findIndex((version) => version.name === ref)
  if (byName !== -1) return { kind: 'found', index: byName }
  return matchByHash(ref, versions)
}

/** The newest version whose files are the project's, by its position in `equalities` (newest first). */
export const currentVersionIndex = (equalities: readonly boolean[]): number | undefined => {
  const index = equalities.indexOf(true)
  return index === -1 ? undefined : index
}
